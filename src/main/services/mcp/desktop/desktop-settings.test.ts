import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MCP_DEFAULT_DESKTOP_LIMITS, MCP_DEFAULT_PORT } from '@shared/types/mcp'
import { fakeEncryptor } from '../../secrets/fake-encryptor'
import {
  MCP_DESKTOP_FILE,
  McpDesktopSettingsStore,
  cleanClientName,
  generateToken,
  sanitizeDesktopSettings,
  tokensEqual,
  validateDesktopUpdate
} from './desktop-settings'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-mcp-settings-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('McpDesktopSettingsStore', () => {
  it('starts off, on the default port, with a new token encrypted on disk', async () => {
    const store = new McpDesktopSettingsStore(dir, fakeEncryptor())
    await store.load()
    expect(store.get()).toMatchObject({
      enabled: false,
      paused: false,
      port: MCP_DEFAULT_PORT,
      limits: MCP_DEFAULT_DESKTOP_LIMITS,
      clients: []
    })
    const token = store.token()
    expect(token).toMatch(/^mgv_[A-Za-z0-9_-]{43}$/)
    const text = await readFile(join(dir, MCP_DESKTOP_FILE), 'utf8')
    expect(text).not.toContain(token)
    expect(text).not.toContain(token.slice(4))

    const again = new McpDesktopSettingsStore(dir, fakeEncryptor())
    await again.load()
    expect(again.token()).toBe(token)
    expect(again.tokenPersistent).toBe(true)
  })

  it('checks tokens in constant time and rotates them', async () => {
    const store = new McpDesktopSettingsStore(dir, fakeEncryptor())
    await store.load()
    const old = store.token()
    expect(store.checkToken(old)).toBe(true)
    expect(store.checkToken(`${old}x`)).toBe(false)
    expect(store.checkToken('')).toBe(false)
    await store.rotateToken()
    expect(store.token()).not.toBe(old)
    expect(store.checkToken(old)).toBe(false)
    expect(store.tokenHint()).toBe(store.token().slice(-4))
  })

  it('keeps the token in memory only without secure storage', async () => {
    const store = new McpDesktopSettingsStore(dir, fakeEncryptor(false))
    await store.load()
    expect(store.tokenPersistent).toBe(false)
    const raw = JSON.parse(await readFile(join(dir, MCP_DESKTOP_FILE), 'utf8')) as {
      token: unknown
    }
    expect(raw.token).toBeNull()
    const again = new McpDesktopSettingsStore(dir, fakeEncryptor(false))
    await again.load()
    expect(again.token()).not.toBe(store.token())
  })

  it('replaces a token that cannot be decrypted', async () => {
    const encryptor = fakeEncryptor()
    const store = new McpDesktopSettingsStore(dir, encryptor)
    await store.load()
    const broken = {
      ...encryptor,
      decrypt: (): string => {
        throw new Error('bad')
      }
    }
    const again = new McpDesktopSettingsStore(dir, broken)
    await again.load()
    expect(again.token()).not.toBe(store.token())
  })

  it('saves updates and remembers, refreshes and revokes clients', async () => {
    let now = new Date('2026-12-16T10:00:00Z')
    const store = new McpDesktopSettingsStore(dir, fakeEncryptor(), { now: () => now })
    await store.load()
    const seen: boolean[] = []
    store.onChange((settings) => seen.push(settings.enabled))
    await store.update({ enabled: true, port: 8123, limits: { maxDocuments: 50 } })
    expect(store.get()).toMatchObject({
      enabled: true,
      port: 8123,
      limits: { ...MCP_DEFAULT_DESKTOP_LIMITS, maxDocuments: 50 }
    })
    expect(seen).toEqual([true])

    await store.allowClient('Claude Code', '2.1.0')
    expect(store.isAllowed('Claude Code')).toBe(true)
    now = new Date('2026-12-16T10:05:00Z')
    await store.allowClient('Claude Code', '2.2.0')
    expect(store.get().clients).toEqual([
      {
        name: 'Claude Code',
        version: '2.2.0',
        approvedAt: '2026-12-16T10:00:00.000Z',
        lastSeenAt: '2026-12-16T10:05:00.000Z'
      }
    ])

    const reloaded = new McpDesktopSettingsStore(dir, fakeEncryptor())
    await reloaded.load()
    expect(reloaded.get().port).toBe(8123)
    expect(reloaded.isAllowed('Claude Code')).toBe(true)

    expect(await store.revokeClient('Claude Code')).toBe(true)
    expect(await store.revokeClient('Claude Code')).toBe(false)
    expect(store.isAllowed('Claude Code')).toBe(false)
  })
})

describe('validation', () => {
  it('accepts known fields within bounds and refuses the rest', () => {
    expect(validateDesktopUpdate({ enabled: true, limits: { maxTimeMS: 5000 } })).toEqual({
      enabled: true,
      limits: { maxTimeMS: 5000 }
    })
    expect(() => validateDesktopUpdate({ port: 80 })).toThrow(/port/)
    expect(() => validateDesktopUpdate({ port: 70000 })).toThrow(/port/)
    expect(() => validateDesktopUpdate({ token: 'x' })).toThrow(/Unknown field/)
    expect(() => validateDesktopUpdate({ limits: { maxDocuments: 0 } })).toThrow(/maxDocuments/)
    expect(() => validateDesktopUpdate({ limits: { other: 1 } })).toThrow(/Unknown limit/)
    expect(() => validateDesktopUpdate({ paused: 'yes' })).toThrow(/paused/)
  })

  it('falls back to defaults for invalid stored values', () => {
    expect(
      sanitizeDesktopSettings({
        enabled: 'yes',
        port: 22,
        limits: { maxDocuments: 1e9, maxTimeMS: 10_000 },
        clients: [{ name: 'A', approvedAt: 'x' }, { name: 'A', approvedAt: 'y' }, { name: '' }]
      })
    ).toEqual({
      enabled: false,
      paused: false,
      port: MCP_DEFAULT_PORT,
      limits: { ...MCP_DEFAULT_DESKTOP_LIMITS, maxTimeMS: 10_000 },
      clients: [{ name: 'A', version: null, approvedAt: 'x', lastSeenAt: null }]
    })
  })

  it('cleans client names and compares tokens', () => {
    expect(cleanClientName(' Claude\nCode ')).toBe('Claude Code')
    expect(cleanClientName('x'.repeat(300))).toHaveLength(100)
    expect(cleanClientName('   ')).toBeNull()
    expect(cleanClientName(5)).toBeNull()
    const token = generateToken()
    expect(tokensEqual(token, token)).toBe(true)
    expect(tokensEqual(token, generateToken())).toBe(false)
  })
})
