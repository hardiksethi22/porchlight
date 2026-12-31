import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildChannelPayload,
  buildStaticDemoNotificationsSnapshot,
  createEmptyChannelDraft,
  formatMuteRemaining,
  getProviderMeta,
  validateChannelDraft,
} from '../client/src/utils/notifications.js';
import {
  copyToClipboard,
  subscribeClipboardToasts,
  type ClipboardToastEvent,
} from '../client/src/utils/clipboard.js';
import {
  loadUiPreferences,
  registerPreferencesRoutes,
  resolvePreferencesFilePath,
  saveUiPreferences,
} from '../server/routes/preferences.js';

describe('notification client helpers', () => {
  it('validates drafts and builds payloads for every channel kind', () => {
    expect(getProviderMeta('ntfy').kind).toBe('ntfy');
    expect(getProviderMeta('gotify').secretRequired).toBe(true);

    const ntfy = createEmptyChannelDraft('ntfy');
    expect(validateChannelDraft(ntfy)).toMatch(/name/i);
    ntfy.name = 'Ops';
    ntfy.topic = 'bad topic!';
    expect(validateChannelDraft(ntfy)).toMatch(/topic/i);
    ntfy.topic = '/ops-alerts/';
    ntfy.secret = 'tk_123';
    expect(validateChannelDraft(ntfy)).toBeNull();
    expect(buildChannelPayload(ntfy, false)).toMatchObject({
      kind: 'ntfy',
      topic: 'ops-alerts',
      secret: 'tk_123',
      enabled: true,
    });

    const tg = createEmptyChannelDraft('telegram');
    tg.name = 'TG';
    expect(validateChannelDraft(tg)).toMatch(/token/i);
    tg.secret = '123:abc';
    expect(validateChannelDraft(tg)).toMatch(/chat id/i);
    tg.chatId = '@team';
    expect(validateChannelDraft(tg)).toBeNull();
    expect(buildChannelPayload(tg, true)).not.toHaveProperty('kind');

    const discord = createEmptyChannelDraft('discord');
    discord.name = 'Disc';
    expect(validateChannelDraft(discord)).toMatch(/webhook/i);
    discord.secret = 'http://insecure';
    expect(validateChannelDraft(discord)).toMatch(/https/i);
    discord.secret = 'https://discord.com/api/webhooks/1/2';
    expect(validateChannelDraft(discord)).toBeNull();

    const gotify = createEmptyChannelDraft('gotify');
    gotify.name = 'Got';
    expect(validateChannelDraft(gotify)).toMatch(/server URL/i);
    gotify.endpoint = 'https://gotify.local/';
    expect(validateChannelDraft(gotify)).toMatch(/token/i);
    gotify.secret = 'app-tok';
    expect(validateChannelDraft(gotify)).toBeNull();
    expect(buildChannelPayload(gotify, false).endpoint).toBe('https://gotify.local');

    const wh = createEmptyChannelDraft('webhook');
    wh.name = 'Hook';
    expect(validateChannelDraft(wh)).toMatch(/webhook URL/i);
    wh.endpoint = 'https://hooks.local/p/';
    wh.webhookHeader = 'bad header!';
    expect(validateChannelDraft(wh)).toMatch(/header/i);
    wh.webhookHeader = 'X-Custom-Token';
    expect(validateChannelDraft(wh)).toBeNull();
    expect(buildChannelPayload(wh, true)).toMatchObject({
      endpoint: 'https://hooks.local/p',
      webhookHeader: 'X-Custom-Token',
    });
  });

  it('formats remaining mute windows and returns synthetic demo snapshot', () => {
    const now = Date.UTC(2026, 0, 1, 12, 0, 0);
    expect(formatMuteRemaining(null, now)).toBeNull();
    expect(formatMuteRemaining(new Date(now - 1000).toISOString(), now)).toBeNull();
    expect(formatMuteRemaining(new Date(now + 15 * 60_000).toISOString(), now)).toBe('15m left');
    expect(formatMuteRemaining(new Date(now + 120 * 60_000).toISOString(), now)).toBe('2h left');
    expect(formatMuteRemaining(new Date(now + 135 * 60_000).toISOString(), now)).toBe('2h 15m left');
    expect(buildStaticDemoNotificationsSnapshot().channels.length).toBeGreaterThan(0);
  });
});

describe('ui preferences persistence', () => {
  const dirs: string[] = [];
  const origEnv = process.env.HOMELAB_PREFERENCES_FILE;

  afterEach(() => {
    if (origEnv === undefined) delete process.env.HOMELAB_PREFERENCES_FILE;
    else process.env.HOMELAB_PREFERENCES_FILE = origEnv;
    while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it('resolves env override, data dir, and config dir paths', () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'porch-prefs-'));
    dirs.push(cwd);
    delete process.env.HOMELAB_PREFERENCES_FILE;
    expect(resolvePreferencesFilePath(cwd)).toBe(path.resolve(cwd, 'config/ui-prefs.json'));
    fs.mkdirSync(path.join(cwd, 'data'));
    expect(resolvePreferencesFilePath(cwd)).toBe(path.join(cwd, 'data', 'ui-prefs.json'));
    process.env.HOMELAB_PREFERENCES_FILE = path.join(cwd, 'custom.json');
    expect(resolvePreferencesFilePath(cwd)).toBe(path.join(cwd, 'custom.json'));
  });

  it('returns empty object when missing or corrupted and merges valid saves atomically', () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'porch-prefs-'));
    dirs.push(cwd);
    const prefsFile = path.join(cwd, 'ui-prefs.json');
    process.env.HOMELAB_PREFERENCES_FILE = prefsFile;

    expect(loadUiPreferences(cwd)).toEqual({});
    fs.writeFileSync(prefsFile, '{not-json');
    expect(loadUiPreferences(cwd)).toEqual({});
    fs.writeFileSync(prefsFile, JSON.stringify({ refreshIntervalSec: 9999 }));
    expect(loadUiPreferences(cwd)).toEqual({});

    const first = saveUiPreferences({ theme: 'old-house', compactCards: true }, cwd);
    expect(first.theme).toBe('old-house');
    expect(first.updatedAt).toBeTruthy();

    const second = saveUiPreferences({ refreshIntervalSec: 15 }, cwd);
    expect(second.theme).toBe('old-house');
    expect(second.compactCards).toBe(true);
    expect(second.refreshIntervalSec).toBe(15);
    expect(loadUiPreferences(cwd).theme).toBe('old-house');
  });

  it('registers GET and PUT preferences routes with demo, read-only, and validation handling', () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'porch-prefs-route-'));
    dirs.push(cwd);
    const prevRo = process.env.READ_ONLY;
    process.env.HOMELAB_PREFERENCES_FILE = path.join(cwd, 'ui-prefs.json');

    const handlers = new Map<string, (req: Request, res: Response) => void>();
    const fakeApp = {
      get: (p: string, h: (req: Request, res: Response) => void) => handlers.set(`GET ${p}`, h),
      put: (p: string, h: (req: Request, res: Response) => void) => handlers.set(`PUT ${p}`, h),
    } as unknown as Express;
    let demo = true;
    registerPreferencesRoutes(fakeApp, () => demo);

    const makeRes = () => {
      const res = {
        statusCode: 200,
        body: undefined as unknown,
        status: vi.fn((code: number) => {
          res.statusCode = code;
          return res;
        }),
        json: vi.fn((payload: unknown) => {
          res.body = payload;
          return res;
        }),
      };
      return res;
    };

    try {
      const getDemo = makeRes();
      handlers.get('GET /api/preferences')!({} as Request, getDemo as unknown as Response);
      expect(getDemo.body).toMatchObject({ preferences: {}, demoMode: true });

      process.env.READ_ONLY = 'true';
      const putRo = makeRes();
      handlers.get('PUT /api/preferences')!({ body: { theme: 'graphite' } } as Request, putRo as unknown as Response);
      expect(putRo.statusCode).toBe(403);

      process.env.READ_ONLY = 'false';
      const putBad = makeRes();
      handlers.get('PUT /api/preferences')!({ body: { refreshIntervalSec: 999 } } as Request, putBad as unknown as Response);
      expect(putBad.statusCode).toBe(400);

      const putDemo = makeRes();
      handlers.get('PUT /api/preferences')!({ body: { theme: 'obsidian' } } as Request, putDemo as unknown as Response);
      expect(putDemo.body).toMatchObject({ demoMode: true, preferences: { theme: 'obsidian' } });

      demo = false;
      const putLive = makeRes();
      handlers.get('PUT /api/preferences')!({ body: { theme: 'old-house' } } as Request, putLive as unknown as Response);
      expect(putLive.body).toMatchObject({ preferences: { theme: 'old-house' } });

      const getLive = makeRes();
      handlers.get('GET /api/preferences')!({} as Request, getLive as unknown as Response);
      expect(getLive.body).toMatchObject({ preferences: { theme: 'old-house' } });

      const putTooLarge = makeRes();
      const oversized = {
        savedLayouts: Array.from({ length: 12 }, (_, i) => ({
          id: `l-${i}`,
          name: `Layout ${i}`,
          widgets: Array.from({ length: 24 }, (_, j) => ({
            id: `w-${j}`,
            kind: 'notes',
            title: 'x'.repeat(60),
            appId: 'a'.repeat(80),
            serverId: 's'.repeat(80),
          })),
        })),
      };
      handlers.get('PUT /api/preferences')!({ body: oversized } as Request, putTooLarge as unknown as Response);
      expect(putTooLarge.statusCode).toBe(400);
    } finally {
      if (prevRo === undefined) delete process.env.READ_ONLY;
      else process.env.READ_ONLY = prevRo;
    }
  });
});

describe('clipboard helper', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses navigator.clipboard on secure contexts and emits toast events', async () => {
    const events: ClipboardToastEvent[] = [];
    const unsubscribe = subscribeClipboardToasts((e) => events.push(e));
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('window', { isSecureContext: true });
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    expect(await copyToClipboard('hello', { toastLabel: 'Copied URL' })).toBe(true);
    expect(writeText).toHaveBeenCalledWith('hello');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ message: 'Copied URL', success: true });

    writeText.mockRejectedValueOnce(new Error('denied'));
    vi.stubGlobal('document', undefined);
    expect(await copyToClipboard('nope')).toBe(false);
    expect(events[1]).toMatchObject({ success: false });

    expect(await copyToClipboard('quiet', { silent: true })).toBe(true);
    expect(events).toHaveLength(2);
    unsubscribe();
    expect(await copyToClipboard('after-unsub')).toBe(true);
    expect(events).toHaveLength(2);
  });
});
