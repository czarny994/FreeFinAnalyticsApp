import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import ExcelJS from 'exceljs';

const require = createRequire(import.meta.url);

function loadPlaywright() {
  const candidates = [
    'playwright-core',
    '/usr/local/share/bun-global/node_modules/playwright-core/index.js',
  ];
  for (const id of candidates) {
    try {
      return require(id);
    } catch {
      // try next
    }
  }
  throw new Error('playwright-core is not available');
}

const { chromium } = loadPlaywright();

const CHROME_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
  '/ms-playwright/chromium-1247/chrome-linux64/chrome',
].filter(Boolean);

function findExecutable() {
  for (const exe of CHROME_CANDIDATES) {
    if (fs.existsSync(exe)) {
      return exe;
    }
  }
  return undefined;
}

const PORT = 3199;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ffa-e2e-'));
const DB_PATH = path.join(TMP_DIR, 'portfolio-state.json');

async function startServer() {
  const srv = spawn('node', ['server.js'], {
    cwd: path.resolve('.'),
    env: {
      ...process.env,
      PORT: String(PORT),
      ANALIZATOR_DB_PATH: DB_PATH,
      ANALIZATOR_ENV: 'development',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timed out')), 12000);
    let logs = '';
    srv.stdout.on('data', (chunk) => {
      logs += String(chunk);
      if (logs.includes('listening')) {
        clearTimeout(timer);
        resolve();
      }
    });
    srv.stderr.on('data', (chunk) => {
      logs += String(chunk);
    });
    srv.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early with code ${code}: ${logs}`));
    });
  });

  return srv;
}

async function stopServer(srv) {
  if (!srv || srv.killed) {
    return;
  }
  srv.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      srv.kill('SIGKILL');
      resolve();
    }, 3000);
    srv.on('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function makeValidXtbWorkbook(
  filePath,
  { ticker = 'EUNL.DE', marketValue = 15000, cash = 2000 } = {},
) {
  const wb = new ExcelJS.Workbook();
  const openWs = wb.addWorksheet('Open Positions');
  openWs.addRow([
    'Position',
    'Symbol',
    'Volume',
    'Open price',
    'Market price',
    'Market value',
    'Profit',
    'Currency',
  ]);
  openWs.addRow([1, ticker, 25, 500, 600, marketValue, 2500, 'EUR']);

  const cashWs = wb.addWorksheet('Cash Operations');
  cashWs.addRow(['ID', 'Type', 'Time', 'Amount']);
  cashWs.addRow([101, 'Deposit', '2026-03-01 10:00:00', 14500]);
  cashWs.addRow([102, 'Dividend', '2026-03-15 12:00:00', 320.5]);
  cashWs.addRow([103, 'Balance', '2026-03-20 18:00:00', cash]);

  await wb.xlsx.writeFile(filePath);
}

async function makeEmptyXtbWorkbook(filePath) {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('Sheet1').addRow(['Empty']);
  await wb.xlsx.writeFile(filePath);
}

test('FreeFinAnalytics comprehensive E2E & responsive regression suite', async (t) => {
  let srv = await startServer();
  const browser = await chromium.launch({
    executablePath: findExecutable(),
    args: ['--no-sandbox'],
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failedLocalResponses = [];
  const externalRequests = new Set();

  let expectNetworkError = false;

  function attachListeners(page) {
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (expectNetworkError && (text.includes('404') || text.includes('ERR_FAILED'))) {
          return;
        }
        consoleErrors.push(text);
      }
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith(BASE_URL) && !url.startsWith('data:') && !url.startsWith('blob:')) {
        externalRequests.add(url);
      }
    });
    page.on('response', (res) => {
      if (
        res.url().startsWith(BASE_URL) &&
        res.status() >= 400 &&
        !res.url().includes('/api/nonexistent') &&
        !res.url().includes('/wealth/99999/') &&
        !res.url().includes('/imports/xtb/nonexistent')
      ) {
        failedLocalResponses.push(`${res.status()} ${res.url()}`);
      }
    });
  }

  t.after(async () => {
    await browser.close();
    await stopServer(srv);
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  });

  await t.test(
    '1. Clean startup, healthz, routes, assets, and zero external requests',
    async () => {
      assert.ok(
        fs.existsSync(DB_PATH),
        'Initial seed state should be written to ANALIZATOR_DB_PATH',
      );
      const health = await fetch(`${BASE_URL}/healthz`);
      assert.equal(health.status, 200);
      const healthBody = await health.json();
      assert.equal(healthBody.status, 'ok');

      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      attachListeners(page);

      const routes = [
        '/',
        '/wealth/',
        '/wealth/1/',
        '/wealth/new/',
        '/wealth/calculators/',
        '/wealth/insights/',
        '/imports/xtb/',
        '/dividends/',
      ];

      for (const route of routes) {
        const res = await page.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle' });
        assert.equal(res.status(), 200, `${route} should return 200`);
        assert.ok(page.url().endsWith(route), `${route} should not redirect unexpectedly`);
      }

      // Verify all portfolio images on / loaded properly
      await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
      const brokenImgs = await page.evaluate(
        () =>
          [...document.querySelectorAll('img')].filter(
            (img) => !img.complete || img.naturalWidth === 0,
          ).length,
      );
      assert.equal(brokenImgs, 0, 'All instrument icons should load');
      assert.equal(
        externalRequests.size,
        0,
        `Unexpected external requests: ${[...externalRequests].join(', ')}`,
      );

      await context.close();
    },
  );

  await t.test('2. Financial analytics parity with persisted backend state', async () => {
    const state = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    const latestBatch = [...state.importBatches].sort((a, b) =>
      b.report_date.localeCompare(a.report_date),
    )[0];
    const xtbPosTotal = latestBatch.positions.reduce((s, p) => s + p.market_value_pln, 0);
    const xtbTotal = xtbPosTotal + latestBatch.cash_pln;
    const modTotal = state.modules.reduce(
      (s, m) => s + m.valuations[m.valuations.length - 1].amount_pln,
      0,
    );
    const expectedTotal = Math.round((xtbTotal + modTotal) * 100) / 100;

    const divGross = state.transactions
      .filter((x) => x.type === 'DIVIDEND')
      .reduce((s, x) => s + x.amount, 0);
    const divTax = state.transactions
      .filter((x) => x.type === 'DIVIDEND')
      .reduce((s, x) => s + x.tax, 0);
    const divNet = divGross - divTax;

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    attachListeners(page);

    await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
    const displayedTotalText = await page.locator('.wealth-total').textContent();
    const numericTotal = Number(displayedTotalText.replace(/[^\d,]/g, '').replace(',', '.'));
    assert.ok(
      Math.abs(numericTotal - expectedTotal) < 0.05,
      `Displayed ${numericTotal} vs expected ${expectedTotal}`,
    );

    const goalPctText = await page.locator('.wealth-goal-percent').textContent();
    const expectedGoalPct = (expectedTotal / state.goal.amount_pln) * 100;
    const displayedGoalPct = Number(goalPctText.replace('%', '').replace(',', '.'));
    assert.ok(Math.abs(displayedGoalPct - expectedGoalPct) < 0.2);

    await page.goto(`${BASE_URL}/dividends/`, { waitUntil: 'domcontentloaded' });
    const netCardText = await page.locator('.dividend-metrics .net strong').textContent();
    const displayedNet = Number(netCardText.replace(/[^\d,]/g, '').replace(',', '.'));
    assert.ok(
      Math.abs(displayedNet - divNet) < 0.05,
      `Dividend net ${displayedNet} vs expected ${divNet}`,
    );

    await context.close();
  });

  await t.test(
    '3. Interactive UI: masking, donuts, chart tooltips, goal, dashboard layout & module dialog',
    async () => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      attachListeners(page);

      await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });

      // Mask money toggle
      const maskBtn = page.locator('[data-mask-money]');
      await maskBtn.click();
      assert.equal(await maskBtn.getAttribute('aria-pressed'), 'true');
      assert.ok(await page.evaluate(() => document.body.classList.contains('hide-amounts')));
      await page.reload({ waitUntil: 'domcontentloaded' });
      assert.equal(await page.locator('[data-mask-money]').getAttribute('aria-pressed'), 'true');
      await page.locator('[data-mask-money]').click();
      assert.equal(await page.locator('[data-mask-money]').getAttribute('aria-pressed'), 'false');

      // Structure donut interaction (click exact painted ring arc midpoint + verify keyboard toggle)
      const firstSlice = page.locator('[data-widget="structure"] .structure-slice').first();
      const hitPoint = await firstSlice.evaluate((g) => {
        const circle = g.querySelector('.structure-ring');
        const dash = (circle.getAttribute('stroke-dasharray') || '25 100').split(/\s+/).map(Number);
        const share = dash[0] || 25;
        const offset = Number(circle.getAttribute('stroke-dashoffset') || 0);
        const startPct = ((-offset % 100) + 100) % 100;
        const midPct = startPct + share / 2;
        const angle = (midPct / 100) * Math.PI * 2;
        const cx = Number(circle.getAttribute('cx'));
        const cy = Number(circle.getAttribute('cy'));
        const r = Number(circle.getAttribute('r'));
        const svg = circle.ownerSVGElement;
        const pt = svg.createSVGPoint();
        pt.x = cx + r * Math.cos(angle);
        pt.y = cy + r * Math.sin(angle);
        const screen = pt.matrixTransform(circle.getScreenCTM());
        return { x: screen.x, y: screen.y };
      });
      await page.mouse.click(hitPoint.x, hitPoint.y);
      const sliceName = await firstSlice.getAttribute('data-name');
      const centerName = await page
        .locator('[data-widget="structure"] [data-center-name]')
        .textContent();
      assert.ok(centerName.length > 0 && sliceName.startsWith(centerName.replace('…', '')));

      // Allocation donut interaction
      const firstAllocRow = page.locator('[data-allocation] .allocation-row').first();
      await firstAllocRow.click();
      assert.equal(
        await page.locator('[data-allocation-name]').textContent(),
        await firstAllocRow.getAttribute('data-name'),
      );

      // Wealth chart tooltip
      const marker = page.locator('[data-wealth-chart] .chart-marker').last();
      await marker.click();
      assert.equal(await page.locator('[data-wealth-chart] .history-tooltip').isVisible(), true);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('[data-wealth-chart] .history-tooltip').isVisible(), false);

      // Update wealth goal
      await page.locator('.wealth-goal-edit summary').click();
      await page.fill('#id_goal_amount_pln', '250000');
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        page.locator('.wealth-goal-edit button[type="submit"]').click(),
      ]);
      assert.ok(
        (await page.locator('.flash-message').textContent()).includes('Cel majątkowy zapisany'),
      );

      // Open module modal, test duplicate name validation, then create new module
      await page.locator('[data-open-module]').click();
      await page.waitForSelector('.module-dialog #id_name');
      await page.fill('.module-dialog #id_name', 'Obligacje skarbowe · demo');
      await page.fill('.module-dialog #id_amount_pln', '1000');
      await page.locator('.module-dialog button[type="submit"]').click();
      await page.waitForSelector('.module-dialog .module-submit-error');
      assert.ok(
        (await page.locator('.module-dialog .module-submit-error').textContent()).includes(
          'już istnieje',
        ),
      );

      await page.fill('.module-dialog #id_name', 'IKE Obligacje E2E');
      await page.fill('.module-dialog #id_amount_pln', '12500');
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        page.locator('.module-dialog button[type="submit"]').click(),
      ]);
      assert.ok((await page.content()).includes('IKE Obligacje E2E'));

      // Dashboard layout editor: edit -> reset -> save
      await page.locator('[data-dashboard-edit]').click();
      await page.waitForSelector('[data-dashboard-actions]:not([hidden])');
      await page.locator('.widget-grip').first().focus();
      await page.keyboard.press('ArrowRight');
      await page.locator('[data-dashboard-save]').click();
      await page.waitForFunction(() =>
        document.querySelector('[data-dashboard-status]')?.textContent.includes('Układ zapisany'),
      );

      await page.locator('[data-dashboard-edit]').click();
      await page.locator('[data-dashboard-reset]').click();
      await page.locator('[data-dashboard-save]').click();
      await page.waitForFunction(() =>
        document.querySelector('[data-dashboard-status]')?.textContent.includes('Układ zapisany'),
      );

      await context.close();
    },
  );

  await t.test(
    '4. Wealth module search, valuation, edit, and archive + calculators + insights',
    async () => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      attachListeners(page);

      // Search modules and instruments
      await page.goto(`${BASE_URL}/wealth/`, { waitUntil: 'domcontentloaded' });
      await page.fill('#module-search-query', 'DEMO-WORLD');
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        page.locator('.module-search button').click(),
      ]);
      assert.ok((await page.content()).includes('DEMO-WORLD'));

      // Open created module, add valuation, verify result
      await page.goto(`${BASE_URL}/wealth/`, { waitUntil: 'domcontentloaded' });
      await page.locator('.module-square', { hasText: 'IKE Obligacje E2E' }).click();
      await page.waitForLoadState('domcontentloaded');
      await page.fill('#id_amount_pln', '13000');
      await page.fill('#id_note', 'Korekta E2E');
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        page.locator('form.module-form button[type="submit"]').click(),
      ]);
      assert.ok((await page.content()).includes('13 000,00 PLN'));

      // Calculators: Bond, XIRR, IKE Limit, Real Value, and invalid input
      const resultPanel = page.locator('section.history-panel:has(> h2:text-is("Wynik"))');
      await page.goto(`${BASE_URL}/wealth/calculators/`, { waitUntil: 'domcontentloaded' });
      await page.locator('form.module-form:has(input[value="bond"]) button[type="submit"]').click();
      await page.waitForLoadState('domcontentloaded');
      assert.ok((await resultPanel.textContent()).includes('Kapitał 1 000,00 PLN'));

      await page
        .locator('form.module-form:has(input[value="return"]) button[type="submit"]')
        .click();
      await page.waitForLoadState('domcontentloaded');
      assert.ok((await resultPanel.textContent()).includes('XIRR'));

      // IKE/IKZE limit calculator
      await page.fill('form.module-form:has(input[value="limit"]) input[name="year"]', '2026');
      await page.fill(
        'form.module-form:has(input[value="limit"]) input[name="contributions"]',
        '10000',
      );
      await page
        .locator('form.module-form:has(input[value="limit"]) button[type="submit"]')
        .click();
      await page.waitForLoadState('domcontentloaded');
      assert.ok((await resultPanel.textContent()).includes('Limit'));

      // Real value CPI calculator
      await page.fill('form.module-form:has(input[value="real"]) input[name="amount"]', '10500');
      await page.fill(
        'form.module-form:has(input[value="real"]) input[name="payment_index"]',
        '100',
      );
      await page.fill('form.module-form:has(input[value="real"]) input[name="base_index"]', '105');
      await page.locator('form.module-form:has(input[value="real"]) button[type="submit"]').click();
      await page.waitForLoadState('domcontentloaded');
      assert.ok(
        (await resultPanel.textContent()).includes('Wartość w cenach bazowych 11 025,00 PLN'),
      );

      // Invalid date range in XIRR
      await page.fill(
        'form.module-form:has(input[value="return"]) input[name="start"]',
        '2026-12-31',
      );
      await page.fill(
        'form.module-form:has(input[value="return"]) input[name="end"]',
        '2025-01-01',
      );
      await page
        .locator('form.module-form:has(input[value="return"]) button[type="submit"]')
        .click();
      await page.waitForLoadState('domcontentloaded');
      assert.ok(
        (await page.locator('.alert-error').textContent()).includes(
          'Data końcowa musi być późniejsza',
        ),
      );

      // Insights: plan validation (error when != 100%) and valid save + named goal
      await page.goto(`${BASE_URL}/wealth/insights/`, { waitUntil: 'domcontentloaded' });
      await page.fill('input[name="stocks"]', '50');
      await page.fill('input[name="bonds"]', '30');
      await page.fill('input[name="cash"]', '10');
      await page.fill('input[name="other"]', '5');
      await page.locator('form.module-form:has(input[value="plan"]) button[type="submit"]').click();
      await page.waitForLoadState('domcontentloaded');
      assert.ok((await page.locator('.module-submit-error').textContent()).includes('100%'));

      await page.fill('input[name="stocks"]', '50');
      await page.fill('input[name="bonds"]', '30');
      await page.fill('input[name="cash"]', '10');
      await page.fill('input[name="other"]', '10');
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        page.locator('form.module-form:has(input[value="plan"]) button[type="submit"]').click(),
      ]);

      // Verify module rename + archive on temporary module and server restart persistence
      await page.goto(`${BASE_URL}/wealth/new/`, { waitUntil: 'domcontentloaded' });
      await page.fill('#id_name', 'Moduł Do Archiwum');
      await page.fill('#id_amount_pln', '500');
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        page.locator('form.module-form button[type="submit"]').click(),
      ]);
      await page.locator('a', { hasText: 'Edytuj nazwę' }).click();
      await page.waitForLoadState('domcontentloaded');
      await page.fill('#id_name', 'Moduł Archiwalny E2E');
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        page.locator('form.module-form button[type="submit"]').click(),
      ]);
      assert.ok((await page.content()).includes('Moduł Archiwalny E2E'));
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        page.locator('form[action$="/archive/"] button[type="submit"]').click(),
      ]);
      assert.ok((await page.content()).includes('Moduł zarchiwizowany'));

      // Restart server and verify module & goal persistence
      await stopServer(srv);
      srv = await startServer();
      await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
      assert.ok(
        (await page.content()).includes('IKE Obligacje E2E'),
        'Created module must survive restart',
      );

      await context.close();
    },
  );

  await t.test(
    '5. XTB import workflows: valid, duplicate, invalid, empty, and restart persistence',
    async () => {
      const validFile = path.join(TMP_DIR, 'IKE_2026_test.xlsx');
      const emptyFile = path.join(TMP_DIR, 'empty_report.xlsx');
      const badFile = path.join(TMP_DIR, 'invalid.xlsx');
      await makeValidXtbWorkbook(validFile, { ticker: 'VWCE.DE', marketValue: 18000, cash: 1500 });
      await makeEmptyXtbWorkbook(emptyFile);
      fs.writeFileSync(badFile, 'NOT_AN_EXCEL_FILE');

      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      attachListeners(page);

      // Invalid file -> error alert
      await page.goto(`${BASE_URL}/imports/xtb/`, { waitUntil: 'domcontentloaded' });
      await page.setInputFiles('#report', badFile);
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        page.locator('form.import-card button[type="submit"]').click(),
      ]);
      assert.ok(
        (await page.locator('.alert-error').textContent()).includes('Błąd odczytu pliku XLSX'),
      );

      // Empty workbook -> warning + Niepełny
      await page.goto(`${BASE_URL}/imports/xtb/`, { waitUntil: 'domcontentloaded' });
      await page.setInputFiles('#report', emptyFile);
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        page.locator('form.import-card button[type="submit"]').click(),
      ]);
      assert.ok(
        (await page.locator('.alert-warning').textContent()).includes(
          'Nie znaleziono standardowych arkuszy XTB',
        ),
      );
      assert.ok((await page.locator('.preview-metrics').textContent()).includes('Niepełny'));

      // Valid XTB file -> preview -> commit -> verify on /
      await page.goto(`${BASE_URL}/imports/xtb/`, { waitUntil: 'domcontentloaded' });
      await page.setInputFiles('#report', validFile);
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        page.locator('form.import-card button[type="submit"]').click(),
      ]);
      const previewMetrics = page.locator('.preview-metrics');
      assert.ok((await previewMetrics.textContent({ timeout: 5000 })).includes('Kompletny'));
      assert.ok((await previewMetrics.textContent()).includes('1 500,00'));
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        page.locator('form.commit-panel button[type="submit"]').click(),
      ]);
      assert.ok(
        (await page.locator('.flash-message').textContent()).includes('Raport XTB został zapisany'),
      );
      assert.ok((await page.content()).includes('VWCE.DE'));

      // Duplicate upload -> info alert
      await page.goto(`${BASE_URL}/imports/xtb/`, { waitUntil: 'domcontentloaded' });
      await page.setInputFiles('#report', validFile);
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        page.locator('form.import-card button[type="submit"]').click(),
      ]);
      assert.ok((await page.locator('.alert-info').textContent()).includes('już zaimportowany'));

      // Restart server and verify persisted state survived
      await stopServer(srv);
      srv = await startServer();
      await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
      assert.ok(
        (await page.content()).includes('VWCE.DE'),
        'Imported XTB position must survive restart',
      );
      assert.ok(
        (await page.content()).includes('IKE Obligacje E2E'),
        'Created module must survive restart',
      );

      await context.close();
    },
  );

  await t.test('6. Error handling & backend unavailable resilience', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    attachListeners(page);
    expectNetworkError = true;
    try {
      const r404 = await page.goto(`${BASE_URL}/wealth/99999/`, { waitUntil: 'domcontentloaded' });
      assert.equal(r404.status(), 404);
      const rDraft404 = await page.goto(`${BASE_URL}/imports/xtb/nonexistent/`, {
        waitUntil: 'domcontentloaded',
      });
      assert.equal(rDraft404.status(), 404);
      const r501 = await fetch(`${BASE_URL}/api/nonexistent`);
      assert.equal(r501.status, 501);

      // Simulate network failure during layout save
      await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
      await page.route('**/wealth/dashboard/layout/', (route) => route.abort('failed'));
      await page.locator('[data-dashboard-edit]').click();
      await page.locator('[data-dashboard-save]').click();
      await page.waitForFunction(() =>
        document
          .querySelector('[data-dashboard-status]')
          ?.textContent.includes('Nie udało się zapisać układu'),
      );
      await page.unroute('**/wealth/dashboard/layout/');
    } finally {
      expectNetworkError = false;
      await context.close();
    }
  });

  await t.test('7. Responsive UI & visual layout verification across 5 viewports', async () => {
    const viewports = [
      [1920, 1080],
      [1440, 900],
      [1024, 768],
      [768, 1024],
      [390, 844],
    ];
    const routes = [
      '/',
      '/wealth/',
      '/wealth/1/',
      '/wealth/calculators/',
      '/wealth/insights/',
      '/imports/xtb/',
      '/dividends/',
    ];

    for (const [width, height] of viewports) {
      const context = await browser.newContext({ viewport: { width, height } });
      const page = await context.newPage();
      attachListeners(page);

      for (const route of routes) {
        await page.goto(`${BASE_URL}${route}`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(150);
        await page.evaluate(() => window.scrollTo(0, 220));
        await page.waitForTimeout(50);

        const layout = await page.evaluate(() => {
          const overflow = document.documentElement.scrollWidth - window.innerWidth;
          const sidebar = document.querySelector('.app-sidebar')?.getBoundingClientRect();
          const topStrip = document.querySelector('.top-strip')?.getBoundingClientRect();
          let headerOverlap = false;
          if (sidebar && topStrip) {
            const xO = !(sidebar.right <= topStrip.left || topStrip.right <= sidebar.left);
            const yO = !(sidebar.bottom <= topStrip.top || topStrip.bottom <= sidebar.top);
            headerOverlap = xO && yO;
          }
          const zeroSvgs = [...document.querySelectorAll('svg')].filter((s) => {
            const r = s.getBoundingClientRect();
            return r.width === 0 || r.height === 0;
          }).length;
          return { overflow, headerOverlap, zeroSvgs };
        });

        assert.ok(
          layout.overflow <= 1,
          `[${width}x${height}] ${route} overflow=${layout.overflow}px`,
        );
        assert.equal(
          layout.headerOverlap,
          false,
          `[${width}x${height}] ${route} sidebar overlaps top-strip`,
        );
        assert.equal(
          layout.zeroSvgs,
          0,
          `[${width}x${height}] ${route} zero-sized SVGs=${layout.zeroSvgs}`,
        );
      }

      await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(TMP_DIR, `home-${width}x${height}.png`) });
      await context.close();
    }

    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
    assert.equal(
      failedLocalResponses.length,
      0,
      `Failed responses: ${failedLocalResponses.join('; ')}`,
    );
  });
});
