import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerConfig } from '../shared/types.js';
import * as sshClient from '../server/sshClient.js';
import { controlDockerContainers, defaultStackTransport, SAFE_CONTAINER_NAME_RE } from '../server/stackControl.js';

const mockServer: ServerConfig = {
  id: 'srv-1',
  name: 'Primary Node',
  hostname: 'srv-1',
  role: 'Docker Host',
  mascot: 'cloud-chan',
  accent: 'sky',
  os: 'Ubuntu 24.04',
  arch: 'x86_64',
  specs: { cores: 4, cpuModel: 'x86_64', memoryGb: 8, diskGb: 200 },
  tailscaleIp: '100.64.0.10',
  metricsMode: 'ssh-linux',
  docker: { mode: 'ssh' },
  ssh: { enabled: true, host: '100.64.0.10', port: 22, username: 'ops' },
};

describe('controlDockerContainers', () => {
  it('validates safe container names strictly', () => {
    expect(SAFE_CONTAINER_NAME_RE.test('jellyfin')).toBe(true);
    expect(SAFE_CONTAINER_NAME_RE.test('uptime-kuma_1.0')).toBe(true);
    expect(SAFE_CONTAINER_NAME_RE.test('bad;rm -rf /')).toBe(false);
    expect(SAFE_CONTAINER_NAME_RE.test('-leading-dash')).toBe(false);
    expect(SAFE_CONTAINER_NAME_RE.test('has space')).toBe(false);
  });

  it('deduplicates and runs a single safe docker command per server', async () => {
    const runCommand = vi.fn().mockResolvedValue('');
    const res = await controlDockerContainers(
      mockServer,
      ['radarr', 'sonarr', 'radarr'],
      'stop',
      { runCommand },
    );
    expect(runCommand).toHaveBeenCalledTimes(1);
    expect(runCommand).toHaveBeenCalledWith(mockServer, "docker stop -- 'radarr' 'sonarr'", 30000);
    expect(res).toEqual({
      serverId: 'srv-1',
      containerNames: ['radarr', 'sonarr'],
      action: 'stop',
    });
  });

  it('rejects empty or unsafe container lists before running transport', async () => {
    const runCommand = vi.fn();
    await expect(controlDockerContainers(mockServer, [], 'restart', { runCommand })).rejects.toThrow(/required/i);
    await expect(
      controlDockerContainers(mockServer, ['ok', 'bad$(id)'], 'start', { runCommand }),
    ).rejects.toThrow(/unsafe/i);
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('falls back to host SSH when a local binary is missing (ENOENT)', async () => {
    const spy = vi.spyOn(sshClient, 'execSshCommand').mockResolvedValue('ok');
    const localServer: ServerConfig = { ...mockServer, metricsMode: 'local-linux' };
    try {
      const out = await defaultStackTransport.runArgs!(localServer, 'nonexistent-docker-cli-bin-xyz', ['ps'], 5000);
      expect(out).toBe('ok');
      expect(spy).toHaveBeenCalledWith(localServer, "'nonexistent-docker-cli-bin-xyz' 'ps'", 5000);
    } finally {
      vi.restoreAllMocks();
    }
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});
