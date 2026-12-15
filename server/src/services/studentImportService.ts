import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import {
  FeeFrequency,
  FeeType,
  Gender,
  Prisma,
  StudentStatus,
  StudentType,
} from '@prisma/client';
import * as XLSX from 'xlsx';
import { computeFeeLedger, roundMoney } from './feeCalculator.js';
import { normalizeEmailAddress } from './emailOtpService.js';
import { nextStudentCode } from './sequenceService.js';
import { formatStudentReference } from '../utils/studentReference.js';
import {
  normalizeRollNumber,
  resolveStudentFullName,
  validateOptionalMobile,
  validateRequiredAddress,
  validateRequiredDob,
  validateRequiredMobile,
  validateRequiredName,
  validateRequiredRollNumber,
} from '../utils/studentValidation.js';

export type SupportedSpreadsheetFormat = 'XLSX' | 'XLS' | 'CSV';

export class SpreadsheetValidationError extends Error {
  statusCode: number;
  details?: Record<string, unknown>;

  constructor(message: string, statusCode = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = 'SpreadsheetValidationError';
    this.statusCode = statusCode;
    this.details = details;
  }
}

export const BATCH_TEMPLATE_COLUMNS = [
  'Student Name',
  "Father's Name",
  'Surname',
  'Roll Number',
  'Mobile Number',
  'Alternate Mobile Number',
  'Date of Birth (DOB)',
  'Gender',
  'Address',
  'Student Type',
  'Email',
] as const;

export const REMOVED_FINANCIAL_COLUMN_TOKENS = new Set([
  'total course fees',
  'total fees',
  'totalcoursefees',
  'approved discount',
  'discount',
  'initial payment received',
  'initial payment',
  'initialpayment',
  'payment mode',
  'payment mode cash online',
  'paymentmode',
]);

export interface LockedBatchContext {
  id: string;
  code: string;
  name: string;
  timing: string;
  capacity: number;
  branchId: string;
  courseId: string | null;
  classId: string | null;
  academicYearId: string | null;
  isActive: boolean;
  isArchived: boolean;
  deletedAt?: Date | null;
  defaultFee: unknown;
  branch: { id: string; code: string; name: string; isActive?: boolean; isArchived?: boolean };
  course?: { id: string; code: string; name: string; defaultFee: unknown } | null;
  academicClass?: { id: string; name: string; level: string | null } | null;
  academicYear?: { id: string; name: string } | null;
}

export interface BatchImportPreviewRow {
  rowNumber: number;
  firstName: string;
  fatherName: string;
  surname: string;
  fullName: string;
  rollNumber: string;
  mobile: string;
  alternateMobile?: string;
  dob: string;
  gender: Gender | '';
  address: string;
  studentType: StudentType | '';
  email?: string;
  branchName?: string;
  courseName?: string;
  className?: string;
  batchName?: string;
  studentReference: string;
  isValid: boolean;
  isDuplicate: boolean;
  duplicateReason?: string;
  errors: string[];
}

export interface BatchImportPreviewResult {
  fileName: string;
  detectedFormat: SupportedSpreadsheetFormat;
  batch: {
    id: string;
    code: string;
    name: string;
    branchId: string;
    branchName: string;
    courseName?: string;
    className?: string;
    academicYearName?: string;
    capacity: number;
    enrolledCount: number;
    remainingCapacity: number;
  };
  totalRows: number;
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  importableCount: number;
  capacityExceeded: boolean;
  capacityMessage?: string;
  rows: BatchImportPreviewRow[];
}

export interface ValidatedBatchCommitRow {
  rowNumber: number;
  firstName: string;
  fatherName: string;
  surname: string;
  rollNumber: string;
  mobile: string;
  alternateMobile?: string;
  dob: string;
  gender: Gender;
  address: string;
  studentType: StudentType;
  email?: string;
  branchName?: string;
  courseName?: string;
  className?: string;
  batchName?: string;
}

const MAX_SPREADSHEET_BYTES = 10 * 1024 * 1024;
const MAX_IMPORT_ROWS = 2000;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Injects native Excel Data Validation dropdowns into Sheet 1 (`xl/worksheets/sheet1.xml`)
 * inside a SheetJS-generated `.xlsx` ZIP buffer without altering any other entries.
 */
function injectXlsxDataValidations(xlsxBuf: Buffer): Buffer {
  try {
    let eocdOffset = -1;
    for (let i = xlsxBuf.length - 22; i >= Math.max(0, xlsxBuf.length - 65557); i--) {
      if (xlsxBuf.readUInt32LE(i) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) return xlsxBuf;

    const totalEntries = xlsxBuf.readUInt16LE(eocdOffset + 10);
    const cdOffset = xlsxBuf.readUInt32LE(eocdOffset + 16);

    interface ZipEntry {
      nameBuf: Buffer;
      name: string;
      method: number;
      flags: number;
      time: number;
      date: number;
      crc: number;
      compSize: number;
      uncompSize: number;
      extraLocal: Buffer;
      extraCentral: Buffer;
      comment: Buffer;
      compData: Buffer;
    }

    const entries: ZipEntry[] = [];
    let ptr = cdOffset;
    for (let idx = 0; idx < totalEntries; idx++) {
      if (xlsxBuf.readUInt32LE(ptr) !== 0x02014b50) return xlsxBuf;
      const flags = xlsxBuf.readUInt16LE(ptr + 8);
      const method = xlsxBuf.readUInt16LE(ptr + 10);
      const time = xlsxBuf.readUInt16LE(ptr + 12);
      const date = xlsxBuf.readUInt16LE(ptr + 14);
      const crc = xlsxBuf.readUInt32LE(ptr + 16);
      const compSize = xlsxBuf.readUInt32LE(ptr + 20);
      const uncompSize = xlsxBuf.readUInt32LE(ptr + 24);
      const nameLen = xlsxBuf.readUInt16LE(ptr + 28);
      const extraLen = xlsxBuf.readUInt16LE(ptr + 30);
      const commentLen = xlsxBuf.readUInt16LE(ptr + 32);
      const localHeaderOffset = xlsxBuf.readUInt32LE(ptr + 42);

      const nameBuf = xlsxBuf.subarray(ptr + 46, ptr + 46 + nameLen);
      const name = nameBuf.toString('utf8');
      const extraCentral = xlsxBuf.subarray(ptr + 46 + nameLen, ptr + 46 + nameLen + extraLen);
      const comment = xlsxBuf.subarray(
        ptr + 46 + nameLen + extraLen,
        ptr + 46 + nameLen + extraLen + commentLen
      );
      ptr += 46 + nameLen + extraLen + commentLen;

      if (xlsxBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) return xlsxBuf;
      const localNameLen = xlsxBuf.readUInt16LE(localHeaderOffset + 26);
      const localExtraLen = xlsxBuf.readUInt16LE(localHeaderOffset + 28);
      const extraLocal = xlsxBuf.subarray(
        localHeaderOffset + 30 + localNameLen,
        localHeaderOffset + 30 + localNameLen + localExtraLen
      );
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const compData = xlsxBuf.subarray(dataStart, dataStart + compSize);

      entries.push({
        nameBuf,
        name,
        method,
        flags: flags & ~0x0008,
        time,
        date,
        crc,
        compSize,
        uncompSize,
        extraLocal,
        extraCentral,
        comment,
        compData,
      });
    }

    const sheetEntry = entries.find((e) => e.name === 'xl/worksheets/sheet1.xml');
    if (!sheetEntry) return xlsxBuf;

    const rawXml =
      sheetEntry.method === 8
        ? inflateRawSync(sheetEntry.compData).toString('utf8')
        : sheetEntry.method === 0
        ? sheetEntry.compData.toString('utf8')
        : null;
    if (!rawXml || !rawXml.includes('</worksheet>') || rawXml.includes('<dataValidations')) {
      return xlsxBuf;
    }

    const dataValidationsXml =
      '<dataValidations count="2">' +
      '<dataValidation type="list" allowBlank="0" showInputMessage="1" showErrorMessage="1" sqref="H2:H2001"><formula1>"MALE,FEMALE,OTHER"</formula1></dataValidation>' +
      '<dataValidation type="list" allowBlank="0" showInputMessage="1" showErrorMessage="1" sqref="J2:J2001"><formula1>"HOSTELLER,TRAVELLING"</formula1></dataValidation>' +
      '</dataValidations>';

    const updatedXml = rawXml.replace('</worksheet>', `${dataValidationsXml}</worksheet>`);
    const xmlBuf = Buffer.from(updatedXml, 'utf8');
    sheetEntry.method = 8;
    sheetEntry.compData = deflateRawSync(xmlBuf);
    sheetEntry.crc = crc32(xmlBuf);
    sheetEntry.uncompSize = xmlBuf.length;
    sheetEntry.compSize = sheetEntry.compData.length;

    const localChunks: Buffer[] = [];
    const centralChunks: Buffer[] = [];
    let offset = 0;

    for (const entry of entries) {
      const localHdr = Buffer.alloc(30);
      localHdr.writeUInt32LE(0x04034b50, 0);
      localHdr.writeUInt16LE(20, 4);
      localHdr.writeUInt16LE(entry.flags, 6);
      localHdr.writeUInt16LE(entry.method, 8);
      localHdr.writeUInt16LE(entry.time, 10);
      localHdr.writeUInt16LE(entry.date, 12);
      localHdr.writeUInt32LE(entry.crc, 14);
      localHdr.writeUInt32LE(entry.compSize, 18);
      localHdr.writeUInt32LE(entry.uncompSize, 22);
      localHdr.writeUInt16LE(entry.nameBuf.length, 26);
      localHdr.writeUInt16LE(entry.extraLocal.length, 28);

      localChunks.push(localHdr, entry.nameBuf, entry.extraLocal, entry.compData);

      const centralHdr = Buffer.alloc(46);
      centralHdr.writeUInt32LE(0x02014b50, 0);
      centralHdr.writeUInt16LE(20, 4);
      centralHdr.writeUInt16LE(20, 6);
      centralHdr.writeUInt16LE(entry.flags, 8);
      centralHdr.writeUInt16LE(entry.method, 10);
      centralHdr.writeUInt16LE(entry.time, 12);
      centralHdr.writeUInt16LE(entry.date, 14);
      centralHdr.writeUInt32LE(entry.crc, 16);
      centralHdr.writeUInt32LE(entry.compSize, 20);
      centralHdr.writeUInt32LE(entry.uncompSize, 24);
      centralHdr.writeUInt16LE(entry.nameBuf.length, 28);
      centralHdr.writeUInt16LE(entry.extraCentral.length, 30);
      centralHdr.writeUInt16LE(entry.comment.length, 32);
      centralHdr.writeUInt16LE(0, 34);
      centralHdr.writeUInt16LE(0, 36);
      centralHdr.writeUInt32LE(0, 38);
      centralHdr.writeUInt32LE(offset, 42);

      centralChunks.push(centralHdr, entry.nameBuf, entry.extraCentral, entry.comment);
      offset += localHdr.length + entry.nameBuf.length + entry.extraLocal.length + entry.compData.length;
    }

    const centralBuf = Buffer.concat(centralChunks);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localChunks, centralBuf, eocd]);
  } catch {
    return xlsxBuf;
  }
}

export function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeCsvRows(headers: readonly string[], rows: readonly unknown[][]): Buffer {
  const lines: string[] = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  // Prepend UTF-8 BOM so Microsoft Excel preserves Gujarati/Hindi/Unicode characters automatically
  return Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
}

/**
 * RFC-4180 compliant state-machine CSV parser supporting UTF-8 BOM, quoted commas,
 * embedded newlines, escaped double quotes (`""`), and malformed-quote detection.
 */
export function parseCsvRfc4180(rawInput: string): {
  headers: string[];
  rows: Array<{ rowNumber: number; values: string[] }>;
} {
  const text = rawInput.startsWith('\uFEFF') ? rawInput.slice(1) : rawInput;
  if (!text.trim()) {
    throw new SpreadsheetValidationError('Uploaded CSV file is empty');
  }

  const parsedRows: Array<{ startLine: number; fields: string[] }> = [];
  let fields: string[] = [];
  let current = '';
  let inQuotes = false;
  let fieldStarted = false;
  let line = 1;
  let rowStartLine = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        const next = text[i + 1];
        if (next === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
          // Next char must be delimiter, CR/LF, or EOF
          if (next !== undefined && next !== ',' && next !== '\r' && next !== '\n') {
            throw new SpreadsheetValidationError(
              `Malformed CSV near row ${rowStartLine}: unexpected character after closing quote`
            );
          }
        }
      } else {
        if (ch === '\r') {
          if (text[i + 1] === '\n') i++;
          current += '\n';
          line++;
        } else {
          if (ch === '\n') line++;
          current += ch;
        }
      }
      continue;
    }

    if (ch === '"') {
      if (fieldStarted && current.length > 0) {
        throw new SpreadsheetValidationError(
          `Malformed CSV near row ${rowStartLine}: unescaped quotation mark inside unquoted value`
        );
      }
      inQuotes = true;
      fieldStarted = true;
    } else if (ch === ',') {
      fields.push(current);
      current = '';
      fieldStarted = false;
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      fields.push(current);
      parsedRows.push({ startLine: rowStartLine, fields });
      fields = [];
      current = '';
      fieldStarted = false;
      line++;
      rowStartLine = line;
    } else {
      current += ch;
      fieldStarted = true;
    }
  }

  if (inQuotes) {
    throw new SpreadsheetValidationError(
      `Malformed CSV near row ${rowStartLine}: unclosed quotation mark`
    );
  }

  if (fieldStarted || fields.length > 0) {
    fields.push(current);
    parsedRows.push({ startLine: rowStartLine, fields });
  }

  const nonEmptyHeaderIdx = parsedRows.findIndex((r) => r.fields.some((c) => c.trim() !== ''));
  if (nonEmptyHeaderIdx < 0) {
    throw new SpreadsheetValidationError('Uploaded CSV file has no header row');
  }

  const headers = parsedRows[nonEmptyHeaderIdx].fields.map((h) => h.trim());
  const dataRows: Array<{ rowNumber: number; values: string[] }> = [];

  for (let i = nonEmptyHeaderIdx + 1; i < parsedRows.length; i++) {
    const entry = parsedRows[i];
    if (entry.fields.every((c) => c.trim() === '')) continue;
    dataRows.push({ rowNumber: entry.startLine, values: entry.fields });
  }

  return { headers, rows: dataRows };
}

export function detectAndValidateSpreadsheetFile(file: {
  originalname?: string;
  mimetype?: string;
  buffer?: Buffer;
  size?: number;
}): SupportedSpreadsheetFormat {
  const name = (file.originalname || '').trim();
  const mime = (file.mimetype || '').trim().toLowerCase();
  const buf = file.buffer;

  if (!buf || buf.length === 0) {
    throw new SpreadsheetValidationError('Uploaded file is empty');
  }
  if (buf.length > MAX_SPREADSHEET_BYTES || (file.size && file.size > MAX_SPREADSHEET_BYTES)) {
    throw new SpreadsheetValidationError('File exceeds maximum allowed size of 10 MB');
  }

  const extMatch = name.toLowerCase().match(/\.(xlsx|xls|csv)$/);
  if (!extMatch) {
    throw new SpreadsheetValidationError('Unsupported file extension. Only .xlsx, .xls, and .csv files are accepted.');
  }
  const ext = extMatch[1];

  const allowedMimes = new Set([
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'application/msexcel',
    'application/x-msexcel',
    'application/x-ms-excel',
    'application/vnd.ms-excel.sheet.macroenabled.12',
    'text/csv',
    'application/csv',
    'text/plain',
    'application/octet-stream',
    '',
  ]);
  if (!allowedMimes.has(mime)) {
    throw new SpreadsheetValidationError(`Unsupported MIME type "${mime}". Upload a valid .xlsx, .xls, or .csv file.`);
  }

  const isZipMagic = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05);
  const isOleMagic =
    buf.length >= 8 &&
    buf[0] === 0xd0 &&
    buf[1] === 0xcf &&
    buf[2] === 0x11 &&
    buf[3] === 0xe0;

  if (ext === 'xlsx') {
    if (!isZipMagic) {
      throw new SpreadsheetValidationError('Invalid or corrupted .xlsx workbook content.');
    }
    return 'XLSX';
  }

  if (ext === 'xls') {
    // Support OLE2 binary .xls; reject non-spreadsheet binary executables/images
    if (isZipMagic) {
      throw new SpreadsheetValidationError('File has .xls extension but .xlsx content. Save with the matching extension.');
    }
    const textSample = buf.subarray(0, Math.min(256, buf.length)).toString('utf8');
    const looksXmlXls = /^<\?xml|^<Workbook/i.test(textSample.trim());
    if (!isOleMagic && !looksXmlXls) {
      throw new SpreadsheetValidationError('Invalid or corrupted .xls workbook content.');
    }
    return 'XLS';
  }

  // CSV validation: reject ZIP/OLE binaries or files containing NUL bytes
  if (isZipMagic || isOleMagic || buf.includes(0x00)) {
    throw new SpreadsheetValidationError('Invalid CSV content: file appears to be binary or corrupted.');
  }
  return 'CSV';
}

type CanonicalColumnKey =
  | 'firstName'
  | 'fatherName'
  | 'surname'
  | 'rollNumber'
  | 'mobile'
  | 'alternateMobile'
  | 'dob'
  | 'gender'
  | 'address'
  | 'studentType'
  | 'email'
  | 'branch'
  | 'course'
  | 'classLevel'
  | 'batch'
  | 'legacyFullName'
  | 'legacyStudentCode'
  | 'legacyMotherName';

export function normalizeHeaderToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[*]+/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function findDisallowedFinancialHeaders(headers: readonly string[]): string[] {
  return headers.filter((h) => REMOVED_FINANCIAL_COLUMN_TOKENS.has(normalizeHeaderToken(h)));
}

const HEADER_ALIAS_MAP: Record<string, CanonicalColumnKey> = {
  'student name': 'firstName',
  'first name': 'firstName',
  firstname: 'firstName',
  studentname: 'firstName',
  'fathers name': 'fatherName',
  'father name': 'fatherName',
  fathername: 'fatherName',
  surname: 'surname',
  'last name': 'surname',
  lastname: 'surname',
  'roll number': 'rollNumber',
  'roll no': 'rollNumber',
  rollnumber: 'rollNumber',
  rollno: 'rollNumber',
  'mobile number': 'mobile',
  mobile: 'mobile',
  phone: 'mobile',
  'phone number': 'mobile',
  'alternate mobile number': 'alternateMobile',
  'alternate mobile': 'alternateMobile',
  alternatemobile: 'alternateMobile',
  'alt mobile': 'alternateMobile',
  'date of birth dob': 'dob',
  'date of birth': 'dob',
  dob: 'dob',
  gender: 'gender',
  address: 'address',
  'student type hosteller travelling': 'studentType',
  'student type': 'studentType',
  studenttype: 'studentType',
  email: 'email',
  'email address': 'email',
  branch: 'branch',
  course: 'course',
  'class level': 'classLevel',
  class: 'classLevel',
  level: 'classLevel',
  batch: 'batch',
  'batch code': 'batch',
  'batch name': 'batch',
  'full name': 'legacyFullName',
  fullname: 'legacyFullName',
  'student id': 'legacyStudentCode',
  studentcode: 'legacyStudentCode',
  'mothers name': 'legacyMotherName',
  'mother name': 'legacyMotherName',
};

const REQUIRED_BATCH_HEADERS: Array<{ key: CanonicalColumnKey; label: string }> = [
  { key: 'firstName', label: 'Student Name' },
  { key: 'fatherName', label: "Father's Name" },
  { key: 'surname', label: 'Surname' },
  { key: 'rollNumber', label: 'Roll Number' },
  { key: 'mobile', label: 'Mobile Number' },
  { key: 'dob', label: 'Date of Birth (DOB)' },
  { key: 'gender', label: 'Gender' },
  { key: 'address', label: 'Address' },
  { key: 'studentType', label: 'Student Type' },
];

export function parseSpreadsheetBuffer(params: {
  buffer: Buffer;
  originalname?: string;
  mimetype?: string;
}): {
  detectedFormat: SupportedSpreadsheetFormat;
  columnMap: Map<CanonicalColumnKey, number>;
  headers: string[];
  rows: Array<{ rowNumber: number; values: unknown[] }>;
} {
  const detectedFormat = detectAndValidateSpreadsheetFile({
    originalname: params.originalname,
    mimetype: params.mimetype,
    buffer: params.buffer,
    size: params.buffer.length,
  });

  let headers: string[] = [];
  let rows: Array<{ rowNumber: number; values: unknown[] }> = [];

  if (detectedFormat === 'CSV') {
    const csvText = params.buffer.toString('utf8');
    const parsed = parseCsvRfc4180(csvText);
    headers = parsed.headers;
    rows = parsed.rows.map((r) => ({ rowNumber: r.rowNumber, values: r.values }));
  } else {
    let wb: XLSX.WorkBook;
    try {
      wb = XLSX.read(params.buffer, { type: 'buffer', cellDates: false });
    } catch {
      throw new SpreadsheetValidationError('Unable to read Excel workbook. Ensure the file is valid and not password-protected.');
    }

    const sheetName =
      wb.SheetNames.find((n) => /^students?\s*(data|template)?$/i.test(n.trim())) ||
      wb.SheetNames.find((n) => n.trim().toLowerCase() !== 'instructions') ||
      wb.SheetNames[0];

    const sheet = sheetName ? wb.Sheets[sheetName] : undefined;
    if (!sheet) {
      throw new SpreadsheetValidationError('Uploaded workbook does not contain a readable student worksheet.');
    }

    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: '',
    });

    const headerIdx = matrix.findIndex((row) => Array.isArray(row) && row.some((c) => String(c ?? '').trim() !== ''));
    if (headerIdx < 0) {
      throw new SpreadsheetValidationError('Uploaded spreadsheet is empty.');
    }

    headers = (matrix[headerIdx] || []).map((h) => String(h ?? '').trim());
    for (let i = headerIdx + 1; i < matrix.length; i++) {
      const row = matrix[i] || [];
      if (row.every((c) => String(c ?? '').trim() === '')) continue;
      rows.push({ rowNumber: i + 1, values: row });
    }
  }

  if (!rows.length) {
    throw new SpreadsheetValidationError('Uploaded spreadsheet contains headers only and no student data rows.');
  }
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new SpreadsheetValidationError(`Maximum ${MAX_IMPORT_ROWS} rows allowed per import batch.`);
  }

  const disallowedFinancialHeaders = findDisallowedFinancialHeaders(headers);
  if (disallowedFinancialHeaders.length > 0) {
    throw new SpreadsheetValidationError(
      `Unsupported financial column(s) found (${disallowedFinancialHeaders.join(', ')}). Bulk student import supports only the 11 admission columns without fee or payment fields; download the latest template and configure fees afterward in Fees Management.`,
      400,
      { disallowedHeaders: disallowedFinancialHeaders }
    );
  }

  const columnMap = new Map<CanonicalColumnKey, number>();
  headers.forEach((h, idx) => {
    const token = normalizeHeaderToken(h);
    const mapped = HEADER_ALIAS_MAP[token];
    if (mapped && !columnMap.has(mapped)) {
      columnMap.set(mapped, idx);
    }
  });

  return { detectedFormat, columnMap, headers, rows };
}

export function buildBatchImportTemplateFile(params: {
  batch?: LockedBatchContext | null;
  format: 'xlsx' | 'csv' | 'csv-instructions';
}): { buffer: Buffer; filename: string; contentType: string } {
  const { batch, format } = params;
  const safeBatchCode = batch ? batch.code.replace(/[^A-Za-z0-9_-]/g, '-') : 'students';

  if (format === 'csv-instructions') {
    const guideLines = [
      'LAKSHYA ACADEMY — STUDENT ADMISSION IMPORT INSTRUCTIONS (CSV / EXCEL)',
      batch
        ? `Target Locked Batch: ${batch.name} (${batch.code}) | Branch: ${batch.branch.name}`
        : 'Select Batch inside Batch Details in the app; Branch is derived automatically.',
      batch ? `Batch Capacity: ${batch.capacity} students` : 'Do not add Student ID / studentCode manually — system generates LA-<BRANCH>-YYYY-0001 automatically.',
      'Branch and Batch are automatically assigned from the selected batch in the app.',
      'No financial or fee columns are used in bulk import; configure fees and collect payments later in Fees Management.',
      '',
      'TEMPLATE COLUMNS (11 FIELDS):',
      '1. Student Name (Required): Letters and spaces only (e.g. Urmi). Combined with Father\'s Name and Surname to form Full Display Name ("Urmi Dilipbhai Patel").',
      "2. Father's Name (Required): Letters and spaces only (e.g. Dilipbhai). Stored separately AND included as middle name in Full Display Name.",
      '3. Surname (Required): Letters and spaces only (e.g. Patel). Combined as "<Student Name> <Father\'s Name> <Surname>".',
      '4. Roll Number (Required): Staff-assigned roll number unique within Branch + Academic Year + Batch (e.g. 01 or A-01). Case-insensitive, normalized uppercase.',
      '5. Mobile Number (Required): Exact 10-digit Indian mobile number (digits only).',
      '6. Alternate Mobile Number (Optional): Exact 10-digit Indian mobile number if entered.',
      '7. Date of Birth (DOB) (Required): Valid date in YYYY-MM-DD format (e.g. 2009-05-14).',
      '8. Gender (Required): Exact values MALE, FEMALE, or OTHER.',
      '9. Address (Required): Non-empty residential address (minimum 3 characters).',
      '10. Student Type (Required): Exact values HOSTELLER or TRAVELLING.',
      '11. Email (Optional): Valid email address if available.',
      '',
      'CSV FORMATTING RULES:',
      '- Keep UTF-8 encoding so Gujarati/Hindi/Unicode names are preserved cleanly.',
      '- Wrap values containing commas (such as addresses) in double quotes: "Near Bus Stand, Unai".',
      '- Replace sample rows with actual student records before uploading.',
    ];
    return {
      buffer: Buffer.from(`\uFEFF${guideLines.join('\r\n')}\r\n`, 'utf8'),
      filename: batch ? `lakshya-${safeBatchCode}-csv-instructions.txt` : 'lakshya-students-csv-instructions.txt',
      contentType: 'text/plain; charset=utf-8',
    };
  }

  const sampleRow1 = [
    'Urmi',
    'Dilipbhai',
    'Patel',
    '01',
    '9825001101',
    '9825001102',
    '2009-05-14',
    'FEMALE',
    'Near Cricket Ground, Unai, Gujarat 396590',
    'HOSTELLER',
    'urmi.patel.sample@example.com',
  ];

  const sampleRow2 = [
    'Aarav',
    'Maheshbhai',
    'Desai',
    '02',
    '9825001103',
    '',
    '2009-11-22',
    'MALE',
    'Station Road, Bansda, Navsari 396580',
    'TRAVELLING',
    '',
  ];

  if (format === 'csv') {
    const csvBuf = serializeCsvRows(BATCH_TEMPLATE_COLUMNS, [sampleRow1]);
    return {
      buffer: csvBuf,
      filename: batch ? `lakshya-${safeBatchCode}-students-template.csv` : 'lakshya-students-template.csv',
      contentType: 'text/csv; charset=utf-8',
    };
  }

  // Excel Workbook (.xlsx) with Students Data + Instructions Sheet + dropdown validation
  const wb = XLSX.utils.book_new();
  const dataSheet = XLSX.utils.aoa_to_sheet([
    [...BATCH_TEMPLATE_COLUMNS],
    sampleRow1,
    sampleRow2,
  ]);

  dataSheet['!cols'] = [
    { wch: 16 }, // Student Name
    { wch: 18 }, // Father's Name
    { wch: 16 }, // Surname
    { wch: 14 }, // Roll Number
    { wch: 16 }, // Mobile Number
    { wch: 22 }, // Alternate Mobile Number
    { wch: 18 }, // DOB
    { wch: 12 }, // Gender
    { wch: 38 }, // Address
    { wch: 20 }, // Student Type
    { wch: 28 }, // Email
  ];

  for (const r of [2, 3]) {
    if (dataSheet[`G${r}`]) dataSheet[`G${r}`].z = 'yyyy-mm-dd';
  }

  XLSX.utils.book_append_sheet(wb, dataSheet, 'Students Data');

  const instructionsRows: unknown[][] = [
    ['Lakshya Academy — Batch Student Admission Import Instructions'],
    ...(batch
      ? [
          ['Locked Target Batch', `${batch.name} (${batch.code})`],
          ['Auto-Assigned Branch', `${batch.branch.name} (${batch.branch.code})`],
          ['Batch Capacity', batch.capacity],
        ]
      : [
          ['System Student ID', 'Auto-generated as LA-<BRANCH>-YYYY-0001 (never enter manually)'],
          ['Batch Assignment', 'Selected in Batch Details; Branch and Batch are auto-assigned'],
        ]),
    ['Fee & Payments', 'No fee or payment columns in template; configure or collect fees later in Fees Management'],
    [],
    ['Column Name', 'Required?', 'Accepted Format / Values', 'Notes'],
    ['Student Name', 'Yes', 'Alphabetic characters & spaces only', 'Combined as "<Student Name> <Father\'s Name> <Surname>" (e.g. Urmi Dilipbhai Patel)'],
    ["Father's Name", 'Yes', 'Alphabetic characters & spaces only', 'Stored separately and included in Full Display Name'],
    ['Surname', 'Yes', 'Alphabetic characters & spaces only', 'Combined as "<Student Name> <Father\'s Name> <Surname>"'],
    ['Roll Number', 'Yes', 'Letters, digits, hyphens, slashes (trimmed uppercase)', 'Must be unique within Branch + Academic Year + Batch'],
    ['Mobile Number', 'Yes', '10 digits only (0-9)', 'Unique student mobile identifier; no spaces or +91 prefix'],
    ['Alternate Mobile Number', 'No', '10 digits only (0-9)', 'Leave blank if unavailable'],
    ['Date of Birth (DOB)', 'Yes', 'YYYY-MM-DD (e.g. 2009-05-14)', 'Must be a valid calendar date in the past'],
    ['Gender', 'Yes', 'MALE, FEMALE, or OTHER', 'Dropdown list enabled in Students Data sheet'],
    ['Address', 'Yes', 'Non-empty residential address', 'Minimum 3 characters'],
    ['Student Type', 'Yes', 'HOSTELLER or TRAVELLING', 'Dropdown list enabled (HOSTELLER = hostel stay, TRAVELLING = daily commute)'],
    ['Email', 'No', 'Valid email address', 'Optional; leave blank if student has no email'],
  ];
  const instructionsSheet = XLSX.utils.aoa_to_sheet(instructionsRows);
  instructionsSheet['!cols'] = [{ wch: 26 }, { wch: 14 }, { wch: 44 }, { wch: 62 }];
  XLSX.utils.book_append_sheet(wb, instructionsSheet, 'Instructions');

  const rawBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const enhancedBuf = injectXlsxDataValidations(rawBuf);

  return {
    buffer: enhancedBuf,
    filename: batch ? `lakshya-${safeBatchCode}-students-template.xlsx` : 'lakshya-students-template.xlsx',
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
}

function parseStrictGenderValue(raw: unknown): { value?: Gender; error?: string } {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return { error: 'Gender is required (MALE, FEMALE, or OTHER)' };
  if (s === 'MALE' || s === 'M') return { value: Gender.MALE };
  if (s === 'FEMALE' || s === 'F') return { value: Gender.FEMALE };
  if (s === 'OTHER' || s === 'O') return { value: Gender.OTHER };
  return { error: `Invalid Gender "${String(raw).trim()}" (allowed: MALE, FEMALE, OTHER)` };
}

function parseStrictStudentTypeValue(raw: unknown): { value?: StudentType; error?: string } {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return { error: 'Student Type is required (HOSTELLER or TRAVELLING)' };
  if (s === 'HOSTELLER') return { value: StudentType.HOSTELLER };
  if (s === 'TRAVELLING') return { value: StudentType.TRAVELLING };
  return { error: `Invalid Student Type "${String(raw).trim()}" (allowed: HOSTELLER, TRAVELLING)` };
}

function matchesBatchAttribute(raw: string, ...candidates: Array<string | null | undefined>): boolean {
  const target = raw.trim().toLowerCase();
  if (!target) return true;
  return candidates.some((c) => c && c.trim().toLowerCase() === target);
}

export async function previewBatchStudentImport(params: {
  prisma: Prisma.TransactionClient | typeof import('../config/prisma.js').prisma;
  batch: LockedBatchContext;
  file: { buffer: Buffer; originalname?: string; mimetype?: string };
}): Promise<BatchImportPreviewResult> {
  const { prisma, batch, file } = params;
  const parsed = parseSpreadsheetBuffer(file);

  const missingHeaders = REQUIRED_BATCH_HEADERS.filter((h) => !parsed.columnMap.has(h.key)).map(
    (h) => h.label
  );
  if (missingHeaders.length > 0) {
    throw new SpreadsheetValidationError(
      `Missing required columns: ${missingHeaders.join(', ')}`,
      400,
      { missingHeaders }
    );
  }

  const [batchStudents, existingStudentsGlobal] = await Promise.all([
    prisma.student.findMany({
      where: {
        branchId: batch.branchId,
        batchId: batch.id,
      },
      select: { id: true, status: true, isActive: true, rollNumber: true },
    }),
    prisma.student.findMany({
      select: { id: true, studentCode: true, mobile: true, email: true },
    }),
  ]);

  const activeBatchStudents = batchStudents.filter(
    (s) => s.status !== StudentStatus.LEFT && s.isActive !== false
  );

  const existingRollNumbers = new Set(
    batchStudents
      .map((s) => normalizeRollNumber(s.rollNumber))
      .filter((r): r is string => Boolean(r))
  );
  const existingMobiles = new Set(existingStudentsGlobal.map((s) => s.mobile.trim()));
  const existingEmails = new Set(
    existingStudentsGlobal
      .map((s) => (s.email ? s.email.trim().toLowerCase() : null))
      .filter((e): e is string => Boolean(e))
  );

  const seenRollsInFile = new Set<string>();
  const seenMobilesInFile = new Set<string>();
  const seenEmailsInFile = new Set<string>();

  const getCell = (rowValues: unknown[], key: CanonicalColumnKey): unknown => {
    const idx = parsed.columnMap.get(key);
    return idx === undefined ? '' : rowValues[idx];
  };
  const getCellStr = (rowValues: unknown[], key: CanonicalColumnKey): string => {
    const val = getCell(rowValues, key);
    return val === undefined || val === null ? '' : String(val).trim();
  };

  const previewRows: BatchImportPreviewRow[] = parsed.rows.map(({ rowNumber, values }) => {
    const errors: string[] = [];

    const firstName = getCellStr(values, 'firstName');
    const fatherName = getCellStr(values, 'fatherName');
    const surname = getCellStr(values, 'surname');
    const rollRaw = getCellStr(values, 'rollNumber');
    const rollNumber = normalizeRollNumber(rollRaw) || '';
    const mobile = getCellStr(values, 'mobile');
    const alternateMobile = getCellStr(values, 'alternateMobile') || undefined;
    const rawDob = getCell(values, 'dob');
    const rawGender = getCell(values, 'gender');
    const address = getCellStr(values, 'address');
    const rawStudentType = getCell(values, 'studentType');
    const rawEmail = getCellStr(values, 'email');
    const branchName = getCellStr(values, 'branch') || undefined;
    const courseName = getCellStr(values, 'course') || undefined;
    const className = getCellStr(values, 'classLevel') || undefined;
    const batchName = getCellStr(values, 'batch') || undefined;

    const firstErr = validateRequiredName(firstName, 'Student Name');
    if (firstErr) errors.push(firstErr);
    const fatherErr = validateRequiredName(fatherName, "Father's Name");
    if (fatherErr) errors.push(fatherErr);
    const surnameErr = validateRequiredName(surname, 'Surname');
    if (surnameErr) errors.push(surnameErr);
    const fullName =
      resolveStudentFullName({ firstName, fatherName, surname }) ||
      [firstName, fatherName, surname].filter(Boolean).join(' ') ||
      '';

    const rollErr = validateRequiredRollNumber(rollRaw, 'Roll Number');
    if (rollErr) errors.push(rollErr);

    const mobileErr = validateRequiredMobile(mobile, 'Mobile Number');
    if (mobileErr) errors.push(mobileErr);

    const altErr = validateOptionalMobile(alternateMobile, 'Alternate Mobile Number');
    if (altErr) errors.push(altErr);

    const dobRes = validateRequiredDob(rawDob);
    if (dobRes.error) errors.push(dobRes.error);

    const genderRes = parseStrictGenderValue(rawGender);
    if (genderRes.error) errors.push(genderRes.error);

    const addressErr = validateRequiredAddress(address, 'Address');
    if (addressErr) errors.push(addressErr);

    const typeRes = parseStrictStudentTypeValue(rawStudentType);
    if (typeRes.error) errors.push(typeRes.error);

    let normalizedEmail: string | undefined;
    if (rawEmail) {
      const checked = normalizeEmailAddress(rawEmail);
      if (!checked) {
        errors.push('Invalid Email format');
      } else {
        normalizedEmail = checked;
      }
    }

    if (branchName && !matchesBatchAttribute(branchName, batch.branch.name, batch.branch.code)) {
      errors.push(`Branch "${branchName}" does not match selected batch branch "${batch.branch.name}"`);
    }
    if (
      courseName &&
      batch.course &&
      !matchesBatchAttribute(courseName, batch.course.name, batch.course.code)
    ) {
      errors.push(`Course "${courseName}" does not match selected batch course "${batch.course.name}"`);
    }
    if (
      className &&
      batch.academicClass &&
      !matchesBatchAttribute(
        className,
        batch.academicClass.name,
        batch.academicClass.level,
        batch.academicClass.level ? `${batch.academicClass.name} (${batch.academicClass.level})` : null
      )
    ) {
      errors.push(`Class / Level "${className}" does not match selected batch class "${batch.academicClass.name}"`);
    }
    if (batchName && !matchesBatchAttribute(batchName, batch.name, batch.code)) {
      errors.push(`Batch "${batchName}" does not match locked target batch "${batch.name} (${batch.code})"`);
    }

    // Duplicate & Identity Rules (case-insensitive roll number scoped to branch + academicYear + batch)
    let isDuplicate = false;
    const duplicateReasons: string[] = [];

    if (rollNumber) {
      if (seenRollsInFile.has(rollNumber)) {
        isDuplicate = true;
        duplicateReasons.push(`Duplicate Roll Number "${rollNumber}" within uploaded file`);
        errors.push(`Duplicate Roll Number "${rollNumber}" within uploaded file`);
      } else if (existingRollNumbers.has(rollNumber)) {
        isDuplicate = true;
        duplicateReasons.push(`Roll Number "${rollNumber}" already exists in this batch`);
        errors.push(`Duplicate Roll Number "${rollNumber}" already exists in batch ${batch.name}`);
      }
      seenRollsInFile.add(rollNumber);
    }

    if (mobile && !mobileErr) {
      if (seenMobilesInFile.has(mobile)) {
        isDuplicate = true;
        duplicateReasons.push(`Duplicate Mobile Number "${mobile}" within uploaded file`);
        errors.push(`Duplicate Mobile Number "${mobile}" within uploaded file`);
      } else if (existingMobiles.has(mobile)) {
        isDuplicate = true;
        duplicateReasons.push(`Student with mobile "${mobile}" already exists in database`);
        errors.push(`Duplicate Student: mobile "${mobile}" already exists in database`);
      }
      seenMobilesInFile.add(mobile);
    }

    if (normalizedEmail) {
      if (seenEmailsInFile.has(normalizedEmail)) {
        isDuplicate = true;
        duplicateReasons.push(`Duplicate Email "${normalizedEmail}" within uploaded file`);
        errors.push(`Duplicate Email "${normalizedEmail}" within uploaded file`);
      } else if (existingEmails.has(normalizedEmail)) {
        isDuplicate = true;
        duplicateReasons.push(`Student with email "${normalizedEmail}" already exists in database`);
        errors.push(`Duplicate Student: email "${normalizedEmail}" already exists in database`);
      }
      seenEmailsInFile.add(normalizedEmail);
    }

    return {
      rowNumber,
      firstName,
      fatherName,
      surname,
      fullName,
      rollNumber,
      mobile,
      alternateMobile,
      dob: dobRes.isoDate || getCellStr(values, 'dob'),
      gender: genderRes.value || '',
      address,
      studentType: typeRes.value || '',
      email: normalizedEmail || rawEmail || undefined,
      branchName: branchName || batch.branch.name,
      courseName: courseName || batch.course?.name || undefined,
      className: className || batch.academicClass?.name || undefined,
      batchName: batchName || batch.name,
      studentReference: formatStudentReference({
        batchCode: batch.code,
        batchName: batch.name,
        branchName: batch.branch.name,
        rollNumber,
      }),
      isValid: errors.length === 0,
      isDuplicate,
      duplicateReason: duplicateReasons.length ? duplicateReasons.join('; ') : undefined,
      errors,
    };
  });

  const enrolledCount = activeBatchStudents.length;
  const remainingCapacity = Math.max(0, batch.capacity - enrolledCount);
  const validRows = previewRows.filter((r) => r.isValid && !r.isDuplicate);
  const invalidCount = previewRows.filter((r) => !r.isValid).length;
  const duplicateCount = previewRows.filter((r) => r.isDuplicate).length;
  const capacityExceeded = validRows.length > remainingCapacity;
  const capacityMessage = capacityExceeded
    ? `Batch capacity exceeded: ${validRows.length} valid student(s) ready, but only ${remainingCapacity} seat(s) remain in ${batch.name} (${enrolledCount}/${batch.capacity} enrolled).`
    : undefined;

  return {
    fileName: file.originalname || 'upload',
    detectedFormat: parsed.detectedFormat,
    batch: {
      id: batch.id,
      code: batch.code,
      name: batch.name,
      branchId: batch.branchId,
      branchName: batch.branch.name,
      courseName: batch.course?.name ?? '',
      className: batch.academicClass?.name ?? '',
      academicYearName: batch.academicYear?.name ?? '',
      capacity: batch.capacity,
      enrolledCount,
      remainingCapacity,
    },
    totalRows: previewRows.length,
    validCount: validRows.length,
    invalidCount,
    duplicateCount,
    importableCount: capacityExceeded ? remainingCapacity : validRows.length,
    capacityExceeded,
    capacityMessage,
    rows: previewRows,
  };
}

export async function commitBatchStudentImport(params: {
  prisma: typeof import('../config/prisma.js').prisma;
  batch: LockedBatchContext;
  rows: ValidatedBatchCommitRow[];
  importIdempotencyKey?: string;
  actor: { id: string; fullName: string; roleType: import('@prisma/client').RoleType; ipAddress?: string };
}) {
  const { prisma, batch, rows, importIdempotencyKey, actor } = params;

  if (batch.deletedAt) {
    throw new SpreadsheetValidationError('Cannot import into a deleted batch.', 409);
  }
  if (batch.branch && (batch.branch.isArchived === true || batch.branch.isActive === false)) {
    throw new SpreadsheetValidationError(
      'Cannot import into an archived or inactive branch.',
      409
    );
  }
  if (!batch.isActive || batch.isArchived) {
    throw new SpreadsheetValidationError('Cannot import into an archived or inactive batch.', 400);
  }
  if (!rows.length) {
    throw new SpreadsheetValidationError('No validated student rows were submitted for import.', 400);
  }
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new SpreadsheetValidationError(`Maximum ${MAX_IMPORT_ROWS} rows can be imported at once.`, 400);
  }

  // Server-side structural & batch-lock validation BEFORE entering DB transaction
  const seenRolls = new Set<string>();
  const seenMobiles = new Set<string>();
  const seenEmails = new Set<string>();

  const normalizedRows = rows.map((row) => {
    const errors: string[] = [];
    const firstName = row.firstName.trim();
    const fatherName = row.fatherName.trim();
    const surname = row.surname.trim();
    const rollNumber = normalizeRollNumber(row.rollNumber) || '';
    const mobile = row.mobile.trim();
    const alternateMobile = row.alternateMobile?.trim() || undefined;
    const address = row.address.trim();
    const email = row.email?.trim() ? normalizeEmailAddress(row.email.trim()) : null;
    if (row.email?.trim() && !email) {
      errors.push('Invalid Email format');
    }

    const fnErr = validateRequiredName(firstName, 'Student Name');
    if (fnErr) errors.push(fnErr);
    const faErr = validateRequiredName(fatherName, "Father's Name");
    if (faErr) errors.push(faErr);
    const snErr = validateRequiredName(surname, 'Surname');
    if (snErr) errors.push(snErr);
    const rnErr = validateRequiredRollNumber(rollNumber, 'Roll Number');
    if (rnErr) errors.push(rnErr);
    const mbErr = validateRequiredMobile(mobile, 'Mobile Number');
    if (mbErr) errors.push(mbErr);
    const amErr = validateOptionalMobile(alternateMobile, 'Alternate Mobile Number');
    if (amErr) errors.push(amErr);
    const dobRes = validateRequiredDob(row.dob);
    if (dobRes.error) errors.push(dobRes.error);
    const addrErr = validateRequiredAddress(address, 'Address');
    if (addrErr) errors.push(addrErr);

    if (row.branchName && !matchesBatchAttribute(row.branchName, batch.branch.name, batch.branch.code)) {
      errors.push(`Branch "${row.branchName}" does not match selected batch branch`);
    }
    if (
      batch.course &&
      row.courseName &&
      !matchesBatchAttribute(row.courseName, batch.course.name, batch.course.code)
    ) {
      errors.push(`Course "${row.courseName}" does not match selected batch course`);
    }
    if (
      batch.academicClass &&
      row.className &&
      !matchesBatchAttribute(
        row.className,
        batch.academicClass.name,
        batch.academicClass.level,
        batch.academicClass.level ? `${batch.academicClass.name} (${batch.academicClass.level})` : null
      )
    ) {
      errors.push(`Class / Level "${row.className}" does not match selected batch class`);
    }
    if (row.batchName && !matchesBatchAttribute(row.batchName, batch.name, batch.code)) {
      errors.push(`Batch "${row.batchName}" does not match locked target batch`);
    }

    if (rollNumber) {
      if (seenRolls.has(rollNumber)) errors.push(`Duplicate Roll Number "${rollNumber}" in submission`);
      seenRolls.add(rollNumber);
    }
    if (mobile) {
      if (seenMobiles.has(mobile)) errors.push(`Duplicate Mobile "${mobile}" in submission`);
      seenMobiles.add(mobile);
    }
    if (email) {
      if (seenEmails.has(email)) errors.push(`Duplicate Email "${email}" in submission`);
      seenEmails.add(email);
    }

    if (errors.length > 0) {
      throw new SpreadsheetValidationError(`Row ${row.rowNumber}: ${errors.join('; ')}`, 400);
    }

    return {
      rowNumber: row.rowNumber,
      firstName,
      fatherName,
      surname,
      fullName: resolveStudentFullName({ firstName, fatherName, surname })!,
      rollNumber,
      mobile,
      alternateMobile: alternateMobile || null,
      dob: dobRes.date!,
      gender: row.gender,
      address,
      studentType: row.studentType,
      email,
    };
  });

  const normalizedKey = importIdempotencyKey
    ? `BATCH_IMPORT:${createHash('sha256').update(`${batch.id}:${importIdempotencyKey}`).digest('hex').slice(0, 32)}`
    : null;

  if (normalizedKey) {
    const alreadyExecuted = await prisma.activityLog.findFirst({
      where: {
        action: 'STUDENTS_BATCH_IMPORTED',
        entityType: 'Batch',
        entityId: batch.id,
        description: { contains: normalizedKey },
      },
      select: { id: true },
    });
    if (alreadyExecuted) {
      throw new SpreadsheetValidationError(
        'This import request has already been processed. Refresh batch details to view updated students.',
        409
      );
    }
  }

  let result;
  try {
    result = await prisma.$transaction(
      async (tx) => {
        if (typeof (tx as { batch?: { findUnique?: unknown } }).batch?.findUnique === 'function') {
          const liveBatch = await tx.batch.findUnique({
            where: { id: batch.id },
            select: {
              deletedAt: true,
              isActive: true,
              isArchived: true,
              branch: { select: { isActive: true, isArchived: true } },
            },
          });
          if (!liveBatch || liveBatch.deletedAt) {
            throw new SpreadsheetValidationError('Cannot import into a deleted batch.', 409);
          }
          if (
            (liveBatch as { branch?: { isActive?: boolean; isArchived?: boolean } | null }).branch &&
            ((liveBatch as { branch?: { isActive?: boolean; isArchived?: boolean } | null }).branch!.isArchived === true ||
              (liveBatch as { branch?: { isActive?: boolean; isArchived?: boolean } | null }).branch!.isActive === false)
          ) {
            throw new SpreadsheetValidationError(
              'Cannot import into an archived or inactive branch.',
              409
            );
          }
          if (!liveBatch.isActive || liveBatch.isArchived) {
            throw new SpreadsheetValidationError('Cannot import into an archived or inactive batch.', 400);
          }
        }

        const currentBatchStudents = await tx.student.findMany({
          where: {
            branchId: batch.branchId,
            batchId: batch.id,
          },
          select: { id: true, status: true, isActive: true, rollNumber: true },
        });
        const currentActiveStudents = currentBatchStudents.filter(
          (s) => s.status !== StudentStatus.LEFT && s.isActive !== false
        );
        const currentCount = currentActiveStudents.length;
        if (currentCount + normalizedRows.length > batch.capacity) {
          throw new SpreadsheetValidationError(
            `Batch capacity exceeded: ${normalizedRows.length} student(s) cannot fit into remaining ${Math.max(0, batch.capacity - currentCount)} seat(s) of ${batch.name}.`,
            400
          );
        }

        const existingRollSet = new Set(
          currentBatchStudents
            .map((s) => normalizeRollNumber(s.rollNumber))
            .filter((r): r is string => Boolean(r))
        );

        const globalDuplicates = await tx.student.findMany({
          where: {
            OR: [
              { mobile: { in: normalizedRows.map((r) => r.mobile) } },
              ...(normalizedRows.some((r) => r.email)
                ? [
                    {
                      email: {
                        in: normalizedRows.map((r) => r.email).filter((e): e is string => Boolean(e)),
                        mode: 'insensitive' as const,
                      },
                    },
                  ]
                : []),
            ],
          },
          select: { studentCode: true, mobile: true, email: true },
        });

        for (const r of normalizedRows) {
          if (existingRollSet.has(r.rollNumber)) {
            throw new SpreadsheetValidationError(
              `Row ${r.rowNumber}: Roll Number "${r.rollNumber}" already exists in batch ${batch.name}.`,
              409
            );
          }
          const dupMobile = globalDuplicates.find((d) => d.mobile === r.mobile);
          if (dupMobile) {
            throw new SpreadsheetValidationError(
              `Row ${r.rowNumber}: Mobile "${r.mobile}" already belongs to ${dupMobile.studentCode}.`,
              409
            );
          }
          if (r.email) {
            const dupEmail = globalDuplicates.find(
              (d) => d.email && d.email.toLowerCase() === r.email!.toLowerCase()
            );
            if (dupEmail) {
              throw new SpreadsheetValidationError(
                `Row ${r.rowNumber}: Email "${r.email}" already belongs to ${dupEmail.studentCode}.`,
                409
              );
            }
          }
        }

        const importTimestamp = new Date();
        const admissionYear = importTimestamp.getUTCFullYear();
        const defaultCourseFee = roundMoney(Number(batch.defaultFee ?? batch.course?.defaultFee ?? 0));

        const importedStudents: Array<{
          id: string;
          studentCode: string;
          studentReference: string;
          rollNumber: string;
          fullName: string;
          mobile: string;
          studentType: StudentType;
        }> = [];

        for (let idx = 0; idx < normalizedRows.length; idx++) {
          const r = normalizedRows[idx];
          const studentCode = await nextStudentCode(tx, {
            branchId: batch.branchId,
            year: admissionYear,
          });

          const student = await tx.student.create({
            data: {
              studentCode,
              rollNumber: r.rollNumber,
              userId: null,
              firstName: r.firstName,
              fullName: r.fullName,
              fatherName: r.fatherName,
              surname: r.surname,
              dob: r.dob,
              gender: r.gender,
              mobile: r.mobile,
              alternateMobile: r.alternateMobile,
              email: r.email,
              address: r.address,
              branchId: batch.branchId,
              courseId: batch.courseId ?? null,
              classId: batch.classId ?? null,
              batchId: batch.id,
              studentType: r.studentType,
              academicYearId: batch.academicYearId ?? null,
              admissionDate: importTimestamp,
              totalCourseFees: defaultCourseFee,
              discount: 0,
              feeFrequency: FeeFrequency.QUARTERLY,
              status: StudentStatus.ACTIVE,
              isActive: true,
            },
          });

          let parent = await tx.parent.findUnique({ where: { mobile: r.mobile } });
          if (!parent) {
            parent = await tx.parent.create({
              data: {
                userId: null,
                fullName: r.fatherName,
                mobile: r.mobile,
                email: null,
                address: r.address,
              },
            });
          }

          await tx.studentParent.create({
            data: {
              studentId: student.id,
              parentId: parent.id,
              relation: 'Father',
              isPrimary: true,
            },
          });

          const dueDate = new Date(importTimestamp.getTime() + 30 * 24 * 60 * 60 * 1000);
          const ledger = computeFeeLedger({
            baseAmount: defaultCourseFee,
            additionalCharges: 0,
            discountAmount: 0,
            verifiedPaymentsTotal: 0,
            dueDate,
          });

          await tx.studentFeeAssignment.create({
            data: {
              studentId: student.id,
              academicYearId: batch.academicYearId ?? null,
              title: batch.academicYear?.name ? `${batch.name} (${batch.academicYear.name})` : batch.name,
              feeType: FeeType.COURSE,
              frequency: FeeFrequency.QUARTERLY,
              baseAmount: defaultCourseFee,
              discountAmount: 0,
              totalPayable: ledger.totalPayable,
              paidAmount: 0,
              remainingAmount: ledger.remainingAmount,
              status: ledger.status,
              dueDate,
            },
          });

          importedStudents.push({
            id: student.id,
            studentCode: student.studentCode,
            studentReference: formatStudentReference({
              batchCode: batch.code,
              batchName: batch.name,
              branchName: batch.branch.name,
              rollNumber: r.rollNumber,
              studentCode: student.studentCode,
            }),
            rollNumber: r.rollNumber,
            fullName: student.fullName,
            mobile: student.mobile,
            studentType: r.studentType,
          });
        }

        await tx.activityLog.create({
          data: {
            userId: actor.id,
            userName: actor.fullName,
            userRole: actor.roleType,
            branchId: batch.branchId,
            action: 'STUDENTS_BATCH_IMPORTED',
            entityType: 'Batch',
            entityId: batch.id,
            description: `Imported ${importedStudents.length} student(s) into batch ${batch.code}${normalizedKey ? ` [${normalizedKey}]` : ''}`,
            metadata: {
              batchId: batch.id,
              batchCode: batch.code,
              importedCount: importedStudents.length,
              idempotencyKey: normalizedKey,
            },
            ipAddress: actor.ipAddress ?? null,
          },
        });

        return {
          importedCount: importedStudents.length,
          failedCount: 0,
          failedRows: [] as Array<{ rowNumber: number; fullName: string; reason: string }>,
          batch: {
            id: batch.id,
            code: batch.code,
            name: batch.name,
            branchName: batch.branch.name,
            courseName: batch.course?.name ?? '',
            className: batch.academicClass?.name ?? '',
            academicYearName: batch.academicYear?.name ?? '',
            capacity: batch.capacity,
            previousEnrolledCount: currentCount,
            updatedEnrolledCount: currentCount + importedStudents.length,
          },
          importedStudents,
        };
      },
      { timeout: 30000 }
    );
  } catch (err) {
    if (err instanceof SpreadsheetValidationError) throw err;
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new SpreadsheetValidationError(
        'Duplicate Roll Number or Student ID detected in this batch. Please review and try again.',
        409
      );
    }
    throw err;
  }

  return result;
}

export function buildValidationErrorReportCsv(params: {
  batchName: string;
  batchCode: string;
  rows: BatchImportPreviewRow[];
}): { buffer: Buffer; filename: string } {
  const errorRows = params.rows.filter((r) => !r.isValid || r.isDuplicate);
  const headers = [
    'Row Number',
    'Student Name',
    "Father's Name",
    'Surname',
    'Roll Number',
    'Mobile Number',
    'Status',
    'Error Details',
  ];
  const csvData = errorRows.map((r) => [
    r.rowNumber,
    r.firstName,
    r.fatherName,
    r.surname,
    r.rollNumber,
    r.mobile,
    !r.isValid ? 'INVALID' : 'DUPLICATE',
    r.errors.length > 0 ? r.errors.join(' | ') : r.duplicateReason || 'Invalid record',
  ]);
  const safeCode = params.batchCode.replace(/[^A-Za-z0-9_-]/g, '-');
  return {
    buffer: serializeCsvRows(headers, csvData),
    filename: `lakshya-${safeCode}-import-errors.csv`,
  };
}
