/**
 * Query Code for Rust with the official `mongodb` crate 3.x (async, Tokio) and the `bson`
 * crate it re-exports. Documents use the `doc!` macro: integers in the int32 range are plain
 * literals (`i32`), Int64 values get an `_i64` suffix, doubles always have a decimal point.
 * Decimal128 is built from its 16 BSON bytes (the crate has no string parser in every 2.x
 * release), with the decimal value in a comment.
 */
import type { QueryText } from '../../types/query'
import {
  binaryInfo,
  bsonString,
  commentText,
  decimal128ByteLiterals,
  floatLiteral,
  hexByteLiterals,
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
  wellFormed,
  type BsonLike,
  type CodeComments,
  type CodeItem,
  type CodeNode,
  type CodeTarget,
  type PrintStyle
} from './common'

/** No trailing commas: the `doc!` macro of older 2.x releases does not accept them. */
export const STYLE: PrintStyle = { indent: 4, maxWidth: 80, trailingComma: false }

const RUST_ESCAPES: Record<string, string> = {
  '\\': '\\\\',
  '"': '\\"',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
  '\0': '\\0'
}

/** A Rust string literal. */
export function rustString(value: string): string {
  // eslint-disable-next-line no-control-regex -- control characters need escapes
  const body = wellFormed(value).replace(/[\\"\u0000-\u001f\u007f]/g, (ch) => {
    const known = RUST_ESCAPES[ch]
    return known ?? `\\u{${ch.charCodeAt(0).toString(16)}}`
  })
  return `"${body}"`
}

/** A raw string (`r"a\d+"`, `r#"…"#`) when that keeps a regex pattern readable. */
function rustPattern(value: string): string {
  // eslint-disable-next-line no-control-regex -- control characters need escapes
  if (!value.includes('\\') || /[\u0000-\u001f\u007f]/.test(value) || wellFormed(value) !== value) {
    return rustString(value)
  }
  let hashes = ''
  while (value.includes(`"${hashes}`)) hashes += '#'
  return `r${hashes}"${value}"${hashes}`
}

function rustFloat(value: number): string {
  if (Number.isNaN(value)) return 'f64::NAN'
  if (value === Infinity) return 'f64::INFINITY'
  if (value === -Infinity) return 'f64::NEG_INFINITY'
  return floatLiteral(value)
}

/** The BSON binary subtype as a `BinarySubtype` variant. */
function binarySubtype(subtype: number): string {
  const named = ['Generic', 'Function', 'BinaryOld', 'UuidOld', 'Uuid', 'Md5'][subtype]
  if (named !== undefined) return `BinarySubtype::${named}`
  return subtype >= 0x80
    ? `BinarySubtype::UserDefined(${subtype})`
    : `BinarySubtype::Reserved(${subtype})`
}

export class RustConverter {
  /** Names imported from `mongodb::bson`. */
  readonly bson = new Set<string>(['doc', 'Document'])

  private use(name: string, path = name): string {
    this.bson.add(path)
    return name
  }

  convert(value: unknown, depth = 0): CodeNode {
    switch (typeof value) {
      case 'string':
        return rustString(value)
      case 'number':
        // The Node.js driver stores integers in the int32 range as Int32, the rest as Double.
        return isInt32Number(value) ? String(value) : rustFloat(value)
      case 'boolean':
        return String(value)
      case 'bigint':
        return `${value.toString()}_i64`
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
      return `${this.use('DateTime')}::from_millis(${time}) /* ${value.toISOString()} */`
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

  /** The body of a `doc!` (nested documents are plain braces inside the macro). */
  document(value: Record<string, unknown>, depth: number, open = '{'): CodeNode {
    const items: CodeItem[] = Object.entries(value).map(([key, item]) => ({
      prefix: `${rustString(key)}: `,
      value: this.convert(item, depth + 1)
    }))
    return { open, close: '}', pad: true, items }
  }

  private inline(value: unknown, depth: number): string {
    return printNode(this.convert(value, depth), { ...STYLE, maxWidth: Infinity })
  }

  private regex(pattern: string, options: string): string {
    const regex = this.use('Regex')
    return `${regex} { pattern: ${rustPattern(pattern)}.to_string(), options: ${rustString(options)}.to_string() }`
  }

  private bsonValue(value: BsonLike, depth: number): CodeNode {
    switch (value._bsontype) {
      case 'ObjectId':
      case 'ObjectID':
        return `${this.use('ObjectId', 'oid::ObjectId')}::parse_str(${rustString(objectIdHex(value))}).unwrap()`
      case 'Int32':
        return String(Number(value.value))
      case 'Double':
        return rustFloat(Number(value.value))
      case 'Long':
        return `${bsonString(value)}_i64`
      case 'Decimal128': {
        const bytes = decimal128ByteLiterals(value).join(', ')
        return `${this.use('Decimal128')}::from_bytes([${bytes}]) /* ${bsonString(value)} */`
      }
      case 'Binary': {
        const binary = binaryInfo(value)
        if (binary.uuid !== null) {
          return `${this.use('Uuid')}::parse_str(${rustString(binary.uuid)}).unwrap()`
        }
        this.use('BinarySubtype', 'spec::BinarySubtype')
        const bytes = hexByteLiterals(binary.hex).join(', ')
        return `${this.use('Binary')} { subtype: ${binarySubtype(binary.subtype)}, bytes: vec![${bytes}] }`
      }
      case 'Timestamp':
        return `${this.use('Timestamp')} { time: ${String(value.t)}, increment: ${String(value.i)} }`
      case 'BSONRegExp':
        return this.regex(String(value.pattern), String(value.options))
      case 'MinKey':
        return `${this.use('Bson')}::MinKey`
      case 'MaxKey':
        return `${this.use('Bson')}::MaxKey`
      case 'Code': {
        const code = `${rustString(String(value.code))}.to_string()`
        const bson = this.use('Bson')
        if (!value.scope) return `${bson}::JavaScriptCode(${code})`
        const scope = printNode(
          this.document(value.scope as Record<string, unknown>, depth + 1, 'doc! {'),
          {
            ...STYLE,
            maxWidth: Infinity
          }
        )
        const type = this.use('JavaScriptCodeWithScope')
        return `${bson}::JavaScriptCodeWithScope(${type} { code: ${code}, scope: ${scope} })`
      }
      case 'BSONSymbol':
      case 'Symbol':
        return `${this.use('Bson')}::Symbol(${rustString(String(value.value))}.to_string())`
      case 'DBRef': {
        // The crate has no DBRef type: a DBRef is a document with $ref, $id and $db.
        const items: CodeItem[] = [
          { prefix: '"$ref": ', value: rustString(String(value.collection)) },
          { prefix: '"$id": ', value: this.inline(value.oid, depth + 1) }
        ]
        if (typeof value.db === 'string') {
          items.push({ prefix: '"$db": ', value: rustString(value.db) })
        }
        const fields = value.fields as Record<string, unknown> | undefined
        for (const [key, item] of Object.entries(fields ?? {})) {
          items.push({ prefix: `${rustString(key)}: `, value: this.convert(item, depth + 1) })
        }
        return { open: '{', close: '}', pad: true, items }
      }
      default:
        return 'null'
    }
  }
}

/** Sort key of a `use` path: modules and macros (lowercase) first, like rustfmt. */
function useOrder(a: string, b: string): number {
  const lowerA = /^[a-z]/.test(a)
  const lowerB = /^[a-z]/.test(b)
  if (lowerA !== lowerB) return lowerA ? -1 : 1
  return a < b ? -1 : a > b ? 1 : 0
}

export function bsonUse(names: string[]): string {
  const sorted = [...names].sort(useOrder)
  const line = `use mongodb::bson::{${sorted.join(', ')}};`
  if (line.length <= STYLE.maxWidth) return line
  return ['use mongodb::bson::{', ...sorted.map((name) => `    ${name},`), '};'].join('\n')
}

export function buildFindRustCode(
  target: CodeTarget,
  query: QueryText,
  comments: CodeComments
): string {
  const parsed = parseQuery(query)
  const converter = new RustConverter()
  const indent = ' '.repeat(STYLE.indent)
  const body: string[] = []
  const assign = (name: string, value: Record<string, unknown>): void => {
    const head = `${indent}let ${name} = `
    const node = converter.document(value, 0, 'doc! {')
    body.push(`${head}${printNode(node, STYLE, 1, head.length)};`)
  }

  if (parsed.filter.state === 'value') {
    assign('filter', parsed.filter.value)
  } else {
    body.push(`${indent}// ${commentText(comments.invalidField('filter'))}`)
    body.push(`${indent}let filter = doc! {};`)
  }
  const calls: string[] = []
  for (const kind of ['projection', 'sort'] as const) {
    const field = parsed[kind]
    if (field.state === 'value') {
      assign(kind, field.value)
      calls.push(`${kind}(${kind})`)
    } else if (field.state === 'invalid') {
      body.push(`${indent}// ${commentText(comments.invalidField(kind))}`)
    }
  }
  if (parsed.skip !== null) calls.push(`skip(${parsed.skip})`)
  if (parsed.limit !== null) calls.push(`limit(${parsed.limit})`)
  const head = `${indent}let mut cursor = `
  const chainStyle = { maxWidth: STYLE.maxWidth, continuation: indent.repeat(2) }
  const chain = printChain('collection', ['find(filter)', ...calls, 'await?'], {
    ...chainStyle,
    column: head.length + 1
  })
  const collectionHead = `${indent}let collection = `
  const collection = printChain(
    'client',
    [
      `database(${rustString(target.database)})`,
      `collection::<Document>(${rustString(target.collection)})`
    ],
    { ...chainStyle, column: collectionHead.length + 1 }
  )

  return [
    bsonUse([...converter.bson]),
    'use mongodb::Client;',
    '',
    '#[tokio::main]',
    'async fn main() -> mongodb::error::Result<()> {',
    `${indent}// ${commentText(comments.connectionString)}`,
    `${indent}let client = Client::with_uri_str("mongodb://localhost:27017").await?;`,
    `${collectionHead}${collection};`,
    '',
    ...body,
    '',
    `${head}${chain};`,
    `${indent}while cursor.advance().await? {`,
    `${indent}${indent}println!("{}", cursor.deserialize_current()?);`,
    `${indent}}`,
    `${indent}Ok(())`,
    '}',
    ''
  ].join('\n')
}
