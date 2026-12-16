import { useTranslation } from 'react-i18next'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import { INDEX_ERROR_CODES } from '@shared/types/indexes'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import type { ErrorInfo } from '../explorer/errors'

/** Codes whose message is the server's own: shown under the translated text. */
const SERVER_MESSAGE_CODES: readonly string[] = [
  QUERY_ERROR_CODES.server,
  QUERY_ERROR_CODES.timeout,
  QUERY_ERROR_CODES.notAuthorized,
  QUERY_ERROR_CODES.connectionLost,
  INDEX_ERROR_CODES.conflict,
  INDEX_ERROR_CODES.buildFailed,
  INDEX_ERROR_CODES.notFound
]

/** An error of an index operation: translated text, plus the server message when there is one. */
export function IndexError({ error }: { error: ErrorInfo }): React.JSX.Element {
  const { t, i18n } = useTranslation('indexes')
  const text = i18n.exists(error.code) ? t(error.code) : t('errors.failed')
  const detail = SERVER_MESSAGE_CODES.includes(error.code) ? error.message : null
  return (
    <div role="alert" className="flex min-w-0 flex-col gap-2">
      <InlineStatus tone="danger">{text}</InlineStatus>
      {detail && <CodeBlock label={t('errors.serverMessage')}>{detail}</CodeBlock>}
    </div>
  )
}
