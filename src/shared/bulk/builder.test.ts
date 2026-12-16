import { Decimal128, Double, Int32, Long, ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import {
  BUILDER_ERRORS,
  NOT_REPRESENTABLE,
  bulkShellCode,
  compileChanges,
  emptyCase,
  emptyCompute,
  newRow,
  rowsFromUpdate,
  valueOf,
  type ChangeRow,
  type ComputeSpec,
  type ValueType
} from './builder'
import { formatShellValue } from '../query/shell-format'
import { parseUpdateText } from './parse-update'

function parseValue(text: string): unknown {
  const parsed = parseUpdateText(text)
  if (!parsed.ok) throw new Error(parsed.error.code)
  return parsed.update.value
}

let ids = 0
const nextId = (): string => `r${++ids}`

function row(
  op: ChangeRow['op'],
  field: string,
  patch: Partial<Omit<ChangeRow, 'compute'>> & { compute?: Partial<ComputeSpec> } = {}
): ChangeRow {
  const base = newRow(nextId(), op, field)
  const { compute, ...rest } = patch
  return { ...base, ...rest, compute: { ...base.compute, ...(compute ?? {}) } }
}

const v = (type: ValueType, text: string): { type: ValueType; text: string } => ({ type, text })

/** Compiles and returns the update value (fails the test on issues). */
function compiled(rows: ChangeRow[]): { kind: string; value: unknown } {
  const result = compileChanges(rows)
  if (!result.ok) throw new Error(JSON.stringify(result.issues))
  return { kind: result.update.kind, value: result.update.value }
}

/** The expression a single compute row compiles to (inside the `$set` stage). */
function expressionOf(field: string, compute: Partial<ComputeSpec>): unknown {
  const { kind, value } = compiled([row('compute', field, { compute })])
  expect(kind).toBe('pipeline')
  const [stage] = value as Record<string, Record<string, unknown>>[]
  return stage?.['$set']?.[field]
}

describe('compileChanges: plain operators → update document', () => {
  const cases: [string, ChangeRow, Record<string, unknown>][] = [
    [
      'set string',
      row('set', 'status', { value: v('string', 'paid') }),
      { $set: { status: 'paid' } }
    ],
    ['set int32', row('set', 'n', { value: v('int32', '5') }), { $set: { n: new Int32(5) } }],
    [
      'set int64',
      row('set', 'n', { value: v('int64', '9007199254740993') }),
      { $set: { n: Long.fromString('9007199254740993') } }
    ],
    [
      'set double',
      row('set', 'n', { value: v('double', '1.5') }),
      { $set: { n: new Double(1.5) } }
    ],
    [
      'set decimal',
      row('set', 'n', { value: v('decimal128', '0.10') }),
      { $set: { n: Decimal128.fromString('0.10') } }
    ],
    ['set boolean', row('set', 'b', { value: v('boolean', 'true') }), { $set: { b: true } }],
    [
      'set date',
      row('set', 'd', { value: v('date', '2026-12-16T10:00:00.000Z') }),
      { $set: { d: new Date('2026-12-16T10:00:00.000Z') } }
    ],
    [
      'set objectId',
      row('set', 'o', { value: v('objectId', '6b22e098bc6122ba495757f6') }),
      { $set: { o: new ObjectId('6b22e098bc6122ba495757f6') } }
    ],
    ['set null', row('set', 'x', { value: v('null', '') }), { $set: { x: null } }],
    [
      'set shell value (EJSON / document)',
      row('set', 'address', { value: v('shell', '{ city: "Rome", zip: 100 }') }),
      { $set: { address: { city: 'Rome', zip: 100 } } }
    ],
    ['inc', row('inc', 'total', { value: v('int32', '2') }), { $inc: { total: new Int32(2) } }],
    [
      'mul',
      row('mul', 'total', { value: v('double', '1.1') }),
      { $mul: { total: new Double(1.1) } }
    ],
    ['min', row('min', 'low', { value: v('int32', '0') }), { $min: { low: new Int32(0) } }],
    ['max', row('max', 'high', { value: v('int32', '9') }), { $max: { high: new Int32(9) } }],
    ['rename', row('rename', 'old', { newName: 'renamed' }), { $rename: { old: 'renamed' } }],
    ['unset', row('unset', 'gone'), { $unset: { gone: '' } }],
    ['currentDate', row('currentDate', 'updatedAt'), { $currentDate: { updatedAt: true } }],
    ['push', row('push', 'tags', { value: v('string', 'new') }), { $push: { tags: 'new' } }],
    [
      'addToSet',
      row('addToSet', 'tags', { value: v('string', 'x') }),
      { $addToSet: { tags: 'x' } }
    ],
    ['pull', row('pull', 'tags', { value: v('string', 'x') }), { $pull: { tags: 'x' } }],
    [
      'dotted path',
      row('set', 'address.city', { value: v('string', 'Rome') }),
      { $set: { 'address.city': 'Rome' } }
    ]
  ]
  it.each(cases)('%s', (_name, input, expected) => {
    expect(compiled([input])).toEqual({ kind: 'operators', value: expected })
  })

  it('groups rows by operator', () => {
    expect(
      compiled([
        row('set', 'a', { value: v('string', 'x') }),
        row('inc', 'n', { value: v('int32', '1') }),
        row('set', 'b', { value: v('boolean', 'false') })
      ]).value
    ).toEqual({ $set: { a: 'x', b: false }, $inc: { n: new Int32(1) } })
  })

  it('produces text the update parser reads back', () => {
    const result = compileChanges([
      row('set', 'status', { value: v('string', 'paid') }),
      row('inc', 'total', { value: v('int64', '3') })
    ])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const parsed = parseUpdateText(result.update.text)
    expect(parsed.ok && parsed.update.kind).toBe('operators')
  })
})

describe('compileChanges: templates → update pipeline', () => {
  const cases: [string, string, Partial<ComputeSpec>, unknown][] = [
    ['copy', 'b', { template: 'copy', source: 'a' }, '$a'],
    [
      'concat',
      'full',
      {
        template: 'concat',
        parts: [
          { kind: 'field', field: 'first', text: '' },
          { kind: 'text', field: '', text: ' ' },
          { kind: 'field', field: 'last', text: '' }
        ]
      },
      {
        $concat: [
          { $ifNull: [{ $toString: '$first' }, ''] },
          { $literal: ' ' },
          { $ifNull: [{ $toString: '$last' }, ''] }
        ]
      }
    ],
    [
      'arithmetic field × number',
      'total',
      {
        template: 'arithmetic',
        arithmetic: {
          left: { kind: 'field', field: 'price', value: v('int32', '') },
          operator: 'multiply',
          right: { kind: 'value', field: '', value: v('double', '1.22') },
          round: ''
        }
      },
      { $multiply: ['$price', new Double(1.22)] }
    ],
    [
      'arithmetic with rounding',
      'total',
      {
        template: 'arithmetic',
        arithmetic: {
          left: { kind: 'field', field: 'a', value: v('int32', '') },
          operator: 'divide',
          right: { kind: 'field', field: 'b', value: v('int32', '') },
          round: '2'
        }
      },
      { $round: [{ $divide: ['$a', '$b'] }, 2] }
    ],
    [
      'convert shorthand',
      'n',
      {
        template: 'convert',
        source: 's',
        convert: { to: 'int', onError: 'error', onNull: 'error' }
      },
      { $toInt: '$s' }
    ],
    [
      'convert with fallbacks',
      'n',
      { template: 'convert', convert: { to: 'decimal', onError: 'keep', onNull: 'null' } },
      { $convert: { input: '$n', to: 'decimal', onError: '$n', onNull: null } }
    ],
    [
      'convert removing on error',
      'n',
      { template: 'convert', convert: { to: 'objectId', onError: 'remove', onNull: 'error' } },
      { $convert: { input: '$n', to: 'objectId', onError: '$$REMOVE' } }
    ],
    [
      'upper',
      'name',
      { template: 'string', string: { ...emptyCompute().string, fn: 'upper' } },
      { $toUpper: '$name' }
    ],
    [
      'lower',
      'name',
      { template: 'string', string: { ...emptyCompute().string, fn: 'lower' } },
      { $toLower: '$name' }
    ],
    [
      'trim',
      'name',
      { template: 'string', string: { ...emptyCompute().string, fn: 'trim' } },
      { $trim: { input: '$name' } }
    ],
    [
      'substring',
      'code',
      {
        template: 'string',
        string: { ...emptyCompute().string, fn: 'substring', start: '1', length: '3' }
      },
      { $substrCP: ['$code', 1, 3] }
    ],
    [
      'replace all',
      'name',
      {
        template: 'string',
        string: { ...emptyCompute().string, fn: 'replaceAll', find: '-', replacement: '_' }
      },
      { $replaceAll: { input: '$name', find: { $literal: '-' }, replacement: { $literal: '_' } } }
    ],
    [
      'split',
      'tags',
      {
        template: 'string',
        source: 'csv',
        string: { ...emptyCompute().string, fn: 'split', delimiter: ';' }
      },
      { $split: ['$csv', { $literal: ';' }] }
    ],
    [
      'date add',
      'due',
      { template: 'date', date: { ...emptyCompute().date, fn: 'add', amount: '7', unit: 'day' } },
      { $dateAdd: { startDate: '$due', unit: 'day', amount: 7 } }
    ],
    [
      'date subtract with time zone',
      'due',
      {
        template: 'date',
        date: {
          ...emptyCompute().date,
          fn: 'subtract',
          amount: '2',
          unit: 'hour',
          timezone: 'Europe/Rome'
        }
      },
      { $dateSubtract: { startDate: '$due', unit: 'hour', amount: 2, timezone: 'Europe/Rome' } }
    ],
    [
      'date truncate',
      'at',
      { template: 'date', date: { ...emptyCompute().date, fn: 'trunc', unit: 'month' } },
      { $dateTrunc: { date: '$at', unit: 'month' } }
    ],
    [
      'date parse',
      'at',
      {
        template: 'date',
        source: 'atText',
        date: { ...emptyCompute().date, fn: 'parse', format: '%d/%m/%Y', onError: 'null' }
      },
      { $dateFromString: { dateString: '$atText', format: '%d/%m/%Y', onError: null } }
    ],
    [
      'conditional with one case → $cond',
      'level',
      {
        template: 'conditional',
        conditional: {
          cases: [
            {
              field: 'total',
              comparison: 'gte',
              value: v('int32', '100'),
              then: { kind: 'value', value: v('string', 'gold'), field: '', expression: '' }
            }
          ],
          otherwise: { kind: 'keep', value: v('string', ''), field: '', expression: '' }
        }
      },
      {
        $cond: {
          if: { $gte: ['$total', { $literal: new Int32(100) }] },
          then: { $literal: 'gold' },
          else: '$level'
        }
      }
    ],
    [
      'conditional with several cases → $switch',
      'level',
      {
        template: 'conditional',
        conditional: {
          cases: [
            {
              ...emptyCase(),
              field: 'vip',
              comparison: 'exists',
              then: { kind: 'field', value: v('string', ''), field: 'tier', expression: '' }
            },
            {
              ...emptyCase(),
              field: 'total',
              comparison: 'lt',
              value: v('int32', '10'),
              then: {
                kind: 'expression',
                value: v('string', ''),
                field: '',
                expression: '{ $toUpper: "$name" }'
              }
            }
          ],
          otherwise: { kind: 'remove', value: v('string', ''), field: '', expression: '' }
        }
      },
      {
        $switch: {
          branches: [
            { case: { $ne: [{ $type: '$vip' }, 'missing'] }, then: '$tier' },
            { case: { $lt: ['$total', { $literal: new Int32(10) }] }, then: { $toUpper: '$name' } }
          ],
          default: '$$REMOVE'
        }
      }
    ],
    [
      'array append',
      'tags',
      { template: 'array', array: { fn: 'append', value: v('string', 'x') } },
      { $concatArrays: [{ $ifNull: ['$tags', []] }, [{ $literal: 'x' }]] }
    ],
    [
      'array remove',
      'tags',
      { template: 'array', array: { fn: 'remove', value: v('string', 'x') } },
      {
        $filter: { input: { $ifNull: ['$tags', []] }, cond: { $ne: ['$$this', { $literal: 'x' }] } }
      }
    ],
    [
      'array unique',
      'tags',
      { template: 'array', array: { fn: 'unique', value: v('string', '') } },
      { $setUnion: [{ $ifNull: ['$tags', []] }] }
    ],
    [
      'array size',
      'count',
      { template: 'array', source: 'tags', array: { fn: 'size', value: v('string', '') } },
      { $size: { $ifNull: ['$tags', []] } }
    ],
    [
      'free expression',
      'total',
      { template: 'expression', expression: '{ $add: ["$a", { $multiply: ["$b", 2] }] }' },
      { $add: ['$a', { $multiply: ['$b', 2] }] }
    ]
  ]
  it.each(cases)('%s', (_name, field, compute, expected) => {
    expect(expressionOf(field, compute)).toEqual(expected)
  })

  it('reads _id but never writes it', () => {
    expect(expressionOf('copyOfId', { template: 'copy', source: '_id' })).toBe('$_id')
    const result = compileChanges([
      row('compute', '_id', { compute: { template: 'copy', source: 'x' } })
    ])
    expect(!result.ok && result.issues[0]?.code).toBe(BUILDER_ERRORS.idImmutable)
  })

  it('translates the plain rows into the same pipeline with literal values', () => {
    const { kind, value } = compiled([
      row('set', 'status', { value: v('string', '$notAField') }),
      row('inc', 'n', { value: v('int32', '1') }),
      row('unset', 'gone'),
      row('compute', 'b', { compute: { template: 'copy', source: 'a' } })
    ])
    expect(kind).toBe('pipeline')
    expect(value).toEqual([
      {
        $set: {
          status: { $literal: '$notAField' },
          n: { $add: [{ $ifNull: ['$n', 0] }, { $literal: new Int32(1) }] },
          b: '$a'
        }
      },
      { $unset: ['gone'] }
    ])
  })

  it('produces pipeline text the update parser reads back', () => {
    const result = compileChanges([
      row('compute', 'n', {
        compute: { template: 'convert', convert: { to: 'int', onError: 'null', onNull: 'null' } }
      })
    ])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const parsed = parseUpdateText(result.update.text)
    expect(parsed.ok && parsed.update).toEqual({ kind: 'pipeline', value: result.update.value })
  })
})

describe('compileChanges: problems', () => {
  const issueOf = (
    rows: ChangeRow[]
  ): { code: string; part: string; index?: number } | undefined => {
    const result = compileChanges(rows)
    return result.ok ? undefined : result.issues[0]
  }

  it.each<[string, ChangeRow[], string, string]>([
    ['no rows', [], BUILDER_ERRORS.noChanges, 'row'],
    [
      'missing field',
      [row('set', '', { value: v('string', 'x') })],
      BUILDER_ERRORS.fieldRequired,
      'field'
    ],
    [
      'empty segment',
      [row('set', 'a..b', { value: v('string', 'x') })],
      BUILDER_ERRORS.fieldInvalid,
      'field'
    ],
    [
      'operator as field',
      [row('set', '$a', { value: v('string', 'x') })],
      BUILDER_ERRORS.fieldInvalid,
      'field'
    ],
    ['_id', [row('set', '_id', { value: v('string', 'x') })], BUILDER_ERRORS.idImmutable, 'field'],
    [
      'invalid int',
      [row('set', 'n', { value: v('int32', 'abc') })],
      'documentEditor:invalid.int32',
      'value'
    ],
    [
      'inc with a string',
      [row('inc', 'n', { value: v('string', '1') })],
      BUILDER_ERRORS.numberRequired,
      'value'
    ],
    [
      'rename to itself',
      [row('rename', 'a', { newName: 'a' })],
      BUILDER_ERRORS.renameSame,
      'newName'
    ],
    [
      'rename without name',
      [row('rename', 'a', { newName: '' })],
      BUILDER_ERRORS.fieldRequired,
      'newName'
    ],
    [
      'bad shell value',
      [row('set', 'a', { value: v('shell', '{ a: ') })],
      'errors:query.syntax',
      'value'
    ],
    [
      'empty expression',
      [row('compute', 'a', { compute: { template: 'expression', expression: ' ' } })],
      BUILDER_ERRORS.expressionRequired,
      'expression'
    ],
    [
      'copy without source',
      [row('compute', 'a', { compute: { template: 'copy', source: '' } })],
      BUILDER_ERRORS.fieldRequired,
      'source'
    ],
    [
      'substring with a bad start',
      [
        row('compute', 'a', {
          compute: {
            template: 'string',
            string: { ...emptyCompute().string, fn: 'substring', start: 'x' }
          }
        })
      ],
      BUILDER_ERRORS.integerRequired,
      'start'
    ],
    [
      'arithmetic with a text constant',
      [
        row('compute', 'a', {
          compute: {
            template: 'arithmetic',
            arithmetic: {
              left: { kind: 'field', field: 'b', value: v('int32', '') },
              operator: 'add',
              right: { kind: 'value', field: '', value: v('string', '1') },
              round: ''
            }
          }
        })
      ],
      BUILDER_ERRORS.numberRequired,
      'right'
    ]
  ])('%s', (_name, rows, code, part) => {
    expect(issueOf(rows)).toMatchObject({ code, part })
  })

  it('refuses two changes of the same field or of a parent and a child', () => {
    const same = compileChanges([row('set', 'a', { value: v('string', 'x') }), row('unset', 'a')])
    expect(!same.ok && same.issues[0]).toMatchObject({
      code: BUILDER_ERRORS.conflict,
      values: { other: 'a' }
    })
    const nested = compileChanges([
      row('set', 'a.b', { value: v('string', 'x') }),
      row('unset', 'a')
    ])
    expect(!nested.ok && nested.issues[0]?.code).toBe(BUILDER_ERRORS.conflict)
    const renamed = compileChanges([
      row('rename', 'a', { newName: 'b' }),
      row('set', 'b', { value: v('string', 'x') })
    ])
    expect(!renamed.ok && renamed.issues[0]?.code).toBe(BUILDER_ERRORS.conflict)
  })

  it('reports every row with a problem', () => {
    const result = compileChanges([
      row('set', '', { value: v('string', 'x') }),
      row('inc', 'n', { value: v('int32', 'x') })
    ])
    expect(!result.ok && result.issues.map((i) => i.code)).toEqual([
      BUILDER_ERRORS.fieldRequired,
      'documentEditor:invalid.int32'
    ])
  })

  it('refuses positional paths once the change is a pipeline', () => {
    const result = compileChanges([
      row('set', 'items.$.qty', { value: v('int32', '1') }),
      row('compute', 'b', { compute: { template: 'copy', source: 'a' } })
    ])
    expect(!result.ok && result.issues[0]).toMatchObject({ code: BUILDER_ERRORS.pipelinePath })
    // Alone, the positional path is a plain update document.
    expect(compileChanges([row('set', 'items.$.qty', { value: v('int32', '1') })]).ok).toBe(true)
  })
})

describe('rowsFromUpdate (Code mode → builder)', () => {
  const parse = (text: string): ReturnType<typeof rowsFromUpdate> => {
    const parsed = parseUpdateText(text)
    if (!parsed.ok) throw new Error(parsed.error.code)
    return rowsFromUpdate(parsed.update, nextId)
  }

  it.each([
    '{ $set: { status: "paid", n: 5, at: ISODate("2026-01-01T00:00:00Z"), big: NumberLong("9007199254740993") } }',
    '{ $inc: { n: 1 }, $mul: { p: 1.5 }, $min: { lo: 0 }, $max: { hi: 9 } }',
    '{ $rename: { a: "b" }, $unset: { c: "" }, $currentDate: { at: true } }',
    '{ $push: { tags: "x" }, $addToSet: { set: 1 }, $pull: { gone: "y" } }',
    '{ $set: { address: { city: "Rome" }, list: [1, 2] } }'
  ])('round-trips the update document %s', (text) => {
    const result = parse(text)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const again = compileChanges(result.rows)
    expect(again.ok).toBe(true)
    if (!again.ok) return
    // Same value and BSON types (numbers print the same whether Int32 instances or numbers).
    expect(again.update.text).toBe(formatShellValue(parseValue(text), 2))
  })

  it('round-trips a compiled pipeline (values stay values, expressions become expression rows)', () => {
    const rows = [
      row('set', 'status', { value: v('string', 'paid') }),
      row('currentDate', 'at'),
      row('compute', 'b', { compute: { template: 'copy', source: 'a' } }),
      row('compute', 'n', {
        compute: { template: 'convert', convert: { to: 'long', onError: 'null', onNull: 'null' } }
      }),
      row('unset', 'gone')
    ]
    const first = compileChanges(rows)
    expect(first.ok).toBe(true)
    if (!first.ok) return
    const back = parse(first.update.text)
    expect(back.ok).toBe(true)
    if (!back.ok) return
    expect(back.rows.map((r) => [r.op, r.field, r.compute.template])).toEqual([
      ['set', 'status', 'copy'],
      ['currentDate', 'at', 'copy'],
      ['compute', 'b', 'copy'],
      ['compute', 'n', 'expression'],
      ['unset', 'gone', 'copy']
    ])
    const second = compileChanges(back.rows)
    expect(second.ok && second.update.value).toEqual(first.update.value)
  })

  it.each([
    ['{ $bit: { a: { and: 1 } } }', NOT_REPRESENTABLE.operator, '$bit'],
    ['{ $push: { tags: { $each: [1, 2] } } }', NOT_REPRESENTABLE.modifier, '$push'],
    ['{ $setOnInsert: { a: 1 } }', NOT_REPRESENTABLE.operator, '$setOnInsert'],
    ['[{ $replaceWith: "$sub" }]', NOT_REPRESENTABLE.stage, '$replaceWith'],
    ['[{ $set: { a: 1 } }, { $set: { b: "$a" } }]', NOT_REPRESENTABLE.stages, undefined]
  ])('explains why %s cannot be shown', (text, code, detail) => {
    const result = parse(text)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason.code).toBe(code)
    expect(result.reason.detail).toBe(detail)
  })
})

describe('helpers', () => {
  it('chooses a typed value for decoded values', () => {
    expect(valueOf(new Int32(3))).toEqual({ type: 'int32', text: '3' })
    expect(valueOf('x')).toEqual({ type: 'string', text: 'x' })
    expect(valueOf(null)).toEqual({ type: 'null', text: '' })
    expect(valueOf({ a: 1 })).toEqual({ type: 'shell', text: '{ a: 1 }' })
  })

  it('prints the whole change as mongosh code', () => {
    expect(bulkShellCode('update', 'orders', '{ status: "new" }', '{\n  $set: { a: 1 }\n}')).toBe(
      'db.getCollection("orders").updateMany(\n  { status: "new" },\n  {\n    $set: { a: 1 }\n  }\n)'
    )
    expect(bulkShellCode('delete', 'orders', '  ')).toBe(
      'db.getCollection("orders").deleteMany(\n  {}\n)'
    )
  })
})
