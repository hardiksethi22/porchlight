import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { HomelabConfig } from '../shared/types.js';
import {
  canSwitchLiveMode,
  createSessionToken,
  evaluateRequestAuth,
  formatHostForUrl,
  getAdminPasswordHash,
  getAuthMode,
  getBindHosts,
  isAllowedHost,
  isAllowedOrigin,
  isReadOnlyMode,
  parseCookieHeader,
  revokeSessionToken,
  SESSION_COOKIE_NAME,
  validateStartupSecurity,
  verifyPasswordHash,
} from './auth.js';
import { fetchAppIcon } from './appIcons.js';
import { clearBeszelMetricsCache } from './beszelMetrics.js';
import { compressJsonResponses, openEventStream } from './compression.js';
import { TelemetryService } from './collectors.js';
import { loadHomelabConfig, sanitizeConfig } from './config.js';
import { buildDemoDiagnosticsReport, buildDemoOverview } from './demoData.js';
import { getLatestDiagnosticsReport, runHomelabDiagnostics } from './diagnostics.js';
import { securityHeaders } from './httpSecurity.js';
import { clearWudCache } from './imageUpdates.js';
import { logger } from './logger.js';
import { getAuthRateLimiterForRuntime, getClientRateLimitIp } from './rateLimit.js';
import { ALLOWED_SECRET_KEYS, getConfiguredSecretKeys, getEnvSecretKeys, saveSecrets } from './secrets.js';
import { setSshClusterServers } from './sshClient.js';
import { isHashedAsset, precompressedAssets } from './staticAssets.js';
import { registerAuditRoutes } from './routes/audit.js';
import { registerContainerRoutes } from './routes/containers.js';
import { registerFileRoutes } from './routes/files.js';
import { registerJobsRoutes } from './routes/jobs.js';
import { subscribeNotificationEvents } from './notifications/store.js';
import { registerNotificationRoutes } from './routes/notifications.js';
import { registerPreferencesRoutes } from './routes/preferences.js';
import { registerTailmeshRoutes } from './routes/tailmesh.js';
import { NodeIdSchema } from './validation.js';
import { attachWebSockets, verifyTerminalPin } from './wsHandlers.js';

const SecretsUpdateSchema = z
  .object(
    Object.fromEntries(ALLOWED_SECRET_KEYS.map((k) => [k, z.string().max(4096).optional()])) as Record<
      string,
      z.ZodOptional<z.ZodString>
    >,
  );

const DiagnosticsRunSchema = z
  .object({
    category: z.enum(['dns-tailscale', 'docker-network', 'syncthing-edge', 'host-health']).optional(),
    serverId: NodeIdSchema.optional(),
  });

const PollIntervalSchema = z.object({ intervalMs: z.number().int().min(3000).max(60000) });

const LoginSchema = z.object({ password: z.string().min(1).max(1024) });
const ModeSchema = z.object({ demoMode: z.boolean() });
const PinVerifySchema = z.object({ pin: z.string().max(256).optional() });

/** Upper bound on operator-facing error detail returned to authenticated clients. */
const MAX_ERROR_MESSAGE_CHARS = 500;

export function errorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.length > MAX_ERROR_MESSAGE_CHARS ? `${msg.slice(0, MAX_ERROR_MESSAGE_CHARS)}…` : msg;
}

function firstZodIssue(err: z.ZodError): string {
  const issue = err.issues[0];
  if (!issue) return 'Invalid request body';
  const where = issue.path.length ? `${issue.path.join('.')}: ` : '';
  return `${where}${issue.message}`;
}

export interface AppRuntime {
  app: Express;
  telemetry: TelemetryService;
  config: HomelabConfig;
}

export function createAppRuntime(loaded = loadHomelabConfig()): AppRuntime {
  const { config } = loaded;
  setSshClusterServers(config.servers);
  const telemetry = new TelemetryService(config);
  const rateLimiter = getAuthRateLimiterForRuntime(telemetry);
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);

  app.use((req, res, next) => {
    if (!isAllowedHost(req)) {
      res.status(403).json({ error: 'Forbidden Host header' });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
      if (!isAllowedOrigin(req, { requireOriginEnv: 'REQUIRE_ORIGIN' })) {
        res.status(403).json({ error: 'Forbidden Origin header' });
        return;
      }
    }
    next();
  });

  app.use(express.json({ limit: '100kb' }));
  app.use('/api', compressJsonResponses);

  // Express-level rate limiters (defense-in-depth alongside authRateLimiter's failed-attempt lockout).
  const rlOpts = { standardHeaders: 'draft-7' as const, legacyHeaders: false, validate: { trustProxy: false, xForwardedForHeader: false } };
  const apiLimiter = rateLimit({
    ...rlOpts,
    windowMs: 60_000,
    limit: 1200,
    skip: (req) => req.path === '/health',
  });
  const authLimiter = rateLimit({ ...rlOpts, windowMs: 15 * 60_000, limit: 100 });
  const mutationLimiter = rateLimit({ ...rlOpts, windowMs: 60_000, limit: 120 });
  const staticLimiter = rateLimit({ ...rlOpts, windowMs: 60_000, limit: 2000 });
  app.use('/api', apiLimiter);

  const isReqDemo = (req: express.Request): boolean =>
    telemetry.isDemoMode() || req.query.demo === '1' || req.query.demo === 'true';

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'homelab-dashboard',
      demoMode: telemetry.isDemoMode(),
      readOnly: isReadOnlyMode(),
      authMode: getAuthMode(),
    });
  });

  app.get('/api/auth/status', (req, res) => {
    const auth = evaluateRequestAuth(req);
    res.json({
      authenticated: auth.authenticated,
      authMode: getAuthMode(),
      readOnly: isReadOnlyMode(),
      user: auth.user,
    });
  });

  app.post('/api/auth/login', authLimiter, (req, res) => {
    const storedHash = getAdminPasswordHash();
    if (!storedHash) {
      res.status(400).json({ error: 'Password authentication is not configured' });
      return;
    }
    const clientIp = getClientRateLimitIp(req);
    const loginLimit = rateLimiter.check('login', clientIp);
    if (loginLimit.limited) {
      res.setHeader('Retry-After', String(loginLimit.retryAfterSeconds));
      res.status(429).json({
        error: 'Too many failed login attempts. Try again later.',
        retryAfterSeconds: loginLimit.retryAfterSeconds,
      });
      return;
    }
    const parsedLogin = LoginSchema.safeParse(req.body ?? {});
    if (!parsedLogin.success || !verifyPasswordHash(parsedLogin.data.password, storedHash)) {
      rateLimiter.recordFailure('login', clientIp);
      res.status(401).json({ error: 'Invalid password' });
      return;
    }
    rateLimiter.reset('login', clientIp);
    const token = createSessionToken('admin');
    const isSecure = req.secure || req.get('x-forwarded-proto') === 'https';
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400${isSecure ? '; Secure' : ''}`,
    );
    res.json({ ok: true, user: 'admin' });
  });

  app.post('/api/auth/logout', (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    revokeSessionToken(cookies.get(SESSION_COOKIE_NAME));
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
    );
    res.json({ ok: true });
  });

  // Protect all remaining /api endpoints when proxy or password auth is active
  app.use('/api', (req, res, next) => {
    if (req.path === '/health' || req.path.startsWith('/auth/')) {
      next();
      return;
    }
    const auth = evaluateRequestAuth(req);
    if (!auth.authenticated) {
      res.status(401).json({ error: auth.reason || 'Unauthorized', authMode: auth.mode });
      return;
    }
    next();
  });

  app.get('/api/config', (req, res) => {
    const auth = evaluateRequestAuth(req);
    const readOnly = isReadOnlyMode();
    const pinRequired = !readOnly && Boolean(process.env.HOMELAB_TERMINAL_PIN);
    res.json(
      sanitizeConfig(config, pinRequired, isReqDemo(req), {
        readOnly,
        authMode: getAuthMode(),
        trustedUser: auth.user,
      }),
    );
  });

  app.post('/api/mode', (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Mode switching is disabled in READ_ONLY mode' });
      return;
    }
    const parsedMode = ModeSchema.safeParse(req.body ?? {});
    if (!parsedMode.success) {
      res.status(400).json({ error: 'demoMode boolean required' });
      return;
    }
    const { demoMode } = parsedMode.data;
    if (!demoMode) {
      const check = canSwitchLiveMode();
      if (!check.allowed) {
        res.status(403).json({ error: check.reason || 'Switching to live mode is not permitted' });
        return;
      }
    }
    telemetry.setDemoMode(demoMode);
    res.json({ demoMode: telemetry.isDemoMode() });
  });

  app.post('/api/poll-interval', (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Poll interval changes are disabled in READ_ONLY mode' });
      return;
    }
    const parsed = PollIntervalSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'intervalMs number required' });
      return;
    }
    telemetry.setPollIntervalMs(parsed.data.intervalMs);
    res.json({ ok: true });
  });

  app.get('/api/stream', (req, res) => {
    const stream = openEventStream(req, res);
    const sendSnapshot = (payload: unknown) => stream.write(`data: ${JSON.stringify(payload)}\n\n`);

    if (!telemetry.isDemoMode() && isReqDemo(req)) {
      sendSnapshot(buildDemoOverview(config));
      const demoTimer = setInterval(() => sendSnapshot(buildDemoOverview(config)), 4000);
      req.on('close', () => {
        clearInterval(demoTimer);
        stream.end();
      });
      return;
    }

    void telemetry.getOverview().then(sendSnapshot).catch(() => {});
    const unsub = telemetry.subscribe(sendSnapshot);
    const unsubNotif = subscribeNotificationEvents((evt) => {
      stream.write(`event: notification\ndata: ${JSON.stringify(evt)}\n\n`);
    });
    const keepAlive = setInterval(() => stream.write(': keepalive\n\n'), 15000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unsub();
      unsubNotif();
      stream.end();
    });
  });

  const checkPinAttempt = (
    req: express.Request,
    res: express.Response,
    providedPin: string | undefined,
    extraRateLimitPayload?: Record<string, unknown>,
  ): { allowed: boolean; valid: boolean } => {
    if (!process.env.HOMELAB_TERMINAL_PIN) {
      return { allowed: true, valid: true };
    }
    const clientIp = getClientRateLimitIp(req);
    const pinLimit = rateLimiter.check('pin', clientIp);
    if (pinLimit.limited) {
      res.setHeader('Retry-After', String(pinLimit.retryAfterSeconds));
      res.status(429).json({
        ...extraRateLimitPayload,
        error: 'Too many failed PIN attempts. Try again later.',
        retryAfterSeconds: pinLimit.retryAfterSeconds,
      });
      return { allowed: false, valid: false };
    }
    const valid = verifyTerminalPin(providedPin);
    if (valid) {
      rateLimiter.reset('pin', clientIp);
    } else {
      rateLimiter.recordFailure('pin', clientIp);
    }
    return { allowed: true, valid };
  };

  app.post('/api/pin/verify', authLimiter, (req, res) => {
    const parsedPin = PinVerifySchema.safeParse(req.body ?? {});
    if (!parsedPin.success) {
      res.status(400).json({ valid: false, error: 'Invalid PIN payload' });
      return;
    }
    const result = checkPinAttempt(req, res, parsedPin.data.pin, { valid: false });
    if (!result.allowed) return;
    res.json({ valid: result.valid });
  });

  app.post('/api/secrets', mutationLimiter, async (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Mutations disabled in READ_ONLY mode' });
      return;
    }
    const parsed = SecretsUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: firstZodIssue(parsed.error) });
      return;
    }
    if (isReqDemo(req)) {
      res.json({
        ok: true,
        demoMode: true,
        configuredSecretKeys: getConfiguredSecretKeys(),
        envSecretKeys: getEnvSecretKeys(),
      });
      return;
    }
    try {
      const updates = Object.fromEntries(
        Object.entries(parsed.data).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
      );
      saveSecrets(updates);
      clearBeszelMetricsCache();
      clearWudCache();
      await telemetry.getOverview(true, { fresh: true });
      res.json({
        ok: true,
        configuredSecretKeys: getConfiguredSecretKeys(),
        envSecretKeys: getEnvSecretKeys(),
      });
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  app.get('/api/overview', async (req, res) => {
    try {
      if (!telemetry.isDemoMode() && isReqDemo(req)) {
        res.json(buildDemoOverview(config));
        return;
      }
      const refresh = req.query.refresh === '1';
      const data = await telemetry.getOverview(refresh);
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  app.get('/api/apps/:appId/icon', async (req, res) => {
    if (isReqDemo(req)) {
      res.status(404).end();
      return;
    }
    const appId = req.params.appId;
    const allApps = [...config.apps, ...(telemetry.getLatestOverview()?.discoveredApps ?? [])];
    const target = allApps.find((a) => a.id === appId);
    if (!target) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(404).end();
      return;
    }
    const server = config.servers.find((s) => s.id === target.serverId);
    const icon = await fetchAppIcon(target, server);
    if (!icon) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', icon.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(icon.data);
  });

  app.post('/api/updates/check', async (_req, res) => {
    try {
      const data = await telemetry.refreshUpdates();
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  const requireFilePin = (req: express.Request, res: express.Response): boolean => {
    const pin = req.get('x-terminal-pin') ?? (typeof req.query.pin === 'string' ? req.query.pin : undefined);
    const result = checkPinAttempt(req, res, pin);
    if (!result.allowed) return false;
    if (!result.valid) {
      res.status(401).json({ error: 'Terminal PIN required' });
      return false;
    }
    return true;
  };

  registerContainerRoutes(app, config, telemetry, isReqDemo, requireFilePin, mutationLimiter, errorMessage);

  app.get('/api/adguard', async (req, res) => {
    try {
      if (isReqDemo(req)) {
        res.json(buildDemoOverview(config).adguard ?? null);
        return;
      }
      const ov = await telemetry.getOverview(req.query.force === '1');
      res.json(ov.adguard ?? null);
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  app.get('/api/syncthing', async (req, res) => {
    try {
      if (isReqDemo(req)) {
        res.json(buildDemoOverview(config).syncthing ?? null);
        return;
      }
      const ov = await telemetry.getOverview(req.query.force === '1');
      res.json(ov.syncthing ?? null);
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  app.get('/api/diagnostics', (req, res) => {
    if (isReqDemo(req)) {
      res.json(buildDemoDiagnosticsReport(config));
      return;
    }
    res.json(getLatestDiagnosticsReport());
  });

  app.post('/api/diagnostics/run', async (req, res) => {
    const parsed = DiagnosticsRunSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: firstZodIssue(parsed.error) });
      return;
    }
    const body = parsed.data;
    try {
      if (isReqDemo(req)) {
        res.json(buildDemoDiagnosticsReport(config, body));
        return;
      }
      const ov = await telemetry.getOverview();
      const report = await runHomelabDiagnostics(config, ov, body);
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  });

  registerFileRoutes(app, config, isReqDemo, requireFilePin, mutationLimiter, errorMessage);

  registerTailmeshRoutes(app, config, isReqDemo, telemetry);
  registerJobsRoutes(app, config, isReqDemo, requireFilePin, mutationLimiter);
  registerAuditRoutes(app, config, telemetry, isReqDemo);
  registerNotificationRoutes(app, isReqDemo, {
    getOverview: () => telemetry.getOverview(),
    configuredAppIds: new Set(config.apps.map((a) => a.id)),
  });
  registerPreferencesRoutes(app, isReqDemo);

  const clientDist = path.resolve(process.cwd(), 'dist/client');
  if (fs.existsSync(clientDist)) {
    app.use(staticLimiter);
    app.use(precompressedAssets(clientDist));
    app.use(
      express.static(clientDist, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-store');
          } else if (isHashedAsset(clientDist, filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('/{*splat}', staticLimiter, (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Express' default handler renders HTML with stack traces outside production;
  // always answer with a small JSON body instead.
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const status =
      typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 500;
    const safeStatus = status >= 400 && status < 600 ? status : 500;
    if (safeStatus >= 500) {
      logger.error('[homelab-dashboard] unhandled request error', { error: errorMessage(err) });
    }
    const type = (err as { type?: unknown })?.type;
    const message =
      type === 'entity.too.large'
        ? 'Request body too large'
        : type === 'entity.parse.failed'
          ? 'Malformed JSON body'
          : safeStatus >= 500
            ? 'Internal server error'
            : 'Bad request';
    res.status(safeStatus).json({ error: message });
  });

  return { app, telemetry, config };
}

function loadDotEnvIfPresent(envPath = path.resolve(process.cwd(), '.env')): void {
  if (!fs.existsSync(envPath)) return;
  try {
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {
    // Ignore unreadable .env
  }
}

export interface BoundServers {
  servers: http.Server[];
  boundHosts: string[];
  port: number;
  ipv6FallbackWarning?: string;
}

const IPV6_UNAVAILABLE_CODES = new Set(['EAFNOSUPPORT', 'EADDRNOTAVAIL', 'EPROTONOSUPPORT']);

function bindSingleServer(
  server: http.Server,
  port: number,
  host: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

function closeServers(servers: http.Server[]): Promise<void> {
  return Promise.all(
    servers.map(
      (srv) =>
        new Promise<void>((resolve) => {
          srv.close(() => resolve());
          srv.closeAllConnections?.();
        }),
    ),
  ).then(() => undefined);
}

export async function listenOnHosts(
  app: Express,
  hosts: string[],
  port: number,
  options?: {
    allowSecondaryIpv6Fallback?: boolean;
    createServer?: (handler: Express) => http.Server;
    onServer?: (server: http.Server) => void;
  },
): Promise<BoundServers> {
  const createServer = options?.createServer ?? ((handler) => http.createServer(handler));
  const servers: http.Server[] = [];
  const boundHosts: string[] = [];
  let actualPort = port;
  let ipv6FallbackWarning: string | undefined;

  for (let i = 0; i < hosts.length; i++) {
    const host = hosts[i];
    const srv = createServer(app);
    options?.onServer?.(srv);
    try {
      await bindSingleServer(srv, actualPort, host);
      if (i === 0) {
        const addr = srv.address();
        if (addr && typeof addr !== 'string') {
          actualPort = addr.port;
        }
      }
      servers.push(srv);
      boundHosts.push(host);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (
        i > 0 &&
        options?.allowSecondaryIpv6Fallback &&
        host === '::1' &&
        code &&
        IPV6_UNAVAILABLE_CODES.has(code)
      ) {
        ipv6FallbackWarning = `[homelab-dashboard] IPv6 loopback [::1] unavailable (${code}); continuing on ${formatHostForUrl(boundHosts[0])}:${actualPort}`;
        continue;
      }
      await closeServers(servers);
      const tagged = Object.assign(err instanceof Error ? err : new Error(String(err)), {
        bindHost: host,
        bindPort: actualPort,
      });
      throw tagged;
    }
  }

  return { servers, boundHosts, port: actualPort, ipv6FallbackWarning };
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  loadDotEnvIfPresent();
  function fatal(summary: string, err?: unknown): never {
    const detail = err === undefined ? '' : `: ${err instanceof Error ? err.message : String(err)}`;
    logger.error(`[homelab-dashboard] ${summary}${detail}`);
    process.exit(1);
  }

  let loaded: ReturnType<typeof loadHomelabConfig>;
  try {
    loaded = loadHomelabConfig();
  } catch (err) {
    logger.error(`[homelab-dashboard] Configuration error: ${err instanceof Error ? err.message : String(err)}`);
    logger.error(
      '[homelab-dashboard] Configuration reference: https://github.com/hardiksethi22/porchlight/blob/main/docs/configuration.md',
    );
    process.exit(1);
  }
  const port = Number(process.env.PORT) || 3000;
  let hosts: string[];
  try {
    hosts = getBindHosts();
  } catch (err) {
    fatal('Configuration error', err);
  }
  const allowSecondaryIpv6Fallback = !process.env.HOST?.trim();
  const initialDemoMode = loaded.config.demoMode || process.env.DEMO_MODE === 'true' || process.env.HOMELAB_DEMO === 'true';

  try {
    const check = validateStartupSecurity({ bindHosts: hosts, demoMode: initialDemoMode });
    if (check.warning) {
      logger.warn(check.warning);
    }
  } catch (err) {
    fatal('Refusing to start', err);
  }

  const { app, telemetry, config } = createAppRuntime(loaded);
  let wss: ReturnType<typeof attachWebSockets> | undefined;

  void listenOnHosts(app, hosts, port, {
    allowSecondaryIpv6Fallback,
    onServer: (srv) => {
      wss = attachWebSockets(srv, config, telemetry, wss);
    },
  })
    .then((bound) => {
      if (bound.ipv6FallbackWarning) {
        logger.warn(bound.ipv6FallbackWarning);
      }
      for (let i = 0; i < bound.servers.length; i++) {
        const srv = bound.servers[i];
        const boundHost = bound.boundHosts[i];
        srv.on('error', (err: NodeJS.ErrnoException) => {
          fatal(`Server error on ${formatHostForUrl(boundHost)}:${bound.port}`, err);
        });
      }
      telemetry.startPolling();
      const urls = bound.boundHosts.map((h) => `http://${formatHostForUrl(h)}:${bound.port}`).join(', ');
      logger.info(
        `[homelab-dashboard] listening on ${urls} (config: ${loaded.configPath}, mode: ${telemetry.isDemoMode() ? 'demo' : 'live'}, readOnly: ${isReadOnlyMode()}, auth: ${getAuthMode()})`,
      );

      let shuttingDown = false;
      const shutdown = (signal: NodeJS.Signals) => {
        if (shuttingDown) return;
        shuttingDown = true;
        logger.info(`[homelab-dashboard] ${signal} received, shutting down`);
        telemetry.stop();
        if (wss) {
          for (const client of wss.clients) {
            client.close(1001, 'Server shutting down');
          }
        }
        let remaining = bound.servers.length;
        if (remaining === 0) process.exit(0);
        for (const srv of bound.servers) {
          srv.close(() => {
            remaining -= 1;
            if (remaining === 0) process.exit(0);
          });
          srv.closeIdleConnections();
        }
        // SSE streams never finish on their own; give in-flight requests a moment, then cut them.
        setTimeout(() => {
          for (const srv of bound.servers) srv.closeAllConnections();
          if (wss) {
            for (const client of wss.clients) client.terminate();
          }
        }, 1500).unref();
        setTimeout(() => {
          logger.error('[homelab-dashboard] forced exit after shutdown timeout');
          process.exit(1);
        }, 5000).unref();
      };
      process.on('SIGTERM', shutdown);
      process.on('SIGINT', shutdown);
    })
    .catch((err: NodeJS.ErrnoException & { bindHost?: string; bindPort?: number }) => {
      const bindHost = err.bindHost ?? hosts[0];
      const bindPort = err.bindPort ?? port;
      const where = `${formatHostForUrl(bindHost)}:${bindPort}`;
      if (err.code === 'EADDRINUSE') fatal(`${where} is already in use; stop the other process or set PORT`);
      if (err.code === 'EADDRNOTAVAIL') fatal(`${bindHost} is not an address of this machine; check HOST`);
      if (err.code === 'EAFNOSUPPORT' || err.code === 'EPROTONOSUPPORT') {
        fatal(`${bindHost} uses an unsupported address family on this host; check HOST`);
      }
      if (err.code === 'EACCES') fatal(`Permission denied binding ${where}; use a port above 1023`);
      fatal(`Cannot listen on ${where}`, err);
    });
}
