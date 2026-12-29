const TYPES = {
  OTS: { months: 3, frequency: 3, capitalized: false, fee: 0 },
  ROR: { months: 12, frequency: 1, capitalized: false, fee: 0.5 },
  DOR: { months: 24, frequency: 1, capitalized: false, fee: 0.7 },
  TOS: { months: 36, frequency: 12, capitalized: true, fee: 1 },
  COI: { months: 48, frequency: 12, capitalized: false, fee: 2 },
  EDO: { months: 120, frequency: 12, capitalized: true, fee: 3 },
  ROS: { months: 72, frequency: 12, capitalized: true, fee: 2 },
  ROD: { months: 144, frequency: 12, capitalized: true, fee: 3 },
};

export const BOND_TYPES = Object.keys(TYPES);
const DAY = 86400000;
const iso = (date) => date.toISOString().slice(0, 10);
const dateOf = (value) => new Date(`${value}T00:00:00Z`);
const money = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
const hasFiniteNumber = (value) =>
  value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const addMonths = (date, months) => {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const last = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, last));
  return result;
};

export function inferBondType(seriesCode) {
  const match = /^([A-Z]{3})\d{4}$/.exec(
    String(seriesCode || '')
      .trim()
      .toUpperCase(),
  );
  return match && TYPES[match[1]] ? match[1] : null;
}

export function maturityDate(lot, params) {
  const type = lot.bond_type || inferBondType(lot.series_code);
  const months = Number(params?.maturity_months || TYPES[type]?.months);
  if (!type || !Number.isInteger(months) || !/^\d{4}-\d{2}-\d{2}$/.test(lot.purchase_date || '')) {
    return null;
  }
  return iso(addMonths(dateOf(lot.purchase_date), months));
}

export function validateBondLot(input, catalog = {}) {
  const seriesCode = String(input.series_code || '')
    .trim()
    .toUpperCase();
  const type = inferBondType(seriesCode);
  const params = catalog[seriesCode];
  if (
    !type ||
    !params ||
    !hasFiniteNumber(params.first_period_rate) ||
    (!['OTS', 'TOS'].includes(type) && !hasFiniteNumber(params.margin))
  ) {
    throw new Error('Nieznana seria lub brak potwierdzonych warunków emisji do wyceny.');
  }
  const purchaseDate = String(input.purchase_date || '');
  const parsedDate = dateOf(purchaseDate);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate) ||
    !Number.isFinite(parsedDate.getTime()) ||
    iso(parsedDate) !== purchaseDate
  ) {
    throw new Error('Podaj poprawną datę zakupu.');
  }
  if (params.issue_month && purchaseDate < `${params.issue_month}-01`) {
    throw new Error(
      `Seria ${seriesCode} nie była jeszcze emitowana w dniu zakupu. Sprawdź kod serii.`,
    );
  }
  if (
    !Number.isFinite(Number(input.quantity)) ||
    Number(input.quantity) <= 0 ||
    !Number.isInteger(Number(input.quantity))
  ) {
    throw new Error('Liczba obligacji musi być dodatnią liczbą całkowitą.');
  }
  const unitPrice = Number(
    String(input.unit_price ?? input.unit_purchase_price ?? 100).replace(',', '.'),
  );
  if (![100, 99.9].includes(unitPrice)) {
    throw new Error('Cena zakupu musi wynosić 100,00 PLN lub 99,90 PLN.');
  }
  const wrapper = ['STANDARD', 'IKE', 'IKZE'].includes(input.tax_wrapper)
    ? input.tax_wrapper
    : 'STANDARD';
  const broker = ['PKO', 'PEKAO'].includes(input.broker) ? input.broker : null;
  return {
    series_code: seriesCode,
    bond_type: type,
    purchase_date: purchaseDate,
    quantity: Number(input.quantity),
    unit_price: unitPrice,
    tax_wrapper: wrapper,
    broker,
  };
}

export function valueBondLot(lot, params, asOfDate, macroRates = []) {
  const type = lot.bond_type || inferBondType(lot.series_code);
  const spec = TYPES[type];
  if (
    !spec ||
    !params ||
    !hasFiniteNumber(params.first_period_rate) ||
    (!['OTS', 'TOS'].includes(type) && !hasFiniteNumber(params.margin))
  ) {
    return { complete: false, reason: 'Brak parametrów emisji.' };
  }
  const start = dateOf(lot.purchase_date);
  const today = dateOf(asOfDate);
  if (params.issue_month && lot.purchase_date < `${params.issue_month}-01`) {
    return {
      complete: false,
      reason: `Seria ${lot.series_code} została wyemitowana dopiero w ${params.issue_month}. Sprawdź kod serii i datę zakupu.`,
    };
  }
  const maturity = addMonths(start, Number(params.maturity_months || spec.months));
  if (today < start) {
    return { complete: false, reason: 'Data wyceny poprzedza zakup.' };
  }
  const maturityText = iso(maturity);
  const nominal = Number(params.nominal_value || 100);
  let principal = nominal;
  let accrued = 0;
  let paid = 0;
  let lastPaid = 0;
  const periods = ['ROR', 'DOR'].includes(type) ? 12 : 1;
  const monthsPerPeriod = spec.frequency === 1 ? 1 : 12;
  let periodStart = new Date(start);
  let periodIndex = 0;
  while (periodStart < today && periodStart < maturity) {
    const periodEnd = addMonths(start, (periodIndex + 1) * monthsPerPeriod);
    const effectiveEnd = periodEnd > maturity ? maturity : periodEnd;
    if (effectiveEnd > today) {
      break;
    }
    const periodDays = Math.max(1, (effectiveEnd - periodStart) / DAY);
    const rate = resolveRate(type, periodIndex, periodStart, params, macroRates);
    if (rate === null) {
      return { complete: false, reason: `Brak stawki makro dla okresu od ${iso(periodStart)}.` };
    }
    const interest =
      type === 'OTS'
        ? money((((principal * rate) / 100) * periodDays) / 365)
        : money((principal * rate) / 100 / periods);
    if (spec.capitalized) {
      principal += interest;
    } else {
      paid += interest;
      lastPaid = interest;
    }
    periodStart = effectiveEnd;
    periodIndex += 1;
  }
  const matured = today >= maturity;
  const periodEnd = matured ? maturity : addMonths(start, (periodIndex + 1) * monthsPerPeriod);
  const days = Math.max(0, (Math.min(today, maturity) - periodStart) / DAY);
  if (days > 0) {
    const rate = resolveRate(type, periodIndex, periodStart, params, macroRates);
    if (rate === null) {
      return { complete: false, reason: `Brak stawki makro dla okresu od ${iso(periodStart)}.` };
    }
    const actualPeriodDays = Math.max(1, (periodEnd - periodStart) / DAY);
    accrued = money((((principal * rate) / 100) * days) / (actualPeriodDays * periods));
  }
  const accumulatedInterest = money(Math.max(0, principal - nominal) + accrued);
  if (matured) {
    const finalUncapitalizedCoupon = spec.capitalized ? 0 : lastPaid;
    const maturityInterest = money(Math.max(0, principal - nominal) + finalUncapitalizedCoupon);
    const duePerBond = money(principal + finalUncapitalizedCoupon);
    const taxPerBond = lot.tax_wrapper === 'STANDARD' ? money(maturityInterest * 0.19) : 0;
    return {
      complete: true,
      matured: true,
      maturity_date: maturityText,
      accrued_interest: money(maturityInterest * lot.quantity),
      gross_value: money(duePerBond * lot.quantity),
      fee: 0,
      tax: money(taxPerBond * lot.quantity),
      net_redemption_value: money((duePerBond - taxPerBond) * lot.quantity),
      paid_interest: money(paid * lot.quantity),
      period_end: maturityText,
    };
  }
  // OTS pays no accrued interest when redeemed early.
  const currentInterest = type === 'OTS' ? 0 : accrued;
  const totalInterest = money(Math.max(0, principal - nominal) + currentInterest);
  const grossPerBond = money(principal + currentInterest);
  const scheduledFee = Number(params.early_redemption_fee ?? spec.fee);
  const fullFeeAfterFirstPeriod = ['ROR', 'DOR', 'COI'].includes(type) && periodIndex > 0;
  const feePerBond = fullFeeAfterFirstPeriod ? scheduledFee : Math.min(scheduledFee, totalInterest);
  const payoutInterest = type === 'OTS' ? 0 : currentInterest;
  const taxBase = Math.max(0, totalInterest - feePerBond);
  const taxPerBond = lot.tax_wrapper === 'STANDARD' ? money(taxBase * 0.19) : 0;
  const netPerBond = money(principal + payoutInterest - feePerBond - taxPerBond);
  return {
    complete: true,
    matured: false,
    maturity_date: maturityText,
    accrued_interest: money(totalInterest * lot.quantity),
    gross_value: money((principal + payoutInterest) * lot.quantity),
    paid_interest: money(paid * lot.quantity),
    fee: money(feePerBond * lot.quantity),
    tax: money(taxPerBond * lot.quantity),
    net_redemption_value: money(netPerBond * lot.quantity),
    projected_maturity_value: null,
    period_end: iso(periodEnd),
  };
}

function resolveRate(type, periodIndex, periodStart, params, macroRates) {
  if (['OTS', 'TOS'].includes(type) || periodIndex === 0) {
    return Number(params.first_period_rate);
  }
  let targetDate = new Date(periodStart);
  if (['ROR', 'DOR'].includes(type)) {
    targetDate = tenthWorkingDayBeforeMonth(periodStart);
  } else {
    targetDate = new Date(Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth() - 1, 1));
  }
  const target = iso(targetDate);
  const eligible = macroRates
    .filter((row) => row.date <= target)
    .sort((a, b) => b.date.localeCompare(a.date));
  const latest = eligible[0];
  if (!latest) {
    return null;
  }
  const rawRate = ['ROR', 'DOR'].includes(type) ? latest.nbp_reference_rate : latest.cpi_yoy;
  if (rawRate === null || rawRate === undefined || rawRate === '') {
    return null;
  }
  const baseRate = Number(rawRate);
  if (!Number.isFinite(baseRate)) {
    return null;
  }
  return (
    (['ROR', 'DOR'].includes(type) ? Math.max(0, baseRate) : Math.max(0, baseRate)) +
    Number(params.margin)
  );
}

function tenthWorkingDayBeforeMonth(periodStart) {
  const date = new Date(Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth(), 1));
  let counted = 0;
  while (counted < 10) {
    date.setUTCDate(date.getUTCDate() - 1);
    if (isPolishWorkingDay(date)) {
      counted += 1;
    }
  }
  return date;
}

function isPolishWorkingDay(date) {
  const day = date.getUTCDay();
  if (day === 0 || day === 6) {
    return false;
  }
  const year = date.getUTCFullYear();
  const easter = easterSunday(year);
  const fixed = new Set([
    `${year}-01-01`,
    `${year}-01-06`,
    `${year}-05-01`,
    `${year}-05-03`,
    `${year}-08-15`,
    `${year}-11-01`,
    `${year}-11-11`,
    `${year}-12-25`,
    `${year}-12-26`,
  ]);
  const movable = new Set([
    iso(new Date(easter.getTime() + DAY)),
    iso(new Date(easter.getTime() + 60 * DAY)),
  ]);
  return !fixed.has(iso(date)) && !movable.has(iso(date));
}

function easterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

export function bondEvents(lot, params, fromDate, monthsAhead = 12) {
  const type = lot.bond_type;
  const freq = TYPES[type]?.frequency;
  if (!freq) {
    return [];
  }
  const step = freq === 1 ? 1 : 12;
  const count = Math.ceil(monthsAhead / step);
  const start = dateOf(lot.purchase_date);
  const from = dateOf(fromDate);
  const events = [];
  for (let i = 1; i <= count; i += 1) {
    const date = addMonths(start, i * step);
    if (date < from) {
      continue;
    }
    const maturity = maturityDate(lot, params);
    if (iso(date) > maturity) {
      break;
    }
    events.push({
      date: iso(date),
      type: iso(date) === maturity ? 'maturity' : 'interest',
      lot_id: lot.id,
      series_code: lot.series_code,
      bond_type: type,
      quantity: lot.quantity,
    });
  }
  return events;
}
