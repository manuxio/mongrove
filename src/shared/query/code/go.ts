/**
 * Query Code for Go with the official driver v2 (`go.mongodb.org/mongo-driver/v2`).
 * Documents are ordered `bson.D{{Key: …, Value: …}}`, arrays `bson.A{…}`. Integers in the
 * int32 range are written as untyped constants: the driver stores a Go `int` that fits in
 * 32 bits as Int32. Int64 values are `int64(…)`, doubles always have a decimal point.
 * Values that need parsing (ObjectId, Decimal128, hex bytes) go through a small generic
 * `must` helper that stops the program on an error.
 */
import type { QueryText } from '../../types/query'
import {
  binaryInfo,
  bsonString,
  commentText,
  floatLiteral,
  isBson,
  isDate,
  isInt32Number,
  isRegExp,
  MAX_DEPTH,
  objectIdHex,
  parseQuery,
  printChain,
  printNode,
  regExpBsonOptions,
  utcParts,
  wellFormed,
  wrapNode,
  type BsonLike,
  type CodeComments,
  type CodeNode,
  type CodeTarget,
  type PrintStyle
} from './common'

/** gofmt indents with tabs: literals are printed with 4 spaces, then converted. */
export const STYLE: PrintStyle = { indent: 4, maxWidth: 80, trailingComma: true }

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
]

/** A Go interpreted string literal (JSON escapes are valid Go escapes). */
export function goString(value: string): string {
  // A byte order mark is not allowed inside Go source.
  return JSON.stringify(wellFormed(value)).replace(/\ufeff/g, '\\ufeff')
}

/** A raw string (`a\d+`) when that keeps a regex pattern readable, else an escaped one. */
function goPattern(value: string): string {
  // eslint-disable-next-line no-control-regex -- control characters need escapes
  const needsEscapes = /[`\u0000-\u001f\u007f\ufeff]/.test(value) || wellFormed(value) !== value
  return needsEscapes ? goString(value) : `\`${value}\``
}

export class GoConverter {
  math = false
  time = false
  hex = false
  must = false

  convert(value: unknown, depth = 0): CodeNode {
    switch (typeof value) {
      case 'string':
        return goString(value)
      case 'number':
        // The Node.js driver stores integers in the int32 range as Int32, the rest as Double.
        return isInt32Number(value) ? String(value) : this.float(value)
      case 'boolean':
        return String(value)
      case 'bigint':
        return `int64(${value.toString()})`
      case 'undefined':
        return 'nil'
      default:
        break
    }
    if (value === null || typeof value !== 'object' || depth > MAX_DEPTH) return 'nil'
    if (isBson(value)) return this.bsonValue(value, depth)
    if (isDate(value)) return this.date(value)
    if (isRegExp(value)) return this.regex(value.source, regExpBsonOptions(value))
    if (Array.isArray(value)) {
      return {
        open: 'bson.A{',
        close: '}',
        pad: false,
        items: value.map((item) => ({ prefix: '', value: this.convert(item, depth + 1) }))
      }
    }
    return this.document(value as Record<string, unknown>, depth)
  }

  document(value: Record<string, unknown>, depth: number): CodeNode {
    return this.elements(
      Object.entries(value).map(([key, item]) => [key, this.convert(item, depth + 1)])
    )
  }

  private elements(entries: [string, CodeNode][]): CodeNode {
    return {
      open: 'bson.D{',
      close: '}',
      pad: false,
      items: entries.map(([key, item]) => ({
        prefix: '',
        value: wrapNode(`{Key: ${goString(key)}, Value: `, item, '}')
      }))
    }
  }

  private inline(value: unknown, depth: number): string {
    return printNode(this.convert(value, depth), { ...STYLE, maxWidth: Infinity })
  }

  private float(value: number): string {
    if (Number.isNaN(value)) return this.useMath('math.NaN()')
    if (value === Infinity) return this.useMath('math.Inf(1)')
    if (value === -Infinity) return this.useMath('math.Inf(-1)')
    // Go constants are exact: `-0.0` would be a positive zero.
    if (Object.is(value, -0)) return this.useMath('math.Copysign(0, -1)')
    return floatLiteral(value)
  }

  private useMath(code: string): string {
    this.math = true
    return code
  }

  private parse(call: string): string {
    this.must = true
    return `must(${call})`
  }

  private date(value: Date): string {
    if (Number.isNaN(value.getTime())) return 'nil'
    this.time = true
    const parts = utcParts(value)
    const args = [
      parts.year,
      `time.${MONTHS[parts.month - 1] ?? 'January'}`,
      parts.day,
      parts.hours,
      parts.minutes,
      parts.seconds,
      parts.milliseconds * 1_000_000,
      'time.UTC'
    ].join(', ')
    return `bson.NewDateTimeFromTime(time.Date(${args}))`
  }

  private regex(pattern: string, options: string): string {
    return `bson.Regex{Pattern: ${goPattern(pattern)}, Options: ${goString(options)}}`
  }

  private bsonValue(value: BsonLike, depth: number): CodeNode {
    switch (value._bsontype) {
      case 'ObjectId':
      case 'ObjectID':
        return this.parse(`bson.ObjectIDFromHex(${goString(objectIdHex(value))})`)
      case 'Int32':
        return String(Number(value.value))
      case 'Double':
        return this.float(Number(value.value))
      case 'Long':
        return `int64(${bsonString(value)})`
      case 'Decimal128':
        return this.parse(`bson.ParseDecimal128(${goString(bsonString(value))})`)
      case 'Binary': {
        const binary = binaryInfo(value)
        let data = '[]byte{}'
        if (binary.hex !== '') {
          this.hex = true
          data = this.parse(`hex.DecodeString(${goString(binary.hex)})`)
        }
        return `bson.Binary{Subtype: ${binary.subtype}, Data: ${data}}`
      }
      case 'Timestamp':
        return `bson.Timestamp{T: ${String(value.t)}, I: ${String(value.i)}}`
      case 'BSONRegExp':
        return this.regex(String(value.pattern), String(value.options))
      case 'MinKey':
        return 'bson.MinKey{}'
      case 'MaxKey':
        return 'bson.MaxKey{}'
      case 'Code': {
        const code = goString(String(value.code))
        if (!value.scope) return `bson.JavaScript(${code})`
        return `bson.CodeWithScope{Code: ${code}, Scope: ${this.inline(value.scope, depth + 1)}}`
      }
      case 'BSONSymbol':
      case 'Symbol':
        return `bson.Symbol(${goString(String(value.value))})`
      case 'DBRef': {
        // The v2 driver has no DBRef type: a DBRef is a document with $ref, $id and $db.
        const entries: [string, CodeNode][] = [
          ['$ref', goString(String(value.collection))],
          ['$id', this.convert(value.oid, depth + 1)]
        ]
        if (typeof value.db === 'string') entries.push(['$db', goString(value.db)])
        const fields = value.fields as Record<string, unknown> | undefined
        for (const [key, item] of Object.entries(fields ?? {})) {
          entries.push([key, this.convert(item, depth + 1)])
        }
        return this.elements(entries)
      }
      default:
        return 'nil'
    }
  }
}

/** Leading groups of 4 spaces become tabs (gofmt). */
export function tabs(text: string): string {
  return text.replace(/^(?: {4})+/gm, (spaces) => '\t'.repeat(spaces.length / 4))
}

export function buildFindGoCode(
  target: CodeTarget,
  query: QueryText,
  comments: CodeComments
): string {
  const parsed = parseQuery(query)
  const converter = new GoConverter()
  const indent = ' '.repeat(STYLE.indent)
  const body: string[] = []
  const assign = (name: string, node: CodeNode): void => {
    const head = `${indent}${name} := `
    body.push(head + printNode(node, STYLE, 1, head.length))
  }

  if (parsed.filter.state === 'value') {
    assign('filter', converter.document(parsed.filter.value, 0))
  } else {
    body.push(`${indent}// ${commentText(comments.invalidField('filter'))}`)
    body.push(`${indent}filter := bson.D{}`)
  }
  const calls: string[] = []
  for (const kind of ['projection', 'sort'] as const) {
    const field = parsed[kind]
    if (field.state === 'value') {
      assign(kind, converter.document(field.value, 0))
      calls.push(kind === 'projection' ? 'SetProjection(projection)' : 'SetSort(sort)')
    } else if (field.state === 'invalid') {
      body.push(`${indent}// ${commentText(comments.invalidField(kind))}`)
    }
  }
  if (parsed.skip !== null) calls.push(`SetSkip(${parsed.skip})`)
  if (parsed.limit !== null) calls.push(`SetLimit(${parsed.limit})`)
  let args = 'ctx, filter'
  if (calls.length > 0) {
    const head = `${indent}opts := `
    const chain = printChain('options.Find()', calls, {
      column: head.length,
      maxWidth: STYLE.maxWidth,
      continuation: indent.repeat(2),
      trailingDot: true
    })
    body.push(head + chain)
    args += ', opts'
  }

  const std = ['context', 'fmt', 'log']
  if (converter.hex) std.push('encoding/hex')
  if (converter.math) std.push('math')
  if (converter.time) std.push('time')

  const lines = [
    'package main',
    '',
    'import (',
    ...std.sort().map((name) => `${indent}"${name}"`),
    '',
    `${indent}"go.mongodb.org/mongo-driver/v2/bson"`,
    `${indent}"go.mongodb.org/mongo-driver/v2/mongo"`,
    `${indent}"go.mongodb.org/mongo-driver/v2/mongo/options"`,
    ')',
    '',
    'func main() {',
    `${indent}ctx := context.Background()`,
    '',
    `${indent}// ${commentText(comments.connectionString)}`,
    `${indent}client, err := mongo.Connect(options.Client().ApplyURI("mongodb://localhost:27017"))`,
    `${indent}if err != nil {`,
    `${indent}${indent}log.Fatal(err)`,
    `${indent}}`,
    `${indent}defer client.Disconnect(ctx)`,
    `${indent}collection := client.Database(${goString(target.database)}).Collection(${goString(target.collection)})`,
    '',
    ...body,
    '',
    `${indent}cursor, err := collection.Find(${args})`,
    `${indent}if err != nil {`,
    `${indent}${indent}log.Fatal(err)`,
    `${indent}}`,
    `${indent}defer cursor.Close(ctx)`,
    '',
    `${indent}for cursor.Next(ctx) {`,
    `${indent}${indent}var document bson.M`,
    `${indent}${indent}if err := cursor.Decode(&document); err != nil {`,
    `${indent}${indent}${indent}log.Fatal(err)`,
    `${indent}${indent}}`,
    `${indent}${indent}fmt.Println(document)`,
    `${indent}}`,
    `${indent}if err := cursor.Err(); err != nil {`,
    `${indent}${indent}log.Fatal(err)`,
    `${indent}}`,
    '}'
  ]
  if (converter.must) {
    lines.push(
      '',
      'func must[T any](value T, err error) T {',
      `${indent}if err != nil {`,
      `${indent}${indent}log.Fatal(err)`,
      `${indent}}`,
      `${indent}return value`,
      '}'
    )
  }
  return tabs([...lines, ''].join('\n'))
}
