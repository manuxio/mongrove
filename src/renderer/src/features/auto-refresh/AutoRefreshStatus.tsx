import { useTranslation } from 'react-i18next'
import { useFormat } from '@renderer/lib/i18n'
import { useNow } from '../states/use-now'
import type { OperationError } from '../query/state'
import { useOperationErrorText } from '../query/use-query-controller'
import { MAX_CONSECUTIVE_ERRORS } from './scheduler'
import type { AutoRefreshState } from './store'
import type { AutoRefreshControl } from './use-auto-refresh'
import { timeLeft, useIntervalText } from './use-interval-text'

/**
 * Status of auto-refresh in the result header (features/auto-refresh.md): *Refreshed at
 * 14:32:05*, or the error with *Retrying in 30 s*, or why it stopped. Nothing while off.
 */
export function AutoRefreshStatus({
  control
}: {
  control: AutoRefreshControl
}): React.JSX.Element | null {
  const { state } = control
  const errorText = useOperationErrorText()
  const { t } = useTranslation('results')
  if (state.status === 'stopped' && state.lastError) {
    const error = errorText(state.lastError)
    return (
      <span
        role="status"
        className="max-w-[36rem] truncate text-ui-sm text-danger"
        title={error.detail ?? error.title}
      >
        {t('autoRefresh.stopped', {
          count: MAX_CONSECUTIVE_ERRORS,
          error: error.detail ?? error.title
        })}
      </span>
    )
  }
  if (!control.on) return null
  if (state.lastError) return <Retrying state={state} error={state.lastError} />
  if (state.lastSuccessAt === null) return null
  return <RefreshedAt at={state.lastSuccessAt} />
}

function RefreshedAt({ at }: { at: number }): React.JSX.Element {
  const { t } = useTranslation('results')
  const { formatDateTime } = useFormat()
  return (
    <span role="status" className="text-ui-sm text-fg-muted tabular-nums">
      {t('autoRefresh.refreshedAt', { time: formatDateTime(at, { timeStyle: 'medium' }) })}
    </span>
  )
}

function Retrying({
  state,
  error
}: {
  state: AutoRefreshState
  error: OperationError
}): React.JSX.Element {
  const { t } = useTranslation('results')
  const text = useIntervalText()
  const errorText = useOperationErrorText()(error)
  // The server's own message says what went wrong; the generic title otherwise.
  const message = errorText.detail ?? errorText.title
  const now = useNow(1000)
  const left = timeLeft(state, now)
  return (
    <span
      role="status"
      className="max-w-[36rem] truncate text-ui-sm text-danger tabular-nums"
      title={errorText.detail ?? errorText.title}
    >
      {left === null
        ? message
        : t('autoRefresh.retryingIn', { error: message, remaining: text.remaining(left) })}
    </span>
  )
}
