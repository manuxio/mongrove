import { useTranslation } from 'react-i18next'
import { TabContent } from '../../features/tabs/TabContent'
import { TabStrip } from '../../features/tabs/TabStrip'

/** Right side: tab strip and the active tab's content. */
export function MainArea(): React.JSX.Element {
  const { t } = useTranslation('layout')

  return (
    <main
      aria-label={t('main.label')}
      data-workspace-part="main"
      className="flex min-w-0 flex-1 flex-col bg-surface"
    >
      <TabStrip />
      <div className="min-h-0 flex-1 overflow-auto">
        <TabContent />
      </div>
    </main>
  )
}
