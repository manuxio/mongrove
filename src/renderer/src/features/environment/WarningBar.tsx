import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { readableTextColor } from '@shared/connections/color'
import { connectionHostSummary } from '@shared/connections/label'
import { renderWarningText } from '@shared/connections/warning-text'
import { CONNECTION_COLORS } from '@shared/types/connection'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { LockIcon, UnlockIcon, WarningIcon } from '../../app/icons'
import { useTabsStore } from '../tabs/store'
import { useActiveConnectionAppearance } from './useActiveConnectionAppearance'

/** Used when a connection with the warning bar on has no colour. */
const FALLBACK_COLOR = CONNECTION_COLORS[0]

/**
 * Solid bar in the connection's colour (§13), shown when the active tab's connection has
 * the warning bar on. Its button locks / unlocks editing in the active tab; unlocking a
 * production connection asks for confirmation.
 */
export function WarningBar(): React.JSX.Element | null {
  const { t } = useTranslation('environment')
  const active = useActiveConnectionAppearance()
  const setReadOnly = useTabsStore((s) => s.setReadOnly)
  const [confirming, setConfirming] = useState(false)

  if (!active?.appearance.warningBar.enabled) return null
  const { tab, connection, appearance } = active
  const { config } = connection
  const background = appearance.color ?? FALLBACK_COLOR
  const foreground = readableTextColor(background)
  const message = renderWarningText(appearance.warningBar.message, {
    connection: config.name,
    host: connectionHostSummary(config),
    database: tab.database,
    user: config.auth.username ?? '',
    mode: tab.readOnly ? t('mode.readOnly') : t('mode.unlocked')
  })

  const onToggle = (): void => {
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
      <button
        type="button"
        onClick={onToggle}
        style={{ borderColor: foreground }}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md border px-3 py-1 text-ui-sm font-semibold hover:bg-black/10 focus-visible:outline-current"
      >
        {tab.readOnly ? <UnlockIcon /> : <LockIcon />}
        {tab.readOnly ? t('warningBar.unlock') : t('warningBar.lock')}
      </button>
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
