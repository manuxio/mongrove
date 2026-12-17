/**
 * The first administrator's setup code shared between replicas (features/server-replicas.md):
 * one code for the whole deployment, so the code printed in any replica's log works on every
 * replica. Stored encrypted with the server key in the `meta` collection; wrong attempts are
 * counted atomically and the fifth one replaces the code.
 */
import {
  SETUP_CODE_LOG_INTERVAL_MS,
  SETUP_CODE_MAX_ATTEMPTS,
  formatSetupCode,
  generateSetupCode,
  setupCodeMatches,
  type SetupCodeCheck,
  type SetupCodeOptions,
  type SetupCodeSource
} from '../auth/local/setup-code'
import type { BinaryEncryptor } from '../secrets/aes-gcm-encryptor'
import { STATE_COLLECTIONS, type MongoState } from './mongo-state'

const SETUP_CODE_ID = 'setupCode'

interface SetupCodeRecord {
  _id: string
  /** AES-256-GCM ciphertext of the code, base64. */
  code: string
  failures: number
}

export class MongoSetupCode implements SetupCodeSource {
  private started = false
  private known = ''
  private timer: ReturnType<typeof setInterval> | undefined

  constructor(
    private readonly state: MongoState,
    private readonly encryptor: BinaryEncryptor,
    private readonly options: SetupCodeOptions
  ) {}

  private get records() {
    return this.state.collection<SetupCodeRecord>(STATE_COLLECTIONS.meta)
  }

  get active(): boolean {
    return this.started
  }

  start(): void {
    this.started = true
    void this.announce()
    if (this.timer !== undefined) clearInterval(this.timer)
    this.timer = setInterval(
      () => void this.announce(),
      this.options.intervalMs ?? SETUP_CODE_LOG_INTERVAL_MS
    )
    this.timer.unref()
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer)
    this.timer = undefined
    this.started = false
  }

  async invalidate(): Promise<void> {
    this.stop()
    this.known = ''
    await this.records.deleteOne({ _id: SETUP_CODE_ID })
  }

  async check(input: string): Promise<SetupCodeCheck> {
    if (!this.started) return 'wrong'
    const record = await this.ensure()
    const code = this.decrypt(record)
    if (setupCodeMatches(input, code)) return 'ok'
    const after = await this.records.findOneAndUpdate(
      { _id: SETUP_CODE_ID, code: record.code },
      { $inc: { failures: 1 } },
      { returnDocument: 'after' }
    )
    if (!after || after.failures < SETUP_CODE_MAX_ATTEMPTS) return 'wrong'
    const replaced = await this.records.updateOne(
      { _id: SETUP_CODE_ID, code: record.code },
      { $set: { code: this.encrypt(generateSetupCode()), failures: 0 } }
    )
    if (replaced.modifiedCount === 1) {
      this.options.log('[auth] too many wrong setup codes: a new one was generated')
      await this.announce()
    }
    return 'replaced'
  }

  current(): string {
    return formatSetupCode(this.known)
  }

  /** The current code, created on first use by whichever replica comes first. */
  private async ensure(): Promise<SetupCodeRecord> {
    const record = await this.records.findOneAndUpdate(
      { _id: SETUP_CODE_ID },
      { $setOnInsert: { code: this.encrypt(generateSetupCode()), failures: 0 } },
      { upsert: true, returnDocument: 'after' }
    )
    if (!record) throw new Error('The setup code was not stored')
    this.known = this.decrypt(record)
    return record
  }

  private async announce(): Promise<void> {
    if (!this.started) return
    try {
      await this.ensure()
    } catch (error) {
      this.options.log(`[auth] cannot read the setup code: ${(error as Error).message}`)
      return
    }
    this.options.log(
      `[auth] first administrator "${this.options.admin}" is not set up: open ` +
        `${this.options.loginUrl} and use the setup code ${this.current()}`
    )
  }

  private encrypt(code: string): string {
    return this.encryptor.encryptBytes(Buffer.from(code, 'utf8')).toString('base64')
  }

  private decrypt(record: SetupCodeRecord): string {
    return this.encryptor.decryptBytes(Buffer.from(record.code, 'base64')).toString('utf8')
  }
}
