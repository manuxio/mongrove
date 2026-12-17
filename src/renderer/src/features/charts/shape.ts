/** Shapes the documents for the chart type chosen, or says which field is missing. */
import type { ChartSettings } from './settings'
import { shapeBars } from './shape-bars'
import { shapeHeatmap } from './shape-heatmap'
import { shapeHistogram } from './shape-histogram'
import { shapeScatter } from './shape-scatter'
import { shapeSingle } from './shape-single'
import { shapeTimeSeries } from './shape-timeseries'
import type { ChartShape } from './shape-types'

/** What a chart needs and has not got: a date, a number, a category or numbers on X and Y. */
export type MissingField = 'date' | 'number' | 'category' | 'numberOrDate' | 'xy'

export function missingField(settings: ChartSettings): MissingField | null {
  switch (settings.type) {
    case 'timeseries':
      return settings.timeseries.x === '' ? 'date' : null
    case 'histogram':
      return settings.histogram.field === '' ? 'numberOrDate' : null
    case 'bars':
      return settings.bars.category === '' ? 'category' : null
    case 'scatter':
      return settings.scatter.x === '' || settings.scatter.y === '' ? 'xy' : null
    case 'heatmap':
      return settings.heatmap.field === '' ? 'date' : null
    case 'single':
      return settings.single.aggregate !== 'count' && settings.single.field === '' ? 'number' : null
  }
}

export function shapeChart(documents: readonly unknown[], settings: ChartSettings): ChartShape {
  switch (settings.type) {
    case 'timeseries':
      return shapeTimeSeries(documents, settings.timeseries, settings.timeZone)
    case 'histogram':
      return shapeHistogram(documents, settings.histogram)
    case 'bars':
      return shapeBars(documents, settings.bars)
    case 'scatter':
      return shapeScatter(documents, settings.scatter)
    case 'heatmap':
      return shapeHeatmap(documents, settings.heatmap, settings.timeZone)
    case 'single':
      return shapeSingle(documents, settings.single)
  }
}

/** True when the shape has nothing to draw. */
export function isEmptyShape(shape: ChartShape): boolean {
  switch (shape.kind) {
    case 'timeseries':
    case 'scatter':
      return shape.series.every((s) => s.points.length === 0)
    case 'histogram':
      return shape.bins.length === 0
    case 'bars':
      return shape.bars.length === 0
    case 'heatmap':
      return shape.cells.length === 0
    case 'single':
      return shape.value === null
  }
}
