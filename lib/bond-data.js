import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';

const root = () =>
  path.resolve(process.env.ANALIZATOR_DATA_ROOT || path.join(process.cwd(), 'data'), 'bond-cache');
const cacheFile = (name) => path.join(root(), `${name}.json`);
function readCache(name) {
  try {
    const data = JSON.parse(fs.readFileSync(cacheFile(name), 'utf8'));
    return data.version === 1 ? data : null;
  } catch {
    return null;
  }
}
function writeCache(name, data) {
  fs.mkdirSync(root(), { recursive: true });
  const tmp = `${cacheFile(name)}.tmp-${process.pid}`;
  fs.writeFileSync(
    tmp,
    JSON.stringify({ version: 1, fetched_at: new Date().toISOString(), ...data }),
  );
  fs.renameSync(tmp, cacheFile(name));
}
const TYPE_MONTHS = { OTS: 3, ROR: 12, DOR: 24, TOS: 36, COI: 48, EDO: 120, ROS: 72, ROD: 144 };
const TYPE_URL = {
  OTS: 'obligacje-3-miesieczne-ots',
  ROR: 'obligacje-roczne-ror',
  DOR: 'obligacje-2-letnie-dor',
  TOS: 'obligacje-3-letnie-tos',
  COI: 'obligacje-4-letnie-coi',
  EDO: 'obligacje-10-letnie-edo',
  ROS: 'obligacje-6-letnie-ros',
  ROD: 'obligacje-12-letnie-rod',
};
const num = (value) =>
  Number(
    String(value || '')
      .replace(',', '.')
      .replace(/[^\d.-]/g, ''),
  );

// Official 1 Dec 2026 offer snapshot. Used only when networking is unavailable
// and no newer on-disk catalog exists; it is never mixed into a newer response.
const OFFLINE_OFFER = {
  OTS0327: ['OTS', 2, 0, 0],
  ROR1227: ['ROR', 4, 0, 0.5],
  DOR1228: ['DOR', 4.15, 0.15, 0.7],
  TOS1229: ['TOS', 4.4, 0, 1],
  COI1230: ['COI', 4.75, 1.5, 2],
  EDO1236: ['EDO', 5.35, 2, 3],
  ROS1232: ['ROS', 5, 2, 2],
  ROD1238: ['ROD', 5.6, 2.5, 3],
};
const VERIFIED_HISTORICAL = {
  EDO0436: ['EDO', '2026-04', 5.35, 2, 3],
  EDO1035: ['EDO', '2025-10', 6.0, 2, 3],
  COI1229: ['COI', '2025-12', 5.0, 1.5, 2],
  COI1029: ['COI', '2025-10', 5.5, 1.5, 2],
};
function verifiedHistoricalCatalog() {
  return Object.fromEntries(
    Object.entries(VERIFIED_HISTORICAL).map(([code, [type, issueMonth, first, margin, fee]]) => [
      code,
      {
        series_code: code,
        bond_type: type,
        issue_month: issueMonth,
        maturity_months: TYPE_MONTHS[type],
        first_period_rate: first,
        margin,
        early_redemption_fee: fee,
        nominal_value: 100,
        source: code.startsWith('EDO')
          ? 'https://www.obligacjeskarbowe.pl/listy-emisyjne/?id=' + code.toLowerCase()
          : 'https://www.obligacjeskarbowe.pl/listy-emisyjne/?id=' + code.toLowerCase(),
        exact_current_offer: false,
        verified_historical: true,
      },
    ]),
  );
}
function offlineOfferCatalog() {
  return Object.fromEntries(
    Object.entries(OFFLINE_OFFER).map(([code, [type, first, margin, fee]]) => {
      const months = TYPE_MONTHS[type];
      const month = Number(code.slice(3, 5));
      const year = 2000 + Number(code.slice(5, 7));
      const issue = new Date(Date.UTC(year, month - 1 - months, 1));
      return [
        code,
        {
          series_code: code,
          bond_type: type,
          issue_month: `${issue.getUTCFullYear()}-${String(issue.getUTCMonth() + 1).padStart(2, '0')}`,
          maturity_months: months,
          first_period_rate: first,
          margin,
          early_redemption_fee: fee,
          nominal_value: 100,
          source:
            'https://www.obligacjeskarbowe.pl/aktualnosci/z-dniem-1-grudnia-2026-r-rozpoczyna-sie-sprzedaz-obligacji',
          exact_current_offer: true,
          snapshot: true,
          fetched_at: '2026-11-24T00:00:00.000Z',
        },
      ];
    }),
  );
}
export async function refreshBondCatalog(fetchImpl = fetch, now = new Date()) {
  const cached = readCache('catalog');
  // A prior offline fallback is not a successful live refresh. Retry it even
  // when its cache timestamp is recent so production can recover immediately.
  if (
    cached &&
    cached.source !== 'official-offline-snapshot' &&
    Date.now() - Date.parse(cached.fetched_at) < 86400000
  ) {
    return cached.series;
  }
  const series = {};
  const errors = [];
  for (const [type, slug] of Object.entries(TYPE_URL)) {
    try {
      const response = await fetchImpl(`https://www.obligacjeskarbowe.pl/oferta/${slug}`, {
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const html = await response.text();
      const text = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;|&#160;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&oacute;/g, 'ó')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ');
      const code = text
        .match(new RegExp(`Seria\\s*\\|\\s*(${type}\\d{4})`, 'i'))?.[1]
        ?.toUpperCase();
      const rateText = text.match(/Oprocentowanie\s*\|\s*([\d,]+)\s*%/i)?.[1];
      const marginText = text.match(/marż(?:a|ę)\s*([\d,]+)\s*%/i)?.[1];
      const feeText = text.match(/Opłata za przedterminowy wykup\s*\|\s*([^|]{1,30})/i)?.[1];
      if (!code || !rateText) {
        throw new Error('Nie rozpoznano kodu serii lub oprocentowania na stronie emitenta.');
      }
      const fee =
        type === 'OTS' ? 0 : feeText && /gr/i.test(feeText) ? num(feeText) / 100 : num(feeText);
      const maturityMonths = TYPE_MONTHS[type];
      const mat = code.slice(3);
      const maturityMonth = Number(mat.slice(0, 2));
      const maturityYear = 2000 + Number(mat.slice(2));
      const issue = new Date(Date.UTC(maturityYear, maturityMonth - 1 - maturityMonths, 1));
      const issueMonth = `${issue.getUTCFullYear()}-${String(issue.getUTCMonth() + 1).padStart(2, '0')}`;
      series[code] = {
        series_code: code,
        bond_type: type,
        issue_month: issueMonth,
        maturity_months: maturityMonths,
        first_period_rate: num(rateText),
        margin: ['OTS', 'TOS'].includes(type) ? 0 : marginText ? num(marginText) : null,
        early_redemption_fee: Number.isFinite(fee) ? fee : null,
        nominal_value: 100,
        source: `https://www.obligacjeskarbowe.pl/oferta/${slug}`,
        exact_current_offer: true,
      };
    } catch (error) {
      errors.push(`${type}: ${error.message}`);
    }
  }
  const mergedSeries = Object.keys(series).length
    ? { ...verifiedHistoricalCatalog(), ...(cached?.series || {}), ...series }
    : { ...offlineOfferCatalog(), ...verifiedHistoricalCatalog(), ...(cached?.series || {}) };
  if (Object.keys(series).length) {
    writeCache('catalog', { series: mergedSeries, source: 'obligacjeskarbowe.pl', errors });
  }
  return mergedSeries;
}

export async function fetchBondSeriesParams(seriesCode, fetchImpl = fetch) {
  const code = String(seriesCode || '')
    .trim()
    .toUpperCase();
  if (!/^(OTS|ROR|DOR|TOS|COI|EDO|ROS|ROD)\d{4}$/.test(code)) {
    throw new Error('Niepoprawny kod serii obligacji.');
  }
  const cached = readCache('catalog')?.series || {};
  if (cached[code]) {
    return cached[code];
  }
  const verified = verifiedHistoricalCatalog()[code];
  if (verified) {
    writeCache('catalog', {
      series: { ...cached, ...verifiedHistoricalCatalog(), [code]: verified },
      source: 'official-issue-letter-catalog',
    });
    return verified;
  }
  const offline = offlineOfferCatalog();
  const url = `https://www.obligacjeskarbowe.pl/listy-emisyjne/?id=${code.toLowerCase()}`;
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(12000) });
  if (!response.ok) {
    throw new Error(`List emisyjny niedostępny (HTTP ${response.status}).`);
  }
  const html = await response.text();
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&oacute;/g, 'ó')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ');
  if (
    !new RegExp(`List emisyjny obligacji ${code}`, 'i').test(text) &&
    !new RegExp(`Seria\\s*\\|\\s*${code}`, 'i').test(text)
  ) {
    throw new Error(`Oficjalny katalog nie znalazł serii ${code}.`);
  }
  const type = code.slice(0, 3);
  const maturityMonths = TYPE_MONTHS[type];
  const firstRateText =
    text.match(
      /(?:pierwszym|pierwszym rocznym|pierwszym miesięcznym) okresie[\s\S]{0,180}?([\d]+[,.][\d]+)\s*%/i,
    )?.[1] || text.match(/Oprocentowanie\s*\|\s*([\d]+[,.][\d]+)\s*%/i)?.[1];
  const marginText =
    text.match(/marż(?:a|ę|y)[^\d]{0,50}([\d]+[,.][\d]+)\s*%/i)?.[1] ||
    text.match(/NBP\s*\+\s*([\d]+[,.][\d]+)\s*%/i)?.[1];
  const feeMatches = [
    ...text.matchAll(/(?:opłata|opłatę)[^\d]{0,80}(\d+[,.]?\d*)\s*(gr|zł|PLN)/gi),
  ];
  const feeMatch = feeMatches.at(-1);
  const parsedFee =
    type === 'OTS' ? 0 : feeMatch ? num(feeMatch[1]) / (/^gr$/i.test(feeMatch[2]) ? 100 : 1) : null;
  const maturityMonth = Number(code.slice(3, 5));
  const maturityYear = 2000 + Number(code.slice(5, 7));
  const issue = new Date(Date.UTC(maturityYear, maturityMonth - 1 - maturityMonths, 1));
  const result = {
    series_code: code,
    bond_type: type,
    issue_month: `${issue.getUTCFullYear()}-${String(issue.getUTCMonth() + 1).padStart(2, '0')}`,
    maturity_months: maturityMonths,
    first_period_rate: firstRateText ? num(firstRateText) : null,
    margin: ['OTS', 'TOS'].includes(type) ? 0 : marginText ? num(marginText) : null,
    early_redemption_fee: parsedFee,
    nominal_value: 100,
    source: url,
    fetched_at: new Date().toISOString(),
  };
  if (
    !Number.isFinite(result.first_period_rate) ||
    !Number.isFinite(result.margin) ||
    !Number.isFinite(result.early_redemption_fee)
  ) {
    throw new Error(
      `List emisyjny ${code} nie zawiera kompletu parametrów oprocentowania i opłaty.`,
    );
  }
  const all = { ...cached, [code]: result };
  writeCache('catalog', { series: all, source: 'obligacjeskarbowe.pl' });
  return result;
}

export async function refreshMacroRates(fetchImpl = fetch) {
  const cached = readCache('macro-rates');
  if (cached && Date.now() - Date.parse(cached.fetched_at) < 86400000) {
    return cached.rates;
  }
  const errors = [];
  const rates = [...(cached?.rates || [])];
  const providers = { ...(cached?.providers || {}) };
  const mergeRates = (incoming) => {
    const byDate = new Map(rates.map((item) => [item.date, { ...item }]));
    for (const item of incoming) {
      byDate.set(item.date, { ...(byDate.get(item.date) || {}), ...item });
    }
    rates.splice(
      0,
      rates.length,
      ...[...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
    );
  };
  const nbpRates = [];
  try {
    const headers = { accept: 'application/xml' };
    if (providers.nbp?.etag) {
      headers['if-none-match'] = providers.nbp.etag;
    }
    if (providers.nbp?.last_modified) {
      headers['if-modified-since'] = providers.nbp.last_modified;
    }
    const response = await fetchImpl(
      'https://static.nbp.pl/dane/stopy/stopy_procentowe_archiwum.xml',
      { headers, signal: AbortSignal.timeout(10000) },
    );
    if (response.status === 304) {
      providers.nbp = { ...providers.nbp, checked_at: new Date().toISOString() };
    } else {
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const body = await response.text();
      for (const item of body.matchAll(
        /<pozycje\b[^>]*obowiazuje_od=["'](\d{4}-\d{2}-\d{2})["'][^>]*>([\s\S]*?)<\/pozycje>/gi,
      )) {
        const referenceRate = item[2].match(
          /<pozycja\b(?=[^>]*\bid=["']ref["'])[^>]*oprocentowanie=["']([\d,.-]+)["'][^>]*\/?\s*>/i,
        )?.[1];
        if (referenceRate) {
          nbpRates.push({ date: item[1], nbp_reference_rate: num(referenceRate) });
        }
      }
      if (!nbpRates.length) {
        throw new Error('Nie rozpoznano archiwum XML stóp referencyjnych NBP.');
      }
      mergeRates(nbpRates);
      providers.nbp = {
        etag: response.headers?.get?.('etag') || null,
        last_modified: response.headers?.get?.('last-modified') || null,
        checked_at: new Date().toISOString(),
      };
    }
  } catch (error) {
    errors.push(`NBP: ${error.message}`);
  }
  try {
    const pageUrl =
      'https://publikacje.new.stat.gov.pl/portal-publikacje/miesieczne-wskazniki-cen-towarow-i-uslug-konsumpcyjnych-od-1982-r';
    const page = await fetchImpl(pageUrl, { signal: AbortSignal.timeout(12000) });
    if (!page.ok) {
      throw new Error(`strona publikacji HTTP ${page.status}`);
    }
    const html = await page.text();
    // GUS currently exposes the actual XLSX through a tokenized /file/.../download
    // endpoint. The anchor text names the XLSX, while href itself has no extension.
    const anchors = [...html.matchAll(/<a\b([^>]*)href=["']([^"']+)["']([^>]*)>([\s\S]*?)<\/a>/gi)];
    const xlsxAnchor = anchors.find((match) => {
      const anchorText = `${match[1]} ${match[2]} ${match[3]} ${match[4]}`
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&');
      return (
        /\bxlsx\b/i.test(anchorText) &&
        /miesięczne wskaźniki cen|miesieczne_wskazniki_cen_towarow_i_uslug_konsumpcyjnych/i.test(
          anchorText,
        )
      );
    });
    const xlsxUrl = xlsxAnchor ? new URL(xlsxAnchor[2].replace(/&amp;/g, '&'), pageUrl).href : null;
    if (!xlsxUrl) {
      throw new Error('nie znaleziono oficjalnej miesięcznej tablicy XLSX');
    }
    // GUS publishes a new complete workbook periodically. The page is checked
    // daily, but an unchanged workbook URL means the cached CPI rows are still
    // current, so skip downloading and parsing the same file again.
    if (
      providers.gus?.file_url === xlsxUrl &&
      rates.some((item) => Number.isFinite(item.cpi_yoy))
    ) {
      providers.gus = { ...providers.gus, checked_at: new Date().toISOString() };
    } else {
      const file = await fetchImpl(xlsxUrl, { signal: AbortSignal.timeout(20000) });
      if (!file.ok) {
        throw new Error(`tablica XLSX HTTP ${file.status}`);
      }
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(Buffer.from(await file.arrayBuffer()));
      const monthNames = {
        styczeń: 1,
        stycznia: 1,
        luty: 2,
        lutego: 2,
        marzec: 3,
        marca: 3,
        kwiecień: 4,
        kwietnia: 4,
        maj: 5,
        maja: 5,
        czerwiec: 6,
        czerwca: 6,
        lipiec: 7,
        lipca: 7,
        sierpień: 8,
        sierpnia: 8,
        wrzesień: 9,
        września: 9,
        październik: 10,
        października: 10,
        listopad: 11,
        listopada: 11,
        grudzień: 12,
        grudnia: 12,
      };
      const cpiRates = [];
      for (const sheet of workbook.worksheets) {
        let headerRow = 0;
        let cpiColumn = 0;
        let yearColumn = 0;
        let monthColumn = 0;
        let presentationColumn = 0;
        sheet.eachRow((row, rowNumber) => {
          if (headerRow) {
            return;
          }
          const headers = row.values.map((value) =>
            String(value?.text || value || '')
              .trim()
              .toLocaleLowerCase('pl-PL'),
          );
          const valueColumn = headers.findIndex((value) => /^(wartość|wartosc)$/.test(value));
          const yCol = headers.findIndex((value) => value === 'rok');
          const mCol = headers.findIndex((value) => value === 'miesiąc' || value === 'miesiac');
          const pCol = headers.findIndex((value) =>
            /sposób prezentacji|sposob prezentacji/.test(value),
          );
          if (valueColumn >= 0 && yCol >= 0 && mCol >= 0 && pCol >= 0) {
            headerRow = rowNumber;
            cpiColumn = valueColumn;
            yearColumn = yCol;
            monthColumn = mCol;
            presentationColumn = pCol;
            return;
          }
          // Compatibility with older GUS sheets where the YoY measure itself
          // was a column header and rows contained a date/month.
          row.eachCell((cell, col) => {
            if (
              /analogiczny miesiąc poprzedniego roku/i.test(String(cell.text || cell.value || ''))
            ) {
              headerRow = rowNumber;
              cpiColumn = col;
            }
          });
        });
        if (!headerRow) {
          continue;
        }
        for (let rowNumber = headerRow + 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
          const row = sheet.getRow(rowNumber);
          if (yearColumn && monthColumn && presentationColumn) {
            const presentation = String(
              row.getCell(presentationColumn).text || row.getCell(presentationColumn).value || '',
            ).toLocaleLowerCase('pl-PL');
            if (!/analogiczny miesiąc poprzedniego roku\s*=\s*100/i.test(presentation)) {
              continue;
            }
            const year = Number(row.getCell(yearColumn).value);
            const month = Number(row.getCell(monthColumn).value);
            const indexValue = num(row.getCell(cpiColumn).text || row.getCell(cpiColumn).value);
            if (
              year &&
              month >= 1 &&
              month <= 12 &&
              Number.isFinite(indexValue) &&
              indexValue >= 50 &&
              indexValue <= 300
            ) {
              // The GUS table is monthly. Mid-month is the established effective
              // date in this app; valuation selects only observations before reset.
              const observationDate = new Date(Date.UTC(year, month - 1, 15));
              cpiRates.push({
                date: observationDate.toISOString().slice(0, 10),
                cpi_yoy: Math.round((indexValue - 100) * 100) / 100,
              });
            }
            continue;
          }
          const cells = row.values
            .slice(1)
            .map((value) => String(value?.text || value || '').trim());
          const joined = cells.join(' ');
          const year = Number(joined.match(/\b(?:19|20)\d{2}\b/)?.[0]);
          if (!year) {
            continue;
          }
          let month = null;
          const dateMatch = joined.match(/\b(?:19|20)\d{2}[-/.](0?[1-9]|1[0-2])\b/);
          if (dateMatch) {
            month = Number(dateMatch[1]);
          }
          if (!month) {
            for (const [name, value] of Object.entries(monthNames)) {
              if (new RegExp(`\\b${name}\\b`, 'i').test(joined)) {
                month = value;
                break;
              }
            }
          }
          if (!month) {
            const candidates = cells
              .map((value) => Number(value.replace(',', '.')))
              .filter((value) => Number.isInteger(value) && value >= 1 && value <= 12);
            month = candidates[0] || null;
          }
          const indexValue = num(row.getCell(cpiColumn).text || row.getCell(cpiColumn).value);
          if (month && Number.isFinite(indexValue) && indexValue >= 50 && indexValue <= 300) {
            const publicationDate = new Date(Date.UTC(year, month, 15));
            cpiRates.push({
              date: publicationDate.toISOString().slice(0, 10),
              cpi_yoy: Math.round((indexValue - 100) * 100) / 100,
            });
          }
        }
      }
      if (!cpiRates.length) {
        throw new Error(
          'nie rozpoznano miesięcznych wskaźników „analogiczny miesiąc poprzedniego roku = 100”',
        );
      }
      mergeRates(cpiRates);
      providers.gus = { file_url: xlsxUrl, checked_at: new Date().toISOString() };
    }
  } catch (error) {
    errors.push(`GUS: ${error.message}`);
  }
  const sources = [
    ...(rates.some((item) => Number.isFinite(item.nbp_reference_rate)) ? ['NBP'] : []),
    ...(rates.some((item) => Number.isFinite(item.cpi_yoy)) ? ['GUS'] : []),
  ];
  if (rates.length) {
    writeCache('macro-rates', { rates, errors, sources, providers });
  }
  return rates;
}

export function getCatalogCache() {
  return readCache('catalog');
}
export function getMacroCache() {
  return readCache('macro-rates');
}
