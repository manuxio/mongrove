import { Int32, Long, type Document } from 'mongodb'
import { toIpc } from '@shared/bson-serialize'
import { DATABASE_ADMIN_ERROR_CODES as CODES } from '@shared/types/database-admin'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { DatabaseAdminService } from './database-admin-service'

let env: TestServer
let service: DatabaseAdminService
let database: string
let counter = 0

const conn = { connectionId: TEST_CONNECTION_ID }

async function collectionNames(db = database): Promise<string[]> {
  const listed = await env.client.db(db).listCollections({}, { nameOnly: true }).toArray()
  return listed.map((c) => c.name).sort()
}

async function databaseNames(): Promise<string[]> {
  const { databases } = await env.client.db('admin').admin().listDatabases({ nameOnly: true })
  return databases.map((d) => d.name)
}

async function rejectsWith(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code })
}

function setTypedConfirmation(on: boolean): void {
  env.provider.config = {
    ...env.provider.config,
    appearance: { ...env.provider.config.appearance, typedConfirmation: on }
  }
}

beforeAll(async () => {
  env = await startTestServer()
  service = new DatabaseAdminService(env.provider)
})

afterAll(async () => {
  await env.stop()
})

beforeEach(() => {
  database = `admintest${++counter}`
  setTypedConfirmation(false)
})

describe('createCollection', () => {
  it('creates a database with its first collection', async () => {
    await service.createCollection({ ...conn, database, collection: 'first', kind: 'collection' })
    expect(await databaseNames()).toContain(database)
    expect(await collectionNames()).toEqual(['first'])
  })

  it('creates a capped collection with size and max', async () => {
    await service.createCollection({
      ...conn,
      database,
      collection: 'log',
      kind: 'capped',
      size: 65536,
      max: 100
    })
    const options = await service.collectionOptions({ ...conn, database, collection: 'log' })
    expect(options).toMatchObject({ type: 'collection', capped: true, size: 65536, max: 100 })
  })

  it('creates a collection with validation rules, keeping BSON types', async () => {
    const validator = { $jsonSchema: { required: ['a'] }, n: { $gte: Long.fromNumber(5) } }
    await service.createCollection({
      ...conn,
      database,
      collection: 'checked',
      kind: 'collection',
      validation: {
        validator: toIpc(validator),
        validationLevel: 'moderate',
        validationAction: 'warn'
      }
    })
    const options = await service.collectionOptions({ ...conn, database, collection: 'checked' })
    expect(options.validation).toEqual({
      validator: {
        $jsonSchema: { required: ['a'] },
        n: { $gte: { $numberLong: '5' } }
      },
      validationLevel: 'moderate',
      validationAction: 'warn'
    })
  })

  it('creates a view with a pipeline', async () => {
    await env.client
      .db(database)
      .collection('src')
      .insertMany([{ a: 1 }, { a: 2 }])
    await service.createCollection({
      ...conn,
      database,
      collection: 'big',
      kind: 'view',
      viewOn: 'src',
      pipeline: toIpc([{ $match: { a: { $gt: new Int32(1) } } }])
    })
    const docs = await env.client.db(database).collection('big').find().toArray()
    expect(docs.map((d: Document) => d.a as unknown)).toEqual([2])
    const options = await service.collectionOptions({ ...conn, database, collection: 'big' })
    expect(options).toMatchObject({
      type: 'view',
      viewOn: 'src',
      pipeline: [{ $match: { a: { $gt: { $numberInt: '1' } } } }]
    })
    expect(options.validation).toBeUndefined()
  })

  it('refuses invalid names before reaching the server', async () => {
    const create = (db: string, collection: string): Promise<void> =>
      service.createCollection({ ...conn, database: db, collection, kind: 'collection' })
    await rejectsWith(create(database, ''), CODES.nameEmpty)
    await rejectsWith(create(database, 'a$b'), CODES.nameInvalidChars)
    await rejectsWith(create(database, 'system.mine'), CODES.nameSystem)
    await rejectsWith(create('bad.db', 'x'), CODES.nameInvalidChars)
    await rejectsWith(create('x'.repeat(64), 'x'), CODES.nameTooLong)
  })

  it('refuses options that do not fit the kind', async () => {
    const base = { ...conn, database, collection: 'x' }
    await rejectsWith(
      service.createCollection({ ...base, kind: 'collection', size: 10 }),
      CODES.invalidOptions
    )
    await rejectsWith(service.createCollection({ ...base, kind: 'capped' }), CODES.invalidOptions)
    await rejectsWith(service.createCollection({ ...base, kind: 'view' }), CODES.invalidOptions)
    await rejectsWith(
      service.createCollection({ ...base, kind: 'collection', viewOn: 'src' }),
      CODES.invalidOptions
    )
  })

  it('reports an existing collection', async () => {
    await env.client.db(database).createCollection('dup')
    await rejectsWith(
      service.createCollection({ ...conn, database, collection: 'dup', kind: 'collection' }),
      CODES.alreadyExists
    )
  })
})

describe('drop', () => {
  it('drops a collection and a database', async () => {
    await env.client.db(database).createCollection('a')
    await env.client.db(database).createCollection('b')
    await service.dropCollection({ ...conn, database, collection: 'a' })
    expect(await collectionNames()).toEqual(['b'])
    await service.dropDatabase({ ...conn, database })
    expect(await databaseNames()).not.toContain(database)
  })

  it('needs the typed name on connections with typed confirmation', async () => {
    await env.client.db(database).createCollection('a')
    setTypedConfirmation(true)
    await rejectsWith(
      service.dropCollection({ ...conn, database, collection: 'a' }),
      CODES.confirmationRequired
    )
    await rejectsWith(
      service.dropCollection({ ...conn, database, collection: 'a', confirmName: 'A' }),
      CODES.confirmationRequired
    )
    await rejectsWith(service.dropDatabase({ ...conn, database }), CODES.confirmationRequired)
    expect(await collectionNames()).toEqual(['a'])
    await service.dropCollection({ ...conn, database, collection: 'a', confirmName: 'a' })
    await env.client.db(database).createCollection('b')
    await service.dropDatabase({ ...conn, database, confirmName: database })
    expect(await databaseNames()).not.toContain(database)
  })

  it('never drops admin, config, local or system collections', async () => {
    for (const name of ['admin', 'config', 'local']) {
      await rejectsWith(service.dropDatabase({ ...conn, database: name }), CODES.protectedDatabase)
    }
    await rejectsWith(
      service.dropCollection({ ...conn, database, collection: 'system.views' }),
      CODES.nameSystem
    )
  })
})

describe('renameCollection', () => {
  it('renames a collection, keeping its documents', async () => {
    await env.client.db(database).collection('old').insertOne({ a: 1 })
    await service.renameCollection({ ...conn, database, collection: 'old', newName: 'new' })
    expect(await collectionNames()).toEqual(['new'])
    expect(await env.client.db(database).collection('new').countDocuments()).toBe(1)
  })

  it('refuses an existing target unless dropTarget is set', async () => {
    await env.client.db(database).collection('a').insertOne({ from: 'a' })
    await env.client.db(database).collection('b').insertOne({ from: 'b' })
    await rejectsWith(
      service.renameCollection({ ...conn, database, collection: 'a', newName: 'b' }),
      CODES.alreadyExists
    )
    setTypedConfirmation(true)
    await rejectsWith(
      service.renameCollection({
        ...conn,
        database,
        collection: 'a',
        newName: 'b',
        dropTarget: true
      }),
      CODES.confirmationRequired
    )
    await service.renameCollection({
      ...conn,
      database,
      collection: 'a',
      newName: 'b',
      dropTarget: true,
      confirmName: 'b'
    })
    expect(await collectionNames()).toEqual(['b'])
    const doc = await env.client.db(database).collection('b').findOne()
    expect(doc?.from).toBe('a')
  })

  it('refuses invalid and unchanged names and missing collections', async () => {
    await env.client.db(database).createCollection('a')
    const rename = (newName: string, collection = 'a'): Promise<void> =>
      service.renameCollection({ ...conn, database, collection, newName })
    await rejectsWith(rename('a'), CODES.sameName)
    await rejectsWith(rename('system.a'), CODES.nameSystem)
    await rejectsWith(rename('x$'), CODES.nameInvalidChars)
    await rejectsWith(rename('z', 'missing'), CODES.notFound)
  })
})

describe('validation rules', () => {
  it('reads the defaults of a collection without rules', async () => {
    await env.client.db(database).createCollection('plain')
    const options = await service.collectionOptions({ ...conn, database, collection: 'plain' })
    expect(options).toEqual({
      type: 'collection',
      capped: false,
      validation: { validator: {}, validationLevel: 'strict', validationAction: 'error' }
    })
  })

  it('sets, then removes, the rules with collMod', async () => {
    const ref = { ...conn, database, collection: 'c' }
    await env.client.db(database).createCollection('c')
    await service.setValidation({
      ...ref,
      validator: toIpc({ a: { $type: 'string' } }),
      validationLevel: 'strict',
      validationAction: 'error'
    })
    await expect(env.client.db(database).collection('c').insertOne({ a: 1 })).rejects.toThrow()
    await service.setValidation({
      ...ref,
      validator: toIpc({}),
      validationLevel: 'off',
      validationAction: 'warn'
    })
    await env.client.db(database).collection('c').insertOne({ a: 1 })
    const options = await service.collectionOptions(ref)
    expect(options.validation).toEqual({
      validator: {},
      validationLevel: 'off',
      validationAction: 'warn'
    })
  })

  it('reports a missing collection', async () => {
    await rejectsWith(
      service.collectionOptions({ ...conn, database, collection: 'nope' }),
      CODES.notFound
    )
  })
})
