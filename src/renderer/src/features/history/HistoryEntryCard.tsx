import { useState } from 'react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import type { HistoryEntry } from '@shared/types/history'
import { Badge, type BadgeTone } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { IconButton } from '@renderer/components/ui/IconButton'
import { MENU_CONTENT, MENU_ITEM, MENU_SEPARATOR } from '@renderer/components/ui/menu'
import { copyText } from '@renderer/lib/clipboard'
import { useFormat } from '@renderer/lib/i18n'
import { useOpenConnections } from '../connections/store'
import { EnvironmentBadge } from '../connections/EnvironmentBadge'
import { SaveQueryDialog } from '../library/SaveQueryDialog'
import { useLibraryStore } from '../library/library-store'
import { copyTextOf } from './history-model'
import { MoreIcon, StarIcon } from './icons'
import { NoteDialog } from './NoteDialog'
import { QueryTextLine } from './QueryTextLine'
import { activeQueryTab, loadIntoTab, openInNewTab, openQuery } from './reopen'
import { openPipelineFromHistory } from '../aggregation/open'
import { useCanUseShell } from '../access/hooks'
import { openShellFromHistory } from '../shell/open'

const TYPE_TONES: Partial<Record<HistoryEntry['type'], BadgeTone>> = {
  find: 'accent',
  count: 'accent',
  explain: 'accent',
  shell: 'success',
  aggregate: 'warning',
  mcp: 'accent'
}

/** Translated text of a recorded error: its code's message, plus the server's message. */
function useErrorText(): (entry: HistoryEntry) => string | null {
  const { t, i18n } = useTranslation('history')
  return (entry) => {
    if (!entry.error) return null
    const { code, message } = entry.error
    const translated = i18n.exists(code, { ns: 'common' }) ? t(code, { ns: 'common' }) : null
    if (translated && message) return `${translated} ${message}`
    return translated ?? message
  }
}

export interface HistoryEntryCardProps {
  entry: HistoryEntry
  /** Show where it ran (database, collection, connection): scopes wider than a collection. */
  showWhere: boolean
}

/** One history entry (mockup 11): type, time, duration, results, query, actions. */
export function HistoryEntryCard({ entry, showWhere }: HistoryEntryCardProps): React.JSX.Element {
  const { t } = useTranslation('history')
  const { formatDateTime, formatNumber } = useFormat()
  const errorText = useErrorText()(entry)
  const savedName = useLibraryStore(
    (s) => s.queries.find((q) => q.id === entry.savedQueryId)?.name ?? null
  )
  const openConnections = useOpenConnections()
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null)
  const [saving, setSaving] = useState(false)
  const [unstarring, setUnstarring] = useState(false)
  const [editingNote, setEditingNote] = useState(false)

  const ref =
    entry.database !== null && entry.collection !== null
      ? { connectionId: entry.connectionId, database: entry.database, collection: entry.collection }
      : null
  const query = entry.query
  const canOpen = ref !== null && query !== null
  // An aggregate entry reopens in an aggregation editor (features/aggregation-editor.md).
  const pipelineText = entry.type === 'aggregate' && ref !== null ? entry.text : null
  // A shell entry reopens in a SmartShell tab, not run (features/smartshell.md).
  const canUseShell = useCanUseShell()
  const shellText = entry.type === 'shell' && canUseShell ? entry.text : null
  const current = activeQueryTab()
  const otherConnections = openConnections.filter((c) => c.config.id !== entry.connectionId)

  const duration =
    entry.durationMs === null
      ? null
      : entry.durationMs >= 1000
        ? t('entry.durationS', {
            seconds: formatNumber(entry.durationMs / 1000, { maximumFractionDigits: 1 })
          })
        : t('entry.durationMs', { ms: Math.round(entry.durationMs) })
  const results =
    entry.resultCount === null
      ? null
      : entry.hasMore
        ? t('entry.documentsMore', { count: entry.resultCount })
        : t('entry.documents', { count: entry.resultCount })
  const meta = [
    formatDateTime(new Date(entry.at), { timeStyle: 'short' }),
    entry.outcome === 'error' ? t(`type.${entry.type}`) : null,
    // MCP calls: who called, and denials or timeouts by name.
    entry.mcp ? t('entry.mcpClient', { client: entry.mcp.client }) : null,
    entry.mcp && entry.mcp.outcome !== 'ok' && entry.mcp.outcome !== 'error'
      ? t(`mcp:outcomes.${entry.mcp.outcome}`)
      : null,
    duration,
    results
  ].filter((part): part is string => part !== null)

  const copy = (): void => {
    void copyText(copyTextOf(entry))
      .then(() => setCopied('ok'))
      .catch(() => setCopied('failed'))
      .finally(() => window.setTimeout(() => setCopied(null), 1500))
  }

  const saved = entry.savedQueryId !== null && savedName !== null

  return (
    <article
      aria-label={t(`type.${entry.type}`)}
      className="flex flex-col gap-1.5 rounded-panel border border-border bg-surface p-3"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {entry.outcome === 'error' ? (
          <Badge tone="danger" strong>
            {t('entry.error')}
          </Badge>
        ) : (
          <Badge tone={TYPE_TONES[entry.type] ?? 'neutral'} strong>
            {t(`type.${entry.type}`)}
          </Badge>
        )}
        <span className="min-w-0 flex-1 text-ui-sm break-words text-fg-muted">
          {meta.join(' · ')}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {canOpen && (
            <Button size="sm" onClick={() => openQuery(ref, query)} title={t('entry.openTooltip')}>
              {t('entry.open')}
            </Button>
          )}
          {ref && pipelineText && (
            <Button
              size="sm"
              onClick={() => void openPipelineFromHistory(ref, pipelineText)}
              title={t('aggregation:history.openTooltip')}
            >
              {t('entry.open')}
            </Button>
          )}
          {shellText && (
            <Button
              size="sm"
              onClick={() => void openShellFromHistory(entry)}
              title={t('shell:history.openTooltip')}
            >
              {t('entry.open')}
            </Button>
          )}
          <Button size="sm" onClick={copy} aria-live="polite">
            {copied === 'ok'
              ? t('entry.copied')
              : copied === 'failed'
                ? t('entry.copyFailed')
                : t('entry.copy')}
          </Button>
          {canOpen && (
            <IconButton
              size="sm"
              label={saved ? t('entry.unstar') : t('entry.star')}
              aria-pressed={saved}
              onClick={() => (saved ? setUnstarring(true) : setSaving(true))}
            >
              <StarIcon filled={saved} className={saved ? 'text-warning' : undefined} />
            </IconButton>
          )}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <IconButton size="sm" label={t('entry.more')}>
                <MoreIcon />
              </IconButton>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" sideOffset={4} className={MENU_CONTENT}>
                {canOpen && (
                  <>
                    <DropdownMenu.Item
                      className={MENU_ITEM}
                      disabled={!current}
                      onSelect={() => current && loadIntoTab(current.id, query)}
                    >
                      {t('entry.openCurrent')}
                    </DropdownMenu.Item>
                    <DropdownMenu.Item
                      className={MENU_ITEM}
                      onSelect={() => void openInNewTab(ref, query)}
                    >
                      {t('entry.openNew')}
                    </DropdownMenu.Item>
                    <DropdownMenu.Sub>
                      <DropdownMenu.SubTrigger className={MENU_ITEM}>
                        {t('entry.openOn')}
                      </DropdownMenu.SubTrigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.SubContent className={MENU_CONTENT} sideOffset={4}>
                          {otherConnections.length === 0 && (
                            <DropdownMenu.Item className={MENU_ITEM} disabled>
                              {t('entry.noOtherConnections')}
                            </DropdownMenu.Item>
                          )}
                          {otherConnections.map((connection) => (
                            <DropdownMenu.Item
                              key={connection.config.id}
                              className={MENU_ITEM}
                              onSelect={() =>
                                void openInNewTab(
                                  { ...ref, connectionId: connection.config.id },
                                  query
                                )
                              }
                            >
                              <span className="min-w-0 flex-1 truncate">
                                {connection.config.name}
                              </span>
                              <EnvironmentBadge
                                environment={connection.config.appearance.environment}
                              />
                            </DropdownMenu.Item>
                          ))}
                        </DropdownMenu.SubContent>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Sub>
                    <DropdownMenu.Separator className={MENU_SEPARATOR} />
                  </>
                )}
                <DropdownMenu.Item className={MENU_ITEM} onSelect={() => setEditingNote(true)}>
                  {entry.note ? t('entry.editNote') : t('entry.addNote')}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={MENU_ITEM}
                  onSelect={() => void window.api.history.remove([entry.id]).catch(() => undefined)}
                >
                  {t('entry.delete')}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
      {showWhere && (
        <div className="flex flex-wrap items-center gap-2 text-ui-sm text-fg-muted">
          <span className="min-w-0 font-mono break-all">
            {[entry.database, entry.collection].filter((part) => part !== null).join('.')}
          </span>
          <span className="min-w-0 break-words">{entry.connectionName}</span>
          <EnvironmentBadge environment={entry.environment} />
        </div>
      )}
      {query ? (
        <QueryTextLine query={query} />
      ) : (
        <p className="font-mono text-ui-sm break-all select-text">{entry.text}</p>
      )}
      {errorText && <p className="text-ui-sm break-words text-danger select-text">{errorText}</p>}
      {saved && (
        <p className="text-ui-sm text-warning">{t('entry.savedAs', { name: savedName })}</p>
      )}
      {entry.note && (
        <p className="text-ui-sm break-words whitespace-pre-wrap text-fg-muted italic select-text">
          {entry.note}
        </p>
      )}
      {ref && query && (
        <SaveQueryDialog
          open={saving}
          onOpenChange={setSaving}
          database={ref.database}
          collection={ref.collection}
          query={query}
          onSaved={(savedQuery) =>
            void window.api.history
              .update({ id: entry.id, savedQueryId: savedQuery.id })
              .catch(() => undefined)
          }
        />
      )}
      <ConfirmDialog
        open={unstarring}
        onOpenChange={setUnstarring}
        title={t('unstar.title')}
        message={t('unstar.message', { name: savedName ?? '' })}
        confirmLabel={t('unstar.confirm')}
        danger
        onConfirm={async () => {
          if (entry.savedQueryId) await window.api.library.delete(entry.savedQueryId)
        }}
      />
      <NoteDialog
        open={editingNote}
        onOpenChange={setEditingNote}
        note={entry.note ?? ''}
        onSave={(note) => window.api.history.update({ id: entry.id, note })}
      />
    </article>
  )
}
