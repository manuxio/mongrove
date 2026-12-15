import { useMemo, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { connectionLabelParts } from '@shared/connections/label'
import type { SavedConnection } from '@shared/types/connection'
import { ColorSwatch, StatusDot } from '@renderer/components/ui/Badge'
import { SearchField } from '@renderer/components/ui/SearchField'
import { AccessBadge } from '../access/AccessBadge'
import { useAccessContext } from '../access/hooks'
import { accessBadgeLevel } from '../access/permissions'
import { EnvironmentBadge } from './EnvironmentBadge'
import { useConnectionsStore } from './store'
import { useConnectionTag } from './useConnectionTag'

export interface ConnectionListProps {
  search: string
  onSearchChange: (search: string) => void
  selectedId: string | null
  onSelect: (id: string) => void
  onConnect: (id: string) => void
}

interface Group {
  /** '' = no group. */
  name: string
  items: SavedConnection[]
}

function matches(connection: SavedConnection, query: string): boolean {
  if (!query) return true
  const { config } = connection
  const haystack = [
    config.name,
    config.group ?? '',
    config.replicaSetName ?? '',
    config.uri ?? '',
    ...config.hosts.map((hp) => hp.host)
  ]
    .join(' ')
    .toLowerCase()
  return haystack.includes(query)
}

/** Groups (alphabetical, ungrouped last), connections sorted by name within each group. */
function groupConnections(saved: SavedConnection[], query: string, locale: string): Group[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true })
  const byGroup = new Map<string, SavedConnection[]>()
  for (const connection of saved) {
    if (!matches(connection, query)) continue
    const name = connection.config.group?.trim() ?? ''
    const items = byGroup.get(name) ?? []
    items.push(connection)
    byGroup.set(name, items)
  }
  return [...byGroup.entries()]
    .map(([name, items]) => ({
      name,
      items: items.sort((a, b) => collator.compare(a.config.name, b.config.name))
    }))
    .sort((a, b) => {
      if (a.name === '' || b.name === '') return a.name === '' ? 1 : -1
      return collator.compare(a.name, b.name)
    })
}

/** Left pane of the connection manager: search and the grouped list (listbox). */
export function ConnectionList({
  search,
  onSearchChange,
  selectedId,
  onSelect,
  onConnect
}: ConnectionListProps): React.JSX.Element {
  const { t, i18n } = useTranslation('connections')
  const saved = useConnectionsStore((state) => state.saved)
  const statuses = useConnectionsStore((state) => state.statuses)
  const tagOf = useConnectionTag()
  const access = useAccessContext()
  const query = search.trim().toLowerCase()
  const groups = useMemo(
    () => groupConnections(saved, query, i18n.resolvedLanguage ?? i18n.language),
    [saved, query, i18n.resolvedLanguage, i18n.language]
  )
  const flat = groups.flatMap((g) => g.items.map((c) => c.config.id))

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const index = selectedId ? flat.indexOf(selectedId) : -1
    let next: string | undefined
    if (event.key === 'ArrowDown') next = flat[Math.min(index + 1, flat.length - 1)]
    else if (event.key === 'ArrowUp') next = flat[Math.max(index - 1, 0)]
    else if (event.key === 'Home') next = flat[0]
    else if (event.key === 'End') next = flat[flat.length - 1]
    else if (event.key === 'Enter' && selectedId) {
      event.preventDefault()
      onConnect(selectedId)
      return
    } else return
    event.preventDefault()
    if (next) {
      onSelect(next)
      document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' })
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="p-3">
        <SearchField
          label={t('manager.search')}
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder={t('manager.search')}
        />
      </div>
      <div
        role="listbox"
        tabIndex={0}
        aria-label={t('manager.listLabel')}
        aria-activedescendant={selectedId ? optionId(selectedId) : undefined}
        onKeyDown={onKeyDown}
        className={`group min-h-0 flex-1 overflow-auto px-3 pb-3 focus:outline-none ${selectedId ? '' : 'focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset'}`}
      >
        {groups.length === 0 && (
          <p className="px-2 py-6 text-center text-fg-muted">
            {saved.length === 0 ? t('manager.empty') : t('manager.noMatches')}
          </p>
        )}
        {groups.map((group) => (
          <div key={group.name} role="group" aria-label={group.name || t('manager.ungrouped')}>
            <p
              aria-hidden="true"
              className="px-2 pt-3 pb-1 text-ui-xs font-semibold tracking-wider break-words text-fg-muted uppercase"
            >
              {t('manager.groupHeading', {
                name: group.name || t('manager.ungrouped'),
                count: group.items.length
              })}
            </p>
            {group.items.map((connection) => {
              const { config } = connection
              const { address } = connectionLabelParts(config)
              const selected = config.id === selectedId
              const state = statuses[config.id]?.state
              const open = state === 'connected' || state === 'connecting'
              const accessLevel = accessBadgeLevel(access, connection)
              return (
                <div
                  key={config.id}
                  id={optionId(config.id)}
                  role="option"
                  aria-selected={selected}
                  onClick={() => onSelect(config.id)}
                  onDoubleClick={() => onConnect(config.id)}
                  className={`flex h-control cursor-default items-center gap-2 rounded-control px-2 ${selected ? 'bg-accent-subtle text-fg group-focus-visible:inset-ring-2 group-focus-visible:inset-ring-focus' : 'hover:bg-hover'}`}
                >
                  <ColorSwatch color={config.appearance.color} />
                  <EnvironmentBadge environment={config.appearance.environment} />
                  <span className="min-w-0 flex-1 truncate font-medium" title={config.name}>
                    {config.name}
                  </span>
                  {open && state && <StatusDot state={state} label={t(`status.${state}`)} />}
                  <AccessBadge level={accessLevel} />
                  <span
                    className={`${accessLevel ? 'max-w-[30%]' : 'max-w-[45%]'} shrink-0 truncate font-mono text-ui-sm text-fg-muted`}
                  >
                    {address || tagOf(config)}
                  </span>
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

function optionId(id: string): string {
  return `connection-option-${id}`
}
