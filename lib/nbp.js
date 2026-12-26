const cache = new Map();

export async function nbpMidRate(code, date, fetchImpl = fetch) {
  const currency = String(code || '').toUpperCase();
  if (currency === 'PLN') return { rate: 1, effective_date: date, source: 'PLN' };
  if (!/^[A-Z]{3}$/.test(currency) || !isValidISODate(date)) {
    throw new Error('Nieprawidłowa waluta lub data dla kursu NBP.');
  }

  const cacheKey = `${currency}:${date}`;
  if (cache.has(cacheKey)) return cache.get(cacheKey);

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
    if (response.status === 404) continue;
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
  if (currency === 'PLN') return new Map(validDates.map((date) => [date, { rate: 1, effective_date: date }]));
  if (!validDates.length) return new Map();
  const allRates = [];
  let start = new Date(`${validDates[0]}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 14);
  const end = new Date(`${validDates[validDates.length - 1]}T00:00:00Z`);
  while (start <= end) {
    const chunkEnd = new Date(start);
    chunkEnd.setUTCDate(chunkEnd.getUTCDate() + 92);
    if (chunkEnd > end) chunkEnd.setTime(end.getTime());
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
  const result = new Map();
  for (const date of validDates) {
    const rate = allRates.findLast((row) => row.effective_date <= date);
    if (!rate) throw new Error(`Brak kursu NBP dla ${currency} w pobliżu daty ${date}.`);
    result.set(date, rate);
  }
  return result;
}

export function isValidISODate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
