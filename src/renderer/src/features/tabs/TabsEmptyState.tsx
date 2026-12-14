import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../components/ui/EmptyState'
import { TabsIcon } from '../../components/ui/icons'

export function TabsEmptyState(): React.JSX.Element {
  const { t } = useTranslation('layout')
  return (
    <EmptyState icon={<TabsIcon />} title={t('tabs.emptyTitle')} message={t('tabs.emptyMessage')} />
  )
}
