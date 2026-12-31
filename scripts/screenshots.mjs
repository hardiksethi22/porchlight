#!/usr/bin/env node
// Recaptures the README screenshots in docs/screenshots/ from demo mode, so every
// host, address and service in them is synthetic.
//
//   npm run build && npm run screenshots
//
// Starts its own demo server from config/config.example.yaml on SCREENSHOT_PORT
// (default 3940) with a throwaway data directory, captures the desktop and mobile
// views in Chromium, then stops the server.
/* global fetch, setTimeout -- Node 20+ globals */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';

const PORT = Number(process.env.SCREENSHOT_PORT || 3940);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const OUT_DIR = 'docs/screenshots';
const VIEWS = ['overview', 'apps', 'flows', 'tailmesh', 'audit', 'servers', 'jobs'];
const MOBILE_VIEWS = ['overview', 'apps', 'tailmesh', 'notifications'];
const SETTLE_MS = 3000;

if (!fs.existsSync('dist/server/server/index.js')) {
  console.error('dist/ is missing; run `npm run build` first.');
  process.exit(1);
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'porchlight-screenshots-'));
fs.copyFileSync('config/config.example.yaml', path.join(dataDir, 'config.yaml'));

const server = spawn(process.execPath, ['dist/server/server/index.js'], {
  stdio: ['ignore', 'ignore', 'inherit'],
  env: {
    ...process.env,
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: String(PORT),
    CONFIG_PATH: path.join(dataDir, 'config.yaml'),
    DEMO_MODE: 'true',
    ALLOW_INSECURE_NO_AUTH: 'true',
    AUDIT_DATA_DIR: path.join(dataDir, 'audit'),
    HOMELAB_SECRETS: path.join(dataDir, 'secrets.json'),
    HOMELAB_SECRETS_OVERRIDE: path.join(dataDir, 'secrets.override.json'),
  },
});

async function waitForHealth() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`demo server exited with code ${server.exitCode}`);
    try {
      if ((await fetch(`${BASE_URL}/api/health`)).ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`demo server did not become healthy on ${BASE_URL}`);
}

let browser;
try {
  await waitForHealth();
  browser = await chromium.launch();
  const errors = [];
  for (const { mobile, house, views } of [
    { mobile: false, house: false, views: VIEWS },
    { mobile: true, house: false, views: MOBILE_VIEWS },
    { mobile: false, house: true, views: ['overview', 'tailmesh'] },
    { mobile: true, house: true, views: ['overview'] },
  ]) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
      deviceScaleFactor: mobile ? 2 : 1,
      reducedMotion: 'reduce',
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    if (house) {
      await page.addInitScript(() => globalThis.localStorage.setItem('homelab_appearance_v1', JSON.stringify({ theme: 'old-house' })));
    }
    for (const view of views) {
      await page.goto(`${BASE_URL}/#${view}`);
      // The rail with the stream indicator is hidden on phones.
      await page.locator('[data-stream-state="live"]').first().waitFor({ state: 'attached' });
      if (house && view === 'overview') {
        await page.locator('.village-3d-canvas').waitFor({ timeout: 15_000 });
      }
      await page.waitForTimeout(SETTLE_MS);
      const file = path.join(OUT_DIR, `${mobile ? 'mobile-' : ''}${house ? 'old-house-' : ''}${view}.png`);
      await page.screenshot({ path: file });
      console.log(`captured ${file}`);
      if (house && !mobile && view === 'overview') {
        // Enter the 3D House Floor Plan and the 3D Village Library Hall.
        await page.locator('.village-3d-pins').getByRole('button', { name: /HOME-NODE-01/i }).click();
        await page.getByRole('button', { name: 'Village map' }).waitFor({ timeout: 15_000 });
        await page.waitForTimeout(SETTLE_MS);
        const houseFile = path.join(OUT_DIR, 'old-house-house.png');
        await page.screenshot({ path: houseFile });
        console.log(`captured ${houseFile}`);

        await page.getByRole('button', { name: 'Village map' }).click();
        await page.locator('.village-3d-pins').getByRole('button', { name: /LIBRARY/i }).click();
        await page.getByRole('button', { name: 'Village map' }).waitFor({ timeout: 15_000 });
        await page.waitForTimeout(SETTLE_MS);
        const libFile = path.join(OUT_DIR, 'old-house-library.png');
        await page.screenshot({ path: libFile });
        console.log(`captured ${libFile}`);
      }
    }
    await page.close();
  }
  if (errors.length > 0) {
    throw new Error(`console errors while capturing:\n${errors.join('\n')}`);
  }
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
