/**
 * Query Code for C++ with mongocxx and bsoncxx. Documents use the basic builder
 * (`make_document(kvp("a", 1))`, `make_array(…)`); BSON types are `bsoncxx::types::b_*`
 * values, `bsoncxx::oid` and `bsoncxx::decimal128`. Binary bytes are declared as arrays
 * before the statement that uses them.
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
  printNode,
  regExpBsonOptions,
  wellFormed,
  wrapNode,
  type BsonLike,
  type CodeComments,
  type CodeNode,
  type CodeTarget,
  type PrintStyle
} from './common'

export const STYLE: PrintStyle = { indent: 4, maxWidth: 80, trailingComma: false }
const INT64_MIN = '-9223372036854775808'
const TYPES = 'bsoncxx::types::'

/** `bsoncxx::binary_sub_type` members, by subtype. */
const BINARY_SUBTYPES: Record<number, string> = {
  0: 'k_binary',
  1: 'k_function',
  2: 'k_binary_deprecated',
  3: 'k_uuid_deprecated',
  4: 'k_uuid',
  5: 'k_md5',
  6: 'k_encrypted',
  128: 'k_user'
}

/** A raw string (`R"(a\d+)"`) when that keeps a regex pattern readable. */
function cppPattern(value: string): string {
  // eslint-disable-next-line no-control-regex -- control characters need escapes
  const needsEscapes = /[\u0000-\u001f\u007f]/.test(value) || wellFormed(value) !== value
  if (needsEscapes || !value.includes('\\')) return cString(value)
  let delimiter = ''
  while (value.includes(`)${delimiter}"`)) delimiter += 'x'
  return `R"${delimiter}(${value})${delimiter}"`
}

export class CppConverter {
  /** Headers to include. */
  readonly headers = new Set<string>(['bsoncxx/builder/basic/document.hpp'])
  /** Declarations written before the statement being built. */
  readonly declarations: string[] = []
  array = false
  private binaries = 0

  private type(name: string): string {
    this.headers.add('bsoncxx/types.hpp')
    return TYPES + name
  }

  convert(value: unknown, depth = 0): CodeNode {
    switch (typeof value) {
      case 'string':
        return cString(value)
      case 'number':
        // The Node.js driver stores integers in the int32 range as Int32, the rest as Double.
        return isInt32Number(value) ? String(value) : this.double(value)
      case 'boolean':
        return String(value)
      case 'bigint':
        return this.int64(value.toString())
      case 'undefined':
        return `${this.type('b_null')}{}`
      default:
        break
    }
    if (value === null || typeof value !== 'object' || depth > MAX_DEPTH) {
      return `${this.type('b_null')}{}`
    }
    if (isBson(value)) return this.bsonValue(value, depth)
    if (isDate(value)) {
      const time = value.getTime()
      if (Number.isNaN(time)) return `${this.type('b_null')}{}`
      this.headers.add('chrono')
      return `${this.type('b_date')}{std::chrono::milliseconds{${time}}} /* ${value.toISOString()} */`
    }
    if (isRegExp(value)) return this.regex(value.source, regExpBsonOptions(value))
    if (Array.isArray(value)) {
      this.array = true
      return {
        open: 'make_array(',
        close: ')',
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
      open: 'make_document(',
      close: ')',
      pad: false,
      items: entries.map(([key, item]) => ({
        prefix: '',
        value: wrapNode(`kvp(${cString(key)}, `, item, ')')
      }))
    }
  }

  private inline(value: unknown, depth: number): string {
    return printNode(this.convert(value, depth), { ...STYLE, maxWidth: Infinity })
  }

  private double(value: number): string {
    if (Number.isFinite(value)) return floatLiteral(value)
    this.headers.add('limits')
    if (Number.isNaN(value)) return 'std::numeric_limits<double>::quiet_NaN()'
    return value > 0
      ? 'std::numeric_limits<double>::infinity()'
      : '-std::numeric_limits<double>::infinity()'
  }

  private int64(text: string): string {
    if (text === INT64_MIN) {
      this.headers.add('cstdint')
      this.headers.add('limits')
      return `${this.type('b_int64')}{std::numeric_limits<std::int64_t>::min()}`
    }
    return `${this.type('b_int64')}{${text}}`
  }

  private regex(pattern: string, options: string): string {
    const args = [cppPattern(pattern)]
    if (options !== '') args.push(cString(options))
    return `${this.type('b_regex')}{${args.join(', ')}}`
  }

  private bsonValue(value: BsonLike, depth: number): CodeNode {
    switch (value._bsontype) {
      case 'ObjectId':
      case 'ObjectID':
        this.headers.add('bsoncxx/oid.hpp')
        return `bsoncxx::oid{${cString(objectIdHex(value))}}`
      case 'Int32':
        return String(Number(value.value))
      case 'Double':
        return this.double(Number(value.value))
      case 'Long':
        return this.int64(bsonString(value))
      case 'Decimal128':
        this.headers.add('bsoncxx/decimal128.hpp')
        return `${this.type('b_decimal128')}{bsoncxx::decimal128{${cString(bsonString(value))}}}`
      case 'Binary': {
        const binary = binaryInfo(value)
        const bytes = hexByteLiterals(binary.hex)
        this.binaries += 1
        const name = `binary_${this.binaries}`
        this.headers.add('cstdint')
        // A C++ array cannot be empty: one unused byte, with a size of 0.
        this.declarations.push(
          bytes.length === 0
            ? `const std::uint8_t ${name}[1] = {};`
            : byteArray('const std::uint8_t', name, bytes, ' '.repeat(STYLE.indent), STYLE.maxWidth)
        )
        const subtype =
          BINARY_SUBTYPES[binary.subtype] === undefined
            ? `static_cast<bsoncxx::binary_sub_type>(${binary.subtype})`
            : `bsoncxx::binary_sub_type::${BINARY_SUBTYPES[binary.subtype]}`
        const size = bytes.length === 0 ? '0' : `sizeof ${name}`
        return `${this.type('b_binary')}{${subtype}, ${size}, ${name}}`
      }
      case 'Timestamp':
        // b_timestamp holds the increment first.
        return `${this.type('b_timestamp')}{${String(value.i)}, ${String(value.t)}}`
      case 'BSONRegExp':
        return this.regex(String(value.pattern), String(value.options))
      case 'MinKey':
        return `${this.type('b_minkey')}{}`
      case 'MaxKey':
        return `${this.type('b_maxkey')}{}`
      case 'Code': {
        const code = cString(String(value.code))
        if (!value.scope) return `${this.type('b_code')}{${code}}`
        const scope = this.inline(value.scope, depth + 1)
        return `${this.type('b_codewscope')}{${code}, ${scope}.view()}`
      }
      case 'BSONSymbol':
      case 'Symbol':
        return `${this.type('b_symbol')}{${cString(String(value.value))}}`
      case 'DBRef': {
        // bsoncxx has no DBRef type: a DBRef is a document with $ref, $id and $db.
        const entries: [string, CodeNode][] = [
          ['$ref', cString(String(value.collection))],
          ['$id', this.convert(value.oid, depth + 1)]
        ]
        if (typeof value.db === 'string') entries.push(['$db', cString(value.db)])
        const fields = value.fields as Record<string, unknown> | undefined
        for (const [key, item] of Object.entries(fields ?? {})) {
          entries.push([key, this.convert(item, depth + 1)])
        }
        return this.elements(entries)
      }
      default:
        return `${this.type('b_null')}{}`
    }
  }
}

export function buildFindCppCode(
  target: CodeTarget,
  query: QueryText,
  comments: CodeComments
): string {
  const parsed = parseQuery(query)
  const converter = new CppConverter()
  const indent = ' '.repeat(STYLE.indent)
  const body: string[] = []
  const flush = (): void => {
    body.push(...converter.declarations.map((line) => indent + line))
    converter.declarations.length = 0
  }

  if (parsed.filter.state === 'value') {
    const node = converter.document(parsed.filter.value, 0)
    const head = `${indent}auto filter = `
    flush()
    body.push(`${head}${printNode(node, STYLE, 1, head.length)};`)
  } else {
    body.push(`${indent}// ${commentText(comments.invalidField('filter'))}`)
    body.push(`${indent}auto filter = make_document();`)
  }
  const options: string[] = []
  for (const kind of ['projection', 'sort'] as const) {
    const field = parsed[kind]
    if (field.state === 'value') {
      const node = converter.document(field.value, 0)
      const head = `${indent}opts.${kind}(`
      flush()
      options.push(`${head}${printNode(node, STYLE, 1, head.length)});`)
    } else if (field.state === 'invalid') {
      body.push(`${indent}// ${commentText(comments.invalidField(kind))}`)
    }
  }
  if (parsed.skip !== null) options.push(`${indent}opts.skip(${parsed.skip});`)
  if (parsed.limit !== null) options.push(`${indent}opts.limit(${parsed.limit});`)
  if (options.length > 0) {
    body.push(`${indent}mongocxx::options::find opts{};`, ...options)
  }
  const args = options.length > 0 ? 'filter.view(), opts' : 'filter.view()'

  const headers = [...converter.headers]
  if (converter.array) headers.push('bsoncxx/builder/basic/array.hpp')
  headers.push(
    'bsoncxx/builder/basic/kvp.hpp',
    'bsoncxx/json.hpp',
    'mongocxx/client.hpp',
    'mongocxx/instance.hpp',
    'mongocxx/uri.hpp'
  )
  if (options.length > 0) headers.push('mongocxx/options/find.hpp')
  const std = ['iostream', ...headers.filter((name) => !name.includes('/'))].sort()
  const libraries = headers.filter((name) => name.includes('/')).sort()
  const usings = ['kvp', ...(converter.array ? ['make_array'] : []), 'make_document']
  const two = indent.repeat(2)

  return [
    ...std.map((name) => `#include <${name}>`),
    '',
    ...libraries.map((name) => `#include <${name}>`),
    '',
    ...usings.map((name) => `using bsoncxx::builder::basic::${name};`),
    '',
    'int main() {',
    `${indent}mongocxx::instance instance{};`,
    '',
    `${indent}// ${commentText(comments.connectionString)}`,
    `${indent}mongocxx::client client{mongocxx::uri{"mongodb://localhost:27017"}};`,
    `${indent}auto collection = client[${cString(target.database)}][${cString(target.collection)}];`,
    '',
    ...body,
    '',
    `${indent}for (auto&& document : collection.find(${args})) {`,
    `${two}std::cout << bsoncxx::to_json(document) << std::endl;`,
    `${indent}}`,
    '}',
    ''
  ].join('\n')
}
