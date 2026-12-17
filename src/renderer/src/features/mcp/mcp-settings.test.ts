import { describe, expect, it } from 'vitest'
import { defaultMcpSettings } from '@shared/types/mcp'
import {
  isExpired,
  isValidDatabaseName,
  needsConfirmName,
  popoverDatabases,
  settingsOf,
  tokenNameError,
  withConfirmWrites,
  withDatabaseMode,
  withDatabases,
  withLevel,
  withQueryHistory
} from './mcp-settings'

describe('MCP connection settings', () => {
  it('defaults to hidden with nothing selected', () => {
    expect(settingsOf({})).toEqual(defaultMcpSettings())
  })

  it('changes the level and keeps production writes confirmed', () => {
    const base = { ...defaultMcpSettings(), confirmWrites: false }
    expect(withLevel(base, 'read', 'test')).toMatchObject({ level: 'read', confirmWrites: false })
    expect(withLevel(base, 'readwrite', 'production')).toMatchObject({
      level: 'readwrite',
      confirmWrites: true
    })
    expect(withConfirmWrites(base, false, 'production').confirmWrites).toBe(true)
    expect(withConfirmWrites(base, true, 'development').confirmWrites).toBe(true)
  })

  it('keeps query_history off by default and toggles it', () => {
    expect(defaultMcpSettings().queryHistory).toBe(false)
    const on = withQueryHistory(defaultMcpSettings(), true)
    expect(on.queryHistory).toBe(true)
    expect(withQueryHistory(on, false).queryHistory).toBe(false)
  })

  it('asks for the name only when raising production to read and write', () => {
    expect(needsConfirmName('production', 'read', 'readwrite')).toBe(true)
    expect(needsConfirmName('production', 'hidden', 'readwrite')).toBe(true)
    expect(needsConfirmName('production', 'readwrite', 'readwrite')).toBe(false)
    expect(needsConfirmName('production', 'readwrite', 'read')).toBe(false)
    expect(needsConfirmName('test', 'read', 'readwrite')).toBe(false)
  })

  it('ticks and unticks databases, sorted and unique', () => {
    let settings = withDatabases(defaultMcpSettings(), ['b', 'a', 'b'], true)
    expect(settings.databases.names).toEqual(['a', 'b'])
    settings = withDatabases(settings, ['a'], false)
    expect(settings.databases.names).toEqual(['b'])
    expect(withDatabaseMode(settings, 'all').databases).toEqual({ mode: 'all', names: ['b'] })
  })

  it('lists the server databases plus the ticked ones, system ones apart', () => {
    const settings = withDatabases(defaultMcpSettings(), ['gone', 'admin'], true)
    expect(popoverDatabases(['shop', 'local', 'crm'], settings)).toEqual({
      user: ['crm', 'gone', 'shop'],
      system: ['admin', 'local', 'config']
    })
  })

  it('validates database names', () => {
    expect(isValidDatabaseName('voicelogs')).toBe(true)
    expect(isValidDatabaseName('')).toBe(false)
    expect(isValidDatabaseName('a.b')).toBe(false)
    expect(isValidDatabaseName('a b')).toBe(false)
    expect(isValidDatabaseName('x'.repeat(65))).toBe(false)
  })
})

describe('personal tokens', () => {
  it('validates the name', () => {
    expect(tokenNameError('  ')).toBe('required')
    expect(tokenNameError('x'.repeat(101))).toBe('tooLong')
    expect(tokenNameError('Laptop')).toBeNull()
  })

  it('tells expired tokens', () => {
    const now = Date.parse('2026-12-15T00:00:00Z')
    expect(isExpired('2026-12-14T00:00:00Z', now)).toBe(true)
    expect(isExpired('2027-01-14T00:00:00Z', now)).toBe(false)
  })
})
