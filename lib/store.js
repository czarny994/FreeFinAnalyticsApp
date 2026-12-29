import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fallbackIcon, instrumentKind } from './format.js';
import { computePortfolioMetrics, xirr } from './calculations.js';
import { maturityDate, valueBondLot } from './bonds.js';

export const DEFAULT_WIDGETS = [
  { id: 'summary', title: 'Podsumowanie', w: 7, h: 3 },
  { id: 'goal', title: 'Cel majątkowy', w: 5, h: 3 },
  { id: 'structure', title: 'Struktura majątku', w: 4, h: 4 },
  { id: 'concentration', title: 'Koncentracja XTB', w: 4, h: 4 },
  { id: 'allocation', title: 'ETF i akcje', w: 4, h: 4 },
  { id: 'history', title: 'Historia majątku', w: 8, h: 4 },
  { id: 'benchmark', title: 'Portfel vs S&P 500', w: 8, h: 4 },
  { id: 'dividends', title: 'Dywidendy kwartalnie', w: 4, h: 4 },
  { id: 'accounts', title: 'Rachunki XTB', w: 12, h: 5 },
  { id: 'returns', title: 'Wynik i stopa zwrotu', w: 12, h: 4 },
];

export const ASSET_CLASSES = ['Akcje', 'Obligacje', 'Gotówka', 'Pozostałe'];

export function validateLayout(layout) {
  if (!Array.isArray(layout) || layout.length !== DEFAULT_WIDGETS.length) {
    throw new Error('Nieprawidłowa liczba kafelków.');
  }
  const ids = new Set(DEFAULT_WIDGETS.map((w) => w.id));
  const seen = new Set();
  for (const item of layout) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Nieprawidłowy kafelek.');
    }
    const keys = Object.keys(item).sort().join(',');
    if (keys !== 'h,id,w') {
      throw new Error('Nieprawidłowy kafelek.');
    }
    if (!ids.has(item.id) || seen.has(item.id)) {
      throw new Error('Nieprawidłowy identyfikator.');
    }
    const minW = item.id === 'structure' ? 2 : 3;
    if (
      !Number.isInteger(item.w) ||
      !Number.isInteger(item.h) ||
      item.w < minW ||
      item.w > 12 ||
      item.h < 1 ||
      item.h > 8
    ) {
      throw new Error('Nieprawidłowy rozmiar.');
    }
    if (item.id === 'accounts' && item.w < 9) {
      throw new Error('Kafelek XTB wymaga co najmniej 9 kolumn.');
    }
    seen.add(item.id);
  }
  return layout;
}

export function migrateDashboardLayout(layoutState) {
  const current = Array.isArray(layoutState?.layout) ? layoutState.layout : [];
  const validIds = new Set(DEFAULT_WIDGETS.map((widget) => widget.id));
  const layout = current.filter((item) => item && validIds.has(item.id));
  const seen = new Set(layout.map((item) => item.id));
  for (const widget of DEFAULT_WIDGETS) {
    if (!seen.has(widget.id)) {
      layout.push({ id: widget.id, w: widget.w, h: widget.h });
    }
  }
  return { layout, version: Number(layoutState?.version) || 1 };
}

function isoDateDaysAgo(daysAgo) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

export function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function buildSeedState() {
  if (process.env.NODE_ENV === 'production' || process.env.ANALIZATOR_ENV === 'production') {
    return {
      nextModuleId: 1,
      nextBatchId: 1,
      accounts: [],
      importBatches: [],
      transactions: [],
      modules: [],
      bondLots: [],
      bondSeriesParams: {},
      macroRates: [],
      goal: null,
      dashboardLayout: {
        layout: DEFAULT_WIDGETS.map(({ id, w, h }) => ({ id, w, h })),
        version: 1,
      },
      preferences: {
        asset_classes: {},
        named_goals: [],
        allocation_plan: {},
        retirement_limits: {},
        liquidity_classes: {},
        bond_ladder: {},
      },
      drafts: new Map(),
    };
  }
  const days = [];
  for (let i = 11; i >= 0; i -= 1) {
    days.push(isoDateDaysAgo(i * 30));
  }

  const demoAccount = {
    id: 'demo-xtb',
    label: 'XTB · portfel przykładowy',
    broker: 'XTB',
    base_currency: 'PLN',
  };

  const instruments = [
    ['DEMO-WORLD', 'MSCI World ETF', 20, 520, 'EUR'],
    ['DEMO-SP500', 'S&P 500 ETF', 12, 710, 'EUR'],
    ['DEMO-EM', 'MSCI Emerging Markets ETF', 35, 185, 'PLN'],
    ['DEMO-TECH', 'Przykładowa spółka technologiczna', 16, 430, 'USD'],
    ['DEMO-IND', 'Przykładowa spółka przemysłowa', 40, 145, 'PLN'],
  ];

  const fxRates = { EUR: 4.3, USD: 4.0, PLN: 1 };
  const importBatches = [];
  const transactions = [];

  days.forEach((day, index) => {
    const factor = 0.84 + index * 0.015;
    const digest = crypto.createHash('sha256').update(`demo-xtb:${day}`).digest('hex');

    const positions = instruments.map(([ticker, name, qty, basePrice, currency]) => {
      const current = Math.round(basePrice * factor * 100) / 100;
      const openPrice = Math.round(basePrice * 0.84 * 100) / 100;
      const rate = fxRates[currency];
      const marketValuePln = Math.round(qty * current * rate * 100) / 100;
      const costPln = Math.round(qty * openPrice * rate * 100) / 100;
      return {
        ticker,
        instrument: name,
        volume: qty,
        current_price: current,
        open_price: openPrice,
        currency,
        market_value_pln: marketValuePln,
        net_profit_pln: Math.round((marketValuePln - costPln) * 100) / 100,
        net_profit_pct: index,
        as_of_date: day,
      };
    });

    importBatches.push({
      id: index + 1,
      account_id: demoAccount.id,
      file_name: `Przykład ${day}.xlsx`,
      file_sha256: digest,
      parser_version: 'demo',
      imported_at: `${day}T09:00:00.000Z`,
      report_date: day,
      snapshot_complete: true,
      positions,
      cash_pln: 1250,
      cash_known: true,
    });

    if (index % 3 === 0) {
      transactions.push({
        id: `dep-${index}`,
        account_id: demoAccount.id,
        type: 'DEPOSIT',
        amount: 2500,
        currency: 'PLN',
        ticker: '',
        transaction_date: day,
        source: 'report',
      });
    }
    if (index === 1 || index === 4 || index === 7 || index === 10) {
      const gross = Math.round((140 + index * 18) * 100) / 100;
      const tax = Math.round(gross * 0.15 * 100) / 100;
      transactions.push({
        id: `div-${index}`,
        account_id: demoAccount.id,
        type: 'DIVIDEND',
        amount: gross,
        tax,
        currency: 'PLN',
        ticker: index % 2 === 0 ? 'DEMO-WORLD' : 'DEMO-IND',
        transaction_date: day,
        source: 'report',
      });
    }
  });

  const moduleSpecs = [
    ['Obligacje skarbowe · demo', 34000, 280, 'Obligacje skarbowe (dane demonstracyjne)'],
    ['Lokata bankowa · demo', 18000, 65, 'Lokata bankowa (dane demonstracyjne)'],
    ['Oszczędności · demo', 9500, 175, 'Konto oszczędnościowe (dane demonstracyjne)'],
  ];

  const modules = moduleSpecs.map(([name, initial, increment, description], idx) => {
    const valuations = days.map((day, i) => ({
      valuation_date: day,
      revision: 1,
      amount_pln: initial + increment * i,
      note: 'Dane przykładowe',
    }));
    return {
      id: idx + 1,
      name,
      description,
      active_from: days[0],
      archived_on: null,
      valuations,
    };
  });

  return {
    nextModuleId: modules.length + 1,
    nextBatchId: importBatches.length + 1,
    accounts: [demoAccount],
    importBatches,
    transactions,
    modules,
    goal: { amount_pln: 150000 },
    dashboardLayout: {
      layout: DEFAULT_WIDGETS.map(({ id, w, h }) => ({ id, w, h })),
      version: 1,
    },
    preferences: {
      asset_classes: {},
      named_goals: [],
      allocation_plan: {},
      retirement_limits: {},
      liquidity_classes: {},
      bond_ladder: {},
      language: 'pl',
    },
    drafts: new Map(),
  };
}

function resolveDbPath() {
  const explicitPath = String(process.env.ANALIZATOR_DB_PATH || '').trim();
  if (explicitPath) {
    return path.resolve(explicitPath);
  }
  const dataRoot = String(process.env.ANALIZATOR_DATA_ROOT || '').trim();
  if (dataRoot) {
    return path.join(path.resolve(dataRoot), 'portfolio-state.json');
  }
  return path.join(process.cwd(), 'data', 'portfolio-state.json');
}

function serializeState(state) {
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    nextModuleId: Number(state.nextModuleId) || 1,
    nextBatchId: Number(state.nextBatchId) || 1,
    accounts: Array.isArray(state.accounts) ? state.accounts : [],
    importBatches: Array.isArray(state.importBatches) ? state.importBatches : [],
    transactions: Array.isArray(state.transactions) ? state.transactions : [],
    modules: Array.isArray(state.modules) ? state.modules : [],
    bondLots: Array.isArray(state.bondLots) ? state.bondLots : [],
    bondSeriesParams:
      state.bondSeriesParams && typeof state.bondSeriesParams === 'object'
        ? state.bondSeriesParams
        : {},
    macroRates: Array.isArray(state.macroRates) ? state.macroRates : [],
    goal: state.goal && typeof state.goal === 'object' ? state.goal : null,
    dashboardLayout: migrateDashboardLayout(state.dashboardLayout),
    preferences: {
      asset_classes: state.preferences?.asset_classes || {},
      named_goals: Array.isArray(state.preferences?.named_goals)
        ? state.preferences.named_goals
        : [],
      allocation_plan: state.preferences?.allocation_plan || {},
      retirement_limits: state.preferences?.retirement_limits || {},
      liquidity_classes: state.preferences?.liquidity_classes || {},
      bond_ladder: state.preferences?.bond_ladder || {},
      language: state.preferences?.language === 'en' ? 'en' : 'pl',
    },
  };
}

function writeStateToDisk(state, dbPath = resolveDbPath()) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const tmpPath = `${dbPath}.tmp-${process.pid}-${Date.now()}`;
  const json = JSON.stringify(serializeState(state), null, 2);
  try {
    fs.writeFileSync(tmpPath, json, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, dbPath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore temp cleanup failure
    }
    throw err;
  }
}

function loadOrInitStore() {
  const dbPath = resolveDbPath();
  if (fs.existsSync(dbPath)) {
    try {
      const raw = fs.readFileSync(dbPath, 'utf8');
      const parsed = JSON.parse(raw);
      const hydrated = serializeState(parsed);
      hydrated.drafts = new Map();
      return hydrated;
    } catch (err) {
      const backupPath = `${dbPath}.corrupt-${Date.now()}`;
      try {
        fs.renameSync(dbPath, backupPath);
      } catch {
        // ignore backup failure
      }
      console.error(`Failed to read state file (${err.message}); reinitializing seed state.`);
    }
  }
  const initial = buildSeedState();
  try {
    writeStateToDisk(initial, dbPath);
  } catch (err) {
    console.error(`Could not write initial state to ${dbPath}: ${err.message}`);
  }
  return initial;
}

export const store = loadOrInitStore();
let lastPersistedState = serializeState(store);

export function getStorePath() {
  return resolveDbPath();
}

export function persistStore() {
  const dbPath = resolveDbPath();
  try {
    writeStateToDisk(store, dbPath);
    lastPersistedState = serializeState(store);
  } catch (err) {
    console.error(`Failed to persist state to ${dbPath}: ${err.message}`);
    for (const [key, value] of Object.entries(lastPersistedState)) {
      store[key] = JSON.parse(JSON.stringify(value));
    }
    throw new Error(`Nie udało się zapisać danych: ${err.message}`);
  }
}

export function exportStoreState() {
  return serializeState(store);
}

export function restoreStoreState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state) || state.schemaVersion !== 1) {
    throw new Error('Nieobsługiwana kopia danych.');
  }

  // Ochrona przed prototype pollution — odrzucaj niebezpieczne klucze jako własne własności
  const dangerousKeys = ['__proto__', 'constructor', 'prototype'];
  for (const key of dangerousKeys) {
    if (Object.prototype.hasOwnProperty.call(state, key)) {
      throw new Error('Kopia danych zawiera niedozwolone pola.');
    }
  }

  // Walidacja wymaganych tablic
  const requiredArrays = [
    'accounts',
    'importBatches',
    'transactions',
    'modules',
    'bondLots',
    'macroRates',
  ];
  for (const key of requiredArrays) {
    if (!Array.isArray(state[key])) {
      throw new Error(`Nieprawidłowy format kopii danych: brak tablicy ${key}.`);
    }
    // Każdy element musi być obiektem (nie tablicą, nie prymitywem)
    for (const item of state[key]) {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error(`Nieprawidłowy element w tablicy ${key}.`);
      }
    }
  }

  // Walidacja preferences
  if (
    !state.preferences ||
    typeof state.preferences !== 'object' ||
    Array.isArray(state.preferences)
  ) {
    throw new Error('Nieprawidłowy format kopii danych: preferences.');
  }
  for (const key of [
    'asset_classes',
    'allocation_plan',
    'retirement_limits',
    'liquidity_classes',
    'bond_ladder',
  ]) {
    if (
      state.preferences[key] !== undefined &&
      (!state.preferences[key] ||
        typeof state.preferences[key] !== 'object' ||
        Array.isArray(state.preferences[key]))
    ) {
      throw new Error(`Nieprawidłowy format kopii danych: preferences.${key}.`);
    }
  }
  if (
    state.preferences.named_goals !== undefined &&
    !Array.isArray(state.preferences.named_goals)
  ) {
    throw new Error('Nieprawidłowy format kopii danych: preferences.named_goals.');
  }
  // named_goals elementy muszą być obiektami
  if (Array.isArray(state.preferences.named_goals)) {
    for (const goal of state.preferences.named_goals) {
      if (goal === null || typeof goal !== 'object' || Array.isArray(goal)) {
        throw new Error('Nieprawidłowy element w preferences.named_goals.');
      }
    }
  }

  // Walidacja goal (opcjonalny)
  if (
    state.goal !== null &&
    state.goal !== undefined &&
    (typeof state.goal !== 'object' || Array.isArray(state.goal))
  ) {
    throw new Error('Nieprawidłowy format kopii danych: goal.');
  }

  // Walidacja dashboardLayout
  if (
    state.dashboardLayout !== undefined &&
    (typeof state.dashboardLayout !== 'object' || Array.isArray(state.dashboardLayout))
  ) {
    throw new Error('Nieprawidłowy format kopii danych: dashboardLayout.');
  }

  const next = serializeState(state);
  next.drafts = new Map();
  const dbPath = resolveDbPath();
  fs.copyFileSync(dbPath, `${dbPath}.backup-${Date.now()}`);
  writeStateToDisk(next, dbPath);
  for (const key of Object.keys(store)) {
    delete store[key];
  }
  Object.assign(store, next);
  lastPersistedState = serializeState(store);
}

export function getLatestBatchForAccount(accountId, maxDate = null) {
  const candidates = store.importBatches.filter(
    (b) =>
      b.account_id === accountId &&
      b.snapshot_complete &&
      (!maxDate || (b.report_date && b.report_date <= maxDate)),
  );
  candidates.sort((a, b) => {
    if (a.report_date !== b.report_date) {
      return a.report_date < b.report_date ? 1 : -1;
    }
    if (a.imported_at !== b.imported_at) {
      return a.imported_at < b.imported_at ? 1 : -1;
    }
    return b.id - a.id;
  });
  return candidates[0] || null;
}

export function moduleHistory(mod) {
  const latestByDate = new Map();
  for (const v of mod.valuations) {
    const prev = latestByDate.get(v.valuation_date);
    if (!prev || v.revision >= prev.revision) {
      latestByDate.set(v.valuation_date, v);
    }
  }
  return [...latestByDate.values()].sort((a, b) =>
    a.valuation_date.localeCompare(b.valuation_date),
  );
}

export function valueOn(mod, day) {
  if (mod.archived_on && day >= mod.archived_on) {
    return null;
  }
  if (mod.active_from && day < mod.active_from) {
    return null;
  }
  const hist = moduleHistory(mod).filter((v) => v.valuation_date <= day);
  return hist.length ? hist[hist.length - 1] : null;
}

export function stateOn(day) {
  const components = [];
  let complete = true;
  let subtotal = 0;

  for (const account of store.accounts) {
    const batch = getLatestBatchForAccount(account.id, day);
    if (!batch) {
      continue;
    }
    const positionSum = batch.positions.reduce((s, p) => s + p.market_value_pln, 0);
    if (batch.cash_known) {
      const val = Math.round((positionSum + batch.cash_pln) * 100) / 100;
      subtotal += val;
      components.push({
        name: account.label,
        kind: 'xtb',
        value: val,
        date: batch.report_date,
        module: null,
      });
    } else {
      complete = false;
      components.push({
        name: account.label,
        kind: 'xtb',
        value: null,
        date: batch.report_date,
        module: null,
      });
    }
  }

  for (const mod of store.modules) {
    if (mod.archived_on && day >= mod.archived_on) {
      continue;
    }
    const latest = valueOn(mod, day);
    if (latest) {
      subtotal += latest.amount_pln;
      components.push({
        name: mod.name,
        kind: 'module',
        value: latest.amount_pln,
        date: latest.valuation_date,
        module: mod,
      });
    } else {
      complete = false;
      components.push({
        name: mod.name,
        kind: 'module',
        value: null,
        date: null,
        module: mod,
      });
    }
  }

  const bondLots = (store.bondLots || []).filter(
    (lot) => lot.status !== 'REDEEMED' || !lot.redemption_date || day < lot.redemption_date,
  );
  if (bondLots.length) {
    let bondTotal = 0;
    let bondsComplete = true;
    for (const lot of bondLots) {
      const maturity = maturityDate(lot, store.bondSeriesParams?.[lot.series_code]);
      if (lot.purchase_date > day || (maturity && maturity <= day)) {
        continue;
      }
      const value = valueBondLot(
        lot,
        store.bondSeriesParams?.[lot.series_code],
        day,
        store.macroRates || [],
      );
      if (!value.complete) {
        bondsComplete = false;
      } else {
        bondTotal += value.net_redemption_value;
      }
    }
    components.push({
      name: 'Obligacje',
      kind: 'bonds',
      value: bondsComplete ? Math.round(bondTotal * 100) / 100 : null,
      date: day,
      module: null,
    });
    if (bondsComplete) {
      subtotal += bondTotal;
    } else {
      complete = false;
    }
  }

  const xtbComponents = components.filter((component) => component.kind === 'xtb');
  if (xtbComponents.length > 1) {
    const valuesKnown = xtbComponents.every((component) => component.value !== null);
    const combined = {
      name: 'XTB',
      kind: 'xtb',
      value: valuesKnown
        ? Math.round(xtbComponents.reduce((sum, component) => sum + component.value, 0) * 100) / 100
        : null,
      date:
        xtbComponents
          .map((component) => component.date)
          .filter(Boolean)
          .sort()
          .at(-1) || null,
      module: null,
    };
    components.splice(
      0,
      components.length,
      ...components.filter((component) => component.kind !== 'xtb'),
      combined,
    );
  } else if (xtbComponents.length === 1) {
    xtbComponents[0].name = 'XTB';
  }
  const total = complete ? Math.round(subtotal * 100) / 100 : null;
  return {
    date: day,
    components,
    complete: complete && components.length > 0,
    subtotal: Math.round(subtotal * 100) / 100,
    total,
  };
}

export function totalHistory() {
  const dates = new Set();
  for (const b of store.importBatches) {
    if (b.snapshot_complete && b.report_date) {
      dates.add(b.report_date);
    }
  }
  for (const mod of store.modules) {
    for (const v of mod.valuations) {
      dates.add(v.valuation_date);
    }
    if (mod.archived_on) {
      dates.add(mod.archived_on);
    }
  }
  for (const lot of store.bondLots || []) {
    if (lot.purchase_date) {
      dates.add(lot.purchase_date);
    }
    const maturity = maturityDate(lot, store.bondSeriesParams?.[lot.series_code]);
    if (maturity) {
      dates.add(maturity);
    }
  }
  return [...dates].sort().map((d) => [d, stateOn(d).total]);
}

export function getAccountsSummary() {
  const accounts = [];
  let total = 0;
  let positionTotal = 0;
  let cashTotal = 0;
  let latest = null;
  let completeTotal = true;

  for (const account of store.accounts) {
    const batch = getLatestBatchForAccount(account.id);
    if (!batch) {
      continue;
    }
    const positions = [...batch.positions]
      .sort((a, b) => b.market_value_pln - a.market_value_pln)
      .map((p) => {
        const icon = fallbackIcon(p.ticker, p.instrument);
        return {
          ...p,
          icon_url: icon.path,
          icon_label: icon.label,
          icon_attribution: '',
          icon_source: '',
        };
      });
    const positionValue = positions.reduce((s, p) => s + p.market_value_pln, 0);
    positionTotal += positionValue;
    const value = batch.cash_known ? positionValue + batch.cash_pln : null;
    accounts.push({
      account,
      batch,
      positions,
      position_value: positionValue,
      cash: batch.cash_known ? batch.cash_pln : null,
      cash_known: batch.cash_known,
      value,
    });
    if (batch.cash_known) {
      total += value;
      cashTotal += batch.cash_pln;
    } else {
      completeTotal = false;
    }
    if (batch.report_date && (!latest || batch.report_date > latest)) {
      latest = batch.report_date;
    }
  }

  const hasData = accounts.length > 0;
  return {
    accounts,
    has_data: hasData,
    complete_total: hasData && completeTotal,
    total: hasData && completeTotal ? total : null,
    total_position_value: hasData ? positionTotal : null,
    total_cash_value: hasData && completeTotal ? cashTotal : null,
    latest,
  };
}

export function instrumentComposition(accountsSummary) {
  const groups = [
    { name: 'ETF', value: 0, items: [] },
    { name: 'Akcje i pozostałe', value: 0, items: [] },
  ];
  for (const acc of accountsSummary) {
    for (const pos of acc.positions) {
      if (pos.market_value_pln <= 0) {
        continue;
      }
      // Prefer the verdict persisted at import time (Yahoo-resolved when the
      // curated registry and name markers could not decide).
      const isEtf =
        pos.asset_class === 'etf' || pos.asset_class === 'instrument'
          ? pos.asset_class === 'etf'
          : instrumentKind(pos.ticker, pos.instrument) === 'etf';
      const idx = isEtf ? 0 : 1;
      groups[idx].value += pos.market_value_pln;
      groups[idx].items.push(pos.ticker);
    }
  }
  const total = groups.reduce((s, g) => s + g.value, 0);
  let offset = 0;
  for (const g of groups) {
    const share = total ? (g.value / total) * 100 : 0;
    g.share = share;
    g.dash = `${share.toFixed(6)} ${(100 - share).toFixed(6)}`;
    g.offset = (-offset).toFixed(6);
    offset += share;
  }
  return { groups, total };
}

export function getConcentrations() {
  const groups = new Map();
  const names = new Map();
  for (const account of store.accounts) {
    if (account.broker !== 'XTB') {
      continue;
    }
    const batch = getLatestBatchForAccount(account.id);
    if (!batch) {
      continue;
    }
    for (const p of batch.positions) {
      const key = `${p.ticker.toUpperCase()}||${p.currency.toUpperCase()}`;
      groups.set(key, (groups.get(key) || 0) + p.market_value_pln);
      const prev = names.get(key) || '';
      if (p.instrument && p.instrument.length > prev.length) {
        names.set(key, p.instrument);
      }
    }
  }
  const total = [...groups.values()].reduce((s, v) => s + v, 0);
  return [...groups.entries()]
    .map(([key, value]) => {
      const [ticker, currency] = key.split('||');
      return {
        ticker,
        currency,
        name: names.get(key) || ticker,
        value,
        share: total ? (value / total) * 100 : 0,
      };
    })
    .sort((a, b) => b.value - a.value);
}

export function getAccountReturns() {
  const rows = [];
  for (const account of store.accounts) {
    const batch = getLatestBatchForAccount(account.id);
    if (!batch || !batch.cash_known) {
      continue;
    }
    const value = batch.positions.reduce((s, p) => s + p.market_value_pln, 0) + batch.cash_pln;
    const txs = store.transactions.filter(
      (t) =>
        t.account_id === account.id &&
        (t.type === 'DEPOSIT' || t.type === 'WITHDRAWAL') &&
        t.transaction_date <= batch.report_date,
    );
    const flows = txs.map((t) => {
      const signedContribution =
        t.type === 'WITHDRAWAL' ? -Math.abs(t.amount) : Number(t.amount) || 0;
      return [t.transaction_date, -signedContribution];
    });
    const paid = txs.reduce(
      (sum, t) => sum + (t.type === 'WITHDRAWAL' ? -Math.abs(t.amount) : Number(t.amount) || 0),
      0,
    );
    const profit = value - paid;
    const rateVal = flows.length ? xirr([...flows, [batch.report_date, value]]) : null;
    rows.push({
      name: account.label,
      date: batch.report_date,
      valid: flows.length > 0,
      value,
      paid,
      profit,
      rate: rateVal !== null ? rateVal * 100 : null,
    });
  }
  const maxProfit = Math.max(1, ...rows.map((r) => Math.abs(r.profit || 0)));
  const maxRate = Math.max(1, ...rows.map((r) => Math.abs(r.rate || 0)));
  for (const r of rows) {
    r.width = ((Math.abs(r.profit || 0) / maxProfit) * 100).toFixed(2);
    r.rate_width = r.rate !== null ? ((Math.abs(r.rate) / maxRate) * 100).toFixed(2) : '0';
  }
  return rows;
}

export function getPortfolioMetrics() {
  const accounts = store.accounts.filter((account) => account.broker === 'XTB');
  const dates = [
    ...new Set(
      store.importBatches
        .filter(
          (batch) =>
            accounts.some((account) => account.id === batch.account_id) && batch.snapshot_complete,
        )
        .map((batch) => batch.report_date),
    ),
  ]
    .filter(Boolean)
    .sort();
  const snapshots = dates.map((date) => ({
    date,
    value: accounts.reduce((total, account) => {
      const batch = store.importBatches
        .filter(
          (item) =>
            item.account_id === account.id && item.snapshot_complete && item.report_date <= date,
        )
        .sort((a, b) => b.report_date.localeCompare(a.report_date) || b.id - a.id)[0];
      return (
        total +
        (batch
          ? batch.positions.reduce((sum, p) => sum + Number(p.market_value_pln || 0), 0) +
            Number(batch.cash_pln || 0)
          : 0)
      );
    }, 0),
  }));
  if (!snapshots.length) {
    return null;
  }
  const first = snapshots[0];
  let units = first.value / 100;
  const points = [{ date: first.date, nav: 100 }];
  let peak = 100;
  let maxDrawdown = 0;
  for (const snapshot of snapshots.slice(1)) {
    const flow = store.transactions
      .filter(
        (tx) =>
          accounts.some((a) => a.id === tx.account_id) &&
          tx.transaction_date > points.at(-1).date &&
          tx.transaction_date <= snapshot.date &&
          ['DEPOSIT', 'WITHDRAWAL'].includes(tx.type),
      )
      .reduce(
        (sum, tx) =>
          sum +
          (tx.type === 'DEPOSIT' ? Number(tx.amount || 0) : -Math.abs(Number(tx.amount || 0))),
        0,
      );
    units += flow / points.at(-1).nav;
    if (units <= 0) {
      continue;
    }
    const nav = snapshot.value / units;
    points.push({ date: snapshot.date, nav });
    peak = Math.max(peak, nav);
    maxDrawdown = Math.min(maxDrawdown, nav / peak - 1);
  }
  const last = points.at(-1);
  const cashflows = store.transactions
    .filter(
      (tx) =>
        accounts.some((a) => a.id === tx.account_id) &&
        tx.transaction_date <= last.date &&
        ['DEPOSIT', 'WITHDRAWAL'].includes(tx.type),
    )
    .map((tx) => [
      tx.transaction_date,
      tx.type === 'WITHDRAWAL' ? Math.abs(Number(tx.amount)) : -Number(tx.amount || 0),
    ]);
  return computePortfolioMetrics(points, cashflows, snapshots.at(-1).value, 0, xirr);
}

export function getDividendSummary(year = null) {
  const rows = store.transactions
    .filter((t) => t.type === 'DIVIDEND')
    .filter((t) => !year || Number(t.transaction_date.slice(0, 4)) === Number(year))
    .sort((a, b) => b.transaction_date.localeCompare(a.transaction_date))
    .map((t) => {
      const acc = store.accounts.find((a) => a.id === t.account_id);
      const gross = t.amount || 0;
      const tax = t.tax || 0;
      const net = gross - tax;
      return {
        date: t.transaction_date,
        account_label: acc ? acc.label : t.account_id,
        ticker: t.ticker || '—',
        instrument_name: t.instrument_name || '',
        currency: t.currency || 'PLN',
        gross,
        tax,
        net_pln: t.currency === 'PLN' ? net : null,
      };
    });
  const gross = rows.reduce((s, r) => s + r.gross, 0);
  const tax = rows.reduce((s, r) => s + r.tax, 0);
  const net = rows.reduce((s, r) => s + (r.net_pln || 0), 0);
  const missing = rows.filter((r) => r.net_pln === null).length;
  return { rows, gross, tax, net, missing, unverified: 0 };
}

export function getQuarterlyDividends(year) {
  const summary = getDividendSummary(year);
  const quarters = [1, 2, 3, 4].map((num) => ({
    number: num,
    net: 0,
    count: 0,
    missing: false,
    height: 0,
  }));
  for (const r of summary.rows) {
    const month = Number(r.date.slice(5, 7));
    const q = Math.floor((month - 1) / 3);
    if (r.net_pln === null) {
      quarters[q].missing = true;
    } else {
      quarters[q].net += r.net_pln;
      quarters[q].count += 1;
    }
  }
  const peak = Math.max(1, ...quarters.map((q) => Math.abs(q.net)));
  for (const q of quarters) {
    q.height = q.count ? Math.max(6, Math.round((Math.abs(q.net) / peak) * 100)) : 0;
  }
  return quarters;
}

export function getSavingsSeries() {
  const monthlyMap = new Map();
  for (const t of store.transactions) {
    if (t.type !== 'DEPOSIT' && t.type !== 'WITHDRAWAL') {
      continue;
    }
    if (t.currency && t.currency !== 'PLN') {
      continue;
    }
    const monthKey = `${t.transaction_date.slice(0, 7)}-01`;
    const delta = t.type === 'DEPOSIT' ? Math.abs(t.amount) : -Math.abs(t.amount);
    monthlyMap.set(monthKey, (monthlyMap.get(monthKey) || 0) + delta);
  }
  const monthly = [...monthlyMap.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, net]) => ({ date, net, height: '0' }));

  const annualMap = new Map();
  const countMap = new Map();
  for (const m of monthly) {
    const y = Number(m.date.slice(0, 4));
    annualMap.set(y, (annualMap.get(y) || 0) + m.net);
    countMap.set(y, (countMap.get(y) || 0) + 1);
  }
  const years = [...annualMap.entries()]
    .sort(([a], [b]) => b - a)
    .map(([year, net]) => ({
      year,
      net,
      months: countMap.get(year),
      average: net / countMap.get(year),
      height: '0',
    }));

  const peakM = Math.max(0, ...monthly.map((r) => Math.abs(r.net)));
  const peakY = Math.max(0, ...years.map((r) => Math.abs(r.net)));
  for (const r of monthly) {
    r.height = peakM ? ((Math.abs(r.net) / peakM) * 100).toFixed(2) : '0';
  }
  for (const r of years) {
    r.height = peakY ? ((Math.abs(r.net) / peakY) * 100).toFixed(2) : '0';
  }

  const monthlyAverage = monthly.length
    ? monthly.reduce((s, m) => s + m.net, 0) / monthly.length
    : null;

  return {
    savings: monthly,
    savings_years: years,
    monthly_average: monthlyAverage,
    month_count: monthly.length,
    savings_uncertain: false,
  };
}

export function classifyComponent(component) {
  const name = component.name.toLowerCase();
  if (name.includes('obligac') || name.includes('bond')) {
    return 'Obligacje';
  }
  if (
    name.includes('lokat') ||
    name.includes('gotów') ||
    name.includes('gotow') ||
    name.includes('cash') ||
    name.includes('oszczęd')
  ) {
    return 'Gotówka';
  }
  if (component.kind === 'xtb' || component.kind === 'equateplus') {
    return 'Akcje';
  }
  return 'Pozostałe';
}

export function saveValuation(mod, { valuation_date, amount_pln, note = '' }) {
  const amount = Number(amount_pln);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error('Kwota nie może być ujemna.');
  }
  const parsedDate = new Date(`${valuation_date}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(valuation_date) ||
    !Number.isFinite(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== valuation_date
  ) {
    throw new Error('Podaj poprawną datę wyceny.');
  }
  if (valuation_date > todayISO()) {
    throw new Error('Data wyceny nie może być z przyszłości.');
  }
  const sameDay = mod.valuations.filter((v) => v.valuation_date === valuation_date);
  const revision = sameDay.length ? Math.max(...sameDay.map((v) => v.revision)) + 1 : 1;
  mod.valuations.push({
    valuation_date,
    revision,
    amount_pln: Math.round(amount * 100) / 100,
    note: String(note || '').trim(),
  });
}
