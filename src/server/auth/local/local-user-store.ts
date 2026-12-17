/**
 * Local accounts (`MONGROVE_AUTH=local`, features/local-auth.md), persisted in
 * `<dataDir>/local-users.json`: password hashes (scrypt), TOTP secrets (encrypted with the
 * server key), recovery code hashes, and the failed attempts / lockout of each account.
 * Written atomically (temporary file + rename) with mode 0600.
 *
 * With a shared state database (features/server-replicas.md) the same file is a document of
 * the state database instead, and every change runs under a cross-replica lock after taking
 * the latest version, so lockout counters and the TOTP replay protection hold across
 * replicas.
 *
 * Two lockouts per account (features/local-auth.md, "Rate limiting"): wrong passwords lock
 * the password step, wrong authenticator or recovery codes lock the second factor. A locked
 * password step still lets the right password and a right code in (only the guessing path is
 * locked), so nobody can keep a user out by failing on purpose.
 */
import { randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LocalAccountState } from '@shared/types/auth'
import type { BinaryEncryptor } from '../../secrets/aes-gcm-encryptor'
import type { DocumentBackend } from '../../state/document-backend'
import {
  DEFAULT_SCRYPT,
  generateTemporaryPassword,
  hashPassword,
  hashRecoveryCode,
  hmacRecoveryCode,
  isPasswordHash,
  isRecoveryCodeHash,
  verifyPassword,
  type PasswordHash,
  type ScryptParams
} from './passwords'
import {
  MemoryLockouts,
  NO_LOCKOUT,
  afterFailure,
  isLocked,
  type LockoutState,
  type UnknownLockouts
} from './rate-limit'
import { verifyTotp } from './totp'

export const LOCAL_USERS_FILE = 'local-users.json'
export const LOCAL_USERS_FILE_VERSION = 1
/** Temporary passwords work for 7 days. */
export const TEMPORARY_PASSWORD_TTL_MS = 7 * 24 * 60 * 60 * 1000

const NO_LOCKOUT_FIELDS = {
  failedAttempts: 0,
  lockedUntil: null,
  lockouts: 0,
  codeFailedAttempts: 0,
  codeLockedUntil: null,
  codeLockouts: 0
} as const

export interface LocalUserRecord {
  username: string
  name: string
  email?: string
  passwordHash: PasswordHash | null
  /** Signed in with a temporary password: a new one must be chosen. */
  mustChangePassword: boolean
  /** ISO time after which the temporary password no longer works. */
  temporaryExpiresAt: string | null
  /** AES-256-GCM ciphertext of the TOTP secret, base64. */
  totpSecret: string | null
  /** The last TOTP step used (replay protection). */
  lastTotpStep: number | null
  /**
   * Hashes of the unused recovery codes: `hmac:` + HMAC-SHA-256 (hex) with a key derived from
   * the server key; older ones are plain SHA-256 (hex) and keep working until used.
   */
  recoveryCodes: string[]
  disabled: boolean
  failedAttempts: number
  lockedUntil: string | null
  /** Locks since the last successful sign-in (each one doubles the next). */
  lockouts: number
  /** Wrong authenticator or recovery codes (a separate lockout of the second factor). */
  codeFailedAttempts: number
  codeLockedUntil: string | null
  codeLockouts: number
  createdAt: string
  updatedAt: string
}

interface LocalUsersFile {
  version: typeof LOCAL_USERS_FILE_VERSION
  users: LocalUserRecord[]
}

export type PasswordCheck =
  | { ok: true; user: LocalUserRecord }
  | { ok: false; reason: 'invalid' | 'disabled' | 'expired' }
  /**
   * The password step is locked. `passwordOk`: the password was nevertheless right (and not
   * expired); never shown, only a right second factor can make use of it.
   */
  | { ok: false; reason: 'locked'; passwordOk: boolean }

export type CodeCheck = 'ok' | 'invalid' | 'locked'

export interface LocalUserStoreOptions {
  now?: () => number
  /** scrypt cost of new hashes (tests lower it). */
  scrypt?: ScryptParams
  /** The shared state database (several replicas); absent = the data folder. */
  documents?: DocumentBackend
  /** Lockouts of unknown usernames (default: in memory). */
  lockouts?: UnknownLockouts
  /**
   * Key of the recovery code HMAC (derived from the server key). Default: a random key of
   * this process (tests).
   */
  recoveryCodeKey?: Buffer
}

/** What `admitPasswordAttempt` recorded: the lockout before and after the attempt. */
interface Admitted {
  before: LockoutState
  after: LockoutState
}

export class LocalAccountError extends Error {
  override readonly name = 'LocalAccountError'

  constructor(readonly reason: 'exists' | 'unknown') {
    super(reason === 'exists' ? 'The account already exists' : 'Unknown account')
  }
}

function isoOrNull(value: unknown): string | null {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null
}

function parseRecord(raw: unknown): LocalUserRecord | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  if (typeof o['username'] !== 'string' || o['username'] === '') return null
  const now = new Date(0).toISOString()
  const count = (value: unknown): number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0
  const record: LocalUserRecord = {
    username: o['username'],
    name: typeof o['name'] === 'string' && o['name'] !== '' ? o['name'] : o['username'],
    passwordHash: isPasswordHash(o['passwordHash']) ? o['passwordHash'] : null,
    mustChangePassword: o['mustChangePassword'] === true,
    temporaryExpiresAt: isoOrNull(o['temporaryExpiresAt']),
    totpSecret: typeof o['totpSecret'] === 'string' ? o['totpSecret'] : null,
    lastTotpStep:
      typeof o['lastTotpStep'] === 'number' && Number.isSafeInteger(o['lastTotpStep'])
        ? o['lastTotpStep']
        : null,
    recoveryCodes: Array.isArray(o['recoveryCodes'])
      ? (o['recoveryCodes'] as unknown[]).filter((code): code is string => isRecoveryCodeHash(code))
      : [],
    disabled: o['disabled'] === true,
    failedAttempts: count(o['failedAttempts']),
    lockedUntil: isoOrNull(o['lockedUntil']),
    lockouts: count(o['lockouts']),
    codeFailedAttempts: count(o['codeFailedAttempts']),
    codeLockedUntil: isoOrNull(o['codeLockedUntil']),
    codeLockouts: count(o['codeLockouts']),
    createdAt: isoOrNull(o['createdAt']) ?? now,
    updatedAt: isoOrNull(o['updatedAt']) ?? now
  }
  if (typeof o['email'] === 'string' && o['email'] !== '') record.email = o['email']
  return record
}

export class LocalUserStore {
  private users = new Map<string, LocalUserRecord>()
  /** Lockouts of usernames without an account, so they look like real ones. */
  private readonly unknownLockouts: UnknownLockouts
  private writing: Promise<void> = Promise.resolve()
  private readonly now: () => number
  private readonly scrypt: ScryptParams
  private readonly documents: DocumentBackend | undefined
  /** A hash to check unknown usernames against (same cost as real ones). */
  private dummyHash: Promise<PasswordHash> | undefined
  private readonly recoveryCodeKey: Buffer

  constructor(
    private readonly dataDir: string,
    private readonly encryptor: BinaryEncryptor,
    options: LocalUserStoreOptions = {}
  ) {
    this.now = options.now ?? (() => Date.now())
    this.scrypt = options.scrypt ?? DEFAULT_SCRYPT
    this.documents = options.documents
    this.unknownLockouts = options.lockouts ?? new MemoryLockouts()
    this.recoveryCodeKey = Buffer.from(options.recoveryCodeKey ?? randomBytes(32))
  }

  get path(): string {
    return join(this.dataDir, LOCAL_USERS_FILE)
  }

  async load(): Promise<void> {
    if (this.documents) {
      const raw = (await this.documents.read(LOCAL_USERS_FILE, null)) as { users?: unknown } | null
      this.setRecords(raw?.users)
      return
    }
    let text: string
    try {
      text = await readFile(this.path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.users = new Map()
        return
      }
      throw error
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      // A corrupted file must not let anybody in, nor lose the accounts silently: refuse.
      throw new Error(`${LOCAL_USERS_FILE} is not valid JSON`)
    }
    this.setRecords((parsed as { users?: unknown } | null)?.users)
  }

  /** Takes the latest version when another replica changed the accounts (shared state). */
  async refresh(): Promise<void> {
    const documents = this.documents
    if (!documents || !(await documents.isStale(LOCAL_USERS_FILE))) return
    // Again under the lock: a write of this process may have been in flight.
    await documents.exclusive(LOCAL_USERS_FILE, async () => {
      if (await documents.isStale(LOCAL_USERS_FILE)) await this.load()
    })
  }

  private setRecords(users: unknown): void {
    const records = (Array.isArray(users) ? users : [])
      .map(parseRecord)
      .filter((r): r is LocalUserRecord => r !== null)
    this.users = new Map(records.map((record) => [record.username, record]))
  }

  /**
   * Runs a read-modify-write on the latest accounts: with shared state, under the
   * cross-replica lock of the document (reentrant).
   */
  private atomically<T>(fn: () => Promise<T>): Promise<T> {
    const documents = this.documents
    if (!documents) return fn()
    return documents.exclusive(LOCAL_USERS_FILE, async () => {
      await this.refresh()
      return fn()
    })
  }

  get(username: string): LocalUserRecord | undefined {
    return this.users.get(username)
  }

  has(username: string): boolean {
    return this.users.has(username)
  }

  list(): LocalUserRecord[] {
    return [...this.users.values()]
  }

  /** Has a chosen password and an authenticator (a complete account). */
  isSetUp(username: string): boolean {
    const user = this.users.get(username)
    return (
      user !== undefined &&
      user.passwordHash !== null &&
      !user.mustChangePassword &&
      user.totpSecret !== null
    )
  }

  /** True when any account other than `except` has a password (can sign in). */
  hasOtherAccounts(except: string): boolean {
    return this.list().some((user) => user.username !== except && user.passwordHash !== null)
  }

  /** The state shown on the Administration page. */
  stateOf(username: string, configured: boolean): LocalAccountState | undefined {
    const user = this.users.get(username)
    if (!user) {
      return configured
        ? {
            configured,
            hasPassword: false,
            mustChangePassword: false,
            hasAuthenticator: false,
            disabled: false,
            locked: false
          }
        : undefined
    }
    return {
      configured,
      hasPassword: user.passwordHash !== null,
      mustChangePassword: user.mustChangePassword,
      hasAuthenticator: user.totpSecret !== null,
      disabled: user.disabled,
      locked:
        isLocked(this.lockoutOf(user), this.now()) || isLocked(this.codeLockoutOf(user), this.now())
    }
  }

  /** Creates an account with a temporary password (returned once, stored as a hash). */
  async create(username: string, name: string, email?: string): Promise<string> {
    if (this.users.has(username)) throw new LocalAccountError('exists')
    const password = generateTemporaryPassword()
    const hash = await hashPassword(password, this.scrypt)
    await this.atomically(async () => {
      if (this.users.has(username)) throw new LocalAccountError('exists')
      await this.insert(username, name, hash, email)
    })
    return password
  }

  private async insert(
    username: string,
    name: string,
    hash: PasswordHash,
    email: string | undefined
  ): Promise<void> {
    const at = new Date(this.now()).toISOString()
    const record: LocalUserRecord = {
      username,
      name,
      passwordHash: hash,
      mustChangePassword: true,
      temporaryExpiresAt: new Date(this.now() + TEMPORARY_PASSWORD_TTL_MS).toISOString(),
      totpSecret: null,
      lastTotpStep: null,
      recoveryCodes: [],
      disabled: false,
      ...NO_LOCKOUT_FIELDS,
      createdAt: at,
      updatedAt: at
    }
    if (email !== undefined) record.email = email
    this.users.set(username, record)
    await this.persist()
  }

  /** A new temporary password; the authenticator stays. Clears the lockout. */
  async resetPassword(username: string): Promise<string> {
    this.require(username)
    const password = generateTemporaryPassword()
    const hash = await hashPassword(password, this.scrypt)
    await this.update(username, {
      passwordHash: hash,
      mustChangePassword: true,
      temporaryExpiresAt: new Date(this.now() + TEMPORARY_PASSWORD_TTL_MS).toISOString(),
      ...NO_LOCKOUT_FIELDS
    })
    return password
  }

  /** Deletes the authenticator and the recovery codes. */
  resetTotp(username: string): Promise<void> {
    return this.update(username, { totpSecret: null, lastTotpStep: null, recoveryCodes: [] })
  }

  setDisabled(username: string, disabled: boolean): Promise<void> {
    return this.update(username, { disabled })
  }

  remove(username: string): Promise<void> {
    return this.atomically(async () => {
      if (!this.users.delete(username)) return
      await this.persist()
    })
  }

  /**
   * The reset switch: deletes the configured administrator's password, authenticator and
   * recovery codes (the account itself stays). False when there was nothing to reset.
   */
  resetAdministrator(username: string): Promise<boolean> {
    return this.atomically(async () => {
      if (!this.users.has(username)) return false
      await this.resetAdministratorFields(username)
      return true
    })
  }

  private async resetAdministratorFields(username: string): Promise<void> {
    await this.update(username, {
      passwordHash: null,
      mustChangePassword: false,
      temporaryExpiresAt: null,
      totpSecret: null,
      lastTotpStep: null,
      recoveryCodes: [],
      disabled: false,
      ...NO_LOCKOUT_FIELDS
    })
  }

  /** Hashes a new password (a setup keeps the hash until it completes). */
  hash(password: string): Promise<PasswordHash> {
    return hashPassword(password, this.scrypt)
  }

  /** Sets a chosen password (no longer temporary). */
  async setPassword(username: string, password: string): Promise<void> {
    this.require(username)
    const hash = await hashPassword(password, this.scrypt)
    await this.update(username, {
      passwordHash: hash,
      mustChangePassword: false,
      temporaryExpiresAt: null
    })
  }

  /** Sets a new authenticator (its first code's step already used) and recovery codes. */
  setAuthenticator(
    username: string,
    secret: Buffer,
    usedStep: number,
    recoveryCodes: readonly string[]
  ): Promise<void> {
    return this.update(username, {
      totpSecret: this.encryptor.encryptBytes(secret).toString('base64'),
      lastTotpStep: usedStep,
      recoveryCodes: recoveryCodes.map((code) => this.hashCode(code))
    })
  }

  setRecoveryCodes(username: string, recoveryCodes: readonly string[]): Promise<void> {
    return this.update(username, {
      recoveryCodes: recoveryCodes.map((code) => this.hashCode(code))
    })
  }

  /** What is stored for a recovery code: its HMAC with the server-derived key. */
  private hashCode(code: string): string {
    return hmacRecoveryCode(code, this.recoveryCodeKey)
  }

  /** Completes the first administrator's setup: everything is saved at once. */
  completeSetup(
    username: string,
    setup: { passwordHash: PasswordHash; secret: Buffer; usedStep: number; recoveryCodes: string[] }
  ): Promise<void> {
    return this.atomically(() => this.saveSetup(username, setup))
  }

  private async saveSetup(
    username: string,
    setup: { passwordHash: PasswordHash; secret: Buffer; usedStep: number; recoveryCodes: string[] }
  ): Promise<void> {
    const at = new Date(this.now()).toISOString()
    const existing = this.users.get(username)
    const record: LocalUserRecord = {
      username,
      name: existing?.name ?? username,
      passwordHash: setup.passwordHash,
      mustChangePassword: false,
      temporaryExpiresAt: null,
      totpSecret: this.encryptor.encryptBytes(setup.secret).toString('base64'),
      lastTotpStep: setup.usedStep,
      recoveryCodes: setup.recoveryCodes.map((code) => this.hashCode(code)),
      disabled: false,
      ...NO_LOCKOUT_FIELDS,
      createdAt: existing?.createdAt ?? at,
      updatedAt: at
    }
    if (existing?.email !== undefined) record.email = existing.email
    this.users.set(username, record)
    await this.persist()
  }

  /**
   * Checks a password. Unknown usernames (and accounts without a password) are checked
   * against a dummy hash, so the timing does not tell them apart; failures count towards
   * the lockout. "disabled" and "expired" are only told after a right password.
   *
   * The attempt is counted before the (slow) hash check and given back when the password is
   * right, so parallel guesses cannot pass the lockout. While the password step is locked,
   * the password is still checked but only reported through `passwordOk`.
   */
  async checkPassword(username: string, password: string): Promise<PasswordCheck> {
    await this.refresh()
    const user = this.users.get(username)
    if (!user || user.passwordHash === null) {
      this.dummyHash ??= hashPassword(randomBytes(16).toString('hex'), this.scrypt)
      await verifyPassword(password, await this.dummyHash)
      const result = await this.failUnknown(username)
      return result.reason === 'locked'
        ? { ok: false, reason: 'locked', passwordOk: false }
        : { ok: false, reason: 'invalid' }
    }
    const admitted = await this.admitPasswordAttempt(username)
    if (!admitted) {
      const right = await verifyPassword(password, user.passwordHash)
      return { ok: false, reason: 'locked', passwordOk: right && !this.isExpired(user) }
    }
    const right = await verifyPassword(password, user.passwordHash)
    if (!right) {
      return isLocked(admitted.after, this.now())
        ? { ok: false, reason: 'locked', passwordOk: false }
        : { ok: false, reason: 'invalid' }
    }
    await this.forgivePasswordAttempt(username, admitted)
    const current = this.users.get(username) ?? user
    if (current.disabled) return { ok: false, reason: 'disabled' }
    if (this.isExpired(current)) return { ok: false, reason: 'expired' }
    return { ok: true, user: current }
  }

  /** A temporary password past its expiry. */
  private isExpired(user: LocalUserRecord): boolean {
    return (
      user.mustChangePassword &&
      user.temporaryExpiresAt !== null &&
      Date.parse(user.temporaryExpiresAt) <= this.now()
    )
  }

  /**
   * Counts a password attempt as a failure before it is checked (atomically, across
   * replicas). Null when the password step is locked: the attempt is not admitted.
   */
  private admitPasswordAttempt(username: string): Promise<Admitted | null> {
    return this.atomically(async () => {
      const user = this.users.get(username)
      if (!user) return null
      const before = this.lockoutOf(user)
      if (isLocked(before, this.now())) return null
      const after = afterFailure(before, this.now())
      await this.setLockout(username, after)
      return { before, after }
    })
  }

  /** The password was right: the failure counted by `admitPasswordAttempt` is taken back. */
  private forgivePasswordAttempt(username: string, admitted: Admitted): Promise<void> {
    return this.atomically(async () => {
      const user = this.users.get(username)
      if (!user) return
      const current = this.lockoutOf(user)
      if (
        admitted.after.lockedUntil !== null &&
        current.lockedUntil === admitted.after.lockedUntil
      ) {
        // This attempt locked the account: the lock goes.
        await this.setLockout(username, { ...admitted.before, lockedUntil: null })
      } else if (!isLocked(current, this.now()) && current.failedAttempts > 0) {
        await this.setLockout(username, { ...current, failedAttempts: current.failedAttempts - 1 })
      }
    })
  }

  private setLockout(username: string, state: LockoutState): Promise<void> {
    return this.update(username, {
      failedAttempts: state.failedAttempts,
      lockedUntil: state.lockedUntil === null ? null : new Date(state.lockedUntil).toISOString(),
      lockouts: state.lockouts
    })
  }

  /** True when the password step or the second factor of the account is locked now. */
  isLocked(username: string): boolean {
    const user = this.users.get(username)
    if (!user) {
      const state = this.unknownLockouts.peek(username)
      return state !== undefined && isLocked(state, this.now())
    }
    return isLocked(this.lockoutOf(user), this.now()) || this.isCodeLocked(username)
  }

  /** True when the second factor of the account is locked now (too many wrong codes). */
  isCodeLocked(username: string): boolean {
    const user = this.users.get(username)
    return user !== undefined && isLocked(this.codeLockoutOf(user), this.now())
  }

  /**
   * The same work as a wrong code of an account (a state write), without changing anything:
   * a locked sign-in whose password was wrong answers in the same time as one whose
   * password was right.
   */
  async failNothing(): Promise<'invalid'> {
    await this.atomically(() => this.persist())
    return 'invalid'
  }

  /**
   * Checks an authenticator code (not reusable: its step is recorded). Only the lockout of
   * the second factor applies: the caller already checked the password.
   */
  checkCode(username: string, code: string): Promise<CodeCheck> {
    return this.atomically(async () => {
      const user = this.users.get(username)
      if (!user || user.totpSecret === null) return 'invalid'
      if (isLocked(this.codeLockoutOf(user), this.now())) return 'locked'
      const step = verifyTotp(this.secretOf(user), code, this.now(), user.lastTotpStep)
      if (step === null) return (await this.recordCodeFailure(username)) ? 'locked' : 'invalid'
      await this.update(username, { lastTotpStep: step })
      return 'ok'
    })
  }

  /** Uses a recovery code (it stops working). */
  useRecoveryCode(username: string, code: string): Promise<CodeCheck> {
    return this.atomically(async () => {
      const user = this.users.get(username)
      if (!user) return 'invalid'
      if (isLocked(this.codeLockoutOf(user), this.now())) return 'locked'
      // New codes are HMACs; codes saved by older versions are plain SHA-256.
      const candidates = [this.hashCode(code), hashRecoveryCode(code)]
      const hash = user.recoveryCodes.find((stored) => candidates.includes(stored))
      if (hash === undefined) {
        return (await this.recordCodeFailure(username)) ? 'locked' : 'invalid'
      }
      await this.update(username, {
        recoveryCodes: user.recoveryCodes.filter((stored) => stored !== hash)
      })
      return 'ok'
    })
  }

  /**
   * Counts a wrong second factor (authenticator or recovery code, including the first code
   * of a new authenticator). True if the second factor is now locked.
   */
  recordCodeFailure(username: string): Promise<boolean> {
    return this.atomically(async () => {
      const user = this.users.get(username)
      if (!user) return (await this.failUnknown(username)).reason === 'locked'
      const next = afterFailure(this.codeLockoutOf(user), this.now())
      await this.update(username, {
        codeFailedAttempts: next.failedAttempts,
        codeLockedUntil:
          next.lockedUntil === null ? null : new Date(next.lockedUntil).toISOString(),
        codeLockouts: next.lockouts
      })
      return isLocked(next, this.now())
    })
  }

  /** A complete sign-in clears the failures and the lock history. */
  recordSuccess(username: string): Promise<void> {
    return this.atomically(async () => {
      const user = this.users.get(username)
      if (!user) return
      const clear =
        user.failedAttempts === 0 &&
        user.lockedUntil === null &&
        user.lockouts === 0 &&
        user.codeFailedAttempts === 0 &&
        user.codeLockedUntil === null &&
        user.codeLockouts === 0
      if (clear) return
      await this.update(username, { ...NO_LOCKOUT_FIELDS })
    })
  }

  /** The decrypted TOTP secret. */
  secretOf(user: LocalUserRecord): Buffer {
    if (user.totpSecret === null) throw new Error('No authenticator')
    return this.encryptor.decryptBytes(Buffer.from(user.totpSecret, 'base64'))
  }

  private async failUnknown(
    username: string
  ): Promise<{ ok: false; reason: 'invalid' | 'locked' }> {
    const now = this.now()
    const state = (await this.unknownLockouts.get(username)) ?? NO_LOCKOUT
    // A real account's failure writes its state: the same work here (same timing).
    await this.failNothing()
    if (isLocked(state, now)) return { ok: false, reason: 'locked' }
    const next = afterFailure(state, now)
    await this.unknownLockouts.set(username, next, now)
    return { ok: false, reason: isLocked(next, now) ? 'locked' : 'invalid' }
  }

  private lockoutOf(user: LocalUserRecord): LockoutState {
    return {
      failedAttempts: user.failedAttempts,
      lockedUntil: user.lockedUntil === null ? null : Date.parse(user.lockedUntil),
      lockouts: user.lockouts
    }
  }

  private codeLockoutOf(user: LocalUserRecord): LockoutState {
    return {
      failedAttempts: user.codeFailedAttempts,
      lockedUntil: user.codeLockedUntil === null ? null : Date.parse(user.codeLockedUntil),
      lockouts: user.codeLockouts
    }
  }

  private require(username: string): LocalUserRecord {
    const user = this.users.get(username)
    if (!user) throw new LocalAccountError('unknown')
    return user
  }

  private update(username: string, changes: Partial<LocalUserRecord>): Promise<void> {
    return this.atomically(async () => {
      const user = this.require(username)
      this.users.set(username, {
        ...user,
        ...changes,
        updatedAt: new Date(this.now()).toISOString()
      })
      await this.persist()
    })
  }

  /** Writes the whole file, serialised: temporary file (mode 0600), then rename. */
  private persist(): Promise<void> {
    const file: LocalUsersFile = {
      version: LOCAL_USERS_FILE_VERSION,
      users: [...this.users.values()].sort((a, b) => a.username.localeCompare(b.username))
    }
    const documents = this.documents
    const text = `${JSON.stringify(file, null, 2)}\n`
    const next = this.writing
      .catch(() => undefined)
      .then(() => (documents ? documents.write(LOCAL_USERS_FILE, file) : this.writeAtomic(text)))
    this.writing = next
    return next
  }

  private async writeAtomic(text: string): Promise<void> {
    await mkdir(this.dataDir, { recursive: true })
    const temp = `${this.path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
    try {
      await writeFile(temp, text, { encoding: 'utf8', mode: 0o600, flush: true })
      await renameWithRetry(temp, this.path)
      // Also for a file created before with wider permissions (no effect on Windows).
      await chmod(this.path, 0o600).catch(() => undefined)
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined)
      throw error
    }
  }
}

async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (attempt >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(code ?? '')) throw error
      await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1)))
    }
  }
}
