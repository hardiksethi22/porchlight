import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request } from 'express';
import { z } from 'zod';
import type { UiPreferencesPayload } from '../../shared/preferences.js';
import { isReadOnlyMode } from '../auth.js';
import { writeFileAtomicSync } from '../atomicWrite.js';

const MAX_PREFS_BYTES = 64 * 1024;

const WidgetKindSchema = z.enum([
  'cpu-trend',
  'memory-leaders',
  'storage-overview',
  'jobs-pulse',
  'dns-sync',
  'media-photos',
  'tailmesh-drift',
  'audit-pulse',
  'updates-queue',
  'active-alerts',
  'host-matrix',
  'app-stats',
  'notes',
]);

const WidgetConfigSchema = z.object({
  id: z.string().trim().min(1).max(80),
  kind: WidgetKindSchema,
  appId: z.string().trim().max(80).optional(),
  title: z.string().trim().max(60).optional(),
  serverId: z.string().trim().max(80).optional(),
  size: z.enum(['sm', 'md', 'lg']).optional(),
  hideOnMobile: z.boolean().optional(),
});

const LayoutPresetSchema = z.object({
  id: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(40),
  widgets: z.array(WidgetConfigSchema).max(24),
  compactOverview: z.boolean().optional(),
});

const UiPreferencesSchema = z.object({
  widgets: z.array(WidgetConfigSchema).max(24).optional(),
  savedLayouts: z.array(LayoutPresetSchema).max(12).optional(),
  activePresetId: z.string().trim().max(60).optional(),
  favoriteAppIds: z.array(z.string().trim().max(80)).max(60).optional(),
  compactOverview: z.boolean().optional(),
  theme: z.string().trim().max(40).optional(),
  backdropDim: z.number().min(0).max(100).optional(),
  flowSpeedSec: z.number().min(1).max(30).optional(),
  refreshIntervalSec: z.number().min(2).max(120).optional(),
  compactCards: z.boolean().optional(),
  showMascots: z.boolean().optional(),
});

export function resolvePreferencesFilePath(cwd = process.cwd()): string {
  if (process.env.HOMELAB_PREFERENCES_FILE?.trim()) {
    return process.env.HOMELAB_PREFERENCES_FILE.trim();
  }
  const dataDir = path.resolve(cwd, 'data');
  if (fs.existsSync(dataDir)) {
    return path.join(dataDir, 'ui-prefs.json');
  }
  return path.resolve(cwd, 'config/ui-prefs.json');
}

export function loadUiPreferences(cwd = process.cwd()): UiPreferencesPayload {
  const filePath = resolvePreferencesFilePath(cwd);
  if (!fs.existsSync(filePath)) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
    const parsed = UiPreferencesSchema.safeParse(raw);
    if (!parsed.success) return {};
    return {
      ...parsed.data,
      updatedAt:
        typeof (raw as { updatedAt?: unknown })?.updatedAt === 'string'
          ? (raw as { updatedAt: string }).updatedAt
          : undefined,
    };
  } catch {
    return {};
  }
}

export function saveUiPreferences(patch: UiPreferencesPayload, cwd = process.cwd()): UiPreferencesPayload {
  const current = loadUiPreferences(cwd);
  const next: UiPreferencesPayload = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  const serialized = JSON.stringify(next, null, 2);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_PREFS_BYTES) {
    throw new Error('Preferences payload exceeds 64 KB limit');
  }
  writeFileAtomicSync(resolvePreferencesFilePath(cwd), serialized, 0o600);
  return next;
}

export function registerPreferencesRoutes(
  app: Express,
  isReqDemo: (req: Request) => boolean,
): void {
  app.get('/api/preferences', (req, res) => {
    if (isReqDemo(req)) {
      res.json({ preferences: {}, readOnly: isReadOnlyMode(), demoMode: true });
      return;
    }
    res.json({ preferences: loadUiPreferences(), readOnly: isReadOnlyMode() });
  });

  app.put('/api/preferences', (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Preference sync disabled in READ_ONLY mode' });
      return;
    }
    const parsed = UiPreferencesSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid preferences payload' });
      return;
    }
    if (isReqDemo(req)) {
      res.json({ preferences: parsed.data, demoMode: true });
      return;
    }
    try {
      const saved = saveUiPreferences(parsed.data);
      res.json({ preferences: saved });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });
}
