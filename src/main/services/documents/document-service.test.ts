import {
  Binary,
  Decimal128,
  Double,
  Int32,
  Long,
  ObjectId,
  UUID,
  type Collection,
  type Document
} from 'mongodb'
import { fromIpc, toIpc, type EjsonPayload } from '@shared/bson-serialize'
import { DOCUMENT_ERROR_CODES, type ReplaceDocumentsRequest } from '@shared/types/documents'
import { summarizeWriteError } from '@shared/documents/write-error-summary'
import { IPC_ERROR_CODES } from '@shared/types/ipc'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { toIpcError } from '../../ipc/errors'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { DocumentService, MAX_DOCUMENT_BYTES } from './document-service'

const DB = 'docdb'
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

/** The document as the Result tab has it: read with every BSON type, as canonical EJSON. */
async function read(id: unknown): Promise<EjsonPayload> {
  const found = await collection.findOne({ _id: id } as Document, PRESERVE_TYPES)
  if (!found) throw new Error('document not found')
  return toIpc(found)
}

function edited(original: EjsonPayload, changes: Document): EjsonPayload {
  return toIpc({ ...fromIpc<Document>(original), ...changes })
}

function replaceRequest(
  replacements: ReplaceDocumentsRequest['replacements'],
  force?: boolean
): ReplaceDocumentsRequest {
  return { ...ref(), replacements, ...(force === undefined ? {} : { force }) }
}

beforeAll(async () => {
  env = await startTestServer()
  service = new DocumentService(env.provider)
})

afterAll(async () => {
  await env.stop()
})

beforeEach(() => {
  collectionName = `items${++counter}`
  collection = env.client.db(DB).collection(collectionName)
  env.provider.config = {
    ...env.provider.config,
    appearance: { ...env.provider.config.appearance, typedConfirmation: false }
  }
})

describe('insert', () => {
  it('inserts in order and returns the _ids, generating missing ones', async () => {
    const response = await service.insert({
      ...ref(),
      documents: toIpc([{ _id: new Int32(5), a: new Int32(1) }, { a: new Int32(2) }])
    })
    // Compared as canonical EJSON: the driver and the shared code may load different copies
    // (CJS / ESM) of the bson classes under the test runner.
    expect(response.insertedIds).toEqual([
      { $numberInt: '5' },
      { $oid: expect.stringMatching(/^[0-9a-f]{24}$/) as string }
    ])
    expect(await collection.countDocuments()).toBe(2)
  })

  it('reports a duplicate _id', async () => {
    await collection.insertOne({ _id: new Int32(1) } as Document)
    await expect(
      service.insert({ ...ref(), documents: toIpc([{ _id: new Int32(1) }]) })
    ).rejects.toMatchObject({ code: DOCUMENT_ERROR_CODES.duplicateKey })
  })

  it('names the unique index and the duplicated value, keeping BSON types', async () => {
    await collection.createIndex({ email: 1, at: 1 }, { unique: true, name: 'email_at' })
    const at = new Date('2026-01-02T03:04:05Z')
    await collection.insertOne({ email: 'a@example.com', at })
    const error: unknown = await service
      .insert({ ...ref(), documents: toIpc([{ email: 'a@example.com', at }]) })
      .catch((e: unknown) => e)
    expect(error).toMatchObject({
      code: DOCUMENT_ERROR_CODES.duplicateKey,
      details: { indexName: 'email_at' }
    })
    // Through the IPC envelope too.
    const ipc = toIpcError(error)
    expect(ipc.details?.indexName).toBe('email_at')
    expect(summarizeWriteError(ipc.details)?.keyValue).toBe(
      '{ email: "a@example.com", at: ISODate("2026-01-02T03:04:05.000Z") }'
    )
  })

  it('returns the failed validation rules of a refused insert', async () => {
    await env.client.db(DB).createCollection(collectionName, {
      validator: {
        $jsonSchema: {
          bsonType: 'object',
          required: ['name'],
          properties: { age: { bsonType: 'int', minimum: 0 } }
        }
      }
    })
    const error: unknown = await service
      .insert({ ...ref(), documents: toIpc([{ age: new Int32(-1) }]) })
      .catch((e: unknown) => e)
    expect(error).toMatchObject({ code: DOCUMENT_ERROR_CODES.validationFailed })
    const summary = summarizeWriteError(toIpcError(error).details)
    expect(summary?.failures).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'age', operator: 'minimum', value: '-1' }),
        expect.objectContaining({ operator: 'required', missing: ['name'] })
      ])
    )
    expect(summary?.errInfo).toContain('schemaRulesNotSatisfied')
  })

  it('refuses documents over 16 MiB', async () => {
    const big = 'x'.repeat(MAX_DOCUMENT_BYTES)
    await expect(service.insert({ ...ref(), documents: toIpc([{ big }]) })).rejects.toMatchObject({
      code: DOCUMENT_ERROR_CODES.tooLarge
    })
    expect(await collection.countDocuments()).toBe(0)
  })

  it('refuses payloads that are not arrays of documents', async () => {
    for (const documents of [toIpc({ a: 1 }), toIpc([]), toIpc([1])]) {
      await expect(service.insert({ ...ref(), documents })).rejects.toMatchObject({
        code: IPC_ERROR_CODES.invalidRequest
      })
    }
  })

  it('reports a closed connection', async () => {
    await expect(
      service.insert({ ...ref(), connectionId: 'other', documents: toIpc([{}]) })
    ).rejects.toMatchObject({ code: 'errors:connection.notConnected' })
  })
})

describe('replace', () => {
  it('skips an unchanged document', async () => {
    await collection.insertOne({ _id: new Int32(1), a: new Int32(1) } as Document)
    const original = await read(new Int32(1))
    const response = await service.replace(replaceRequest([{ original, document: original }]))
    expect(response.results).toEqual([{ index: 0, outcome: 'unchanged' }])
  })

  it('replaces a document read before', async () => {
    await collection.insertOne({ _id: new Int32(1), a: new Int32(1), b: 'x' } as Document)
    const original = await read(new Int32(1))
    const response = await service.replace(
      replaceRequest([{ original, document: edited(original, { a: new Long(2) }) }])
    )
    expect(response.results).toEqual([{ index: 0, outcome: 'replaced' }])
    const stored = await collection.findOne({ _id: new Int32(1) } as Document, PRESERVE_TYPES)
    expect(stored?.a).toEqual(new Long(2))
    expect(stored?.b).toBe('x')
  })

  it('reports a conflict after a concurrent change, and overwrites with force', async () => {
    await collection.insertOne({ _id: new Int32(1), a: new Int32(1), b: 'x' } as Document)
    const original = await read(new Int32(1))
    await collection.updateOne({ _id: new Int32(1) }, { $set: { b: 'changed' } })
    const document = edited(original, { a: new Int32(2) })

    const conflict = await service.replace(replaceRequest([{ original, document }]))
    expect(conflict.results).toEqual([{ index: 0, outcome: 'conflict' }])
    expect((await collection.findOne({ _id: new Int32(1) } as Document))?.b).toBe('changed')

    const forced = await service.replace(replaceRequest([{ original, document }], true))
    expect(forced.results).toEqual([{ index: 0, outcome: 'replaced' }])
    expect(await collection.findOne({ _id: new Int32(1) } as Document)).toEqual({
      _id: 1,
      a: 2,
      b: 'x'
    })
  })

  it('reports a document deleted since it was read', async () => {
    await collection.insertOne({ _id: new Int32(1), a: new Int32(1) } as Document)
    const original = await read(new Int32(1))
    await collection.deleteOne({ _id: new Int32(1) })
    const response = await service.replace(
      replaceRequest([{ original, document: edited(original, { a: new Int32(2) }) }])
    )
    expect(response.results).toEqual([{ index: 0, outcome: 'notFound' }])
  })

  it('refuses the whole request when an _id changed, before writing anything', async () => {
    await collection.insertMany([
      { _id: new Int32(1), a: new Int32(1) },
      { _id: new Int32(2), a: new Int32(1) }
    ] as Document[])
    const first = await read(new Int32(1))
    const second = await read(new Int32(2))
    await expect(
      service.replace(
        replaceRequest([
          { original: first, document: edited(first, { a: new Int32(9) }) },
          // Same numeric value, different BSON type: still a different _id.
          { original: second, document: edited(second, { _id: new Long(2) }) }
        ])
      )
    ).rejects.toMatchObject({ code: DOCUMENT_ERROR_CODES.idChanged })
    expect((await collection.findOne({ _id: new Int32(1) } as Document))?.a).toBe(1)
  })

  it('returns one result per replacement, with server errors', async () => {
    await env.client.db(DB).createCollection(collectionName, {
      validator: { $jsonSchema: { bsonType: 'object', properties: { a: { bsonType: 'int' } } } }
    })
    await collection.insertMany([
      { _id: new Int32(1), a: new Int32(1) },
      { _id: new Int32(2), a: new Int32(1) }
    ] as Document[])
    const first = await read(new Int32(1))
    const second = await read(new Int32(2))
    const response = await service.replace(
      replaceRequest([
        { original: first, document: edited(first, { a: 'not an int' }) },
        { original: second, document: edited(second, { a: new Int32(3) }) }
      ])
    )
    expect(response.results).toEqual([
      {
        index: 0,
        outcome: 'error',
        errorCode: DOCUMENT_ERROR_CODES.validationFailed,
        errorMessage: expect.any(String) as string,
        errorDetails: { errInfo: expect.any(Object) as object }
      },
      { index: 1, outcome: 'replaced' }
    ])
    // The failing rule names the property and the reason.
    const summary = summarizeWriteError(response.results[0]?.errorDetails)
    expect(summary?.failures).toEqual([
      expect.objectContaining({ path: 'a', operator: 'bsonType', value: '"not an int"' })
    ])
  })
})

describe('BSON types', () => {
  it('keeps every type on insert and replace', async () => {
    const original: Document = {
      _id: new ObjectId(),
      int32: new Int32(20117),
      long: Long.fromString('9007199254740993'),
      double: new Double(1),
      decimal: Decimal128.fromString('12.3450'),
      date: new Date('2026-12-14T09:12:44.318Z'),
      binary: new Binary(Buffer.from([1, 2, 3]), 0x80),
      uuid: new UUID('0f8fad5b-d9cb-469f-a165-70867728950e'),
      label: 'before'
    }
    await service.insert({ ...ref(), documents: toIpc([original]) })
    const stored = await read(original._id)
    expect(stored).toEqual(toIpc(original))

    const response = await service.replace(
      replaceRequest([{ original: stored, document: edited(stored, { label: 'after' }) }])
    )
    expect(response.results[0]?.outcome).toBe('replaced')
    expect(await read(original._id)).toEqual(toIpc({ ...original, label: 'after' }))
  })
})

describe('delete', () => {
  beforeEach(async () => {
    await collection.insertMany([
      { _id: new Int32(1) },
      { _id: new Int32(2) },
      { _id: new Int32(3) }
    ] as Document[])
  })

  it('deletes by _id', async () => {
    const response = await service.delete({
      ...ref(),
      ids: toIpc([new Int32(1), new Int32(3), new Int32(99)])
    })
    expect(response).toEqual({ deletedCount: 2 })
    expect(await collection.find().toArray()).toEqual([{ _id: 2 }])
  })

  it('needs the typed collection name when the connection asks for it', async () => {
    env.provider.config = {
      ...env.provider.config,
      appearance: { ...env.provider.config.appearance, typedConfirmation: true }
    }
    const ids = toIpc([new Int32(1)])
    for (const confirmName of [undefined, 'wrong']) {
      await expect(
        service.delete({ ...ref(), ids, ...(confirmName ? { confirmName } : {}) })
      ).rejects.toMatchObject({ code: DOCUMENT_ERROR_CODES.confirmationRequired })
    }
    expect(await collection.countDocuments()).toBe(3)
    expect(await service.delete({ ...ref(), ids, confirmName: collectionName })).toEqual({
      deletedCount: 1
    })
  })

  it('uses the injected typed confirmation lookup', async () => {
    const asked: string[] = []
    const guarded = new DocumentService(env.provider, {
      typedConfirmationRequired: (connectionId) => {
        asked.push(connectionId)
        return Promise.resolve(true)
      }
    })
    await expect(guarded.delete({ ...ref(), ids: toIpc([new Int32(1)]) })).rejects.toMatchObject({
      code: DOCUMENT_ERROR_CODES.confirmationRequired
    })
    expect(asked).toEqual([TEST_CONNECTION_ID])
  })

  it('refuses an empty list of ids', async () => {
    await expect(service.delete({ ...ref(), ids: toIpc([]) })).rejects.toMatchObject({
      code: IPC_ERROR_CODES.invalidRequest
    })
  })
})
