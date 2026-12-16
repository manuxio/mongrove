import { describe, expect, it } from 'vitest'
import type { CurrentUser } from '@shared/types/auth'
import {
  accessBadgeLevel,
  canAdminister,
  canManageConnections,
  canManageMongoUsers,
  canUseShell,
  canWrite,
  connectionAccess,
  effectiveReadOnly,
  type AccessContext
} from './permissions'

const user: CurrentUser = { sub: 'u1', name: 'User', isAdmin: false }
const admin: CurrentUser = { sub: 'a1', name: 'Admin', isAdmin: true }

const desktop: AccessContext = { mode: 'desktop', user: null }
const serverUser: AccessContext = { mode: 'server', user }
const serverAdmin: AccessContext = { mode: 'server', user: admin }

const read = { access: 'read' as const }
const readwrite = { access: 'readwrite' as const }

describe('permissions', () => {
  it('SmartShell: desktop, server admins and granted users', () => {
    expect(canUseShell(desktop)).toBe(true)
    expect(canUseShell(serverAdmin)).toBe(true)
    expect(canUseShell(serverUser)).toBe(false)
    expect(canUseShell({ mode: 'server', user: { ...user, canUseShell: false } })).toBe(false)
    expect(canUseShell({ mode: 'server', user: { ...user, canUseShell: true } })).toBe(true)
    expect(canUseShell({ mode: 'server', user: null })).toBe(false)
  })

  it('MongoDB users and roles: desktop, and server admins with write access', () => {
    expect(canManageMongoUsers(desktop, undefined)).toBe(true)
    expect(canManageMongoUsers(serverAdmin, readwrite)).toBe(true)
    expect(canManageMongoUsers(serverUser, readwrite)).toBe(false)
    expect(canManageMongoUsers(serverUser, read)).toBe(false)
  })

  it('desktop: everything, no badges', () => {
    expect(canManageConnections(desktop)).toBe(true)
    expect(canAdminister(desktop)).toBe(false)
    expect(canWrite(desktop, {})).toBe(true)
    expect(canWrite(desktop, undefined)).toBe(true)
    expect(accessBadgeLevel(desktop, read)).toBeNull()
    expect(effectiveReadOnly(false, desktop, {})).toBe(false)
  })

  it('server, read access: no management, no writes, tab always locked', () => {
    expect(canManageConnections(serverUser)).toBe(false)
    expect(canAdminister(serverUser)).toBe(false)
    expect(canWrite(serverUser, read)).toBe(false)
    expect(accessBadgeLevel(serverUser, read)).toBe('read')
    expect(effectiveReadOnly(false, serverUser, read)).toBe(true)
    expect(effectiveReadOnly(true, serverUser, read)).toBe(true)
  })

  it('server, read & write access: writes allowed, the tab lock still applies', () => {
    expect(canWrite(serverUser, readwrite)).toBe(true)
    expect(accessBadgeLevel(serverUser, readwrite)).toBe('readwrite')
    expect(effectiveReadOnly(false, serverUser, readwrite)).toBe(false)
    expect(effectiveReadOnly(true, serverUser, readwrite)).toBe(true)
  })

  it('server, a non-admin with no level gets read', () => {
    expect(connectionAccess(serverUser, {})).toBe('read')
    expect(canWrite(serverUser, undefined)).toBe(false)
  })

  it('server, admin: everything, administration, no badges', () => {
    expect(canManageConnections(serverAdmin)).toBe(true)
    expect(canAdminister(serverAdmin)).toBe(true)
    expect(canWrite(serverAdmin, read)).toBe(true)
    expect(connectionAccess(serverAdmin, {})).toBe('readwrite')
    expect(accessBadgeLevel(serverAdmin, readwrite)).toBeNull()
  })
})
