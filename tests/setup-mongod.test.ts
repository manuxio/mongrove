import { afterAll, describe, expect, it } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'

describe('test setup', () => {
  let mongo: MongoMemoryServer | undefined
  afterAll(async () => {
    await mongo?.stop()
  })

  it('gives mongod 60 s to start', async () => {
    mongo = await MongoMemoryServer.create()
    expect(mongo.instanceInfo?.instance.instanceOpts.launchTimeout).toBe(60_000)
  })
})
