import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SavedConnection } from '@shared/types/connection'
import { MCP_LEVELS, type McpConnectionSettings, type McpLevel } from '@shared/types/mcp'
import { ColorSwatch } from '@renderer/components/ui/Badge'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { useErrorText } from '../connections/error-text'
import { EnvironmentBadge } from '../connections/EnvironmentBadge'
import { useConnectionsStore } from '../connections/store'
import { Checkbox } from './Checkbox'
import { DatabasesPopover } from './DatabasesPopover'
import {
  needsConfirmName,
  settingsOf,
  withConfirmWrites,
  withLevel,
  withQueryHistory
} from './mcp-settings'

const TH = 'px-3 py-2 text-left text-ui-sm font-semibold text-fg-muted'
const CELL = 'px-3 py-1.5 align-middle'

interface PendingName {
  connection: SavedConnection
  settings: McpConnectionSettings
}

/**
 * Connections exposed to MCP: level, databases and write confirmation per connection, and
 * (desktop only, `showQueryHistory`) whether `query_history` may read the user's queries.
 * Changes are saved at once (optimistic, rolled back if the server refuses).
 */
export function McpConnectionsTable({
  showQueryHistory = false
}: {
  showQueryHistory?: boolean
}): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const errorText = useErrorText()
  const connections = useConnectionsStore((state) => state.saved)
  const upsertSaved = useConnectionsStore((state) => state.upsertSaved)
  const [saving, setSaving] = useState<Record<string, true>>({})
  const [error, setError] = useState<{ name: string; error: unknown } | null>(null)
  const [pendingName, setPendingName] = useState<PendingName | null>(null)

  const save = async (
    connection: SavedConnection,
    settings: McpConnectionSettings,
    confirmName?: string
  ): Promise<void> => {
    const id = connection.config.id
    setError(null)
    setSaving((current) => ({ ...current, [id]: true }))
    upsertSaved({ ...connection, config: { ...connection.config, mcp: settings } })
    try {
      const saved = await window.api.mcp.setConnectionSettings({
        connectionId: id,
        settings,
        ...(confirmName === undefined ? {} : { confirmName })
      })
      upsertSaved(saved)
    } catch (err) {
      upsertSaved(connection)
      setError({ name: connection.config.name, error: err })
    } finally {
      setSaving((current) => {
        const next = { ...current }
        delete next[id]
        return next
      })
    }
  }

  const change = (connection: SavedConnection, settings: McpConnectionSettings): void => {
    void save(connection, settings)
  }

  const changeLevel = (connection: SavedConnection, level: McpLevel): void => {
    const environment = connection.config.appearance.environment
    const current = settingsOf(connection.config)
    const next = withLevel(current, level, environment)
    if (needsConfirmName(environment, current.level, level)) {
      setPendingName({ connection, settings: next })
      return
    }
    change(connection, next)
  }

  if (connections.length === 0) {
    return <p className="text-fg-muted">{t('admin.connections.empty')}</p>
  }

  return (
    <div className="flex flex-col gap-2">
      {error !== null && (
        <InlineStatus tone="danger" role="alert">
          {t('admin.connections.saveError', { name: error.name, error: errorText(error.error) })}
        </InlineStatus>
      )}
      <div className="max-w-full overflow-auto rounded-panel border border-border">
        <table className="w-full border-collapse">
          <thead className="border-b border-border bg-surface-muted">
            <tr>
              <th scope="col" className={TH}>
                {t('admin.connections.connection')}
              </th>
              <th scope="col" className={TH}>
                {t('admin.connections.access')}
              </th>
              <th scope="col" className={TH}>
                {t('admin.connections.databases')}
              </th>
              <th scope="col" className={TH}>
                {t('admin.connections.confirmWrites')}
              </th>
              {showQueryHistory && (
                <th scope="col" className={TH}>
                  {t('admin.connections.queryHistory')}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {connections.map((connection) => {
              const { config } = connection
              const settings = settingsOf(config)
              const environment = config.appearance.environment
              const production = environment === 'production'
              const busy = saving[config.id] === true
              return (
                <tr key={config.id} className="border-b border-border last:border-b-0">
                  <th scope="row" className={`${CELL} text-left font-normal`}>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <ColorSwatch color={config.appearance.color} />
                      <EnvironmentBadge environment={environment} />
                      <span className="max-w-56 truncate text-fg" title={config.name}>
                        {config.name}
                      </span>
                    </span>
                  </th>
                  <td className={CELL}>
                    <SegmentedControl
                      size="sm"
                      ariaLabel={t('admin.connections.accessLabel', { name: config.name })}
                      value={settings.level}
                      disabled={busy}
                      onChange={(level) => changeLevel(connection, level)}
                      options={MCP_LEVELS.map((value) => ({
                        value,
                        label: t(`levels.${value}`)
                      }))}
                    />
                  </td>
                  <td className={CELL}>
                    {settings.level === 'hidden' ? (
                      <span className="text-fg-muted">{t('admin.connections.notExposed')}</span>
                    ) : (
                      <DatabasesPopover
                        connectionId={config.id}
                        connectionName={config.name}
                        settings={settings}
                        disabled={busy}
                        onChange={(next) => change(connection, next)}
                      />
                    )}
                  </td>
                  <td className={CELL}>
                    {settings.level === 'readwrite' ? (
                      <Checkbox
                        label={
                          production
                            ? t('admin.connections.alwaysConfirmed')
                            : t('admin.connections.confirm')
                        }
                        checked={production || settings.confirmWrites}
                        disabled={production || busy}
                        onChange={(checked) =>
                          change(connection, withConfirmWrites(settings, checked, environment))
                        }
                      />
                    ) : (
                      <span className="text-fg-muted">{t('admin.connections.noWrites')}</span>
                    )}
                  </td>
                  {showQueryHistory && (
                    <td className={CELL}>
                      {settings.level === 'hidden' ? (
                        <span className="text-fg-muted">{t('admin.connections.notExposed')}</span>
                      ) : (
                        <Checkbox
                          label={t('admin.connections.queryHistoryShare')}
                          checked={settings.queryHistory === true}
                          disabled={busy}
                          onChange={(checked) =>
                            change(connection, withQueryHistory(settings, checked))
                          }
                        />
                      )}
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-ui-sm text-fg-muted">{t('admin.connections.productionHint')}</p>
      {showQueryHistory && (
        <p className="text-ui-sm text-fg-muted">{t('admin.connections.queryHistoryHint')}</p>
      )}
      <ConfirmDialog
        open={pendingName !== null}
        onOpenChange={(open) => {
          if (!open) setPendingName(null)
        }}
        title={t('admin.connections.productionTitle')}
        message={t('admin.connections.productionMessage', {
          name: pendingName?.connection.config.name ?? ''
        })}
        confirmLabel={t('admin.connections.productionConfirm')}
        danger
        typedConfirmation={pendingName?.connection.config.name ?? ''}
        onConfirm={() => {
          if (!pendingName) return
          const { connection, settings } = pendingName
          void save(connection, settings, connection.config.name)
        }}
      />
    </div>
  )
}
