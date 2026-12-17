import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExplainPlanNode } from '@shared/types/explain'
import { ChevronDownIcon, ChevronRightIcon } from '@renderer/components/ui/icons'
import { cx } from '@renderer/components/ui/cx'
import { useFormat } from '@renderer/lib/i18n'
import { describeStage } from './describe-stage'
import { PlanStageCard } from './PlanStageCard'
import {
  isPlanKey,
  navigatePlan,
  planRows,
  toggleStage,
  type PlanNavState,
  type PlanRow
} from './plan-rows'

/** Indentation of one column, in px. */
const INDENT = 28

/** x of the connector line of a column: the centre of its 20 px chevron. */
const lineX = (column: number): number => column * INDENT + 9

/**
 * A plan as a tree of stage cards, final stage on top. One tab stop (`role="tree"` with
 * `aria-activedescendant`); arrows move between stages and expand or collapse their inputs.
 */
export function PlanTree({
  root,
  ariaLabel
}: {
  root: ExplainPlanNode
  /** Already translated. */
  ariaLabel: string
}): React.JSX.Element {
  const { t } = useTranslation('results')
  const { formatNumber, locale } = useFormat()
  const baseId = useId()
  const [nav, setNav] = useState<PlanNavState>({ focusedId: null, collapsed: new Set() })
  const rows = useMemo(() => planRows(root, nav.collapsed), [root, nav.collapsed])
  const domId = (id: string): string => `${baseId}-${id}`
  const focusedVisible = rows.some((row) => row.node.id === nav.focusedId)

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (isPlanKey(event.key)) {
      event.preventDefault()
      const next = navigatePlan(rows, nav, event.key)
      setNav(next)
      if (next.focusedId !== null) {
        document.getElementById(domId(next.focusedId))?.scrollIntoView({ block: 'nearest' })
      }
    } else if ((event.key === 'Enter' || event.key === ' ') && nav.focusedId !== null) {
      const row = rows.find((candidate) => candidate.node.id === nav.focusedId)
      if (row?.expandable) {
        event.preventDefault()
        setNav(toggleStage(nav, row.node.id))
      }
    }
  }

  return (
    <div
      role="tree"
      aria-label={ariaLabel}
      aria-activedescendant={
        focusedVisible && nav.focusedId !== null ? domId(nav.focusedId) : undefined
      }
      tabIndex={0}
      onKeyDown={onKeyDown}
      onFocus={() => {
        if (!focusedVisible && rows[0]) setNav({ ...nav, focusedId: rows[0].node.id })
      }}
      className="group flex flex-col gap-2 rounded-panel outline-none"
    >
      {rows.map((row) => (
        <PlanTreeRow
          key={row.node.id}
          id={domId(row.node.id)}
          row={row}
          focused={row.node.id === nav.focusedId}
          expanded={row.expandable && !nav.collapsed.has(row.node.id)}
          label={describeStage(row.node, t, locale, (value) => formatNumber(value))}
          toggleLabel={t('explain.stage.toggle')}
          onSelect={() => setNav({ ...nav, focusedId: row.node.id })}
          onToggle={() => setNav(toggleStage({ ...nav, focusedId: row.node.id }, row.node.id))}
        />
      ))}
    </div>
  )
}

function PlanTreeRow({
  id,
  row,
  focused,
  expanded,
  label,
  toggleLabel,
  onSelect,
  onToggle
}: {
  id: string
  row: PlanRow
  focused: boolean
  expanded: boolean
  label: string
  toggleLabel: string
  onSelect: () => void
  onToggle: () => void
}): React.JSX.Element {
  return (
    <div
      id={id}
      role="treeitem"
      aria-level={row.level}
      aria-posinset={row.position}
      aria-setsize={row.siblings}
      aria-expanded={row.expandable ? expanded : undefined}
      aria-selected={focused}
      aria-label={label}
      onClick={onSelect}
      style={{ paddingLeft: row.indent * INDENT }}
      className="relative flex items-start gap-1"
    >
      {/* Connectors (decorative): lines from a stage to its inputs, in the chevron column. */}
      {row.guides.map((column) => (
        <span
          key={column}
          aria-hidden="true"
          style={{ left: lineX(column) }}
          className="absolute -top-2 bottom-0 border-l border-border-strong"
        />
      ))}
      {row.lineBelow && (
        <span
          aria-hidden="true"
          style={{ left: lineX(row.indent) }}
          className="absolute top-7 bottom-0 border-l border-border-strong"
        />
      )}
      {row.level > 1 &&
        (row.chained ? (
          <span
            aria-hidden="true"
            style={{ left: lineX(row.indent) }}
            className="absolute -top-2 h-4 border-l border-border-strong"
          />
        ) : (
          <span
            aria-hidden="true"
            style={{ left: lineX(row.indent - 1), width: INDENT - 9 }}
            className="absolute -top-2 h-[1.625rem] rounded-bl-md border-b border-l border-border-strong"
          />
        ))}
      {row.expandable ? (
        <button
          type="button"
          tabIndex={-1}
          title={toggleLabel}
          aria-hidden="true"
          onClick={(event) => {
            event.stopPropagation()
            onToggle()
          }}
          className="relative z-10 mt-2 flex size-5 shrink-0 items-center justify-center rounded-chip text-fg-muted hover:bg-hover hover:text-fg"
        >
          {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
        </button>
      ) : (
        <span aria-hidden="true" className="size-5 shrink-0" />
      )}
      <div
        className={cx(
          'flex min-w-0 flex-1 rounded-panel',
          focused && 'group-focus-visible:ring-2 group-focus-visible:ring-focus'
        )}
      >
        <PlanStageCard node={row.node} />
      </div>
    </div>
  )
}
