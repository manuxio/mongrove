import { useTranslation } from 'react-i18next'
import { QUERY_ERROR_CODES, SERVER_MESSAGE_CODES } from '@shared/query/error-codes'
import { Button } from '@renderer/components/ui/Button'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { AlertIcon } from '@renderer/components/ui/icons'
import type { ErrorInfo } from '../../explorer/errors'
import { ConnectionLostState } from '../../states/ConnectionLostState'
import { NotAllowedState } from '../../states/NotAllowedState'

/**
 * A view that could not load at all (features/error-states.md): connection lost, not allowed
 * with this user, or the error with the server message and Retry.
 */
export function StatsErrorState({
  connectionId,
  error,
  title,
  onRetry
}: {
  connectionId: string
  error: ErrorInfo
  title: string
  onRetry: () => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation('insights')
  if (error.code === QUERY_ERROR_CODES.connectionLost) {
    return (
      <ConnectionLostState connectionId={connectionId} message={error.message} onRetry={onRetry} />
    )
  }
  if (error.code === QUERY_ERROR_CODES.notAuthorized) {
    return <NotAllowedState connectionId={connectionId} message={error.message} />
  }
  const message = i18n.exists(error.code) ? t(error.code) : error.message
  const detail = SERVER_MESSAGE_CODES.includes(error.code) ? error.message : null
  return (
    <div role="alert" className="h-full">
      <EmptyState icon={<AlertIcon />} tone="danger" title={title} message={message}>
        {detail && <CodeBlock label={t('common.serverMessage')}>{detail}</CodeBlock>}
        <Button onClick={onRetry}>{t('common.retry')}</Button>
      </EmptyState>
    </div>
  )
}
