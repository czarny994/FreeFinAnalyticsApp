import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import { isValidISODate, nbpMidRate, nbpMidRatesForDates } from './nbp.js';
import { classifyTickers, etfVerdict } from './etf-classifier.js';

function cellToString(val) {
  if (val === null || val === undefined) {
    return '';
  }
  if (typeof val === 'object') {
    if (val instanceof Date) {
      return val.toISOString().slice(0, 10);
    }
    if (val.result !== undefined) {
      return String(val.result);
    }
    if (val.text !== undefined) {
      return String(val.text);
    }
    if (Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text).join('');
    }
  }
  return String(val).trim();
}

function cellToNumber(val) {
  if (val === null || val === undefined || val === '') {
    return null;
  }
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === 'object' && val.result !== undefined) {
    return cellToNumber(val.result);
  }
  const cleaned = String(val).replace(/\s+/g, '').replace(',', '.');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function cellToISODate(val) {
  if (val instanceof Date && Number.isFinite(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  const text = cellToString(val);
  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso && isValidISODate(iso[1])) {
    return iso[1];
  }
  const european = text.match(/\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/);
  if (european) {
    const parsed = `${european[3]}-${european[2].padStart(2, '0')}-${european[1].padStart(2, '0')}`;
    if (isValidISODate(parsed)) {
      return parsed;
    }
  }
  return '';
}

function detectAccountId(fileName, selectedAccount) {
  const upper = String(fileName || '').toUpperCase();
  if (upper.startsWith('PLN_')) {
    return 'xtb-pln';
  }
  if (selectedAccount) {
    return selectedAccount;
  }
  if (upper.startsWith('IKE_')) {
    return 'xtb-ike';
  }
  if (upper.startsWith('IKZE_')) {
    return 'xtb-ikze';
  }
  return 'demo-xtb';
}

function normalizedOperationType(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function classifyXtbCashOperation(value) {
  const type = normalizedOperationType(value);
  if (!type || type === 'total') {
    return 'ignore';
  }
  if (/\b(deposit|wplat\w*)\b/.test(type)) {
    return 'deposit';
  }
  if (/\b(withdraw\w*|wyplat\w*)\b/.test(type)) {
    return 'withdrawal';
  }
  if (/\b(dividend\w*|dywidend\w*)\b/.test(type)) {
    return 'dividend';
  }
  if (/\b(balance|saldo)\b/.test(type)) {
    return 'balance';
  }

  // These operations change cash or holdings inside the broker account. They
  // must not be interpreted as external portfolio cash flows for unitization.
  if (/\b(subaccount|internal|between accounts?)\b/.test(type) && /\btransfer\w*\b/.test(type)) {
    return 'internal';
  }
  if (
    /\b(stock|stocks|share|shares|etf|fractional|rights issue|purchase|sale|buy|sell)\b/.test(type)
  ) {
    return 'internal';
  }
  if (
    /\b(interest|odset\w*|tax|withholding|podatek|stamp duty|sec fee|fee|commission|oplat\w*)\b/.test(
      type,
    )
  ) {
    return 'internal';
  }
  return 'unknown';
}

export async function analyzeXtbBuffer(
  buffer,
  fileName,
  selectedAccount = '',
  baseCurrency = 'PLN',
  { etfCacheDir = null, fetchFn = fetch } = {},
) {
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const warnings = [];
  const errors = [];
  const positions = [];
  const transactions = [];
  const unknownOperations = [];
  const nonFlowOperations = [];
  let cashBalancePln = null;
  let reportDate = '';
  let cashBalanceDate = '';
  let cashOperationsHaveAmounts = false;
  let calculatedCashBalance = 0;
  const accountCurrency = String(baseCurrency || 'PLN')
    .trim()
    .toUpperCase();
  const supportedCurrencies = new Set(['PLN', 'EUR', 'USD', 'GBP', 'CHF', 'CZK', 'HUF']);
  if (!supportedCurrencies.has(accountCurrency)) {
    errors.push('Nieobsługiwana waluta bazowa rachunku.');
  }

  const openSheet = workbook.worksheets.find((ws) =>
    ws.name.toLowerCase().includes('open position'),
  );
  const cashSheet = workbook.worksheets.find((ws) =>
    ws.name.toLowerCase().includes('cash operation'),
  );

  for (const ws of workbook.worksheets) {
    ws.eachRow((row) => {
      const values = row.values || [];
      for (let i = 0; i < values.length - 1; i += 1) {
        const label = cellToString(values[i]).toLowerCase();
        if (label.includes('data as of report generated') || label.includes('date to (utc)')) {
          const date = cellToISODate(values[i + 1]);
          if (date && (!reportDate || date > reportDate)) {
            reportDate = date;
          }
        }
      }
    });
  }

  if (!openSheet && !cashSheet) {
    warnings.push(
      'Nie znaleziono standardowych arkuszy XTB („Open Positions”, „Cash Operations”). Sprawdź strukturę pliku.',
    );
  }

  if (openSheet) {
    let headerIdx = -1;
    let headers = [];
    openSheet.eachRow((row, rowNumber) => {
      if (headerIdx !== -1) {
        const values = row.values;
        const getCol = (names) => {
          const exactIdx = headers.findIndex((h) => typeof h === 'string' && names.includes(h));
          const idx =
            exactIdx >= 0
              ? exactIdx
              : headers.findIndex((h) => typeof h === 'string' && names.some((n) => h.includes(n)));
          return idx >= 0 ? values[idx] : undefined;
        };
        const symbol = cellToString(getCol(['symbol', 'ticker']));
        if (!symbol || symbol.toLowerCase() === 'total') {
          return;
        }
        const positionType = cellToString(getCol(['type', 'typ']));
        const volume = cellToNumber(getCol(['volume', 'ilość', 'ilosc'])) ?? 0;
        const currentPrice = cellToNumber(getCol(['market price', 'current price', 'cena'])) ?? 0;
        const openPrice = cellToNumber(getCol(['open price'])) ?? currentPrice;
        const profit = cellToNumber(getCol(['net profit', 'profit', 'wynik', 'p/l'])) ?? 0;
        const profitPct = cellToNumber(getCol(['net profit %', 'profit %', 'wynik %'])) ?? 0;
        const marketValue =
          cellToNumber(getCol(['market value', 'wartość', 'wartosc', 'value'])) ??
          volume * currentPrice;
        const currency = cellToString(getCol(['currency', 'waluta'])) || 'PLN';
        positions.push({
          ticker: symbol,
          instrument: symbol,
          volume,
          current_price: currentPrice || (volume ? marketValue / volume : 0),
          open_price: openPrice,
          currency,
          market_value_pln: marketValue,
          net_profit_pln: profit,
          net_profit_pct: profitPct,
          as_of_date: '',
          _summary_row: !positionType,
        });
        return;
      }
      const rowStrings = (row.values || []).map((v) => cellToString(v).toLowerCase());
      if (rowStrings.some((s) => s === 'symbol' || s === 'ticker')) {
        headerIdx = rowNumber;
        headers = rowStrings;
      }
    });
    const summarizedTickers = new Set(
      positions.filter((position) => position._summary_row).map((position) => position.ticker),
    );
    const selectedPositions = positions.filter(
      (position) => position._summary_row || !summarizedTickers.has(position.ticker),
    );
    positions.splice(0, positions.length, ...selectedPositions);
    for (const position of positions) {
      delete position._summary_row;
    }
  }

  if (cashSheet) {
    let headerIdx = -1;
    let headers = [];
    cashSheet.eachRow((row, rowNumber) => {
      if (headerIdx !== -1) {
        const values = row.values;
        const typeIdx = headers.findIndex(
          (h) => typeof h === 'string' && (h.includes('type') || h.includes('typ')),
        );
        const amtIdx = headers.findIndex(
          (h) => typeof h === 'string' && (h.includes('amount') || h.includes('kwota')),
        );
        const timeIdx = headers.findIndex(
          (h) => typeof h === 'string' && (h.includes('time') || h.includes('data')),
        );
        const tickerIdx = headers.findIndex(
          (h) =>
            typeof h === 'string' &&
            (h === 'ticker' || h === 'symbol' || h.includes('ticker') || h.includes('symbol')),
        );
        const instrumentIdx = headers.findIndex(
          (h) =>
            typeof h === 'string' &&
            (h === 'instrument' ||
              h.includes('instrument') ||
              h.includes('nazwa waloru') ||
              h === 'name'),
        );
        const rawType = typeIdx >= 0 ? cellToString(values[typeIdx]) : '';
        const amount = amtIdx >= 0 ? cellToNumber(values[amtIdx]) : null;
        const txDate = timeIdx >= 0 ? cellToISODate(values[timeIdx]) : '';
        const ticker = tickerIdx >= 0 ? cellToString(values[tickerIdx]) : '';
        const instrumentName = instrumentIdx >= 0 ? cellToString(values[instrumentIdx]) : '';
        if (!rawType) {
          return;
        }
        const operationClass = classifyXtbCashOperation(rawType);
        if (operationClass === 'ignore') {
          return;
        }
        if (amount !== null) {
          calculatedCashBalance += amount;
          cashOperationsHaveAmounts = true;
        }
        if (txDate && (!reportDate || txDate > reportDate)) {
          reportDate = txDate;
        }
        if (operationClass === 'deposit') {
          if (txDate && amount !== null) {
            transactions.push({
              type: 'DEPOSIT',
              amount,
              transaction_date: txDate,
              source_type: rawType,
              comment: cellToString(
                values[
                  headers.findIndex(
                    (h) => typeof h === 'string' && (h.includes('comment') || h.includes('uwagi')),
                  )
                ],
              ),
              currency: accountCurrency,
            });
          }
        } else if (operationClass === 'withdrawal') {
          if (txDate && amount !== null) {
            transactions.push({
              type: 'WITHDRAWAL',
              amount: Math.abs(amount),
              transaction_date: txDate,
              source_type: rawType,
              comment: cellToString(
                values[
                  headers.findIndex(
                    (h) => typeof h === 'string' && (h.includes('comment') || h.includes('uwagi')),
                  )
                ],
              ),
              currency: accountCurrency,
            });
          }
        } else if (operationClass === 'dividend') {
          if (txDate && amount !== null) {
            transactions.push({
              type: 'DIVIDEND',
              amount,
              tax: 0,
              transaction_date: txDate,
              currency: accountCurrency,
              ...(ticker ? { ticker } : {}),
              ...(instrumentName ? { instrument_name: instrumentName } : {}),
            });
          }
        } else if (operationClass === 'balance') {
          if (amount !== null) {
            if (txDate && (!cashBalanceDate || txDate >= cashBalanceDate)) {
              cashBalanceDate = txDate;
              cashBalancePln = amount;
            } else if (!txDate && !cashBalanceDate) {
              cashBalancePln = amount;
            }
          }
        } else if (operationClass === 'internal') {
          nonFlowOperations.push({ type: rawType, date: txDate });
        } else {
          unknownOperations.push({ type: rawType, amount, date: txDate });
        }
        return;
      }
      const rowStrings = (row.values || []).map((v) => cellToString(v).toLowerCase());
      if (rowStrings.some((s) => s === 'type' || s === 'typ')) {
        headerIdx = rowNumber;
        headers = rowStrings;
      }
    });
  }

  if (cashOperationsHaveAmounts) {
    cashBalancePln = calculatedCashBalance;
    warnings.push(
      'Saldo gotówkowe wyliczono jako sumę kwot z arkusza Cash Operations. Sprawdź podsumowanie przed zatwierdzeniem.',
    );
  }
  if (!reportDate) {
    errors.push('Nie udało się ustalić daty raportu z dat w arkuszu Cash Operations.');
  }
  if (cashBalanceDate && (!reportDate || cashBalanceDate > reportDate)) {
    reportDate = cashBalanceDate;
  }
  if (reportDate && reportDate > new Date().toISOString().slice(0, 10)) {
    errors.push('Data raportu nie może przypadać w przyszłości.');
  }
  for (const position of positions) {
    position.as_of_date = reportDate;
  }
  if (!openSheet && !cashSheet) {
    errors.push('Plik nie zawiera rozpoznawalnych arkuszy raportu XTB.');
  }

  let fx = { rate: 1, effective_date: reportDate, source: 'PLN' };
  if (reportDate && supportedCurrencies.has(accountCurrency) && accountCurrency !== 'PLN') {
    try {
      fx = await nbpMidRate(accountCurrency, reportDate);
    } catch (err) {
      errors.push(err.message);
    }
  }
  if (fx.effective_date && reportDate && fx.effective_date !== reportDate) {
    warnings.push(
      `Dla ${reportDate} użyto ostatniego dostępnego kursu NBP z ${fx.effective_date}.`,
    );
  }
  for (const position of positions) {
    position.market_value_pln = Math.round(position.market_value_pln * fx.rate * 100) / 100;
    position.net_profit_pln = Math.round(position.net_profit_pln * fx.rate * 100) / 100;
  }
  let transactionRates = new Map();
  if (accountCurrency === 'PLN') {
    transactionRates = new Map(
      transactions.map((tx) => [
        tx.transaction_date,
        { rate: 1, effective_date: tx.transaction_date },
      ]),
    );
  } else if (transactions.length && supportedCurrencies.has(accountCurrency)) {
    try {
      transactionRates = await nbpMidRatesForDates(
        accountCurrency,
        transactions.map((tx) => tx.transaction_date),
      );
    } catch (err) {
      errors.push(err.message);
    }
  }
  let usedPreviousTransactionRate = false;
  for (const tx of transactions) {
    const txFx = transactionRates.get(tx.transaction_date);
    if (!txFx) {
      continue;
    }
    if (txFx.effective_date !== tx.transaction_date) {
      usedPreviousTransactionRate = true;
    }
    tx.amount = Math.round(tx.amount * txFx.rate * 100) / 100;
    tx.tax = Math.round((tx.tax || 0) * txFx.rate * 100) / 100;
    tx.fx_rate = txFx.rate;
    tx.fx_effective_date = txFx.effective_date;
    tx.source_currency = tx.currency;
    tx.currency = 'PLN';
  }
  if (usedPreviousTransactionRate) {
    warnings.push('Dla operacji w dni bez notowania NBP użyto kursu z ostatniego dnia roboczego.');
  }
  if (cashBalancePln !== null) {
    cashBalancePln = Math.round(cashBalancePln * fx.rate * 100) / 100;
  }

  // Attach a persisted ETF/stock verdict to every position so later renders
  // do not depend on network access. Best-effort: failures fall back to the
  // deterministic ticker/name heuristics.
  if (positions.length) {
    const { verdicts } = await classifyTickers(
      positions.map((position) => position.ticker),
      { cacheDir: etfCacheDir, fetchFn },
    );
    for (const position of positions) {
      position.asset_class = etfVerdict(position.ticker, verdicts, position.instrument);
    }
  }

  return {
    file_name: fileName,
    sha256,
    account_id: detectAccountId(fileName, selectedAccount),
    report_date: reportDate,
    base_currency: accountCurrency,
    fx_rate: fx.rate,
    fx_effective_date: fx.effective_date,
    fx_source: fx.source,
    transactions,
    position_snapshots: positions,
    unknown_operations: unknownOperations,
    non_flow_operations: nonFlowOperations,
    account_cash_balance_pln: cashBalancePln,
    snapshot_complete: positions.length > 0 && cashBalancePln !== null && Boolean(reportDate),
    warnings,
    errors,
  };
}
