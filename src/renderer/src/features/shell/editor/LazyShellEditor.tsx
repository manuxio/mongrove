/** The SmartShell editor, loaded on demand so other tabs do not pay for it. */
import { lazy } from 'react'

export const LazyShellEditor = lazy(() => import('./ShellEditor'))
