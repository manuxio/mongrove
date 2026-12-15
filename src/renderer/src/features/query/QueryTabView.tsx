import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { canWrite } from '../access/permissions'
import { useAccessContext } from '../access/hooks'
import { useSavedConnection } from '../connections/store'
import type { QueryTab } from '../tabs/types'
import { QueryFieldsForm } from './QueryFieldsForm'
import { QueryToolbar } from './QueryToolbar'
import { ResultPanel } from './ResultPanel'
import { runningOperations } from './state'
import { useQueryController } from './use-query-controller'

/**
 * Content of a collection query tab, below the breadcrumb and warning bar (PROJECT.md §4):
 * toolbar, query fields and result tabs. State lives in the per-tab store, so switching tabs
 * keeps fields, results, page and view.
 *
 * Shortcuts: Ctrl+Enter anywhere in the tab, and F5 while the focus is in the tab, run the
 * query.
 */
export function QueryTabView({ tab }: { tab: QueryTab }): React.JSX.Element {
  const { t } = useTranslation('query')
  const controller = useQueryController(tab)
  const { state, update, validation } = controller
  const connection = useSavedConnection(tab.connectionId)
  const running = runningOperations(state).length > 0
  const access = useAccessContext()
  // Read-only access locks the tab whatever its own lock says.
  const writable = canWrite(access, connection)

  // A tab opened from the tree runs its query once, when first shown.
  const { autoRun } = state
  const { run } = controller
  useEffect(() => {
    if (!autoRun) return
    update((s) => ({ ...s, autoRun: false }))
    run()
  }, [autoRun, run, update])

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const runShortcut =
      (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.altKey) ||
      (event.key === 'F5' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey)
    if (!runShortcut) return
    event.preventDefault()
    event.stopPropagation()
    // run() validates the fields again (the shown validation is debounced).
    controller.run()
  }

  return (
    <div
      role="region"
      aria-label={t('tab.label', { collection: tab.collection })}
      onKeyDown={onKeyDown}
      className="flex h-full min-h-0 flex-col gap-3 px-4 pt-2 pb-4"
    >
      <QueryToolbar
        canRun={validation.valid}
        running={running}
        onRun={controller.run}
        onRunCount={controller.runCountOnly}
        onStop={controller.stop}
        readPreference={state.readPreference}
        connectionReadPreference={connection?.config.readPreference ?? 'primary'}
        onReadPreferenceChange={(readPreference) => update((s) => ({ ...s, readPreference }))}
        timeoutMs={state.timeoutMs}
        connectionTimeoutMs={connection?.config.maxTimeMS}
        timeoutValid={validation.timeoutValid}
        onTimeoutChange={(timeoutMs) => update((s) => ({ ...s, timeoutMs }))}
      />
      <QueryFieldsForm
        fields={state.fields}
        validation={validation}
        onChange={controller.setFields}
      />
      <ResultPanel
        controller={controller}
        tab={tab}
        connection={connection}
        readOnly={tab.readOnly || !writable}
      />
    </div>
  )
}
