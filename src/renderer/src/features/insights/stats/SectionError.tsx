import { useTranslation } from 'react-i18next'
import { QUERY_ERROR_CODES, SERVER_MESSAGE_CODES } from '@shared/query/error-codes'
import type { StatsSectionError } from '@shared/types/stats'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'

/**
 * A part of a statistics view that could not be read: "not allowed" for missing privileges,
 * otherwise the translated error, with the server message (features/error-states.md).
 */
export function SectionError({
  error,
  what
}: {
  error: StatsSectionError
  /** What is missing ("Storage statistics are not available."), already translated. */
  what: string
}): React.JSX.Element {
  const { t, i18n } = useTranslation('insights')
  const reason =
    error.code === QUERY_ERROR_CODES.notAuthorized
      ? t('common.notAllowed')
      : i18n.exists(error.code)
        ? t(error.code)
        : ''
  const detail = SERVER_MESSAGE_CODES.includes(error.code) ? error.message : ''
  return (
    <InlineStatus tone="warning" role="status">
      {[what, reason].filter(Boolean).join(' ')}
      {detail && <span className="block text-ui-sm text-fg-muted">{detail}</span>}
    </InlineStatus>
  )
}
