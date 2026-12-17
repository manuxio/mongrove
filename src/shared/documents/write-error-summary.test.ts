import { Int32, ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import { toIpc } from '../bson-serialize'
import {
  MAX_VALIDATION_FAILURES,
  indexNameFromMessage,
  summarizeWriteError,
  validationFailures,
  writeDetailsOf
} from './write-error-summary'

describe('indexNameFromMessage', () => {
  it('reads the index of an E11000 message', () => {
    expect(
      indexNameFromMessage(
        'E11000 duplicate key error collection: shop.users index: email_1 dup key: { email: "a" }'
      )
    ).toBe('email_1')
    expect(indexNameFromMessage('Document failed validation')).toBeUndefined()
  })
})

describe('validationFailures', () => {
  it('names the properties of $jsonSchema rules, items and lists', () => {
    const errInfo = {
      failingDocumentId: new ObjectId(),
      details: {
        operatorName: '$jsonSchema',
        schemaRulesNotSatisfied: [
          {
            operatorName: 'properties',
            propertiesNotSatisfied: [
              {
                propertyName: 'address',
                details: [
                  {
                    operatorName: 'properties',
                    propertiesNotSatisfied: [
                      {
                        propertyName: 'zip',
                        details: [
                          {
                            operatorName: 'bsonType',
                            specifiedAs: { bsonType: 'string' },
                            reason: 'type did not match',
                            consideredValue: new Int32(12345),
                            consideredType: 'int'
                          }
                        ]
                      }
                    ]
                  }
                ]
              },
              {
                propertyName: 'tags',
                details: [
                  {
                    operatorName: 'items',
                    reason: 'At least one item did not match the sub-schema',
                    itemIndex: new Int32(2),
                    details: [
                      {
                        operatorName: 'bsonType',
                        reason: 'type did not match',
                        consideredValue: true
                      }
                    ]
                  }
                ]
              }
            ]
          },
          { operatorName: 'required', missingProperties: ['name', 'email'] },
          {
            operatorName: 'additionalProperties',
            specifiedAs: { additionalProperties: false },
            additionalProperties: ['extra']
          }
        ]
      }
    }
    expect(validationFailures(errInfo)).toEqual([
      { path: 'address.zip', operator: 'bsonType', reason: 'type did not match', value: '12345' },
      { path: 'tags.2', operator: 'bsonType', reason: 'type did not match', value: 'true' },
      { path: '', operator: 'required', missing: ['name', 'email'] },
      { path: '', operator: 'additionalProperties', notAllowed: ['extra'] }
    ])
  })

  it('shows the rule of query-operator validators', () => {
    const errInfo = {
      details: {
        operatorName: '$and',
        clausesNotSatisfied: [
          {
            index: 0,
            details: {
              operatorName: '$gt',
              specifiedAs: { age: { $gt: 0 } },
              reason: 'comparison failed',
              consideredValue: -1
            }
          }
        ]
      }
    }
    expect(validationFailures(errInfo)).toEqual([
      {
        path: '',
        operator: '$gt',
        reason: 'comparison failed',
        value: '-1',
        specifiedAs: '{ age: { $gt: 0 } }'
      }
    ])
  })

  it('returns nothing for an errInfo without details', () => {
    expect(validationFailures({})).toEqual([])
    expect(validationFailures(null)).toEqual([])
  })
})

describe('summarizeWriteError', () => {
  it('prints the duplicated key in shell syntax, keeping BSON types', () => {
    const id = new ObjectId('64b7f0c2a1b2c3d4e5f60718')
    const summary = summarizeWriteError({
      indexName: 'owner_1',
      keyValue: toIpc({ owner: id, n: new Int32(3) })
    })
    expect(summary).toEqual({
      indexName: 'owner_1',
      keyValue: '{ owner: ObjectId("64b7f0c2a1b2c3d4e5f60718"), n: 3 }',
      failures: [],
      moreFailures: 0
    })
  })

  it('keeps at most MAX_VALIDATION_FAILURES rules and the whole errInfo', () => {
    const many = Array.from({ length: MAX_VALIDATION_FAILURES + 3 }, (_, i) => ({
      propertyName: `f${i}`,
      details: [{ operatorName: 'bsonType', reason: 'type did not match' }]
    }))
    const summary = summarizeWriteError({
      errInfo: toIpc({ details: { operatorName: 'properties', propertiesNotSatisfied: many } })
    })
    expect(summary?.failures).toHaveLength(MAX_VALIDATION_FAILURES)
    expect(summary?.moreFailures).toBe(3)
    expect(summary?.errInfo).toContain('propertiesNotSatisfied')
  })

  it('returns null without details', () => {
    expect(summarizeWriteError(undefined)).toBeNull()
    expect(summarizeWriteError({})).toBeNull()
  })
})

describe('writeDetailsOf', () => {
  it('reads the details of an IPC error', () => {
    expect(writeDetailsOf({ code: 'x', details: { indexName: 'a' } })).toEqual({ indexName: 'a' })
    expect(writeDetailsOf({ code: 'x' })).toBeUndefined()
    expect(writeDetailsOf('boom')).toBeUndefined()
  })
})
