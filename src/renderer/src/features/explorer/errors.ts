import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { IPC_ERROR_CODES, isIpcError } from '@shared/types/ipc'

export interface ErrorInfo {
  /** i18n key (`errors.…` in common, or `<namespace>:…`). */
  code: string
  /** Fallback text: the server message, or a developer message. */
  message: string
}

/** Normalises anything thrown by `window.api` into a code + message. */
export function toErrorInfo(error: unknown): ErrorInfo {
  if (isIpcError(error)) return { code: error.code, message: error.message }
  const message = error instanceof Error ? error.message : String(error)
  return { code: IPC_ERROR_CODES.internal, message }
}

/**
 * Translates an error code; codes without a translation (server errors) show the original
 * message instead.
 */
export function useErrorText(): (error: ErrorInfo) => string {
  const { t, i18n } = useTranslation()
  return useCallback(
    (error: ErrorInfo) => (i18n.exists(error.code) ? t(error.code) : error.message),
    [t, i18n]
  )
}
