import { useState } from 'react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import type { KnownUser, LocalAccountState } from '@shared/types/auth'
import { Badge } from '@renderer/components/ui/Badge'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { IconButton } from '@renderer/components/ui/IconButton'
import { MENU_CONTENT, MENU_ITEM } from '@renderer/components/ui/menu'
import { MoreIcon } from '../history/icons'
import { useAdminStore } from './store'
import { TemporaryPasswordDialog } from './TemporaryPasswordDialog'

type LocalAction = 'resetPassword' | 'resetTotp' | 'disable' | 'enable'

/** Badges of a local account's state: configured admin, disabled, locked, setup pending. */
export function LocalAccountBadges({ local }: { local: LocalAccountState }): React.JSX.Element {
  const { t } = useTranslation('admin')
  const pending = !local.hasPassword || local.mustChangePassword || !local.hasAuthenticator
  return (
    <>
      {local.configured && <Badge>{t('local.configured')}</Badge>}
      {local.disabled && <Badge tone="danger">{t('local.statusDisabled')}</Badge>}
      {local.locked && <Badge tone="warning">{t('local.statusLocked')}</Badge>}
      {!local.disabled && local.mustChangePassword && <Badge>{t('local.statusTemporary')}</Badge>}
      {!local.disabled && !local.mustChangePassword && pending && (
        <Badge>{t('local.statusPending')}</Badge>
      )}
    </>
  )
}

/**
 * The local account actions of one user (features/local-auth.md): reset password (shows the
 * new temporary password once), reset authenticator, disable / enable. Each asks for
 * confirmation. Not offered for the configured administrator nor for yourself.
 */
export function LocalUserActions({
  user,
  local
}: {
  user: KnownUser
  local: LocalAccountState
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  const refreshUsers = useAdminStore((state) => state.refreshUsers)
  const [confirming, setConfirming] = useState<LocalAction | null>(null)
  const [temporary, setTemporary] = useState<{ name: string; password: string } | null>(null)
  const name = user.name || user.sub

  const run = async (action: LocalAction): Promise<void> => {
    const admin = window.api.admin
    try {
      if (action === 'resetPassword') {
        const { temporaryPassword } = await admin.resetLocalPassword(user.sub)
        setTemporary({ name, password: temporaryPassword })
      } else if (action === 'resetTotp') {
        await admin.resetLocalTotp(user.sub)
      } else {
        await admin.setLocalUserDisabled({ sub: user.sub, disabled: action === 'disable' })
      }
    } finally {
      await refreshUsers()
    }
  }

  const actions: LocalAction[] = [
    'resetPassword',
    ...(local.hasAuthenticator ? (['resetTotp'] as const) : []),
    local.disabled ? 'enable' : 'disable'
  ]

  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <IconButton size="sm" label={t('local.actions', { name })}>
            <MoreIcon />
          </IconButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={4} className={MENU_CONTENT}>
            {actions.map((action) => (
              <DropdownMenu.Item
                key={action}
                className={MENU_ITEM}
                onSelect={() => setConfirming(action)}
              >
                {t(`local.${action}`)}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null)
        }}
        title={confirming ? t(`local.${confirming}Title`) : ''}
        message={confirming ? t(`local.${confirming}Message`, { name }) : ''}
        confirmLabel={confirming ? t(`local.${confirming}Confirm`) : ''}
        danger={confirming !== 'enable'}
        onConfirm={async () => {
          if (confirming) await run(confirming)
        }}
      />
      <TemporaryPasswordDialog shown={temporary} onClose={() => setTemporary(null)} />
    </>
  )
}
