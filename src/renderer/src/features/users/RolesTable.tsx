import { useTranslation } from 'react-i18next'
import type { RoleSummary } from '@shared/types/users'
import { Badge } from '@renderer/components/ui/Badge'
import { RoleChips } from './RoleChip'
import type { RoleKey } from './RolesSection'

const TH = 'px-3 py-2 text-left text-ui-sm font-semibold text-fg-muted'
const TD = 'px-3 py-2 align-top'

/** Roles: name, database, inherited roles and a *built-in* badge. Click or Enter selects. */
export function RolesTable({
  roles,
  selected,
  onSelect
}: {
  roles: readonly RoleSummary[]
  selected: RoleKey | null
  onSelect: (role: RoleSummary) => void
}): React.JSX.Element {
  const { t } = useTranslation('users')
  return (
    <div className="min-h-0 overflow-auto rounded-panel border border-border">
      <table className="w-full border-collapse">
        <thead className="sticky top-0 border-b border-border bg-surface-muted">
          <tr>
            <th scope="col" className={TH}>
              {t('roles.columns.role')}
            </th>
            <th scope="col" className={TH}>
              {t('roles.columns.database')}
            </th>
            <th scope="col" className={TH}>
              {t('roles.columns.inherits')}
            </th>
          </tr>
        </thead>
        <tbody>
          {roles.map((role) => {
            const isSelected = selected?.role === role.role && selected.db === role.db
            return (
              <tr
                key={`${role.role}\u001f${role.db}`}
                tabIndex={0}
                aria-selected={isSelected}
                onClick={() => onSelect(role)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onSelect(role)
                  }
                }}
                className={`cursor-default border-b border-border last:border-b-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus ${
                  isSelected ? 'bg-accent-subtle' : 'hover:bg-hover'
                }`}
              >
                <td className={TD}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono break-all">{role.role}</span>
                    {role.isBuiltin && <Badge>{t('roles.builtin')}</Badge>}
                  </div>
                </td>
                <td className={`${TD} break-all`}>{role.db}</td>
                <td className={TD}>
                  <RoleChips roles={role.roles} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
