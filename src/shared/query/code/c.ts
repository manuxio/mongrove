/**
 * Query Code for C with libmongoc and libbson. Documents are built with `BCON_NEW`: keys are
 * bare strings, values `BCON_*` macros, nested documents and arrays `"{" … "}"` and
 * `"[" … "]"`. Values that need a variable (ObjectId, Decimal128, binary bytes, the scope of
 * a code value) are declared before the statement that uses them, and freed at the end.
 */
import type { QueryText } from '../../types/query'
import {
  binaryInfo,
  bsonString,
  byteArray,
  commentText,
  cString,
  floatLiteral,
  hexByteLiterals,
  isBson,
  isDate,
  isInt32Number,
  isRegExp,
  MAX_DEPTH,
  objectIdHex,
  parseQuery,
  regExpBsonOptions,
  type BsonLike,
  type CodeComments,
  type CodeTarget
} from './common'

export const INDENT = '    '
export const MAX_WIDTH = 80
const INT64_MIN = '-9223372036854775808'

/** `bson_subtype_t` constants, by subtype. */
const BINARY_SUBTYPES: Record<number, string> = {
  0: 'BSON_SUBTYPE_BINARY',
  1: 'BSON_SUBTYPE_FUNCTION',
  2: 'BSON_SUBTYPE_BINARY_DEPRECATED',
  3: 'BSON_SUBTYPE_UUID_DEPRECATED',
  4: 'BSON_SUBTYPE_UUID',
  5: 'BSON_SUBTYPE_MD5',
  6: 'BSON_SUBTYPE_ENCRYPTED',
  128: 'BSON_SUBTYPE_USER'
}

function cDouble(value: number): string {
  if (Number.isNaN(value)) return 'NAN'
  if (value === Infinity) return 'INFINITY'
  if (value === -Infinity) return '-INFINITY'
  return floatLiteral(value)
}

/** An int64 literal; the minimum has no literal in C. */
function cInt64(text: string): string {
  return text === INT64_MIN ? 'INT64_MIN' : text
}

/**
 * A BCON argument list: a pair (`"key", BCON_INT32(1)`), a nested document or array (an
 * opening token, its children and a closing token) or a single array value.
 */
type BconNode =
  | { kind: 'value'; key: string | null; text: string }
  | { kind: 'nested'; key: string | null; open: string; close: string; children: BconNode[] }

function bconInline(node: BconNode): string {
  const key = node.key === null ? '' : `${cString(node.key)}, `
  if (node.kind === 'value') return key + node.text
  const children = node.children.map(bconInline)
  return [key + node.open, ...children, node.close].join(', ')
}

/** The lines of `nodes`, one pair per line, nested documents indented. */
export function bconLines(nodes: BconNode[], indent: string): string[] {
  const lines: string[] = []
  for (const node of nodes) {
    const key = node.key === null ? '' : `${cString(node.key)}, `
    const inline = bconInline(node)
    if (node.kind === 'value' || indent.length + inline.length + 1 <= MAX_WIDTH) {
      lines.push(`${indent}${inline},`)
      continue
    }
    lines.push(`${indent}${key}${node.open},`)
    lines.push(...bconLines(node.children, indent + INDENT))
    lines.push(`${indent}${node.close},`)
  }
  return lines
}

/** `BCON_NEW(…)` on one line when it fits, else one pair per line. */
function printBcon(nodes: BconNode[], column: number, indent: string): string {
  const inline = `BCON_NEW(${nodes.map(bconInline).join(', ')})`
  if (column + inline.length + 1 <= MAX_WIDTH) return inline
  const lines = bconLines(nodes, indent + INDENT)
  const last = lines.length - 1
  lines[last] = (lines[last] ?? '').replace(/,$/, ')')
  return `BCON_NEW(\n${lines.join('\n')}`
}

export class CConverter {
  /** Declarations written before the statement being built. */
  readonly declarations: string[] = []
  /** Cleanup calls for the variables declared. */
  readonly cleanup: string[] = []
  math = false
  private readonly counters = new Map<string, number>()

  private variable(prefix: string): string {
    const next = (this.counters.get(prefix) ?? 0) + 1
    this.counters.set(prefix, next)
    return `${prefix}_${next}`
  }

  document(value: Record<string, unknown>, depth: number): BconNode[] {
    return Object.entries(value).map(([key, item]) => this.convert(key, item, depth + 1))
  }

  convert(key: string | null, value: unknown, depth: number): BconNode {
    const plain = (text: string): BconNode => ({ kind: 'value', key, text })
    switch (typeof value) {
      case 'string':
        return plain(`BCON_UTF8(${cString(value)})`)
      case 'number':
        // The Node.js driver stores integers in the int32 range as Int32, the rest as Double.
        return plain(isInt32Number(value) ? `BCON_INT32(${value})` : this.double(value))
      case 'boolean':
        return plain(`BCON_BOOL(${String(value)})`)
      case 'bigint':
        return plain(`BCON_INT64(${cInt64(value.toString())})`)
      case 'undefined':
        return plain('BCON_NULL')
      default:
        break
    }
    if (value === null || typeof value !== 'object' || depth > MAX_DEPTH) return plain('BCON_NULL')
    if (isBson(value)) return this.bsonValue(key, value, depth)
    if (isDate(value)) {
      const time = value.getTime()
      if (Number.isNaN(time)) return plain('BCON_NULL')
      return plain(`BCON_DATE_TIME(${time}) /* ${value.toISOString()} */`)
    }
    if (isRegExp(value)) return plain(this.regex(value.source, regExpBsonOptions(value)))
    if (Array.isArray(value)) {
      return {
        kind: 'nested',
        key,
        open: '"["',
        close: '"]"',
        children: value.map((item) => this.convert(null, item, depth + 1))
      }
    }
    const children = this.document(value as Record<string, unknown>, depth)
    return { kind: 'nested', key, open: '"{"', close: '"}"', children }
  }

  private double(value: number): string {
    if (!Number.isFinite(value)) this.math = true
    return `BCON_DOUBLE(${cDouble(value)})`
  }

  private regex(pattern: string, options: string): string {
    return `BCON_REGEX(${cString(pattern)}, ${cString(options)})`
  }

  private bsonValue(key: string | null, value: BsonLike, depth: number): BconNode {
    const plain = (text: string): BconNode => ({ kind: 'value', key, text })
    switch (value._bsontype) {
      case 'ObjectId':
      case 'ObjectID': {
        const name = this.variable('oid')
        this.declarations.push(
          `bson_oid_t ${name};`,
          `bson_oid_init_from_string(&${name}, ${cString(objectIdHex(value))});`
        )
        return plain(`BCON_OID(&${name})`)
      }
      case 'Int32':
        return plain(`BCON_INT32(${Number(value.value)})`)
      case 'Double':
        return plain(this.double(Number(value.value)))
      case 'Long':
        return plain(`BCON_INT64(${cInt64(bsonString(value))})`)
      case 'Decimal128': {
        const name = this.variable('decimal')
        this.declarations.push(
          `bson_decimal128_t ${name};`,
          `bson_decimal128_from_string(${cString(bsonString(value))}, &${name});`
        )
        return plain(`BCON_DECIMAL128(&${name})`)
      }
      case 'Binary': {
        const binary = binaryInfo(value)
        const name = this.variable('binary')
        const bytes = hexByteLiterals(binary.hex)
        // A C array cannot be empty: one unused byte, with a length of 0.
        this.declarations.push(
          bytes.length === 0
            ? `const uint8_t ${name}[1] = {0};`
            : byteArray('const uint8_t', name, bytes, INDENT, MAX_WIDTH)
        )
        const subtype = BINARY_SUBTYPES[binary.subtype] ?? `(bson_subtype_t) ${binary.subtype}`
        const length = bytes.length === 0 ? '0' : `sizeof ${name}`
        return plain(`BCON_BIN(${subtype}, ${name}, ${length})`)
      }
      case 'Timestamp':
        return plain(`BCON_TIMESTAMP(${String(value.t)}, ${String(value.i)})`)
      case 'BSONRegExp':
        return plain(this.regex(String(value.pattern), String(value.options)))
      case 'MinKey':
        return plain('BCON_MINKEY')
      case 'MaxKey':
        return plain('BCON_MAXKEY')
      case 'Code': {
        const code = cString(String(value.code))
        if (!value.scope) return plain(`BCON_CODE(${code})`)
        const name = this.variable('scope')
        const scope = this.document(value.scope as Record<string, unknown>, depth + 1)
        const head = `bson_t *${name} = `
        this.declarations.push(`${head}${printBcon(scope, INDENT.length + head.length, INDENT)};`)
        this.cleanup.push(`bson_destroy(${name});`)
        return plain(`BCON_CODEWSCOPE(${code}, ${name})`)
      }
      case 'BSONSymbol':
      case 'Symbol':
        return plain(`BCON_SYMBOL(${cString(String(value.value))})`)
      case 'DBRef': {
        // libbson has no DBRef helper: a DBRef is a document with $ref, $id and $db.
        const children: BconNode[] = [
          { kind: 'value', key: '$ref', text: `BCON_UTF8(${cString(String(value.collection))})` },
          this.convert('$id', value.oid, depth + 1)
        ]
        if (typeof value.db === 'string') {
          children.push({ kind: 'value', key: '$db', text: `BCON_UTF8(${cString(value.db)})` })
        }
        const fields = value.fields as Record<string, unknown> | undefined
        for (const [field, item] of Object.entries(fields ?? {})) {
          children.push(this.convert(field, item, depth + 1))
        }
        return { kind: 'nested', key, open: '"{"', close: '"}"', children }
      }
      default:
        return plain('BCON_NULL')
    }
  }
}

export function buildFindCCode(
  target: CodeTarget,
  query: QueryText,
  comments: CodeComments
): string {
  const parsed = parseQuery(query)
  const converter = new CConverter()
  const body: string[] = []
  const flush = (): void => {
    body.push(...converter.declarations.map((line) => INDENT + line))
    converter.declarations.length = 0
  }
  const assign = (name: string, nodes: BconNode[]): void => {
    const head = `${INDENT}bson_t *${name} = `
    const statement = `${head}${printBcon(nodes, head.length, INDENT)};`
    flush()
    body.push(statement)
  }

  if (parsed.filter.state === 'value') {
    const nodes = converter.document(parsed.filter.value, 0)
    if (nodes.length > 0) assign('filter', nodes)
    else body.push(`${INDENT}bson_t *filter = bson_new();`)
  } else {
    body.push(`${INDENT}// ${commentText(comments.invalidField('filter'))}`)
    body.push(`${INDENT}bson_t *filter = bson_new();`)
  }
  const options: BconNode[] = []
  for (const kind of ['projection', 'sort'] as const) {
    const field = parsed[kind]
    if (field.state === 'value') {
      const children = converter.document(field.value, 0)
      options.push({ kind: 'nested', key: kind, open: '"{"', close: '"}"', children })
    } else if (field.state === 'invalid') {
      body.push(`${INDENT}// ${commentText(comments.invalidField(kind))}`)
    }
  }
  if (parsed.skip !== null) {
    options.push({ kind: 'value', key: 'skip', text: `BCON_INT64(${parsed.skip})` })
  }
  if (parsed.limit !== null) {
    options.push({ kind: 'value', key: 'limit', text: `BCON_INT64(${parsed.limit})` })
  }
  if (options.length > 0) assign('opts', options)
  const opts = options.length > 0 ? 'opts' : 'NULL'

  const two = INDENT.repeat(2)
  const cleanup = [
    'mongoc_cursor_destroy(cursor);',
    ...(options.length > 0 ? ['bson_destroy(opts);'] : []),
    'bson_destroy(filter);',
    ...converter.cleanup,
    'mongoc_collection_destroy(collection);',
    'mongoc_client_destroy(client);',
    'mongoc_cleanup();'
  ]
  const includes = [
    ...(converter.math ? ['#include <math.h>'] : []),
    '#include <stdio.h>',
    '',
    '#include <mongoc/mongoc.h>'
  ]

  return [
    ...includes,
    '',
    'int main(void)',
    '{',
    `${INDENT}mongoc_init();`,
    '',
    `${INDENT}// ${commentText(comments.connectionString)}`,
    `${INDENT}mongoc_client_t *client = mongoc_client_new("mongodb://localhost:27017");`,
    `${INDENT}mongoc_collection_t *collection =`,
    `${two}mongoc_client_get_collection(client, ${cString(target.database)}, ${cString(target.collection)});`,
    '',
    ...body,
    '',
    `${INDENT}mongoc_cursor_t *cursor =`,
    `${two}mongoc_collection_find_with_opts(collection, filter, ${opts}, NULL);`,
    `${INDENT}const bson_t *document;`,
    `${INDENT}while (mongoc_cursor_next(cursor, &document)) {`,
    `${two}char *json = bson_as_relaxed_extended_json(document, NULL);`,
    `${two}printf("%s\\n", json);`,
    `${two}bson_free(json);`,
    `${INDENT}}`,
    '',
    `${INDENT}bson_error_t error;`,
    `${INDENT}if (mongoc_cursor_error(cursor, &error)) {`,
    `${two}fprintf(stderr, "%s\\n", error.message);`,
    `${INDENT}}`,
    '',
    ...cleanup.map((line) => INDENT + line),
    `${INDENT}return 0;`,
    '}',
    ''
  ].join('\n')
}
