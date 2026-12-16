import { describe, expect, it } from 'vitest'
import { QUERY_ERROR_CODES } from '../query/error-codes'
import { BULK_ERROR_CODES } from '../types/bulk'
import { parseUpdateText } from './parse-update'

describe('parseUpdateText', () => {
  it('reads an update document with operators', () => {
    const result = parseUpdateText('{ $set: { a: NumberLong(5) }, $unset: { b: "" } }')
    expect(result.ok && result.update.kind).toBe('operators')
    expect(result.ok && Object.keys(result.update.value)).toEqual(['$set', '$unset'])
  })

  it('reads an update pipeline', () => {
    const result = parseUpdateText('[{ $set: { a: "$b" } }, { $unset: "c" }]')
    expect(result.ok && result.update).toEqual({
      kind: 'pipeline',
      value: [{ $set: { a: '$b' } }, { $unset: 'c' }]
    })
  })

  it('rejects empty, replacement, scalar and writing-stage updates', () => {
    const cases: [string, string][] = [
      ['  ', BULK_ERROR_CODES.updateRequired],
      ['{}', BULK_ERROR_CODES.updateRequired],
      ['[]', BULK_ERROR_CODES.updateRequired],
      ['{ a: 1 }', BULK_ERROR_CODES.updateNeedsOperators],
      ['{ $set: { a: 1 }, b: 2 }', BULK_ERROR_CODES.updateNeedsOperators],
      ['"text"', BULK_ERROR_CODES.updateNotDocumentOrPipeline],
      ['[{ $out: "x" }]', BULK_ERROR_CODES.pipelineStage],
      ['[{ $merge: { into: "x" } }]', BULK_ERROR_CODES.pipelineStage],
      ['[{ $set: {}, $unset: "a" }]', BULK_ERROR_CODES.pipelineStage],
      ['[1]', BULK_ERROR_CODES.pipelineStage]
    ]
    for (const [text, code] of cases) {
      const result = parseUpdateText(text)
      expect(result.ok ? null : result.error.code, text).toBe(code)
    }
  })

  it('never evaluates code and reports positions in the user text', () => {
    const call = parseUpdateText('{ $set: { a: process.exit() } }')
    expect(call.ok ? null : call.error.code).toBe(QUERY_ERROR_CODES.unsupportedExpression)
    const syntax = parseUpdateText('{\n  $set: { a: }\n}')
    expect(syntax.ok ? null : syntax.error).toEqual({
      code: QUERY_ERROR_CODES.syntax,
      position: { line: 2, column: 14 }
    })
  })

  it('does not let the text escape the wrapper', () => {
    const result = parseUpdateText('1}, {x: 2')
    expect(result.ok).toBe(false)
  })
})
