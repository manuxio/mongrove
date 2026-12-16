import { describe, expect, it } from 'vitest'
import { buildAggregateCCode } from './c'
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

describe('buildAggregateCCode', () => {
  it('builds the pipeline with BCON and runs it with mongoc_collection_aggregate', () => {
    const program = buildAggregateCCode(target, simple, comments)
    expect(program).toContain(
      [
        '    bson_t *pipeline = BCON_NEW(',
        '        "pipeline", "[",',
        '            "{", "$match", "{", "status", BCON_UTF8("A"), "}", "}",',
        '            "{",',
        '                "$group", "{",',
        '                    "_id", BCON_UTF8("$customer"),',
        '                    "total", "{", "$sum", BCON_UTF8("$amount"), "}",',
        '                "}",',
        '            "}",',
        '            "{", "$limit", BCON_INT32(5), "}",',
        '        "]");'
      ].join('\n')
    )
    expect(program).toContain(
      'mongoc_collection_aggregate(collection, MONGOC_QUERY_NONE, pipeline, NULL, NULL);'
    )
    expect(program).toContain('    // Replace with your connection string.')
    expect(program).toContain('    bson_destroy(pipeline);')
  })

  it('keeps BSON types, declaring the variables they need first', () => {
    const program = buildAggregateCCode(target, typed, comments)
    expect(program).toContain(
      [
        '    bson_oid_t oid_1;',
        '    bson_oid_init_from_string(&oid_1, "5f1d7f3e9b1e8b3a2c4d5e6f");',
        '    bson_decimal128_t decimal_1;',
        '    bson_decimal128_from_string("1.5", &decimal_1);',
        '    bson_t *pipeline = BCON_NEW('
      ].join('\n')
    )
    expect(program).toContain('"_id", BCON_OID(&oid_1),')
    expect(program).toContain('"$gte", BCON_DATE_TIME(1704164645000)')
    expect(program).toContain('"big", BCON_INT64(9007199254740993),')
    expect(program).toContain('"price", BCON_DECIMAL128(&decimal_1),')
  })

  it('writes a comment in place of an invalid stage', () => {
    expect(buildAggregateCCode(target, withInvalid, comments)).toContain(
      [
        '        "pipeline", "[",',
        '            "{", "$match", "{", "status", BCON_UTF8("A"), "}", "}",',
        '            // Stage 2 ($group) has a syntax error.',
        '            "{", "$limit", BCON_INT32(5), "}",',
        '        "]");'
      ].join('\n')
    )
  })

  it('prints an empty pipeline', () => {
    expect(buildAggregateCCode(target, [], comments)).toContain(
      '    bson_t *pipeline = BCON_NEW("pipeline", "[", "]");'
    )
  })

  describe('options', () => {
    const plain = buildAggregateCCode(target, simple, comments)

    it('leaves the code unchanged without options to write', () => {
      expect(buildAggregateCCode(target, simple, comments, undefined)).toBe(plain)
      expect(buildAggregateCCode(target, simple, comments, noOptions)).toBe(plain)
    })

    it('writes allowDiskUse alone in opts and destroys it', () => {
      const program = buildAggregateCCode(target, simple, comments, diskOnly)
      expect(program).toContain(
        [
          '    bson_t *opts = BCON_NEW(',
          '        "allowDiskUse", BCON_BOOL(true));',
          '',
          '    mongoc_cursor_t *cursor =',
          '        mongoc_collection_aggregate(collection, MONGOC_QUERY_NONE, pipeline, opts, NULL);'
        ].join('\n')
      )
      expect(program).toContain('    bson_destroy(opts);\n    bson_destroy(pipeline);')
    })

    it('writes every option with its BSON types', () => {
      expect(buildAggregateCCode(target, simple, comments, allOptions)).toContain(
        [
          '    bson_t *opts = BCON_NEW(',
          '        "allowDiskUse", BCON_BOOL(true),',
          '        "collation", "{",',
          '            "locale", BCON_UTF8("en"),',
          '            "strength", BCON_INT32(2),',
          '        "}",',
          '        "hint", BCON_UTF8("status_1"),',
          '        "let", "{",',
          '            "since", BCON_DATE_TIME(1704164645000) /* 2024-01-02T03:04:05.000Z */,',
          '        "}",',
          '        "bypassDocumentValidation", BCON_BOOL(true));'
        ].join('\n')
      )
      expect(buildAggregateCCode(target, simple, comments, hintDocument)).toContain(
        '        "hint", "{", "status", BCON_INT32(1), "at", BCON_INT32(-1), "}",'
      )
    })
  })
})
