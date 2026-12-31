import type { Page } from '@playwright/test';
import type { JobsSnapshot } from '../shared/types';
import { expect, SENSITIVE_E2E_VALUES, test, VISIBLE_HOST } from './fixtures';

const DESKTOP_PAGES = [
  { label: 'Overview', hash: '' },
  { label: 'Apps', hash: '#/apps' },
  { label: 'Flows', hash: '#/flows' },
  { label: 'Tailmesh', hash: '#/tailmesh' },
  { label: 'Security Audit', hash: '#/audit' },
  { label: 'Nodes & Disks', hash: '#/servers' },
  { label: 'Jobs', hash: '#/jobs' },
  { label: 'Files', hash: '#/files' },
  // READ_ONLY defaults to true, so the Terminals tab is relabeled Logs.
  { label: 'Logs', hash: '#/terminals' },
];

async function expectViewSettled(page: Page) {
  await expect(page.getByText('Loading view…')).toHaveCount(0);
  await expect(page.getByRole('alert').filter({ hasText: /failed to render|unexpected error/i })).toHaveCount(0);
}

test.describe('desktop journeys', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop layout only');

  test('Old House persists, the telephone opens the working mesh and switching back removes it', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const house = page.getByRole('button', { name: /^Old House/ });
    await house.click();
    await expect(house).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('homelab_appearance_v1') || '{}').theme)).toBe('old-house');
    await page.reload();
    const room = page.getByRole('region', { name: 'Old House' });
    await expect(room).toBeVisible();
    const door = room.getByRole('button', { name: 'Front door' });
    await door.press('Enter');
    await expect(door).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => room.evaluate(el => el.getAnimations({ subtree: true }).length)).toBeGreaterThan(0);
    await room.getByRole('button', { name: /telephone/i }).click();
    const graph = page.locator('.tailmesh-flow');
    await graph.getByRole('button', { name: /^workstation\b/ }).click();
    await expect(page.getByRole('dialog', { name: 'workstation' })).toBeVisible();
    await expect(graph.locator('.house-signal').first()).toBeVisible();
    await page.goto('/#overview');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByLabel('Search commands and destinations').fill('Switch Theme: Graphite');
    await page.keyboard.press('Enter');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'graphite');
    await expect(room).toHaveCount(0);
    await expect(page.locator('main')).toContainText(VISIBLE_HOST);
  });

  for (const bundle of ['OldHouse', 'OverviewWidgets']) {
    test(`an unavailable ${bundle} bundle leaves Overview usable`, async ({ page, browserName, consoleGuard }) => {
      consoleGuard.allow(/503|OldHouse-|OverviewWidgets-|ErrorBoundary:(Old House|Widgets)|dynamically imported module|Importing a module script failed/i);
      // Firefox reports React's caught import error as a handle before the boundary logs it.
      if (browserName === 'firefox') consoleGuard.allow(/^JSHandle@object$/);
      await page.route(`**/assets/${bundle}-*.js`, route => route.fulfill({ status: 503 }));
      await page.addInitScript(() => localStorage.setItem('homelab_appearance_v1', JSON.stringify({ theme: 'old-house' })));
      await page.goto('/');
      await expect(page.getByRole('alert')).toContainText('failed to render');
      await expect(page.getByRole('region', { name: 'Cluster summary metrics' })).toBeVisible();
      await expect(page.locator('main')).toContainText(VISIBLE_HOST);
    });
  }

  test('Old House instruments and winding keys replace bars and range sliders', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('homelab_appearance_v1', JSON.stringify({ theme: 'old-house' })));
    await page.goto('/');
    const strip = page.getByRole('region', { name: 'Cluster summary metrics' });
    await expect(strip.getByRole('meter')).toHaveCount(4);
    await expect(strip.getByRole('meter').first()).toHaveAttribute('aria-valuenow', /\d/);
    await expect(page.locator('main [style*="scaleX("]:visible')).toHaveCount(0);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('slider')).toHaveCount(0);
    const speed = page.getByRole('group', { name: 'Flow Line Speed' });
    await speed.getByRole('button', { name: /increase/i }).click();
    await expect(speed).toContainText('2.1s');
    await speed.getByRole('button', { name: /decrease/i }).click();
    await expect(speed).toContainText('2.0s');
    await speed.getByRole('button', { name: /increase/i }).press('End');
    await expect(speed).toContainText('4.5s');
    await expect(speed.getByRole('button', { name: /increase/i })).toBeDisabled();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('homelab_appearance_v1') || '{}').flowSpeedSec)).toBe(4.5);
    await page.getByRole('button', { name: /^Graphite/ }).click();
    await expect(page.getByRole('slider')).toHaveCount(3);
  });

  test('Old House bookcase opens long chapters and resets the page when searching', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => localStorage.setItem('homelab_appearance_v1', JSON.stringify({ theme: 'old-house' })));
    await page.route('**/api/config*', async route => {
      const response = await route.fetch();
      const config = await response.json();
      const apps = Array.from({ length: 6 }, (_, i) => ({
        ...config.apps[0], id: `volume-${i}`, name: `Volume ${i}`, category: 'media',
      }));
      await route.fulfill({ response, json: { ...config, apps } });
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Bookcase: open Apps' }).click();
    const diary = page.getByRole('region', { name: 'App diary' });
    await expect(diary.getByRole('link', { name: /Volume 0/ })).toBeVisible();
    await diary.getByRole('button', { name: 'Next page' }).click();
    await expect(diary.getByRole('link', { name: /Volume 5/ })).toBeVisible();
    expect(await diary.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
    await page.getByLabel('Filter apps').fill('Volume 1');
    await expect(diary.getByRole('link', { name: /Volume 1/ })).toBeVisible();
    await expect(diary.getByRole('button', { name: 'Next page' })).toBeDisabled();
  });

  test('Old House schedule keys filter hours without claiming complete health when a host is missing', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('homelab_appearance_v1', JSON.stringify({ theme: 'old-house' })));
    const snapshot: JobsSnapshot = await (await page.request.get('/api/jobs')).json();
    await page.route('**/api/jobs*', route => route.fulfill({ json: { ...snapshot, serverErrors: { missing: 'Schedule missing' } } }));
    await page.goto('/#jobs');
    await expect(page.getByText(/Schedule missing/)).toBeVisible();
    await expect(page.getByRole('img', { name: 'Schedule health unavailable' })).toBeVisible();
    const hour = page.getByRole('button', { name: /^04:00 UTC/ });
    await expect(hour).toContainText(/[\d-]+04/);
    await hour.click();
    await expect(hour).toHaveAttribute('aria-pressed', 'true');
  });

  test('Old House books have fixed actions and the newspaper filters real headlines', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('homelab_appearance_v1', JSON.stringify({ theme: 'old-house' })));
    await page.goto('/');
    const shelf = page.getByRole('region', { name: 'App bookshelf' });
    const logs = shelf.getByRole('button', { name: /^Logs for/ }).first();
    await expect(logs).toBeVisible();
    expect(await logs.evaluate(el => getComputedStyle(el).pointerEvents)).not.toBe('none');
    await page.goto('/#notifications');
    await expect(page.getByRole('heading', { name: 'The Porchlight Gazette' })).toBeVisible();
    const headline = page.getByRole('article').first();
    await expect(headline).toBeVisible();
    const filter = page.getByLabel('Filter alert history');
    await filter.fill('nothing in this edition');
    await expect(page.getByText('No matching alerts')).toBeVisible();
    await filter.clear();
    await expect(headline).toBeVisible();
  });

  test('live results never substitute a different command when a container disappears', async ({ page }) => {
    const snapshot = await (await page.request.get('/api/overview')).json();
    const containers = ['one', 'two'].map(name => ({ ...snapshot.containers[0], id: name, name: `example-worker-${name}` }));
    await page.route('**/api/config*', async route => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), readOnly: false } });
    });
    await page.route('**/api/overview*', route => route.fulfill({ json: { ...snapshot, containers } }));
    await page.route('**/api/poll-interval*', route => route.fulfill({ json: { ok: true } }));
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/stream*', async route => {
      await gate;
      const next = { ...snapshot, containers: containers.slice(0, 1), hosts: {} };
      await route.fulfill({ contentType: 'text/event-stream', body: `retry: 60000\ndata: ${JSON.stringify(next)}\n\n` });
    });
    await page.goto('/');
    const chart = page.getByRole('heading', { name: 'CPU Trend' }).locator('../..');
    await expect(chart).toContainText(VISIBLE_HOST);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    const search = page.getByLabel('Search commands and destinations');
    await search.fill('example-worker-');
    await search.press('ArrowDown');
    await search.press('ArrowDown');
    await expect(page.getByRole('option', { selected: true })).toContainText('Logs: example-worker-two');
    release();
    await expect(page.getByRole('option')).toHaveCount(2);
    await expect(page.getByRole('option', { selected: true })).toHaveCount(0);
    await search.press('Enter');
    await expect(search).toBeVisible();
    await search.press('Escape');
    await expect(chart).not.toContainText(VISIBLE_HOST);
  });

  test('dashboard renders synthetic telemetry and reports freshness', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('main')).toContainText(VISIBLE_HOST);
    await expect(page.getByTestId('freshness-indicator')).not.toHaveText('—');
    await expect(page.locator('[data-stream-state]')).toHaveAttribute('data-stream-state', 'live');
    await expectViewSettled(page);
  });

  test('tablet node cards keep the hostname readable beside the copy action', async ({ page }) => {
    await page.goto('/');
    const name = page.locator('article').getByRole('heading', { name: VISIBLE_HOST, exact: true });
    await expect(name).toBeVisible();
    for (const width of [768, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await name.evaluate(el => el.scrollWidth - el.clientWidth), `hostname clipped at ${width}px`).toBeLessThanOrEqual(1);
    }
  });

  test('a failed startup can be retried without reloading the page', async ({ page, consoleGuard }) => {
    consoleGuard.allow(/503/);
    await page.route('**/api/config*', (route) => route.fulfill({ status: 503 }), { times: 1 });
    await page.goto('/');
    await expect(page.getByRole('alert')).toContainText('503');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('main')).toContainText(VISIBLE_HOST);
    await expect(page.locator('[data-stream-state]')).toHaveAttribute('data-stream-state', 'live');
  });

  test('command palette keeps the keyboard choice visible and restores focus', async ({ page }) => {
    await page.goto('/');
    const search = page.getByRole('banner').getByRole('button', { name: 'Search' });
    await search.press('Enter');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    const input = palette.getByLabel('Search commands and destinations');
    await expect(input).toBeFocused();
    for (let i = 0; i < 13; i++) await input.press('ArrowDown');
    await expect(palette.getByRole('option').last()).toHaveAttribute('aria-selected', 'true');
    await expect(palette.getByRole('option').last()).toBeInViewport({ ratio: 0.95 });
    await input.press('Escape');
    await expect(search).toBeFocused();
  });

  test('missing metrics and pending probes never look like healthy readings', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('homelab_widgets_v3', JSON.stringify([
      { id: 'storage', kind: 'storage-overview', size: 'sm' },
    ])));
    const live = await (await page.request.get('/api/overview')).json();
    const body = JSON.stringify({ ...live, hosts: {}, appHealth: {}, containers: [] });
    await page.route('**/api/overview*', (route) => route.fulfill({ contentType: 'application/json', body }));
    await page.route('**/api/stream*', (route) =>
      route.fulfill({ contentType: 'text/event-stream', body: `retry: 60000\ndata: ${body}\n\n` }),
    );
    await page.goto('/');
    await expect(page.getByTestId('freshness-indicator')).not.toHaveText('—');
    const summary = page.getByRole('region', { name: 'Cluster summary metrics' });
    await expect(summary).not.toContainText(/healthy|0\/0|0\/\d+ up/i);
    await expect(summary.getByRole('button', { name: /Services/ })).toContainText(/pending/i);
    await expect(summary.getByRole('button', { name: /Storage/ })).not.toContainText('0/');
    await expect(page.locator('main')).toContainText('No local disk readings');
    await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name: 'Apps' }).click();
    await expect(page.getByRole('status', { name: 'App reachability' })).toContainText(/pending/i);
  });

  test('the app directory combines filters and can clear them together', async ({ page }) => {
    await page.goto('/#/apps');
    await page.getByLabel('Filter apps').fill(VISIBLE_HOST);
    await expect(page.getByRole('link', { name: /Jellyfin/ })).toBeVisible();
    await page.getByLabel('Filter apps').clear();
    const host = page.getByRole('combobox', { name: 'Filter by host' });
    await host.click();
    await page.getByRole('option', { name: VISIBLE_HOST }).click();
    await page.getByLabel('Filter apps').fill('no match in the demo');
    await page.getByRole('button', { name: 'Reset filters' }).click();
    await expect(host).toContainText('All hosts');
    await expect(page.getByLabel('Filter apps')).toHaveValue('');
    await expect(page.getByText('No apps match the current filters.')).toBeHidden();
    await host.press('ArrowDown');
    await host.press('End');
    const last = page.getByRole('listbox', { name: 'Filter by host' }).getByRole('option').last();
    await expect(last).toBeVisible();
    await expect(last).toHaveAttribute('id', /.+/);
    await expect(host).toHaveAttribute('aria-activedescendant', await last.evaluate((option) => option.id));
    await host.press('Tab');
    await expect(page.getByRole('listbox', { name: 'Filter by host' })).toBeHidden();
  });

  test('an empty schedule does not report a perfect success rate', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('homelab_widgets_v3', JSON.stringify([
      { id: 'jobs', kind: 'jobs-pulse', size: 'sm' },
    ])));
    const jobs = await (await page.request.get('/api/jobs')).json();
    await page.route('**/api/jobs*', (route) => route.fulfill({ json: { ...jobs, jobs: [] } }));
    await page.goto('/');
    await expect(page.locator('main')).toContainText('No jobs to display');
    await page.getByRole('button', { name: 'Manage', exact: true }).click();
    await expect(page).toHaveURL(/#jobs$/);
    await expect(page.locator('main')).toContainText(/No jobs/);
    await expect(page.locator('main')).not.toContainText('100%');
  });

  test('the Jobs widget distinguishes a failed request from an empty schedule', async ({ page, consoleGuard }) => {
    consoleGuard.allow(/503/);
    await page.addInitScript(() => localStorage.setItem('homelab_widgets_v3', JSON.stringify([
      { id: 'jobs', kind: 'jobs-pulse', size: 'sm' },
    ])));
    await page.route('**/api/jobs*', (route) => route.fulfill({ status: 503 }));
    await page.goto('/');
    await expect(page.getByRole('alert')).toContainText('Schedule unavailable');
  });

  test('Jobs widget distinguishes missing and partial host reports from empty schedules', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('homelab_widgets_v3', JSON.stringify([
      { id: 'jobs', kind: 'jobs-pulse', size: 'sm' },
    ])));
    const snapshot: JobsSnapshot = await (await page.request.get('/api/jobs')).json();
    const serverErrors = { missing: 'Could not retrieve schedule' };
    let jobs: JobsSnapshot['jobs'] = [];
    await page.route('**/api/jobs*', route => route.fulfill({ json: { ...snapshot, jobs, serverErrors } }));
    await page.goto('/');
    await expect(page.getByRole('alert')).toContainText('Schedule unavailable');
    jobs = snapshot.jobs;
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('Partial schedule');
    await expect(page.locator('main')).toContainText(snapshot.jobs.find(j => !j.isSystem)!.name);
  });

  test('read-only Logs leads to the app directory instead of advertising SSH sessions', async ({ page }) => {
    await page.goto('/#/terminals');
    await expect(page.getByRole('heading', { name: 'Logs', exact: true })).toBeVisible();
    await expect(page).toHaveTitle(/ — Logs$/);
    await expect(page.locator('main')).not.toContainText(/SSH hosts? ready/);
    await page.locator('main').getByRole('link', { name: 'Browse apps' }).click();
    await expect(page.getByLabel('Filter apps')).toBeVisible();
  });

  test('every workspace page is reachable from the primary navigation', async ({ page }) => {
    // WebKit on CI needs >30s to click and settle across all 9 workspace views in sequence.
    test.setTimeout(60_000);
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Primary navigation' });
    for (const { label, hash } of DESKTOP_PAGES) {
      // Badge counts are appended to the accessible name ("Servers & Disks, 1 image update available").
      await nav.getByRole('button', { name: new RegExp(`^${escapeRegExp(label)}(\\s*,|$)`) }).click();
      // Navigation writes #page; #/page deep links are also accepted.
      if (hash) await expect(page).toHaveURL(new RegExp(`#/?${hash.slice(2)}$`));
      await expectViewSettled(page);
    }
  });

  test('Tailmesh graph traces a selection while the inspector stays non-modal', async ({ page }) => {
    await page.goto('/#/tailmesh');
    const graph = page.locator('.tailmesh-flow');
    const card = (name: string) => graph.getByRole('button', { name: new RegExp(`^${escapeRegExp(name)}\\b`) });

    const controls = graph.locator('.react-flow__controls');
    await expect(controls).toBeVisible();
    const contrast = await controls.evaluate(el => {
      function luminance(rgb: string) {
        const [r, g, b] = rgb.match(/\d+/g)!.slice(0, 3).map(channel => {
          const value = Number(channel) / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      const ink = luminance(getComputedStyle(el.querySelector('button svg')!).fill);
      const surface = luminance(getComputedStyle(el).backgroundColor);
      return (Math.max(ink, surface) + 0.05) / (Math.min(ink, surface) + 0.05);
    });
    expect(contrast).toBeGreaterThanOrEqual(3);

    // Switch from calm Key links mode to All links to expose non-issue port chips.
    await page.getByRole('button', { name: 'Key links' }).click();
    await expect(page.getByRole('button', { name: 'All links' })).toHaveAttribute('aria-pressed', 'true');

    // Selecting one link lights only its two ends; everything else fades.
    await graph.getByRole('button', { name: /^tcp:22000\b.*conditional/ }).click();
    const linkPanel = page.getByRole('dialog', { name: 'tcp:22000' });
    await expect(linkPanel).toHaveAttribute('aria-modal', 'false');
    await expect(card(VISIBLE_HOST)).not.toHaveClass(/opacity-25/);
    await expect(card('workstation')).toHaveClass(/opacity-25/);

    // The graph stays interactive behind the panel, including from the keyboard.
    await card('workstation').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'workstation' })).toBeVisible();
    await expect(card('workstation')).toHaveAttribute('aria-pressed', 'true');

    // Clicking empty canvas clears the trace.
    await graph.locator('.react-flow__pane').click({ position: { x: 8, y: 8 } });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(graph.locator('.opacity-25, .opacity-35')).toHaveCount(0);
    await expectViewSettled(page);
  });

  test('Tailmesh matrix distinguishes conditional (posture-gated) access', async ({ page }) => {
    await page.goto('/#/tailmesh');
    const modes = page.getByRole('group', { name: 'Tailmesh view mode' });
    await modes.getByRole('button', { name: 'Matrix' }).click();
    await expect(page.getByRole('button', { name: /, conditional/ }).first()).toBeVisible();
    await expectViewSettled(page);
  });

  test('Tailmesh peer filters show only on views they affect', async ({ page }) => {
    await page.goto('/#/tailmesh');
    const filters = page.getByRole('group', { name: 'Filter Tailmesh peers' });
    await filters.getByRole('button', { name: 'DERP', exact: true }).click();
    await expect(filters.getByRole('button', { name: 'DERP', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const modes = page.getByRole('group', { name: 'Tailmesh view mode' });
    for (const mode of ['Policies', 'Matrix']) {
      await modes.getByRole('button', { name: mode }).click();
      await expect(filters).toHaveCount(0);
      await expect(page.getByText(/No peers match/)).toHaveCount(0);
    }
    await modes.getByRole('button', { name: 'Table' }).click();
    await expect(filters).toBeVisible();
    await expectViewSettled(page);
  });

  test('Security Audit renders read-only findings', async ({ page }) => {
    await page.goto('/#/audit');
    await expect(page.getByRole('heading', { name: 'Read-Only Security Posture & Drift Audit' })).toBeVisible();
    // Node scorecards filter the findings from the keyboard as well as by click.
    const node = page.getByRole('button', { name: new RegExp(`^${escapeRegExp(VISIBLE_HOST)}\\b`), pressed: false });
    await node.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: new RegExp(`^${escapeRegExp(VISIBLE_HOST)}\\b`), pressed: true })).toBeVisible();
    await expectViewSettled(page);
  });

  test('host details open that host’s security findings', async ({ page }) => {
    await page.goto('/');
    const card = page.locator('article').filter({ hasText: VISIBLE_HOST }).first();
    await card.getByRole('button', { name: 'Inspect', exact: true }).click();
    await page
      .getByRole('dialog', { name: VISIBLE_HOST })
      .getByRole('button', { name: 'Security Findings' })
      .click();
    await expect(page).toHaveURL(/#audit$/);
    await expect(page.getByLabel('Filter by node')).toHaveAttribute('data-value', 'home-node');
    await expectViewSettled(page);
  });

  test('host details open that host in Tailmesh, and audit deep links do not stick', async ({ page }) => {
    await page.goto('/');
    const card = page.locator('article').filter({ hasText: VISIBLE_HOST }).first();
    await card.getByRole('button', { name: 'Inspect', exact: true }).click();
    await page
      .getByRole('dialog', { name: VISIBLE_HOST })
      .getByRole('button', { name: 'Show in Tailmesh' })
      .click();
    await expect(page).toHaveURL(/#tailmesh$/);
    await expect(page.getByRole('dialog', { name: VISIBLE_HOST })).toContainText('Policy Reachability');

    // The node filter from a host deep link applies once; plain navigation shows every node.
    await page.goto('/');
    await page.locator('article').filter({ hasText: VISIBLE_HOST }).first()
      .getByRole('button', { name: 'Inspect', exact: true }).click();
    await page.getByRole('dialog', { name: VISIBLE_HOST }).getByRole('button', { name: 'Security Findings' }).click();
    await expect(page.getByLabel('Filter by node')).toHaveAttribute('data-value', 'home-node');
    const nav = page.getByRole('navigation', { name: 'Primary navigation' });
    await nav.getByRole('button', { name: /^Overview/ }).click();
    await nav.getByRole('button', { name: /^Security Audit/ }).click();
    await expect(page.getByLabel('Filter by node')).toHaveAttribute('data-value', 'all');
    await expectViewSettled(page);
  });

  test('Privacy Mode masks hostnames, IPs and tailnet names across views', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('main')).toContainText(VISIBLE_HOST);
    const toggle = page.getByRole('button', { name: /privacy/i });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    for (const hash of ['#/', '#/apps', '#/flows', '#/tailmesh', '#/servers', '#/audit', '#/files', '#/terminals']) {
      await page.evaluate((h) => {
        window.location.hash = h;
      }, hash);
      await expectViewSettled(page);
      // Let async panels (Tailmesh snapshot, audit results) render before inspecting.
      await page.waitForTimeout(750);
      const exposed = await page.evaluate((values) => {
        const text = document.body.innerText;
        const attrs = Array.from(document.querySelectorAll('[title],[aria-label]'))
          .map((el) => `${el.getAttribute('title') ?? ''} ${el.getAttribute('aria-label') ?? ''}`)
          .join('\n');
        return values.filter((v) => text.includes(v) || attrs.includes(v) || document.title.includes(v));
      }, SENSITIVE_E2E_VALUES);
      expect(exposed, `identifiers visible on ${hash} with Privacy Mode enabled`).toEqual([]);
    }
  });

  test('password sign-in reports a wrong password, then opens the dashboard', async ({ page, consoleGuard }) => {
    consoleGuard.allow(/401/);
    let signedIn = false;
    await page.route('**/api/config*', (route) =>
      signedIn
        ? route.fallback()
        : route.fulfill({ status: 401, json: { error: 'Authentication required', authMode: 'password' } }),
    );
    await page.route('**/api/auth/login', (route) => {
      const { password } = route.request().postDataJSON() as { password: string };
      if (password !== 'correct horse') return route.fulfill({ status: 401, json: { error: 'Invalid password' } });
      signedIn = true;
      return route.fulfill({ json: { ok: true } });
    });

    await page.goto('/');
    const field = page.getByLabel('Admin password');
    const submit = page.getByRole('button', { name: 'Sign In' });
    await expect(field).toBeFocused();
    await expect(submit).toBeDisabled();

    await field.fill('wrong');
    await submit.click();
    await expect(page.getByRole('alert')).toHaveText('Invalid password');
    await expect(field).toBeVisible();

    await field.fill('correct horse');
    await submit.click();
    await expect(page.getByRole('heading', { level: 1, name: /Overview$/ })).toBeVisible();
    await expect(field).toHaveCount(0);
    await expect(page.locator('[data-stream-state]')).toHaveAttribute('data-stream-state', 'live');
  });

  test('uploading over an existing file asks before replacing it', async ({ page, consoleGuard }) => {
    consoleGuard.allow(/409/);
    // Uploads are disabled in Demo Mode and default read-only mode, so present a writable config and stub the upload endpoint.
    await page.route('**/api/config*', async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), demoMode: false, readOnly: false } });
    });
    // The E2E server itself runs READ_ONLY=true, so stub poll-interval sync while presenting a writable config.
    await page.route('**/api/poll-interval*', (route) => route.fulfill({ json: { ok: true } }));
    const uploads: string[] = [];
    await page.route('**/api/files/upload*', (route) => {
      const params = new URL(route.request().url()).searchParams;
      const name = params.get('filename') ?? '';
      uploads.push(`${name}:${params.get('overwrite') ?? '0'}`);
      if (name === 'notes.txt' && params.get('overwrite') !== '1') {
        return route.fulfill({
          status: 409,
          json: { error: 'A file named notes.txt already exists', code: 'ERR_FILE_EXISTS' },
        });
      }
      return route.fulfill({ status: 201, json: { ok: true, path: `/home/ops/${name}`, name, size: 1, source: 'sftp' } });
    });

    await page.goto('/#/files');
    await page.locator('input[type="file"]').setInputFiles([
      { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('new notes') },
      { name: 'fresh.txt', mimeType: 'text/plain', buffer: Buffer.from('fresh') },
    ]);

    const prompt = page.getByRole('group', { name: /already exists/ });
    await expect(prompt).toContainText('notes.txt already exists in');
    await expect(page.getByText(/^Uploaded fresh\.txt to /)).toBeVisible();
    await expect(prompt.getByRole('button', { name: 'Keep existing' })).toBeFocused();
    expect(uploads).toEqual(['notes.txt:0', 'fresh.txt:0']);

    await prompt.getByRole('button', { name: 'Replace' }).click();
    await expect(prompt).toHaveCount(0);
    await expect(page.getByText(/^Uploaded notes\.txt to /)).toBeVisible();
    expect(uploads).toEqual(['notes.txt:0', 'fresh.txt:0', 'notes.txt:1']);
  });

  test('live stream recovers after the server rejects the event stream', async ({ page, consoleGuard }) => {
    // Chromium reports the dropped stream as a 502 / EventSource error; Firefox as a failed connection.
    consoleGuard.allow(/502|EventSource|can.t establish a connection/i);
    await page.route('**/api/stream*', (route) => route.fulfill({ status: 502, body: 'bad gateway' }));
    await page.goto('/');
    const status = page.locator('[data-stream-state]');
    await expect(status).toHaveAttribute('data-stream-state', 'reconnecting');
    await page.unroute('**/api/stream*');
    await expect(status).toHaveAttribute('data-stream-state', 'live', { timeout: 15_000 });
  });

  test('an unreachable host is isolated and shown as unavailable, not 0%', async ({ page }) => {
    // Serve real demo data with every host but one replaced by the collector's
    // unreachable placeholder (zeroed metrics + error), over both REST and SSE.
    const live = await (await page.request.get('/api/overview')).json();
    const ids = Object.keys(live.hosts);
    const [healthyId, ...downIds] = ids;
    for (const id of downIds) {
      live.hosts[id] = {
        ...live.hosts[id],
        online: false,
        source: 'fallback',
        error: 'connect ETIMEDOUT 100.77.20.42:22',
        uptime: 'unreachable',
        loadAvg: undefined,
        cpuPercent: 0,
        memoryUsedGb: 0,
        memoryPercent: 0,
      };
    }
    const body = JSON.stringify(live);
    await page.route('**/api/overview*', (route) => route.fulfill({ contentType: 'application/json', body }));
    await page.route('**/api/stream*', (route) =>
      route.fulfill({ contentType: 'text/event-stream', body: `retry: 60000\ndata: ${body}\n\n` }),
    );

    await page.goto('/#/servers');
    await expectViewSettled(page);
    // The failure reason is surfaced per host instead of breaking the page.
    await expect(page.locator('main').getByText(/ETIMEDOUT/).first()).toBeVisible();
    const healthyCpu = live.hosts[healthyId].cpuPercent as number;
    const summary = page.getByRole('region', { name: 'Cluster summary metrics' });
    await page.evaluate(() => {
      window.location.hash = '#/';
    });
    await expectViewSettled(page);
    // Only the reporting host contributes: average equals its own CPU, not a 0%-diluted mean.
    await expect(summary).toContainText(`${Math.round(healthyCpu)}%`);
    await expect(summary).toContainText(`1/${ids.length} up`);
    // Memory % uses only reporting hosts (offline spec RAM used to inflate the denominator).
    const { memoryUsedGb, memoryTotalGb } = live.hosts[healthyId] as { memoryUsedGb: number; memoryTotalGb: number };
    const memoryCell = summary.locator(':scope > *').nth(1);
    await expect(memoryCell).toContainText(`${Math.round((memoryUsedGb / memoryTotalGb) * 100)}%`);
    await expect(memoryCell).toContainText(`/${memoryTotalGb.toFixed(0)}G`);
    // Unrelated views keep working during the partial outage.
    for (const hash of ['#/apps', '#/tailmesh', '#/audit']) {
      await page.evaluate((h) => {
        window.location.hash = h;
      }, hash);
      await expectViewSettled(page);
    }
  });

  test('unknown API routes return JSON 404, not the SPA shell', async ({ request }) => {
    const res = await request.get('/api/does-not-exist');
    expect(res.status()).toBe(404);
    expect(res.headers()['content-type']).toContain('application/json');
  });

  test('the Star on GitHub link opens the repository in a new tab without an opener', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('main')).toContainText(VISIBLE_HOST);
    const star = page.getByRole('complementary').getByRole('link', { name: /Star on GitHub/ });
    await expect(star).toHaveAttribute('href', 'https://github.com/hardiksethi22/porchlight');
    await expect(star).toHaveAttribute('target', '_blank');
    await expect(star).toHaveAttribute('rel', /noopener/);
    await expect(star).toHaveAttribute('rel', /noreferrer/);
  });
});

test.describe('mobile journeys', () => {
  test.skip(({ isMobile }) => !isMobile, 'mobile layout only');

  test('Old House controls work at 320px with motion turned off', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 320, height: 680 });
    await page.addInitScript(() => localStorage.setItem('homelab_appearance_v1', JSON.stringify({ theme: 'old-house' })));
    await page.goto('/');
    const room = page.getByRole('region', { name: 'Old House' });
    const fire = room.getByRole('button', { name: 'Fireplace' });
    await fire.tap();
    await expect(fire).toHaveAttribute('aria-pressed', 'false');
    await fire.tap();
    await expect(fire).toHaveAttribute('aria-pressed', 'true');
    const door = room.getByRole('button', { name: 'Front door' });
    await door.tap();
    await expect(door).toHaveAttribute('aria-pressed', 'true');
    expect(await room.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
    expect(await page.locator('main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.getByRole('button', { name: 'Apps', exact: true }).click();
    await expect(page.getByLabel('Filter apps')).toBeVisible();
  });

  test('hourly job filters are large enough to tap and can be toggled on a small phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 680 });
    await page.goto('/#jobs');
    const hours = page.getByRole('group', { name: 'Jobs scheduled by UTC hour' }).getByRole('button');
    await expect(hours).toHaveCount(24);
    expect(await hours.evaluateAll(buttons => Math.min(...buttons.map(b => Math.min(b.clientWidth, b.clientHeight))))).toBeGreaterThanOrEqual(24);
    await hours.last().tap();
    await expect(hours.last()).toHaveAttribute('aria-pressed', 'true');
    await hours.last().tap();
    await expect(hours.last()).toHaveAttribute('aria-pressed', 'false');
  });

  test('narrow headers show the full title and More has one Notifications destination', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');
    const title = page.getByRole('heading', { level: 1, name: 'Overview' });
    await expect(title).toBeVisible();
    expect(await title.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.getByRole('button', { name: 'More', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'More views and controls' });
    await expect(sheet.getByRole('button', { name: /^Notifications/ })).toHaveCount(1);
  });

  test('mobile menus dismiss on Escape, browser back, and switching to desktop', async ({ page }) => {
    await page.goto('/');
    const drawer = page.getByRole('button', { name: 'Open navigation drawer' });
    await drawer.click();
    const menu = page.getByRole('dialog', { name: 'Workspace navigation' });
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(drawer).toBeFocused();
    const nav = page.getByRole('navigation', { name: 'Mobile quick navigation' });
    await nav.getByRole('button', { name: 'Apps' }).click();
    await nav.getByRole('button', { name: 'More' }).click();
    await page.goBack();
    await expect(page.getByRole('dialog')).toBeHidden();
    await nav.getByRole('button', { name: 'More' }).click();
    await page.setViewportSize({ width: 1200, height: 800 });
    await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('dialog')).toBeHidden();
  });

  test('swiping through quick access reveals more apps without switching pages', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 680 });
    await page.goto('/');
    const dock = page.getByRole('region', { name: 'Pinned apps dock' });
    const links = dock.getByRole('link');
    await links.first().scrollIntoViewIfNeeded();
    await expect(links.last()).not.toBeInViewport();
    const box = await links.first().boundingBox();
    const y = Math.round(box!.y + box!.height / 2);
    const session = await page.context().newCDPSession(page);
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 270, y }] });
    for (const x of [220, 165, 110, 55]) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(links.first()).not.toBeInViewport();
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
    await links.last().focus();
    await expect(links.last()).toBeInViewport({ ratio: 0.95 });
  });

  test('swipe tracks the finger after entry and cancels when a second finger lands', async ({ page }) => {
    await page.goto('/');
    const summary = page.getByRole('region', { name: 'Cluster summary metrics' });
    await expect(summary).toBeVisible();
    const swipe = async (secondFinger: boolean) => summary.evaluate(async (el, multi) => {
      await Promise.all(el.parentElement!.getAnimations().map((animation) => animation.finished));
      const touch = (x: number, identifier = 0) => new Touch({ identifier, target: el, clientX: x, clientY: 180 });
      const send = (type: string, touches: Touch[]) =>
        el.dispatchEvent(new TouchEvent(type, { touches, bubbles: true }));
      const before = el.getBoundingClientRect().left;
      send('touchstart', [touch(220)]);
      send('touchmove', [touch(100)]);
      const delta = el.getBoundingClientRect().left - before;
      if (multi) send('touchstart', [touch(100), touch(140, 1)]);
      send('touchend', []);
      return delta;
    }, secondFinger);
    expect(await swipe(true)).toBeLessThan(-10);
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
    await swipe(false);
    await expect(page).toHaveURL(/#apps$/);
  });

  test('reversing a pull cancels refresh and reduced motion keeps the page still', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const summary = page.getByRole('region', { name: 'Cluster summary metrics' });
    await expect(summary).toBeVisible();
    const movement = await summary.evaluate((el) => {
      const send = (type: string, x: number, y: number) => {
        const touch = new Touch({ identifier: 0, target: el, clientX: x, clientY: y });
        el.dispatchEvent(new TouchEvent(type, { bubbles: true, touches: type === 'touchend' ? [] : [touch] }));
      };
      send('touchstart', 190, 120);
      send('touchmove', 190, 400);
      send('touchmove', 190, 120);
      send('touchend', 190, 120);
      const left = el.getBoundingClientRect().left;
      send('touchstart', 190, 120);
      send('touchmove', 90, 120);
      const delta = el.getBoundingClientRect().left - left;
      send('touchend', 90, 120);
      return delta;
    });
    await expect(page).toHaveURL(/#apps$/);
    expect(movement).toBe(0);
    expect((await page.requests()).filter((request) => request.url().includes('overview?refresh=1'))).toHaveLength(0);
  });

  test('bottom navigation and More sheet reach every page', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('main')).toContainText(VISIBLE_HOST);
    const bottomNav = page.getByRole('navigation', { name: 'Mobile quick navigation' });
    for (const label of ['Apps', 'Nodes', 'Mesh', 'Home']) {
      await bottomNav.getByRole('button', { name: label, exact: true }).click();
      await expect(bottomNav.getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-current', 'page');
      await expectViewSettled(page);
    }
    await bottomNav.getByRole('button', { name: 'More', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'More views and controls' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('link', { name: /Star on GitHub/ })).toHaveAttribute('rel', /noopener/);
    await sheet.getByRole('button', { name: /Security Audit/ }).first().click();
    await expect(page).toHaveURL(/#\/?audit$/);
    await expectViewSettled(page);
  });

  test('pages do not overflow the viewport horizontally', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 680 });
    await page.goto('/');
    await expect(page.locator('main')).toContainText(VISIBLE_HOST);
    const titles = {
      overview: 'Overview', apps: 'Apps', flows: 'Flows', tailmesh: 'Tailmesh', audit: 'Audit',
      servers: 'Nodes', jobs: 'Jobs', files: 'Files', terminals: 'Logs', notifications: 'Alerts',
    };
    for (const [hash, title] of Object.entries(titles)) {
      await page.evaluate((next) => { window.location.hash = next; }, hash);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      await expectViewSettled(page);
      const overflow = await page.locator('main').evaluate((el) => Math.max(
        document.documentElement.scrollWidth - window.innerWidth,
        el.scrollWidth - el.clientWidth,
      ));
      expect(overflow, `horizontal overflow on ${hash || '#/'}`).toBeLessThanOrEqual(1);
    }
  });
});

test('Old House app diary turns pages and keeps actions available without hovering', async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 680 });
  await page.addInitScript(() => localStorage.setItem('homelab_appearance_v1', JSON.stringify({ theme: 'old-house' })));
  await page.goto('/#apps');
  const diary = page.getByRole('region', { name: 'App diary' });
  await expect(diary.getByRole('link', { name: /Jellyfin/ })).toBeVisible();
  const pin = diary.getByRole('button', { name: 'Pin Jellyfin' });
  await expect(pin).toBeVisible();
  expect(await pin.evaluate(el => el.checkVisibility({ checkOpacity: true }))).toBe(true);
  await pin.click();
  await diary.getByRole('button', { name: 'Next page' }).click();
  await expect(diary.getByRole('link', { name: /Immich/ })).toBeVisible();
  await diary.getByRole('button', { name: 'Previous page' }).click();
  await expect(diary.getByRole('button', { name: 'Unpin Jellyfin' })).toBeVisible();
  await page.getByLabel('Filter apps').fill('Beszel');
  await expect(diary.getByRole('link', { name: /Beszel/ })).toBeVisible();
  expect(await page.locator('main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await diary.getByRole('button', { name: 'Inspect Beszel' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
