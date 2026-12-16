import { useTranslation } from 'react-i18next'
import type { RoleRef } from '@shared/types/users'
import { isBuiltinRole } from '@shared/users/catalog'
import { Badge } from '@renderer/components/ui/Badge'
import { roleLabel } from './users-model'

/** `role @ db`; custom roles stand out (accent) from the built-in ones. */
export function RoleChip({ role }: { role: RoleRef }): React.JSX.Element {
  const { t } = useTranslation('users')
  const builtin = isBuiltinRole(role.role, role.db)
  return (
    <Badge
      tone={builtin ? 'neutral' : 'accent'}
      title={builtin ? undefined : t('role.customTooltip')}
    >
      {roleLabel(role)}
    </Badge>
  )
}

/** A wrapping list of role chips, or a dash when there are none. */
export function RoleChips({ roles }: { roles: readonly RoleRef[] }): React.JSX.Element {
  const { t } = useTranslation('users')
  if (roles.length === 0) return <span className="text-fg-muted">{t('role.none')}</span>
  return (
    <div className="flex flex-wrap gap-1">
      {roles.map((role) => (
        <RoleChip key={`${role.role}\u001f${role.db}`} role={role} />
      ))}
    </div>
  )
}
