import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { McpActivityEntry, McpCallOutcome } from '@shared/types/mcp'
import { Badge, type BadgeTone } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { Input } from '@renderer/components/ui/Input'
import { NativeSelect } from '@renderer/components/ui/Select'
import { Toolbar, ToolbarGroup, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import { useFormat } from '@renderer/lib/i18n'
import { useErrorText } from '../connections/error-text'
import { useConnectionsStore } from '../connections/store'
import {
  activityQuery,
  activityTarget,
  MCP_OUTCOMES,
  MCP_TOOL_NAMES,
  type ActivityFilters
} from './admin-logic'

const TH = 'px-3 py-2 text-left text-ui-sm font-semibold text-fg-muted whitespace-nowrap'
const CELL = 'px-3 py-1.5 align-top'
const FILTER_DELAY_MS = 300

const OUTCOME_TONES: Record<McpCallOutcome, BadgeTone> = {
  ok: 'success',
  error: 'danger',
  denied: 'warning',
  timeout: 'warning'
}

/** Administration › MCP › Activity: every MCP call, newest first, with filters. */
export function McpActivityTable(): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const errorText = useErrorText()
  const { formatDateTime, formatBytes, formatNumber } = useFormat()
  const connections = useConnectionsStore((state) => state.saved)
  const [filters, setFilters] = useState<ActivityFilters>({ sub: '', tool: '', outcome: 'all' })
  const [entries, setEntries] = useState<McpActivityEntry[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (current: ActivityFilters) => {
    setBusy(true)
    try {
      setEntries(await window.api.mcp.listActivity(activityQuery(current)))
      setError(null)
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => void load(filters), FILTER_DELAY_MS)
    const off = window.api.mcp.onChanged(() => void load(filters))
    return () => {
      clearTimeout(timer)
      off()
    }
  }, [filters, load])

  const connectionName = (id: string): string =>
    connections.find((c) => c.config.id === id)?.config.name ?? id

  return (
    <div className="flex flex-col gap-2">
      <Toolbar label={t('admin.activity.filters')} className="px-0">
        <ToolbarGroup>
          <Input
            value={filters.sub}
            onChange={(event) => setFilters({ ...filters, sub: event.target.value })}
            placeholder={t('admin.activity.user')}
            aria-label={t('admin.activity.user')}
            className="w-44"
          />
        </ToolbarGroup>
        <ToolbarGroup>
          <NativeSelect
            ariaLabel={t('admin.activity.tool')}
            value={filters.tool}
            onChange={(tool) => setFilters({ ...filters, tool })}
            options={[
              { value: '', label: t('admin.activity.allTools') },
              ...MCP_TOOL_NAMES.map((name) => ({ value: name, label: name }))
            ]}
            className="w-48"
          />
          <NativeSelect
            ariaLabel={t('admin.activity.outcome')}
            value={filters.outcome}
            onChange={(outcome) => setFilters({ ...filters, outcome })}
            options={[
              { value: 'all' as const, label: t('admin.activity.allOutcomes') },
              ...MCP_OUTCOMES.map((value) => ({ value, label: t(`outcomes.${value}`) }))
            ]}
            className="w-40"
          />
        </ToolbarGroup>
        <ToolbarSpacer />
        <ToolbarGroup>
          <Button onClick={() => void load(filters)} disabled={busy}>
            {t('admin.activity.refresh')}
          </Button>
        </ToolbarGroup>
      </Toolbar>
      {error !== null && (
        <InlineStatus tone="danger" role="alert">
          {t('admin.activity.loadError', { error: errorText(error) })}
        </InlineStatus>
      )}
      {entries === null ? (
        error === null && (
          <InlineStatus tone="busy" role="status">
            {t('admin.activity.loading')}
          </InlineStatus>
        )
      ) : entries.length === 0 ? (
        <p className="text-fg-muted">{t('admin.activity.empty')}</p>
      ) : (
        <div className="max-h-[28rem] max-w-full overflow-auto rounded-panel border border-border">
          <table className="w-full border-collapse">
            <thead className="sticky top-0 border-b border-border bg-surface-muted">
              <tr>
                <th scope="col" className={TH}>
                  {t('admin.activity.time')}
                </th>
                <th scope="col" className={TH}>
                  {t('admin.activity.user')}
                </th>
                <th scope="col" className={TH}>
                  {t('admin.activity.client')}
                </th>
                <th scope="col" className={TH}>
                  {t('admin.activity.tool')}
                </th>
                <th scope="col" className={TH}>
                  {t('admin.activity.target')}
                </th>
                <th scope="col" className={TH}>
                  {t('admin.activity.outcome')}
                </th>
                <th scope="col" className={`${TH} text-right`}>
                  {t('admin.activity.duration')}
                </th>
                <th scope="col" className={`${TH} text-right`}>
                  {t('admin.activity.size')}
                </th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry, index) => (
                <tr key={`${entry.at}:${index}`} className="border-b border-border last:border-b-0">
                  <td className={`${CELL} whitespace-nowrap text-fg-muted`}>
                    {formatDateTime(new Date(entry.at), {
                      dateStyle: 'short',
                      timeStyle: 'medium'
                    })}
                  </td>
                  <td className={`${CELL} font-mono text-ui-sm`}>{entry.sub ?? t('none')}</td>
                  <td className={CELL}>
                    <span className="flex flex-col">
                      <span
                        className="max-w-48 truncate"
                        title={`${entry.client} · ${t('admin.activity.clientReported')}`}
                      >
                        {entry.client}
                      </span>
                      <span className="text-ui-sm text-fg-muted">
                        {t(`tokenKinds.${entry.tokenKind}`)}
                      </span>
                    </span>
                  </td>
                  <td className={`${CELL} font-mono text-ui-sm`}>{entry.tool}</td>
                  <td className={`${CELL} max-w-64`}>
                    <span className="block truncate" title={entry.args}>
                      {activityTarget(entry, connectionName) || t('none')}
                    </span>
                  </td>
                  <td className={CELL}>
                    <span className="flex flex-col items-start gap-0.5">
                      <Badge tone={OUTCOME_TONES[entry.outcome]} title={entry.error}>
                        {t(`outcomes.${entry.outcome}`)}
                      </Badge>
                      {entry.error && (
                        <span className="max-w-64 text-ui-sm break-words text-fg-muted select-text">
                          {entry.error}
                        </span>
                      )}
                    </span>
                  </td>
                  <td className={`${CELL} text-right whitespace-nowrap tabular-nums`}>
                    {t('admin.activity.ms', { value: formatNumber(entry.durationMs) })}
                  </td>
                  <td className={`${CELL} text-right whitespace-nowrap tabular-nums`}>
                    {formatBytes(entry.resultBytes)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
