import { ErrorBoundary } from '../components/ui/ErrorBoundary'
import { ConnectionManager } from '../features/connections/ConnectionManager'
import { RestoreTabsDialog } from '../features/session/RestoreTabsDialog'
import { SettingsDialog } from '../features/settings/SettingsDialog'
import { AppShell } from './layout/AppShell'
import { useThemeSync } from './theme'
import { useAppSync } from './useAppSync'

export function App(): React.JSX.Element {
  const theme = useThemeSync()
  useAppSync()
  return (
    <ErrorBoundary variant="app">
      <AppShell theme={theme} />
      <ConnectionManager />
      <RestoreTabsDialog />
      <SettingsDialog />
    </ErrorBoundary>
  )
}
