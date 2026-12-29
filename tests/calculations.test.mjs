import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bondScenario,
  bondSchedule,
  chartData,
  computePortfolioMetrics,
  limitStatus,
  realValue,
  wealthChart,
  xirr,
} from '../lib/calculations.js';
import { pln, decimal3, floatformat, formatDatePL, instrumentKind } from '../lib/format.js';
import { unitizedXtbSnapshots, xtbSp500Comparison } from '../lib/benchmark.js';
import { nbpMidRatesForDates } from '../lib/nbp.js';
import {
  cleanupImportDrafts,
  deleteImportDraft,
  loadImportDraft,
  saveImportDraft,
} from '../lib/import-drafts.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('xirr calculates accurate annualized return for single cashflow pair', () => {
  const rate = xirr([
    ['2025-01-01', -10000],
    ['2026-01-01', 11000],
  ]);
  assert.ok(rate !== null);
  assert.ok(Math.abs(rate - 0.1) < 1e-5, `Expected ~0.10, got ${rate}`);
});

test('xirr handles multiple flows and rejects invalid sign patterns', () => {
  const rate = xirr([
    ['2025-01-01', -5000],
    ['2025-07-01', -5000],
    ['2026-01-01', 11000],
  ]);
  assert.ok(rate !== null && rate > 0.1 && rate < 0.2);
  assert.equal(
    xirr([
      ['2025-01-01', 1000],
      ['2026-01-01', 2000],
    ]),
    null,
  );
});

test('bondSchedule computes capitalized and coupon schedules with tax and exit fee', () => {
  const cap = bondSchedule(10, 100, [6.5, 6.5], 19, 0, true);
  assert.equal(cap.principal, 1000);
  const expectedGross = 1000 * 1.065 * 1.065 - 1000;
  const expectedTax = expectedGross * 0.19;
  assert.ok(Math.abs(cap.interest - expectedGross) < 1e-4);
  assert.equal(cap.fee, 0);
  assert.ok(Math.abs(cap.net - (1000 + expectedGross - expectedTax)) < 1e-4);

  const zeroYears = bondScenario(5, 100, 5, 0, 19, 50);
  assert.equal(zeroYears.interest, 0);
  assert.equal(zeroYears.fee, 0);
  assert.equal(zeroYears.net, 500);
});

test('limitStatus verifies 2024-2027 IKE/IKZE limits and rejects negatives', () => {
  const ike2026 = limitStatus(2026, 'IKE', 10000);
  assert.equal(ike2026.limit, 28260);
  assert.equal(ike2026.remaining, 18260);
  assert.equal(ike2026.excess, 0);

  const ikzeOver = limitStatus(2026, 'IKZE', 12000);
  assert.equal(ikzeOver.limit, 11304);
  assert.equal(ikzeOver.remaining, 0);
  assert.equal(ikzeOver.excess, 696);

  assert.equal(limitStatus(2020, 'IKE', 1000), null);
  assert.throws(() => limitStatus(2026, 'IKE', -1));
});

test('realValue adjusts amount using CPI ratio and rejects non-positive indices', () => {
  assert.equal(realValue(1000, 100, 110), 1100);
  assert.throws(() => realValue(1000, 0, 110));
});

test('chartData and wealthChart generate valid SVG geometry', () => {
  const c = chartData([
    ['2026-01-01', 10000],
    ['2026-02-01', 12000],
  ]);
  assert.equal(c.points.length, 2);
  assert.ok(c.path.startsWith('M'));

  const donut = wealthChart([
    { name: 'A', value: 60, share: 60, color_index: 0 },
    { name: 'B', value: 40, share: 40, color_index: 1 },
  ]);
  assert.equal(donut.segments.length, 2);
});

test('format helpers format PLN, decimals, and Polish dates accurately', () => {
  assert.equal(pln(12345.67), '12 345,67');
  assert.equal(pln(null), '—');
  assert.equal(decimal3(1.2345), '1,234');
  assert.equal(floatformat(12.345, 1), '12,3');
  assert.equal(formatDatePL('2026-04-05'), '05.04.2026');
});

test('instrumentKind classifies XTB ETF tickers when reports carry no instrument names', () => {
  // Real XTB reports store only the trading symbol; these are actual ETF
  // symbols that must classify as ETF without any name to inspect.
  const etfTickers = [
    'SXR8.DE',
    'IUSQ.DE',
    'EUNL.DE',
    'SXRT.DE',
    'EQQQ.UK',
    'EIMI.UK',
    'BOTZ.UK',
    'ETFBM40TR.PL',
    'VWRL.UK',
    'CSPX.UK',
  ];
  for (const ticker of etfTickers) {
    assert.equal(instrumentKind(ticker, ticker), 'etf', `${ticker} should be an ETF`);
  }
  // Equities must stay out of the ETF bucket.
  const stockTickers = ['MSFT.US', 'CDR.PL', 'NVDA.US', 'XTB.PL', 'TSLA.US', 'KRU.PL', 'GOOGC.US'];
  for (const ticker of stockTickers) {
    assert.equal(instrumentKind(ticker, ticker), 'instrument', `${ticker} should not be an ETF`);
  }
  // Name-based detection still works when a name is available.
  assert.equal(instrumentKind('UNKNOWN.DE', 'iShares Core MSCI World UCITS ETF'), 'etf');
  assert.equal(instrumentKind('UNKNOWN.DE', 'Xtrackers MSCI World Information Technology'), 'etf');
  assert.equal(instrumentKind('UNKNOWN.US', 'Microsoft Corporation'), 'instrument');
});

test('unitized XTB NAV neutralizes an external deposit between snapshots', () => {
  const accounts = [{ id: 'a', broker: 'XTB' }];
  const batches = [
    {
      id: 1,
      account_id: 'a',
      report_date: '2025-01-01',
      snapshot_complete: true,
      positions: [],
      cash_pln: 1000,
    },
    {
      id: 2,
      account_id: 'a',
      report_date: '2025-02-01',
      snapshot_complete: true,
      positions: [],
      cash_pln: 2200,
    },
  ];
  const result = unitizedXtbSnapshots(accounts, batches, [
    { account_id: 'a', type: 'DEPOSIT', amount: 1000, transaction_date: '2025-01-15' },
  ]);
  assert.equal(result.points[0].nav, 100);
  assert.equal(result.points[1].nav, 110);
  assert.equal(result.approximate_flows, true);
});

test('unitized XTB NAV ignores a paired transfer between XTB accounts', () => {
  const accounts = [
    { id: 'a', broker: 'XTB' },
    { id: 'b', broker: 'XTB' },
  ];
  const batches = [
    {
      id: 1,
      account_id: 'a',
      report_date: '2025-01-01',
      snapshot_complete: true,
      positions: [],
      cash_pln: 1000,
    },
    {
      id: 2,
      account_id: 'a',
      report_date: '2025-02-01',
      snapshot_complete: true,
      positions: [],
      cash_pln: 900,
    },
    {
      id: 3,
      account_id: 'b',
      report_date: '2025-01-01',
      snapshot_complete: true,
      positions: [],
      cash_pln: 1000,
    },
    {
      id: 4,
      account_id: 'b',
      report_date: '2025-02-01',
      snapshot_complete: true,
      positions: [],
      cash_pln: 1100,
    },
  ];
  const transactions = [
    {
      account_id: 'a',
      type: 'WITHDRAWAL',
      amount: 100,
      transaction_date: '2025-01-15',
      source_type: 'IKE withdrawal',
    },
    {
      account_id: 'b',
      type: 'DEPOSIT',
      amount: 100,
      transaction_date: '2025-01-15',
      source_type: 'IKE deposit',
    },
  ];
  const result = unitizedXtbSnapshots(accounts, batches, transactions);
  assert.equal(result.points[1].nav, 100);
  assert.equal(result.approximate_flows, false);
});

test('benchmark pads Yahoo range for Sunday snapshot and normalizes with prior NBP rate', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffa-benchmark-'));
  const prevRoot = process.env.ANALIZATOR_DATA_ROOT;
  process.env.ANALIZATOR_DATA_ROOT = dir;
  const accounts = [{ id: 'a', broker: 'XTB' }];
  const batches = [
    {
      id: 1,
      account_id: 'a',
      report_date: '2026-11-29',
      snapshot_complete: true,
      positions: [],
      cash_pln: 1000,
    },
    {
      id: 2,
      account_id: 'a',
      report_date: '2026-12-01',
      snapshot_complete: true,
      positions: [],
      cash_pln: 1100,
    },
  ];
  const fetchMock = async (url) => {
    if (String(url).includes('query1.finance.yahoo.com')) {
      assert.ok(
        Number(new URL(url).searchParams.get('period1')) <
          Date.parse('2026-11-29T00:00:00Z') / 1000,
      );
      return {
        ok: true,
        status: 200,
        json: async () => ({
          chart: {
            result: [
              {
                timestamp: [
                  Date.parse('2026-11-27T00:00:00Z') / 1000,
                  Date.parse('2026-12-01T00:00:00Z') / 1000,
                ],
                indicators: { quote: [{ close: [100, 110] }] },
              },
            ],
          },
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        rates: [
          { effectiveDate: '2026-11-27', mid: 4 },
          { effectiveDate: '2026-12-01', mid: 4.1 },
        ],
      }),
    };
  };
  try {
    const result = await xtbSp500Comparison(
      accounts,
      batches,
      [],
      fetchMock,
      Date.now(),
      'sp500tr',
    );
    assert.equal(result.error, undefined);
    assert.equal(result.benchmark_points.length, 2);
    assert.equal(result.benchmark_points[0].nav, 100);
    assert.equal(result.benchmark_points[1].nav, 112.75);
    assert.ok(fs.existsSync(path.join(dir, 'benchmark-cache', 'sp500tr-yahoo.json')));
  } finally {
    if (prevRoot === undefined) {
      delete process.env.ANALIZATOR_DATA_ROOT;
    } else {
      process.env.ANALIZATOR_DATA_ROOT = prevRoot;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('NBP FX cache reuses covered dates and only fetches a new tail after its cache check expires', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffa-fx-incremental-'));
  const previous = process.env.ANALIZATOR_DATA_ROOT;
  process.env.ANALIZATOR_DATA_ROOT = dir;
  const calls = [];
  try {
    const fetchMock = async (url) => {
      calls.push(String(url));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          rates: [
            { effectiveDate: '2026-11-27', mid: 4.0 },
            { effectiveDate: '2026-12-01', mid: 4.1 },
          ],
        }),
      };
    };
    await nbpMidRatesForDates('USD', ['2026-11-29', '2026-12-01'], fetchMock);
    assert.equal(calls.length, 1);
    await nbpMidRatesForDates('USD', ['2026-11-29', '2026-12-01'], async () => {
      throw new Error('covered dates must use cache');
    });
    assert.equal(calls.length, 1);

    const cachePath = path.join(dir, 'benchmark-cache', 'fx-USD.json');
    const cache = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    cache.fetched_at = 1;
    fs.writeFileSync(cachePath, JSON.stringify(cache));
    const expanded = await nbpMidRatesForDates('USD', ['2026-12-03'], async (url) => {
      calls.push(String(url));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          rates: [
            { effectiveDate: '2026-12-01', mid: 4.1 },
            { effectiveDate: '2026-12-02', mid: 4.2 },
          ],
        }),
      };
    });
    assert.equal(calls.length, 2);
    assert.equal(expanded.get('2026-12-03').rate, 4.2);
    assert.match(calls[1], /2026-11-17\/2026-12-03/);
  } finally {
    if (previous === undefined) {
      delete process.env.ANALIZATOR_DATA_ROOT;
    } else {
      process.env.ANALIZATOR_DATA_ROOT = previous;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('import preview draft survives process restart and is removed after commit', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffa-draft-'));
  const dbPath = path.join(dir, 'portfolio-state.json');
  const draft = {
    token: '0123456789abcdef0123456789abcdef',
    createdAt: Date.now(),
    analysis: { report_date: '2026-12-21' },
  };
  try {
    saveImportDraft(dbPath, draft);
    cleanupImportDrafts(dbPath);
    assert.deepEqual(loadImportDraft(dbPath, draft.token), draft);
    deleteImportDraft(dbPath, draft.token);
    assert.equal(loadImportDraft(dbPath, draft.token), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('xirr handles empty/single flows and leap years', () => {
  assert.equal(xirr([]), null);
  assert.equal(xirr([['2024-01-01', -1000]]), null);
  const leapRate = xirr([
    ['2024-01-01', -1000],
    ['2025-01-01', 1100],
  ]);
  const expected = Math.pow(1.1, 365 / 366) - 1;
  assert.ok(leapRate !== null && Math.abs(leapRate - expected) < 1e-6);
});

test('computePortfolioMetrics annualizes volatility and downside deviation using actual observation intervals', () => {
  // Monthly snapshots (avg interval 30 days => periodsPerYear = 365 / 30)
  const monthlyPoints = [
    { date: '2025-01-01', nav: 100 },
    { date: '2025-01-31', nav: 110 }, // +10%
    { date: '2025-03-02', nav: 99 }, // -10%
    { date: '2025-04-01', nav: 108.9 }, // +10%
  ];
  const monthly = computePortfolioMetrics(monthlyPoints, [], null, 0);
  const expectedMonthlyPeriods = 365 / 30;
  const r = [0.1, -0.1, 0.1];
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  const sampleStd = Math.sqrt(r.reduce((s, x) => s + (x - mean) ** 2, 0) / (r.length - 1));
  const expectedVol = sampleStd * Math.sqrt(expectedMonthlyPeriods);
  const expectedDownside = Math.sqrt(0.1 ** 2 / r.length) * Math.sqrt(expectedMonthlyPeriods);
  assert.ok(Math.abs(monthly.volatility - expectedVol) < 1e-8);
  assert.ok(Math.abs(monthly.periods_per_year - expectedMonthlyPeriods) < 1e-8);
  assert.ok(Math.abs(monthly.max_drawdown - -0.1) < 1e-8);
  assert.ok(Math.abs(monthly.twr - 0.089) < 1e-8);
  assert.equal(monthly.cagr, null);
  const ann = (108.9 / 100) ** (365 / 90) - 1;
  assert.ok(Math.abs(monthly.sharpe - ann / expectedVol) < 1e-8);
  assert.ok(Math.abs(monthly.sortino - ann / expectedDownside) < 1e-8);

  // Daily snapshots (avg interval 1 day => periodsPerYear = 365)
  const dailyPoints = [
    { date: '2025-01-01', nav: 100 },
    { date: '2025-01-02', nav: 101 },
    { date: '2025-01-03', nav: 99.99 },
  ];
  const daily = computePortfolioMetrics(dailyPoints, [], null, 0);
  assert.ok(Math.abs(daily.periods_per_year - 365) < 1e-8);

  // Irregular snapshots (gaps: 10, 50, 120 => total 180, avg 60 days => 365 / 60)
  const irregularPoints = [
    { date: '2025-01-01', nav: 100 },
    { date: '2025-01-11', nav: 105 },
    { date: '2025-03-02', nav: 102 },
    { date: '2025-06-30', nav: 112 },
  ];
  const irregular = computePortfolioMetrics(irregularPoints, [], null, 0);
  assert.ok(Math.abs(irregular.periods_per_year - 365 / 60) < 1e-8);
  assert.ok(irregular.volatility < daily.volatility);

  // Full year CAGR
  const yearlyPoints = [
    { date: '2025-01-01', nav: 100 },
    { date: '2026-01-01', nav: 121 },
  ];
  const yearly = computePortfolioMetrics(yearlyPoints, [['2025-01-01', -1000]], 1210, 0);
  assert.ok(Math.abs(yearly.cagr - 0.21) < 1e-8);
  assert.ok(yearly.xirr !== null && Math.abs(yearly.xirr - 0.21) < 1e-5);
});
