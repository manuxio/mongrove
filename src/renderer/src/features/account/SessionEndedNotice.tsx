import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { Dialog } from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { goToLogin, useServerConnection } from '@renderer/platform/server-connection'

/**
 * Server mode: the session ended (signed out elsewhere, expired). Shown for a moment before
 * the page goes to the sign-in page by itself; "Sign in" goes now.
 */
export function SessionEndedNotice(): React.JSX.Element | null {
  const { t } = useTranslation('auth')
  const reason = useServerConnection((state) => state.sessionEnded)
  if (!reason) return null
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) goToLogin()
      }}
      title={reason === 'signedOut' ? t('session.signedOutTitle') : t('session.expiredTitle')}
      size="sm"
      footer={
        <Button variant="primary" onClick={goToLogin}>
          {t('session.signIn')}
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <p>
          {reason === 'signedOut' ? t('session.signedOutMessage') : t('session.expiredMessage')}
        </p>
        <InlineStatus tone="busy" role="status">
          {t('session.redirecting')}
        </InlineStatus>
      </div>
    </Dialog>
  )
}
