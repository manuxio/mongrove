import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { useCanUseShell } from '../access/hooks'
import { ShellIcon } from './icons'
import { openShell } from './open'
import { useActiveShellTarget } from './useActiveShellTarget'

/**
 * "SmartShell" in the top bar (mockup 15): a shell on the active tab's connection and
 * database; disabled without one. Hidden where the user may not use the SmartShell.
 */
export function ShellButton(): React.JSX.Element | null {
  const { t } = useTranslation('shell')
  const allowed = useCanUseShell()
  const target = useActiveShellTarget()
  if (!allowed) return null
  return (
    <Button
      variant="ghost"
      disabled={!target}
      title={target ? t('topBar.tooltip') : t('topBar.disabledTooltip')}
      onClick={() => {
        if (target) openShell(target)
      }}
    >
      <ShellIcon className="size-4" />
      {t('topBar.label')}
    </Button>
  )
}
