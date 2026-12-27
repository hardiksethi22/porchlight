import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import type { HomelabConfig } from '../../shared/types.js';
import { isReadOnlyMode } from '../auth.js';
import { clearAppIconCache } from '../appIcons.js';
import { createDockerClient, invalidateServerCaches, type TelemetryService } from '../collectors.js';
import { buildDemoLogs } from '../demoData.js';
import { DockerStreamDemuxer } from '../dockerDemux.js';
import { execSshCommand } from '../sshClient.js';
import {
  controlDockerContainers,
  controlDockerStack,
  SAFE_CONTAINER_NAME_RE,
} from '../stackControl.js';
import { NodeIdSchema } from '../validation.js';
import { CONTAINER_NAME_RE } from '../wsHandlers.js';

const SELF_PROTECTED_CONTAINERS = new Set(['porchlight', 'the-house-tour']);

function isSelfControlBlocked(names: string[]): string | null {
  if (process.env.ALLOW_SELF_CONTROL === 'true' || process.env.ALLOW_SELF_CONTROL === '1') {
    return null;
  }
  return names.find((n) => SELF_PROTECTED_CONTAINERS.has(n.trim().toLowerCase())) ?? null;
}

const StackControlSchema = z.object({
  serverId: NodeIdSchema,
  stack: NodeIdSchema,
  action: z.enum(['stop', 'start']),
});

const ContainerControlSchema = z.object({
  targets: z
    .array(
      z.object({
        serverId: NodeIdSchema,
        containerName: z.string().regex(SAFE_CONTAINER_NAME_RE, 'Invalid container name'),
      }),
    )
    .min(1, 'Select at least one container')
    .max(32, 'Too many containers in a single batch'),
  action: z.enum(['stop', 'start', 'restart']),
});

function firstZodIssue(err: z.ZodError): string {
  const issue = err.issues[0];
  if (!issue) return 'Invalid request body';
  const where = issue.path.length ? `${issue.path.join('.')}: ` : '';
  return `${where}${issue.message}`;
}

export function registerContainerRoutes(
  app: Express,
  config: HomelabConfig,
  telemetry: TelemetryService,
  isReqDemo: (req: Request) => boolean,
  requirePin: (req: Request, res: Response) => boolean,
  mutationLimiter: RequestHandler,
  errorMessage: (err: unknown) => string,
): void {
  app.post('/api/stacks/control', mutationLimiter, async (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Stack control is disabled in READ_ONLY mode' });
      return;
    }
    if (!requirePin(req, res)) return;
    const parsed = StackControlSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: firstZodIssue(parsed.error) });
      return;
    }
    const { serverId, stack, action } = parsed.data;
    if (action === 'stop' && isSelfControlBlocked([stack])) {
      res.status(400).json({
        error: `Stopping stack '${stack}' from inside the dashboard is blocked (set ALLOW_SELF_CONTROL=true to override).`,
      });
      return;
    }
    const server = config.servers.find((s) => s.id === serverId);
    if (!server || server.docker.mode === 'none') {
      res.status(404).json({ error: 'Docker-enabled server not found' });
      return;
    }
    if (isReqDemo(req)) {
      res.json({ ok: true, demoMode: true, serverId, stack, action, configFiles: [] });
      return;
    }
    try {
      const result = await controlDockerStack(server, stack, action);
      clearAppIconCache();
      invalidateServerCaches(server.id);
      const overview = await telemetry.getOverview(true, { fresh: true });
      res.json({ ok: true, ...result, overview });
    } catch (err) {
      const msg = errorMessage(err);
      const status = msg.toLowerCase().includes('not found') ? 404 : 502;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/containers/control', mutationLimiter, async (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Container control is disabled in READ_ONLY mode' });
      return;
    }
    if (!requirePin(req, res)) return;
    const parsed = ContainerControlSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: firstZodIssue(parsed.error) });
      return;
    }
    const { targets, action } = parsed.data;
    if (action === 'stop' || action === 'restart') {
      const blocked = isSelfControlBlocked(targets.map((t) => t.containerName));
      if (blocked) {
        res.status(400).json({
          error: `Controlling dashboard container '${blocked}' (${action}) from inside itself is blocked (set ALLOW_SELF_CONTROL=true to override).`,
        });
        return;
      }
    }
    const grouped = new Map<string, string[]>();
    for (const t of targets) {
      const list = grouped.get(t.serverId) ?? [];
      if (!list.includes(t.containerName)) list.push(t.containerName);
      grouped.set(t.serverId, list);
    }

    if (isReqDemo(req)) {
      res.json({
        ok: true,
        demoMode: true,
        action,
        results: Array.from(grouped.entries()).map(([serverId, containerNames]) => ({
          serverId,
          containerNames,
          ok: true,
        })),
      });
      return;
    }

    const settled = await Promise.all(
      Array.from(grouped.entries()).map(async ([serverId, containerNames]) => {
        const server = config.servers.find((s) => s.id === serverId);
        if (!server || server.docker.mode === 'none') {
          return { serverId, containerNames, ok: false, error: 'Docker-enabled server not found' };
        }
        try {
          await controlDockerContainers(server, containerNames, action);
          clearAppIconCache();
          invalidateServerCaches(server.id);
          return { serverId, containerNames, ok: true };
        } catch (err) {
          return { serverId, containerNames, ok: false, error: errorMessage(err) };
        }
      }),
    );

    const anyOk = settled.some((r) => r.ok);
    const allOk = settled.every((r) => r.ok);
    let overview;
    if (anyOk) {
      overview = await telemetry.getOverview(true, { fresh: true }).catch(() => undefined);
    }
    res.status(anyOk ? 200 : 502).json({
      ok: allOk,
      action,
      results: settled,
      ...(overview ? { overview } : {}),
    });
  });

  app.get('/api/logs/:serverId/:container', async (req: express.Request, res: express.Response) => {
    const { serverId, container } = req.params;
    const tail = Math.min(1000, Math.max(10, Number(req.query.tail) || 150));
    const server = config.servers.find((s) => s.id === serverId);

    if (!server || typeof container !== 'string' || !CONTAINER_NAME_RE.test(container)) {
      res.status(400).json({ error: 'Invalid serverId or container name' });
      return;
    }

    if (isReqDemo(req)) {
      res.json({ lines: buildDemoLogs(container, server.id), source: 'demo' });
      return;
    }

    const docker = createDockerClient(server);
    if (docker) {
      try {
        const raw = (await docker.getContainer(container).logs({
          follow: false,
          stdout: true,
          stderr: true,
          tail,
          timestamps: true,
        })) as unknown as Buffer;
        const demuxer = new DockerStreamDemuxer();
        const chunks = demuxer.push(Buffer.isBuffer(raw) ? raw : Buffer.from(raw));
        const rest = demuxer.flush();
        if (rest) chunks.push(rest);
        const lines = chunks.join('').split(/\r?\n/).filter(Boolean);
        res.json({ lines, source: 'docker-api' });
        return;
      } catch {
        // Fallback to SSH if socket-proxy blocks /logs
      }
    }

    if (server.ssh?.enabled) {
      try {
        const out = await execSshCommand(
          server,
          `docker logs --tail ${tail} --timestamps '${container}' 2>&1`,
          7000,
        );
        res.json({ lines: out.split(/\r?\n/).filter(Boolean), source: 'ssh' });
        return;
      } catch (err) {
        res.status(502).json({ error: errorMessage(err) });
        return;
      }
    }

    res.status(503).json({ error: 'No log transport available for this server' });
  });
}
