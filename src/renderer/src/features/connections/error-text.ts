import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { isIpcError } from '@shared/types/ipc'

export interface ErrorLike {
  code: string
  message: string
}

/**
 * Returns a function that turns an error into user-visible text: the translation of its i18n
 * `code` when one exists, otherwise its message (server errors keep their own text).
 */
export function useErrorText(): (error: unknown) => string {
  const { t, i18n } = useTranslation('connections')
  return useCallback(
    (error: unknown) => {
      const value = isIpcError(error) || isErrorLike(error) ? error : null
      // Codes carry their namespace (`errors:…`) or live in the default one (`common`).
      if (value && i18n.exists(value.code)) return i18n.t(value.code)
      if (value?.message) return value.message
      return t('errors.unknown')
    },
    [t, i18n]
  )
}

function isErrorLike(value: unknown): value is ErrorLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { code?: unknown }).code === 'string' &&
    typeof (value as { message?: unknown }).message === 'string'
  )
}
