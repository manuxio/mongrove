import { useTranslation } from 'react-i18next'
import { CheckIcon } from '@renderer/components/ui/icons'
import { cx } from '@renderer/components/ui/cx'
import { useSavedConnection } from '../connections/store'
import { EXPORT_STEPS, type ExportDraft, type ExportInit, type ExportStep } from './export-model'

/** Step list on the left of the export dialog (mockup 09). */
export function StepNav({
  step,
  reachable,
  onSelect
}: {
  step: ExportStep
  /** Steps the user may jump to (every previous step is complete). */
  reachable: (step: ExportStep) => boolean
  onSelect: (step: ExportStep) => void
}): React.JSX.Element {
  const { t } = useTranslation('importExport')
  const current = EXPORT_STEPS.indexOf(step)
  return (
    <nav aria-label={t('export.stepsLabel')}>
      <ol className="flex flex-col gap-1">
        {EXPORT_STEPS.map((item, index) => {
          const done = index < current
          const active = item === step
          return (
            <li key={item}>
              <button
                type="button"
                disabled={!reachable(item)}
                aria-current={active ? 'step' : undefined}
                onClick={() => onSelect(item)}
                className={cx(
                  'flex w-full items-center gap-3 rounded-control px-2.5 py-2 text-left disabled:opacity-50',
                  active ? 'bg-hover font-medium text-fg' : 'text-fg-muted enabled:hover:bg-hover'
                )}
              >
                <span
                  aria-hidden
                  className={cx(
                    'flex size-6 shrink-0 items-center justify-center rounded-full border text-ui-sm',
                    done || active
                      ? 'border-accent bg-accent-subtle text-accent-text'
                      : 'border-border-strong'
                  )}
                >
                  {done ? <CheckIcon className="size-3.5" /> : index + 1}
                </span>
                {t(`export.steps.${item}`)}
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** "Source" box under the steps: path, query, estimated documents. */
export function SourceSummary({
  init,
  draft,
  estimated
}: {
  init: ExportInit
  draft: ExportDraft
  estimated: number | null
}): React.JSX.Element {
  const { t } = useTranslation('importExport')
  const connection = useSavedConnection(init.connectionId)?.config.name ?? ''
  const parts = [connection, draft.database].filter((part) => part !== '')
  let what: string | null = null
  let query: string | null = null
  if (init.origin === 'tree') {
    if (draft.collections.length === 1) what = draft.collections[0] ?? null
    else if (draft.collections.length > 1) {
      what = t('summary.collections', { count: draft.collections.length })
    }
    if (draft.collections.length === 1 && draft.query.filter.trim() !== '') {
      query = draft.query.filter
    }
  } else if (init.origin === 'query') {
    what = init.collection
    if (init.query.filter.trim() !== '') query = init.query.filter
  } else if (init.origin === 'aggregation') {
    what = init.collection
    query = t('summary.pipeline', { count: init.stages.length })
  } else {
    what = t('summary.shellResult')
  }
  if (what) parts.push(what)

  return (
    <section
      aria-label={t('summary.title')}
      className="flex flex-col gap-1 rounded-panel border border-border p-3 text-ui-sm"
    >
      <h3 className="font-semibold">{t('summary.title')}</h3>
      <p className="break-words text-fg-muted">{parts.join(' › ')}</p>
      {query && (
        <p className="font-mono break-words text-fg-muted">{t('summary.query', { query })}</p>
      )}
      {draft.scope === 'page' && init.origin !== 'tree' && (
        <p className="text-fg-muted">{t('summary.pageOnly')}</p>
      )}
      {estimated !== null && (
        <p className="text-fg-muted">{t('summary.estimated', { count: estimated })}</p>
      )}
    </section>
  )
}
