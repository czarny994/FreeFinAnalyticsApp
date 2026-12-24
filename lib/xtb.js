import crypto from 'node:crypto';
import ExcelJS from 'exceljs';

function cellToString(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if (val instanceof Date) return val.toISOString().slice(0, 10);
    if (val.result !== undefined) return String(val.result);
    if (val.text !== undefined) return String(val.text);
    if (Array.isArray(val.richText)) return val.richText.map((r) => r.text).join('');
  }
  return String(val).trim();
}

function cellToNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'object' && val.result !== undefined) return cellToNumber(val.result);
  const cleaned = String(val).replace(/\s+/g, '').replace(',', '.');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function detectAccountId(fileName, selectedAccount) {
  if (selectedAccount) return selectedAccount;
  const upper = String(fileName || '').toUpperCase();
  if (upper.startsWith('PLN_')) return 'demo-xtb';
  if (upper.startsWith('IKE_')) return 'xtb-ike';
  if (upper.startsWith('IKZE_')) return 'xtb-ikze';
  return 'demo-xtb';
}

export async function analyzeXtbBuffer(buffer, fileName, selectedAccount = '') {
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const warnings = [];
  const errors = [];
  const positions = [];
  const transactions = [];
  const unknownOperations = [];
  let cashBalancePln = null;
  let reportDate = new Date().toISOString().slice(0, 10);

  const openSheet = workbook.worksheets.find((ws) =>
    ws.name.toLowerCase().includes('open position')
  );
  const cashSheet = workbook.worksheets.find((ws) =>
    ws.name.toLowerCase().includes('cash operation')
  );

  if (!openSheet && !cashSheet) {
    warnings.push(
      'Nie znaleziono standardowych arkuszy XTB („Open Positions”, „Cash Operations”). Sprawdź strukturę pliku.'
    );
  }

  if (openSheet) {
    let headerIdx = -1;
    let headers = [];
    openSheet.eachRow((row, rowNumber) => {
      if (headerIdx !== -1) {
        const values = row.values;
        const getCol = (names) => {
          const idx = headers.findIndex((h) => names.some((n) => h.includes(n)));
          return idx >= 0 ? values[idx] : undefined;
        };
        const symbol = cellToString(getCol(['symbol', 'ticker']));
        if (!symbol || symbol.toLowerCase() === 'total') return;
        const volume = cellToNumber(getCol(['volume', 'ilość', 'ilosc'])) ?? 0;
        const currentPrice = cellToNumber(getCol(['market price', 'current price', 'cena'])) ?? 0;
        const openPrice = cellToNumber(getCol(['open price'])) ?? currentPrice;
        const profit = cellToNumber(getCol(['profit', 'wynik', 'p/l'])) ?? 0;
        const marketValue = cellToNumber(getCol(['market value', 'wartość', 'wartosc'])) ?? volume * currentPrice;
        const currency = cellToString(getCol(['currency', 'waluta'])) || 'PLN';
        positions.push({
          ticker: symbol,
          instrument: symbol,
          volume,
          current_price: currentPrice,
          open_price: openPrice,
          currency,
          market_value_pln: marketValue,
          net_profit_pln: profit,
          net_profit_pct: 0,
          as_of_date: reportDate,
        });
        return;
      }
      const rowStrings = (row.values || []).map((v) => cellToString(v).toLowerCase());
      if (rowStrings.some((s) => s === 'symbol' || s === 'ticker')) {
        headerIdx = rowNumber;
        headers = rowStrings;
      }
    });
  }

  if (cashSheet) {
    let headerIdx = -1;
    let headers = [];
    cashSheet.eachRow((row, rowNumber) => {
      if (headerIdx !== -1) {
        const values = row.values;
        const typeIdx = headers.findIndex((h) => h.includes('type') || h.includes('typ'));
        const amtIdx = headers.findIndex((h) => h.includes('amount') || h.includes('kwota'));
        const timeIdx = headers.findIndex((h) => h.includes('time') || h.includes('data'));
        const rawType = typeIdx >= 0 ? cellToString(values[typeIdx]) : '';
        const amount = amtIdx >= 0 ? cellToNumber(values[amtIdx]) : null;
        const timeStr = timeIdx >= 0 ? cellToString(values[timeIdx]) : '';
        if (!rawType) return;
        const lower = rawType.toLowerCase();
        const txDate = /^\d{4}-\d{2}-\d{2}/.test(timeStr) ? timeStr.slice(0, 10) : reportDate;
        if (lower.includes('deposit') || lower.includes('wpłat')) {
          transactions.push({ type: 'DEPOSIT', amount: amount ?? 0, transaction_date: txDate, currency: 'PLN' });
        } else if (lower.includes('withdraw') || lower.includes('wypłat')) {
          transactions.push({ type: 'WITHDRAWAL', amount: Math.abs(amount ?? 0), transaction_date: txDate, currency: 'PLN' });
        } else if (lower.includes('dividend') || lower.includes('dywid')) {
          transactions.push({ type: 'DIVIDEND', amount: amount ?? 0, tax: 0, transaction_date: txDate, currency: 'PLN' });
        } else if (lower.includes('balance') || lower.includes('saldo')) {
          if (amount !== null) cashBalancePln = amount;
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

  return {
    file_name: fileName,
    sha256,
    account_id: detectAccountId(fileName, selectedAccount),
    report_date: reportDate,
    transactions,
    position_snapshots: positions,
    unknown_operations: unknownOperations,
    account_cash_balance_pln: cashBalancePln,
    snapshot_complete: positions.length > 0 && cashBalancePln !== null,
    warnings,
    errors,
  };
}
