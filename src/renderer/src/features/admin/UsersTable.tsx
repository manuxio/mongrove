import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnownUser } from '@shared/types/auth'
import { Badge } from '@renderer/components/ui/Badge'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { IconButton } from '@renderer/components/ui/IconButton'
import { CloseIcon } from '@renderer/components/ui/icons'
import { useFormat } from '@renderer/lib/i18n'
import { useCurrentUser } from '@renderer/platform/mode'
import { GroupBadges } from './GroupBadges'
import { useAdminStore } from './store'

const TH = 'px-3 py-2 text-left text-ui-sm font-semibold text-fg-muted'
const TD = 'px-3 py-2 align-middle'

/** Users known to the server: signed in at least once, or added by an admin. */
export function UsersTable({
  users,
  searching
}: {
  users: KnownUser[]
  searching: boolean
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  const id = useId()
  const { formatDateTime } = useFormat()
  const me = useCurrentUser()
  const removeUser = useAdminStore((state) => state.removeUser)
  const [removing, setRemoving] = useState<KnownUser | null>(null)

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-2">
      <h3 id={`${id}-title`} className="font-semibold">
        {t('users.title')}
      </h3>
      {users.length === 0 ? (
        <p className="rounded-panel border border-border px-3 py-4 text-center text-fg-muted">
          {searching ? t('users.noMatches') : t('users.empty')}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-panel border border-border">
          <table className="w-full border-collapse">
            <thead className="border-b border-border bg-surface-muted">
              <tr>
                <th scope="col" className={TH}>
                  {t('users.name')}
                </th>
                <th scope="col" className={TH}>
                  {t('users.sub')}
                </th>
                <th scope="col" className={TH}>
                  {t('users.email')}
                </th>
                <th scope="col" className={TH}>
                  {t('users.groups')}
                </th>
                <th scope="col" className={TH}>
                  {t('users.lastSignIn')}
                </th>
                <th scope="col" className={TH}>
                  <span className="sr-only">{t('users.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.sub} className="border-b border-border last:border-b-0">
                  <td className={TD}>
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 truncate font-medium select-text">
                        {user.name || user.sub}
                      </span>
                      {user.isAdmin && <Badge tone="accent">{t('adminLabel')}</Badge>}
                    </span>
                  </td>
                  <td className={`${TD} font-mono text-ui-sm break-all select-text`}>{user.sub}</td>
                  <td className={`${TD} break-all select-text`}>{user.email ?? ''}</td>
                  <td className={`${TD} min-w-32`}>
                    <GroupBadges groups={user.groups} />
                  </td>
                  <td className={`${TD} whitespace-nowrap text-fg-muted`}>
                    {user.lastSignInAt
                      ? formatDateTime(new Date(user.lastSignInAt))
                      : t('users.neverSignedIn')}
                  </td>
                  <td className={`${TD} w-10 text-right`}>
                    {!user.isAdmin && user.sub !== me?.sub && (
                      <IconButton
                        size="sm"
                        label={t('users.remove', { name: user.name || user.sub })}
                        onClick={() => setRemoving(user)}
                      >
                        <CloseIcon />
                      </IconButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null)
        }}
        title={t('users.removeTitle')}
        message={t('users.removeMessage', { name: removing?.name || removing?.sub || '' })}
        confirmLabel={t('users.removeConfirm')}
        danger
        onConfirm={async () => {
          if (removing) await removeUser(removing.sub)
          setRemoving(null)
        }}
      />
    </section>
  )
}
