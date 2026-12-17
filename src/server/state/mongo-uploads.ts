/**
 * Uploaded TLS / SSH files in the shared state database (features/server-replicas.md): the
 * payload stays encrypted with the server key exactly as in the data folder (at most about
 * 1 MiB, well under the 16 MiB document limit).
 */
import { Binary } from 'mongodb'
import type { UploadBlobs } from '../uploads/upload-store'
import { STATE_COLLECTIONS, type MongoState } from './mongo-state'

interface UploadRecord {
  _id: string
  payload: Binary
  createdAt: Date
}

export class MongoUploadBlobs implements UploadBlobs {
  constructor(private readonly state: MongoState) {}

  private get records() {
    return this.state.collection<UploadRecord>(STATE_COLLECTIONS.uploads)
  }

  async put(id: string, payload: Buffer): Promise<void> {
    await this.records.replaceOne(
      { _id: id },
      { payload: new Binary(payload), createdAt: new Date() },
      { upsert: true }
    )
  }

  async get(id: string): Promise<Buffer | null> {
    const record = await this.records.findOne({ _id: id })
    return record ? Buffer.from(record.payload.buffer) : null
  }

  async remove(id: string): Promise<void> {
    await this.records.deleteOne({ _id: id })
  }
}
