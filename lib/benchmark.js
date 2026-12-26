import { nbpMidRatesForDates } from './nbp.js';

const benchmarkCache = new Map();
const DAY = 86400;

export function unitizedXtbSnapshots(accounts, batches, transactions) {
  const xtbAccounts = accounts.filter((account) => account.broker === 'XTB');
  const dates = [...new Set(batches
    .filter((batch) => xtbAccounts.some((account) => account.id === batch.account_id) && batch.snapshot_complete)
    .map((batch) => batch.report_date))].filter(Boolean).sort();
  const snapshots = [];
  for (const date of dates) {
    const accountValues = [];
    for (const account of xtbAccounts) {
      const batch = batches.filter((item) => item.account_id === account.id && item.snapshot_complete && item.report_date <= date)
        .sort((a, b) => b.report_date.localeCompare(a.report_date) || b.id - a.id)[0];
      if (batch) accountValues.push(batch.positions.reduce((sum, position) => sum + Number(position.market_value_pln || 0), 0) + Number(batch.cash_pln || 0));
    }
    if (accountValues.length) snapshots.push({ date, value_pln: accountValues.reduce((sum, value) => sum + value, 0) });
  }
  if (!snapshots.length) return { points: [], approximate_flows: false, start_date: null, end_date: null };

  const firstDate = snapshots[0].date;
  const flows = transactions.filter((tx) => tx.transaction_date >= firstDate && (tx.type === 'DEPOSIT' || tx.type === 'WITHDRAWAL'));
  const pairedTransfers = new Set();
  for (let i = 0; i < flows.length; i += 1) {
    for (let j = i + 1; j < flows.length; j += 1) {
      const a = flows[i], b = flows[j];
      const transferLike = /transfer|ike deposit|ike withdrawal/i.test(`${a.source_type || ''} ${a.comment || ''} ${b.source_type || ''} ${b.comment || ''}`);
      const signedA = a.type === 'DEPOSIT' ? Math.abs(Number(a.amount)) : -Math.abs(Number(a.amount));
      const signedB = b.type === 'DEPOSIT' ? Math.abs(Number(b.amount)) : -Math.abs(Number(b.amount));
      if (transferLike && a.account_id !== b.account_id && a.transaction_date === b.transaction_date && Math.abs(Math.abs(signedA) - Math.abs(signedB)) < 0.011 && Math.sign(signedA) !== Math.sign(signedB)) {
        pairedTransfers.add(i); pairedTransfers.add(j); break;
      }
    }
  }

  let units = snapshots[0].value_pln / 100;
  if (!(units > 0)) return { points: [], approximate_flows: false, start_date: null, end_date: null };
  let previousDate = firstDate;
  let previousNav = 100;
  const points = [{ date: firstDate, nav: 100 }];
  let approximateFlows = false;
  for (const snapshot of snapshots.slice(1)) {
    let netFlow = 0;
    flows.forEach((tx, index) => {
      if (!pairedTransfers.has(index) && tx.transaction_date > previousDate && tx.transaction_date <= snapshot.date) {
        netFlow += tx.type === 'DEPOSIT' ? Math.abs(Number(tx.amount)) : -Math.abs(Number(tx.amount));
        approximateFlows = true;
      }
    });
    const issuedUnits = netFlow / previousNav;
    const nextUnits = units + issuedUnits;
    if (!(nextUnits > 0)) return { points: [], approximate_flows: approximateFlows, start_date: null, end_date: null, error: 'Wypłaty przekraczają wartość jednostek portfela.' };
    const nav = snapshot.value_pln / nextUnits;
    points.push({ date: snapshot.date, nav });
    units = nextUnits;
    previousNav = nav;
    previousDate = snapshot.date;
  }
  return { points, approximate_flows: approximateFlows, start_date: firstDate, end_date: snapshots.at(-1).date };
}

export const BENCHMARKS = {
  sp500tr: { label: 'S&P 500 Total Return', symbol: '^SP500TR', field: 'close', currency: 'USD' },
  world: { label: 'MSCI World (IWDA)', symbol: 'IWDA.AS', field: 'adjclose', currency: 'EUR' },
  allworld: { label: 'All-World (VWCE)', symbol: 'VWCE.DE', field: 'adjclose', currency: 'EUR' },
  emerging: { label: 'Emerging Markets (EIMI)', symbol: 'EIMI.L', field: 'adjclose', currency: 'GBP' },
  nasdaq: { label: 'Nasdaq-100 (QQQ adjusted)', symbol: 'QQQ', field: 'adjclose', currency: 'USD' },
  wig20tr: { label: 'WIG20 Total Return', symbol: 'WIG20TR', field: 'close', currency: 'PLN' },
};

async function fetchTotalReturn(startDate, endDate, fetchImpl, benchmark) {
  const start = Date.parse(`${startDate}T00:00:00Z`) / 1000;
  const end = Date.parse(`${endDate}T00:00:00Z`) / 1000 + DAY;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(benchmark.symbol)}?period1=${start}&period2=${end}&interval=1d&events=div%2Csplits`;
  const response = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Yahoo Finance zwrócił HTTP ${response.status}.`);
  const result = (await response.json())?.chart?.result?.[0];
  if (!result?.timestamp?.length) throw new Error('Yahoo Finance nie zwrócił serii S&P 500 Total Return.');
  return result.timestamp.map((timestamp, index) => ({
    date: new Date(timestamp * 1000).toISOString().slice(0, 10),
    value: Number(benchmark.field === 'adjclose' ? result.indicators?.adjclose?.[0]?.adjclose?.[index] : result.indicators?.quote?.[0]?.close?.[index]),
  })).filter((point) => Number.isFinite(point.value) && point.value > 0);
}

export async function xtbSp500Comparison(accounts, batches, transactions, fetchImpl = fetch, now = Date.now(), benchmarkId = 'sp500tr') {
  const benchmark = BENCHMARKS[benchmarkId] || BENCHMARKS.sp500tr;
  const portfolio = unitizedXtbSnapshots(accounts, batches, transactions);
  if (!portfolio.points.length) {
    return { ...portfolio, benchmark_points: [], error: portfolio.error || 'Brak kompletnego snapshotu XTB.' };
  }
  const key = `${benchmarkId}:${portfolio.start_date}:${portfolio.end_date}`;
  let cached = benchmarkCache.get(key);
  if (!cached || now - cached.at > 86400000) {
    try {
      const [usdIndex, fxRates] = await Promise.all([
        fetchTotalReturn(portfolio.start_date, portfolio.end_date, fetchImpl, benchmark),
        benchmark.currency === 'PLN' ? Promise.resolve(new Map(portfolio.points.map((point) => [point.date, { rate: 1 }]))) : nbpMidRatesForDates(benchmark.currency, portfolio.points.map((point) => point.date), fetchImpl),
      ]);
      const raw = portfolio.points.map((point) => {
        const indexPoint = usdIndex.findLast((item) => item.date <= point.date);
        const fx = fxRates.get(point.date);
        return indexPoint && fx ? { date: point.date, value_pln: indexPoint.value * fx.rate } : null;
      });
      if (raw.some((point) => !point)) throw new Error('Brakuje kursu indeksu lub USD/PLN dla daty snapshotu.');
      const base = raw[0].value_pln;
      cached = { at: now, points: raw.map((point) => ({ date: point.date, nav: (point.value_pln / base) * 100 })) };
      benchmarkCache.set(key, cached);
    } catch (error) {
      return { ...portfolio, benchmark_points: [], error: error.message };
    }
  }
  const portfolioReturn = portfolio.points.at(-1).nav - 100;
  const benchmarkReturn = cached.points.at(-1).nav - 100;
  return { ...portfolio, benchmark_points: cached.points, difference_pct: portfolioReturn - benchmarkReturn, source: `Yahoo Finance · ${benchmark.symbol}`, fx_source: benchmark.currency === 'PLN' ? 'PLN' : `NBP · ${benchmark.currency}/PLN`, benchmark_id: benchmarkId, benchmark_label: benchmark.label };
}
