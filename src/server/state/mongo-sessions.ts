/**
 * Sessions in the shared state database (features/server-replicas.md). Records are keyed by
 * the SHA-256 of the session id (the cookie value is never stored), expire through a TTL
 * index on `expiresAt`, and keep the OIDC ID token encrypted with the server key.
 */
import { createHash } from 'node:crypto'
import type { CurrentUser } from '@shared/types/auth'
import type { Session, SessionBackend } from '../auth/session-store'
import type { BinaryEncryptor } from '../secrets/aes-gcm-encryptor'
import { STATE_COLLECTIONS, type MongoState } from './mongo-state'

interface SessionRecord {
  _id: string
  sub: string
  user: CurrentUser
  claimGroups: string[]
  /** AES-256-GCM ciphertext of the ID token, base64. */
  idToken?: string
  consentAfterSignIn?: boolean
  createdAt: Date
  lastSeenAt: Date
  expiresAt: Date
  /** Connection ids the user had open in this session. */
  openConnections: string[]
}

export function sessionKey(id: string): string {
  return createHash('sha256').update(id, 'utf8').digest('base64url')
}

export class MongoSessionBackend implements SessionBackend {
  constructor(
    private readonly state: MongoState,
    private readonly encryptor: BinaryEncryptor
  ) {}

  private get records() {
    return this.state.collection<SessionRecord>(STATE_COLLECTIONS.sessions)
  }

  async save(session: Session, expiresAt: number): Promise<void> {
    const record: SessionRecord = {
      _id: sessionKey(session.id),
      sub: session.user.sub,
      user: { ...session.user },
      claimGroups: [...session.claimGroups],
      createdAt: new Date(session.createdAt),
      lastSeenAt: new Date(session.lastSeenAt),
      expiresAt: new Date(expiresAt),
      openConnections: []
    }
    if (session.idToken !== undefined) {
      record.idToken = this.encryptor
        .encryptBytes(Buffer.from(session.idToken, 'utf8'))
        .toString('base64')
    }
    if (session.consentAfterSignIn === true) record.consentAfterSignIn = true
    await this.records.replaceOne({ _id: record._id }, record, { upsert: true })
  }

  async load(id: string): Promise<Session | undefined> {
    const record = await this.records.findOne({ _id: sessionKey(id) })
    if (!record) return undefined
    const session: Session = {
      id,
      user: { ...record.user, ...(record.user.groups ? { groups: [...record.user.groups] } : {}) },
      claimGroups: [...record.claimGroups],
      createdAt: record.createdAt.getTime(),
      lastSeenAt: record.lastSeenAt.getTime()
    }
    if (record.idToken !== undefined) {
      try {
        session.idToken = this.encryptor
          .decryptBytes(Buffer.from(record.idToken, 'base64'))
          .toString('utf8')
      } catch {
        // Another key: signing out simply goes without the hint.
      }
    }
    if (record.consentAfterSignIn === true) session.consentAfterSignIn = true
    return session
  }

  async touch(id: string, lastSeenAt: number, expiresAt: number): Promise<void> {
    await this.records.updateOne(
      { _id: sessionKey(id) },
      { $max: { lastSeenAt: new Date(lastSeenAt), expiresAt: new Date(expiresAt) } }
    )
  }

  async remove(id: string): Promise<void> {
    await this.records.deleteOne({ _id: sessionKey(id) })
  }

  async removeOf(sub: string, exceptId?: string): Promise<number> {
    const filter = exceptId === undefined ? { sub } : { sub, _id: { $ne: sessionKey(exceptId) } }
    const result = await this.records.deleteMany(filter)
    return result.deletedCount
  }

  async existing(ids: readonly string[]): Promise<Map<string, number>> {
    const byKey = new Map(ids.map((id) => [sessionKey(id), id]))
    const found = await this.records
      .find({ _id: { $in: [...byKey.keys()] } }, { projection: { _id: 1, lastSeenAt: 1 } })
      .toArray()
    const result = new Map<string, number>()
    for (const record of found) {
      const id = byKey.get(record._id)
      if (id !== undefined) result.set(id, record.lastSeenAt.getTime())
    }
    return result
  }

  async setOpenConnection(id: string, connectionId: string, open: boolean): Promise<void> {
    await this.records.updateOne(
      { _id: sessionKey(id) },
      open
        ? { $addToSet: { openConnections: connectionId } }
        : { $pull: { openConnections: connectionId } }
    )
  }

  async openConnections(id: string): Promise<string[]> {
    const record = await this.records.findOne(
      { _id: sessionKey(id) },
      { projection: { openConnections: 1 } }
    )
    return record?.openConnections ? [...record.openConnections] : []
  }
}
