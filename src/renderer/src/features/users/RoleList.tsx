import { useTranslation } from 'react-i18next'
import type { RoleRef } from '@shared/types/users'
import { Badge } from '@renderer/components/ui/Badge'
import { IconButton } from '@renderer/components/ui/IconButton'
import { CloseIcon } from '@renderer/components/ui/icons'
import { roleKey } from './users-model'

/**
 * Granted roles, one per row (`readWrite on shop` ×), as in mockup 05. Rows in `added` are
 * marked *new*; without `onRemove` the list is read-only.
 */
export function RoleList({
  roles,
  onRemove,
  added
}: {
  roles: readonly RoleRef[]
  onRemove?: (role: RoleRef) => void
  /** `roleKey`s of roles not saved yet. */
  added?: ReadonlySet<string>
}): React.JSX.Element {
  const { t } = useTranslation('users')
  if (roles.length === 0) {
    return <p className="text-ui-sm text-fg-muted">{t('roleList.empty')}</p>
  }
  return (
    <ul className="divide-y divide-border rounded-panel border border-border">
      {roles.map((role) => {
        const key = roleKey(role)
        return (
          <li key={key} className="flex min-h-control items-center gap-2 px-3 py-1">
            <span className="min-w-0 flex-1 break-all">
              <span className="font-mono">{role.role}</span>{' '}
              <span className="text-fg-muted">{t('roleList.on')}</span> {role.db}
            </span>
            {added?.has(key) && <Badge tone="accent">{t('roleList.new')}</Badge>}
            {onRemove && (
              <IconButton
                size="sm"
                label={t('roleList.remove', { role: role.role, db: role.db })}
                onClick={() => onRemove(role)}
              >
                <CloseIcon />
              </IconButton>
            )}
          </li>
        )
      })}
    </ul>
  )
}
