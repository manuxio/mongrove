import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useErrorText } from '../../connections/error-text'
import { McpConnectionsTable } from '../McpConnectionsTable'
import { Section } from '../Section'
import { AllowedClients } from './AllowedClients'
import { DesktopClientConfig } from './DesktopClientConfig'
import { DesktopHeader } from './DesktopHeader'
import { DesktopLimits } from './DesktopLimits'
import { useMcpDesktopStore } from './desktop-store'

/**
 * Settings › MCP server in the desktop app (mockup 17): on/off and pause, client
 * configurations and the token, allowed clients, connections exposed, port and limits.
 */
export function McpDesktopSection(): React.JSX.Element {
  const { t } = useTranslation('mcp')
  const errorText = useErrorText()
  const status = useMcpDesktopStore((state) => state.status)
  const loadError = useMcpDesktopStore((state) => state.loadError)

  useEffect(() => {
    useMcpDesktopStore.getState().init()
  }, [])

  if (!status) {
    return loadError !== null ? (
      <InlineStatus tone="danger" role="alert">
        {t('desktop.loadError', { error: errorText(loadError) })}
      </InlineStatus>
    ) : (
      <InlineStatus tone="busy" role="status">
        {t('user.loading')}
      </InlineStatus>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <DesktopHeader status={status} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <DesktopClientConfig status={status} />
        <AllowedClients clients={status.clients} connected={status.connected} />
      </div>
      <Section title={t('admin.connections.title')} description={t('desktop.connectionsHint')}>
        <McpConnectionsTable showQueryHistory />
      </Section>
      <DesktopLimits status={status} />
    </div>
  )
}
