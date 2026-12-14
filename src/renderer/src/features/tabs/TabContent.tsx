import { QueryTabView } from '../query/QueryTabView'
import { tabElementId, tabPanelId } from './ids'
import { useActiveTab } from './store'
import { TabBreadcrumb } from './TabBreadcrumb'
import { TabsEmptyState } from './TabsEmptyState'

/**
 * The active tab's panel: breadcrumb and content. Only the active tab is mounted; per-tab
 * state lives in the feature stores (e.g. the query store), keyed by tab id.
 */
export function TabContent(): React.JSX.Element {
  const tab = useActiveTab()
  if (!tab) return <TabsEmptyState />

  return (
    <div
      id={tabPanelId(tab.id)}
      role="tabpanel"
      aria-labelledby={tabElementId(tab.id)}
      className="flex h-full min-h-0 flex-col"
    >
      <TabBreadcrumb tab={tab} />
      <div className="min-h-0 flex-1">
        <QueryTabView key={tab.id} tab={tab} />
      </div>
    </div>
  )
}
