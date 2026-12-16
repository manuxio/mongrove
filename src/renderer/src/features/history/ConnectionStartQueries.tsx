import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { useFormat } from '@renderer/lib/i18n'
import { useConnectionsStore } from '../connections/store'
import { EnvironmentBadge } from '../connections/EnvironmentBadge'
import { useHistoryStore } from './history-store'
import { QueryTextLine } from './QueryTextLine'
import { openInNewTab } from './reopen'

const MAX_ITEMS = 8

/**
 * Start page of a newly opened connection (PROJECT.md §7): with no tab open, the latest
 * queries run on the connection opened last, one click to reopen them.
 */
export function ConnectionStartQueries(): React.JSX.Element | null {
  const { t } = useTranslation('history')
  const { formatDateTime } = useFormat()
  const connectionId = useConnectionsStore((s) => {
    const open = s.openOrder.filter((id) => s.statuses[id]?.state === 'connected')
    return open[open.length - 1] ?? null
  })
  const connection = useConnectionsStore((s) =>
    connectionId ? s.saved.find((c) => c.config.id === connectionId) : undefined
  )
  const entries = useHistoryStore((s) => s.entries)
  const latest = useMemo(
    () =>
      entries
        .filter(
          (e) =>
            e.connectionId === connectionId &&
            e.query !== null &&
            e.database !== null &&
            e.collection !== null
        )
        .slice(0, MAX_ITEMS),
    [entries, connectionId]
  )
  if (!connectionId || !connection || latest.length === 0) return null

  return (
    <section
      aria-labelledby="history-start-title"
      className="mx-auto flex w-full max-w-2xl flex-col gap-2 px-6 pb-6"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="history-start-title" className="min-w-0 flex-1 font-semibold break-words">
          {t('start.title', { connection: connection.config.name })}
        </h2>
        <EnvironmentBadge environment={connection.config.appearance.environment} />
        <Button
          size="sm"
          variant="link"
          onClick={() =>
            useHistoryStore.getState().openPanel({
              context: { connectionId, database: null, collection: null },
              scope: 'connection'
            })
          }
        >
          {t('start.showAll')}
        </Button>
      </div>
      <ul className="flex flex-col gap-1.5">
        {latest.map((entry) => {
          const { query, database, collection } = entry
          if (!query || database === null || collection === null) return null
          return (
            <li
              key={entry.id}
              className="flex items-center gap-3 rounded-control border border-border px-3 py-2"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-ui-sm break-all text-fg-muted">
                  {`${database}.${collection} · ${formatDateTime(new Date(entry.at))}`}
                </span>
                <QueryTextLine query={query} className="line-clamp-2" />
              </div>
              <Button
                size="sm"
                onClick={() => void openInNewTab({ connectionId, database, collection }, query)}
              >
                {t('entry.open')}
              </Button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
