import { describe, expect, it } from 'vitest'
import { validateSchemaSampleRequest } from './schema'

const ref = { connectionId: 'c1', database: 'db', collection: 'c' }

describe('validateSchemaSampleRequest', () => {
  it('accepts a collection ref with an optional sample size', () => {
    expect(validateSchemaSampleRequest(ref)).toEqual(ref)
    expect(validateSchemaSampleRequest({ ...ref, sampleSize: 200 })).toEqual({
      ...ref,
      sampleSize: 200
    })
  })

  it('rejects bad sizes and refs', () => {
    for (const sampleSize of [0, 1001, 1.5, '10']) {
      expect(() => validateSchemaSampleRequest({ ...ref, sampleSize })).toThrow()
    }
    expect(() => validateSchemaSampleRequest({ ...ref, collection: '' })).toThrow()
  })
})
