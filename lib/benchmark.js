import { nbpMidRatesForDates } from './nbp.js';
import fs from 'node:fs';
import path from 'node:path';

const benchmarkCache = new Map();
const CACHE_VERSION = 1;
const DAY = 86400;

export function unitizedXtbSnapshots(accounts, batches, transactions) {
  const xtbAccounts = accounts.filter((account) => account.broker === 'XTB');
  const dates = [
    ...new Set(
      batches
        .filter(
          (batch) =>
            xtbAccounts.some((account) => account.id === batch.account_id) &&
            batch.snapshot_complete,
        )
        .map((batch) => batch.report_date),
    ),
  ]
    .filter(Boolean)
    .sort();
  const snapshots = [];
  for (const date of dates) {
    const accountValues = [];
    for (const account of xtbAccounts) {
      const batch = batches
        .filter(
          (item) =>
            item.account_id === account.id && item.snapshot_complete && item.report_date <= date,
        )
        .sort((a, b) => b.report_date.localeCompare(a.report_date) || b.id - a.id)[0];
      if (batch) {
        accountValues.push(
          batch.positions.reduce(
            (sum, position) => sum + Number(position.market_value_pln || 0),
            0,
          ) + Number(batch.cash_pln || 0),
        );
      }
    }
    if (accountValues.length) {
      snapshots.push({ date, value_pln: accountValues.reduce((sum, value) => sum + value, 0) });
    }
  }
  if (!snapshots.length) {
    return { points: [], approximate_flows: false, start_date: null, end_date: null };
  }

  const firstDate = snapshots[0].date;
  const flows = transactions.filter(
    (tx) => tx.transaction_date >= firstDate && (tx.type === 'DEPOSIT' || tx.type === 'WITHDRAWAL'),
  );
  const pairedTransfers = new Set();
  for (let i = 0; i < flows.length; i += 1) {
    for (let j = i + 1; j < flows.length; j += 1) {
      const a = flows[i],
        b = flows[j];
      const transferLike = /transfer|ike deposit|ike withdrawal/i.test(
        `${a.source_type || ''} ${a.comment || ''} ${b.source_type || ''} ${b.comment || ''}`,
      );
      const signedA =
        a.type === 'DEPOSIT' ? Math.abs(Number(a.amount)) : -Math.abs(Number(a.amount));
      const signedB =
        b.type === 'DEPOSIT' ? Math.abs(Number(b.amount)) : -Math.abs(Number(b.amount));
      if (
        transferLike &&
        a.account_id !== b.account_id &&
        a.transaction_date === b.transaction_date &&
        Math.abs(Math.abs(signedA) - Math.abs(signedB)) < 0.011 &&
        Math.sign(signedA) !== Math.sign(signedB)
      ) {
        pairedTransfers.add(i);
        pairedTransfers.add(j);
        break;
      }
    }
  }

  let units = snapshots[0].value_pln / 100;
  if (!(units > 0)) {
    return { points: [], approximate_flows: false, start_date: null, end_date: null };
  }
  let previousDate = firstDate;
  let previousNav = 100;
  const points = [{ date: firstDate, nav: 100 }];
  let approximateFlows = false;
  for (const snapshot of snapshots.slice(1)) {
    let netFlow = 0;
    flows.forEach((tx, index) => {
      if (
        !pairedTransfers.has(index) &&
        tx.transaction_date > previousDate &&
        tx.transaction_date <= snapshot.date
      ) {
        netFlow +=
          tx.type === 'DEPOSIT' ? Math.abs(Number(tx.amount)) : -Math.abs(Number(tx.amount));
        approximateFlows = true;
      }
    });
    const issuedUnits = netFlow / previousNav;
    const nextUnits = units + issuedUnits;
    if (!(nextUnits > 0)) {
      return {
        points: [],
        approximate_flows: approximateFlows,
        start_date: null,
        end_date: null,
        error: 'Wypłaty przekraczają wartość jednostek portfela.',
      };
    }
    const nav = snapshot.value_pln / nextUnits;
    points.push({ date: snapshot.date, nav });
    units = nextUnits;
    previousNav = nav;
    previousDate = snapshot.date;
  }
  return {
    points,
    approximate_flows: approximateFlows,
    start_date: firstDate,
    end_date: snapshots.at(-1).date,
  };
}

export const BENCHMARKS = {
  sp500tr: { label: 'S&P 500 Total Return', symbol: '^SP500TR', field: 'close', currency: 'USD' },
  world: { label: 'MSCI World (IWDA)', symbol: 'IWDA.AS', field: 'adjclose', currency: 'EUR' },
  allworld: { label: 'All-World (VWCE)', symbol: 'VWCE.DE', field: 'adjclose', currency: 'EUR' },
  emerging: {
    label: 'Emerging Markets (EIMI)',
    symbol: 'EIMI.L',
    field: 'adjclose',
    currency: 'GBP',
  },
  nasdaq: { label: 'Nasdaq-100 (QQQ adjusted)', symbol: 'QQQ', field: 'adjclose', currency: 'USD' },
  wig20tr: { label: 'WIG20 Total Return', symbol: 'WIG20TR', field: 'close', currency: 'PLN' },
};

async function fetchTotalReturn(startDate, endDate, fetchImpl, benchmark) {
  // Include earlier sessions so weekend/holiday snapshots can use the last
  // published close before their date, and pad the exclusive Yahoo end bound.
  const start = Date.parse(`${startDate}T00:00:00Z`) / 1000 - 14 * DAY;
  const end = Date.parse(`${endDate}T00:00:00Z`) / 1000 + 2 * DAY;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(benchmark.symbol)}?period1=${start}&period2=${end}&interval=1d&events=div%2Csplits`;
  const response = await fetchImpl(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    throw new Error(`Yahoo Finance zwrócił HTTP ${response.status}.`);
  }
  const result = (await response.json())?.chart?.result?.[0];
  if (!result?.timestamp?.length) {
    throw new Error('Yahoo Finance nie zwrócił serii S&P 500 Total Return.');
  }
  return result.timestamp
    .map((timestamp, index) => ({
      date: new Date(timestamp * 1000).toISOString().slice(0, 10),
      value: Number(
        benchmark.field === 'adjclose'
          ? result.indicators?.adjclose?.[0]?.adjclose?.[index]
          : result.indicators?.quote?.[0]?.close?.[index],
      ),
    }))
    .filter((point) => Number.isFinite(point.value) && point.value > 0);
}

function cacheFile(benchmarkId, provider) {
  const root = path.resolve(process.env.ANALIZATOR_DATA_ROOT || path.join(process.cwd(), 'data'));
  return path.join(root, 'benchmark-cache', `${benchmarkId}-${provider}.json`);
}

function readCache(benchmarkId, provider) {
  try {
    const data = JSON.parse(fs.readFileSync(cacheFile(benchmarkId, provider), 'utf8'));
    return data.version === CACHE_VERSION && Array.isArray(data.points) ? data : null;
  } catch {
    return null;
  }
}

function writeCache(benchmarkId, provider, value) {
  const file = cacheFile(benchmarkId, provider);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temp, JSON.stringify({ version: CACHE_VERSION, ...value }));
  fs.renameSync(temp, file);
}

async function fetchProvider(provider, start, end, fetchImpl, benchmark) {
  if (provider === 'yahoo') {
    return fetchTotalReturn(start, end, fetchImpl, benchmark);
  }
  if (provider === 'yahoo_spy') {
    return fetchTotalReturn(start, end, fetchImpl, {
      symbol: 'SPY',
      field: 'adjclose',
      currency: 'USD',
    });
  }
  if (provider === 'spglobal') {
    const url = process.env.SPDJI_API_URL;
    const token = process.env.SPDJI_API_TOKEN;
    if (!url || !token) {
      throw new Error('S&P DJI pominięty: skonfiguruj SPDJI_API_URL i SPDJI_API_TOKEN.');
    }
    const response = await fetchImpl(
      `${url}?symbol=${encodeURIComponent(benchmark.symbol)}&from=${start}&to=${end}`,
      {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!response.ok) {
      throw new Error(`S&P DJI zwrócił HTTP ${response.status}.`);
    }
    const body = await response.json();
    return (body.data || body)
      .map((p) => ({ date: p.date, value: Number(p.value ?? p.close) }))
      .filter((p) => p.date && p.value > 0);
  }
  const key =
    provider === 'alphavantage' ? process.env.ALPHA_VANTAGE_API_KEY : process.env.FMP_API_KEY;
  if (!key) {
    throw new Error(`${provider} pominięty: brak klucza API.`);
  }
  if (provider === 'alphavantage') {
    const url = `https://www.alphavantage.co/query?function=TIME_SERIES_DAILY_ADJUSTED&symbol=SPY&outputsize=full&apikey=${encodeURIComponent(key)}`;
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(10000) });
    const body = await response.json();
    const series = body['Time Series (Daily)'];
    if (!series) {
      throw new Error(
        body.Note || body.Information || 'Alpha Vantage nie zwrócił szeregu adjusted.',
      );
    }
    return Object.entries(series)
      .map(([date, row]) => ({ date, value: Number(row['5. adjusted close']) }))
      .filter((p) => p.date >= start && p.date <= end && p.value > 0);
  }
  const response = await fetchImpl(
    `https://financialmodelingprep.com/stable/historical-price-eod/dividend-adjusted?symbol=SPY&from=${start}&to=${end}&apikey=${encodeURIComponent(key)}`,
    { signal: AbortSignal.timeout(10000) },
  );
  if (!response.ok) {
    throw new Error(`FMP zwrócił HTTP ${response.status}.`);
  }
  return (await response.json())
    .map((p) => ({ date: p.date, value: Number(p.price ?? p.adjClose) }))
    .filter((p) => p.date && p.value > 0);
}

export async function xtbSp500Comparison(
  accounts,
  batches,
  transactions,
  fetchImpl = fetch,
  now = Date.now(),
  benchmarkId = 'sp500tr',
) {
  const benchmark = BENCHMARKS[benchmarkId] || BENCHMARKS.sp500tr;
  const portfolio = unitizedXtbSnapshots(accounts, batches, transactions);
  if (!portfolio.points.length) {
    return {
      ...portfolio,
      benchmark_points: [],
      benchmark_id: benchmarkId,
      benchmark_label: benchmark.label,
      error: portfolio.error || 'Brak kompletnego snapshotu XTB.',
    };
  }
  const key = `${benchmarkId}:${portfolio.start_date}:${portfolio.end_date}`;
  let cached = benchmarkCache.get(key);
  if (!cached || now - cached.at > 86400000) {
    try {
      const providers = ['yahoo', 'yahoo_spy', 'spglobal', 'alphavantage', 'fmp'];
      const errors = [];
      let rawSeries;
      let provider;
      for (const candidate of providers) {
        try {
          const saved = readCache(benchmarkId, candidate);
          let series = saved?.points || [];
          const hasStart = series.some((p) => p.date <= portfolio.start_date);
          const hasEnd = series.some((p) => p.date >= portfolio.end_date);
          const recentlyChecked = saved && now - Date.parse(saved.fetched_at) < 86400000;
          const covers = hasStart && (hasEnd || recentlyChecked);
          if (!covers || !saved) {
            // Cached history stays on disk. A new range starts at the cached
            // tail (Yahoo adds 14 days of overlap) rather than refetching the
            // complete portfolio history on every dashboard visit.
            const fetchStart = saved && hasStart ? saved.end_date : portfolio.start_date;
            const fetched = await fetchProvider(
              candidate,
              fetchStart,
              portfolio.end_date,
              fetchImpl,
              benchmark,
            );
            series = [...new Map([...series, ...fetched].map((p) => [p.date, p])).values()].sort(
              (a, b) => a.date.localeCompare(b.date),
            );
            const proxy = ['yahoo_spy', 'alphavantage', 'fmp'].includes(candidate);
            writeCache(benchmarkId, candidate, {
              provider: candidate,
              symbol: proxy ? 'SPY' : benchmark.symbol,
              currency: proxy ? 'USD' : benchmark.currency,
              kind: proxy ? 'etf_proxy' : 'index_tr',
              fetched_at: now,
              start_date: series[0]?.date,
              end_date: series.at(-1)?.date,
              points: series,
            });
          }
          if (
            !series.some((p) => p.date <= portfolio.start_date) ||
            !series.some((p) => p.date >= portfolio.end_date)
          ) {
            throw new Error('Dostawca nie pokrywa całego okresu.');
          }
          rawSeries = series;
          provider = candidate;
          break;
        } catch (error) {
          errors.push(`${candidate}: ${error.message}`);
        }
      }
      if (!rawSeries) {
        throw new Error(errors.join(' | '));
      }
      const isProxy = ['yahoo_spy', 'alphavantage', 'fmp'].includes(provider);
      const currency = isProxy ? 'USD' : benchmark.currency;
      const [fxRates] = await Promise.all([
        currency === 'PLN'
          ? Promise.resolve(new Map(portfolio.points.map((point) => [point.date, { rate: 1 }])))
          : nbpMidRatesForDates(
              currency,
              portfolio.points.map((point) => point.date),
              fetchImpl,
            ),
      ]);
      const raw = portfolio.points.map((point) => {
        const indexPoint = rawSeries.findLast((item) => item.date <= point.date);
        const fx = fxRates.get(point.date);
        return indexPoint && fx
          ? { date: point.date, value_pln: indexPoint.value * fx.rate }
          : null;
      });
      const missing = raw.findIndex((point) => !point);
      if (missing >= 0) {
        const date = portfolio.points[missing].date;
        const fx = fxRates.get(date);
        throw new Error(
          !rawSeries.findLast((item) => item.date <= date)
            ? `Brak notowania benchmarku dla ${date}.`
            : `Brakuje kursu ${currency}/PLN dla ${date}.`,
        );
      }
      const base = raw[0].value_pln;
      cached = {
        at: now,
        points: raw.map((point) => ({ date: point.date, nav: (point.value_pln / base) * 100 })),
        provider,
        kind: ['yahoo_spy', 'alphavantage', 'fmp'].includes(provider) ? 'etf_proxy' : 'index_tr',
        cache_updated_at: now,
      };
      benchmarkCache.set(key, cached);
    } catch (error) {
      return {
        ...portfolio,
        benchmark_points: [],
        benchmark_id: benchmarkId,
        benchmark_label: benchmark.label,
        error: error.message,
      };
    }
  }
  const portfolioReturn = portfolio.points.at(-1).nav - 100;
  const benchmarkReturn = cached.points.at(-1).nav - 100;
  return {
    ...portfolio,
    benchmark_points: cached.points,
    difference_pct: portfolioReturn - benchmarkReturn,
    source: `${cached.provider}${cached.kind === 'etf_proxy' ? ' · SPY proxy' : ` · ${benchmark.symbol}`}`,
    fx_source: benchmark.currency === 'PLN' ? 'PLN' : `NBP · ${benchmark.currency}/PLN`,
    benchmark_id: benchmarkId,
    benchmark_label: cached.kind === 'etf_proxy' ? 'SPY · proxy Total Return' : benchmark.label,
    provider_kind: cached.kind,
    cache_updated_at: cached.cache_updated_at,
  };
}
