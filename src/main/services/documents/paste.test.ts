import { Decimal128, Int32, Long, type Collection, type Document } from 'mongodb'
import { toIpc } from '@shared/bson-serialize'
import { parsePastedText } from '@shared/documents/paste-parser'
import { DOCUMENT_ERROR_CODES } from '@shared/types/documents'
import { IPC_ERROR_CODES } from '@shared/types/ipc'
import type { PasteIdMode } from '@shared/types/paste'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { validatePasteDocumentsRequest } from '../../ipc/documents'
import { DocumentService } from './document-service'

const DB = 'pastedb'
const PRESERVE_TYPES = { promoteValues: false, promoteLongs: false, bsonRegExp: true } as const

let env: TestServer
let service: DocumentService
let collection: Collection
let collectionName: string
let counter = 0

const ref = (): { connectionId: string; database: string; collection: string } => ({
  connectionId: TEST_CONNECTION_ID,
  database: DB,
  collection: collectionName
})

function paste(documents: Document[], idMode: PasteIdMode, confirmName?: string) {
  return service.paste({
    ...ref(),
    documents: toIpc(documents),
    idMode,
    ...(confirmName === undefined ? {} : { confirmName })
  })
}

beforeAll(async () => {
  env = await startTestServer()
  service = new DocumentService(env.provider)
})

afterAll(async () => {
  await env.stop()
})

beforeEach(async () => {
  collectionName = `pasted${++counter}`
  collection = env.client.db(DB).collection(collectionName)
  env.provider.config = {
    ...env.provider.config,
    appearance: { ...env.provider.config.appearance, typedConfirmation: false }
  }
  await collection.insertMany([
    { _id: 1, v: 'old' },
    { _id: 3, v: 'old' }
  ] as unknown as Document[])
})

const batch = (): Document[] => [
  { _id: 1, v: 'new' },
  { _id: 2, v: 'new' },
  { _id: 3, v: 'new' },
  { v: 'no id' }
]

describe('paste: _id handling', () => {
  it('skip: keeps the _ids and skips the documents that already exist (default)', async () => {
    const response = await paste(batch(), 'skip')
    expect(response).toEqual({ inserted: 2, replaced: 0, skipped: 2, failed: [], stopped: false })
    expect(await collection.findOne({ _id: 1 } as Document)).toMatchObject({ v: 'old' })
    expect(await collection.countDocuments()).toBe(4)
  })

  it('stop: keeps the _ids and stops on the first duplicate', async () => {
    const response = await paste(batch(), 'stop')
    expect(response.inserted).toBe(0)
    expect(response.stopped).toBe(true)
    expect(response.failed).toEqual([
      {
        index: 0,
        errorCode: DOCUMENT_ERROR_CODES.duplicateKey,
        errorMessage: expect.any(String) as string,
        errorDetails: {
          indexName: '_id_',
          keyPattern: { _id: { $numberInt: '1' } },
          keyValue: { _id: { $numberInt: '1' } }
        }
      }
    ])
    expect(await collection.countDocuments()).toBe(2)

    const later = await paste([{ _id: 10 }, { _id: 3 }, { _id: 11 }], 'stop')
    expect(later).toMatchObject({ inserted: 1, stopped: true, failed: [{ index: 1 }] })
    expect(await collection.findOne({ _id: 11 } as Document)).toBeNull()
  })

  it('replace: replaces the documents that already exist and inserts the others', async () => {
    const response = await paste(batch(), 'replace')
    expect(response).toEqual({ inserted: 2, replaced: 2, skipped: 0, failed: [], stopped: false })
    expect(await collection.findOne({ _id: 1 } as Document)).toEqual({ _id: 1, v: 'new' })
    expect(await collection.countDocuments()).toBe(4)
  })

  it('generate: a new _id for every document', async () => {
    const response = await paste(batch(), 'generate')
    expect(response).toEqual({ inserted: 4, replaced: 0, skipped: 0, failed: [], stopped: false })
    expect(await collection.countDocuments()).toBe(6)
    expect(await collection.countDocuments({ v: 'new' })).toBe(3)
    expect(await collection.findOne({ _id: 2 } as Document)).toBeNull()
  })

  it('reports a duplicate on another unique index as failed, not skipped', async () => {
    await collection.createIndex({ code: 1 }, { unique: true, sparse: true })
    await collection.insertOne({ _id: 50, code: 'x' } as unknown as Document)
    const response = await paste(
      [
        { _id: 51, code: 'x' },
        { _id: 52, code: 'y' }
      ],
      'skip'
    )
    expect(response).toMatchObject({ inserted: 1, skipped: 0, failed: [{ index: 0 }] })
  })
})

describe('paste: safety and types', () => {
  it('replace needs the typed collection name on protected connections', async () => {
    env.provider.config = {
      ...env.provider.config,
      appearance: { ...env.provider.config.appearance, typedConfirmation: true }
    }
    for (const confirmName of [undefined, 'wrong']) {
      await expect(paste(batch(), 'replace', confirmName)).rejects.toMatchObject({
        code: DOCUMENT_ERROR_CODES.confirmationRequired
      })
    }
    // Other modes do not overwrite anything: no confirmation.
    expect((await paste([{ _id: 7 }], 'skip')).inserted).toBe(1)
    expect((await paste(batch(), 'replace', collectionName)).replaced).toBe(2)
  })

  it('rejects empty batches and non-documents', async () => {
    await expect(paste([], 'skip')).rejects.toMatchObject({
      code: IPC_ERROR_CODES.invalidRequest
    })
    await expect(
      service.paste({ ...ref(), documents: toIpc([1]), idMode: 'skip' })
    ).rejects.toMatchObject({ code: IPC_ERROR_CODES.invalidRequest })
  })

  it('writes parsed text with its exact BSON types', async () => {
    const entries = parsePastedText(
      '{ _id: 100, i: 1, l: NumberLong(2), d: 1.5, dec: NumberDecimal("0.0204") }\n{"_id": 101, "big": 3000000000}'
    )
    const documents = entries.map((entry) => entry.document as Document)
    expect((await paste(documents, 'skip')).inserted).toBe(2)
    const stored = await collection.findOne({ _id: 100 } as Document, PRESERVE_TYPES)
    expect(toIpc(stored)).toEqual(
      toIpc({
        _id: new Int32(100),
        i: new Int32(1),
        l: Long.fromNumber(2),
        d: 1.5,
        dec: Decimal128.fromString('0.0204')
      })
    )
    const big = await collection.findOne({ _id: 101 } as Document, PRESERVE_TYPES)
    expect(toIpc(big?.['big'])).toEqual({ $numberLong: '3000000000' })
  })
})

describe('validatePasteDocumentsRequest', () => {
  const base = { connectionId: 'c', database: 'db', collection: 'col' }

  it('accepts a valid batch', () => {
    const request = validatePasteDocumentsRequest({
      ...base,
      documents: [{ a: { $numberInt: '1' } }],
      idMode: 'replace',
      confirmName: 'col'
    })
    expect(request.idMode).toBe('replace')
    expect(request.confirmName).toBe('col')
  })

  it('rejects unknown modes, empty batches and non-documents', () => {
    for (const raw of [
      { ...base, documents: [{}], idMode: 'merge' },
      { ...base, documents: [], idMode: 'skip' },
      { ...base, documents: [1], idMode: 'skip' },
      { ...base, documents: [{}], idMode: 'skip', confirmName: 5 }
    ]) {
      expect(() => validatePasteDocumentsRequest(raw)).toThrow()
    }
  })
})
