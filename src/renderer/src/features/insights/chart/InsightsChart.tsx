/**
 * An ECharts drawing for the statistics and schema views. Loaded lazily (`React.lazy`) so the
 * library stays out of the main bundle; only bar series, grid, legend and tooltip are
 * registered, with the canvas renderer.
 */
import { useEffect, useRef } from 'react'
import { init, use as registerModules, type ECharts } from 'echarts/core'
import { BarChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import type { InsightsChartOption } from './chart-options'

registerModules([BarChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

export interface InsightsChartProps {
  option: InsightsChartOption
  /** Accessible description (already translated). */
  label: string
}

export default function InsightsChart({ option, label }: InsightsChartProps): React.JSX.Element {
  const container = useRef<HTMLDivElement>(null)
  const chart = useRef<ECharts | null>(null)

  useEffect(() => {
    const element = container.current
    if (!element) return
    const instance = init(element, undefined, { renderer: 'canvas' })
    chart.current = instance
    const observer = new ResizeObserver(() => instance.resize())
    observer.observe(element)
    return () => {
      observer.disconnect()
      instance.dispose()
      chart.current = null
    }
  }, [])

  useEffect(() => {
    chart.current?.setOption(option, { notMerge: true })
  }, [option])

  return <div ref={container} role="img" aria-label={label} className="h-full w-full" />
}
