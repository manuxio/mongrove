/**
 * One-shot migration of the data folder into an empty shared state database
 * (features/server-replicas.md, "Migration"). Runs at start under a cross-replica lock, so
 * replicas starting together migrate once; a marker in `meta` makes it idempotent. The
 * files are copied, never changed or deleted (going back to one replica keeps working with
 * the folder as it was).
 */
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { ACCESS_FILE } from '../access/access-store'
import { LOCAL_USERS_FILE } from '../auth/local/local-user-store'
import { CREDENTIALS_FILE } from '../mcp/auth/credential-store'
import { MCP_SWITCH_FILE } from '../mcp/mcp-switch'
import { UPLOADS_DIR } from '../uploads/upload-store'
import { USERS_DIR } from '../users/user-data'
import { CONNECTIONS_FILE } from '../../main/services/connections/connection-store'
import { KNOWN_HOSTS_FILE } from '../../main/services/connections/known-hosts-store'
import { SECRETS_FILE } from '../../main/services/secrets/secret-store'
import type { MongoDocumentBackend } from './mongo-documents'
import { STATE_COLLECTIONS, type MongoState } from './mongo-state'
import { MongoUploadBlobs } from './mongo-uploads'

export const MIGRATION_ID = 'fileMigration'
const TOP_LEVEL_FILES = [
  ACCESS_FILE,
  CONNECTIONS_FILE,
  SECRETS_FILE,
  KNOWN_HOSTS_FILE,
  MCP_SWITCH_FILE,
  CREDENTIALS_FILE,
  LOCAL_USERS_FILE
]
const USER_DIR = /^[0-9a-f]{64}$/
const USER_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/
const UPLOAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

interface MigrationRecord {
  _id: string
  completedAt: Date
  documents: number
  uploads: number
  /** 'migrated', or 'skipped' when the database already had data. */
  outcome: 'migrated' | 'skipped'
}

export interface MigrationResult {
  outcome: 'migrated' | 'skipped' | 'alreadyDone'
  documents: number
  uploads: number
}

async function listDir(path: string): Promise<string[]> {
  try {
    return await readdir(path)
  } catch {
    return []
  }
}

/** The parsed JSON of a file, or undefined (missing, or invalid: logged). */
async function readJson(path: string, log: (message: string) => void): Promise<unknown> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch {
    return undefined
  }
  try {
    return JSON.parse(text) as unknown
  } catch {
    log(`[state] migration: ${path} is not valid JSON; not copied`)
    return undefined
  }
}

export async function migrateFileState(
  state: MongoState,
  documents: MongoDocumentBackend,
  dataDir: string,
  log: (message: string) => void
): Promise<MigrationResult> {
  const meta = state.collection<MigrationRecord>(STATE_COLLECTIONS.meta)
  return state.exclusive('migration', async () => {
    const done = await meta.findOne({ _id: MIGRATION_ID })
    if (done) return { outcome: 'alreadyDone', documents: done.documents, uploads: done.uploads }

    const hasData =
      (await state.documents.estimatedDocumentCount()) > 0 ||
      (await state.collection(STATE_COLLECTIONS.uploads).estimatedDocumentCount()) > 0
    if (hasData) {
      await meta.insertOne({
        _id: MIGRATION_ID,
        completedAt: new Date(),
        documents: 0,
        uploads: 0,
        outcome: 'skipped'
      })
      log('[state] the state database already has data: the data folder is not migrated')
      return { outcome: 'skipped', documents: 0, uploads: 0 }
    }

    // Nothing was read yet, so these writes have no revision check.
    let documentCount = 0
    for (const name of TOP_LEVEL_FILES) {
      const value = await readJson(join(dataDir, name), log)
      if (value === undefined) continue
      await documents.write(name, value)
      documentCount++
    }
    for (const dir of await listDir(join(dataDir, USERS_DIR))) {
      if (!USER_DIR.test(dir)) continue
      const scope = documents.scope(`${USERS_DIR}/${dir}`)
      for (const name of await listDir(join(dataDir, USERS_DIR, dir))) {
        if (!USER_FILE.test(name)) continue
        const value = await readJson(join(dataDir, USERS_DIR, dir, name), log)
        if (value === undefined) continue
        await scope.write(name, value)
        documentCount++
      }
    }
    // Uploads stay encrypted with the same key: copied as they are.
    const blobs = new MongoUploadBlobs(state)
    let uploadCount = 0
    for (const id of await listDir(join(dataDir, UPLOADS_DIR))) {
      if (!UPLOAD_ID.test(id)) continue
      await blobs.put(id, await readFile(join(dataDir, UPLOADS_DIR, id)))
      uploadCount++
    }
    await meta.insertOne({
      _id: MIGRATION_ID,
      completedAt: new Date(),
      documents: documentCount,
      uploads: uploadCount,
      outcome: 'migrated'
    })
    if (documentCount + uploadCount > 0) {
      log(
        `[state] migrated ${documentCount} documents and ${uploadCount} uploaded files from ` +
          `${dataDir} to the state database (the files are left unchanged)`
      )
    }
    return { outcome: 'migrated', documents: documentCount, uploads: uploadCount }
  })
}
