import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import type { ParseErrorPosition } from '@shared/types/query'
import { toErrorInfo } from '../explorer/errors'

const WITH_SERVER_MESSAGE = new Set<string>([QUERY_ERROR_CODES.server, QUERY_ERROR_CODES.timeout])

/**
 * Text of an error thrown by `window.api.databaseAdmin`: Mongrove's codes are translated;
 * server errors keep the server's own message (not translated) after the generic text.
 */
export function useAdminErrorText(): (error: unknown) => string {
  const { t, i18n } = useTranslation()
  return useCallback(
    (error: unknown) => {
      const info = toErrorInfo(error)
      if (WITH_SERVER_MESSAGE.has(info.code) && info.message !== '') {
        return t('databaseAdmin:errors.withServerMessage', {
          error: t(info.code),
          message: info.message
        })
      }
      return i18n.exists(info.code) ? t(info.code) : info.message
    },
    [t, i18n]
  )
}

/** Text of a shell-syntax parse error, with its position when known. */
export function useParseErrorText(): (code: string, position?: ParseErrorPosition) => string {
  const { t } = useTranslation()
  return useCallback(
    (code: string, position?: ParseErrorPosition) =>
      position
        ? t('databaseAdmin:errors.atPosition', {
            error: t(code),
            line: position.line,
            column: position.column
          })
        : t(code),
    [t]
  )
}
