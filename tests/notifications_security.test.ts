import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { extractUpstreamErrorDetail, sendPinnedPostRequest } from '../server/notifications/dispatch.js';
import {
  isBlockedMetadataAddress,
  isInQuietHours,
  redactNotificationSecret,
  sanitizeNotificationHeader,
  signWebhookPayload,
  stripSurroundingSlashes,
  stripTrailingSlashes,
  validateNotificationEndpointUrl,
  validateTelegramConfig,
} from '../server/notifications/security.js';

describe('isBlockedMetadataAddress', () => {
  it('blocks IPv4, IPv4-mapped IPv6, and IPv6 cloud metadata addresses while allowing tailnet and loopback', () => {
    expect(isBlockedMetadataAddress('169.254.169.254')).toBe(true);
    expect(isBlockedMetadataAddress('169.254.170.2')).toBe(true);
    expect(isBlockedMetadataAddress('100.100.100.200')).toBe(true);
    expect(isBlockedMetadataAddress('::ffff:169.254.169.254')).toBe(true);
    expect(isBlockedMetadataAddress('fd00:ec2::254')).toBe(true);
    expect(isBlockedMetadataAddress('fe80::1')).toBe(false);
    expect(isBlockedMetadataAddress('127.0.0.1')).toBe(false);
    expect(isBlockedMetadataAddress('100.68.44.107')).toBe(false);
    expect(isBlockedMetadataAddress('192.168.1.50')).toBe(false);
  });
});

describe('validateNotificationEndpointUrl', () => {
  it('accepts valid self-hosted HTTP(S) endpoints and rejects unsafe schemes, credentials, and metadata hosts', async () => {
    const noopLookup = async () => [{ address: '100.68.44.107', family: 4 }];
    expect(await validateNotificationEndpointUrl('http://100.68.44.107:8086/', 'ntfy', noopLookup)).toEqual({
      ok: true,
      url: 'http://100.68.44.107:8086',
      resolvedAddress: { address: '100.68.44.107', family: 4 },
    });
    expect(await validateNotificationEndpointUrl('https://ntfy.sh', 'ntfy', async () => [{ address: '1.1.1.1', family: 4 }])).toEqual({
      ok: true,
      url: 'https://ntfy.sh',
      resolvedAddress: { address: '1.1.1.1', family: 4 },
    });

    for (const bad of [
      '',
      'not-a-url',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'ftp://example.com/hook',
      'https://user:pass@example.com/hook',
      'http://169.254.169.254/latest/meta-data/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://100.100.100.200/latest/meta-data/',
      'http://[::ffff:169.254.169.254]/latest/',
    ]) {
      expect((await validateNotificationEndpointUrl(bad, 'webhook', noopLookup)).ok, bad).toBe(false);
    }

    // DNS rebinding to metadata IP must be blocked
    const metadataDns = async () => [{ address: '169.254.169.254', family: 4 }];
    const rebindRes = await validateNotificationEndpointUrl('https://evil.example/hook', 'webhook', metadataDns);
    expect(rebindRes.ok).toBe(false);
  });

  it('enforces official HTTPS Discord webhook hosts and path prefix', async () => {
    const publicDns = async () => [{ address: '162.159.136.232', family: 4 }];
    const good = await validateNotificationEndpointUrl(
      'https://discord.com/api/webhooks/123456789/abcdef_token-123',
      'discord',
      publicDns,
    );
    expect(good.ok).toBe(true);

    expect(
      (await validateNotificationEndpointUrl('http://discord.com/api/webhooks/123/abc', 'discord', publicDns)).ok,
    ).toBe(false);
    expect(
      (await validateNotificationEndpointUrl('https://evil.com/api/webhooks/123/abc', 'discord', publicDns)).ok,
    ).toBe(false);
    expect(
      (await validateNotificationEndpointUrl('https://discord.com/users/me', 'discord', publicDns)).ok,
    ).toBe(false);
  });
});

describe('validateTelegramConfig', () => {
  it('accepts valid bot tokens and chat IDs and rejects traversal or injection inputs', () => {
    expect(
      validateTelegramConfig('123456789:AAH_abcdefghijklmnopqrstuvwxyz12345', '-1001234567890'),
    ).toEqual({ ok: true });
    expect(
      validateTelegramConfig('123456789:AAH_abcdefghijklmnopqrstuvwxyz12345', '@my_homelab_alerts'),
    ).toEqual({ ok: true });

    expect(validateTelegramConfig('bad/../token', '-1001234567890').ok).toBe(false);
    expect(validateTelegramConfig('123456789:AAH_abcdefghijklmnopqrstuvwxyz12345', 'chat?parse_mode=html').ok).toBe(false);
    expect(validateTelegramConfig('', '12345').ok).toBe(false);
    expect(validateTelegramConfig('123456789:AAH_abcdefghijklmnopqrstuvwxyz12345', '').ok).toBe(false);
  });
});

describe('header sanitization, secret redaction, HMAC signing, and quiet hours', () => {
  it('strips CRLF and control characters from HTTP headers and bounds length', () => {
    expect(sanitizeNotificationHeader('Alert\r\nX-Injected: yes\u0000!', 20)).toBe('Alert X-Injected: ye');
    expect(sanitizeNotificationHeader('a'.repeat(200), 120)).toHaveLength(120);
  });

  it('redacts sensitive tokens and URLs from error strings', () => {
    const token = '123456:AAHsuperSecretBotTokenValue123456789';
    const raw = `Request to https://api.telegram.org/bot${token}/sendMessage failed with bearer my-ntfy-secret`;
    const safe = redactNotificationSecret(raw, [token, 'my-ntfy-secret']);
    expect(safe).not.toContain(token);
    expect(safe).not.toContain('my-ntfy-secret');
    expect(safe).toContain('[redacted]');
  });

  it('produces the exact HMAC-SHA256 signature for webhook payloads', () => {
    // Hand-checked HMAC-SHA256("test-secret", "1700000000.{\"ok\":true}")
    const sig = signWebhookPayload('test-secret', '1700000000', '{"ok":true}');
    expect(sig).toBe('sha256=e00af05ced77fd14c24ad92b550cd513693939af637a094ea86bcfc6681451b0');
    expect(signWebhookPayload('test-secret', '1700000000', '{"ok":true}')).toBe(sig);
    expect(signWebhookPayload('other-secret', '1700000000', '{"ok":true}')).not.toBe(sig);
  });

  it('evaluates quiet hours for daytime and overnight wraparound windows', () => {
    expect(isInQuietHours({ enabled: false, startHour: 22, endHour: 7, allowCritical: true }, 23)).toBe(false);
    expect(isInQuietHours({ enabled: true, startHour: 22, endHour: 7, allowCritical: true }, 22)).toBe(true);
    expect(isInQuietHours({ enabled: true, startHour: 22, endHour: 7, allowCritical: true }, 3)).toBe(true);
    expect(isInQuietHours({ enabled: true, startHour: 22, endHour: 7, allowCritical: true }, 7)).toBe(false);
    expect(isInQuietHours({ enabled: true, startHour: 22, endHour: 7, allowCritical: true }, 14)).toBe(false);
    expect(isInQuietHours({ enabled: true, startHour: 9, endHour: 17, allowCritical: true }, 12)).toBe(true);
    expect(isInQuietHours({ enabled: true, startHour: 9, endHour: 17, allowCritical: true }, 17)).toBe(false);
  });

  it('strips leading and trailing slashes linearly without regex backtracking', () => {
    expect(stripTrailingSlashes('https://ntfy.sh///')).toBe('https://ntfy.sh');
    expect(stripTrailingSlashes('https://ntfy.sh')).toBe('https://ntfy.sh');
    expect(stripTrailingSlashes('///')).toBe('');
    expect(stripSurroundingSlashes('///alerts///')).toBe('alerts');
    expect(stripSurroundingSlashes('alerts')).toBe('alerts');
    expect(stripSurroundingSlashes(`${'/'.repeat(5000)}x${'/'.repeat(5000)}`)).toBe('x');
  });

  it('pins outbound POST requests to the validated address and does not follow redirects', async () => {
    let seenHost = '';
    let seenBody = '';
    const server = http.createServer((req, res) => {
      seenHost = req.headers.host ?? '';
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        seenBody = Buffer.concat(chunks).toString('utf8');
        if (req.url === '/redir') {
          res.writeHead(302, { Location: 'http://127.0.0.1:9/evil' });
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const controller = new AbortController();
      // Hostname does not resolve in DNS; pinned resolvedAddress must route straight to 127.0.0.1.
      const ok = await sendPinnedPostRequest({
        url: `http://rebind.invalid:${port}/hook`,
        headers: { 'Content-Type': 'application/json' },
        body: '{"ping":1}',
        signal: controller.signal,
        resolvedAddress: { address: '127.0.0.1', family: 4 },
      });
      expect(ok).toEqual({ ok: true, status: 200 });
      expect(seenHost).toBe(`rebind.invalid:${port}`);
      expect(seenBody).toBe('{"ping":1}');

      const redir = await sendPinnedPostRequest({
        url: `http://rebind.invalid:${port}/redir`,
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: controller.signal,
        resolvedAddress: { address: '127.0.0.1', family: 4 },
      });
      expect(redir).toEqual({ ok: false, status: 302 });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('extracts and redacts upstream JSON error descriptions safely', () => {
    const token = '123456789:AAHsuperSecretBotTokenValue12345';
    expect(
      extractUpstreamErrorDetail(
        JSON.stringify({ ok: false, description: "Forbidden: the bot can't send messages to the bot" }),
        [token],
      ),
    ).toBe("Forbidden: the bot can't send messages to the bot");
    expect(
      extractUpstreamErrorDetail(
        JSON.stringify({ error: `invalid token ${token}\r\nX-Evil: 1` }),
        [token],
      ),
    ).toBe('invalid token [redacted] X-Evil: 1');
    expect(extractUpstreamErrorDetail('<html>502 Bad Gateway</html>', [])).toBe('');
  });
});
