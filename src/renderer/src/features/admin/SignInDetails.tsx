import { useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnownUser } from '@shared/types/auth'
import { Badge } from '@renderer/components/ui/Badge'
import { resolveSignInValues } from './matrix'
import { ValueChip } from './ProviderNames'
import { useAdminStore } from './store'

/** At most this many received values are listed (a claim can carry hundreds). */
const MAX_LISTED = 50

/**
 * A user's last sign-in, for checking the group mapping: each raw value of the groups claim
 * and the Mongrove group it resolved to (or "Not linked").
 */
export function SignInDetails({ user }: { user: KnownUser }): React.JSX.Element {
  const { t } = useTranslation('admin')
  const id = useId()
  const groups = useAdminStore((state) => state.groups)
  const values = useMemo(
    () => resolveSignInValues(user.lastSignInGroups, groups),
    [user.lastSignInGroups, groups]
  )
  const names = new Map(groups.map((g) => [g.id, g.name || g.id]))
  const listed = values.slice(0, MAX_LISTED)

  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h4 id={id} className="font-semibold">
        {t('users.signInTitle')}
      </h4>
      {values.length === 0 ? (
        <p className="text-fg-muted">{t('users.signInNone')}</p>
      ) : (
        <>
          <table className="w-full max-w-3xl border-collapse">
            <thead>
              <tr className="text-left text-ui-sm text-fg-muted">
                <th scope="col" className="w-1/2 py-1 pr-3 font-semibold">
                  {t('users.signInReceived')}
                </th>
                <th scope="col" className="py-1 font-semibold">
                  {t('users.signInResolved')}
                </th>
              </tr>
            </thead>
            <tbody>
              {listed.map(({ value, groupId, managed }) => (
                <tr key={value} className="align-top">
                  <td className="py-1 pr-3">
                    <ValueChip>{value}</ValueChip>
                  </td>
                  <td className="py-1">
                    {groupId === null ? (
                      <span className="text-fg-muted">{t('users.signInNotLinked')}</span>
                    ) : managed ? (
                      <Badge tone="accent" title={groupId}>
                        {names.get(groupId) ?? groupId}
                      </Badge>
                    ) : (
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Badge>{groupId}</Badge>
                        <span className="text-ui-sm text-fg-muted">
                          {t('users.signInNotCreated')}
                        </span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {values.length > listed.length && (
            <p className="text-ui-sm text-fg-muted">
              {t('users.signInMore', { count: values.length - listed.length })}
            </p>
          )}
        </>
      )}
    </section>
  )
}
