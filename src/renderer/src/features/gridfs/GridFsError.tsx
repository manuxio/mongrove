import { useTranslation } from 'react-i18next'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import type { ErrorInfo } from '../explorer/errors'

/** Codes whose message is the parser's or the server's own: shown under the text. */
const DETAIL_CODES: readonly string[] = [
  QUERY_ERROR_CODES.syntax,
  QUERY_ERROR_CODES.unsupportedExpression,
  QUERY_ERROR_CODES.notAnObject,
  QUERY_ERROR_CODES.invalidValue,
  QUERY_ERROR_CODES.server,
  QUERY_ERROR_CODES.timeout,
  QUERY_ERROR_CODES.notAuthorized,
  QUERY_ERROR_CODES.connectionLost
]

/** An error of a GridFS operation: translated text, plus the detail when there is one. */
export function GridFsError({ error }: { error: ErrorInfo }): React.JSX.Element {
  const { t, i18n } = useTranslation('gridfs')
  const text = i18n.exists(error.code) ? t(error.code) : t('errors.failed')
  const detail = DETAIL_CODES.includes(error.code) ? error.message : null
  return (
    <div role="alert" className="flex min-w-0 flex-col gap-2">
      <InlineStatus tone="danger">{text}</InlineStatus>
      {detail && <CodeBlock label={t('errors.detail')}>{detail}</CodeBlock>}
    </div>
  )
}
