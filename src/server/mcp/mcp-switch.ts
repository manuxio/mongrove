import { JsonStore } from '../../main/storage/json-store'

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
  private readonly store: JsonStore
  private value: boolean
  private readonly listeners = new Set<(enabled: boolean) => void>()

  constructor(
    dataDir: string,
    private readonly initial: boolean
  ) {
    this.store = new JsonStore(dataDir)
    this.value = initial
  }

  async load(): Promise<void> {
    const raw = (await this.store.read(MCP_SWITCH_FILE, null)) as Partial<McpSwitchFile> | null
    this.value = typeof raw?.enabled === 'boolean' ? raw.enabled : this.initial
  }

  get enabled(): boolean {
    return this.value
  }

  async set(enabled: boolean): Promise<void> {
    const file: McpSwitchFile = { version: 1, enabled }
    await this.store.write(MCP_SWITCH_FILE, file)
    const changed = this.value !== enabled
    this.value = enabled
    if (!changed) return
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
