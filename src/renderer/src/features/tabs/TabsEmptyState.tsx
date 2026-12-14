import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../components/ui/EmptyState'
import { TabsIcon } from '../../components/ui/icons'

export function TabsEmptyState(): React.JSX.Element {
  const { t } = useTranslation('tabs')
  return <EmptyState icon={<TabsIcon />} title={t('emptyTitle')} message={t('emptyMessage')} />
}
