import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SavedConnection } from '@shared/types/connection'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { useAccessContext } from '../../access/hooks'
import { canWrite } from '../../access/permissions'
import { useTabsStore } from '../../tabs/store'

export interface PasteLock {
  locked: boolean
  /** The user may write to the connection (false: the lock cannot be lifted). */
  writable: boolean
  unlock: () => void
  /** The production confirmation; render it next to the dialog. */
  dialog: React.JSX.Element
}

/**
 * Lock of a paste target (features/paste-documents.md, *Safety*). From a query tab: the
 * tab's own lock, lifted in the tab itself. From the tree: the connection's *open read-only*
 * default, lifted for this paste only. Unlocking a production connection asks first; read-only
 * access cannot be unlocked.
 */
export function usePasteLock(
  tabId: string | undefined,
  connection: SavedConnection | undefined
): PasteLock {
  const { t } = useTranslation('environment')
  const access = useAccessContext()
  const tab = useTabsStore((s) => (tabId ? s.tabs.find((item) => item.id === tabId) : undefined))
  const setReadOnly = useTabsStore((s) => s.setReadOnly)
  const [unlockedHere, setUnlockedHere] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const writable = canWrite(access, connection)
  const ownLock = tab
    ? tab.readOnly
    : (connection?.config.appearance.readOnlyByDefault ?? false) && !unlockedHere
  const locked = !writable || ownLock

  const apply = (): void => {
    if (tab) setReadOnly(tab.id, false)
    else setUnlockedHere(true)
  }
  const unlock = (): void => {
    if (!writable) return
    if (connection?.config.appearance.environment === 'production') setConfirming(true)
    else apply()
  }

  const dialog = (
    <ConfirmDialog
      open={confirming}
      onOpenChange={setConfirming}
      title={t('confirmUnlock.title')}
      message={t('confirmUnlock.message', { connection: connection?.config.name ?? '' })}
      confirmLabel={t('confirmUnlock.confirm')}
      danger
      onConfirm={apply}
    />
  )
  return { locked, writable, unlock, dialog }
}
