import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { HISTORY_ENTRY_TYPES, type HistoryEntryType } from '@shared/types/history'
import type { Environment } from '@shared/types/connection'
import { Button } from '@renderer/components/ui/Button'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { IconButton } from '@renderer/components/ui/IconButton'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { SearchField } from '@renderer/components/ui/SearchField'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { NativeSelect } from '@renderer/components/ui/Select'
import { CloseIcon } from '@renderer/components/ui/icons'
import { useFormat } from '@renderer/lib/i18n'
import { useSavedConnection } from '../connections/store'
import { useActiveTab } from '../tabs/store'
import { tabCollection } from '../tabs/types'
import { FilterChip } from './FilterChip'
import {
  DATE_FILTERS,
  HISTORY_SCOPES,
  countByType,
  defaultScope,
  filterEntries,
  filterExceptType,
  groupByDay,
  relativeDay,
  scopeAvailable,
  type DateFilter,
  type HistoryContext
} from './history-model'
import {
  buildExportFile,
  downloadJson,
  HISTORY_EXPORT_FILE_NAME,
  parseImportFile
} from './history-file'
import { useHistoryStore } from './history-store'
import { HistoryEntryCard } from './HistoryEntryCard'
import { HistoryIcon } from './icons'

const ENVIRONMENTS: readonly Environment[] = ['production', 'test', 'development', 'none']
const OUTCOME_FILTERS = ['all', 'success', 'error'] as const

/**
 * Docked query history (PROJECT.md §7, mockup 11): scope, search, filters, entries grouped by
 * day, export / import and clear. Follows the active tab unless opened from a tree node.
 */
export function HistoryPanel(): React.JSX.Element {
  const { t } = useTranslation('history')
  const { t: tc } = useTranslation('connections')
  const { formatDateTime } = useFormat()
  const entries = useHistoryStore((s) => s.entries)
  const pinned = useHistoryStore((s) => s.pinned)
  const chosenScope = useHistoryStore((s) => s.scope)
  const filters = useHistoryStore((s) => s.filters)
  const { closePanel, setScope, setFilters, openPanel } = useHistoryStore.getState()
  const activeTab = useActiveTab()
  const [clearing, setClearing] = useState(false)
  const [importStatus, setImportStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const context = useMemo<HistoryContext | null>(() => {
    if (pinned) return pinned
    if (!activeTab) return null
    return {
      connectionId: activeTab.connectionId,
      database: activeTab.database,
      collection: tabCollection(activeTab)
    }
  }, [pinned, activeTab])
  const contextConnection = useSavedConnection(context?.connectionId)
  const scope =
    chosenScope && scopeAvailable(chosenScope, context) ? chosenScope : defaultScope(context)

  const now = new Date()
  const beforeType = filterExceptType(entries, scope, context, filters, now)
  const shown = filterEntries(entries, scope, context, filters, now)
  const counts = countByType(beforeType)
  const groups = groupByDay(shown)
  const chipTypes = HISTORY_ENTRY_TYPES.filter(
    (type) => type === 'find' || (counts.get(type) ?? 0) > 0 || filters.type === type
  )

  const exportHistory = (): void => {
    downloadJson(HISTORY_EXPORT_FILE_NAME, JSON.stringify(buildExportFile(entries), null, 2))
  }

  const importHistory = async (file: File): Promise<void> => {
    setImportStatus(null)
    const parsed = parseImportFile(await file.text())
    if (!parsed) {
      setImportStatus({ ok: false, text: t('import.invalid') })
      return
    }
    try {
      const result = await window.api.history.import({ entries: parsed })
      setImportStatus({ ok: true, text: t('import.done', { ...result }) })
    } catch {
      setImportStatus({ ok: false, text: t('import.failed') })
    }
  }

  const dayLabel = (day: string): string => {
    const relative = relativeDay(day, now)
    if (relative) return t(`day.${relative}`)
    const [year, month, date] = day.split('-').map(Number)
    return formatDateTime(new Date(year ?? 0, (month ?? 1) - 1, date ?? 1), { dateStyle: 'full' })
  }

  return (
    <aside
      aria-labelledby="history-panel-title"
      data-workspace-part="history"
      className="flex w-[min(28rem,45vw)] shrink-0 flex-col border-l border-border bg-surface max-[75rem]:absolute max-[75rem]:inset-y-0 max-[75rem]:right-0 max-[75rem]:z-30 max-[75rem]:w-[min(28rem,90vw)] max-[75rem]:shadow-lg"
    >
      <div className="flex items-center gap-2 border-b border-border py-2 pr-2 pl-4">
        <h2 id="history-panel-title" className="min-w-0 flex-1 text-title font-semibold">
          {t('panel.title')}
        </h2>
        <IconButton label={t('panel.close')} onClick={closePanel}>
          <CloseIcon />
        </IconButton>
      </div>

      <div className="flex flex-col gap-2 border-b border-border px-4 py-3">
        <SegmentedControl
          size="sm"
          ariaLabel={t('scope.label')}
          value={scope}
          onChange={setScope}
          options={HISTORY_SCOPES.filter((s) => scopeAvailable(s, context)).map((s) => ({
            value: s,
            label: t(`scope.${s}`)
          }))}
        />
        {context && scope !== 'all' && (
          <p className="flex flex-wrap items-center gap-x-2 text-ui-sm text-fg-muted">
            <span className="min-w-0 break-all">
              {scope === 'collection'
                ? t('panel.contextCollection', {
                    collection: context.collection ?? '',
                    database: context.database ?? ''
                  })
                : scope === 'database'
                  ? t('panel.contextDatabase', { database: context.database ?? '' })
                  : (contextConnection?.config.name ?? '')}
            </span>
            {pinned && (
              <Button variant="link" size="sm" onClick={() => openPanel()}>
                {t('panel.follow')}
              </Button>
            )}
          </p>
        )}
        <SearchField
          label={t('search.label')}
          placeholder={t('search.placeholder')}
          value={filters.search}
          onChange={(event) => setFilters({ search: event.target.value })}
        />
        <div role="group" aria-label={t('filters.label')} className="flex flex-wrap gap-1.5">
          <FilterChip pressed={filters.type === 'all'} onClick={() => setFilters({ type: 'all' })}>
            {t('filters.all', { count: beforeType.length })}
          </FilterChip>
          {chipTypes.map((type: HistoryEntryType) => (
            <FilterChip
              key={type}
              pressed={filters.type === type}
              onClick={() => setFilters({ type: filters.type === type ? 'all' : type })}
            >
              {t('filters.type', { name: t(`type.${type}`), count: counts.get(type) ?? 0 })}
            </FilterChip>
          ))}
          <FilterChip
            pressed={filters.savedOnly}
            onClick={() => setFilters({ savedOnly: !filters.savedOnly })}
          >
            {t('filters.saved')}
          </FilterChip>
          <FilterChip
            pressed={filters.outcome === 'error'}
            onClick={() => setFilters({ outcome: filters.outcome === 'error' ? 'all' : 'error' })}
          >
            {t('filters.errors')}
          </FilterChip>
          <FilterChip
            pressed={filters.slowOnly}
            onClick={() => setFilters({ slowOnly: !filters.slowOnly })}
          >
            {t('filters.slow')}
          </FilterChip>
        </div>
        <div className="flex flex-wrap gap-2">
          <NativeSelect<DateFilter>
            ariaLabel={t('filters.date.label')}
            value={filters.date}
            onChange={(date) => setFilters({ date })}
            options={DATE_FILTERS.map((date) => ({
              value: date,
              label: t(`filters.date.${date}`)
            }))}
            className="w-36"
          />
          <NativeSelect<Environment | 'all'>
            ariaLabel={t('filters.environment.label')}
            value={filters.environment}
            onChange={(environment) => setFilters({ environment })}
            options={[
              { value: 'all', label: t('filters.environment.all') },
              ...ENVIRONMENTS.map((env) => ({ value: env, label: tc(`environment.long.${env}`) }))
            ]}
            className="w-40"
          />
          <NativeSelect<'all' | 'success' | 'error'>
            ariaLabel={t('filters.outcome.label')}
            value={filters.outcome}
            onChange={(outcome) => setFilters({ outcome })}
            options={OUTCOME_FILTERS.map((outcome) => ({
              value: outcome,
              label: t(`filters.outcome.${outcome}`)
            }))}
            className="w-36"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {shown.length === 0 ? (
          <EmptyState
            icon={<HistoryIcon />}
            title={entries.length === 0 ? t('empty.title') : t('empty.noMatchTitle')}
            message={entries.length === 0 ? t('empty.message') : t('empty.noMatchMessage')}
          />
        ) : (
          <div aria-label={t('panel.list')} role="feed" className="flex flex-col gap-2">
            {groups.map((group) => (
              <section key={group.day} className="flex flex-col gap-2">
                <h3 className="pt-1 text-ui-sm font-semibold tracking-wider text-fg-muted uppercase">
                  {dayLabel(group.day)}
                </h3>
                {group.entries.map((entry) => (
                  <HistoryEntryCard
                    key={entry.id}
                    entry={entry}
                    showWhere={scope !== 'collection'}
                  />
                ))}
              </section>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2 border-t border-border px-4 py-3">
        {importStatus && (
          <InlineStatus tone={importStatus.ok ? 'success' : 'danger'} role="status">
            {importStatus.text}
          </InlineStatus>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 text-ui-sm text-fg-muted">{t('panel.hint')}</p>
          <Button size="sm" variant="ghost" onClick={exportHistory} disabled={entries.length === 0}>
            {t('export.button')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => fileInput.current?.click()}>
            {t('import.button')}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void importHistory(file)
            }}
          />
          <Button
            size="sm"
            variant="danger-ghost"
            onClick={() => setClearing(true)}
            disabled={entries.length === 0}
          >
            {t('clear.button')}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={clearing}
        onOpenChange={setClearing}
        title={t('clear.title')}
        message={t('clear.message')}
        confirmLabel={t('clear.confirm')}
        danger
        onConfirm={() => window.api.history.clear()}
      />
    </aside>
  )
}
