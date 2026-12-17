import { FileDocumentBackend, type DocumentBackend } from '../state/document-backend'

export const MCP_SWITCH_FILE = 'mcp.json'

interface McpSwitchFile {
  version: 1
  enabled: boolean
}

/**
 * The admin's on/off switch of the MCP server (Administration › MCP), persisted in
 * `<dataDir>/mcp.json`. Without the file, `MONGROVE_MCP` gives the initial state.
 */
export class McpSwitch {
  private readonly store: DocumentBackend
  private value: boolean
  private readonly listeners = new Set<(enabled: boolean) => void>()

  constructor(
    dataDir: string,
    private readonly initial: boolean,
    /** The shared state database (several replicas); absent = the data folder. */
    documents?: DocumentBackend
  ) {
    this.store = documents ?? new FileDocumentBackend(dataDir)
    this.value = initial
  }

  async load(): Promise<void> {
    const raw = (await this.store.read(MCP_SWITCH_FILE, null)) as Partial<McpSwitchFile> | null
    this.value = typeof raw?.enabled === 'boolean' ? raw.enabled : this.initial
  }

  /** Reads the file again (another replica changed it) and tells listeners of a change. */
  async reload(): Promise<void> {
    const before = this.value
    await this.load()
    if (this.value !== before) this.emit(this.value)
  }

  get enabled(): boolean {
    return this.value
  }

  set(enabled: boolean): Promise<void> {
    return this.store.exclusive(MCP_SWITCH_FILE, async () => {
      if (await this.store.isStale(MCP_SWITCH_FILE)) await this.reload()
      const file: McpSwitchFile = { version: 1, enabled }
      await this.store.write(MCP_SWITCH_FILE, file)
      const changed = this.value !== enabled
      this.value = enabled
      if (changed) this.emit(enabled)
    })
  }

  private emit(enabled: boolean): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(enabled)
      } catch (error) {
        console.error('[mcp] switch listener failed', error)
      }
    }
  }

  onChange(listener: (enabled: boolean) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}
