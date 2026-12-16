import { describe, expect, it } from 'vitest'
import { buildAggregatePhpCode } from './php'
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

describe('buildAggregatePhpCode', () => {
  it('prints a complete program for a simple pipeline', () => {
    expect(buildAggregatePhpCode(target, simple, comments)).toBe(
      [
        '<?php',
        '',
        "require 'vendor/autoload.php';",
        '',
        'use MongoDB\\Client;',
        '',
        '// Replace with your connection string.',
        "$client = new Client('mongodb://localhost:27017');",
        "$collection = $client->selectCollection('shop', 'orders');",
        '',
        '$pipeline = [',
        "    ['$match' => ['status' => 'A']],",
        "    ['$group' => ['_id' => '$customer', 'total' => ['$sum' => '$amount']]],",
        "    ['$limit' => 5],",
        '];',
        '',
        '$cursor = $collection->aggregate($pipeline);',
        'foreach ($cursor as $document) {',
        '    var_dump($document);',
        '}',
        ''
      ].join('\n')
    )
  })

  it('keeps BSON types and imports their classes', () => {
    const program = buildAggregatePhpCode(target, typed, comments)
    for (const name of ['Decimal128', 'Int64', 'ObjectId', 'UTCDateTime']) {
      expect(program).toContain(`use MongoDB\\BSON\\${name};`)
    }
    expect(program).toContain("'_id' => new ObjectId('5f1d7f3e9b1e8b3a2c4d5e6f')")
    expect(program).toContain("'$gte' => new UTCDateTime(1704164645000)")
    expect(program).toContain("'big' => new Int64('9007199254740993')")
    expect(program).toContain("'price' => new Decimal128('1.5')")
  })

  it('casts an empty document body to an object', () => {
    const program = buildAggregatePhpCode(target, [stage('{ $match: {} }')], comments)
    expect(program).toContain("['$match' => (object) []],")
  })

  it('writes a comment in place of an invalid stage', () => {
    expect(buildAggregatePhpCode(target, withInvalid, comments)).toContain(
      [
        '$pipeline = [',
        "    ['$match' => ['status' => 'A']],",
        '    // Stage 2 ($group) has a syntax error.',
        "    ['$limit' => 5],",
        '];'
      ].join('\n')
    )
  })

  it('prints an empty pipeline', () => {
    expect(buildAggregatePhpCode(target, [], comments)).toContain('\n$pipeline = [];\n')
  })

  describe('options', () => {
    const plain = buildAggregatePhpCode(target, simple, comments)

    it('leaves the code unchanged without options to write', () => {
      expect(buildAggregatePhpCode(target, simple, comments, undefined)).toBe(plain)
      expect(buildAggregatePhpCode(target, simple, comments, noOptions)).toBe(plain)
    })

    it('writes allowDiskUse alone', () => {
      expect(buildAggregatePhpCode(target, simple, comments, diskOnly)).toContain(
        [
          "$options = ['allowDiskUse' => true];",
          '',
          '$cursor = $collection->aggregate($pipeline, $options);'
        ].join('\n')
      )
    })

    it('writes every option with its BSON types', () => {
      const program = buildAggregatePhpCode(target, simple, comments, allOptions)
      expect(program).toContain('use MongoDB\\BSON\\UTCDateTime;')
      expect(program).toContain(
        [
          '$options = [',
          "    'allowDiskUse' => true,",
          "    'collation' => ['locale' => 'en', 'strength' => 2],",
          "    'hint' => 'status_1',",
          "    'let' => [",
          "        'since' => new UTCDateTime(1704164645000) /* 2024-01-02T03:04:05.000Z */,",
          '    ],',
          "    'bypassDocumentValidation' => true,",
          '];'
        ].join('\n')
      )
      expect(buildAggregatePhpCode(target, simple, comments, hintDocument)).toContain(
        "    'hint' => ['status' => 1, 'at' => -1],"
      )
    })
  })
})
