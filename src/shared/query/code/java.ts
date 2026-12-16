/**
 * Query Code for Java with the synchronous driver (`mongodb-driver-sync`). Documents are
 * `org.bson.Document`s built with `new Document(key, value).append(…)`, arrays
 * `Arrays.asList(…)` (which, unlike `List.of`, accepts `null`). Values keep their BSON type:
 * `5` is an Integer (Int32), `5L` a Long (Int64), doubles always have a decimal point, and
 * BSON types come from `org.bson` (`ObjectId`, `Decimal128`, `Binary`, `BsonTimestamp`…).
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
  regExpBsonOptions,
  wellFormed,
  type BsonLike,
  type CodeComments,
  type CodeTarget
} from './common'

export const INDENT = 4
export const MAX_WIDTH = 100

/** Classes and the package they are imported from. */
export const IMPORTS: Record<string, string> = {
  Arrays: 'java.util.Arrays',
  Base64: 'java.util.Base64',
  Binary: 'org.bson.types.Binary',
  BsonBinary: 'org.bson.BsonBinary',
  BsonRegularExpression: 'org.bson.BsonRegularExpression',
  BsonTimestamp: 'org.bson.BsonTimestamp',
  Code: 'org.bson.types.Code',
  CodeWithScope: 'org.bson.types.CodeWithScope',
  DBRef: 'com.mongodb.DBRef',
  Date: 'java.util.Date',
  Decimal128: 'org.bson.types.Decimal128',
  Instant: 'java.time.Instant',
  MaxKey: 'org.bson.types.MaxKey',
  MinKey: 'org.bson.types.MinKey',
  ObjectId: 'org.bson.types.ObjectId',
  Symbol: 'org.bson.types.Symbol',
  UUID: 'java.util.UUID'
}

/** A Java string literal (JSON escapes are valid Java escapes). */
export function javaString(value: string): string {
  return JSON.stringify(wellFormed(value))
}

function javaDouble(value: number): string {
  if (Number.isNaN(value)) return 'Double.NaN'
  if (value === Infinity) return 'Double.POSITIVE_INFINITY'
  if (value === -Infinity) return 'Double.NEGATIVE_INFINITY'
  return floatLiteral(value)
}

/** A Java value: an expression, a Document (`append` chain) or a list (`Arrays.asList`). */
export type JavaNode =
  | { kind: 'atom'; text: string }
  | { kind: 'document'; entries: [string, JavaNode][] }
  | { kind: 'list'; items: JavaNode[] }

const atom = (text: string): JavaNode => ({ kind: 'atom', text })

/** A lone `null` argument would be read as the varargs array itself: cast it. */
function listItems(items: JavaNode[]): string[] {
  const texts = items.map(inline)
  return texts.length === 1 && texts[0] === 'null' ? ['(Object) null'] : texts
}

function inline(node: JavaNode): string {
  switch (node.kind) {
    case 'atom':
      return node.text
    case 'list':
      return `Arrays.asList(${listItems(node.items).join(', ')})`
    case 'document': {
      const [first, ...rest] = node.entries
      if (first === undefined) return 'new Document()'
      return [
        `new Document(${javaString(first[0])}, ${inline(first[1])})`,
        ...rest.map(([key, value]) => `.append(${javaString(key)}, ${inline(value)})`)
      ].join('')
    }
  }
}

/**
 * Prints `node` on one line when it fits from `column`, else a document as one `.append`
 * per line and a list as one item per line, indented from `indent`.
 */
export function print(node: JavaNode, indent: number, column: number): string {
  const text = inline(node)
  if (node.kind === 'atom' || column + text.length <= MAX_WIDTH) return text
  const inner = indent + 2 * INDENT
  const pad = ' '.repeat(inner)
  if (node.kind === 'list') {
    if (node.items.length === 0) return text
    const items = node.items.map((item) => pad + print(item, inner, inner))
    return `Arrays.asList(\n${items.join(',\n')})`
  }
  const lines = node.entries.map(([key, value], index) => {
    const head =
      index === 0 ? `new Document(${javaString(key)}, ` : `${pad}.append(${javaString(key)}, `
    // A list as first value shares the line of `new Document(`: its items are indented once.
    const valueIndent = index === 0 && value.kind === 'list' ? indent : inner
    const start = index === 0 ? column : 0
    return `${head}${print(value, valueIndent, start + head.length)})`
  })
  return lines.join('\n')
}

export class JavaConverter {
  readonly imports = new Set<string>()

  private use(name: string): string {
    this.imports.add(name)
    return name
  }

  convert(value: unknown, depth = 0): JavaNode {
    switch (typeof value) {
      case 'string':
        return atom(javaString(value))
      case 'number':
        // The Node.js driver stores integers in the int32 range as Int32, the rest as Double.
        return atom(isInt32Number(value) ? String(value) : javaDouble(value))
      case 'boolean':
        return atom(String(value))
      case 'bigint':
        return atom(`${value.toString()}L`)
      case 'undefined':
        return atom('null')
      default:
        break
    }
    if (value === null || typeof value !== 'object' || depth > MAX_DEPTH) return atom('null')
    if (isBson(value)) return this.bsonValue(value, depth)
    if (isDate(value)) return atom(this.date(value))
    if (isRegExp(value)) return atom(this.regex(value.source, regExpBsonOptions(value)))
    if (Array.isArray(value)) {
      this.use('Arrays')
      return { kind: 'list', items: value.map((item) => this.convert(item, depth + 1)) }
    }
    return this.document(value as Record<string, unknown>, depth)
  }

  document(value: Record<string, unknown>, depth: number): JavaNode {
    return {
      kind: 'document',
      entries: Object.entries(value).map(([key, item]) => [key, this.convert(item, depth + 1)])
    }
  }

  private date(value: Date): string {
    const time = value.getTime()
    if (Number.isNaN(time)) return 'null'
    const year = value.getUTCFullYear()
    if (year < 0 || year > 9999)
      return `new ${this.use('Date')}(${time}L) /* ${value.toISOString()} */`
    return `${this.use('Date')}.from(${this.use('Instant')}.parse(${javaString(value.toISOString())}))`
  }

  private regex(pattern: string, options: string): string {
    const args = [javaString(pattern)]
    if (options !== '') args.push(javaString(options))
    return `new ${this.use('BsonRegularExpression')}(${args.join(', ')})`
  }

  private bsonValue(value: BsonLike, depth: number): JavaNode {
    switch (value._bsontype) {
      case 'ObjectId':
      case 'ObjectID':
        return atom(`new ${this.use('ObjectId')}(${javaString(objectIdHex(value))})`)
      case 'Int32':
        return atom(String(Number(value.value)))
      case 'Double':
        return atom(javaDouble(Number(value.value)))
      case 'Long':
        return atom(`${bsonString(value)}L`)
      case 'Decimal128':
        return atom(`${this.use('Decimal128')}.parse(${javaString(bsonString(value))})`)
      case 'Binary': {
        const binary = binaryInfo(value)
        if (binary.uuid !== null) {
          // A java.util.UUID needs a UUID representation in the client settings; a
          // BsonBinary built from it is always stored as a standard UUID (subtype 4).
          return atom(
            `new ${this.use('BsonBinary')}(${this.use('UUID')}.fromString(${javaString(binary.uuid)}))`
          )
        }
        const data = `${this.use('Base64')}.getDecoder().decode(${javaString(binary.base64)})`
        const binaryClass = this.use('Binary')
        return atom(
          binary.subtype === 0
            ? `new ${binaryClass}(${data})`
            : `new ${binaryClass}((byte) ${binary.subtype}, ${data})`
        )
      }
      case 'Timestamp':
        return atom(`new ${this.use('BsonTimestamp')}(${String(value.t)}, ${String(value.i)})`)
      case 'BSONRegExp':
        return atom(this.regex(String(value.pattern), String(value.options)))
      case 'MinKey':
        return atom(`new ${this.use('MinKey')}()`)
      case 'MaxKey':
        return atom(`new ${this.use('MaxKey')}()`)
      case 'Code': {
        const code = javaString(String(value.code))
        if (!value.scope) return atom(`new ${this.use('Code')}(${code})`)
        const scope = inline(this.convert(value.scope, depth + 1))
        return atom(`new ${this.use('CodeWithScope')}(${code}, ${scope})`)
      }
      case 'BSONSymbol':
      case 'Symbol':
        return atom(`new ${this.use('Symbol')}(${javaString(String(value.value))})`)
      case 'DBRef': {
        const fields = value.fields as Record<string, unknown> | undefined
        if (fields === undefined || Object.keys(fields).length === 0) {
          const id = inline(this.convert(value.oid, depth + 1))
          const collection = javaString(String(value.collection))
          const args =
            typeof value.db === 'string'
              ? `${javaString(value.db)}, ${collection}, ${id}`
              : `${collection}, ${id}`
          return atom(`new ${this.use('DBRef')}(${args})`)
        }
        // DBRef cannot hold extra fields: write the document with $ref, $id and $db.
        const entries: [string, JavaNode][] = [
          ['$ref', atom(javaString(String(value.collection)))],
          ['$id', this.convert(value.oid, depth + 1)]
        ]
        if (typeof value.db === 'string') entries.push(['$db', atom(javaString(value.db))])
        for (const [key, item] of Object.entries(fields)) {
          entries.push([key, this.convert(item, depth + 1)])
        }
        return { kind: 'document', entries }
      }
      default:
        return atom('null')
    }
  }
}

export function buildFindJavaCode(
  target: CodeTarget,
  query: QueryText,
  comments: CodeComments
): string {
  const parsed = parseQuery(query)
  const converter = new JavaConverter()
  const level = ' '.repeat(INDENT * 3)
  const body: string[] = []
  const assign = (name: string, value: Record<string, unknown>): void => {
    const head = `${level}Document ${name} = `
    body.push(`${head}${print(converter.document(value, 0), level.length, head.length)};`)
  }

  if (parsed.filter.state === 'value') {
    assign('filter', parsed.filter.value)
  } else {
    body.push(`${level}// ${commentText(comments.invalidField('filter'))}`)
    body.push(`${level}Document filter = new Document();`)
  }
  const calls: string[] = []
  for (const kind of ['projection', 'sort'] as const) {
    const field = parsed[kind]
    if (field.state === 'value') {
      assign(kind, field.value)
      calls.push(`${kind}(${kind})`)
    } else if (field.state === 'invalid') {
      body.push(`${level}// ${commentText(comments.invalidField(kind))}`)
    }
  }
  if (parsed.skip !== null) calls.push(`skip(${parsed.skip})`)
  if (parsed.limit !== null) calls.push(`limit(${parsed.limit})`)
  const head = `${level}FindIterable<Document> documents = `
  const chain = printChain('collection.find(filter)', calls, {
    column: head.length + 1,
    maxWidth: MAX_WIDTH,
    continuation: `${level}${' '.repeat(2 * INDENT)}`
  })

  const imports = [
    'com.mongodb.client.FindIterable',
    'com.mongodb.client.MongoClient',
    'com.mongodb.client.MongoClients',
    'com.mongodb.client.MongoCollection',
    'org.bson.Document',
    ...[...converter.imports].map((name) => IMPORTS[name] ?? name)
  ].sort()
  const one = ' '.repeat(INDENT)
  const two = one.repeat(2)
  const collectionHead = `${level}MongoCollection<Document> collection = `
  const collection = printChain(
    'client',
    [
      `getDatabase(${javaString(target.database)})`,
      `getCollection(${javaString(target.collection)})`
    ],
    { column: collectionHead.length + 1, maxWidth: MAX_WIDTH, continuation: level + two }
  )

  return [
    ...imports.map((name) => `import ${name};`),
    '',
    'public class Main {',
    `${one}public static void main(String[] args) {`,
    `${two}// ${commentText(comments.connectionString)}`,
    `${two}try (MongoClient client = MongoClients.create("mongodb://localhost:27017")) {`,
    `${collectionHead}${collection};`,
    '',
    ...body,
    '',
    `${head}${chain};`,
    `${level}for (Document document : documents) {`,
    `${level}${one}System.out.println(document.toJson());`,
    `${level}}`,
    `${two}}`,
    `${one}}`,
    '}',
    ''
  ].join('\n')
}
