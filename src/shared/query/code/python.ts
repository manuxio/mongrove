/**
 * Query Code for Python with PyMongo. Values keep their BSON type: integers that the Node.js
 * driver would store as Double get a `.0`, dates are timezone-aware UTC `datetime`s
 * (`DatetimeMS` outside years 1–9999), and BSON types come from the `bson` package.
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
  printNode,
  regExpBsonOptions,
  type BsonLike,
  type CodeComments,
  type CodeNode,
  type CodeTarget,
  type PrintStyle
} from './common'

export const STYLE: PrintStyle = { indent: 4, maxWidth: 80, trailingComma: true }

/** A double-quoted Python string literal (JSON escapes are valid Python escapes). */
export function pyString(value: string): string {
  return JSON.stringify(value)
}

/** A raw string when that keeps the pattern readable (`r"\d+"`), else an escaped one. */
function pyPattern(value: string): string {
  // eslint-disable-next-line no-control-regex -- control characters need escapes
  const needsEscapes = /["\u0000-\u001f\u007f\u2028\u2029]/.test(value) || value.endsWith('\\')
  return needsEscapes ? pyString(value) : `r"${value}"`
}

function pyFloat(value: number): string {
  if (Number.isNaN(value)) return 'float("nan")'
  if (value === Infinity) return 'float("inf")'
  if (value === -Infinity) return 'float("-inf")'
  return floatLiteral(value)
}

export class PythonConverter {
  /** Names imported from `bson`. */
  readonly bson = new Set<string>()
  datetime = false
  uuid = false

  private use(name: string): string {
    this.bson.add(name)
    return name
  }

  convert(value: unknown, depth = 0): CodeNode {
    switch (typeof value) {
      case 'string':
        return pyString(value)
      case 'number':
        // The Node.js driver stores integers in the int32 range as Int32, the rest as Double.
        return isInt32Number(value) ? String(value) : pyFloat(value)
      case 'boolean':
        return value ? 'True' : 'False'
      case 'bigint':
        return `${this.use('Int64')}(${value.toString()})`
      case 'undefined':
        return 'None'
      default:
        break
    }
    if (value === null || typeof value !== 'object' || depth > MAX_DEPTH) return 'None'
    if (isBson(value)) return this.bsonValue(value, depth)
    if (isDate(value)) return this.date(value)
    if (isRegExp(value)) return this.regex(value.source, regExpBsonOptions(value))
    if (Array.isArray(value)) {
      return {
        open: '[',
        close: ']',
        pad: false,
        items: value.map((item) => ({ prefix: '', value: this.convert(item, depth + 1) }))
      }
    }
    return this.document(value as Record<string, unknown>, depth)
  }

  document(value: Record<string, unknown>, depth: number): CodeNode {
    return {
      open: '{',
      close: '}',
      pad: false,
      items: Object.entries(value).map(([key, item]) => ({
        prefix: `${pyString(key)}: `,
        value: this.convert(item, depth + 1)
      }))
    }
  }

  /** PyMongo's sort: a list of (key, direction) tuples. */
  sortList(value: Record<string, unknown>): CodeNode {
    return {
      open: '[',
      close: ']',
      pad: false,
      items: Object.entries(value).map(([key, item]) => ({
        prefix: '',
        value: {
          open: '(',
          close: ')',
          pad: false,
          items: [
            { prefix: '', value: pyString(key) },
            { prefix: '', value: this.convert(item, 1) }
          ]
        }
      }))
    }
  }

  private inline(value: unknown, depth: number): string {
    return printNode(this.convert(value, depth), { ...STYLE, maxWidth: Infinity })
  }

  private date(value: Date): string {
    const time = value.getTime()
    if (Number.isNaN(time)) return 'None'
    const year = value.getUTCFullYear()
    if (year < 1 || year > 9999) return `${this.use('DatetimeMS')}(${time})`
    this.datetime = true
    const parts = [
      value.getUTCHours(),
      value.getUTCMinutes(),
      value.getUTCSeconds(),
      value.getUTCMilliseconds() * 1000
    ]
    while (parts.length > 0 && parts[parts.length - 1] === 0) parts.pop()
    const args = [year, value.getUTCMonth() + 1, value.getUTCDate(), ...parts].join(', ')
    return `datetime(${args}, tzinfo=timezone.utc)`
  }

  private regex(pattern: string, options: string): string {
    const args = [pyPattern(pattern)]
    if (options !== '') args.push(pyString(options))
    return `${this.use('Regex')}(${args.join(', ')})`
  }

  private bsonValue(value: BsonLike, depth: number): CodeNode {
    switch (value._bsontype) {
      case 'ObjectId':
      case 'ObjectID':
        return `${this.use('ObjectId')}(${pyString(objectIdHex(value))})`
      case 'Int32':
        return String(Number(value.value))
      case 'Double':
        return pyFloat(Number(value.value))
      case 'Long':
        return `${this.use('Int64')}(${bsonString(value)})`
      case 'Decimal128':
        return `${this.use('Decimal128')}(${pyString(bsonString(value))})`
      case 'Binary': {
        const binary = binaryInfo(value)
        this.use('Binary')
        if (binary.uuid !== null) {
          this.uuid = true
          return `Binary.from_uuid(UUID(${pyString(binary.uuid)}))`
        }
        const data = `bytes.fromhex(${pyString(binary.hex)})`
        return binary.subtype === 0 ? `Binary(${data})` : `Binary(${data}, ${binary.subtype})`
      }
      case 'Timestamp':
        return `${this.use('Timestamp')}(${String(value.t)}, ${String(value.i)})`
      case 'BSONRegExp':
        return this.regex(String(value.pattern), String(value.options))
      case 'MinKey':
        return `${this.use('MinKey')}()`
      case 'MaxKey':
        return `${this.use('MaxKey')}()`
      case 'Code': {
        const args = [pyString(String(value.code))]
        if (value.scope) args.push(this.inline(value.scope, depth + 1))
        return `${this.use('Code')}(${args.join(', ')})`
      }
      case 'BSONSymbol':
      case 'Symbol':
        // PyMongo has no symbol type: it reads symbols as plain strings.
        return pyString(String(value.value))
      case 'DBRef': {
        const args = [pyString(String(value.collection)), this.inline(value.oid, depth + 1)]
        if (typeof value.db === 'string') args.push(pyString(value.db))
        const fields = value.fields as Record<string, unknown> | undefined
        if (fields !== undefined && Object.keys(fields).length > 0) {
          args.push(`_extra=${this.inline(fields, depth + 1)}`)
        }
        return `${this.use('DBRef')}(${args.join(', ')})`
      }
      default:
        return 'None'
    }
  }
}

/** `from bson import a, b`, wrapped in parentheses (one name per line) when too long. */
export function bsonImport(names: string[]): string {
  const line = `from bson import ${names.join(', ')}`
  if (line.length <= STYLE.maxWidth) return line
  return ['from bson import (', ...names.map((name) => `    ${name},`), ')'].join('\n')
}

export function buildFindPythonCode(
  target: CodeTarget,
  query: QueryText,
  comments: CodeComments
): string {
  const parsed = parseQuery(query)
  const converter = new PythonConverter()
  const body: string[] = []
  const assign = (name: string, node: CodeNode): void => {
    const head = `${name} = `
    body.push(head + printNode(node, STYLE, 0, head.length))
  }

  if (parsed.filter.state === 'value') {
    assign('query', converter.document(parsed.filter.value, 0))
  } else {
    body.push(`# ${commentText(comments.invalidField('filter'))}`)
    body.push('query = {}')
  }
  let call = 'collection.find(query)'
  if (parsed.projection.state === 'value') {
    assign('projection', converter.document(parsed.projection.value, 0))
    call = 'collection.find(query, projection)'
  } else if (parsed.projection.state === 'invalid') {
    body.push(`# ${commentText(comments.invalidField('projection'))}`)
  }
  if (parsed.sort.state === 'value') {
    assign('sort', converter.sortList(parsed.sort.value))
    call += '.sort(sort)'
  } else if (parsed.sort.state === 'invalid') {
    body.push(`# ${commentText(comments.invalidField('sort'))}`)
  }
  if (parsed.skip !== null) call += `.skip(${parsed.skip})`
  if (parsed.limit !== null) call += `.limit(${parsed.limit})`
  body.push('', `for document in ${call}:`, '    print(document)', '', 'client.close()')

  const imports: string[] = []
  if (converter.datetime) imports.push('from datetime import datetime, timezone')
  if (converter.uuid) imports.push('from uuid import UUID')
  if (imports.length > 0) imports.push('')
  if (converter.bson.size > 0) imports.push(bsonImport([...converter.bson].sort()))
  imports.push('from pymongo import MongoClient')

  return [
    ...imports,
    '',
    `# ${commentText(comments.connectionString)}`,
    `client = MongoClient("mongodb://localhost:27017")`,
    `collection = client[${pyString(target.database)}][${pyString(target.collection)}]`,
    '',
    ...body,
    ''
  ].join('\n')
}
