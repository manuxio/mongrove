import { ConnectionManager } from '../features/connections/ConnectionManager'
import { AppShell } from './layout/AppShell'
import { useThemeSync } from './theme'
import { useAppSync } from './useAppSync'

export function App(): React.JSX.Element {
  const theme = useThemeSync()
  useAppSync()
  return (
    <>
      <AppShell theme={theme} />
      <ConnectionManager />
    </>
  )
}
