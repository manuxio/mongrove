import { describe, expect, it } from 'vitest'
import { buildAggregateCppCode } from './cpp'
import {
  allOptions,
  comments,
  diskOnly,
  hintDocument,
  noOptions,
  simple,
  stage,
  target,
  typed,
  withInvalid
} from './test-helpers'

describe('buildAggregateCppCode', () => {
  it('appends one stage per statement and runs the pipeline', () => {
    const program = buildAggregateCppCode(target, simple, comments)
    expect(program).toContain(
      [
        '    mongocxx::pipeline pipeline{};',
        '    pipeline.append_stage(make_document(',
        '        kvp("$match", make_document(kvp("status", "A")))',
        '    ));',
        '    pipeline.append_stage(make_document(',
        '        kvp("$group", make_document(',
        '            kvp("_id", "$customer"),',
        '            kvp("total", make_document(kvp("$sum", "$amount")))',
        '        ))',
        '    ));',
        '    pipeline.append_stage(make_document(kvp("$limit", 5)));',
        '',
        '    for (auto&& document : collection.aggregate(pipeline)) {'
      ].join('\n')
    )
    expect(program).toContain('#include <mongocxx/pipeline.hpp>')
    expect(program).toContain('    // Replace with your connection string.')
  })

  it('keeps BSON types and includes their headers', () => {
    const program = buildAggregateCppCode(target, typed, comments)
    for (const header of [
      'chrono',
      'bsoncxx/decimal128.hpp',
      'bsoncxx/oid.hpp',
      'bsoncxx/types.hpp'
    ]) {
      expect(program).toContain(`#include <${header}>`)
    }
    expect(program).toContain('kvp("_id", bsoncxx::oid{"5f1d7f3e9b1e8b3a2c4d5e6f"})')
    expect(program).toContain(
      'kvp("$gte", bsoncxx::types::b_date{std::chrono::milliseconds{1704164645000}}'
    )
    expect(program).toContain('kvp("big", bsoncxx::types::b_int64{9007199254740993})')
    expect(program).toContain(
      'kvp("price", bsoncxx::types::b_decimal128{bsoncxx::decimal128{"1.5"}})'
    )
  })

  it('declares binary bytes right before the stage that uses them', () => {
    const program = buildAggregateCppCode(
      target,
      [stage('{ $limit: 1 }'), stage('{ $match: { b: BinData(0, "AQI=") } }')],
      comments
    )
    expect(program).toContain(
      [
        '    pipeline.append_stage(make_document(kvp("$limit", 1)));',
        '    const std::uint8_t binary_1[] = {0x01, 0x02};',
        '    pipeline.append_stage('
      ].join('\n')
    )
  })

  it('writes a comment in place of an invalid stage', () => {
    expect(buildAggregateCppCode(target, withInvalid, comments)).toContain(
      [
        '        kvp("$match", make_document(kvp("status", "A")))',
        '    ));',
        '    // Stage 2 ($group) has a syntax error.',
        '    pipeline.append_stage(make_document(kvp("$limit", 5)));'
      ].join('\n')
    )
  })

  it('prints an empty pipeline', () => {
    const program = buildAggregateCppCode(target, [], comments)
    expect(program).toContain('    mongocxx::pipeline pipeline{};\n\n    for (auto&& document')
    expect(program).not.toContain('append_stage')
  })

  describe('options', () => {
    const plain = buildAggregateCppCode(target, simple, comments)

    it('leaves the code unchanged without options to write', () => {
      expect(buildAggregateCppCode(target, simple, comments, undefined)).toBe(plain)
      expect(buildAggregateCppCode(target, simple, comments, noOptions)).toBe(plain)
    })

    it('writes allowDiskUse alone', () => {
      const program = buildAggregateCppCode(target, simple, comments, diskOnly)
      expect(program).toContain('#include <mongocxx/options/aggregate.hpp>')
      expect(program).not.toContain('mongocxx/hint.hpp')
      expect(program).toContain(
        [
          '    mongocxx::options::aggregate opts{};',
          '    opts.allow_disk_use(true);',
          '',
          '    for (auto&& document : collection.aggregate(pipeline, opts)) {'
        ].join('\n')
      )
    })

    it('writes every option with its BSON types', () => {
      const program = buildAggregateCppCode(target, simple, comments, allOptions)
      expect(program).toContain('#include <chrono>')
      expect(program).toContain('#include <mongocxx/hint.hpp>')
      expect(program).toContain(
        [
          '    mongocxx::options::aggregate opts{};',
          '    opts.allow_disk_use(true);',
          '    opts.collation(make_document(kvp("locale", "en"), kvp("strength", 2)));',
          '    opts.hint(mongocxx::hint{"status_1"});',
          '    opts.let(make_document(',
          '        kvp("since", bsoncxx::types::b_date{std::chrono::milliseconds{1704164645000}} /* 2024-01-02T03:04:05.000Z */)',
          '    ));',
          '    opts.bypass_document_validation(true);'
        ].join('\n')
      )
      expect(buildAggregateCppCode(target, simple, comments, hintDocument)).toContain(
        '    opts.hint(mongocxx::hint{make_document(kvp("status", 1), kvp("at", -1))});'
      )
    })
  })
})
