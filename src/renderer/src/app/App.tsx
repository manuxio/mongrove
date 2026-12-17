import { ErrorBoundary } from '../components/ui/ErrorBoundary'
import { SessionEndedNotice } from '../features/account/SessionEndedNotice'
import { AdminDialog } from '../features/admin/AdminDialog'
import { PasteDialogHost } from '../features/documents/paste/PasteDialogHost'
import { ConnectionManager } from '../features/connections/ConnectionManager'
import { HostKeyDialog } from '../features/connections/host-keys/HostKeyDialog'
import { McpConfirmDialog } from '../features/mcp/McpConfirmDialog'
import { McpUserDialog } from '../features/mcp/McpUserDialog'
import { McpApprovalDialog } from '../features/mcp/desktop/McpApprovalDialog'
import { CommandPalette } from '../features/palette/CommandPalette'
import { useUnloadGuard } from '../features/documents/useUnloadGuard'
import { RestoreTabsDialog } from '../features/session/RestoreTabsDialog'
import { SettingsDialog } from '../features/settings/SettingsDialog'
import { AppShell } from './layout/AppShell'
import { useThemeSync } from './theme'
import { useAppSync } from './useAppSync'

export function App(): React.JSX.Element {
  const theme = useThemeSync()
  useAppSync()
  useUnloadGuard()
  return (
    <ErrorBoundary variant="app">
      <AppShell theme={theme} />
      <ConnectionManager />
      <RestoreTabsDialog />
      <HostKeyDialog />
      <SettingsDialog />
      <AdminDialog />
      <McpUserDialog />
      <McpConfirmDialog />
      <McpApprovalDialog />
      <SessionEndedNotice />
      <PasteDialogHost />
      <CommandPalette theme={theme} />
    </ErrorBoundary>
  )
}
