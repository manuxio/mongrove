import { useTranslation } from 'react-i18next'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { LockIcon } from '@renderer/components/ui/icons'

/** Shown in a tab whose connection the user can no longer use (server mode). */
export function NoAccessState(): React.JSX.Element {
  const { t } = useTranslation('connections')
  return (
    <EmptyState
      icon={<LockIcon />}
      title={t('access.lostTitle')}
      message={t('access.lostMessage')}
    />
  )
}
