import { describe, expect, it } from 'vitest'
import { QUERY_ERROR_CODES } from '../query/error-codes'
import { AGGREGATION_ERROR_CODES } from './error-codes'
import { STAGE_OPERATOR_NAMES, stageTemplate } from './operators'
import {
  formatPipelineJson,
  formatPipelineShell,
  hasWriteStage,
  parsePipeline,
  parsePipelineText,
  parseShellValue,
  parseStage,
  stageSummary
} from './pipeline'
import { buildAggregateShellCode } from './shell-code'

describe('parseShellValue', () => {
  it('parses documents, scalars and arrays', () => {
    expect(parseShellValue('{ a: 1 }')).toEqual({ ok: true, value: { a: 1 } })
    expect(parseShellValue('20')).toEqual({ ok: true, value: 20 })
    expect(parseShellValue('"total"')).toEqual({ ok: true, value: 'total' })
    expect(parseShellValue('["a", "b"] // trailing comment')).toEqual({
      ok: true,
      value: ['a', 'b']
    })
  })

  it('rejects empty text and extra values', () => {
    expect(parseShellValue('  ')).toMatchObject({
      ok: false,
      error: { code: AGGREGATION_ERROR_CODES.emptyStage }
    })
    expect(parseShellValue('1, other: 2')).toMatchObject({
      ok: false,
      error: { code: AGGREGATION_ERROR_CODES.extraValue }
    })
  })

  it('reports syntax errors at their position in the body', () => {
    const result = parseShellValue('{\n  a: 1,\n  b: ?\n}')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.code).toBe(QUERY_ERROR_CODES.syntax)
      expect(result.error.position).toEqual({ line: 3, column: 6 })
    }
  })

  it('never evaluates code', () => {
    expect(parseShellValue('process.exit(1)')).toMatchObject({ ok: false })
    expect(parseShellValue('"a".repeat(10)')).toMatchObject({ ok: false })
  })
})

describe('parseStage', () => {
  it('builds the stage document and keeps BSON types', () => {
    const result = parseStage({
      operator: '$match',
      body: '{ _id: ObjectId("65a1f7c6e1b2c3d4e5f60718") }'
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      const stage = result.value as { $match: { _id: { _bsontype: string } } }
      expect(stage.$match._id._bsontype).toBe('ObjectId')
    }
  })

  it('checks the operator name and the body shape', () => {
    expect(parseStage({ operator: 'match', body: '{}' })).toMatchObject({
      ok: false,
      error: { code: AGGREGATION_ERROR_CODES.invalidOperator }
    })
    expect(parseStage({ operator: '$limit', body: '"x"' })).toMatchObject({
      ok: false,
      error: { code: AGGREGATION_ERROR_CODES.expectedNumber }
    })
    expect(parseStage({ operator: '$limit', body: 'NumberLong(5)' }).ok).toBe(true)
    expect(parseStage({ operator: '$match', body: '[1]' })).toMatchObject({
      ok: false,
      error: { code: AGGREGATION_ERROR_CODES.expectedObject }
    })
    expect(parseStage({ operator: '$unset', body: '["a", 1]' })).toMatchObject({
      ok: false,
      error: { code: AGGREGATION_ERROR_CODES.expectedStringOrArray }
    })
    expect(parseStage({ operator: '$count', body: '"n"' }).ok).toBe(true)
    // Unknown operators are accepted with any body.
    expect(parseStage({ operator: '$search', body: '{ text: {} }' }).ok).toBe(true)
  })

  it('accepts every operator template', () => {
    for (const operator of STAGE_OPERATOR_NAMES) {
      expect(parseStage({ operator, body: stageTemplate(operator) }).ok, operator).toBe(true)
    }
  })
})

describe('parsePipeline', () => {
  it('parses the stages in order', () => {
    const result = parsePipeline([
      { operator: '$match', body: '{ a: 1 }' },
      { operator: '$limit', body: '5' }
    ])
    expect(result).toEqual({ ok: true, pipeline: [{ $match: { a: 1 } }, { $limit: 5 }] })
  })

  it('reports the first invalid stage and requires $out last', () => {
    expect(
      parsePipeline([
        { operator: '$match', body: '{}' },
        { operator: '$sort', body: '{' }
      ])
    ).toMatchObject({ ok: false, index: 1 })
    expect(
      parsePipeline([
        { operator: '$out', body: '"x"' },
        { operator: '$limit', body: '1' }
      ])
    ).toMatchObject({ ok: false, index: 0, error: { code: AGGREGATION_ERROR_CODES.writeNotLast } })
    expect(hasWriteStage([{ operator: '$merge', body: '"x"' }])).toBe(true)
    expect(hasWriteStage([{ operator: '$match', body: '{}' }])).toBe(false)
  })
})

describe('copy and paste', () => {
  const stages = [
    { operator: '$match', body: '{ day: ISODate("2026-12-01T00:00:00.000Z") }' },
    { operator: '$limit', body: '20' }
  ]

  it('prints shell syntax that reads back to the same stages', () => {
    const text = formatPipelineShell(stages)
    expect(text).toContain('$match: {')
    expect(text).toContain('ISODate("2026-12-01T00:00:00.000Z")')
    const back = parsePipelineText(text)
    expect(back.ok).toBe(true)
    if (back.ok) {
      expect(back.stages.map((s) => s.operator)).toEqual(['$match', '$limit'])
      expect(parsePipeline(back.stages)).toEqual(parsePipeline(stages))
    }
    expect(formatPipelineShell(stages, 0)).toBe(
      '[{ $match: { day: ISODate("2026-12-01T00:00:00.000Z") } }, { $limit: 20 }]'
    )
  })

  it('prints and reads Extended JSON', () => {
    const json = formatPipelineJson(stages)
    expect(json).not.toBeNull()
    expect(json).toContain('"$date"')
    const back = parsePipelineText(json ?? '')
    expect(back.ok).toBe(true)
    if (back.ok) expect(back.stages[0]?.body).toContain('ISODate("2026-12-01T00:00:00.000Z")')
    expect(formatPipelineJson([{ operator: '$match', body: '{' }])).toBeNull()
  })

  it('reads a single stage and rejects non-pipelines', () => {
    expect(parsePipelineText('{ $limit: 3 }')).toEqual({
      ok: true,
      stages: [{ operator: '$limit', body: '3' }]
    })
    expect(parsePipelineText('[{ a: 1 }]')).toMatchObject({
      ok: false,
      error: { code: AGGREGATION_ERROR_CODES.notAPipeline }
    })
    expect(parsePipelineText('[]')).toMatchObject({ ok: false })
  })

  it('keeps a stage that does not parse as typed', () => {
    const text = formatPipelineShell([{ operator: '$match', body: '{ a: ' }])
    expect(text).toContain('$match: { a:')
  })
})

describe('buildAggregateShellCode', () => {
  it('wraps the pipeline in an aggregate call', () => {
    const code = buildAggregateShellCode({ database: 'shop', collection: 'orders' }, [
      { operator: '$limit', body: '1' }
    ])
    expect(code).toBe(
      'db.getSiblingDB("shop").getCollection("orders").aggregate([\n  {\n    $limit: 1\n  }\n])'
    )
  })
})

describe('stageSummary', () => {
  it('flattens and shortens the body', () => {
    expect(stageSummary('{\n  a: 1\n}')).toBe('{ a: 1 }')
    expect(stageSummary('x'.repeat(100), 10)).toHaveLength(10)
  })
})
