import { useTranslation } from 'react-i18next'
import type { ConnectionTestResult } from '@shared/types/connection'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useErrorText } from './error-text'

export type TestState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'done'; result: ConnectionTestResult }
  | { status: 'failed'; error: unknown }

/** Inline result of "Test connection" (live region, so screen readers announce it). */
export function TestResult({ state }: { state: TestState }): React.JSX.Element {
  const { t } = useTranslation('connections')
  const errorText = useErrorText()

  let content: React.JSX.Element | null = null
  if (state.status === 'running') {
    content = <InlineStatus tone="busy">{t('test.running')}</InlineStatus>
  } else if (state.status === 'failed') {
    content = <InlineStatus tone="danger">{errorText(state.error)}</InlineStatus>
  } else if (state.status === 'done') {
    const { result } = state
    if (result.ok) {
      const topology =
        result.topology === 'replicaSet' && result.replicaSetName
          ? t('test.replicaSet', { name: result.replicaSetName })
          : t(`test.topology.${result.topology ?? 'unknown'}`)
      content = (
        <InlineStatus tone="success">
          {t('test.ok', { topology, ms: result.durationMs })}
        </InlineStatus>
      )
    } else {
      content = (
        <InlineStatus tone="danger">
          {result.error ? errorText(result.error) : t('errors.unknown')}
        </InlineStatus>
      )
    }
  }

  return (
    <div role="status" aria-live="polite" className="min-w-0 flex-1">
      {content}
    </div>
  )
}
