import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/Button'
import { useConnectionsStore } from '../../features/connections/store'
import { PlusIcon } from '../icons'

/** "+ Connect" in the top bar: opens the connection manager (mockup 15). */
export function ConnectButton(): React.JSX.Element {
  const { t } = useTranslation('layout')
  const openManager = useConnectionsStore((s) => s.openManager)
  return (
    <Button variant="ghost" onClick={openManager}>
      <PlusIcon aria-hidden="true" className="size-4" />
      {t('topBar.connect')}
    </Button>
  )
}
