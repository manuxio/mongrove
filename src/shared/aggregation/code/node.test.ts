import { describe, expect, it } from 'vitest'
import { buildAggregateNodeCode } from './node'
import {
  allOptions,
  comments,
  diskOnly,
  hintDocument,
  noOptions,
  simple,
  target,
  typed,
  withInvalid
} from './test-helpers'

describe('buildAggregateNodeCode', () => {
  it('prints a complete program for a simple pipeline', () => {
    expect(buildAggregateNodeCode(target, simple, comments)).toBe(
      [
        "import { MongoClient } from 'mongodb'",
        '',
        '// Replace with your connection string.',
        "const client = new MongoClient('mongodb://localhost:27017')",
        '',
        'try {',
        "  const collection = client.db('shop').collection('orders')",
        '  const pipeline = [',
        "    { $match: { status: 'A' } },",
        "    { $group: { _id: '$customer', total: { $sum: '$amount' } } },",
        '    { $limit: 5 }',
        '  ]',
        '  const documents = await collection.aggregate(pipeline).toArray()',
        '  console.log(documents)',
        '} finally {',
        '  await client.close()',
        '}',
        ''
      ].join('\n')
    )
  })

  it('keeps BSON types and imports their classes', () => {
    const program = buildAggregateNodeCode(target, typed, comments)
    expect(program).toContain("import { MongoClient, Decimal128, Long, ObjectId } from 'mongodb'")
    expect(program).toContain("_id: new ObjectId('5f1d7f3e9b1e8b3a2c4d5e6f')")
    expect(program).toContain("at: { $gte: new Date('2024-01-02T03:04:05.000Z') }")
    expect(program).toContain("big: Long.fromString('9007199254740993')")
    expect(program).toContain("price: Decimal128.fromString('1.5')")
  })

  it('writes a comment in place of an invalid stage', () => {
    expect(buildAggregateNodeCode(target, withInvalid, comments)).toContain(
      [
        '  const pipeline = [',
        "    { $match: { status: 'A' } },",
        '    // Stage 2 ($group) has a syntax error.',
        '    { $limit: 5 }',
        '  ]'
      ].join('\n')
    )
  })

  it('prints an empty pipeline', () => {
    expect(buildAggregateNodeCode(target, [], comments)).toContain('  const pipeline = []\n')
  })

  describe('options', () => {
    const plain = buildAggregateNodeCode(target, simple, comments)

    it('leaves the code unchanged without options to write', () => {
      expect(buildAggregateNodeCode(target, simple, comments, undefined)).toBe(plain)
      expect(buildAggregateNodeCode(target, simple, comments, noOptions)).toBe(plain)
    })

    it('writes allowDiskUse alone', () => {
      expect(buildAggregateNodeCode(target, simple, comments, diskOnly)).toContain(
        [
          '  const options = { allowDiskUse: true }',
          '  const documents = await collection.aggregate(pipeline, options).toArray()'
        ].join('\n')
      )
    })

    it('writes every option with its BSON types', () => {
      expect(buildAggregateNodeCode(target, simple, comments, allOptions)).toContain(
        [
          '  const options = {',
          '    allowDiskUse: true,',
          "    collation: { locale: 'en', strength: 2 },",
          "    hint: 'status_1',",
          "    let: { since: new Date('2024-01-02T03:04:05.000Z') },",
          '    bypassDocumentValidation: true',
          '  }'
        ].join('\n')
      )
      expect(buildAggregateNodeCode(target, simple, comments, hintDocument)).toContain(
        '    hint: { status: 1, at: -1 },'
      )
    })
  })
})
