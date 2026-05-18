const path = require('path');
const ExcelJS = require('exceljs');
const { normalizePhone, isValidPhone } = require('./phone');

const nameHeaders = ['nama', 'name', 'nama lengkap', 'pelanggan', 'customer'];
const phoneHeaders = [
  'nomor',
  'no hp',
  'no handphone',
  'nomor hp',
  'nomor whatsapp',
  'whatsapp',
  'wa',
  'phone',
  'telepon',
  'telephone',
  'hp'
];
const consentHeaders = ['izin', 'consent', 'opt in', 'opt_in', 'status izin', 'status_izin'];
const groupHeaders = ['grup', 'group', 'group_name', 'nama grup', 'group name', 'kelompok', 'segment', 'segmen'];
const fallbackHeaders = {
  1: 'Kolom A',
  2: 'Kolom B',
  3: 'Nama',
  4: 'Kolom D',
  5: 'Nomor WhatsApp',
  6: 'Kolom F',
  7: 'Kolom G',
  8: 'Kolom H'
};

function normalizeHeader(value) {
  return stringifyCell(value)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function stringifyCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if (value.text) return String(value.text);
    if (value.result !== undefined) return String(value.result);
    if (value.richText) return value.richText.map((part) => part.text || '').join('');
    if (value.hyperlink) return String(value.hyperlink);
  }
  return String(value);
}

function pick(row, normalizedKeys) {
  for (const key of normalizedKeys) {
    if (row.normalized[key]) return row.normalized[key];
  }
  return '';
}

function hasKnownHeader(headers, knownHeaders) {
  return Object.values(headers).some((header) => knownHeaders.includes(header.normalized));
}

function columnLabel(columnNumber) {
  let label = '';
  let number = columnNumber;

  while (number > 0) {
    const remainder = (number - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    number = Math.floor((number - 1) / 26);
  }

  return label;
}

function buildHeaderModeRow(excelRow, headers) {
  const row = { original: {}, normalized: {} };

  excelRow.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
    const header = headers[columnNumber];
    if (!header) return;
    const value = stringifyCell(cell.value).trim();
    row.original[header.raw] = value;
    row.normalized[header.normalized] = value;
  });

  return row;
}

function buildNoHeaderRow(excelRow) {
  const row = { original: {}, normalized: {} };
  const maxColumn = Math.max(excelRow.cellCount, 5);

  for (let columnNumber = 1; columnNumber <= maxColumn; columnNumber += 1) {
    const header = fallbackHeaders[columnNumber] || `Kolom ${columnLabel(columnNumber)}`;
    const value = stringifyCell(excelRow.getCell(columnNumber).value).trim();
    row.original[header] = value;
    row.normalized[normalizeHeader(header)] = value;
  }

  return row;
}

function parseConsent(value, fallback) {
  const normalized = String(value || '').trim().toLowerCase();
  if (!normalized) return fallback;

  if (['ya', 'yes', 'y', 'true', '1', 'setuju', 'opted_in', 'opt in', 'izin'].includes(normalized)) {
    return 'opted_in';
  }

  if (['blokir', 'blocked', 'block', 'no', 'tidak', 'false', '0', 'unsubscribe', 'stop'].includes(normalized)) {
    return 'blocked';
  }

  return fallback;
}

function normalizeGroup(value, fallback = 'Grup 1') {
  const group = String(value || '').trim();
  return group || fallback;
}

function extensionOf(filePath) {
  return path.extname(filePath).toLowerCase();
}

async function readWorkbook(filePath) {
  const workbook = new ExcelJS.Workbook();
  const extension = extensionOf(filePath);

  if (extension === '.csv') {
    const worksheet = await workbook.csv.readFile(filePath);
    return { workbook, worksheet };
  }

  await workbook.xlsx.readFile(filePath);
  return { workbook, worksheet: workbook.worksheets[0] };
}

async function readContactsFromExcel(filePath, defaultConsent = 'pending', defaultGroup = 'Grup 1') {
  const { worksheet } = await readWorkbook(filePath);
  if (!worksheet) {
    return { contacts: [], skipped: [{ row: 0, reason: 'Sheet tidak ditemukan.' }] };
  }

  const headers = {};
  const firstRow = worksheet.getRow(1);
  firstRow.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
    const raw = stringifyCell(cell.value).trim();
    if (raw) {
      headers[columnNumber] = {
        raw,
        normalized: normalizeHeader(raw)
      };
    }
  });
  const hasNameHeader = hasKnownHeader(headers, nameHeaders);
  const hasPhoneHeader = hasKnownHeader(headers, phoneHeaders);
  const useHeaderMode = hasNameHeader && hasPhoneHeader;
  const firstDataRow = useHeaderMode ? 2 : 1;

  const contacts = [];
  const skipped = [];

  for (let rowNumber = firstDataRow; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const excelRow = worksheet.getRow(rowNumber);
    const row = useHeaderMode ? buildHeaderModeRow(excelRow, headers) : buildNoHeaderRow(excelRow);

    const hasValue = Object.values(row.original).some((value) => String(value || '').trim());
    if (!hasValue) continue;

    const nama = pick(row, nameHeaders);
    const nomorRaw = pick(row, phoneHeaders);
    const nomor = normalizePhone(nomorRaw);

    if (!nama || !nomor || !isValidPhone(nomor)) {
      skipped.push({
        row: rowNumber,
        reason: 'Kolom Nama atau Nomor WhatsApp kosong/tidak valid.',
        data: row.original
      });
      continue;
    }

    const consent = parseConsent(pick(row, consentHeaders), defaultConsent);
    const groupName = normalizeGroup(pick(row, groupHeaders), defaultGroup);
    contacts.push({
      nama,
      nomor,
      group_name: groupName,
      consent_status: consent,
      notes: '',
      extra_json: JSON.stringify(row.original)
    });
  }

  return { contacts, skipped };
}

module.exports = {
  readContactsFromExcel,
  normalizeHeader,
  normalizeGroup
};
