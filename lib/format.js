import crypto from 'node:crypto';

const ETF_MARKERS =
  /\b(?:etf|ucits|msci|spdr|ishares|vanguard|invesco|xtrackers|amundi|stoxx|ftse|nasdaq[ -]?\d+|s\s*&\s*p\s*\d+|[ms]wig\s*\d+|index|indeksowy|indeksowa)\b/i;

const ILLUSTRATIONS = {
  etf: ['etf-globe.svg', 'etf-basket.svg', 'etf-chart.svg'],
  instrument: ['instrument-grid.svg', 'instrument-chart.svg'],
};

export function pln(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '—';
  }
  const num = Number(value);
  const rounded = Math.round((num + Number.EPSILON) * 100) / 100;
  const sign = rounded < 0 ? '-' : '';
  const [integer, fraction] = Math.abs(rounded).toFixed(2).split('.');
  const groups = [];
  for (let i = integer.length; i > 0; i -= 3) {
    groups.push(integer.slice(Math.max(0, i - 3), i));
  }
  return `${sign}${groups.reverse().join(' ')},${fraction}`;
}

export function decimal3(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '—';
  }
  return Number(value).toFixed(3).replace('.', ',');
}

export function floatformat(value, digits = 1) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '—';
  }
  return Number(value).toFixed(digits).replace('.', ',');
}

export function formatDatePL(isoDate) {
  if (!isoDate) return '—';
  const d = typeof isoDate === 'string' ? isoDate.slice(0, 10) : isoDate.toISOString().slice(0, 10);
  const [y, m, day] = d.split('-');
  if (!y || !m || !day) return String(isoDate);
  return `${day}.${m}.${y}`;
}

export function formatMonthYearPL(isoDate) {
  if (!isoDate) return '—';
  const d = typeof isoDate === 'string' ? isoDate.slice(0, 10) : isoDate.toISOString().slice(0, 10);
  const [y, m] = d.split('-');
  return `${m}.${y}`;
}

export function formatDateTimePL(isoStr) {
  if (!isoStr) return '—';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return String(isoStr);
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  const hh = String(dt.getHours()).padStart(2, '0');
  const min = String(dt.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${yyyy}, ${hh}:${min}`;
}

export function instrumentKind(ticker, instrument) {
  const normalized = String(instrument || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
  if (String(ticker || '').toUpperCase().startsWith('ETF') || ETF_MARKERS.test(normalized)) {
    return 'etf';
  }
  return 'instrument';
}

export function fallbackIcon(ticker, instrument) {
  const kind = instrumentKind(ticker, instrument);
  const key = String(ticker || instrument || '').trim().toUpperCase();
  const hash = crypto.createHash('sha256').update(key, 'utf8').digest();
  const index = hash.readUInt32BE(0);
  // Choose from one shared pool so a ticker never changes icon when a report
  // describes the same instrument with a different asset-class label.
  const choices = [...ILLUSTRATIONS.etf, ...ILLUSTRATIONS.instrument];
  return {
    path: `/static/portfolio/icons/${choices[index % choices.length]}`,
    label: kind === 'etf' ? 'Ilustracja zastępcza ETF' : 'Ilustracja zastępcza instrumentu',
  };
}

export function accountCountLabel(count) {
  if (count === 1) return 'rachunek';
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) return 'rachunki';
  return 'rachunków';
}
