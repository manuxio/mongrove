import { describe, expect, it } from 'vitest'
import { buildAggregateCSharpCode } from './csharp'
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

describe('buildAggregateCSharpCode', () => {
  it('prints a complete program for a simple pipeline', () => {
    expect(buildAggregateCSharpCode(target, simple, comments)).toBe(
      [
        'using System;',
        'using MongoDB.Bson;',
        'using MongoDB.Driver;',
        '',
        '// Replace with your connection string.',
        'var client = new MongoClient("mongodb://localhost:27017");',
        'var collection = client.GetDatabase("shop")',
        '    .GetCollection<BsonDocument>("orders");',
        '',
        'var pipeline = new BsonDocument[]',
        '{',
        '    new BsonDocument { { "$match", new BsonDocument { { "status", "A" } } } },',
        '    new BsonDocument {',
        '        { "$group", new BsonDocument {',
        '            { "_id", "$customer" },',
        '            { "total", new BsonDocument { { "$sum", "$amount" } } },',
        '        } },',
        '    },',
        '    new BsonDocument { { "$limit", 5 } },',
        '};',
        '',
        'var documents = collection.Aggregate<BsonDocument>(pipeline).ToList();',
        'foreach (var document in documents)',
        '{',
        '    Console.WriteLine(document);',
        '}',
        ''
      ].join('\n')
    )
  })

  it('keeps BSON types', () => {
    const program = buildAggregateCSharpCode(target, typed, comments)
    expect(program).toContain('{ "_id", ObjectId.Parse("5f1d7f3e9b1e8b3a2c4d5e6f") }')
    expect(program).toContain(
      '{ "$gte", new BsonDateTime(new DateTime(2024, 1, 2, 3, 4, 5, DateTimeKind.Utc)) }'
    )
    expect(program).toContain('{ "big", new BsonInt64(9007199254740993) }')
    expect(program).toContain('{ "price", new BsonDecimal128(Decimal128.Parse("1.5")) }')
  })

  it('writes a comment in place of an invalid stage', () => {
    expect(buildAggregateCSharpCode(target, withInvalid, comments)).toContain(
      [
        '{',
        '    new BsonDocument { { "$match", new BsonDocument { { "status", "A" } } } },',
        '    // Stage 2 ($group) has a syntax error.',
        '    new BsonDocument { { "$limit", 5 } },',
        '};'
      ].join('\n')
    )
  })

  it('prints an empty pipeline', () => {
    expect(buildAggregateCSharpCode(target, [], comments)).toContain(
      'var pipeline = Array.Empty<BsonDocument>();'
    )
  })

  describe('options', () => {
    const plain = buildAggregateCSharpCode(target, simple, comments)

    it('leaves the code unchanged without options to write', () => {
      expect(buildAggregateCSharpCode(target, simple, comments, undefined)).toBe(plain)
      expect(buildAggregateCSharpCode(target, simple, comments, noOptions)).toBe(plain)
    })

    it('writes allowDiskUse alone', () => {
      expect(buildAggregateCSharpCode(target, simple, comments, diskOnly)).toContain(
        [
          'var options = new AggregateOptions { AllowDiskUse = true };',
          '',
          'var documents = collection.Aggregate<BsonDocument>(pipeline, options).ToList();'
        ].join('\n')
      )
    })

    it('writes every option with its BSON types', () => {
      expect(buildAggregateCSharpCode(target, simple, comments, allOptions)).toContain(
        [
          'var options = new AggregateOptions {',
          '    AllowDiskUse = true,',
          '    Collation = Collation.FromBsonDocument(new BsonDocument {',
          '        { "locale", "en" },',
          '        { "strength", 2 },',
          '    }),',
          '    Hint = new BsonString("status_1"),',
          '    Let = new BsonDocument {',
          '        { "since", new BsonDateTime(new DateTime(2024, 1, 2, 3, 4, 5, DateTimeKind.Utc)) },',
          '    },',
          '    BypassDocumentValidation = true,',
          '};'
        ].join('\n')
      )
      expect(buildAggregateCSharpCode(target, simple, comments, hintDocument)).toContain(
        '    Hint = new BsonDocument { { "status", 1 }, { "at", -1 } },'
      )
    })
  })
})
