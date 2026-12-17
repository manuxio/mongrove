import { lazy, Suspense } from 'react'
import { SpinnerIcon } from '@renderer/components/ui/icons'
import type { InsightsChartProps } from './InsightsChart'

const InsightsChart = lazy(() => import('./InsightsChart'))

/** The chart, loaded on first use; a spinner while the chart library loads. */
export function LazyInsightsChart(props: InsightsChartProps): React.JSX.Element {
  return (
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center text-fg-muted [&_svg]:size-4">
          <SpinnerIcon />
        </div>
      }
    >
      <InsightsChart {...props} />
    </Suspense>
  )
}
