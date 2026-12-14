import { EJSON } from 'bson'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QUERY_ERROR_CODES } from './error-codes'
import { parseShellField } from './parse-shell'

/** Parses and returns the value as relaxed=false EJSON, which is independent of bson copies. */
function ejson(text: string): unknown {
  const result = parseShellField(text, 'filter')
  if (!result.ok) throw new Error(`parse failed: ${JSON.stringify(result.error)}`)
  return EJSON.serialize(result.value, { relaxed: false })
}

function errorOf(text: string): { code: string; position?: { line: number; column: number } } {
  const result = parseShellField(text, 'filter')
  if (result.ok) throw new Error(`expected an error for ${text}`)
  return result.error
}

describe('parseShellField: accepted syntax', () => {
  it('returns {} for empty and whitespace-only text', () => {
    for (const text of ['', '   ', '\n\t ']) {
      expect(parseShellField(text, 'filter')).toEqual({ ok: true, value: {} })
      expect(parseShellField(text, 'projection')).toEqual({ ok: true, value: {} })
      expect(parseShellField(text, 'sort')).toEqual({ ok: true, value: {} })
    }
  })

  it('accepts unquoted keys, single quotes, trailing commas, operators and comments', () => {
    expect(ejson(`{ name: 'Ann', "a.b": 1, $or: [{ x: { $gt: 2.5 } }, { y: true },], }`)).toEqual({
      name: 'Ann',
      'a.b': { $numberInt: '1' },
      $or: [{ x: { $gt: { $numberDouble: '2.5' } } }, { y: true }]
    })
    expect(ejson('{ a: 1 // trailing comment\n, /* inline */ b: null }')).toEqual({
      a: { $numberInt: '1' },
      b: null
    })
    expect(ejson('{ a: -1, b: NaN, c: Infinity, d: undefined }')).toEqual({
      a: { $numberInt: '-1' },
      b: { $numberDouble: 'NaN' },
      c: { $numberDouble: 'Infinity' },
      d: null
    })
  })

  it('builds BSON values from shell helpers', () => {
    const value = ejson(`{
      id: ObjectId("5f1d7f3e9b1e8a3d4c2b1a09"),
      at: ISODate("2024-03-01T10:00:00Z"),
      d: new Date("2024-03-01T10:00:00.000Z"),
      n: NumberLong("9007199254740993"),
      i: NumberInt(7),
      dec: NumberDecimal("12.50"),
      dbl: Double(5),
      ts: Timestamp({ t: 10, i: 2 }),
      lo: MinKey(), hi: MaxKey(),
      u: UUID("0e1c4b6a-3c9f-4d2e-8f1a-2b3c4d5e6f70"),
      bin: BinData(0, "AQID"),
      re: /^ab+c$/i
    }`)
    expect(value).toEqual({
      id: { $oid: '5f1d7f3e9b1e8a3d4c2b1a09' },
      at: { $date: { $numberLong: '1709287200000' } },
      d: { $date: { $numberLong: '1709287200000' } },
      n: { $numberLong: '9007199254740993' },
      i: { $numberInt: '7' },
      dec: { $numberDecimal: '12.50' },
      dbl: { $numberDouble: '5.0' },
      ts: { $timestamp: { t: 10, i: 2 } },
      lo: { $minKey: 1 },
      hi: { $maxKey: 1 },
      u: { $binary: { base64: 'DhxLajyfTS6PGis8TV5vcA==', subType: '04' } },
      bin: { $binary: { base64: 'AQID', subType: '00' } },
      re: { $regularExpression: { pattern: '^ab+c$', options: 'i' } }
    })
  })

  it('keeps function values as source text, without running them', () => {
    const spy = vi.fn()
    ;(globalThis as Record<string, unknown>).__mongroveSpy = spy
    const result = parseShellField(
      '{ $where: function () { globalThis.__mongroveSpy(); return true } }',
      'filter'
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(typeof (result.value as { $where: unknown }).$where).toBe('string')
    }
    expect(spy).not.toHaveBeenCalled()
    delete (globalThis as Record<string, unknown>).__mongroveSpy
  })

  it('decodes UUID and BinData itself (the library uses Node Buffer, absent in the renderer)', () => {
    const from = vi.spyOn(Buffer, 'from')
    try {
      expect(
        ejson('{ u: UUID("0e1c4b6a3c9f4d2e8f1a2b3c4d5e6f70"), b: BinData(5, "AQID") }')
      ).toEqual({
        u: { $binary: { base64: 'DhxLajyfTS6PGis8TV5vcA==', subType: '04' } },
        b: { $binary: { base64: 'AQID', subType: '05' } }
      })
      for (const call of from.mock.calls) {
        expect((call as unknown[])[1], 'Buffer.from with an encoding').toBeUndefined()
      }
    } finally {
      from.mockRestore()
    }
  })
})

describe('parseShellField: errors', () => {
  afterEach(() => vi.restoreAllMocks())

  it('reports syntax errors with the position in the original text', () => {
    expect(errorOf('{ a: 1,, }')).toEqual({
      code: QUERY_ERROR_CODES.syntax,
      position: { line: 1, column: 8 }
    })
    expect(errorOf('{\n  a: 1\n  b: 2\n}')).toEqual({
      code: QUERY_ERROR_CODES.syntax,
      position: { line: 3, column: 3 }
    })
  })

  it('reports an unclosed object at the end of the text', () => {
    expect(errorOf('{ a: 1')).toEqual({
      code: QUERY_ERROR_CODES.syntax,
      position: { line: 1, column: 7 }
    })
    expect(errorOf('{ a: "x\n}').code).toBe(QUERY_ERROR_CODES.syntax)
  })

  it('rejects object spread (ES2018) as a syntax error', () => {
    expect(errorOf('{ ...other }').code).toBe(QUERY_ERROR_CODES.syntax)
  })

  it('rejects non-objects', () => {
    for (const text of ['[1, 2]', '42', '"text"', 'ObjectId("5f1d7f3e9b1e8a3d4c2b1a09")', 'null']) {
      expect(errorOf(text).code, text).toBe(QUERY_ERROR_CODES.notAnObject)
    }
  })

  it('rejects code with the position of the offending node, without executing it', () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    const cases: Array<[string, { line: number; column: number }]> = [
      ['{ a: process.exit() }', { line: 1, column: 6 }],
      ['process.exit(1)', { line: 1, column: 1 }],
      ['{ a: this.constructor }', { line: 1, column: 6 }],
      ['{ a: (function () { return 1 })() }', { line: 1, column: 6 }],
      ['{ a: (() => process.exit())() }', { line: 1, column: 6 }],
      ['{ a: require("child_process") }', { line: 1, column: 6 }],
      ['{\n  ok: 1,\n  bad: eval("1")\n}', { line: 3, column: 8 }],
      ['{ a: x }', { line: 1, column: 6 }],
      ['{ a }', { line: 1, column: 3 }],
      ['{ [key]: 1 }', { line: 1, column: 3 }],
      ['{ a: `template` }', { line: 1, column: 6 }],
      ['{ a: "x".constructor("y") }', { line: 1, column: 6 }],
      ['{ a: Date.now() }', { line: 1, column: 6 }],
      ['{ a: new Function("return 1") }', { line: 1, column: 6 }],
      ['{ a: 1 }); process.exit(1); ({ b: 2 }', { line: 1, column: 12 }],
      ['{ a: typeof x }', { line: 1, column: 6 }],
      ['{ get a() { return 1 } }', { line: 1, column: 3 }],
      ['{ a: b = 1 }', { line: 1, column: 6 }]
    ]
    for (const [text, position] of cases) {
      expect(errorOf(text), text).toEqual({
        code: QUERY_ERROR_CODES.unsupportedExpression,
        position
      })
    }
    expect(exit).not.toHaveBeenCalled()
  })

  it('reports invalid helper values with their position', () => {
    expect(errorOf('{ a: 1,\n  id: ObjectId("xyz") }')).toEqual({
      code: QUERY_ERROR_CODES.invalidValue,
      position: { line: 2, column: 7 }
    })
    expect(errorOf('{ d: ISODate("not a date") }')).toEqual({
      code: QUERY_ERROR_CODES.invalidValue,
      position: { line: 1, column: 6 }
    })
    expect(errorOf('{ u: UUID("1234") }')).toEqual({
      code: QUERY_ERROR_CODES.invalidValue,
      position: { line: 1, column: 6 }
    })
    expect(errorOf('{ b: BinData(0, "@@@") }').code).toBe(QUERY_ERROR_CODES.invalidValue)
    expect(errorOf('{ n: NumberDecimal("abc") }').code).toBe(QUERY_ERROR_CODES.invalidValue)
  })
})
