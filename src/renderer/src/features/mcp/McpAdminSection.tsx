import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { Switch } from '@renderer/components/ui/Switch'
import { useErrorText } from '../connections/error-text'
import { CopyButton } from './CopyButton'
import { McpActivityTable } from './McpActivityTable'
import { McpConnectionsTable } from './McpConnectionsTable'
import { McpCredentialsTable } from './McpCredentialsTable'
import { Section } from './Section'
import { useMcpStore } from './store'

/**
 * Administration › MCP: the server-wide switch, the connections exposed to MCP, every
 * token and OAuth client, and the activity log.
 */
export function McpAdminSection(): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const errorText = useErrorText()
  const { status, statusError, loadStatus, setEnabled } = useMcpStore()
  const [toggleError, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const error = toggleError ?? statusError

  useEffect(() => {
    void loadStatus()
    return window.api.mcp.onChanged(() => void loadStatus())
  }, [loadStatus])

  const toggle = async (enabled: boolean): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await setEnabled(enabled)
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="flex flex-col gap-8 px-5 py-4">
        <Section title={t('admin.title')} description={t('admin.description')}>
          <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
            <Switch
              checked={status?.enabled ?? false}
              disabled={status === null || busy}
              onCheckedChange={(enabled) => void toggle(enabled)}
              label={t('admin.enabled')}
              description={status?.enabled ? t('admin.enabledOn') : t('admin.enabledOff')}
            />
            {status && (
              <div className="flex min-w-0 items-center gap-2">
                <span className="text-fg-muted">{t('user.endpoint')}</span>
                <code className="truncate font-mono text-fg select-text">{status.endpointUrl}</code>
                <CopyButton text={status.endpointUrl} label={t('copy')} size="sm" />
              </div>
            )}
          </div>
          {status && !status.secure && (
            <InlineStatus tone="neutral">{t('user.insecure')}</InlineStatus>
          )}
          {error !== null && (
            <InlineStatus tone="danger" role="alert">
              {t('admin.switchError', { error: errorText(error) })}
            </InlineStatus>
          )}
        </Section>
        <Section
          title={t('admin.connections.title')}
          description={t('admin.connections.description')}
        >
          <McpConnectionsTable />
        </Section>
        <Section
          title={t('admin.credentials.title')}
          description={t('admin.credentials.description')}
        >
          <McpCredentialsTable />
        </Section>
        <Section title={t('admin.activity.title')} description={t('admin.activity.description')}>
          <McpActivityTable />
        </Section>
      </div>
    </div>
  )
}
