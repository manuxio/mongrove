import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BSON, Long, type Document } from 'mongodb'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BulkService } from '../../main/services/bulk/bulk-service'
import {
  startTestServer,
  TEST_CONNECTION_ID,
  type TestServer
} from '../../main/services/query/test-support'
import { TransferStore } from '../transfers/transfer-store'
import { backupFileName, downloadBackupTarget } from './bulk-backup-target'

const ref = { connectionId: TEST_CONNECTION_ID, database: 'backupdb', collection: 'items' }

let env: TestServer
let dataDir: string
let transfers: TransferStore

beforeAll(async () => {
  env = await startTestServer()
  dataDir = await mkdtemp(join(tmpdir(), 'mongrove-bulk-transfers-'))
  transfers = new TransferStore(dataDir, { maxUploadBytes: 1024 })
  await transfers.init()
  await env.client
    .db(ref.database)
    .collection(ref.collection)
    .insertMany([
      { _id: 1, n: new Long(5) },
      { _id: 2, n: new Long(6) }
    ] as Document[])
})

afterAll(async () => {
  await env.stop()
  await rm(dataDir, { recursive: true, force: true })
})

describe('backupFileName', () => {
  it('defaults to <collection>-backup.json and drops folders', () => {
    expect(backupFileName(undefined, 'items')).toBe('items-backup.json')
    expect(backupFileName('  ', 'items')).toBe('items-backup.json')
    expect(backupFileName('mine.json', 'items')).toBe('mine.json')
    expect(backupFileName('../../etc/x.json', 'items')).toBe('x.json')
  })
})

describe('server mode bulk backups', () => {
  it('writes in the transfers folder and registers a download of the user', async () => {
    const service = new BulkService(env.provider, {
      backupTarget: downloadBackupTarget(transfers, 'user-1')
    })
    const result = await service.backup({ ...ref, operationId: 'b1', filter: '{}' })
    expect(result.path).toBeUndefined()
    expect(result).toMatchObject({ documents: 2 })
    expect(result.download).toMatchObject({ fileName: 'items-backup.json', size: result.bytes })
    const token = result.download?.token ?? ''
    expect(transfers.download('user-2', token)).toBeUndefined()
    const file = transfers.download('user-1', token)
    expect(file?.fileName).toBe('items-backup.json')
    expect(file?.path.startsWith(transfers.dir)).toBe(true)
    const parsed = BSON.EJSON.parse(await readFile(file?.path ?? '', 'utf8'), {
      relaxed: false
    }) as Document[]
    expect(parsed.map((d) => d['n'] as unknown)).toEqual([new Long(5), new Long(6)])
  })

  it('ignores the requested path and uses the requested file name', async () => {
    const service = new BulkService(env.provider, {
      backupTarget: downloadBackupTarget(transfers, 'user-1')
    })
    const outside = join(dataDir, 'outside.json')
    const result = await service.backup({
      ...ref,
      operationId: 'b2',
      filter: '{ _id: 1 }',
      path: outside,
      fileName: 'before-change.json'
    })
    expect(result.download?.fileName).toBe('before-change.json')
    expect(await readdir(dataDir)).not.toContain('outside.json')
  })

  it('removes the file when the backup is discarded', async () => {
    const targetFor = downloadBackupTarget(transfers, 'user-1')
    const target = await targetFor({ ...ref, operationId: 'b3', filter: '{}' })
    const before = await readdir(transfers.dir)
    await writeFile(target.path, '[\n')
    expect(await readdir(transfers.dir)).toHaveLength(before.length + 1)
    await target.discard()
    expect(await readdir(transfers.dir)).toEqual(before)
  })
})
