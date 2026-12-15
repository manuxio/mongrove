import { useTranslation } from 'react-i18next'
import type { SavedConnection } from '@shared/types/connection'
import { Button } from '@renderer/components/ui/Button'
import { LockIcon, UnlockIcon } from '@renderer/components/ui/icons'
import type { Tab } from '../tabs/types'
import { useTabLock } from './useTabLock'

/**
 * Lock toggle of the Result toolbar: *Read-only* or *Editing*. Same behaviour as the
 * warning bar button (`useTabLock`); disabled, with the reason as tooltip, with read-only
 * access.
 */
export function LockToggle({
  tab,
  connection
}: {
  tab: Tab
  connection: SavedConnection | undefined
}): React.JSX.Element {
  const { t } = useTranslation(['results', 'connections'])
  const lock = useTabLock(tab, connection)
  const tooltip = !lock.writable
    ? t('connections:access.readOnlyTooltip')
    : lock.readOnly
      ? t('toolbar.readOnlyTooltip')
      : t('toolbar.editableTooltip')
  return (
    <>
      {/* The span carries the tooltip: a disabled button gets no pointer events. */}
      <span className="inline-flex" title={tooltip}>
        <Button
          variant="ghost"
          size="md"
          aria-pressed={!lock.readOnly}
          onClick={lock.toggle}
          disabled={!lock.writable}
        >
          {lock.readOnly ? (
            <LockIcon className="size-3.5 text-fg-muted" />
          ) : (
            <UnlockIcon className="size-3.5 text-warning" />
          )}
          {lock.readOnly ? t('toolbar.readOnly') : t('toolbar.editable')}
        </Button>
      </span>
      {lock.dialog}
    </>
  )
}
