import { Component, type ErrorInfo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './Button'

export interface ErrorBoundaryProps {
  /**
   * `app`: full-screen message with "Reload window" (root of the window).
   * `panel`: inline message with Retry and the error details (one part of the window).
   */
  variant?: 'app' | 'panel'
  /** When it changes, a panel in error state tries again (e.g. another item selected). */
  resetKey?: unknown
  children: ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
}

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value))
}

/**
 * Catches render errors below it, so that one broken component does not blank the whole
 * window: shows a message in its place instead.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: toError(error) }
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[renderer] a component failed:', error, info.componentStack)
  }

  override componentDidUpdate(previous: ErrorBoundaryProps): void {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.reset()
  }

  reset = (): void => {
    this.setState({ error: null })
  }

  override render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    return this.props.variant === 'app' ? (
      <AppError error={error} />
    ) : (
      <PanelError error={error} onRetry={this.reset} />
    )
  }
}

function ErrorDetails({ error }: { error: Error }): React.JSX.Element {
  const { t } = useTranslation('common')
  return (
    <details className="w-full max-w-xl text-ui-sm text-fg-muted">
      <summary className="cursor-default select-none">{t('errorBoundary.details')}</summary>
      <pre className="mt-1 max-h-40 overflow-auto rounded-md border border-border bg-surface-muted p-2 font-mono break-words whitespace-pre-wrap select-text">
        {error.message || error.name}
      </pre>
    </details>
  )
}

function PanelError({ error, onRetry }: { error: Error; onRetry: () => void }): React.JSX.Element {
  const { t } = useTranslation('common')
  return (
    <div role="alert" className="flex flex-col items-start gap-2 p-4">
      <p className="font-medium text-fg">{t('errorBoundary.panelTitle')}</p>
      <Button size="sm" onClick={onRetry}>
        {t('actions.retry')}
      </Button>
      <ErrorDetails error={error} />
    </div>
  )
}

function AppError({ error }: { error: Error }): React.JSX.Element {
  const { t } = useTranslation('common')
  return (
    <div
      role="alert"
      className="flex h-full flex-col items-center justify-center gap-4 bg-surface p-8 text-center text-fg"
    >
      <h1 className="text-lg font-semibold">{t('errorBoundary.appTitle')}</h1>
      <p className="max-w-md text-fg-muted">{t('errorBoundary.appMessage')}</p>
      <Button variant="primary" onClick={() => window.location.reload()}>
        {t('errorBoundary.reload')}
      </Button>
      <ErrorDetails error={error} />
    </div>
  )
}
