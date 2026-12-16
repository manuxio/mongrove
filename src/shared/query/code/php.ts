/**
 * Query Code for PHP with the `mongodb/mongodb` library. Documents are PHP arrays
 * (`['key' => value]`); an empty or list-like document is cast with `(object)` so it is not
 * stored as a BSON array. BSON types come from `MongoDB\BSON`.
 */
import type { QueryText } from '../../types/query'
import {
  binaryInfo,
  bsonString,
  commentText,
  floatLiteral,
  hasListKeys,
  isBson,
  isDate,
  isInt32Number,
  isRegExp,
  isSafeIntegerString,
  MAX_DEPTH,
  objectIdHex,
  parseQuery,
  printNode,
  regExpBsonOptions,
  type BsonLike,
  type CodeComments,
  type CodeItem,
  type CodeNode,
  type CodeTarget,
  type PrintStyle
} from './common'

export const STYLE: PrintStyle = { indent: 4, maxWidth: 80, trailingComma: true }

const DOUBLE_QUOTED_ESCAPES: Record<string, string> = {
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
  '\v': '\\v',
  '\f': '\\f',
  '\u001b': '\\e',
  '\\': '\\\\',
  '"': '\\"',
  $: '\\$'
}

/**
 * A PHP string literal: single-quoted, or double-quoted with escapes when the text contains
 * control characters (which single quotes cannot escape).
 */
export function phpString(value: string): string {
  // eslint-disable-next-line no-control-regex -- control characters need escapes
  if (!/[\u0000-\u001f\u007f]/.test(value)) {
    return `'${value.replace(/[\\']/g, (ch) => `\\${ch}`)}'`
  }
  // eslint-disable-next-line no-control-regex -- control characters need escapes
  const body = value.replace(/[\u0000-\u001f\u007f\\"$]/g, (ch) => {
    const known = DOUBLE_QUOTED_ESCAPES[ch]
    return known ?? `\\x${ch.charCodeAt(0).toString(16).padStart(2, '0')}`
  })
  return `"${body}"`
}

function phpFloat(value: number): string {
  if (Number.isNaN(value)) return 'NAN'
  if (value === Infinity) return 'INF'
  if (value === -Infinity) return '-INF'
  return floatLiteral(value)
}

function phpInt64(text: string): string {
  return isSafeIntegerString(text) ? text : phpString(text)
}

export class PhpConverter {
  /** Short names of the `MongoDB\BSON` classes used. */
  readonly bson = new Set<string>()

  private use(name: string): string {
    this.bson.add(name)
    return name
  }

  convert(value: unknown, depth = 0): CodeNode {
    switch (typeof value) {
      case 'string':
        return phpString(value)
      case 'number':
        // The Node.js driver stores integers in the int32 range as Int32, the rest as Double.
        return isInt32Number(value) ? String(value) : phpFloat(value)
      case 'boolean':
        return String(value)
      case 'bigint':
        return `new ${this.use('Int64')}(${phpInt64(value.toString())})`
      case 'undefined':
        return 'null'
      default:
        break
    }
    if (value === null || typeof value !== 'object' || depth > MAX_DEPTH) return 'null'
    if (isBson(value)) return this.bsonValue(value, depth)
    if (isDate(value)) {
      const time = value.getTime()
      if (Number.isNaN(time)) return 'null'
      return `new ${this.use('UTCDateTime')}(${time}) /* ${value.toISOString()} */`
    }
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

  /** `topLevel`: a query argument, where an empty array is read as an empty document. */
  document(value: Record<string, unknown>, depth: number, topLevel = false): CodeNode {
    const keys = Object.keys(value)
    const items: CodeItem[] = keys.map((key) => ({
      prefix: `${phpString(key)} => `,
      value: this.convert(value[key], depth + 1)
    }))
    const asObject = keys.length === 0 ? !topLevel : hasListKeys(keys)
    return { open: asObject ? '(object) [' : '[', close: ']', pad: false, items }
  }

  private inline(value: unknown, depth: number): string {
    return printNode(this.convert(value, depth), { ...STYLE, maxWidth: Infinity })
  }

  private regex(pattern: string, options: string): string {
    const args = [phpString(pattern)]
    if (options !== '') args.push(phpString(options))
    return `new ${this.use('Regex')}(${args.join(', ')})`
  }

  private bsonValue(value: BsonLike, depth: number): CodeNode {
    switch (value._bsontype) {
      case 'ObjectId':
      case 'ObjectID':
        return `new ${this.use('ObjectId')}(${phpString(objectIdHex(value))})`
      case 'Int32':
        return String(Number(value.value))
      case 'Double':
        return phpFloat(Number(value.value))
      case 'Long':
        return `new ${this.use('Int64')}(${phpInt64(bsonString(value))})`
      case 'Decimal128':
        return `new ${this.use('Decimal128')}(${phpString(bsonString(value))})`
      case 'Binary': {
        const binary = binaryInfo(value)
        const binaryClass = this.use('Binary')
        const subtype =
          binary.subtype === 4
            ? 'Binary::TYPE_UUID'
            : binary.subtype === 0
              ? 'Binary::TYPE_GENERIC'
              : String(binary.subtype)
        return `new ${binaryClass}(hex2bin(${phpString(binary.hex)}), ${subtype})`
      }
      case 'Timestamp':
        // PHP takes the increment first.
        return `new ${this.use('Timestamp')}(${String(value.i)}, ${String(value.t)})`
      case 'BSONRegExp':
        return this.regex(String(value.pattern), String(value.options))
      case 'MinKey':
        return `new ${this.use('MinKey')}()`
      case 'MaxKey':
        return `new ${this.use('MaxKey')}()`
      case 'Code': {
        const args = [phpString(String(value.code))]
        if (value.scope) args.push(this.inline(value.scope, depth + 1))
        return `new ${this.use('Javascript')}(${args.join(', ')})`
      }
      case 'BSONSymbol':
      case 'Symbol':
        // The PHP driver cannot create symbols (a deprecated type): use a string.
        return phpString(String(value.value))
      case 'DBRef': {
        // No DBRef class in PHP: a DBRef is a document with $ref, $id and $db.
        const items: CodeItem[] = [
          { prefix: `'$ref' => `, value: phpString(String(value.collection)) },
          { prefix: `'$id' => `, value: this.convert(value.oid, depth + 1) }
        ]
        if (typeof value.db === 'string') {
          items.push({ prefix: `'$db' => `, value: phpString(value.db) })
        }
        const fields = value.fields as Record<string, unknown> | undefined
        for (const [key, item] of Object.entries(fields ?? {})) {
          items.push({ prefix: `${phpString(key)} => `, value: this.convert(item, depth + 1) })
        }
        return { open: '[', close: ']', pad: false, items }
      }
      default:
        return 'null'
    }
  }
}

export function buildFindPhpCode(
  target: CodeTarget,
  query: QueryText,
  comments: CodeComments
): string {
  const parsed = parseQuery(query)
  const converter = new PhpConverter()
  const body: string[] = []

  if (parsed.filter.state === 'value') {
    const head = '$filter = '
    body.push(
      `${head}${printNode(converter.document(parsed.filter.value, 0, true), STYLE, 0, head.length)};`
    )
  } else {
    body.push(`// ${commentText(comments.invalidField('filter'))}`)
    body.push('$filter = [];')
  }
  const options: CodeItem[] = []
  for (const kind of ['projection', 'sort'] as const) {
    const field = parsed[kind]
    if (field.state === 'value') {
      options.push({ prefix: `'${kind}' => `, value: converter.document(field.value, 0, true) })
    } else if (field.state === 'invalid') {
      body.push(`// ${commentText(comments.invalidField(kind))}`)
    }
  }
  if (parsed.skip !== null) options.push({ prefix: `'skip' => `, value: String(parsed.skip) })
  if (parsed.limit !== null) options.push({ prefix: `'limit' => `, value: String(parsed.limit) })
  if (options.length > 0) {
    const head = '$options = '
    const node: CodeNode = { open: '[', close: ']', pad: false, items: options }
    body.push(`${head}${printNode(node, STYLE, 0, head.length)};`)
  }
  const args = options.length > 0 ? '$filter, $options' : '$filter'
  body.push(
    '',
    `$cursor = $collection->find(${args});`,
    'foreach ($cursor as $document) {',
    '    var_dump($document);',
    '}'
  )

  const uses = [...[...converter.bson].map((name) => `MongoDB\\BSON\\${name}`), 'MongoDB\\Client']
  return [
    '<?php',
    '',
    "require 'vendor/autoload.php';",
    '',
    ...uses.sort().map((name) => `use ${name};`),
    '',
    `// ${commentText(comments.connectionString)}`,
    `$client = new Client('mongodb://localhost:27017');`,
    `$collection = $client->selectCollection(${phpString(target.database)}, ${phpString(target.collection)});`,
    '',
    ...body,
    ''
  ].join('\n')
}
