import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { warningBarColors } from '@shared/connections/warning-bar-color'
import { connectionHostSummary } from '@shared/connections/label'
import { renderWarningText } from '@shared/connections/warning-text'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { LockIcon, UnlockIcon, WarningIcon } from '../../app/icons'
import { useAccessContext } from '../access/hooks'
import { canWrite } from '../access/permissions'
import { useTabsStore } from '../tabs/store'
import { useActiveConnectionAppearance } from './useActiveConnectionAppearance'

/**
 * Solid bar in the colour chosen for it (environment, connection or palette colour, §13),
 * shown when the active tab's connection has the warning bar on. Its button locks / unlocks editing in the active tab; unlocking a
 * production connection asks for confirmation.
 */
export function WarningBar(): React.JSX.Element | null {
  const { t } = useTranslation(['environment', 'connections'])
  const active = useActiveConnectionAppearance()
  const access = useAccessContext()
  const setReadOnly = useTabsStore((s) => s.setReadOnly)
  const [confirming, setConfirming] = useState(false)

  if (!active?.appearance.warningBar.enabled) return null
  const { tab, connection, appearance } = active
  const { config } = connection
  // Read-only access (server mode): the tab stays locked and cannot be unlocked.
  const writable = canWrite(access, connection)
  const readOnly = tab.readOnly || !writable
  const { background, foreground } = warningBarColors(appearance)
  const message = renderWarningText(appearance.warningBar.message, {
    connection: config.name,
    host: connectionHostSummary(config),
    database: tab.database,
    user: config.auth.username ?? '',
    mode: readOnly ? t('mode.readOnly') : t('mode.unlocked')
  })

  const onToggle = (): void => {
    if (!writable) return
    if (!tab.readOnly) setReadOnly(tab.id, true)
    else if (appearance.environment === 'production') setConfirming(true)
    else setReadOnly(tab.id, false)
  }

  return (
    <section
      aria-label={t('warningBar.label')}
      style={{ backgroundColor: background, color: foreground }}
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2"
    >
      <WarningIcon className="shrink-0 text-base" />
      {appearance.warningBar.title && (
        <strong className="font-bold tracking-wider break-words uppercase">
          {appearance.warningBar.title}
        </strong>
      )}
      <span className="min-w-0 flex-1 break-words">{message}</span>
      {/* The span carries the tooltip: a disabled button gets no pointer events. */}
      <span
        className="inline-flex"
        title={writable ? undefined : t('connections:access.readOnlyTooltip')}
      >
        <Button variant="on-color" size="sm" onClick={onToggle} disabled={!writable}>
          {readOnly ? <UnlockIcon /> : <LockIcon />}
          {readOnly ? t('warningBar.unlock') : t('warningBar.lock')}
        </Button>
      </span>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('confirmUnlock.title')}
        message={t('confirmUnlock.message', { connection: config.name })}
        confirmLabel={t('confirmUnlock.confirm')}
        danger
        onConfirm={() => setReadOnly(tab.id, false)}
      />
    </section>
  )
}
