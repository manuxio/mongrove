import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { aesGcmEncryptor } from '../../secrets/aes-gcm-encryptor'
import { LOCAL_USERS_FILE, LocalAccountError, LocalUserStore } from './local-user-store'
import { generateRecoveryCodes, hashRecoveryCode } from './passwords'
import { BASE_LOCK_MS } from './rate-limit'
import { generateTotpSecret, hotp, totpStep } from './totp'

const FAST = { N: 2 ** 10, r: 8, p: 1 }

let dir: string
let clock: number
const encryptor = aesGcmEncryptor(randomBytes(32))

function newStore(): LocalUserStore {
  return new LocalUserStore(dir, encryptor, { now: () => clock, scrypt: FAST })
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-local-'))
  clock = 1_800_000_000_000
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function enrolled(store: LocalUserStore, username: string): Promise<Buffer> {
  const temporary = await store.create(username, username)
  expect((await store.checkPassword(username, temporary)).ok).toBe(true)
  await store.setPassword(username, 'a long enough password')
  const secret = generateTotpSecret()
  await store.setAuthenticator(username, secret, totpStep(clock) - 5, generateRecoveryCodes())
  return secret
}

describe('LocalUserStore', () => {
  it('creates accounts with a temporary password valid for 7 days', async () => {
    const store = newStore()
    const temporary = await store.create('dave', 'Dave', 'dave@example.com')
    expect(temporary).toHaveLength(20)
    await expect(store.create('dave', 'Dave')).rejects.toBeInstanceOf(LocalAccountError)
    const check = await store.checkPassword('dave', temporary)
    expect(check.ok && check.user.mustChangePassword).toBe(true)
    expect(store.stateOf('dave', false)).toEqual({
      configured: false,
      hasPassword: true,
      mustChangePassword: true,
      hasAuthenticator: false,
      disabled: false,
      locked: false
    })
    clock += 7 * 24 * 60 * 60 * 1000
    expect(await store.checkPassword('dave', temporary)).toEqual({ ok: false, reason: 'expired' })
  })

  it('persists to a 0600 file without secrets in clear, and loads it back', async () => {
    const store = newStore()
    const secret = await enrolled(store, 'erin')
    const text = await readFile(join(dir, LOCAL_USERS_FILE), 'utf8')
    expect(text).not.toContain('a long enough password')
    const parsed = JSON.parse(text) as { version: number; users: Record<string, unknown>[] }
    expect(parsed.version).toBe(1)
    const [record] = parsed.users
    expect(record).toMatchObject({ username: 'erin', mustChangePassword: false })
    expect(Buffer.from(String(record?.['totpSecret']), 'base64').includes(secret)).toBe(false)
    if (process.platform !== 'win32') {
      expect((await stat(join(dir, LOCAL_USERS_FILE))).mode & 0o777).toBe(0o600)
    }
    const again = newStore()
    await again.load()
    expect(again.isSetUp('erin')).toBe(true)
    expect(await again.checkCode('erin', hotp(secret, totpStep(clock)))).toBe('ok')
  })

  it('refuses to start on a corrupted file', async () => {
    await writeFile(join(dir, LOCAL_USERS_FILE), '{oops')
    await expect(newStore().load()).rejects.toThrow('not valid JSON')
  })

  it('checks unknown users against a dummy hash and locks them too', async () => {
    const store = newStore()
    for (let i = 0; i < 4; i++) {
      expect(await store.checkPassword('ghost', 'whatever')).toEqual({
        ok: false,
        reason: 'invalid'
      })
    }
    expect(await store.checkPassword('ghost', 'whatever')).toEqual({
      ok: false,
      reason: 'locked',
      passwordOk: false
    })
  })

  it('locks after 5 failures for 15 minutes, doubling, persisted across restarts', async () => {
    const store = newStore()
    await enrolled(store, 'fay')
    for (let i = 0; i < 4; i++) await store.checkPassword('fay', 'wrong password!!')
    expect(await store.checkPassword('fay', 'wrong password!!')).toEqual({
      ok: false,
      reason: 'locked',
      passwordOk: false
    })
    // Even the right password is not accepted on its own while locked, also after a restart:
    // only `passwordOk` (for the second factor) tells it apart.
    const restarted = newStore()
    await restarted.load()
    expect(await restarted.checkPassword('fay', 'a long enough password')).toEqual({
      ok: false,
      reason: 'locked',
      passwordOk: true
    })
    expect(await restarted.checkPassword('fay', 'wrong password!!')).toEqual({
      ok: false,
      reason: 'locked',
      passwordOk: false
    })
    expect(restarted.stateOf('fay', false)?.locked).toBe(true)
    clock += BASE_LOCK_MS
    expect((await restarted.checkPassword('fay', 'a long enough password')).ok).toBe(true)
    for (let i = 0; i < 5; i++) await restarted.checkPassword('fay', 'wrong password!!')
    expect(restarted.get('fay')?.lockedUntil).toBe(new Date(clock + 2 * BASE_LOCK_MS).toISOString())
    await restarted.recordSuccess('fay')
    expect(restarted.get('fay')).toMatchObject({
      failedAttempts: 0,
      lockedUntil: null,
      lockouts: 0
    })
  })

  it('refuses a TOTP code twice (replay) and counts wrong codes', async () => {
    const store = newStore()
    const secret = await enrolled(store, 'gus')
    const code = hotp(secret, totpStep(clock))
    expect(await store.checkCode('gus', code)).toBe('ok')
    expect(await store.checkCode('gus', code)).toBe('invalid')
    // Wrong codes lock the second factor, not the password step.
    expect(store.get('gus')).toMatchObject({ codeFailedAttempts: 1, failedAttempts: 0 })
    for (let i = 0; i < 3; i++) await store.checkCode('gus', '000000')
    expect(await store.checkCode('gus', '000000')).toBe('locked')
    expect(store.isCodeLocked('gus')).toBe(true)
    expect(await store.checkCode('gus', hotp(secret, totpStep(clock) + 1))).toBe('locked')
    expect((await store.checkPassword('gus', 'a long enough password')).ok).toBe(true)
    await store.recordSuccess('gus')
    expect(store.isCodeLocked('gus')).toBe(false)
  })

  it('counts parallel wrong passwords before checking them (no race past the lockout)', async () => {
    const store = newStore()
    await enrolled(store, 'kim')
    const results = await Promise.all(
      Array.from({ length: 20 }, () => store.checkPassword('kim', 'wrong password!!'))
    )
    expect(results.filter((r) => !r.ok && r.reason === 'invalid')).toHaveLength(4)
    expect(results.filter((r) => !r.ok && r.reason === 'locked')).toHaveLength(16)
    expect(store.isLocked('kim')).toBe(true)
    expect(store.get('kim')?.lockouts).toBe(1)
  })

  it('gives back the attempt of a right password, also the one that would lock', async () => {
    const store = newStore()
    await enrolled(store, 'lea')
    for (let i = 0; i < 4; i++) await store.checkPassword('lea', 'wrong password!!')
    expect((await store.checkPassword('lea', 'a long enough password')).ok).toBe(true)
    expect(store.get('lea')).toMatchObject({ failedAttempts: 4, lockedUntil: null, lockouts: 0 })
    expect(store.isLocked('lea')).toBe(false)
  })

  it('accepts each recovery code once', async () => {
    const store = newStore()
    await enrolled(store, 'hal')
    const codes = generateRecoveryCodes()
    await store.setRecoveryCodes('hal', codes)
    const [first = ''] = codes
    expect(await store.useRecoveryCode('hal', first.toLowerCase())).toBe('ok')
    expect(await store.useRecoveryCode('hal', first)).toBe('invalid')
    expect(store.get('hal')?.recoveryCodes).toHaveLength(9)
    // Stored as HMACs with the server-derived key, never as plain SHA-256.
    for (const stored of store.get('hal')?.recoveryCodes ?? []) expect(stored).toMatch(/^hmac:/)
    expect(store.get('hal')?.recoveryCodes).not.toContain(hashRecoveryCode(codes[1] ?? ''))
  })

  it('still accepts recovery codes saved as plain SHA-256 by older versions', async () => {
    const store = newStore()
    await enrolled(store, 'max')
    store.get('max')?.recoveryCodes.push(hashRecoveryCode('ABCDE-FGHJK'))
    expect(await store.useRecoveryCode('max', 'abcde fghjk')).toBe('ok')
    expect(await store.useRecoveryCode('max', 'ABCDE-FGHJK')).toBe('invalid')
    expect(store.get('max')?.recoveryCodes).toHaveLength(10)
  })

  it('reports disabled accounts only after a right password', async () => {
    const store = newStore()
    await enrolled(store, 'ivy')
    await store.setDisabled('ivy', true)
    expect(await store.checkPassword('ivy', 'wrong password!!')).toEqual({
      ok: false,
      reason: 'invalid'
    })
    expect(await store.checkPassword('ivy', 'a long enough password')).toEqual({
      ok: false,
      reason: 'disabled'
    })
  })

  it('resets the password (authenticator kept) and the authenticator', async () => {
    const store = newStore()
    await enrolled(store, 'jo')
    const temporary = await store.resetPassword('jo')
    expect(store.stateOf('jo', false)).toMatchObject({
      mustChangePassword: true,
      hasAuthenticator: true
    })
    expect((await store.checkPassword('jo', temporary)).ok).toBe(true)
    await store.resetTotp('jo')
    expect(store.get('jo')).toMatchObject({ totpSecret: null, recoveryCodes: [] })
    await expect(store.resetTotp('nobody')).rejects.toBeInstanceOf(LocalAccountError)
  })

  it('resets the configured administrator and completes a setup at once', async () => {
    const store = newStore()
    expect(await store.resetAdministrator('admin')).toBe(false)
    expect(store.stateOf('admin', true)).toMatchObject({ configured: true, hasPassword: false })
    const secret = generateTotpSecret()
    await store.completeSetup('admin', {
      passwordHash: await store.hash('the admin password'),
      secret,
      usedStep: totpStep(clock),
      recoveryCodes: generateRecoveryCodes()
    })
    expect(store.isSetUp('admin')).toBe(true)
    expect(await store.resetAdministrator('admin')).toBe(true)
    expect(store.get('admin')).toMatchObject({
      passwordHash: null,
      totpSecret: null,
      recoveryCodes: []
    })
    expect(store.hasOtherAccounts('admin')).toBe(false)
  })
})
