import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { UnreadableSecrets } from '@shared/types/auth'

/**
 * Tells admins that the server's encryption key changed: the stored passwords of these
 * connections cannot be read and must be entered again (features/server-mode.md). Checked
 * each time `refreshKey` changes (the dialog opened, another section).
 */
export function UnreadableSecretsNotice({
  refreshKey
}: {
  refreshKey: string
}): React.JSX.Element | null {
  const { t, i18n } = useTranslation('admin')
  const [affected, setAffected] = useState<UnreadableSecrets[]>([])

  useEffect(() => {
    let current = true
    window.api.admin.unreadableSecrets().then(
      (list) => {
        if (current) setAffected(list)
      },
      // Only a notice: the server's log has it too.
      () => undefined
    )
    return () => {
      current = false
    }
  }, [refreshKey])

  if (affected.length === 0) return null
  const names = new Intl.ListFormat(i18n.language).format(affected.map((c) => c.name))
  return (
    <div
      role="alert"
      className="m-3 mb-0 rounded-control border border-danger/40 bg-danger/10 px-3 py-2"
    >
      <p className="font-medium text-danger">{t('unreadableSecrets.title')}</p>
      <p className="break-words text-fg">
        {t('unreadableSecrets.message', { count: affected.length, names })}
      </p>
    </div>
  )
}
