import { describe, expect, it } from 'vitest'
import { DATABASE_ADMIN_ERROR_CODES as CODES } from '../types/database-admin'
import { QUERY_ERROR_CODES } from '../query/error-codes'
import { collectionNameError, databaseNameError } from './names'
import { parseShellPipeline } from './parse-pipeline'

describe('databaseNameError', () => {
  it('accepts ordinary names', () => {
    expect(databaseNameError('sales')).toBeNull()
    expect(databaseNameError('sales_2026-q4')).toBeNull()
    expect(databaseNameError('vendite€')).toBeNull()
  })

  it('refuses empty, forbidden characters and long names', () => {
    expect(databaseNameError('')).toBe(CODES.nameEmpty)
    for (const name of ['a.b', 'a b', 'a$b', 'a/b', 'a\\b', 'a"b', 'a*b', 'a<b', 'a:b', 'a\0b']) {
      expect(databaseNameError(name), name).toBe(CODES.nameInvalidChars)
    }
    expect(databaseNameError('x'.repeat(63))).toBeNull()
    expect(databaseNameError('x'.repeat(64))).toBe(CODES.nameTooLong)
    // Bytes, not characters: 32 × 2-byte characters = 64 bytes.
    expect(databaseNameError('é'.repeat(32))).toBe(CODES.nameTooLong)
  })
})

describe('collectionNameError', () => {
  it('accepts ordinary names, dots included', () => {
    expect(collectionNameError('db', 'orders')).toBeNull()
    expect(collectionNameError('db', 'fs.files')).toBeNull()
    expect(collectionNameError('db', 'a b')).toBeNull()
  })

  it('refuses empty, $, null, system. and long namespaces', () => {
    expect(collectionNameError('db', '')).toBe(CODES.nameEmpty)
    expect(collectionNameError('db', 'a$b')).toBe(CODES.nameInvalidChars)
    expect(collectionNameError('db', 'a\0b')).toBe(CODES.nameInvalidChars)
    expect(collectionNameError('db', 'system.users')).toBe(CODES.nameSystem)
    expect(collectionNameError('db', 'x'.repeat(252))).toBeNull()
    expect(collectionNameError('db', 'x'.repeat(253))).toBe(CODES.nameTooLong)
  })
})

describe('parseShellPipeline', () => {
  it('parses an array of stages in shell syntax', () => {
    const result = parseShellPipeline('[{ $match: { a: 1 } }, { $project: { _id: 0 } }]')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value).toEqual([{ $match: { a: 1 } }, { $project: { _id: 0 } }])
  })

  it('keeps BSON helpers and accepts comments and an empty text', () => {
    const result = parseShellPipeline(
      '[\n  { $match: { d: ISODate("2026-01-01T00:00:00Z") } } // x\n]'
    )
    expect(result.ok).toBe(true)
    expect(parseShellPipeline('  ')).toEqual({ ok: true, value: [] })
  })

  it('refuses documents, scalars and non-document stages', () => {
    expect(parseShellPipeline('{ $match: {} }')).toEqual({
      ok: false,
      error: { code: CODES.pipelineNotArray }
    })
    expect(parseShellPipeline('[1]')).toEqual({
      ok: false,
      error: { code: CODES.pipelineNotArray }
    })
  })

  it('reports errors at the position of the typed text', () => {
    const result = parseShellPipeline('[{ a: foo }]')
    expect(result).toEqual({
      ok: false,
      error: { code: QUERY_ERROR_CODES.unsupportedExpression, position: { line: 1, column: 7 } }
    })
    const second = parseShellPipeline('[\n  { a: bar }\n]')
    expect(second.ok === false && second.error.position).toEqual({ line: 2, column: 8 })
  })

  it('never runs code', () => {
    const result = parseShellPipeline('[{ a: (function () { return 1 })() }]')
    expect(result.ok).toBe(false)
  })
})
