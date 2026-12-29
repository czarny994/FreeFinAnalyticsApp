import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import ejs from 'ejs';
import { inferBondType, maturityDate, validateBondLot, valueBondLot } from '../lib/bonds.js';
import { fetchBondSeriesParams, refreshBondCatalog, refreshMacroRates } from '../lib/bond-data.js';

const catalog = {
  EDO1236: {
    bond_type: 'EDO',
    maturity_months: 120,
    first_period_rate: 5,
    margin: 2,
    early_redemption_fee: 3,
    nominal_value: 100,
  },
};

test('bond series validation infers type and applies safe defaults', () => {
  assert.equal(inferBondType('edo1236'), 'EDO');
  assert.equal(inferBondType('BAD1236'), null);
  assert.deepEqual(
    validateBondLot(
      { series_code: 'edo1236', purchase_date: '2024-01-15', quantity: '3' },
      catalog,
    ),
    {
      series_code: 'EDO1236',
      bond_type: 'EDO',
      purchase_date: '2024-01-15',
      quantity: 3,
      unit_price: 100,
      tax_wrapper: 'STANDARD',
      broker: null,
    },
  );
  assert.throws(
    () =>
      validateBondLot(
        { series_code: 'EDO9999', purchase_date: '2024-01-15', quantity: 3 },
        catalog,
      ),
    /Nieznana seria/,
  );
  assert.throws(
    () =>
      validateBondLot(
        { series_code: 'EDO1236', purchase_date: '2024-01-15', quantity: 3 },
        { EDO1236: { ...catalog.EDO1236, first_period_rate: null } },
      ),
    /brak potwierdzonych warunków/,
  );
});

test('bond valuation distinguishes standard tax from IKE and computes maturity date', () => {
  const lot = {
    id: 1,
    series_code: 'EDO1236',
    bond_type: 'EDO',
    purchase_date: '2024-01-15',
    quantity: 2,
    tax_wrapper: 'STANDARD',
  };
  assert.equal(maturityDate(lot, catalog.EDO1236), '2034-01-15');
  const standard = valueBondLot(lot, catalog.EDO1236, '2024-12-15');
  const ike = valueBondLot({ ...lot, tax_wrapper: 'IKE' }, catalog.EDO1236, '2024-12-15');
  assert.equal(standard.complete, true);
  assert.ok(standard.tax > 0);
  assert.equal(ike.tax, 0);
  assert.ok(ike.net_redemption_value > standard.net_redemption_value);
});

test('bond valuation matches official CPI publication lag, per-period accrual, and coupon reporting', () => {
  const macro = [
    { date: '2026-08-15', cpi_yoy: 3.4 },
    { date: '2026-09-15', cpi_yoy: 4.1 }, // Not published by the October reset date.
    { date: '2026-10-15', cpi_yoy: 3.5 },
  ];
  const coi1029 = valueBondLot(
    {
      series_code: 'COI1029',
      bond_type: 'COI',
      purchase_date: '2025-10-22',
      quantity: 2,
      tax_wrapper: 'STANDARD',
    },
    {
      bond_type: 'COI',
      maturity_months: 48,
      first_period_rate: 5.5,
      margin: 1.5,
      early_redemption_fee: 2,
      nominal_value: 100,
    },
    '2026-12-28',
    macro,
  );
  assert.equal(coi1029.accrued_interest, 1.8);
  assert.equal(coi1029.gross_value, 201.8);
  assert.equal(coi1029.fee, 4); // Later COI periods deduct the full fee, even if it exceeds accrued interest.
  assert.equal(coi1029.net_redemption_value, 197.8);
  assert.equal(coi1029.paid_interest, 11);

  const coi1229 = valueBondLot(
    {
      series_code: 'COI1229',
      bond_type: 'COI',
      purchase_date: '2025-12-09',
      quantity: 5,
      tax_wrapper: 'STANDARD',
    },
    {
      bond_type: 'COI',
      maturity_months: 48,
      first_period_rate: 5,
      margin: 1.5,
      early_redemption_fee: 2,
      nominal_value: 100,
    },
    '2026-12-28',
    macro,
  );
  assert.equal(coi1229.accrued_interest, 1.3);
  assert.equal(coi1229.gross_value, 501.3);
  assert.equal(coi1229.net_redemption_value, 491.3);

  const edo1035 = valueBondLot(
    {
      series_code: 'EDO1035',
      bond_type: 'EDO',
      purchase_date: '2025-10-08',
      quantity: 10,
      tax_wrapper: 'STANDARD',
    },
    {
      bond_type: 'EDO',
      maturity_months: 120,
      first_period_rate: 6,
      margin: 2,
      early_redemption_fee: 3,
      nominal_value: 100,
    },
    '2026-12-28',
    macro,
  );
  assert.equal(edo1035.accrued_interest, 72.7);
  assert.equal(edo1035.gross_value, 1072.7);
  assert.equal(edo1035.fee, 30);
  assert.equal(edo1035.tax, 8.1);
  assert.equal(edo1035.net_redemption_value, 1034.6);

  const edo0436 = valueBondLot(
    {
      series_code: 'EDO0436',
      bond_type: 'EDO',
      purchase_date: '2026-04-13',
      quantity: 3,
      tax_wrapper: 'STANDARD',
    },
    {
      bond_type: 'EDO',
      maturity_months: 120,
      first_period_rate: 5.35,
      margin: 2,
      early_redemption_fee: 3,
      nominal_value: 100,
    },
    '2026-12-28',
    macro,
  );
  assert.equal(edo0436.accrued_interest, 11.4);
  assert.equal(edo0436.gross_value, 311.4);
});

test('monthly NBP bonds use the fixing from the tenth Polish working day before the period month', () => {
  const lot = {
    series_code: 'ROR1227',
    bond_type: 'ROR',
    purchase_date: '2026-12-01',
    quantity: 1,
    tax_wrapper: 'STANDARD',
  };
  const params = {
    bond_type: 'ROR',
    maturity_months: 12,
    first_period_rate: 4,
    margin: 0,
    early_redemption_fee: 0.5,
    nominal_value: 100,
  };
  const result = valueBondLot(lot, params, '2027-02-01', [
    { date: '2026-12-16', nbp_reference_rate: 3.5 },
    { date: '2026-12-18', nbp_reference_rate: 4.0 },
  ]);
  // The January interest period has 31 days; the monthly formula is rate / 12, not ACT/365.
  assert.equal(result.paid_interest, 0.62);
  assert.equal(result.accrued_interest, 0);
  assert.equal(result.fee, 0.5);
});

test('missing macro values are not silently treated as a zero rate', () => {
  const lot = {
    series_code: 'EDO1236',
    bond_type: 'EDO',
    purchase_date: '2024-01-15',
    quantity: 1,
    tax_wrapper: 'STANDARD',
  };
  const result = valueBondLot(lot, catalog.EDO1236, '2025-01-16', [
    { date: '2024-12-01', cpi_yoy: null },
  ]);
  assert.equal(result.complete, false);
  assert.match(result.reason, /Brak stawki makro/);
});

test('maturity values include final coupons or capitalized interest and tax', () => {
  const tos = valueBondLot(
    {
      series_code: 'TOS1229',
      bond_type: 'TOS',
      purchase_date: '2026-12-01',
      quantity: 1,
      tax_wrapper: 'STANDARD',
    },
    {
      bond_type: 'TOS',
      maturity_months: 36,
      first_period_rate: 4.4,
      margin: 0,
      early_redemption_fee: 1,
      nominal_value: 100,
    },
    '2029-12-01',
  );
  assert.equal(tos.matured, true);
  assert.equal(tos.gross_value, 113.79);
  assert.equal(tos.tax, 2.62);
  assert.equal(tos.net_redemption_value, 111.17);

  const ots = valueBondLot(
    {
      series_code: 'OTS0327',
      bond_type: 'OTS',
      purchase_date: '2026-12-01',
      quantity: 1,
      tax_wrapper: 'STANDARD',
    },
    {
      bond_type: 'OTS',
      maturity_months: 3,
      first_period_rate: 2,
      margin: 0,
      early_redemption_fee: 0,
      nominal_value: 100,
    },
    '2027-03-01',
  );
  assert.equal(ots.matured, true);
  assert.equal(ots.gross_value, 100.49);
  assert.equal(ots.net_redemption_value, 100.4);
});

test('missing macro data returns an incomplete valuation instead of guessing', () => {
  const lot = {
    series_code: 'EDO1236',
    bond_type: 'EDO',
    purchase_date: '2020-01-01',
    quantity: 1,
    tax_wrapper: 'STANDARD',
  };
  const result = valueBondLot(lot, catalog.EDO1236, '2022-01-01', []);
  assert.equal(result.complete, false);
  assert.match(result.reason, /Brak stawki makro/);
});

test('historical issue terms are parsed from the issuer issue-letter page and cached', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bond-catalog-test-'));
  const previous = process.env.ANALIZATOR_DATA_ROOT;
  process.env.ANALIZATOR_DATA_ROOT = tmp;
  try {
    let requests = 0;
    const fetchMock = async (url) => {
      requests += 1;
      assert.match(url, /listy-emisyjne\/\?id=edo0626/);
      return new Response(
        '<h1>List emisyjny obligacji EDO0626</h1><p>Oprocentowanie w pierwszym rocznym okresie odsetkowym wynosi 5,00%. W kolejnych okresach marża 2,00% plus inflacja. Opłata za przedterminowy wykup 3,00 zł.</p>',
      );
    };
    const params = await fetchBondSeriesParams('EDO0626', fetchMock);
    assert.equal(params.first_period_rate, 5);
    assert.equal(params.margin, 2);
    assert.equal(params.early_redemption_fee, 3);
    const cached = JSON.parse(
      fs.readFileSync(path.join(tmp, 'bond-cache', 'catalog.json'), 'utf8'),
    );
    assert.equal(cached.series.EDO0626.margin, 2);
    assert.equal(requests, 1);
  } finally {
    if (previous === undefined) {
      delete process.env.ANALIZATOR_DATA_ROOT;
    } else {
      process.env.ANALIZATOR_DATA_ROOT = previous;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('verified historical EDO and COI series are available in the catalog and resolve their terms', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bond-historical-series-'));
  const previous = process.env.ANALIZATOR_DATA_ROOT;
  process.env.ANALIZATOR_DATA_ROOT = tmp;
  try {
    const catalog = await refreshBondCatalog(async () => {
      throw new Error('test network is offline');
    });
    assert.equal(catalog.EDO0436.first_period_rate, 5.35);
    assert.equal(catalog.EDO1035.first_period_rate, 6);
    assert.equal(catalog.COI1229.margin, 1.5);
    assert.equal(catalog.COI1029.early_redemption_fee, 2);
    assert.equal((await fetchBondSeriesParams('EDO0436')).issue_month, '2026-04');
  } finally {
    if (previous === undefined) {
      delete process.env.ANALIZATOR_DATA_ROOT;
    } else {
      process.env.ANALIZATOR_DATA_ROOT = previous;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('macro providers tolerate incomplete NBP/GUS responses without inventing rates', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bond-macro-test-'));
  const previous = process.env.ANALIZATOR_DATA_ROOT;
  process.env.ANALIZATOR_DATA_ROOT = tmp;
  try {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('CPI');
    sheet.addRow(['Data', 'Miesiąc', 'Analogiczny miesiąc poprzedniego roku = 100']);
    sheet.addRow(['2025-11', 11, 103.6]);
    const xlsx = await workbook.xlsx.writeBuffer();
    const result = await refreshMacroRates(async (url) => {
      if (url.includes('nbp.pl')) {
        return new Response(
          '<stopy><pozycje obowiazuje_od="2026-12-01"><pozycja id="ref" oprocentowanie="4,00" /></pozycje></stopy>',
        );
      }
      if (url.includes('portal-publikacje')) {
        return new Response(
          '<a href="/sites/default/files/test/miesieczne_wskazniki_cen_towarow_i_uslug_konsumpcyjnych_od_1982_roku_1.xlsx">XLSX</a>',
        );
      }
      return new Response(xlsx);
    });
    assert.ok(result.some((row) => row.nbp_reference_rate === 4));
    assert.ok(result.some((row) => Math.abs(row.cpi_yoy - 3.6) < 1e-9));
    const cache = JSON.parse(
      fs.readFileSync(path.join(tmp, 'bond-cache', 'macro-rates.json'), 'utf8'),
    );
    assert.ok(cache.fetched_at);
    let refetched = false;
    const cachedAgain = await refreshMacroRates(async () => {
      refetched = true;
      throw new Error('network should not be used for fresh cache');
    });
    assert.deepEqual(cachedAgain, result);
    assert.equal(refetched, false);
  } finally {
    if (previous === undefined) {
      delete process.env.ANALIZATOR_DATA_ROOT;
    } else {
      process.env.ANALIZATOR_DATA_ROOT = previous;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('GUS current tokenized XLSX link and long-format CPI rows are parsed even when the sandbox flag is set', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bond-gus-current-format-'));
  const previous = {
    root: process.env.ANALIZATOR_DATA_ROOT,
    disabled: process.env.CODEX_SANDBOX_NETWORK_DISABLED,
  };
  process.env.ANALIZATOR_DATA_ROOT = tmp;
  process.env.CODEX_SANDBOX_NETWORK_DISABLED = '1';
  try {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Miesięczne wskaźniki cen');
    sheet.addRow([
      'Nazwa zmiennej',
      'Jednostka terytorialna',
      'Sposób prezentacji',
      'Rok',
      'Miesiąc',
      'Wartość',
      'Flaga',
    ]);
    sheet.addRow(['Wskaźnik cen', 'Polska', 'Grudzień poprzedniego roku = 100', 2026, 11, 103.1]);
    sheet.addRow([
      'Wskaźnik cen',
      'Polska',
      'Analogiczny miesiąc poprzedniego roku = 100',
      2026,
      11,
      103.1,
    ]);
    const xlsx = await workbook.xlsx.writeBuffer();
    const visited = [];
    const result = await refreshMacroRates(async (url) => {
      visited.push(String(url));
      if (String(url).includes('nbp.pl')) {
        return new Response(
          '<stopy><pozycje obowiazuje_od="2026-12-01"><pozycja id="ref" oprocentowanie="4,00" /></pozycje></stopy>',
        );
      }
      if (String(url).includes('portal-publikacje')) {
        return new Response(
          '<a href="/file/264964/download?token=test">xlsx https://publikacje.new.stat.gov.pl/sites/default/files/2026-12/miesieczne_wskazniki_cen_towarow_i_uslug_konsumpcyjnych_od_1982_roku_1.xlsx Miesięczne wskaźniki cen towarów i usług konsumpcyjnych od 1982 r.</a>',
        );
      }
      assert.match(String(url), /\/file\/264964\/download\?token=test$/);
      return new Response(xlsx);
    });
    assert.equal(visited.length, 3);
    assert.ok(result.some((row) => row.cpi_yoy === 3.1 && row.date === '2026-11-15'));
  } finally {
    if (previous.root === undefined) {
      delete process.env.ANALIZATOR_DATA_ROOT;
    } else {
      process.env.ANALIZATOR_DATA_ROOT = previous.root;
    }
    if (previous.disabled === undefined) {
      delete process.env.CODEX_SANDBOX_NETWORK_DISABLED;
    } else {
      process.env.CODEX_SANDBOX_NETWORK_DISABLED = previous.disabled;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('macro refresh uses cached NBP/GUS data and only downloads a changed GUS workbook', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bond-macro-incremental-'));
  const previous = {
    root: process.env.ANALIZATOR_DATA_ROOT,
    disabled: process.env.CODEX_SANDBOX_NETWORK_DISABLED,
  };
  process.env.ANALIZATOR_DATA_ROOT = tmp;
  process.env.CODEX_SANDBOX_NETWORK_DISABLED = '1';
  try {
    const makeWorkbook = async (month, value) => {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('CPI');
      sheet.addRow([
        'Nazwa zmiennej',
        'Jednostka terytorialna',
        'Sposób prezentacji',
        'Rok',
        'Miesiąc',
        'Wartość',
      ]);
      sheet.addRow([
        'Wskaźnik cen',
        'Polska',
        'Analogiczny miesiąc poprzedniego roku = 100',
        2026,
        month,
        value,
      ]);
      return workbook.xlsx.writeBuffer();
    };
    const firstXlsx = await makeWorkbook(11, 103.1);
    const secondXlsx = await makeWorkbook(12, 104.2);
    const catalogUrl = (fileId) =>
      `<a href="/file/${fileId}/download?token=test">xlsx Miesięczne wskaźniki cen towarów i usług konsumpcyjnych od 1982 r.</a>`;
    const fetchFirst = async (url) => {
      if (String(url).includes('static.nbp.pl')) {
        return new Response(
          '<stopy><pozycje obowiazuje_od="2026-03-05"><pozycja id="ref" oprocentowanie="3,75" /></pozycje></stopy>',
          { headers: { etag: 'nbp-v1' } },
        );
      }
      if (String(url).includes('portal-publikacje')) {
        return new Response(catalogUrl(100));
      }
      return new Response(firstXlsx);
    };
    await refreshMacroRates(fetchFirst);
    const cachePath = path.join(tmp, 'bond-cache', 'macro-rates.json');
    const cache = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    cache.fetched_at = '2020-01-01T00:00:00.000Z';
    fs.writeFileSync(cachePath, JSON.stringify(cache));

    const recheckCalls = [];
    const unchanged = await refreshMacroRates(async (url, options) => {
      recheckCalls.push({ url: String(url), headers: options?.headers });
      if (String(url).includes('static.nbp.pl')) {
        assert.equal(options.headers['if-none-match'], 'nbp-v1');
        return new Response(null, { status: 304 });
      }
      return new Response(catalogUrl(100));
    });
    assert.equal(recheckCalls.length, 2);
    assert.ok(unchanged.some((row) => row.cpi_yoy === 3.1));

    const currentCache = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    currentCache.fetched_at = '2020-01-01T00:00:00.000Z';
    fs.writeFileSync(cachePath, JSON.stringify(currentCache));
    const changedCalls = [];
    const updated = await refreshMacroRates(async (url) => {
      changedCalls.push(String(url));
      if (String(url).includes('static.nbp.pl')) {
        return new Response(null, { status: 304 });
      }
      if (String(url).includes('portal-publikacje')) {
        return new Response(catalogUrl(101));
      }
      return new Response(secondXlsx);
    });
    assert.equal(changedCalls.length, 3);
    assert.ok(updated.some((row) => row.date === '2026-11-15' && row.cpi_yoy === 3.1));
    assert.ok(updated.some((row) => row.date === '2026-12-15' && row.cpi_yoy === 4.2));
  } finally {
    if (previous.root === undefined) {
      delete process.env.ANALIZATOR_DATA_ROOT;
    } else {
      process.env.ANALIZATOR_DATA_ROOT = previous.root;
    }
    if (previous.disabled === undefined) {
      delete process.env.CODEX_SANDBOX_NETWORK_DISABLED;
    } else {
      process.env.CODEX_SANDBOX_NETWORK_DISABLED = previous.disabled;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('bond page renders the series form, tax choice, valuation table, and maturity calendar', async () => {
  const html = await ejs.renderFile(path.join(process.cwd(), 'views/bonds/index.ejs'), {
    lots: [],
    catalog: [{ series_code: 'EDO1236', bond_type: 'EDO', first_period_rate: 5.35 }],
    events: [{ date: '2036-12-26', type: 'maturity', series_code: 'EDO1236', quantity: 3 }],
    currentGross: 0,
    currentNet: 0,
    accruedNet: 0,
    byType: {},
    byWrapper: {},
    total: 0,
    today: '2026-12-26',
    error: null,
    values: {},
    language: 'pl',
    appEnv: 'production',
    projectOrigin: 'test/repo',
    projectAuthor: 'test',
    fmt: { pln: (n) => Number(n).toFixed(2), formatDatePL: (v) => v },
  });
  assert.match(html, /action="\/bonds\/"/);
  assert.match(html, /name="series_code"/);
  assert.match(html, /value="EDO1236"/);
  assert.match(html, /name="tax_wrapper"/);
  assert.match(html, /Terminy wykupu/);
  assert.match(html, /2036-12-26/);
  assert.match(html, /Wykup obligacji/);
  assert.doesNotMatch(html, /Wypłata odsetek/);
});

test('bond lot state contributes its net redemption value to the wealth total', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bond-state-test-'));
  const previous = { root: process.env.ANALIZATOR_DATA_ROOT, env: process.env.ANALIZATOR_ENV };
  process.env.ANALIZATOR_DATA_ROOT = tmp;
  process.env.ANALIZATOR_ENV = 'production';
  try {
    const { store, stateOn } = await import(`../lib/store.js?bond-integration=${Date.now()}`);
    store.bondLots.push({
      id: 'integration-lot',
      series_code: 'EDO1236',
      bond_type: 'EDO',
      purchase_date: '2026-01-01',
      quantity: 2,
      unit_price: 100,
      tax_wrapper: 'IKE',
      status: 'ACTIVE',
    });
    store.bondSeriesParams.EDO1236 = { ...catalog.EDO1236, maturity_months: 120 };
    const state = stateOn('2026-06-01');
    const component = state.components.find((item) => item.kind === 'bonds');
    assert.ok(component);
    assert.equal(
      component.value,
      valueBondLot(store.bondLots[0], store.bondSeriesParams.EDO1236, '2026-06-01')
        .net_redemption_value,
    );
    assert.equal(state.total, component.value);
  } finally {
    if (previous.root === undefined) {
      delete process.env.ANALIZATOR_DATA_ROOT;
    } else {
      process.env.ANALIZATOR_DATA_ROOT = previous.root;
    }
    if (previous.env === undefined) {
      delete process.env.ANALIZATOR_ENV;
    } else {
      process.env.ANALIZATOR_ENV = previous.env;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
