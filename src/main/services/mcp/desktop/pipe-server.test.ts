import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bridgeKeyPath, loadBridgeSecret, mcpPipePath } from './pipe-server'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-pipe-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('launcher secret', () => {
  it('is created once, 64 hex characters, readable only by the user', async () => {
    const first = loadBridgeSecret(dir)
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    expect(loadBridgeSecret(dir)).toBe(first)
    expect((await readFile(bridgeKeyPath(dir), 'utf8')).trim()).toBe(first)
    if (process.platform !== 'win32') {
      expect((await stat(bridgeKeyPath(dir))).mode & 0o777).toBe(0o600)
    }
  })
})

describe('mcpPipePath', () => {
  it('names the Windows pipe after the secret, so it cannot be predicted', async () => {
    const other = await mkdtemp(join(tmpdir(), 'mongrove-pipe-'))
    try {
      const a = mcpPipePath(dir, 'win32')
      expect(a).toMatch(/^\\\\\.\\pipe\\mongrove-mcp-[0-9a-f]{32}$/)
      expect(mcpPipePath(dir, 'win32')).toBe(a)
      // Same folder name pattern, another secret: another pipe.
      expect(mcpPipePath(other, 'win32')).not.toBe(a)
    } finally {
      await rm(other, { recursive: true, force: true })
    }
  })

  it('uses the user data folder when the path is short enough', () => {
    expect(mcpPipePath(dir, 'linux', {})).toBe(join(dir, 'mcp.sock'))
  })

  it('never falls back to a shared temporary folder on Linux', () => {
    const long = join(dir, 'x'.repeat(120))
    const withRuntime = mcpPipePath(long, 'linux', { XDG_RUNTIME_DIR: '/run/user/1000' })
    expect(withRuntime.startsWith(join('/run/user/1000'))).toBe(true)
    const withoutRuntime = mcpPipePath(long, 'linux', {})
    expect(withoutRuntime.startsWith(join(homedir(), '.mongrove-mcp'))).toBe(true)
    expect(withoutRuntime.startsWith(tmpdir())).toBe(false)
  })
})
