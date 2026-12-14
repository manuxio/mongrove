import { contextBridge } from 'electron'

// The typed API is defined in src/shared/ipc-contract.ts.
const api = {}

contextBridge.exposeInMainWorld('api', api)
