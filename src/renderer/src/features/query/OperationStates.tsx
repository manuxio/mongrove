import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { AlertIcon, SpinnerIcon } from '../results/icons'
import type { OperationError } from './state'
import { useOperationErrorText } from './use-query-controller'

interface RunningStateProps {
  title: string
  onStop: () => void
}

/** Spinner, elapsed time and Stop (mockup 14, "Running query"). */
export function RunningState({ title, onStop }: RunningStateProps): React.JSX.Element {
  const { t } = useTranslation('results')
  const [startedAt] = useState(() => Date.now())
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
        message={t('states.runningElapsed', { seconds: (now - startedAt) / 1000 })}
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
  children?: React.ReactNode
}

/** A failed operation: translated error code and, for server errors, the server message. */
export function ErrorState({ title, error, children }: ErrorStateProps): React.JSX.Element {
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
        {children}
      </EmptyState>
    </div>
  )
}
