import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { SavedConnection } from '@shared/types/connection'
import { ColorSwatch } from '@renderer/components/ui/Badge'
import { NativeSelect, type SelectOption } from '@renderer/components/ui/Select'
import { useConnectionsStore } from '../connections/store'
import { useExplorerStore } from '../explorer/store'
import { loadKeys } from '../explorer/tree-model'

interface ShellContextSelectorProps {
  connectionId: string
  connection: SavedConnection | undefined
  database: string
  disabled: boolean
  onChange: (database: string) => void
}

/**
 * `connection › database` of the toolbar (mockup 07). The databases come from the tree's
 * list (loaded when missing); picking one runs `use <database>` in the session.
 */
export function ShellContextSelector({
  connectionId,
  connection,
  database,
  disabled,
  onChange
}: ShellContextSelectorProps): React.JSX.Element {
  const { t } = useTranslation('shell')
  const key = loadKeys.databases(connectionId)
  const list = useExplorerStore((s) => s.databases[key])
  const connected = useConnectionsStore((s) => s.statuses[connectionId]?.state === 'connected')

  useEffect(() => {
    if (!list && connected) void useExplorerStore.getState().load(key)
  }, [list, connected, key])

  // Database names are data: not translated. The current one is listed even when unknown.
  const options = useMemo<SelectOption<string>[]>(() => {
    const names = (list ?? []).map((db) => db.name)
    if (!names.includes(database)) names.push(database)
    return names.sort((a, b) => a.localeCompare(b)).map((name) => ({ value: name, label: name }))
  }, [list, database])

  return (
    <div className="flex min-w-0 items-center gap-2">
      <ColorSwatch color={connection?.config.appearance.color} />
      <span className="truncate text-fg-muted">{connection?.config.name}</span>
      <span aria-hidden="true" className="text-fg-muted">
        ›
      </span>
      <NativeSelect
        ariaLabel={t('toolbar.database')}
        value={database}
        onChange={onChange}
        options={options}
        disabled={disabled}
        className="w-44"
      />
    </div>
  )
}
