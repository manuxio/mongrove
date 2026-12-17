import { useRef } from 'react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { SERVER_HTTP } from '@shared/server-protocol'
import { ChevronDownIcon } from '@renderer/components/ui/icons'
import { MENU_CONTENT, MENU_ITEM, MENU_SEPARATOR } from '@renderer/components/ui/menu'
import { useCurrentUser, useIsLocalAuth, useIsServerMode } from '@renderer/platform/mode'
import { KeyIcon, NewWindowIcon, ShieldIcon, SignOutIcon, UserIcon } from '../../app/icons'
import { canAdminister } from '../access/permissions'
import { useAdminDialog } from '../admin/dialog-store'
import { useMcpDialog } from '../mcp/dialog-store'
import { PlugIcon } from '../mcp/icons'

/** Opens another browser tab on the same workspace ("New window" in server mode). */
export function openNewBrowserWindow(): void {
  window.open(window.location.href, '_blank', 'noopener')
}

/**
 * Server mode: the signed-in user's name in the top bar, with a menu: name and email,
 * New window, MCP, Account security (local accounts), Administration (admins) and Sign out.
 * Renders nothing in the desktop app.
 */
export function UserMenu(): React.JSX.Element | null {
  const { t } = useTranslation('auth')
  const serverMode = useIsServerMode()
  const user = useCurrentUser()
  const localAuth = useIsLocalAuth()
  const openAdmin = useAdminDialog((state) => state.open)
  const openMcp = useMcpDialog((state) => state.open)
  // Sign out is a POST (CSRF-safe, no script needed): a hidden form submitted from the menu.
  const signOutForm = useRef<HTMLFormElement>(null)
  if (!serverMode || !user) return null
  const name = user.name || user.sub

  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label={t('userMenu.label', { name })}
            className="inline-flex h-control max-w-56 shrink-0 items-center gap-2 rounded-control px-2 text-fg hover:bg-hover data-[state=open]:bg-hover"
          >
            <UserIcon className="size-4 shrink-0 text-fg-muted" />
            <span className="min-w-0 truncate font-medium">{name}</span>
            <ChevronDownIcon className="size-3.5 shrink-0 text-fg-muted" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={4} className={`${MENU_CONTENT} max-w-80`}>
            <div className="flex flex-col px-2 py-1.5">
              <span className="font-semibold break-words">{name}</span>
              {user.email && (
                <span className="text-ui-sm break-all text-fg-muted">{user.email}</span>
              )}
              {user.isAdmin && (
                <span className="text-ui-sm text-fg-muted">{t('userMenu.admin')}</span>
              )}
            </div>
            <DropdownMenu.Separator className={MENU_SEPARATOR} />
            <DropdownMenu.Item className={MENU_ITEM} onSelect={openNewBrowserWindow}>
              <NewWindowIcon className="size-4 text-fg-muted" />
              {t('userMenu.newWindow')}
            </DropdownMenu.Item>
            <DropdownMenu.Item className={MENU_ITEM} onSelect={() => openMcp()}>
              <PlugIcon className="size-4 text-fg-muted" />
              {t('mcp:menu')}
            </DropdownMenu.Item>
            {localAuth && (
              // A server-rendered page (features/local-auth.md), not part of the app.
              <DropdownMenu.Item
                className={MENU_ITEM}
                onSelect={() => window.location.assign(SERVER_HTTP.account)}
              >
                <KeyIcon className="size-4 text-fg-muted" />
                {t('userMenu.accountSecurity')}
              </DropdownMenu.Item>
            )}
            {canAdminister({ mode: 'server', user }) && (
              <DropdownMenu.Item className={MENU_ITEM} onSelect={() => openAdmin()}>
                <ShieldIcon className="size-4 text-fg-muted" />
                {t('userMenu.administration')}
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Separator className={MENU_SEPARATOR} />
            <DropdownMenu.Item
              className={MENU_ITEM}
              onSelect={() => signOutForm.current?.requestSubmit()}
            >
              <SignOutIcon className="size-4 text-fg-muted" />
              {t('userMenu.signOut')}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <form ref={signOutForm} method="post" action={SERVER_HTTP.logout} hidden />
    </>
  )
}
