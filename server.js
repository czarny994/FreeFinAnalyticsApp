import 'dotenv/config';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import * as fmt from './lib/format.js';
import {
  bondScenario,
  bondSchedule,
  chartData,
  limitStatus,
  realValue,
  wealthChart,
  xirr,
} from './lib/calculations.js';
import {
  ASSET_CLASSES,
  DEFAULT_WIDGETS,
  classifyComponent,
  getAccountReturns,
  getPortfolioMetrics,
  getAccountsSummary,
  getConcentrations,
  getDividendSummary,
  getQuarterlyDividends,
  getSavingsSeries,
  getStorePath,
  instrumentComposition,
  moduleHistory,
  persistStore,
  saveValuation,
  stateOn,
  exportStoreState,
  restoreStoreState,
  store,
  todayISO,
  totalHistory,
  validateLayout,
} from './lib/store.js';
import { analyzeXtbBuffer } from './lib/xtb.js';
import { normalizeLanguage, updateLanguagePreference } from './lib/language.js';
import {
  BOND_TYPES,
  validateBondLot,
  valueBondLot,
  bondEvents,
  maturityDate as maturityDateForRoll,
} from './lib/bonds.js';
import {
  refreshBondCatalog,
  refreshMacroRates,
  fetchBondSeriesParams,
  getCatalogCache,
  getMacroCache,
} from './lib/bond-data.js';
import { isValidISODate } from './lib/nbp.js';
import { BENCHMARKS, xtbSp500Comparison } from './lib/benchmark.js';
import {
  cleanupImportDrafts,
  deleteImportDraft,
  loadImportDraft,
  saveImportDraft,
} from './lib/import-drafts.js';
import { instrumentIconPath, warmInstrumentIconCache } from './lib/instrument-icons.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
cleanupImportDrafts(getStorePath());

// Security headers (helmet) — bezpieczne domyślne nagłówki HTTP
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
      reportOnly: process.env.ANALIZATOR_CSP_REPORT_ONLY === 'true',
    },
    crossOriginEmbedderPolicy: false, // używamy tylko swoich zasobów
  }),
);

// Rate limiting — operacje modyfikujące dane
const strictLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minut
  max: 20, // maksymalnie 20 żądań na okno czasowe
  message: { error: 'Zbyt wiele żądań. Spróbuj ponownie za 15 minut.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const moderateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minut
  max: 100,
  message: { error: 'Zbyt wiele żądań. Spróbuj ponownie za 5 minut.' },
  standardHeaders: true,
  legacyHeaders: false,
});

function findImportDraft(token) {
  let draft = store.drafts.get(token);
  if (!draft) {
    draft = loadImportDraft(getStorePath(), token);
  }
  if (draft) {
    store.drafts.set(token, draft);
  }
  return draft;
}

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use('/static', express.static(path.join(__dirname, 'static')));
app.get('/instrument-icons/:filename', (req, res) => {
  const iconPath = instrumentIconPath(req.params.filename, path.dirname(getStorePath()));
  if (!iconPath) {
    return res.sendStatus(404);
  }
  res.set({
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  });
  return res.sendFile(iconPath);
});
app.use(express.urlencoded({ extended: true }));
app.use(express.json({ limit: '5mb' }));

app.use((req, res, next) => {
  res.locals.language = normalizeLanguage(store.preferences.language);
  next();
});

app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }
  const fetchSite = req.get('Sec-Fetch-Site');
  if (fetchSite === 'cross-site') {
    return res.status(403).json({ error: 'Odrzucono żądanie z innej witryny.' });
  }
  // Modern browsers always send Sec-Fetch-Site and scripts cannot forge it.
  // Accept same-origin requests even when the Origin header was stripped or
  // obscured to "null" (privacy extensions, sandboxed preview contexts,
  // programmatic form submits).
  if (fetchSite === 'same-origin') {
    return next();
  }
  const origin = req.get('Origin');
  if (origin) {
    try {
      if (new URL(origin).host !== req.get('host')) {
        console.warn(
          `[csrf] rejected ${req.method} ${req.path}: origin=${origin} host=${req.get('host')}`,
        );
        return res.status(403).json({ error: 'Odrzucono żądanie z innej witryny.' });
      }
    } catch {
      console.warn(`[csrf] rejected ${req.method} ${req.path}: unparsable origin=${origin}`);
      return res.status(403).json({ error: 'Nieprawidłowe źródło żądania.' });
    }
  }
  next();
});

app.post('/settings/language/', moderateLimiter, (req, res) => {
  updateLanguagePreference(store, req.body.language, persistStore);
  const back = String(req.get('referer') || '/');
  let safeTarget = '/';
  if (back.startsWith('/') && !back.startsWith('//')) {
    safeTarget = back;
  } else {
    try {
      const parsed = new URL(back);
      if (parsed.host === req.get('host')) {
        safeTarget = `${parsed.pathname}${parsed.search}`;
      }
    } catch {
      safeTarget = '/';
    }
  }
  res.redirect(safeTarget);
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

app.use((req, res, next) => {
  res.locals.fmt = fmt;
  res.locals.appEnv = process.env.ANALIZATOR_ENV || 'production';
  res.locals.projectOrigin = 'FreeFinAnalytics/czarny994';
  res.locals.projectAuthor = 'czarny994';
  res.locals.messages = [];
  if (req.query.msg) {
    res.locals.messages = [String(req.query.msg)];
  }
  next();
});

app.get('/healthz', (req, res) => {
  res.status(200).json({ status: 'ok', uptime: Math.round(process.uptime()) });
});

app.get('/settings/data/', (req, res) => {
  res.render('settings/data', {
    activeNav: 'data',
    error: req.query.error || null,
    success: req.query.success || null,
  });
});

app.get('/settings/data/export/', (req, res) => {
  const filename = `freefinanalytics-backup-${new Date().toISOString().slice(0, 10)}.json`;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(JSON.stringify(exportStoreState(), null, 2));
});

app.post('/settings/data/import/', strictLimiter, upload.single('backup'), (req, res) => {
  if (req.body.confirm !== 'yes' || !req.file || req.file.size > 25 * 1024 * 1024) {
    return res.status(400).send('Wybierz poprawny plik kopii i potwierdź zastąpienie danych.');
  }
  try {
    restoreStoreState(JSON.parse(req.file.buffer.toString('utf8')));
    return res.redirect(303, '/settings/data/?success=imported');
  } catch {
    return res
      .status(400)
      .send('Nie udało się przywrócić kopii. Sprawdź, czy plik pochodzi z FreeFinAnalytics.');
  }
});

// Portfolio dashboard
app.get('/', async (req, res) => {
  const today = todayISO();
  const currentYear = Number(today.slice(0, 4));
  const rawYear = String(req.query.dividend_year || '');
  const dividendYear =
    /^\d{4}$/.test(rawYear) && Number(rawYear) >= 2000 && Number(rawYear) <= 2100
      ? Number(rawYear)
      : currentYear;

  const yearSet = new Set([currentYear, dividendYear]);
  for (const tx of store.transactions) {
    if (tx.type === 'DIVIDEND') {
      yearSet.add(Number(tx.transaction_date.slice(0, 4)));
    }
  }
  const dividendYears = [...yearSet].sort((a, b) => b - a);
  const dividendQuarters = getQuarterlyDividends(dividendYear);

  const wealth = stateOn(today);
  const wealthRows = totalHistory();
  const { points: wealthPoints, path: wealthPath } = chartData(wealthRows);

  const goal = store.goal;
  const goalProgress =
    goal && goal.amount_pln > 0 && wealth.complete ? (wealth.total / goal.amount_pln) * 100 : null;
  const goalBar = goalProgress !== null ? Math.min(Math.max(goalProgress, 0), 100).toFixed(4) : '0';

  let wealthDelta = null;
  if (
    wealthRows.length >= 2 &&
    wealthRows[wealthRows.length - 1][1] !== null &&
    wealthRows[wealthRows.length - 2][1] !== null
  ) {
    wealthDelta = wealthRows[wealthRows.length - 1][1] - wealthRows[wealthRows.length - 2][1];
  }

  wealth.components.forEach((c, index) => {
    c.color_index = index % 6;
    c.share = wealth.complete && wealth.total > 0 ? (c.value / wealth.total) * 100 : null;
    c.share_css = c.share !== null ? c.share.toFixed(4) : '0';
  });

  const structureChart = wealth.complete ? wealthChart(wealth.components) : null;

  const concentrations = getConcentrations();
  const concentrationComponents = concentrations.map((r, i) => ({
    name: `${r.name} · ${r.ticker}`,
    value: r.value,
    share: r.share,
    ticker: r.ticker,
    color_index: i % 6,
  }));
  const concentrationChart = wealthChart(concentrationComponents);
  if (concentrationChart) {
    for (const seg of concentrationChart.segments) {
      const share = Number(seg.share);
      const ticker = seg.component.ticker;
      const angle = ((Math.abs(Number(seg.offset)) + share / 2) * 2 * Math.PI) / 100 - Math.PI / 2;
      seg.label = share >= Math.max(8, ticker.length * 1.5) && ticker.length <= 8 ? ticker : '';
      seg.label_x = (320 + 91 * Math.cos(angle)).toFixed(2);
      seg.label_y = (concentrationChart.center + 91 * Math.sin(angle)).toFixed(2);
    }
  }

  const accSummary = getAccountsSummary();
  const localIcons = warmInstrumentIconCache(
    accSummary.accounts.flatMap((account) => account.positions),
    path.dirname(getStorePath()),
  );
  for (const account of accSummary.accounts) {
    for (const position of account.positions) {
      if (localIcons[position.ticker]) {
        position.icon_url = localIcons[position.ticker];
      }
    }
  }
  const composition = instrumentComposition(accSummary.accounts);
  const returnRows = getAccountReturns();
  const portfolioMetrics = getPortfolioMetrics();
  const benchmarkId = String(req.query.benchmark || 'sp500tr');
  const benchmarkComparison = await xtbSp500Comparison(
    store.accounts,
    store.importBatches,
    store.transactions,
    fetch,
    Date.now(),
    benchmarkId,
  );

  const dashboardConfig = {
    layout: store.dashboardLayout.layout,
    version: store.dashboardLayout.version,
    widgets: DEFAULT_WIDGETS,
  };

  res.render('portfolio/home', {
    dashboard_config: dashboardConfig,
    wealth,
    wealth_delta: wealthDelta,
    wealth_points: wealthPoints,
    wealth_path: wealthPath,
    goal,
    goal_progress: goalProgress,
    goal_bar: goalBar,
    structure_chart: structureChart,
    concentration_chart: concentrationChart,
    composition,
    dividend_year: dividendYear,
    dividend_years: dividendYears,
    dividend_quarters: dividendQuarters,
    return_rows: returnRows,
    portfolio_metrics: portfolioMetrics,
    benchmark_comparison: benchmarkComparison,
    benchmark_options: BENCHMARKS,
    ...accSummary,
    account_count_label: fmt.accountCountLabel(accSummary.accounts.length),
  });
});

// Save dashboard layout
app.post('/wealth/dashboard/layout/', moderateLimiter, (req, res) => {
  try {
    const layout = validateLayout(req.body.layout);
    const version = Number(req.body.version);
    if (version !== store.dashboardLayout.version) {
      return res.status(409).json({ error: 'Układ zmieniono w innej karcie. Odśwież stronę.' });
    }
    store.dashboardLayout.layout = layout;
    store.dashboardLayout.version += 1;
    persistStore();
    return res.json({ version: store.dashboardLayout.version });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Nieprawidłowy układ.' });
  }
});

// Set wealth goal
app.post('/wealth/goal/', moderateLimiter, (req, res) => {
  const raw = String(req.body.amount_pln || '').replace(',', '.');
  const amount = Number(raw);
  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-8
  ) {
    return res.redirect(
      '/?msg=' +
        encodeURIComponent(
          'Podaj dodatnią kwotę celu w PLN, z maksymalnie dwoma miejscami po przecinku.',
        ),
    );
  }
  store.goal = { amount_pln: Math.round(amount * 100) / 100 };
  persistStore();
  return res.redirect('/?msg=' + encodeURIComponent('Cel majątkowy zapisany.'));
});

// Wealth modules list
app.get('/wealth/', (req, res) => {
  const query = String(req.query.q || '').trim();
  const qLower = query.toLowerCase();

  let modules = [...store.modules]
    .sort((a, b) => a.name.localeCompare(b.name, 'pl'))
    .map((mod) => {
      const hist = moduleHistory(mod);
      const latest = hist.length ? hist[hist.length - 1] : null;
      const change = hist.length >= 2 ? latest.amount_pln - hist[hist.length - 2].amount_pln : null;
      const values = hist.slice(-30).map((v) => v.amount_pln);
      let spark = '';
      if (values.length) {
        const low = Math.min(...values);
        const high = Math.max(...values);
        const coords = values.map((val, i) => {
          const x = values.length === 1 ? 80 : 4 + (152 * i) / (values.length - 1);
          const y = high === low ? 26 : 46 - (40 * (val - low)) / (high - low);
          return `${x.toFixed(2)} ${y.toFixed(2)}`;
        });
        spark = 'M' + coords.join(' L');
      }
      return {
        name: mod.name,
        url: `/wealth/${mod.id}/`,
        archived: Boolean(mod.archived_on),
        latest,
        change,
        spark,
        count: hist.length,
        color_index: mod.color_index !== undefined ? mod.color_index : 0,
      };
    });

  if (qLower) {
    modules = modules.filter((m) => m.name.toLowerCase().includes(qLower));
  }

  let instruments = [];
  if (qLower) {
    const seen = new Set();
    for (const batch of store.importBatches) {
      for (const p of batch.positions) {
        if (
          p.ticker.toLowerCase().includes(qLower) ||
          (p.instrument || '').toLowerCase().includes(qLower)
        ) {
          const key = `${p.ticker}||${p.instrument}`;
          if (!seen.has(key)) {
            seen.add(key);
            instruments.push({ ticker: p.ticker, instrument: p.instrument });
          }
        }
      }
    }
    instruments = instruments.slice(0, 50);
  }

  res.render('wealth/list', { modules, query, instruments });
});

app.get('/bonds/', async (req, res) => {
  let catalog = {};
  try {
    catalog = await refreshBondCatalog();
  } catch {
    catalog = getCatalogCache()?.series || {};
  }
  const oldMacro = JSON.stringify(store.macroRates || []);
  let macroRates = [];
  try {
    macroRates = await refreshMacroRates();
  } catch {
    macroRates = getMacroCache()?.rates || [];
  }
  const beforeCatalogCount = Object.keys(store.bondSeriesParams).length;
  store.bondSeriesParams = { ...store.bondSeriesParams, ...catalog };
  for (const lot of store.bondLots) {
    if (!store.bondSeriesParams[lot.series_code]) {
      try {
        store.bondSeriesParams[lot.series_code] = await fetchBondSeriesParams(lot.series_code);
      } catch {
        /* render with a visible missing-data state */
      }
    }
  }
  store.macroRates = macroRates;
  const today = todayISO();
  let stateChanged =
    Object.keys(store.bondSeriesParams).length !== beforeCatalogCount ||
    JSON.stringify(macroRates) !== oldMacro;
  for (const lot of store.bondLots) {
    const maturity = maturityDateForRoll(lot, store.bondSeriesParams[lot.series_code]);
    if (lot.status !== 'REDEEMED' && maturity && today >= maturity) {
      lot.status = 'REDEEMED';
      lot.redemption_date = maturity;
      stateChanged = true;
    }
  }
  if (stateChanged) {
    persistStore();
  }
  const lots = store.bondLots.map((lot) => {
    const params = store.bondSeriesParams[lot.series_code];
    const valuation = valueBondLot(lot, params, today, store.macroRates);
    const maturity = valuation.maturity_date;
    return {
      ...lot,
      valuation,
      maturity_date: maturity,
      matured: Boolean(maturity && today >= maturity),
      alert: Boolean(
        maturity &&
        maturity >= today &&
        (new Date(`${maturity}T00:00:00Z`) - new Date(`${today}T00:00:00Z`)) / 86400000 <= 14,
      ),
    };
  });
  const completeLots = lots.filter((lot) => lot.valuation.complete && !lot.matured);
  const currentGross = completeLots.reduce((sum, lot) => sum + lot.valuation.gross_value, 0);
  const currentNet = completeLots.reduce((sum, lot) => sum + lot.valuation.net_redemption_value, 0);
  const invested = completeLots.reduce((sum, lot) => sum + lot.unit_price * lot.quantity, 0);
  const accruedNet = currentNet - invested;
  const events = lots
    .filter((lot) => lot.valuation.complete && !lot.matured && lot.maturity_date)
    .map((lot) => ({
      date: lot.maturity_date,
      type: 'maturity',
      lot_id: lot.id,
      series_code: lot.series_code,
      bond_type: lot.bond_type,
      quantity: lot.quantity,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const active = completeLots;
  const valueBy = (predicate) =>
    active.filter(predicate).reduce((sum, lot) => sum + lot.valuation.net_redemption_value, 0);
  const total = currentNet || 0;
  const byType = {
    fixed: valueBy((lot) => ['OTS', 'TOS'].includes(lot.bond_type)),
    nbp: valueBy((lot) => ['ROR', 'DOR'].includes(lot.bond_type)),
    inflation: valueBy((lot) => ['COI', 'EDO', 'ROS', 'ROD'].includes(lot.bond_type)),
  };
  const byWrapper = {
    standard: valueBy((lot) => lot.tax_wrapper === 'STANDARD'),
    taxAdvantaged: valueBy((lot) => lot.tax_wrapper !== 'STANDARD'),
  };
  res.render('bonds/index', {
    lots,
    catalog: Object.values(store.bondSeriesParams),
    events,
    currentGross,
    currentNet,
    accruedNet,
    byType,
    byWrapper,
    total,
    today,
    error: null,
    values: {},
  });
});

app.post('/bonds/', moderateLimiter, upload.none(), async (req, res) => {
  try {
    const lotParams = await fetchBondSeriesParams(req.body.series_code);
    store.bondSeriesParams = { ...store.bondSeriesParams, [lotParams.series_code]: lotParams };
    const lot = validateBondLot(req.body, store.bondSeriesParams);
    lot.id = crypto.randomUUID();
    lot.portfolio_id = 'default';
    lot.status = 'ACTIVE';
    lot.redemption_date = null;
    store.bondLots.push(lot);
    store.nextBondLotId = Number(store.nextBondLotId || 1) + 1;
    persistStore();
    return res.redirect('/bonds/');
  } catch (error) {
    const catalog = { ...(getCatalogCache()?.series || {}), ...store.bondSeriesParams };
    return res.status(400).render('bonds/index', {
      lots: [],
      catalog: Object.values(catalog),
      events: [],
      currentGross: 0,
      currentNet: 0,
      accruedNet: 0,
      byType: {},
      byWrapper: {},
      total: 0,
      today: todayISO(),
      error: error.message,
      values: req.body,
    });
  }
});

app.post('/bonds/:id/roll/', moderateLimiter, async (req, res) => {
  const source = store.bondLots.find((lot) => lot.id === req.params.id);
  if (!source) {
    return res.status(404).send('Nie znaleziono transzy.');
  }
  const targetCode = String(req.body.series_code || '').toUpperCase();
  let params = store.bondSeriesParams[targetCode];
  if (!params) {
    try {
      params = await fetchBondSeriesParams(targetCode);
    } catch {
      params = null;
    }
  }
  if (params) {
    store.bondSeriesParams[targetCode] = params;
  }
  if (!params) {
    return res.redirect('/bonds/?error=series');
  }
  const date = maturityDateForRoll(source, store.bondSeriesParams[source.series_code]);
  store.bondLots.push({
    ...validateBondLot(
      {
        series_code: targetCode,
        purchase_date: date,
        quantity: source.quantity,
        unit_price: 99.9,
        tax_wrapper: source.tax_wrapper,
        broker: source.broker,
      },
      store.bondSeriesParams,
    ),
    id: crypto.randomUUID(),
    portfolio_id: source.portfolio_id || 'default',
    status: 'ACTIVE',
    redemption_date: null,
    rolled_from: source.id,
  });
  source.status = 'REDEEMED';
  source.redemption_date = date;
  persistStore();
  return res.redirect('/bonds/');
});

// Create wealth module
app.get('/wealth/new/', (req, res) => {
  const modal = req.query.modal === '1' || req.get('X-Requested-With') === 'XMLHttpRequest';
  const viewData = {
    formAction: '/wealth/new/',
    includeValuation: true,
    modal,
    values: { valuation_date: todayISO() },
    error: null,
    today: todayISO(),
  };
  if (modal) {
    return res.render('partials/module_form_fields', viewData);
  }
  return res.render('wealth/form', { ...viewData, title: 'Dodaj moduł' });
});

app.post('/wealth/new/', moderateLimiter, upload.none(), (req, res) => {
  const isAjax = req.get('X-Requested-With') === 'XMLHttpRequest';
  const name = String(req.body.name || '').trim();
  const description = String(req.body.description || '').trim();
  const valuationDate = String(req.body.valuation_date || todayISO()).trim();
  const amountRaw = String(req.body.amount_pln || '').replace(',', '.');
  const note = String(req.body.note || '').trim();

  let error = null;
  if (!name) {
    error = 'Nazwa modułu jest wymagana.';
  } else if (
    store.modules.some((m) => !m.archived_on && m.name.toLowerCase() === name.toLowerCase())
  ) {
    error = 'Aktywny moduł o takiej nazwie już istnieje.';
  }

  if (!error) {
    const newMod = {
      id: store.nextModuleId++,
      name,
      description,
      active_from: valuationDate,
      archived_on: null,
      valuations: [],
      color_index: store.modules.length % 6,
    };
    try {
      saveValuation(newMod, {
        valuation_date: valuationDate,
        amount_pln: Number(amountRaw),
        note,
      });
      store.modules.push(newMod);
      persistStore();
      if (isAjax) {
        return res.json({ ok: true });
      }
      return res.redirect(`/wealth/${newMod.id}/`);
    } catch (err) {
      error = err.message;
    }
  }

  const viewData = {
    formAction: '/wealth/new/',
    includeValuation: true,
    modal: isAjax,
    values: { name, description, valuation_date: valuationDate, amount_pln: amountRaw, note },
    error,
    today: todayISO(),
  };
  if (isAjax) {
    return res.render('partials/module_form_fields', viewData);
  }
  return res.render('wealth/form', { ...viewData, title: 'Dodaj moduł' });
});

app.all('/wealth/calculators/', (req, res) => res.redirect(301, '/wealth/insights/'));

// Insights and allocation plan
app.all('/wealth/insights/', moderateLimiter, (req, res) => {
  let error = null;
  if (req.method === 'POST') {
    const action = String(req.body.action || '');
    if (action === 'class') {
      const component = String(req.body.component || '').trim();
      const category = String(req.body.category || '');
      if (component && ASSET_CLASSES.includes(category)) {
        store.preferences.asset_classes[component] = category;
        persistStore();
      }
      return res.redirect('/wealth/insights/');
    }
    if (action === 'goal') {
      const name = String(req.body.name || '').trim();
      const amount = Number(String(req.body.amount || '').replace(',', '.'));
      const deadline = String(req.body.deadline || '').trim();
      if (
        name &&
        Number.isFinite(amount) &&
        amount > 0 &&
        (!deadline || isValidISODate(deadline))
      ) {
        store.preferences.named_goals.push({ name, amount, deadline });
        persistStore();
      } else {
        error = 'Podaj nazwę, dodatnią kwotę i poprawny termin celu.';
      }
      if (!error) {
        return res.redirect('/wealth/insights/');
      }
    }
    if (action === 'plan') {
      const stocks = Number(String(req.body.stocks || '').replace(',', '.'));
      const bonds = Number(String(req.body.bonds || '').replace(',', '.'));
      const cash = Number(String(req.body.cash || '').replace(',', '.'));
      const other = Number(String(req.body.other || '').replace(',', '.'));
      const tolerance = Number(String(req.body.tolerance || '5').replace(',', '.'));
      const sum = stocks + bonds + cash + other;
      if (
        ![stocks, bonds, cash, other, tolerance].every(Number.isFinite) ||
        [stocks, bonds, cash, other].some((value) => value < 0 || value > 100) ||
        tolerance < 0 ||
        tolerance > 100
      ) {
        error = 'Udziały i tolerancja muszą mieścić się w zakresie 0–100%.';
      } else if (Math.abs(sum - 100) > 0.01) {
        error = 'Suma udziałów musi wynosić 100%.';
      } else {
        store.preferences.allocation_plan = {
          stocks: String(stocks),
          bonds: String(bonds),
          cash: String(cash),
          other: String(other),
          tolerance: String(tolerance),
        };
        persistStore();
        return res.redirect('/wealth/insights/');
      }
    }
  }

  const state = stateOn(todayISO());
  const overrides = store.preferences.asset_classes;
  const plan = store.preferences.allocation_plan;
  const totals = { Akcje: 0, Obligacje: 0, Gotówka: 0, Pozostałe: 0 };
  const components = [];

  for (const c of state.components) {
    const category = overrides[c.name] || classifyComponent(c);
    components.push({ name: c.name, category });
    if (c.value === null) {
      continue;
    }
    totals[category] += c.value;
  }

  const planKeys = ['stocks', 'bonds', 'cash', 'other'];
  const rows = ASSET_CLASSES.map((name, idx) => {
    const share = state.complete && state.total ? (totals[name] / state.total) * 100 : null;
    const goal = plan[planKeys[idx]];
    return {
      name,
      value: totals[name],
      share,
      target: goal,
      difference: share !== null && goal !== undefined && goal !== '' ? share - Number(goal) : null,
    };
  });

  const targets = store.preferences.named_goals.map((t) => ({
    ...t,
    progress: state.complete && state.total ? (state.total / Number(t.amount)) * 100 : null,
  }));

  const savingsData = getSavingsSeries();

  res.render('wealth/insights', {
    rows,
    components,
    targets,
    plan,
    assetClasses: ASSET_CLASSES,
    concentration: getConcentrations(),
    ...savingsData,
    complete: state.complete,
    error,
  });
});

// Wealth module detail
app.all('/wealth/:id/', moderateLimiter, (req, res) => {
  const id = Number(req.params.id);
  const mod = store.modules.find((m) => m.id === id);
  if (!mod) {
    return res.status(404).send('Nie znaleziono modułu.');
  }

  let error = null;
  if (req.method === 'POST') {
    try {
      saveValuation(mod, {
        valuation_date: String(req.body.valuation_date || ''),
        amount_pln: Number(String(req.body.amount_pln || '').replace(',', '.')),
        note: String(req.body.note || ''),
      });
      persistStore();
      return res.redirect(`/wealth/${id}/`);
    } catch (err) {
      error = err.message;
    }
  }

  const hist = moduleHistory(mod);
  const { points, path: svgPath } = chartData(hist.map((v) => [v.valuation_date, v.amount_pln]));
  const allRevisions = [...mod.valuations].sort((a, b) => {
    if (a.valuation_date !== b.valuation_date) {
      return a.valuation_date < b.valuation_date ? 1 : -1;
    }
    return b.revision - a.revision;
  });

  res.render('wealth/detail', {
    module: mod,
    today: todayISO(),
    history: [...hist].reverse(),
    allRevisions,
    latest_valuation: hist.length ? hist[hist.length - 1] : null,
    points,
    path: svgPath,
    error,
  });
});

// Edit wealth module
app.all('/wealth/:id/edit/', moderateLimiter, (req, res) => {
  const id = Number(req.params.id);
  const mod = store.modules.find((m) => m.id === id);
  if (!mod) {
    return res.status(404).send('Nie znaleziono modułu.');
  }

  let error = null;
  if (req.method === 'POST') {
    const name = String(req.body.name || '').trim();
    const description = String(req.body.description || '').trim();
    if (!name) {
      error = 'Nazwa modułu jest wymagana.';
    } else if (
      store.modules.some(
        (m) => m.id !== mod.id && !m.archived_on && m.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      error = 'Aktywny moduł o takiej nazwie już istnieje.';
    } else {
      mod.name = name;
      mod.description = description;
      persistStore();
      return res.redirect(`/wealth/${id}/`);
    }
  }

  res.render('wealth/form', {
    title: 'Edytuj moduł',
    formAction: `/wealth/${id}/edit/`,
    includeValuation: false,
    modal: false,
    values: { name: mod.name, description: mod.description },
    error,
    today: todayISO(),
  });
});

// Archive wealth module
app.post('/wealth/:id/archive/', moderateLimiter, (req, res) => {
  const id = Number(req.params.id);
  const mod = store.modules.find((m) => m.id === id);
  if (!mod) {
    return res.status(404).send('Nie znaleziono modułu.');
  }
  if (!mod.archived_on) {
    mod.archived_on = todayISO();
    persistStore();
  }
  return res.redirect(`/wealth/${id}/`);
});

// Dividends
app.get('/dividends/', (req, res) => {
  const currentYear = Number(todayISO().slice(0, 4));
  const rawYear = String(req.query.year || '').trim();
  const year =
    /^\d{4}$/.test(rawYear) && Number(rawYear) >= 1900 && Number(rawYear) <= 2100
      ? Number(rawYear)
      : null;
  const chartYear = year || currentYear;
  const period = String(req.query.period || 'quarter');

  const summary = getDividendSummary(year);
  const quarters = getQuarterlyDividends(chartYear);
  const years = [
    ...new Set(
      store.transactions
        .filter((tx) => tx.type === 'DIVIDEND')
        .map((tx) => Number(tx.transaction_date.slice(0, 4)))
        .filter((value) => value >= 2000),
    ),
  ].sort((a, b) => b - a);

  res.render('transactions/dividends', {
    year,
    chart_year: chartYear,
    years: years.includes(currentYear) ? years : [currentYear, ...years],
    period,
    summary,
    quarters,
  });
});

// XTB Import Upload & Preview
app.get('/imports/xtb/', (req, res) => {
  res.render('imports/upload', { accounts: store.accounts, error: null });
});

app.post('/imports/xtb/', strictLimiter, upload.single('report'), async (req, res) => {
  try {
    if (!req.file) {
      return res.render('imports/upload', {
        accounts: store.accounts,
        error: 'Wybierz plik XLSX do analizy.',
      });
    }
    const analysis = await analyzeXtbBuffer(
      req.file.buffer,
      req.file.originalname,
      String(req.body.account || ''),
      String(req.body.base_currency || 'PLN'),
      { etfCacheDir: path.dirname(getStorePath()) },
    );
    const token = crypto.randomBytes(16).toString('hex');
    const draft = { token, analysis, createdAt: Date.now() };
    store.drafts.set(token, draft);
    saveImportDraft(getStorePath(), draft);
    return res.redirect(`/imports/xtb/${token}/`);
  } catch (err) {
    return res.render('imports/upload', {
      accounts: store.accounts,
      error: `Błąd odczytu pliku XLSX: ${err.message}`,
    });
  }
});

app.get('/imports/xtb/:token/', (req, res) => {
  const draft = findImportDraft(req.params.token);
  if (!draft) {
    return res.status(404).send('Podgląd wygasł lub nie istnieje.');
  }
  const a = draft.analysis;
  const acc = store.accounts.find((x) => x.id === a.account_id);
  const duplicate = store.importBatches.some(
    (b) => b.account_id === a.account_id && b.file_sha256 === a.sha256,
  );
  res.render('imports/preview', {
    draft,
    a,
    duplicate,
    account_label: acc ? acc.label : a.account_id,
  });
});

app.post('/imports/xtb/:token/commit/', (req, res) => {
  const draft = findImportDraft(req.params.token);
  if (!draft) {
    return res.status(404).send('Podgląd wygasł lub nie istnieje.');
  }
  const a = draft.analysis;

  // Keep dated snapshots for NAV history; replace only the same report date.
  store.importBatches = store.importBatches.filter(
    (b) =>
      !(
        b.account_id === a.account_id &&
        b.report_date === a.report_date &&
        b.file_sha256 !== a.sha256
      ),
  );

  const legacyPlnBatch =
    a.account_id === 'xtb-pln'
      ? store.importBatches.find(
          (b) =>
            b.account_id === 'demo-xtb' &&
            b.file_sha256 === a.sha256 &&
            /^PLN_/i.test(b.file_name || ''),
        )
      : null;
  const duplicate = store.importBatches.some(
    (b) => (b.account_id === a.account_id || b === legacyPlnBatch) && b.file_sha256 === a.sha256,
  );
  if (duplicate) {
    // Re-importing the same file after a parser correction must refresh the
    // stored snapshot and transactions; otherwise the duplicate guard leaves
    // stale dividend metadata (including ticker and instrument name).
    const existingBatch = store.importBatches.find(
      (b) => (b.account_id === a.account_id || b === legacyPlnBatch) && b.file_sha256 === a.sha256,
    );
    if (existingBatch && legacyPlnBatch) {
      existingBatch.account_id = 'xtb-pln';
      if (!store.accounts.some((acc) => acc.id === 'xtb-pln')) {
        store.accounts.push({
          id: 'xtb-pln',
          label: 'XTB · portfel PLN',
          broker: 'XTB',
          base_currency: 'PLN',
        });
      }
      store.transactions.forEach((tx) => {
        if (tx.account_id === 'demo-xtb' && tx.source === 'report') {
          tx.account_id = 'xtb-pln';
        }
      });
    }
    if (existingBatch) {
      const previousAccounts = new Set(
        [a.account_id, existingBatch.account_id, legacyPlnBatch ? 'demo-xtb' : null].filter(
          Boolean,
        ),
      );
      const hashPrefix = a.sha256.slice(0, 10);
      const transactionPrefixes = [...previousAccounts].map(
        (accountId) => `imp-${accountId}-${hashPrefix}-`,
      );
      store.transactions = store.transactions.filter(
        (tx) =>
          tx.source !== 'report' ||
          !transactionPrefixes.some((prefix) => String(tx.id || '').startsWith(prefix)),
      );
      a.transactions.forEach((tx, idx) => {
        store.transactions.push({
          id: `imp-${a.account_id}-${hashPrefix}-${idx}`,
          account_id: a.account_id,
          ...tx,
          source: 'report',
        });
      });
      existingBatch.positions = a.position_snapshots;
      existingBatch.cash_pln = a.account_cash_balance_pln ?? 0;
      existingBatch.cash_known = a.account_cash_balance_pln !== null;
      existingBatch.snapshot_complete = a.snapshot_complete;
      existingBatch.report_date = a.report_date;
      existingBatch.parser_version = 'node-exceljs-1.2';
      persistStore();
    }
  } else {
    if (!store.accounts.some((acc) => acc.id === a.account_id)) {
      const label =
        a.account_id === 'xtb-ike'
          ? 'XTB IKE'
          : a.account_id === 'xtb-pln'
            ? 'XTB · portfel PLN'
            : a.account_id === 'xtb-ikze'
              ? 'XTB IKZE'
              : `XTB (${a.account_id})`;
      store.accounts.push({
        id: a.account_id,
        label,
        broker: 'XTB',
        base_currency: a.base_currency || 'PLN',
      });
    } else if (a.base_currency) {
      store.accounts.find((acc) => acc.id === a.account_id).base_currency = a.base_currency;
    }
    store.importBatches.push({
      id: store.nextBatchId++,
      account_id: a.account_id,
      file_name: a.file_name,
      file_sha256: a.sha256,
      parser_version: 'node-exceljs-1.2',
      imported_at: new Date().toISOString(),
      report_date: a.report_date,
      base_currency: a.base_currency,
      fx_rate: a.fx_rate,
      fx_effective_date: a.fx_effective_date,
      snapshot_complete: a.snapshot_complete,
      positions: a.position_snapshots,
      cash_pln: a.account_cash_balance_pln ?? 0,
      cash_known: a.account_cash_balance_pln !== null,
    });
    a.transactions.forEach((tx, idx) => {
      const signature = [
        a.account_id,
        tx.type,
        tx.transaction_date,
        Number(tx.amount).toFixed(2),
        tx.source_type || '',
        tx.ticker || '',
      ].join('|');
      const exists = store.transactions.some(
        (old) =>
          old.source === 'report' &&
          [
            old.account_id,
            old.type,
            old.transaction_date,
            Number(old.amount).toFixed(2),
            old.source_type || '',
            old.ticker || '',
          ].join('|') === signature,
      );
      if (!exists) {
        store.transactions.push({
          id: `imp-${a.account_id}-${a.sha256.slice(0, 10)}-${idx}`,
          account_id: a.account_id,
          ...tx,
          source: 'report',
        });
      }
    });
    persistStore();
  }
  store.drafts.delete(req.params.token);
  deleteImportDraft(getStorePath(), req.params.token);
  return res.redirect('/?msg=' + encodeURIComponent('Raport XTB został zapisany.'));
});

// Fallback for unmigrated routes
app.use('/api', (req, res) => {
  res.status(501).json({ error: 'Not yet migrated' });
});

app.use((err, req, res, next) => {
  console.error(`Request failed: ${err.message}`);
  if (res.headersSent) {
    return next(err);
  }
  res.status(500).send('Nie udało się wykonać operacji. Sprawdź log aplikacji i stan zapisu.');
});

app.listen(PORT, HOST, () => {
  console.log(`FreeFinAnalytics listening on http://${HOST}:${PORT} (data: ${getStorePath()})`);
});
