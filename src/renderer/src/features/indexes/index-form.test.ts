import { describe, expect, it } from 'vitest'
import { Int32 } from 'bson'
import { fromIpc } from '@shared/bson-serialize'
import {
  buildCreateIndexShellCode,
  createIndexRequest,
  EMPTY_INDEX_FORM,
  indexKeyKinds,
  MAX_TEXT_WEIGHT,
  validateIndexForm,
  type IndexFormValues
} from './index-form'

const ref = { connectionId: 'c', database: 'shop', collection: 'orders' }
const form = (patch: Partial<IndexFormValues>): IndexFormValues => ({
  ...EMPTY_INDEX_FORM,
  ...patch
})

describe('validateIndexForm', () => {
  it('accepts keys and options', () => {
    const result = validateIndexForm(
      form({
        keys: '{ status: 1, date: -1 }',
        name: ' by_status ',
        unique: true,
        hidden: true,
        partialFilter: '{ total: { $gt: 10 } }'
      })
    )
    expect(result).toEqual({
      ok: true,
      value: {
        keys: { status: 1, date: -1 },
        options: {
          name: 'by_status',
          unique: true,
          hidden: true,
          partialFilterExpression: { total: { $gt: 10 } }
        }
      }
    })
  })

  it('accepts index type names and a TTL on one field', () => {
    expect(validateIndexForm(form({ keys: '{ body: "text" }' })).ok).toBe(true)
    expect(validateIndexForm(form({ keys: '{ "$**": 1 }' })).ok).toBe(true)
    const ttl = validateIndexForm(form({ keys: '{ at: 1 }', ttl: '3600' }))
    expect(ttl.ok && ttl.value.options.expireAfterSeconds).toBe(3600)
  })

  it('reports missing, invalid and unparsable keys', () => {
    const errorOf = (keys: string): string | undefined => {
      const result = validateIndexForm(form({ keys }))
      return result.ok ? undefined : result.errors.keys?.code
    }
    expect(errorOf('')).toBe('indexes:form.keysRequired')
    expect(errorOf('{}')).toBe('indexes:form.keysRequired')
    expect(errorOf('{ a: 0 }')).toBe('indexes:form.keyValueInvalid')
    expect(errorOf('{ a: "nope" }')).toBe('indexes:form.keyValueInvalid')
    expect(errorOf('{ a: ')).toBe('errors:query.syntax')
    const result = validateIndexForm(form({ keys: '{ a: ' }))
    expect(!result.ok && result.errors.keys?.position).toBeTruthy()
  })

  it('checks the TTL, the partial filter and option combinations', () => {
    const errors = (patch: Partial<IndexFormValues>): object =>
      ((r) => (r.ok ? {} : r.errors))(validateIndexForm(form({ keys: '{ a: 1 }', ...patch })))
    expect(errors({ ttl: '-1' })).toHaveProperty('ttl.code', 'indexes:form.ttlInvalid')
    expect(errors({ ttl: '1.5' })).toHaveProperty('ttl.code', 'indexes:form.ttlInvalid')
    expect(errors({ ttl: '9999999999' })).toHaveProperty('ttl.code', 'indexes:form.ttlInvalid')
    expect(errors({ keys: '{ a: 1, b: 1 }', ttl: '5' })).toHaveProperty(
      'ttl.code',
      'indexes:form.ttlSingleField'
    )
    expect(errors({ partialFilter: '{}' })).toHaveProperty(
      'partialFilter.code',
      'indexes:form.partialEmpty'
    )
    expect(errors({ partialFilter: '[1]' })).toHaveProperty(
      'partialFilter.code',
      'errors:query.notAnObject'
    )
    expect(errors({ sparse: true, partialFilter: '{ a: 1 }' })).toHaveProperty(
      'options.code',
      'indexes:form.sparseAndPartial'
    )
  })
})

describe('createIndexRequest', () => {
  it('sends keys and the partial filter as canonical EJSON', () => {
    const result = validateIndexForm(
      form({
        keys: '{ a: 1, n: NumberLong(2) }',
        partialFilter: '{ at: { $gt: ISODate("2026-01-01T00:00:00Z") } }'
      })
    )
    if (!result.ok) throw new Error('invalid form')
    const request = createIndexRequest(ref, result.value)
    expect(request.keys).toEqual({ a: { $numberInt: '1' }, n: { $numberLong: '2' } })
    expect(fromIpc(request.options.partialFilterExpression!)).toEqual({
      at: { $gt: new Date('2026-01-01T00:00:00Z') }
    })
    expect(request).toMatchObject({ connectionId: 'c', database: 'shop', collection: 'orders' })
  })
})

describe('buildCreateIndexShellCode', () => {
  it('prints the createIndex command', () => {
    expect(buildCreateIndexShellCode(ref, form({ keys: '{status:1}' }))).toBe(
      'db.getSiblingDB("shop").getCollection("orders").createIndex({ status: 1 })'
    )
    expect(
      buildCreateIndexShellCode(
        ref,
        form({
          keys: '{ at: 1 }',
          name: 'ttl',
          unique: true,
          sparse: true,
          hidden: true,
          ttl: '60',
          partialFilter: '{ a: { $exists: true } }'
        })
      )
    ).toBe(
      'db.getSiblingDB("shop").getCollection("orders").createIndex({ at: 1 }, ' +
        '{ name: "ttl", unique: true, sparse: true, hidden: true, expireAfterSeconds: 60, ' +
        'partialFilterExpression: { a: { $exists: true } } })'
    )
  })

  it('shows invalid text as typed and empty keys as {}', () => {
    expect(buildCreateIndexShellCode(ref, form({ keys: ' { a: ' }))).toBe(
      'db.getSiblingDB("shop").getCollection("orders").createIndex({ a:)'
    )
    expect(buildCreateIndexShellCode(ref, form({}))).toBe(
      'db.getSiblingDB("shop").getCollection("orders").createIndex({})'
    )
  })
})

describe('more create options', () => {
  it('tells text and wildcard keys apart', () => {
    expect(indexKeyKinds('{ title: "text", body: "text" }')).toEqual({
      text: true,
      wildcard: false
    })
    expect(indexKeyKinds('{ "$**": "text" }')).toEqual({ text: true, wildcard: false })
    expect(indexKeyKinds('{ "$**": 1 }')).toEqual({ text: false, wildcard: true })
    expect(indexKeyKinds('{ "attrs.$**": 1 }')).toEqual({ text: false, wildcard: true })
    expect(indexKeyKinds('{ a: 1 }')).toEqual({ text: false, wildcard: false })
    expect(indexKeyKinds('{ a: ')).toEqual({ text: false, wildcard: false })
  })

  it('sends collation, weights, language and projection only where they apply', () => {
    const text = validateIndexForm(
      form({
        keys: '{ title: "text" }',
        collation: '{ locale: "simple" }',
        weights: '{ title: 10 }',
        defaultLanguage: ' italian ',
        wildcardProjection: '{ secret: 0 }'
      })
    )
    expect(text).toEqual({
      ok: true,
      value: {
        keys: { title: 'text' },
        options: {
          collation: { locale: 'simple' },
          weights: { title: 10 },
          defaultLanguage: 'italian'
        }
      }
    })
    const wildcard = validateIndexForm(
      form({ keys: '{ "$**": 1 }', weights: '{ a: 0 }', wildcardProjection: '{ secret: 0 }' })
    )
    expect(wildcard.ok && wildcard.value.options).toEqual({ wildcardProjection: { secret: 0 } })
    if (!text.ok) throw new Error('unreachable')
    const request = createIndexRequest(ref, text.value)
    expect(fromIpc(request.options.collation!)).toEqual({ locale: 'simple' })
    expect(fromIpc(request.options.weights!)).toEqual({ title: new Int32(10) })
    expect(request.options.defaultLanguage).toBe('italian')
  })

  it('reports invalid options', () => {
    const errors = (patch: Partial<IndexFormValues>): object => {
      const result = validateIndexForm(form(patch))
      return result.ok ? {} : result.errors
    }
    expect(errors({ keys: '{ a: 1 }', collation: '{ strength: 2 }' })).toEqual({
      collation: { code: 'indexes:form.collationLocale' }
    })
    expect(errors({ keys: '{ a: "text" }', weights: '{ a: 0 }' })).toEqual({
      weights: { code: 'indexes:form.weightInvalid', values: { field: 'a', max: MAX_TEXT_WEIGHT } }
    })
    expect(errors({ keys: '{ a: "text" }', weights: '{}' })).toEqual({
      weights: { code: 'indexes:form.weightsEmpty' }
    })
    expect(errors({ keys: '{ a: "text" }', defaultLanguage: 'x'.repeat(65) })).toMatchObject({
      defaultLanguage: { code: 'indexes:form.languageTooLong' }
    })
    expect(errors({ keys: '{ "$**": 1 }', wildcardProjection: '{}' })).toEqual({
      wildcardProjection: { code: 'indexes:form.projectionEmpty' }
    })
  })

  it('previews the options in shell syntax', () => {
    expect(
      buildCreateIndexShellCode(
        ref,
        form({
          keys: '{ title: "text" }',
          collation: '{ locale: "en", strength: 2 }',
          weights: '{ title: 10 }',
          defaultLanguage: 'italian'
        })
      )
    ).toBe(
      'db.getSiblingDB("shop").getCollection("orders").createIndex({ title: "text" }, ' +
        '{ collation: { locale: "en", strength: 2 }, weights: { title: 10 }, ' +
        'default_language: "italian" })'
    )
    expect(
      buildCreateIndexShellCode(ref, form({ keys: '{ "$**": 1 }', wildcardProjection: '{ a: 0 }' }))
    ).toBe(
      'db.getSiblingDB("shop").getCollection("orders").createIndex({ "$**": 1 }, ' +
        '{ wildcardProjection: { a: 0 } })'
    )
  })
})
