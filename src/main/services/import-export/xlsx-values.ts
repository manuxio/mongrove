/**
 * BSON values → Excel cells (features/import-export.md, "Excel values"). Numbers, booleans
 * and dates become real Excel values when Excel can hold them without changing them;
 * everything else is text in the same representation as the CSV export.
 */
import type { Decimal128, Double, Int32, Long } from 'bson'
import { EXCEL_MAX_CELL_CHARS } from '@shared/types/import-export'
import { cellText } from './csv-values'

export { EXCEL_MAX_CELL_CHARS }
/** Most rows of one worksheet, header included. */
export const EXCEL_MAX_ROWS = 1_048_576
/** Most columns of one worksheet. */
export const EXCEL_MAX_COLUMNS = 16_384
/** Significant digits Excel keeps for a number. */
export const EXCEL_DIGITS = 15
/** Appended to a cell cut to the limit. */
export const TRUNCATION_MARK = '…'

export type ExcelCell =
  | { type: 'number'; value: number }
  | { type: 'boolean'; value: boolean }
  /** A date: the Excel serial number (days since 1899-12-30, UTC wall clock). */
  | { type: 'date'; value: number }
  | { type: 'text'; value: string }

const MS_PER_DAY = 86_400_000
/** Serial number of 1970-01-01 in Excel's 1900 date system. */
const EPOCH_SERIAL = 25_569
/** 1900-03-01: earlier serials are shifted by Excel's fictitious 1900-02-29. */
const FIRST_SERIAL = 61
/** 10000-01-01: the first date Excel cannot show. */
const LAST_SERIAL = 2_958_466
const SMALLEST_NORMAL = 2.2250738585072014e-308

/** Excel serial number of a date, or null when Excel cannot show it (before March 1900…). */
export function dateSerial(date: Date): number | null {
  const time = date.getTime()
  if (Number.isNaN(time)) return null
  const serial = time / MS_PER_DAY + EPOCH_SERIAL
  return serial >= FIRST_SERIAL && serial < LAST_SERIAL ? serial : null
}

const DECIMAL_TEXT = /^[+-]?(\d+)(?:\.(\d*))?(?:[eE][+-]?\d+)?$/

/**
 * Whether a decimal text (Long, Decimal128) fits an Excel number unchanged: at most 15
 * significant digits (what Excel keeps) and inside the range of normal doubles.
 */
export function decimalFitsExcel(text: string): boolean {
  const match = DECIMAL_TEXT.exec(text)
  if (!match) return false
  const digits = `${match[1] ?? ''}${match[2] ?? ''}`.replace(/^0+/, '').replace(/0+$/, '')
  if (digits.length > EXCEL_DIGITS) return false
  const value = Number(text)
  if (!Number.isFinite(value)) return false
  if (digits === '') return true
  return Math.abs(value) >= SMALLEST_NORMAL
}

function numberCell(value: number): ExcelCell {
  return Number.isFinite(value) ? { type: 'number', value } : { type: 'text', value: String(value) }
}

/** A decimal text as a number when it fits, otherwise as text (no silent rounding). */
function decimalCell(text: string): ExcelCell {
  return decimalFitsExcel(text)
    ? { type: 'number', value: Number(text) }
    : { type: 'text', value: text }
}

function bsonTypeOf(value: object): string | undefined {
  const type = (value as { _bsontype?: unknown })._bsontype
  return typeof type === 'string' ? type : undefined
}

/** The cell of a value, or null for an empty cell (null and missing fields). */
export function excelCell(value: unknown): ExcelCell | null {
  if (value === null || value === undefined) return null
  switch (typeof value) {
    case 'string':
      return { type: 'text', value }
    case 'boolean':
      return { type: 'boolean', value }
    case 'number':
      return numberCell(value)
    case 'bigint':
      return decimalCell(value.toString())
    case 'object':
      break
    default:
      return null
  }
  if (value instanceof Date) {
    const serial = dateSerial(value)
    if (serial !== null) return { type: 'date', value: serial }
    const text = cellText(value, 'iso')
    return text === '' ? null : { type: 'text', value: text }
  }
  switch (bsonTypeOf(value)) {
    case 'Int32':
      return { type: 'number', value: (value as Int32).value }
    case 'Double':
      return numberCell((value as Double).value)
    case 'Long':
    case 'Decimal128':
      return decimalCell((value as Long | Decimal128).toString())
    default:
      return { type: 'text', value: cellText(value, 'iso') }
  }
}

/** A text cut to Excel's limit (without splitting a surrogate pair), and whether it was. */
export function truncateCellText(
  text: string,
  limit = EXCEL_MAX_CELL_CHARS
): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false }
  let end = limit - TRUNCATION_MARK.length
  const last = text.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end--
  return { text: text.slice(0, end) + TRUNCATION_MARK, truncated: true }
}

/** Column letters of a 0-based index (0 → A, 26 → AA). */
export function columnName(index: number): string {
  let name = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name
  }
  return name
}

const MAX_SHEET_NAME = 31

/**
 * Worksheet name of a collection: `[]:*?/\` become `_`, no leading or trailing apostrophe,
 * at most 31 characters; sheets after the first get ` (2)`, ` (3)`….
 */
export function sheetName(base: string, index: number): string {
  let safe = base.replace(/[[\]:*?/\\]/g, '_').replace(/^'+|'+$/g, '')
  // eslint-disable-next-line no-control-regex -- control characters are what it removes
  safe = safe.replace(/[\u0000-\u001f]/g, '_')
  if (safe === '') safe = 'Sheet'
  if (safe.toLowerCase() === 'history') safe = `${safe}_`
  const suffix = index > 1 ? ` (${index})` : ''
  let head = safe.slice(0, MAX_SHEET_NAME - suffix.length)
  const last = head.charCodeAt(head.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) head = head.slice(0, -1)
  return (head.replace(/'+$/, '') || 'Sheet') + suffix
}

/**
 * Text of a cell in an XML document: markup characters escaped, characters XML 1.0 does not
 * allow written as OOXML `_xHHHH_` escapes (and literal `_xHHHH_` texts protected).
 */
export function xmlText(text: string): string {
  return (
    text
      .replace(/_(x[0-9A-Fa-f]{4}_)/g, '_x005F_$1')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      // Control characters (tab, line feed and carriage return are allowed), U+FFFE / U+FFFF
      // and lone surrogates.
      .replace(
        // eslint-disable-next-line no-control-regex -- control characters are what it escapes
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
        (char) => `_x${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`
      )
  )
}

/** Width (characters) a cell needs, for the column widths. */
export function displayLength(cell: ExcelCell): number {
  switch (cell.type) {
    case 'text': {
      const newline = cell.value.indexOf('\n')
      return newline === -1 ? cell.value.length : newline
    }
    case 'number':
      return String(cell.value).length
    case 'boolean':
      return 5
    case 'date':
      return 23
  }
}

/** Most characters of a cell in the export preview. */
const PREVIEW_CHARS = 80

/** Text shown for a cell in the export preview (long texts shortened). */
export function previewText(cell: ExcelCell | null): string {
  if (cell === null) return ''
  switch (cell.type) {
    case 'text': {
      const flat = cell.value.replace(/[\t\r\n]+/g, ' ')
      return flat.length > PREVIEW_CHARS ? `${flat.slice(0, PREVIEW_CHARS)}…` : flat
    }
    case 'number':
      return String(cell.value)
    case 'boolean':
      return cell.value ? 'TRUE' : 'FALSE'
    case 'date': {
      const iso = new Date(Math.round((cell.value - EPOCH_SERIAL) * MS_PER_DAY)).toISOString()
      return `${iso.slice(0, 10)} ${iso.slice(11, 23)}`
    }
  }
}
