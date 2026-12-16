/**
 * Query Code for C# with the official .NET driver (`MongoDB.Driver`, `MongoDB.Bson`), as a
 * program with top-level statements. Documents are `BsonDocument`s built with collection
 * initializers and typed `BsonValue`s: plain `int`, `double`, `string` and `bool` convert to
 * BsonInt32, BsonDouble, BsonString and BsonBoolean; every other type is written explicitly
 * (`ObjectId.Parse`, `new BsonDateTime(…)`, `new BsonInt64(…)`, `new BsonDecimal128(…)`…).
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

export const STYLE: PrintStyle = { indent: 4, maxWidth: 80, trailingComma: true }

/** Names of the `BsonBinarySubType` members, by subtype. */
const BINARY_SUBTYPES: Record<number, string> = {
  0: 'Binary',
  1: 'Function',
  2: 'OldBinary',
  3: 'UuidLegacy',
  4: 'UuidStandard',
  5: 'MD5',
  6: 'Encrypted',
  128: 'UserDefined'
}

/**
 * A C# string literal. JSON escapes are valid C# escapes; U+0085, U+2028 and U+2029 are
 * line terminators in C# source, so they are escaped too.
 */
export function csString(value: string): string {
  return JSON.stringify(wellFormed(value)).replace(
    /[\u0085\u2028\u2029]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
  )
}

/** A verbatim string (`@"a\d+"`) when that keeps a regex pattern readable. */
function csPattern(value: string): string {
  const needsEscapes =
    // eslint-disable-next-line no-control-regex -- control characters need escapes
    /[\u0000-\u001f\u007f\u0085\u2028\u2029]/.test(value) || wellFormed(value) !== value
  if (needsEscapes || !value.includes('\\')) return csString(value)
  return `@"${value.replace(/"/g, '""')}"`
}

function csDouble(value: number): string {
  if (Number.isNaN(value)) return 'double.NaN'
  if (value === Infinity) return 'double.PositiveInfinity'
  if (value === -Infinity) return 'double.NegativeInfinity'
  return floatLiteral(value)
}

export class CSharpConverter {
  convert(value: unknown, depth = 0): CodeNode {
    switch (typeof value) {
      case 'string':
        return csString(value)
      case 'number':
        // The Node.js driver stores integers in the int32 range as Int32, the rest as Double.
        return isInt32Number(value) ? String(value) : csDouble(value)
      case 'boolean':
        return String(value)
      case 'bigint':
        return `new BsonInt64(${value.toString()})`
      case 'undefined':
        return 'BsonNull.Value'
      default:
        break
    }
    if (value === null || typeof value !== 'object' || depth > MAX_DEPTH) return 'BsonNull.Value'
    if (isBson(value)) return this.bsonValue(value, depth)
    if (isDate(value)) return this.date(value)
    if (isRegExp(value)) return this.regex(value.source, regExpBsonOptions(value))
    if (Array.isArray(value)) {
      if (value.length === 0) return 'new BsonArray()'
      return {
        open: 'new BsonArray {',
        close: '}',
        pad: true,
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
    if (entries.length === 0) return 'new BsonDocument()'
    return {
      open: 'new BsonDocument {',
      close: '}',
      pad: true,
      items: entries.map(([key, item]) => ({
        prefix: '',
        value: wrapNode(`{ ${csString(key)}, `, item, ' }')
      }))
    }
  }

  private inline(value: unknown, depth: number): string {
    return printNode(this.convert(value, depth), { ...STYLE, maxWidth: Infinity })
  }

  private date(value: Date): string {
    const time = value.getTime()
    if (Number.isNaN(time)) return 'BsonNull.Value'
    const parts = utcParts(value)
    if (parts.year < 1 || parts.year > 9999) {
      return `new BsonDateTime(${time}) /* ${value.toISOString()} */`
    }
    const args = [
      parts.year,
      parts.month,
      parts.day,
      parts.hours,
      parts.minutes,
      parts.seconds,
      ...(parts.milliseconds === 0 ? [] : [parts.milliseconds]),
      'DateTimeKind.Utc'
    ].join(', ')
    return `new BsonDateTime(new DateTime(${args}))`
  }

  private regex(pattern: string, options: string): string {
    const args = [csPattern(pattern)]
    if (options !== '') args.push(csString(options))
    return `new BsonRegularExpression(${args.join(', ')})`
  }

  private bsonValue(value: BsonLike, depth: number): CodeNode {
    switch (value._bsontype) {
      case 'ObjectId':
      case 'ObjectID':
        return `ObjectId.Parse(${csString(objectIdHex(value))})`
      case 'Int32':
        return String(Number(value.value))
      case 'Double':
        return csDouble(Number(value.value))
      case 'Long':
        return `new BsonInt64(${bsonString(value)})`
      case 'Decimal128':
        return `new BsonDecimal128(Decimal128.Parse(${csString(bsonString(value))}))`
      case 'Binary': {
        const binary = binaryInfo(value)
        if (binary.uuid !== null) {
          return `new BsonBinaryData(Guid.Parse(${csString(binary.uuid)}), GuidRepresentation.Standard)`
        }
        const name = BINARY_SUBTYPES[binary.subtype]
        const subtype =
          name === undefined ? `(BsonBinarySubType)${binary.subtype}` : `BsonBinarySubType.${name}`
        const data =
          binary.hex === ''
            ? 'Array.Empty<byte>()'
            : `Convert.FromHexString(${csString(binary.hex)})`
        return `new BsonBinaryData(${data}, ${subtype})`
      }
      case 'Timestamp':
        return `new BsonTimestamp(${String(value.t)}, ${String(value.i)})`
      case 'BSONRegExp':
        return this.regex(String(value.pattern), String(value.options))
      case 'MinKey':
        return 'BsonMinKey.Value'
      case 'MaxKey':
        return 'BsonMaxKey.Value'
      case 'Code': {
        const code = csString(String(value.code))
        if (!value.scope) return `new BsonJavaScript(${code})`
        return `new BsonJavaScriptWithScope(${code}, ${this.inline(value.scope, depth + 1)})`
      }
      case 'BSONSymbol':
      case 'Symbol':
        return `BsonSymbolTable.Lookup(${csString(String(value.value))})`
      case 'DBRef': {
        // MongoDBRef needs a serializer: a DBRef is written as a document with $ref, $id, $db.
        const entries: [string, CodeNode][] = [
          ['$ref', csString(String(value.collection))],
          ['$id', this.convert(value.oid, depth + 1)]
        ]
        if (typeof value.db === 'string') entries.push(['$db', csString(value.db)])
        const fields = value.fields as Record<string, unknown> | undefined
        for (const [key, item] of Object.entries(fields ?? {})) {
          entries.push([key, this.convert(item, depth + 1)])
        }
        return this.elements(entries)
      }
      default:
        return 'BsonNull.Value'
    }
  }
}

export function buildFindCSharpCode(
  target: CodeTarget,
  query: QueryText,
  comments: CodeComments
): string {
  const parsed = parseQuery(query)
  const converter = new CSharpConverter()
  const indent = ' '.repeat(STYLE.indent)
  const body: string[] = []
  const assign = (name: string, node: CodeNode): void => {
    const head = `var ${name} = `
    body.push(`${head}${printNode(node, STYLE, 0, head.length)};`)
  }

  if (parsed.filter.state === 'value') {
    assign('filter', converter.document(parsed.filter.value, 0))
  } else {
    body.push(`// ${commentText(comments.invalidField('filter'))}`)
    body.push('var filter = new BsonDocument();')
  }
  const calls: string[] = []
  for (const kind of ['projection', 'sort'] as const) {
    const field = parsed[kind]
    if (field.state === 'value') {
      assign(kind, converter.document(field.value, 0))
      calls.push(kind === 'projection' ? 'Project(projection)' : 'Sort(sort)')
    } else if (field.state === 'invalid') {
      body.push(`// ${commentText(comments.invalidField(kind))}`)
    }
  }
  if (parsed.skip !== null) calls.push(`Skip(${parsed.skip})`)
  if (parsed.limit !== null) calls.push(`Limit(${parsed.limit})`)
  const head = 'var documents = '
  const chain = printChain('collection.Find(filter)', [...calls, 'ToList()'], {
    column: head.length + 1,
    maxWidth: STYLE.maxWidth,
    continuation: indent
  })

  return [
    'using System;',
    'using MongoDB.Bson;',
    'using MongoDB.Driver;',
    '',
    `// ${commentText(comments.connectionString)}`,
    'var client = new MongoClient("mongodb://localhost:27017");',
    `var collection = client.GetDatabase(${csString(target.database)})`,
    `${indent}.GetCollection<BsonDocument>(${csString(target.collection)});`,
    '',
    ...body,
    '',
    `${head}${chain};`,
    'foreach (var document in documents)',
    '{',
    `${indent}Console.WriteLine(document);`,
    '}',
    ''
  ].join('\n')
}
