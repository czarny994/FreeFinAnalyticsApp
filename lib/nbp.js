import fs from 'node:fs';
import path from 'node:path';
const cache = new Map();

function fxCachePath(currency) {
  return path.join(
    path.resolve(process.env.ANALIZATOR_DATA_ROOT || path.join(process.cwd(), 'data')),
    'benchmark-cache',
    `fx-${currency}.json`,
  );
}
function readFxCache(currency) {
  try {
    const data = JSON.parse(fs.readFileSync(fxCachePath(currency), 'utf8'));
    return data.version === 1 && Array.isArray(data.rates) ? data : { rates: [], fetched_at: 0 };
  } catch {
    return { rates: [], fetched_at: 0 };
  }
}
function writeFxCache(currency, rates) {
  const file = fxCachePath(currency);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temp, JSON.stringify({ version: 1, currency, fetched_at: Date.now(), rates }));
  fs.renameSync(temp, file);
}

export async function nbpMidRate(code, date, fetchImpl = fetch) {
  const currency = String(code || '').toUpperCase();
  if (currency === 'PLN') {
    return { rate: 1, effective_date: date, source: 'PLN' };
  }
  if (!/^[A-Z]{3}$/.test(currency) || !isValidISODate(date)) {
    throw new Error('Nieprawidłowa waluta lub data dla kursu NBP.');
  }

  const cacheKey = `${currency}:${date}`;
  if (cache.has(cacheKey)) {
    return cache.get(cacheKey);
  }

  const requested = new Date(`${date}T00:00:00Z`);
  for (let offset = 0; offset <= 14; offset += 1) {
    const day = new Date(requested);
    day.setUTCDate(day.getUTCDate() - offset);
    const queryDate = day.toISOString().slice(0, 10);
    const url = `https://api.nbp.pl/api/exchangerates/rates/a/${currency.toLowerCase()}/${queryDate}/?format=json`;
    let response;
    try {
      response = await fetchImpl(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      throw new Error(`Nie udało się pobrać kursu ${currency} z NBP: ${err.message}`);
    }
    if (response.status === 404) {
      continue;
    }
    if (!response.ok) {
      throw new Error(`NBP zwrócił błąd HTTP ${response.status} dla kursu ${currency}.`);
    }
    const body = await response.json();
    const rate = Number(body?.rates?.[0]?.mid);
    const effectiveDate = String(body?.rates?.[0]?.effectiveDate || '');
    if (!Number.isFinite(rate) || rate <= 0 || !isValidISODate(effectiveDate)) {
      throw new Error(`NBP zwrócił nieprawidłowy kurs ${currency}.`);
    }
    const result = { rate, effective_date: effectiveDate, source: 'NBP tabela A' };
    cache.set(cacheKey, result);
    return result;
  }
  throw new Error(`Brak kursu NBP dla ${currency} w pobliżu daty ${date}.`);
}

export async function nbpMidRatesForDates(code, dates, fetchImpl = fetch) {
  const currency = String(code || '').toUpperCase();
  const validDates = [...new Set(dates.filter(isValidISODate))].sort();
  if (currency === 'PLN') {
    return new Map(validDates.map((date) => [date, { rate: 1, effective_date: date }]));
  }
  if (!validDates.length) {
    return new Map();
  }
  const saved = readFxCache(currency);
  const allRates = saved.rates;
  const existing = [...allRates].sort((a, b) => a.effective_date.localeCompare(b.effective_date));
  const firstCached = existing[0]?.effective_date;
  const lastCached = existing.at(-1)?.effective_date;
  const plusDays = (value, days) => {
    const date = new Date(`${value}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  const needsEarlierHistory = !firstCached || validDates[0] < firstCached;
  const hasPotentialNewRates = !lastCached || validDates.at(-1) > lastCached;
  const recentProviderCheck = Date.now() - Number(saved.fetched_at || 0) < 86400000;
  const needsNewerHistory = hasPotentialNewRates && !recentProviderCheck;
  // The cache already has a prior published rate for every requested date.
  // Do not call NBP again for an already covered historical interval.
  if (!needsEarlierHistory && !needsNewerHistory) {
    const result = new Map();
    for (const date of validDates) {
      const rate = existing.findLast((row) => row.effective_date <= date);
      if (!rate) {
        throw new Error(`Brak kursu NBP dla ${currency} w pobliżu daty ${date}.`);
      }
      result.set(date, rate);
    }
    return result;
  }
  let start = new Date(
    `${needsEarlierHistory ? validDates[0] : plusDays(lastCached, -14)}T00:00:00Z`,
  );
  if (needsEarlierHistory) {
    start.setUTCDate(start.getUTCDate() - 14);
  }
  const end = new Date(`${validDates[validDates.length - 1]}T00:00:00Z`);
  while (start <= end) {
    const chunkEnd = new Date(start);
    chunkEnd.setUTCDate(chunkEnd.getUTCDate() + 92);
    if (chunkEnd > end) {
      chunkEnd.setTime(end.getTime());
    }
    const startText = start.toISOString().slice(0, 10);
    const endText = chunkEnd.toISOString().slice(0, 10);
    const url = `https://api.nbp.pl/api/exchangerates/rates/a/${currency.toLowerCase()}/${startText}/${endText}/?format=json`;
    let response;
    try {
      response = await fetchImpl(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
    } catch (err) {
      throw new Error(`Nie udało się pobrać historii kursu ${currency} z NBP: ${err.message}`);
    }
    if (!response.ok && response.status !== 404) {
      throw new Error(`NBP zwrócił błąd HTTP ${response.status} dla historii kursu ${currency}.`);
    }
    if (response.ok) {
      const body = await response.json();
      for (const row of body?.rates || []) {
        const rate = Number(row.mid);
        if (Number.isFinite(rate) && rate > 0 && isValidISODate(row.effectiveDate)) {
          allRates.push({ rate, effective_date: row.effectiveDate });
        }
      }
    }
    start = new Date(chunkEnd);
    start.setUTCDate(start.getUTCDate() + 1);
  }
  allRates.sort((a, b) => a.effective_date.localeCompare(b.effective_date));
  const uniqueRates = [...new Map(allRates.map((row) => [row.effective_date, row])).values()];
  writeFxCache(currency, uniqueRates);
  const result = new Map();
  for (const date of validDates) {
    const rate = uniqueRates.findLast((row) => row.effective_date <= date);
    if (!rate) {
      throw new Error(`Brak kursu NBP dla ${currency} w pobliżu daty ${date}.`);
    }
    result.set(date, rate);
  }
  return result;
}

export function isValidISODate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
