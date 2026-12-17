import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import { WriteErrorDetails } from '../documents/WriteErrorDetails'
import { ConnectionLostState } from '../states/ConnectionLostState'
import { NotAllowedState } from '../states/NotAllowedState'
import { AlertIcon, SpinnerIcon } from '../results/icons'
import type { OperationError } from './state'
import { useOperationErrorText } from './use-query-controller'

interface RunningStateProps {
  title: string
  onStop: () => void
  /** When the operation started (Date.now()); defaults to when the state is first shown. */
  startedAt?: number
}

/** Spinner, elapsed time and Stop (mockup 14, "Running query"). */
export function RunningState({
  title,
  onStop,
  startedAt: operationStartedAt
}: RunningStateProps): React.JSX.Element {
  const { t } = useTranslation('results')
  // From the operation's start, so switching tabs does not reset the elapsed time.
  const [startedAt] = useState(() => operationStartedAt ?? Date.now())
  const [now, setNow] = useState(startedAt)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 100)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <div role="status" className="h-full">
      <EmptyState
        icon={<SpinnerIcon />}
        tone="accent"
        title={title}
        message={t('states.runningElapsed', { seconds: Math.max(0, now - startedAt) / 1000 })}
      >
        <Button variant="danger-outline" onClick={onStop}>
          {t('states.stopQuery')}
        </Button>
      </EmptyState>
    </div>
  )
}

interface ErrorStateProps {
  title?: string
  error: OperationError
  /**
   * The connection the operation ran on: with it, missing privileges and a lost connection
   * get their own states (features/error-states.md) instead of the generic error.
   */
  connectionId?: string
  /** Runs the operation again (offered once a lost connection answers again). */
  onRetry?: () => void
  children?: React.ReactNode
}

/** A failed operation: translated error code and, for server errors, the server message. */
export function ErrorState({
  title,
  error,
  connectionId,
  onRetry,
  children
}: ErrorStateProps): React.JSX.Element {
  if (connectionId !== undefined && error.code === QUERY_ERROR_CODES.notAuthorized) {
    return (
      <NotAllowedState connectionId={connectionId} message={error.message}>
        {children}
      </NotAllowedState>
    )
  }
  if (connectionId !== undefined && error.code === QUERY_ERROR_CODES.connectionLost) {
    return (
      <ConnectionLostState connectionId={connectionId} message={error.message} onRetry={onRetry} />
    )
  }
  return (
    <GenericErrorState title={title} error={error}>
      {children}
    </GenericErrorState>
  )
}

function GenericErrorState({
  title,
  error,
  children
}: Pick<ErrorStateProps, 'title' | 'error' | 'children'>): React.JSX.Element {
  const errorText = useOperationErrorText()(error)
  return (
    <div role="alert" className="h-full">
      <EmptyState
        icon={<AlertIcon />}
        tone="danger"
        title={title ?? errorText.title}
        message={title ? errorText.title : undefined}
      >
        {errorText.detail && <CodeBlock>{errorText.detail}</CodeBlock>}
        <WriteErrorDetails details={error.details} className="w-full max-w-2xl text-left" />
        {children}
      </EmptyState>
    </div>
  )
}
