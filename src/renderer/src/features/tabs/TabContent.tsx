import { useIsServerMode } from '@renderer/platform/mode'
import { NoAccessState } from '../access/NoAccessState'
import { AggregationTabView } from '../aggregation/AggregationTabView'
import { IndexesTabView } from '../indexes/IndexesTabView'
import { PendingGuardDialog } from '../documents/PendingGuardDialog'
import { useConnectionsStore } from '../connections/store'
import { QueryTabView } from '../query/QueryTabView'
import { ShellTabView } from '../shell/ShellTabView'
import { ServerStatusTabView } from '../server-status/ServerStatusTabView'
import { ProfilerTabView } from '../server-status/profiler/ProfilerTabView'
import { UsersTabView } from '../users/UsersTabView'
import { GridFsTabView } from '../gridfs/GridFsTabView'
import { DatabaseStatsView } from '../insights/stats/DatabaseStatsView'
import { CollectionStatsView } from '../insights/stats/CollectionStatsView'
import { SchemaTabView } from '../insights/schema/SchemaTabView'
import { ConnectionLostBanner } from '../states/ConnectionLostBanner'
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
  const serverMode = useIsServerMode()
  const lostAccess = useConnectionsStore(
    (state) =>
      serverMode &&
      state.loaded &&
      tab !== null &&
      !state.saved.some((c) => c.config.id === tab.connectionId)
  )
  if (!tab) return <TabsEmptyState />

  return (
    <div
      id={tabPanelId(tab.id)}
      role="tabpanel"
      aria-labelledby={tabElementId(tab.id)}
      className="flex h-full min-h-0 flex-col"
    >
      <TabBreadcrumb tab={tab} />
      {!lostAccess && <ConnectionLostBanner connectionId={tab.connectionId} />}
      <div className="min-h-0 flex-1">
        {lostAccess ? (
          <NoAccessState />
        ) : tab.kind === 'indexes' ? (
          <IndexesTabView key={tab.id} tab={tab} />
        ) : tab.kind === 'aggregation' ? (
          <AggregationTabView key={tab.id} tab={tab} />
        ) : tab.kind === 'shell' ? (
          <ShellTabView key={tab.id} tab={tab} />
        ) : tab.kind === 'serverStatus' ? (
          <ServerStatusTabView key={tab.id} tab={tab} />
        ) : tab.kind === 'profiler' ? (
          <ProfilerTabView key={tab.id} tab={tab} />
        ) : tab.kind === 'users' ? (
          <UsersTabView key={tab.id} tab={tab} />
        ) : tab.kind === 'gridfs' ? (
          <GridFsTabView key={tab.id} tab={tab} />
        ) : tab.kind === 'databaseStats' ? (
          <DatabaseStatsView key={tab.id} tab={tab} />
        ) : tab.kind === 'collectionStats' ? (
          <CollectionStatsView key={tab.id} tab={tab} />
        ) : tab.kind === 'schema' ? (
          <SchemaTabView key={tab.id} tab={tab} />
        ) : (
          <QueryTabView key={tab.id} tab={tab} />
        )}
      </div>
      <PendingGuardDialog />
    </div>
  )
}
