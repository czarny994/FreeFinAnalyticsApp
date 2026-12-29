export const LIMITS = {
  2024: [23472, 9388.8, 14083.2],
  2025: [26019, 10407.6, 15611.4],
  2026: [28260, 11304, 16956],
  2027: [30099, 12039.6, 18059.4],
};

export const LIMIT_KINDS = ['IKE', 'IKZE', 'IKZE działalność'];

export function limitStatus(year, kind, contributions) {
  const contrib = Number(contributions);
  if (!Number.isFinite(contrib) || contrib < 0) {
    throw new Error('Wpłaty nie mogą być ujemne.');
  }
  const row = LIMITS[Number(year)];
  const idx = LIMIT_KINDS.indexOf(kind);
  if (!row || idx === -1) {
    return null;
  }
  const limit = row[idx];
  return {
    limit,
    remaining: Math.max(0, limit - contrib),
    excess: Math.max(0, contrib - limit),
    share: (contrib / limit) * 100,
  };
}

export function bondSchedule(units, face, rates, taxRate, exitFee, capitalized = true) {
  if (
    units <= 0 ||
    face <= 0 ||
    !Array.isArray(rates) ||
    rates.some((r) => !Number.isFinite(r) || r < 0 || r > 100) ||
    taxRate < 0 ||
    taxRate > 100 ||
    exitFee < 0
  ) {
    throw new Error('Nieprawidłowe parametry.');
  }
  const principal = units * face;
  let balance = principal;
  for (const rate of rates) {
    balance += ((capitalized ? balance : principal) * rate) / 100;
  }
  const interest = balance - principal;
  const fee = Math.min(interest, exitFee);
  return {
    principal,
    interest,
    fee,
    net: principal + (interest - fee) * (1 - taxRate / 100),
  };
}

export function bondScenario(units, face, annualRate, years, taxRate, exitFee) {
  if (
    units <= 0 ||
    face <= 0 ||
    years < 0 ||
    annualRate < 0 ||
    taxRate < 0 ||
    taxRate > 100 ||
    exitFee < 0
  ) {
    throw new Error('Nieprawidłowe parametry.');
  }
  const principal = units * face;
  const interest = principal * (Math.pow(1 + annualRate / 100, years) - 1);
  const fee = Math.min(interest, exitFee);
  return {
    principal,
    interest,
    fee,
    net: principal + (interest - fee) * (1 - taxRate / 100),
  };
}

export function realValue(amount, indexAtPayment, indexAtBase) {
  if (indexAtPayment <= 0 || indexAtBase <= 0) {
    throw new Error('Indeksy muszą być dodatnie.');
  }
  return (amount * indexAtBase) / indexAtPayment;
}

export function xirr(flows) {
  const grouped = new Map();
  for (const [day, amount] of flows) {
    if (!Number.isFinite(amount)) {
      continue;
    }
    grouped.set(day, (grouped.get(day) || 0) + amount);
  }
  const items = [...grouped.entries()]
    .filter(([, value]) => Math.abs(value) > 1e-12)
    .sort(([a], [b]) => a.localeCompare(b));
  if (items.length < 2) {
    return null;
  }

  const signs = items.map(([, v]) => v > 0);
  let changes = 0;
  for (let i = 1; i < signs.length; i += 1) {
    if (signs[i] !== signs[i - 1]) {
      changes += 1;
    }
  }
  if (changes === 0) {
    return null;
  }

  const startMs = Date.parse(`${items[0][0]}T00:00:00Z`);
  const years = items.map(([d]) => (Date.parse(`${d}T00:00:00Z`) - startMs) / (365 * 86400000));
  const values = items.map(([, v]) => v);

  if (changes === 1) {
    const npv = (rate) => {
      let sum = 0;
      for (let i = 0; i < values.length; i += 1) {
        sum += values[i] / Math.pow(1 + rate, years[i]);
      }
      return sum;
    };
    let lo = -0.999999;
    let hi = 1;
    let a = npv(lo);
    let b = npv(hi);
    let bracketed = false;
    for (let i = 0; i < 32; i += 1) {
      if (a * b <= 0) {
        bracketed = true;
        break;
      }
      hi = hi * 2 + 1;
      b = npv(hi);
    }
    if (!bracketed) {
      return null;
    }
    for (let i = 0; i < 120; i += 1) {
      const mid = (lo + hi) / 2;
      const m = npv(mid);
      if (Math.abs(m) < 1e-8) {
        return mid;
      }
      if (a * m > 0) {
        lo = mid;
        a = m;
      } else {
        hi = mid;
      }
    }
    return (lo + hi) / 2;
  }

  const npvLog = (logRate) => {
    const exponents = years.map((y) => -logRate * y);
    const scale = Math.max(...exponents);
    let sum = 0;
    for (let i = 0; i < values.length; i += 1) {
      sum += values[i] * Math.exp(exponents[i] - scale);
    }
    return sum;
  };

  const roots = [];
  let left = -100.0;
  let a = npvLog(left);
  for (let i = 1; i <= 4000; i += 1) {
    const right = -100.0 + i * 0.05;
    const b = npvLog(right);
    if (a === 0 || a * b < 0) {
      let lo = left;
      let hi = right;
      let flo = a;
      for (let j = 0; j < 80; j += 1) {
        const mid = (lo + hi) / 2;
        const fm = npvLog(mid);
        if (fm === 0) {
          lo = mid;
          hi = mid;
          break;
        }
        if (flo * fm > 0) {
          lo = mid;
          flo = fm;
        } else {
          hi = mid;
        }
      }
      const root = (lo + hi) / 2;
      if (!roots.length || Math.abs(root - roots[roots.length - 1]) > 1e-8) {
        roots.push(root);
      }
      if (roots.length > 1) {
        return null;
      }
    }
    left = right;
    a = b;
  }
  if (roots.length !== 1 || roots[0] < -35) {
    return null;
  }
  return Math.expm1(roots[0]);
}

export function wealthChart(components) {
  if (components.some((c) => c.value === null || c.value === undefined || c.value < 0)) {
    return null;
  }
  const positive = components.filter((c) => c.value > 0);
  const total = positive.reduce((acc, c) => acc + c.value, 0);
  if (!total) {
    return null;
  }

  // Sort by value descending for consistent coloring and legend order
  positive.sort((a, b) => b.value - a.value);

  const sides = { true: [], false: [] };
  const segments = [];
  let offset = 0;

  for (const c of positive) {
    const share = (c.value / total) * 100;
    const angle = ((offset + share / 2) * 2 * Math.PI) / 100 - Math.PI / 2;
    const right = Math.cos(angle) >= 0;
    const item = {
      component: c,
      share: share.toFixed(8),
      offset: (-offset).toFixed(8),
      anchor_x: Math.round((320 + 112 * Math.cos(angle)) * 100) / 100,
      anchor_y: Math.round((180 + 112 * Math.sin(angle)) * 100) / 100,
      elbow_x: right ? 445 : 195,
      line_x: right ? 465 : 175,
      text_x: right ? 471 : 169,
      align: right ? 'start' : 'end',
      right,
      ticker: c.ticker,
      name: c.name,
      value: c.value,
      share_pct: share,
    };
    sides[String(right)].push(item);
    segments.push(item);
    offset += share;
  }

  const maxSide = Math.max(sides.true.length, sides.false.length, 1);
  const height = Math.max(360, 48 * maxSide + 48);
  const center = Math.floor(height / 2);

  for (const key of ['true', 'false']) {
    const side = sides[key];
    side.sort((a, b) => a.anchor_y - b.anchor_y);
    for (let i = 0; i < side.length; i += 1) {
      side[i].anchor_y = Math.round((side[i].anchor_y + center - 180) * 100) / 100;
      side[i].label_y = Math.round((center + (i - (side.length - 1) / 2) * 44) * 100) / 100;
    }
  }

  for (const item of segments) {
    item.anchor_x = Number(item.anchor_x).toFixed(2);
    item.anchor_y = Number(item.anchor_y).toFixed(2);
    item.label_y = Number(item.label_y).toFixed(2);
    item.percent_y = (Number(item.label_y) + 16).toFixed(2);
  }

  return { segments, height, center, view_top: center - 125 };
}

export function computePortfolioMetrics(
  points,
  cashflows = [],
  finalValue = null,
  riskFreeRate = 0,
) {
  if (!Array.isArray(points) || !points.length) {
    return null;
  }
  const first = points[0];
  const last = points.at(-1);
  let peak = first.nav;
  let maxDrawdown = 0;
  for (const p of points) {
    if (p.nav > peak) {
      peak = p.nav;
    }
    if (peak > 0) {
      maxDrawdown = Math.min(maxDrawdown, p.nav / peak - 1);
    }
  }

  const days =
    (Date.parse(`${last.date}T00:00:00Z`) - Date.parse(`${first.date}T00:00:00Z`)) / 86400000;
  const returns = [];
  let totalIntervalDays = 0;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    const dt =
      (Date.parse(`${curr.date}T00:00:00Z`) - Date.parse(`${prev.date}T00:00:00Z`)) / 86400000;
    if (dt > 0 && prev.nav > 0 && Number.isFinite(curr.nav)) {
      returns.push(curr.nav / prev.nav - 1);
      totalIntervalDays += dt;
    }
  }

  const avgIntervalDays =
    returns.length > 0 && totalIntervalDays > 0 ? totalIntervalDays / returns.length : 0;
  const periodsPerYear = avgIntervalDays > 0 ? 365 / avgIntervalDays : 252;

  const mean = returns.length ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
  const volatility =
    returns.length > 1
      ? Math.sqrt(returns.reduce((sum, r) => sum + (r - mean) ** 2, 0) / (returns.length - 1)) *
        Math.sqrt(periodsPerYear)
      : null;

  const hasNegative = returns.some((r) => r < 0);
  const downsideDeviation = hasNegative
    ? Math.sqrt(returns.reduce((sum, r) => sum + Math.min(0, r) ** 2, 0) / returns.length) *
      Math.sqrt(periodsPerYear)
    : null;

  const annualized =
    days > 0 && first.nav > 0 && last.nav > 0 ? (last.nav / first.nav) ** (365 / days) - 1 : null;
  const mwr =
    finalValue !== null && cashflows.length ? xirr([...cashflows, [last.date, finalValue]]) : null;

  return {
    points,
    twr: points.length > 1 && first.nav > 0 ? last.nav / first.nav - 1 : null,
    cagr: days >= 365 ? annualized : null,
    max_drawdown: maxDrawdown,
    volatility,
    sharpe: volatility && annualized !== null ? (annualized - riskFreeRate) / volatility : null,
    sortino:
      downsideDeviation && annualized !== null
        ? (annualized - riskFreeRate) / downsideDeviation
        : null,
    xirr: mwr,
    risk_free_rate: riskFreeRate,
    periods_per_year: returns.length > 0 ? periodsPerYear : null,
  };
}

export function chartData(rows) {
  if (!rows.length) {
    return { points: [], path: '' };
  }
  const valid = rows.filter(([, v]) => v !== null && v !== undefined).map(([, v]) => v);
  if (!valid.length) {
    return { points: [], path: '' };
  }
  const low = Math.min(...valid);
  const high = Math.max(...valid);
  const startMs = Date.parse(`${rows[0][0]}T00:00:00Z`);
  const endMs = Date.parse(`${rows[rows.length - 1][0]}T00:00:00Z`);
  const spanMs = endMs - startMs;

  const points = [];
  const pathParts = [];
  let connected = false;

  for (const [isoDay, value] of rows) {
    if (value === null || value === undefined) {
      connected = false;
      continue;
    }
    const dayMs = Date.parse(`${isoDay}T00:00:00Z`);
    const x = spanMs === 0 ? 500 : 18 + (964 * (dayMs - startMs)) / spanMs;
    const y = high === low ? 104 : 190 - (172 * (value - low)) / (high - low);
    const rx = Math.round(x * 100) / 100;
    const ry = Math.round(y * 100) / 100;
    const [yy, mm, dd] = isoDay.split('-');
    points.push({
      x: rx,
      y: ry,
      date_time: `${dd}.${mm}.${yy}`,
      iso_date: isoDay,
      value,
    });
    pathParts.push(`${connected ? 'L' : 'M'}${rx} ${ry}`);
    connected = true;
  }

  return { points, path: pathParts.join(' ') };
}
