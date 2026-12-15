import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { Switch } from '../../components/ui/Switch'
import { useSavedConnection } from '../connections/store'
import { dontAskAgainMode } from './recent-tabs'
import { restoreOffer, useRestorePromptStore, type RestoreOffer } from './reconnect'

/**
 * "Restore tabs?" asked when the user reconnects a connection whose tabs were closed on
 * disconnect (setting `reconnect.restoreTabs` = ask). One offer at a time.
 */
export function RestoreTabsDialog(): React.JSX.Element | null {
  const offer = useRestorePromptStore((s) => s.queue[0])
  if (!offer) return null
  // Keyed by connection so the switch starts off for every offer.
  return <RestoreTabsPrompt key={offer.connectionId} offer={offer} />
}

function RestoreTabsPrompt({ offer }: { offer: RestoreOffer }): React.JSX.Element {
  const { t } = useTranslation('tabs')
  const connection = useSavedConnection(offer.connectionId)
  const [dontAsk, setDontAsk] = useState(false)

  /** `remember`: apply "Don't ask again" (a button was pressed, not Esc / ×). */
  const answer = (restore: boolean, remember = true): void => {
    if (restore) restoreOffer(offer)
    if (remember && dontAsk) {
      window.api.settings
        .set({ reconnect: { restoreTabs: dontAskAgainMode(restore) } })
        .catch(() => {
          // Asked again next time.
        })
    }
    useRestorePromptStore.getState().shift()
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) answer(false, false)
      }}
      title={t('restore.title')}
      size="sm"
      footer={
        <>
          <Button variant="subtle" onClick={() => answer(false)}>
            {t('restore.notNow')}
          </Button>
          <Button variant="primary" onClick={() => answer(true)} autoFocus>
            {t('restore.restore')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="break-words">
          {t('restore.message', {
            count: offer.tabs.length,
            connection: connection?.config.name ?? ''
          })}
        </p>
        <Switch checked={dontAsk} onCheckedChange={setDontAsk} label={t('restore.dontAskAgain')} />
      </div>
    </Dialog>
  )
}
