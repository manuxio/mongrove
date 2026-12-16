import { useTranslation } from 'react-i18next'
import { warningBarColors } from '@shared/connections/warning-bar-color'
import { connectionHostSummary } from '@shared/connections/label'
import { renderWarningText } from '@shared/connections/warning-text'
import { Button } from '../../components/ui/Button'
import { LockIcon, UnlockIcon, WarningIcon } from '../../app/icons'
import { useTabLock, type TabLock } from '../documents/useTabLock'
import {
  useActiveConnectionAppearance,
  type ActiveConnectionAppearance
} from './useActiveConnectionAppearance'

/**
 * Solid bar in the colour chosen for it (environment, connection or palette colour, §13),
 * shown when the active tab's connection has the warning bar on. Its button locks / unlocks
 * editing in the active tab, like the Result toolbar's lock (`useTabLock`).
 */
export function WarningBar(): React.JSX.Element | null {
  const active = useActiveConnectionAppearance()
  if (!active?.appearance.warningBar.enabled) return null
  return <Bar key={active.tab.id} active={active} />
}

function Bar({ active }: { active: ActiveConnectionAppearance }): React.JSX.Element {
  const { t } = useTranslation(['environment', 'connections'])
  const { tab, connection, appearance } = active
  const { config } = connection
  const lock: TabLock = useTabLock(tab, connection)
  const { readOnly, writable } = lock
  const { background, foreground } = warningBarColors(appearance)
  const message = renderWarningText(appearance.warningBar.message, {
    connection: config.name,
    host: connectionHostSummary(config),
    database: tab.database,
    user: config.auth.username ?? '',
    mode: readOnly ? t('mode.readOnly') : t('mode.unlocked')
  })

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
      <span className="min-w-[min(16rem,100%)] flex-1 break-words">{message}</span>
      {/* The span carries the tooltip: a disabled button gets no pointer events. */}
      <span
        className="inline-flex"
        title={writable ? undefined : t('connections:access.readOnlyTooltip')}
      >
        <Button variant="on-color" size="sm" onClick={lock.toggle} disabled={!writable}>
          {readOnly ? <UnlockIcon /> : <LockIcon />}
          {readOnly ? t('warningBar.unlock') : t('warningBar.lock')}
        </Button>
      </span>
      {lock.dialog}
    </section>
  )
}
