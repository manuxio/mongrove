import { useTranslation } from 'react-i18next'
import type { UserSummary } from '@shared/types/users'
import { RoleChips } from './RoleChip'
import type { UserKey } from './UsersSection'

const TH = 'px-3 py-2 text-left text-ui-sm font-semibold text-fg-muted'
const TD = 'px-3 py-2 align-top'

/**
 * Users: name, authentication database, roles (`role @ db`) and SCRAM mechanisms. A row is
 * selected by click or Enter / Space (the detail opens on the right). Users with SHA-1
 * only are marked: SHA-1 is the weaker mechanism.
 */
export function UsersTable({
  users,
  selected,
  onSelect
}: {
  users: readonly UserSummary[]
  selected: UserKey | null
  onSelect: (user: UserSummary) => void
}): React.JSX.Element {
  const { t } = useTranslation('users')
  return (
    <div className="min-h-0 overflow-auto rounded-panel border border-border">
      <table className="w-full border-collapse">
        <thead className="sticky top-0 border-b border-border bg-surface-muted">
          <tr>
            <th scope="col" className={TH}>
              {t('users.columns.user')}
            </th>
            <th scope="col" className={TH}>
              {t('users.columns.authDatabase')}
            </th>
            <th scope="col" className={TH}>
              {t('users.columns.roles')}
            </th>
            <th scope="col" className={TH}>
              {t('users.columns.mechanisms')}
            </th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => {
            const isSelected = selected?.user === user.user && selected.db === user.db
            const sha1Only = user.mechanisms.length === 1 && user.mechanisms[0] === 'SCRAM-SHA-1'
            return (
              <tr
                key={`${user.user}\u001f${user.db}`}
                tabIndex={0}
                aria-selected={isSelected}
                onClick={() => onSelect(user)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onSelect(user)
                  }
                }}
                className={`cursor-default border-b border-border last:border-b-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus ${
                  isSelected ? 'bg-accent-subtle' : 'hover:bg-hover'
                }`}
              >
                <td className={`${TD} font-mono break-all`}>{user.user}</td>
                <td className={`${TD} break-all`}>{user.db}</td>
                <td className={TD}>
                  <RoleChips roles={user.roles} />
                </td>
                <td className={`${TD} text-ui-sm`}>
                  {user.mechanisms.length === 0 ? (
                    <span className="text-fg-muted">{t('users.mechanismsExternal')}</span>
                  ) : sha1Only ? (
                    <span className="text-warning" title={t('users.sha1OnlyTooltip')}>
                      {t('users.sha1Only')}
                    </span>
                  ) : (
                    user.mechanisms.map((m) => m.replace('SCRAM-', '')).join(', ')
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
