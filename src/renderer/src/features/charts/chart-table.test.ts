import { describe, expect, it } from 'vitest'
import { buildChartTable, tableToCsv, type TableLabels } from './chart-table'

const labels: TableLabels = {
  x: 'at',
  y: 'Count',
  series: 'Series',
  from: 'From',
  to: 'To',
  count: 'Count',
  category: 'status',
  weekday: 'Weekday',
  hour: 'Hour',
  other: 'Other',
  valueName: 'Count',
  weekdayName: (day) => ['Mon', 'Tue'][day] ?? '?'
}

describe('buildChartTable', () => {
  it('makes a wide table of bucketed series', () => {
    const table = buildChartTable(
      {
        kind: 'timeseries',
        bucket: 'day',
        sampled: false,
        plotted: 3,
        skipped: 0,
        series: [
          {
            name: 'a',
            other: false,
            points: [
              [0, 1],
              [10, 2]
            ]
          },
          { name: '', other: true, points: [[10, 5]] }
        ]
      },
      labels
    )
    expect(table.columns).toEqual(['at', 'a', 'Other'])
    expect(table.rows).toEqual([
      [{ time: 0 }, 1, null],
      [{ time: 10 }, 2, 5]
    ])
  })

  it('lists bars with Other', () => {
    const table = buildChartTable(
      {
        kind: 'bars',
        plotted: 2,
        skipped: 0,
        bars: [
          { label: 'x', value: 1, other: false },
          { label: '', value: 1, other: true }
        ]
      },
      labels
    )
    expect(table.rows).toEqual([
      ['x', 1],
      ['Other', 1]
    ])
  })

  it('lists heatmap cells with weekday names', () => {
    const table = buildChartTable(
      { kind: 'heatmap', plotted: 1, skipped: 0, cells: [[9, 1, 4]], min: 4, max: 4 },
      labels
    )
    expect(table.rows).toEqual([['Tue', 9, 4]])
  })
})

describe('tableToCsv', () => {
  it('quotes fields, writes ISO times and plain numbers', () => {
    const csv = tableToCsv({
      columns: ['a', 'b,c'],
      rows: [
        [{ time: 0 }, 'say "hi"'],
        [1.5, null]
      ]
    })
    expect(csv).toBe('a,"b,c"\r\n1970-01-01T00:00:00.000Z,"say ""hi"""\r\n1.5,\r\n')
  })
})
