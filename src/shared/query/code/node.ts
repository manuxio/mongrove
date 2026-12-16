/**
 * Query Code for Node.js with the official `mongodb` driver (ES module, async/await).
 * Values keep their BSON type: e.g. `new Double(1)`, `Long.fromString("…")`,
 * `Decimal128.fromString("…")`, `new UUID("…")`, `Binary.createFromBase64("…", 5)`.
 */
import type { QueryText } from '../../types/query'
import {
  binaryInfo,
  bsonString,
  commentText,
  isBson,
  isDate,
  isInt32Number,
  isRegExp,
  isSafeIntegerString,
  MAX_DEPTH,
  objectIdHex,
  parseQuery,
  printNode,
  type BsonLike,
  type CodeComments,
  type CodeItem,
  type CodeNode,
  type CodeTarget,
  type ParsedField,
  type PrintStyle
} from './common'

export const STYLE: PrintStyle = { indent: 2, maxWidth: 80, trailingComma: false }
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/

/** A single-quoted JavaScript string literal. */
export function jsString(value: string): string {
  const body = JSON.stringify(value)
    .slice(1, -1)
    .replace(/\\"/g, '"')
    .replace(/'/g, "\\'")
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
  return `'${body}'`
}

function jsKey(key: string): string {
  return IDENTIFIER.test(key) ? key : jsString(key)
}

function jsNumber(value: number): string {
  if (Number.isNaN(value)) return 'NaN'
  if (value === Infinity) return 'Infinity'
  if (value === -Infinity) return '-Infinity'
  if (Object.is(value, -0)) return '-0'
  return String(value)
}

export class NodeConverter {
  readonly imports = new Set<string>()

  private use(name: string): string {
    this.imports.add(name)
    return name
  }

  convert(value: unknown, depth = 0): CodeNode {
    switch (typeof value) {
      case 'string':
        return jsString(value)
      case 'number':
        return jsNumber(value)
      case 'boolean':
        return String(value)
      case 'bigint':
        return `${this.use('Long')}.fromString('${value.toString()}')`
      case 'undefined':
        return 'undefined'
      default:
        break
    }
    if (value === null || typeof value !== 'object' || depth > MAX_DEPTH) return 'null'
    if (isBson(value)) return this.bson(value, depth)
    if (isDate(value)) {
      return Number.isNaN(value.getTime())
        ? 'new Date(NaN)'
        : `new Date(${jsString(value.toISOString())})`
    }
    if (isRegExp(value)) return `/${value.source}/${value.flags}`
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
    const items: CodeItem[] = Object.entries(value).map(([key, item]) => ({
      prefix: `${jsKey(key)}: `,
      value: this.convert(item, depth + 1)
    }))
    return { open: '{', close: '}', pad: true, items }
  }

  private inline(value: unknown, depth: number): string {
    return printNode(this.convert(value, depth), { ...STYLE, maxWidth: Infinity })
  }

  private bson(value: BsonLike, depth: number): CodeNode {
    switch (value._bsontype) {
      case 'ObjectId':
      case 'ObjectID':
        return `new ${this.use('ObjectId')}(${jsString(objectIdHex(value))})`
      case 'Int32':
        return jsNumber(Number(value.value))
      case 'Double': {
        const number = Number(value.value)
        // A plain number would be stored as Int32 when it is integral.
        return isInt32Number(number) || Object.is(number, -0)
          ? `new ${this.use('Double')}(${jsNumber(number)})`
          : jsNumber(number)
      }
      case 'Long': {
        const text = bsonString(value)
        return isSafeIntegerString(text)
          ? `${this.use('Long')}.fromNumber(${text})`
          : `${this.use('Long')}.fromString(${jsString(text)})`
      }
      case 'Decimal128':
        return `${this.use('Decimal128')}.fromString(${jsString(bsonString(value))})`
      case 'Binary': {
        const binary = binaryInfo(value)
        if (binary.uuid !== null) return `new ${this.use('UUID')}(${jsString(binary.uuid)})`
        return `${this.use('Binary')}.createFromBase64(${jsString(binary.base64)}, ${binary.subtype})`
      }
      case 'Timestamp':
        return `new ${this.use('Timestamp')}({ t: ${String(value.t)}, i: ${String(value.i)} })`
      case 'BSONRegExp': {
        const options = String(value.options)
        const args = [jsString(String(value.pattern))]
        if (options !== '') args.push(jsString(options))
        return `new ${this.use('BSONRegExp')}(${args.join(', ')})`
      }
      case 'MinKey':
        return `new ${this.use('MinKey')}()`
      case 'MaxKey':
        return `new ${this.use('MaxKey')}()`
      case 'Code': {
        const args = [jsString(String(value.code))]
        if (value.scope) args.push(this.inline(value.scope, depth + 1))
        return `new ${this.use('Code')}(${args.join(', ')})`
      }
      case 'BSONSymbol':
      case 'Symbol':
        return `new ${this.use('BSONSymbol')}(${jsString(String(value.value))})`
      case 'DBRef': {
        const args = [jsString(String(value.collection)), this.inline(value.oid, depth + 1)]
        const fields = value.fields as Record<string, unknown> | undefined
        const hasFields = fields !== undefined && Object.keys(fields).length > 0
        if (typeof value.db === 'string' || hasFields) {
          args.push(typeof value.db === 'string' ? jsString(value.db) : 'undefined')
        }
        if (hasFields) args.push(this.inline(fields, depth + 1))
        return `new ${this.use('DBRef')}(${args.join(', ')})`
      }
      default:
        return 'null'
    }
  }
}

function fieldLines(
  name: string,
  field: ParsedField,
  kind: 'filter' | 'projection' | 'sort',
  converter: NodeConverter,
  comments: CodeComments,
  indent: string
): string[] {
  if (field.state === 'value') {
    const head = `${indent}const ${name} = `
    return [head + printNode(converter.document(field.value, 0), STYLE, 1, head.length)]
  }
  if (field.state === 'invalid') {
    const lines = [`${indent}// ${commentText(comments.invalidField(kind))}`]
    if (kind === 'filter') lines.push(`${indent}const ${name} = {}`)
    return lines
  }
  return []
}

export function buildFindNodeCode(
  target: CodeTarget,
  query: QueryText,
  comments: CodeComments
): string {
  const parsed = parseQuery(query)
  const converter = new NodeConverter()
  const indent = ' '.repeat(STYLE.indent)

  const body: string[] = [
    `${indent}const collection = client.db(${jsString(target.database)}).collection(${jsString(target.collection)})`
  ]
  body.push(...fieldLines('filter', parsed.filter, 'filter', converter, comments, indent))
  // Projection and sort go straight into the options object.
  const options: CodeItem[] = []
  for (const kind of ['projection', 'sort'] as const) {
    const field = parsed[kind]
    if (field.state === 'value') {
      options.push({ prefix: `${kind}: `, value: converter.document(field.value, 0) })
    } else if (field.state === 'invalid') {
      body.push(`${indent}// ${commentText(comments.invalidField(kind))}`)
    }
  }
  if (parsed.skip !== null) options.push({ prefix: 'skip: ', value: String(parsed.skip) })
  if (parsed.limit !== null) options.push({ prefix: 'limit: ', value: String(parsed.limit) })
  if (options.length > 0) {
    const head = `${indent}const options = `
    const node: CodeNode = { open: '{', close: '}', pad: true, items: options }
    body.push(head + printNode(node, STYLE, 1, head.length))
  }
  const args = options.length > 0 ? 'filter, options' : 'filter'
  body.push(`${indent}const documents = await collection.find(${args}).toArray()`)
  body.push(`${indent}console.log(documents)`)

  const names = ['MongoClient', ...[...converter.imports].sort()]
  const importList: CodeNode = {
    open: 'import {',
    close: "} from 'mongodb'",
    pad: true,
    items: names.map((name) => ({ prefix: '', value: name }))
  }
  return [
    printNode(importList, STYLE),
    '',
    `// ${commentText(comments.connectionString)}`,
    `const client = new MongoClient('mongodb://localhost:27017')`,
    '',
    'try {',
    ...body,
    '} finally {',
    `${indent}await client.close()`,
    '}',
    ''
  ].join('\n')
}
