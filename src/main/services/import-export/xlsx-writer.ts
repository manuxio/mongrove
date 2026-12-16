/**
 * Excel workbook writer (features/import-export.md, "Excel"): a streaming SpreadsheetML
 * (.xlsx) writer on top of the zip writer, without dependency. Rows go straight into the
 * deflated worksheet entry (inline strings, no shared-strings table kept in memory), so a
 * large export never holds more than the first documents used for the columns and widths.
 * A full worksheet (1,048,576 rows with the header) continues on a new one.
 */
import type { Document } from 'bson'
import { IMPORT_EXPORT_ERROR_CODES, type ExportOptions } from '@shared/types/import-export'
import { IpcRequestError } from '../../ipc/errors'
import { collectPaths, valueAtPath } from './csv-values'
import type { ChunkSink } from './sinks'
import type { DocumentWriter, WriterSummary } from './writers'
import {
  EXCEL_MAX_CELL_CHARS,
  EXCEL_MAX_COLUMNS,
  EXCEL_MAX_ROWS,
  columnName,
  displayLength,
  excelCell,
  sheetName,
  truncateCellText,
  xmlText,
  type ExcelCell
} from './xlsx-values'
import { ZipWriter, type ZipLimits } from './zip-writer'

/** Documents buffered to find the columns (without a field list) and their widths. */
export const XLSX_SAMPLE = 100
const MIN_WIDTH = 8
const MAX_WIDTH = 60
/** Bytes of worksheet XML gathered before writing them to the zip entry. */
const FLUSH_BYTES = 64 * 1024

/** Limits of Excel; tests lower them. */
export interface XlsxLimits {
  rows: number
  columns: number
  cellChars: number
  zip?: ZipLimits
}

export const XLSX_LIMITS: Readonly<XlsxLimits> = {
  rows: EXCEL_MAX_ROWS,
  columns: EXCEL_MAX_COLUMNS,
  cellChars: EXCEL_MAX_CELL_CHARS
}

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const NS_PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml'

/** Every `.xml` part is a worksheet unless overridden: the sheets need not be known first. */
const CONTENT_TYPES =
  `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  `<Default Extension="xml" ContentType="${CT}.worksheet+xml"/>` +
  `<Override PartName="/xl/workbook.xml" ContentType="${CT}.sheet.main+xml"/>` +
  `<Override PartName="/xl/styles.xml" ContentType="${CT}.styles+xml"/>` +
  '</Types>'

const ROOT_RELS =
  `${XML_HEAD}<Relationships xmlns="${NS_PKG_REL}">` +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
  '</Relationships>'

/** Styles: 0 default, 1 bold (header), 2 date and time (UTC wall clock, milliseconds). */
const STYLES =
  `${XML_HEAD}<styleSheet xmlns="${NS_MAIN}">` +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd\\ hh:mm:ss.000"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
  '<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>'

const STYLE_HEADER = 1
const STYLE_DATE = 2

function attribute(text: string): string {
  return xmlText(text)
}

interface SheetInfo {
  name: string
  /** Rows written, header included. */
  rows: number
}

export class XlsxWriter implements DocumentWriter {
  private readonly zip: ZipWriter
  private fields: string[] | null
  private readonly pending: Document[] = []
  private columns: string[] = []
  private widths: number[] = []
  private started = false
  private entry: ChunkSink | null = null
  private buffer = ''
  private readonly sheets: SheetInfo[] = []
  private truncated = 0

  constructor(
    sink: ChunkSink,
    private readonly options: ExportOptions,
    /** Base of the worksheet names (the collection). */
    private readonly baseName: string,
    private readonly limits: XlsxLimits = XLSX_LIMITS
  ) {
    this.zip = ZipWriter.into(sink, limits.zip)
    this.fields = options.fields.length > 0 ? [...options.fields] : null
  }

  async write(document: Document): Promise<void> {
    if (!this.started) {
      this.pending.push(document)
      if (this.pending.length >= XLSX_SAMPLE) await this.start()
      return
    }
    await this.row(document)
  }

  async end(): Promise<void> {
    if (!this.started) await this.start()
    await this.closeSheet()
    await this.writePart('xl/workbook.xml', this.workbookXml())
    await this.writePart('xl/_rels/workbook.xml.rels', this.workbookRelsXml())
    await this.zip.finish()
  }

  summary(): WriterSummary {
    return { sheets: this.sheets.length, truncatedCells: this.truncated }
  }

  /** Columns and widths from the buffered documents, then the fixed parts and sheet 1. */
  private async start(): Promise<void> {
    this.started = true
    this.columns = this.fields ?? collectPaths(this.pending, this.options.flatten)
    if (this.columns.length > this.limits.columns) {
      throw new IpcRequestError(
        IMPORT_EXPORT_ERROR_CODES.tooManyColumns,
        `More than ${this.limits.columns} columns`
      )
    }
    this.widths = this.columns.map((column) => column.length)
    for (const document of this.pending) {
      this.columns.forEach((path, i) => {
        const cell = excelCell(valueAtPath(document, path))
        if (cell) this.widths[i] = Math.max(this.widths[i] ?? 0, displayLength(cell))
      })
    }
    this.widths = this.widths.map((width) => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width + 2)))
    await this.writePart('[Content_Types].xml', CONTENT_TYPES)
    await this.writePart('_rels/.rels', ROOT_RELS)
    await this.writePart('xl/styles.xml', STYLES)
    await this.openSheet()
    const buffered = this.pending.splice(0)
    for (const document of buffered) await this.row(document)
  }

  private async writePart(name: string, xml: string): Promise<void> {
    const part = await this.zip.openEntry(name)
    await part.write(Buffer.from(xml, 'utf8'))
    await part.close()
  }

  private get hasHeader(): boolean {
    return this.columns.length > 0
  }

  private async openSheet(): Promise<void> {
    const index = this.sheets.length + 1
    this.sheets.push({ name: sheetName(this.baseName, index), rows: 0 })
    this.entry = await this.zip.openEntry(`xl/worksheets/sheet${index}.xml`)
    let xml = `${XML_HEAD}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">`
    xml += '<sheetViews><sheetView workbookViewId="0"'
    xml += index === 1 ? ' tabSelected="1">' : '>'
    if (this.hasHeader) {
      xml +=
        '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
        '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/>'
    }
    xml += '</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>'
    if (this.hasHeader) {
      xml += '<cols>'
      this.widths.forEach((width, i) => {
        xml += `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`
      })
      xml += '</cols>'
    }
    xml += '<sheetData>'
    this.buffer = xml
    if (this.hasHeader) {
      this.appendRow(
        this.columns.map((column) => ({ type: 'text', value: column })),
        STYLE_HEADER
      )
    }
  }

  private async closeSheet(): Promise<void> {
    const sheet = this.sheets[this.sheets.length - 1]
    if (!this.entry || !sheet) return
    this.buffer += '</sheetData>'
    if (this.hasHeader) {
      this.buffer += `<autoFilter ref="${this.filterRange(sheet)}"/>`
    }
    this.buffer += '</worksheet>'
    await this.flush(true)
    await this.entry.close()
    this.entry = null
  }

  private filterRange(sheet: SheetInfo): string {
    return `A1:${columnName(this.columns.length - 1)}${Math.max(1, sheet.rows)}`
  }

  private async row(document: Document): Promise<void> {
    const sheet = this.sheets[this.sheets.length - 1]
    if (sheet && sheet.rows >= this.limits.rows) {
      await this.closeSheet()
      await this.openSheet()
    }
    this.appendRow(this.columns.map((path) => excelCell(valueAtPath(document, path))))
    if (this.buffer.length >= FLUSH_BYTES) await this.flush()
  }

  private appendRow(cells: (ExcelCell | null)[], style?: number): void {
    const sheet = this.sheets[this.sheets.length - 1] as SheetInfo
    sheet.rows++
    const r = sheet.rows
    let xml = `<row r="${r}">`
    cells.forEach((cell, i) => {
      if (cell === null) return
      const ref = `${columnName(i)}${r}`
      const s =
        style !== undefined ? ` s="${style}"` : cell.type === 'date' ? ` s="${STYLE_DATE}"` : ''
      switch (cell.type) {
        case 'number':
        case 'date':
          xml += `<c r="${ref}"${s}><v>${cell.value}</v></c>`
          break
        case 'boolean':
          xml += `<c r="${ref}"${s} t="b"><v>${cell.value ? 1 : 0}</v></c>`
          break
        case 'text': {
          const { text, truncated } = truncateCellText(cell.value, this.limits.cellChars)
          if (truncated) this.truncated++
          xml += `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlText(text)}</t></is></c>`
          break
        }
      }
    })
    this.buffer += `${xml}</row>`
  }

  private async flush(force = false): Promise<void> {
    if (!this.entry || (!force && this.buffer.length < FLUSH_BYTES)) return
    const text = this.buffer
    this.buffer = ''
    if (text !== '') await this.entry.write(Buffer.from(text, 'utf8'))
  }

  private workbookXml(): string {
    let sheets = ''
    let names = ''
    this.sheets.forEach((sheet, i) => {
      sheets += `<sheet name="${attribute(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
      if (this.hasHeader) {
        const quoted = `'${sheet.name.replace(/'/g, "''")}'`
        const [from, to] = this.filterRange(sheet).split(':') as [string, string]
        const absolute = (ref: string): string => ref.replace(/^([A-Z]+)(\d+)$/, '$$$1$$$2')
        names +=
          `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">` +
          `${xmlText(quoted)}!${absolute(from)}:${absolute(to)}</definedName>`
      }
    })
    return (
      `${XML_HEAD}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">` +
      '<bookViews><workbookView/></bookViews>' +
      `<sheets>${sheets}</sheets>` +
      (names === '' ? '' : `<definedNames>${names}</definedNames>`) +
      '</workbook>'
    )
  }

  private workbookRelsXml(): string {
    let rels = ''
    this.sheets.forEach((_sheet, i) => {
      rels +=
        `<Relationship Id="rId${i + 1}" Type="${NS_REL}/worksheet" ` +
        `Target="worksheets/sheet${i + 1}.xml"/>`
    })
    const styles = this.sheets.length + 1
    rels += `<Relationship Id="rId${styles}" Type="${NS_REL}/styles" Target="styles.xml"/>`
    return `${XML_HEAD}<Relationships xmlns="${NS_PKG_REL}">${rels}</Relationships>`
  }
}
