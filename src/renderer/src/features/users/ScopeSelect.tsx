import { useTranslation } from 'react-i18next'
import { NativeSelect } from '@renderer/components/ui/Select'
import { ALL_DATABASES } from '../tabs/types'

/** *All databases* or one database: the scope of the users and roles lists. */
export function ScopeSelect({
  value,
  databases,
  onChange
}: {
  /** '' = all databases. */
  value: string
  databases: readonly string[]
  onChange: (database: string) => void
}): React.JSX.Element {
  const { t } = useTranslation('users')
  // The current scope stays selectable even before the names are loaded.
  const names =
    value === ALL_DATABASES || databases.includes(value) ? databases : [value, ...databases]
  return (
    <NativeSelect<string>
      value={value}
      onChange={onChange}
      ariaLabel={t('scope.label')}
      className="w-48"
      options={[
        { value: ALL_DATABASES, label: t('scope.all') },
        ...names.map((name) => ({ value: name, label: name }))
      ]}
    />
  )
}
