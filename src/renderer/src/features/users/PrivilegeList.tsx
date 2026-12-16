import { useTranslation } from 'react-i18next'
import type { AuthenticationRestriction, Privilege } from '@shared/types/users'
import { describeResource } from './users-model'

/** Privileges: the resource, then its actions (MongoDB names, untranslated). */
export function PrivilegeList({
  privileges
}: {
  privileges: readonly Privilege[]
}): React.JSX.Element {
  const { t } = useTranslation('users')
  if (privileges.length === 0) {
    return <p className="text-ui-sm text-fg-muted">{t('privileges.none')}</p>
  }
  return (
    <ul className="flex flex-col gap-2">
      {privileges.map((privilege, i) => {
        const resource = describeResource(privilege.resource)
        return (
          <li key={i} className="flex flex-col gap-0.5">
            <span className="text-ui-sm font-medium break-all text-fg">
              {t(resource.key, resource.values)}
            </span>
            <span className="font-mono text-ui-sm break-words text-fg-muted">
              {privilege.actions.join(', ')}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

/** Authentication restrictions (client source / server address), or *None*. */
export function RestrictionList({
  restrictions
}: {
  restrictions: readonly AuthenticationRestriction[]
}): React.JSX.Element {
  const { t } = useTranslation('users')
  if (restrictions.length === 0) {
    return <p className="text-ui-sm text-fg-muted">{t('restrictions.none')}</p>
  }
  return (
    <ul className="flex flex-col gap-1 text-ui-sm">
      {restrictions.map((restriction, i) => (
        <li key={i} className="flex flex-col gap-0.5">
          {restriction.clientSource && (
            <span className="break-all">
              {t('restrictions.clientSource', { list: restriction.clientSource.join(', ') })}
            </span>
          )}
          {restriction.serverAddress && (
            <span className="break-all">
              {t('restrictions.serverAddress', { list: restriction.serverAddress.join(', ') })}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}
