import { AppShell } from './layout/AppShell'
import { useThemeSync } from './theme'

export function App(): React.JSX.Element {
  const theme = useThemeSync()
  return <AppShell theme={theme} />
}
