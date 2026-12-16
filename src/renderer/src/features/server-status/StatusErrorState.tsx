import { useTranslation } from 'react-i18next'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import { SERVER_STATUS_ERROR_CODES } from '@shared/types/server-status'
import { Button } from '@renderer/components/ui/Button'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { AlertIcon, LockIcon } from '@renderer/components/ui/icons'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { copyText } from '@renderer/lib/clipboard'
import type { ErrorInfo } from '../explorer/errors'

/** Codes whose message is the server's own: shown under the translated text. */
const SERVER_MESSAGE_CODES: readonly string[] = [
  QUERY_ERROR_CODES.server,
  QUERY_ERROR_CODES.timeout,
  QUERY_ERROR_CODES.notAuthorized,
  QUERY_ERROR_CODES.connectionLost,
  SERVER_STATUS_ERROR_CODES.notAllowed,
  SERVER_STATUS_ERROR_CODES.notSupported
]

/** Missing privileges, from the server status commands or from any other request. */
function isNotAllowed(error: ErrorInfo): boolean {
  return (
    error.code === SERVER_STATUS_ERROR_CODES.notAllowed ||
    error.code === QUERY_ERROR_CODES.notAuthorized
  )
}

function useErrorTexts(error: ErrorInfo): { title: string; message: string; detail?: string } {
  const { t, i18n } = useTranslation('serverStatus')
  const detail = SERVER_MESSAGE_CODES.includes(error.code) ? error.message : undefined
  if (isNotAllowed(error)) {
    return { title: t('errors.notAllowedTitle'), message: t('errors.notAllowed'), detail }
  }
  if (error.code === SERVER_STATUS_ERROR_CODES.notSupported) {
    return { title: t('errors.notSupportedTitle'), message: t('errors.notSupported'), detail }
  }
  const message = i18n.exists(error.code) ? t(error.code) : error.message
  return { title: t('errors.failedTitle'), message, detail }
}

/**
 * A panel that could not load (mockup 14): "Not allowed with this user" for missing
 * privileges, "Not available here" for unsupported deployments, else the error.
 */
export function StatusErrorState({
  error,
  onRetry
}: {
  error: ErrorInfo
  onRetry?: () => void
}): React.JSX.Element {
  const { t } = useTranslation('serverStatus')
  const texts = useErrorTexts(error)
  const notAllowed = isNotAllowed(error)
  return (
    <div role="alert" className="h-full">
      <EmptyState
        icon={notAllowed ? <LockIcon /> : <AlertIcon />}
        tone={notAllowed ? 'neutral' : 'danger'}
        title={texts.title}
        message={texts.message}
      >
        {texts.detail && <CodeBlock>{texts.detail}</CodeBlock>}
        {onRetry && <Button onClick={onRetry}>{t('errors.retry')}</Button>}
        <Button onClick={() => void copyText(texts.detail ?? texts.message).catch(() => undefined)}>
          {t('errors.copy')}
        </Button>
      </EmptyState>
    </div>
  )
}

/** One line for an error next to data that is still shown (a failed refresh, a section). */
export function StatusErrorLine({ error }: { error: ErrorInfo }): React.JSX.Element {
  const texts = useErrorTexts(error)
  return (
    <InlineStatus tone="warning" role="alert">
      {texts.detail ? `${texts.message} ${texts.detail}` : texts.message}
    </InlineStatus>
  )
}
