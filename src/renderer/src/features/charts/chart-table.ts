/**
 * The data behind a chart (features/query-charts.md, *Table* and CSV export): one table per
 * shape, with raw cells (times as ms) so that the Table formats them for the reader and the
 * CSV keeps exact, locale-independent values.
 */
import type { ChartShape } from './shape-types'

export type TableCell = string | number | { time: number } | null

export interface ChartTable {
  columns: string[]
  rows: TableCell[][]
}

/** Column titles and fixed names, already translated. */
export interface TableLabels {
  /** X / date field name. */
  x: string
  /** Y field name, or "Count". */
  y: string
  series: string
  from: string
  to: string
  count: string
  category: string
  weekday: string
  hour: string
  other: string
  /** Name of the only series. */
  valueName: string
  weekdayName: (day: number) => string
}

const time = (ms: number): TableCell => ({ time: ms })

export function buildChartTable(shape: ChartShape, labels: TableLabels): ChartTable {
  const seriesName = (s: { name: string; other: boolean }): string =>
    s.other ? labels.other : s.name === '' ? labels.valueName : s.name
  switch (shape.kind) {
    case 'timeseries': {
      if (shape.bucket !== null) {
        const times = [...new Set(shape.series.flatMap((s) => s.points.map((p) => p[0])))].sort(
          (a, b) => a - b
        )
        const lookup = shape.series.map((s) => new Map(s.points.map((p) => [p[0], p[1]])))
        return {
          columns: [labels.x, ...shape.series.map(seriesName)],
          rows: times.map((t) => [time(t), ...lookup.map((m) => m.get(t) ?? null)])
        }
      }
      const multi = shape.series.length > 1
      return {
        columns: multi ? [labels.x, labels.series, labels.y] : [labels.x, labels.y],
        rows: shape.series
          .flatMap((s) =>
            s.points.map((p, i): [number, TableCell[]] => {
              const value: TableCell = s.exact?.[i] ?? p[1]
              return [p[0], multi ? [time(p[0]), seriesName(s), value] : [time(p[0]), value]]
            })
          )
          .sort((a, b) => a[0] - b[0])
          .map(([, row]) => row)
      }
    }
    case 'histogram':
      return {
        columns: [labels.from, labels.to, labels.count],
        rows: shape.bins.map((bin) =>
          shape.time ? [time(bin.from), time(bin.to), bin.count] : [bin.from, bin.to, bin.count]
        )
      }
    case 'bars':
      return {
        columns: [labels.category, labels.y],
        rows: shape.bars.map((bar) => [bar.other ? labels.other : bar.label, bar.value])
      }
    case 'scatter': {
      const multi = shape.series.length > 1
      const cell = (value: number, isTime: boolean): TableCell => (isTime ? time(value) : value)
      return {
        columns: multi ? [labels.series, labels.x, labels.y] : [labels.x, labels.y],
        rows: shape.series.flatMap((s) =>
          s.points.map((p) => {
            const xy = [cell(p[0], shape.xTime), cell(p[1], shape.yTime)]
            return multi ? [seriesName(s), ...xy] : xy
          })
        )
      }
    }
    case 'heatmap':
      return {
        columns: [labels.weekday, labels.hour, labels.y],
        rows: shape.cells.map(([hour, day, value]) => [labels.weekdayName(day), hour, value])
      }
    case 'single':
      return { columns: [labels.y], rows: [[shape.exact ?? shape.value]] }
  }
}

function csvField(cell: TableCell): string {
  if (cell === null) return ''
  const text =
    typeof cell === 'object'
      ? new Date(cell.time).toISOString()
      : typeof cell === 'number'
        ? String(cell)
        : cell
  return /[",\r\n]/.test(text) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** RFC 4180 CSV (CRLF line ends), times in ISO 8601 UTC, numbers unformatted. */
export function tableToCsv(table: ChartTable): string {
  const lines = [table.columns, ...table.rows].map((row) => row.map(csvField).join(','))
  return `${lines.join('\r\n')}\r\n`
}
