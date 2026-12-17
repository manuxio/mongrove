import type { ExplainVerbosity } from '@shared/types/explain'

/** What the Explain view shows below the summary: the visual plan or the raw output. */
export type ExplainViewMode = 'plan' | 'raw'

/** Display choices of a tab's Explain view, kept with the tab while it is open. */
export interface ExplainDisplay {
  view: ExplainViewMode
  /** Run explain with `allPlansExecution` (trial statistics of rejected plans). */
  allPlans: boolean
}

export const DEFAULT_EXPLAIN_DISPLAY: ExplainDisplay = { view: 'plan', allPlans: false }

export function explainVerbosity(display: ExplainDisplay): ExplainVerbosity {
  return display.allPlans ? 'allPlansExecution' : 'executionStats'
}
