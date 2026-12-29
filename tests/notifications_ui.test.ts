import { describe, expect, it } from 'vitest';
import {
  buildChannelPayload,
  formatMuteRemaining,
  NOTIFICATION_PROVIDER_META,
  validateChannelDraft,
} from '../client/src/utils/notifications.js';

describe('notification client helpers', () => {
  it('defines concise metadata for every supported provider including ntfy and telegram', () => {
    expect(NOTIFICATION_PROVIDER_META.map((p) => p.kind)).toEqual([
      'ntfy',
      'telegram',
      'discord',
      'gotify',
      'webhook',
    ]);
    for (const meta of NOTIFICATION_PROVIDER_META) {
      expect(meta.label.length).toBeGreaterThan(0);
      expect(meta.secretLabel.length).toBeGreaterThan(0);
    }
  });

  it('validates minimal required fields per provider before submit', () => {
    expect(
      validateChannelDraft({
        kind: 'ntfy',
        name: 'Phone',
        endpoint: 'https://ntfy.sh',
        topic: 'my-alerts',
        chatId: '',
        webhookHeader: '',
        secret: '',
        minSeverity: 'info',
        sendRecovery: true,
      }),
    ).toBeNull();

    expect(
      validateChannelDraft({
        kind: 'ntfy',
        name: 'Phone',
        endpoint: 'https://ntfy.sh',
        topic: 'bad topic!',
        chatId: '',
        webhookHeader: '',
        secret: '',
        minSeverity: 'info',
        sendRecovery: true,
      }),
    ).toMatch(/topic/i);

    expect(
      validateChannelDraft({
        kind: 'telegram',
        name: 'Ops',
        endpoint: '',
        topic: '',
        chatId: '',
        webhookHeader: '',
        secret: '123456:ABC',
        minSeverity: 'warning',
        sendRecovery: true,
      }),
    ).toMatch(/chat id/i);

    // Editing an existing channel may omit secret to keep the stored secret unchanged
    expect(
      validateChannelDraft(
        {
          kind: 'discord',
          name: 'Discord',
          endpoint: '',
          topic: '',
          chatId: '',
          webhookHeader: '',
          secret: '',
          minSeverity: 'critical',
          sendRecovery: false,
        },
        true,
      ),
    ).toBeNull();
  });

  it('builds create/update payloads omitting blank secrets on edit', () => {
    const createPayload = buildChannelPayload(
      {
        kind: 'ntfy',
        name: '  Home ntfy  ',
        endpoint: 'https://ntfy.sh/',
        topic: '/lab-alerts/',
        chatId: '',
        webhookHeader: '',
        secret: '  tk_123  ',
        minSeverity: 'warning',
        sendRecovery: true,
      },
      false,
    );
    expect(createPayload).toEqual({
      name: 'Home ntfy',
      kind: 'ntfy',
      enabled: true,
      minSeverity: 'warning',
      sendRecovery: true,
      endpoint: 'https://ntfy.sh',
      topic: 'lab-alerts',
      secret: 'tk_123',
    });

    const editPayload = buildChannelPayload(
      {
        kind: 'telegram',
        name: 'Ops TG',
        endpoint: '',
        topic: '',
        chatId: '-1001234',
        webhookHeader: '',
        secret: '   ',
        minSeverity: 'info',
        sendRecovery: false,
      },
      true,
    );
    expect(editPayload).not.toHaveProperty('secret');
    expect(editPayload).toMatchObject({
      name: 'Ops TG',
      chatId: '-1001234',
      sendRecovery: false,
    });
  });

  it('formats remaining mute time cleanly', () => {
    const now = Date.parse('2026-12-29T10:00:00.000Z');
    expect(formatMuteRemaining(null, now)).toBeNull();
    expect(formatMuteRemaining('2026-12-29T09:59:00.000Z', now)).toBeNull();
    expect(formatMuteRemaining('2026-12-29T10:45:00.000Z', now)).toBe('45m left');
    expect(formatMuteRemaining('2026-12-29T12:30:00.000Z', now)).toBe('2h 30m left');
    expect(formatMuteRemaining('2026-12-29T12:00:00.000Z', now)).toBe('2h left');
  });
});
