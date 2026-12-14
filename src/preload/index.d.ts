import type { MongroveApi } from '@shared/ipc-contract'

declare global {
  interface Window {
    /** Typed bridge to the main process (see src/shared/ipc-contract.ts). */
    api: MongroveApi
  }
}

export {}
