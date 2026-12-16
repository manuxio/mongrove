import { describe, expect, it } from 'vitest'
import { buildAggregatePythonCode } from './python'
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

describe('buildAggregatePythonCode', () => {
  it('prints a complete program for a simple pipeline', () => {
    expect(buildAggregatePythonCode(target, simple, comments)).toBe(
      [
        'from pymongo import MongoClient',
        '',
        '# Replace with your connection string.',
        'client = MongoClient("mongodb://localhost:27017")',
        'collection = client["shop"]["orders"]',
        '',
        'pipeline = [',
        '    {"$match": {"status": "A"}},',
        '    {"$group": {"_id": "$customer", "total": {"$sum": "$amount"}}},',
        '    {"$limit": 5},',
        ']',
        '',
        'for document in collection.aggregate(pipeline):',
        '    print(document)',
        '',
        'client.close()',
        ''
      ].join('\n')
    )
  })

  it('keeps BSON types and imports them', () => {
    const program = buildAggregatePythonCode(target, typed, comments)
    expect(program).toContain('from datetime import datetime, timezone')
    expect(program).toContain('from bson import Decimal128, Int64, ObjectId')
    expect(program).toContain('"_id": ObjectId("5f1d7f3e9b1e8b3a2c4d5e6f")')
    expect(program).toContain('"$gte": datetime(2024, 1, 2, 3, 4, 5, tzinfo=timezone.utc)')
    expect(program).toContain('"big": Int64(9007199254740993)')
    expect(program).toContain('"price": Decimal128("1.5")')
  })

  it('writes a comment in place of an invalid stage', () => {
    expect(buildAggregatePythonCode(target, withInvalid, comments)).toContain(
      [
        'pipeline = [',
        '    {"$match": {"status": "A"}},',
        '    # Stage 2 ($group) has a syntax error.',
        '    {"$limit": 5},',
        ']'
      ].join('\n')
    )
  })

  it('prints an empty pipeline', () => {
    expect(buildAggregatePythonCode(target, [], comments)).toContain('\npipeline = []\n')
  })

  describe('options', () => {
    const plain = buildAggregatePythonCode(target, simple, comments)

    it('leaves the code unchanged without options to write', () => {
      expect(buildAggregatePythonCode(target, simple, comments, undefined)).toBe(plain)
      expect(buildAggregatePythonCode(target, simple, comments, noOptions)).toBe(plain)
    })

    it('writes allowDiskUse alone as a keyword argument', () => {
      expect(buildAggregatePythonCode(target, simple, comments, diskOnly)).toContain(
        'for document in collection.aggregate(pipeline, allowDiskUse=True):\n'
      )
    })

    it('writes every option with its BSON types', () => {
      const program = buildAggregatePythonCode(target, simple, comments, allOptions)
      expect(program).toContain('from datetime import datetime, timezone')
      expect(program).toContain(
        [
          'for document in collection.aggregate(',
          '    pipeline,',
          '    allowDiskUse=True,',
          '    collation={"locale": "en", "strength": 2},',
          '    hint="status_1",',
          '    let={"since": datetime(2024, 1, 2, 3, 4, 5, tzinfo=timezone.utc)},',
          '    bypassDocumentValidation=True,',
          '):',
          '    print(document)'
        ].join('\n')
      )
    })

    it('writes a key-pattern hint as a list of (key, direction)', () => {
      expect(buildAggregatePythonCode(target, simple, comments, hintDocument)).toContain(
        '    hint=[("status", 1), ("at", -1)],'
      )
    })
  })
})
