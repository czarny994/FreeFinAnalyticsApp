import fs from 'node:fs';
import path from 'node:path';
import { instrumentKind, isKnownEtfSymbol } from './format.js';

// XTB lists ETFs under venue-specific symbols. Yahoo Finance uses different
// suffixes for the same venues, so each ticker is probed under several
// candidate symbols until one yields a confident verdict.
const YAHOO_SUFFIX_REMAP = { UK: 'L', PL: 'WA', US: '' };
// UCITS ETFs occasionally come back as MUTUALFUND on some venues.
const ETF_QUOTE_TYPES = new Set(['ETF', 'MUTUALFUND']);
const SEARCH_URL = 'https://query1.finance.yahoo.com/v1/finance/search';
const memoryCache = new Map();

export function yahooSymbolCandidates(ticker) {
  const raw = String(ticker || '')
    .trim()
    .toUpperCase();
  if (!raw) {
    return [];
  }
  const [base, suffix] = raw.split('.');
  const candidates = [raw];
  if (suffix in YAHOO_SUFFIX_REMAP) {
    const mapped = YAHOO_SUFFIX_REMAP[suffix];
    candidates.push(mapped ? `${base}.${mapped}` : base);
  }
  if (!candidates.includes(base)) {
    candidates.push(base);
  }
  return [...new Set(candidates)];
}

function verdictFromQuoteType(quoteType) {
  if (!quoteType) {
    return null;
  }
  if (ETF_QUOTE_TYPES.has(quoteType)) {
    return 'etf';
  }
  if (quoteType === 'EQUITY') {
    return 'instrument';
  }
  return null;
}

async function resolveTickerViaYahoo(ticker, fetchFn) {
  for (const candidate of yahooSymbolCandidates(ticker)) {
    try {
      const url = `${SEARCH_URL}?q=${encodeURIComponent(candidate)}&quotesCount=5&newsCount=0`;
      const response = await fetchFn(url, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(5000),
      });
      if (!response || !response.ok) {
        continue;
      }
      const data = await response.json();
      const quotes = Array.isArray(data?.quotes) ? data.quotes : [];
      const quote = quotes.find(
        (q) =>
          String(q?.symbol || '')
            .trim()
            .toUpperCase() === candidate,
      );
      const verdict = verdictFromQuoteType(quote?.quoteType);
      if (verdict) {
        return verdict;
      }
    } catch {
      // Network or parsing failure: try the next candidate, then fall back.
    }
  }
  return null;
}

function cacheFilePath(cacheDir) {
  return cacheDir ? path.join(cacheDir, 'etf-classification-cache.json') : null;
}

function loadPersistedCache(cacheDir) {
  const file = cacheFilePath(cacheDir);
  if (!file || !fs.existsSync(file)) {
    return;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const [ticker, verdict] of Object.entries(parsed)) {
      if (verdict === 'etf' || verdict === 'instrument') {
        memoryCache.set(ticker, verdict);
      }
    }
  } catch {
    // Corrupt cache file: ignore and rebuild from live lookups.
  }
}

function persistCache(cacheDir) {
  const file = cacheFilePath(cacheDir);
  if (!file) {
    return;
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(Object.fromEntries(memoryCache), null, 2), {
      mode: 0o600,
    });
  } catch {
    // Cache persistence is best-effort; classification still works in memory.
  }
}

/**
 * Classifies tickers as 'etf' or 'instrument'.
 *
 * Resolution order per ticker:
 * 1. Deterministic heuristics — "ETF" prefix or the curated symbol registry.
 * 2. Persisted verdicts from previous Yahoo lookups (memory + cache file).
 * 3. Yahoo Finance quote type (network, verdict persisted for future runs).
 *
 * Tickers that cannot be resolved with confidence are returned in
 * `unresolved` and fall back to the name-marker heuristics at render time.
 * Never throws.
 */
export async function classifyTickers(tickers, { fetchFn = fetch, cacheDir = null } = {}) {
  loadPersistedCache(cacheDir);
  const unique = [
    ...new Set(
      tickers
        .map((ticker) =>
          String(ticker || '')
            .trim()
            .toUpperCase(),
        )
        .filter(Boolean),
    ),
  ];
  const verdicts = {};
  const pending = [];
  for (const ticker of unique) {
    if (ticker.startsWith('ETF') || isKnownEtfSymbol(ticker)) {
      verdicts[ticker] = 'etf';
      continue;
    }
    const cached = memoryCache.get(ticker);
    if (cached === 'etf' || cached === 'instrument') {
      verdicts[ticker] = cached;
      continue;
    }
    pending.push(ticker);
  }
  const unresolved = [];
  let resolvedViaNetwork = false;
  for (const ticker of pending) {
    const verdict = await resolveTickerViaYahoo(ticker, fetchFn);
    if (verdict) {
      verdicts[ticker] = verdict;
      memoryCache.set(ticker, verdict);
      resolvedViaNetwork = true;
    } else {
      unresolved.push(ticker);
    }
  }
  if (resolvedViaNetwork) {
    persistCache(cacheDir);
  }
  return { verdicts, unresolved };
}

/**
 * Returns 'etf' or 'instrument' for a position, preferring the explicit
 * verdicts (from classifyTickers) and falling back to the deterministic
 * heuristics (ticker registry, name markers).
 */
export function etfVerdict(ticker, verdicts = {}, instrument = null) {
  const key = String(ticker || '')
    .trim()
    .toUpperCase();
  if (verdicts[key] === 'etf' || verdicts[key] === 'instrument') {
    return verdicts[key];
  }
  return instrumentKind(ticker, instrument ?? ticker) === 'etf' ? 'etf' : 'instrument';
}
