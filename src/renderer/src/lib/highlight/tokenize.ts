/**
 * Small syntax tokenizer for the code highlighter (JSON tab, Query code, code blocks).
 *
 * One left-to-right pass, no backtracking beyond bounded look-ahead, so it runs in linear
 * time and never throws: anything it does not recognise comes back as `plain` text. The
 * concatenated token texts are always exactly the input.
 */
import type { CodeLanguage } from './languages'

export type TokenKind =
  | 'plain'
  | 'key'
  | 'string'
  | 'regex'
  | 'number'
  | 'boolean'
  | 'null'
  | 'keyword'
  | 'comment'
  | 'objectId'
  | 'bson'
  | 'variable'

export interface Token {
  kind: TokenKind
  text: string
}

interface LanguageSpec {
  /** Line comment markers. */
  lineComments: readonly string[]
  blockComments: boolean
  /** Quote characters that open a string. */
  quotes: string
  /** Strings that may span lines (besides backtick and triple-quoted ones). */
  multilineStrings: boolean
  /** Python: r/b/f/u string prefixes. */
  python: boolean
  /** `"""triple-quoted"""` strings (Python, Java text blocks). */
  tripleQuotes: boolean
  /** Quotes inside which a backslash is a plain character (Go raw strings). */
  rawQuotes: string
  /** `'c'` is a character literal (C-like languages, Rust). */
  chars: boolean
  /** Raw and verbatim strings: Rust `r#"…"#`, C# `@"…"`, C++ `R"(…)"`. */
  rawStrings: 'none' | 'rust' | 'csharp' | 'cpp'
  /** `name!` is a macro (Rust). */
  macros: boolean
  /** `#include` and the other preprocessor directives (C, C++). */
  preprocessor: boolean
  /** Numbers may end with a type suffix (`5_i64`, `10L`, `1.5f`, `100UL`). */
  numberSuffixes: boolean
  /**
   * Driver names coloured like BSON values (`BsonInt64`, `b_date`, `BCON_INT32`), also
   * after `.` and `::` (`bson.Regex`, `bsoncxx::types::b_date`).
   */
  driverNames: ReadonlyMap<string, TokenKind> | null
  /** `/regex/` literals. */
  regex: boolean
  /** `identifier:` after `{` or `,` is an object key. */
  identifierKeys: boolean
  /** What follows a string that is a key: `:` (JS, shell, Python) or `=>` (PHP). */
  keySeparator: ':' | '=>'
  /** PHP `$variables` and `<?php` tags. */
  php: boolean
  identifier: RegExp
  keywords: ReadonlySet<string>
  booleans: ReadonlySet<string>
  nulls: ReadonlySet<string>
  numbers: ReadonlySet<string>
  /** Keywords and literals match regardless of case (PHP). */
  caseInsensitive: boolean
}

const JS_KEYWORDS = new Set(
  (
    'async await break case catch class const continue debugger default delete do else ' +
    'export extends finally for function if import in instanceof let new of return static ' +
    'super switch this throw try typeof var void while with yield'
  ).split(' ')
)

const PYTHON_KEYWORDS = new Set(
  (
    'and as assert async await break case class continue def del elif else except finally ' +
    'for from global if import in is lambda match nonlocal not or pass raise return try ' +
    'while with yield'
  ).split(' ')
)

const PHP_KEYWORDS = new Set(
  (
    'abstract and array as break callable case catch class clone const continue declare ' +
    'default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile ' +
    'enum extends final finally fn for foreach function global goto if implements include ' +
    'include_once instanceof insteadof interface isset list match namespace new or print ' +
    'private protected public readonly require require_once return static switch throw ' +
    'trait try unset use var while xor yield'
  ).split(' ')
)

const CSHARP_KEYWORDS = new Set(
  (
    'abstract as async await base bool break byte case catch char checked class const ' +
    'continue decimal default delegate do double else enum event explicit extern finally ' +
    'fixed float for foreach get goto if implicit in init int interface internal is lock ' +
    'long namespace new object operator out override params private protected public ' +
    'readonly record ref return sbyte sealed set short sizeof stackalloc static string ' +
    'struct switch this throw try typeof uint ulong unchecked unsafe ushort using var ' +
    'virtual void volatile while yield'
  ).split(' ')
)

const JAVA_KEYWORDS = new Set(
  (
    'abstract assert boolean break byte case catch char class const continue default do ' +
    'double else enum extends final finally float for goto if implements import instanceof ' +
    'int interface long native new package private protected public record return short ' +
    'static strictfp super switch synchronized this throw throws transient try var void ' +
    'volatile while yield'
  ).split(' ')
)

const RUST_KEYWORDS = new Set(
  (
    'as async await bool break char const continue crate dyn else enum extern f32 f64 fn ' +
    'for i8 i16 i32 i64 i128 if impl in isize let loop match mod move mut pub ref return ' +
    'self Self static str struct super trait type u8 u16 u32 u64 u128 unsafe use usize ' +
    'where while'
  ).split(' ')
)

const GO_KEYWORDS = new Set(
  (
    'any bool break byte case chan const continue default defer else error fallthrough ' +
    'float32 float64 for func go goto if import int int8 int16 int32 int64 interface map ' +
    'package range return rune select string struct switch type uint uint8 uint16 uint32 ' +
    'uint64 var'
  ).split(' ')
)

const C_KEYWORD_LIST =
  'auto break case char const continue default do double else enum extern float for goto ' +
  'if inline int long register restrict return short signed sizeof static struct switch ' +
  'typedef union unsigned void volatile while bool _Bool'

const C_KEYWORDS = new Set(C_KEYWORD_LIST.split(' '))

const CPP_KEYWORDS = new Set(
  (
    C_KEYWORD_LIST +
    ' alignas alignof catch class co_await co_return co_yield concept const_cast constexpr ' +
    'consteval decltype delete dynamic_cast explicit export friend mutable namespace new ' +
    'noexcept operator private protected public reinterpret_cast requires static_assert ' +
    'static_cast template this thread_local throw try typeid typename using virtual'
  ).split(' ')
)

/** Keywords after which a value (and so a regex literal) may follow. */
const VALUE_KEYWORDS = new Set(['this', 'super'])

/** BSON constructors and helpers, coloured like the matching values in the tree view. */
const BSON_CONSTRUCTORS: ReadonlyMap<string, TokenKind> = new Map<string, TokenKind>([
  ['ObjectId', 'objectId'],
  ['ObjectID', 'objectId'],
  ['NumberLong', 'number'],
  ['NumberInt', 'number'],
  ['NumberDecimal', 'number'],
  ['Int32', 'number'],
  ['Int64', 'number'],
  ['Long', 'number'],
  ['Double', 'number'],
  ['Decimal128', 'number'],
  ['ISODate', 'bson'],
  ['Date', 'bson'],
  ['UTCDateTime', 'bson'],
  ['Timestamp', 'bson'],
  ['UUID', 'bson'],
  ['BinData', 'bson'],
  ['Binary', 'bson'],
  ['HexData', 'bson'],
  ['MD5', 'bson'],
  ['MinKey', 'bson'],
  ['MaxKey', 'bson'],
  ['Code', 'bson'],
  ['DBRef', 'bson'],
  ['BSONRegExp', 'bson'],
  ['BSONSymbol', 'bson'],
  ['Symbol', 'bson']
])

/** Driver names of the C#, Java, Rust, Go, C and C++ drivers, coloured like BSON values. */
const DRIVER_NAMES: ReadonlyMap<string, TokenKind> = new Map<string, TokenKind>([
  ...BSON_CONSTRUCTORS,
  // C# and Java
  ['BsonInt32', 'number'],
  ['BsonInt64', 'number'],
  ['BsonDouble', 'number'],
  ['BsonDecimal128', 'number'],
  ['BsonDateTime', 'bson'],
  ['BsonTimestamp', 'bson'],
  ['BsonBinary', 'bson'],
  ['BsonBinaryData', 'bson'],
  ['BsonRegularExpression', 'bson'],
  ['BsonMinKey', 'bson'],
  ['BsonMaxKey', 'bson'],
  ['BsonJavaScript', 'bson'],
  ['BsonJavaScriptWithScope', 'bson'],
  ['BsonSymbol', 'bson'],
  ['BsonNull', 'null'],
  ['CodeWithScope', 'bson'],
  // Rust and Go
  ['DateTime', 'bson'],
  ['Regex', 'bson'],
  ['Uuid', 'bson'],
  ['JavaScriptCodeWithScope', 'bson'],
  ['ObjectIDFromHex', 'objectId'],
  ['ParseDecimal128', 'number'],
  ['NewDateTimeFromTime', 'bson'],
  // C++
  ['oid', 'objectId'],
  ['decimal128', 'number'],
  ['b_int32', 'number'],
  ['b_int64', 'number'],
  ['b_double', 'number'],
  ['b_decimal128', 'number'],
  ['b_date', 'bson'],
  ['b_binary', 'bson'],
  ['b_regex', 'bson'],
  ['b_timestamp', 'bson'],
  ['b_minkey', 'bson'],
  ['b_maxkey', 'bson'],
  ['b_code', 'bson'],
  ['b_codewscope', 'bson'],
  ['b_symbol', 'bson'],
  ['b_null', 'null'],
  // C (the other BCON_* macros are coloured as `bson`)
  ['BCON_OID', 'objectId'],
  ['BCON_INT32', 'number'],
  ['BCON_INT64', 'number'],
  ['BCON_DOUBLE', 'number'],
  ['BCON_DECIMAL128', 'number'],
  ['BCON_NULL', 'null'],
  ['BCON_UTF8', 'string']
])

const JS_IDENTIFIER = /[\p{L}\p{Nl}_$][\p{L}\p{N}_$]*/uy
const WORD_IDENTIFIER = /[\p{L}\p{Nl}_][\p{L}\p{N}_]*/uy
const NUMBER =
  /0[xX][\da-fA-F_]+n?|0[bB][01_]+n?|0[oO][0-7_]+n?|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?[njJ]?/y
/** A number with an optional type suffix: `5_i64`, `10L`, `1.5f`, `0xFFu`, `100UL`. */
const SUFFIXED_NUMBER =
  /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?)(?:[A-Za-z_][A-Za-z\d_]*)?/y
const PYTHON_STRING_PREFIX = /^(?:[rubf]|rb|br|fr|rf)$/i
/** C and C++ string and character prefixes: `u8"…"`, `L'x'`. */
const C_STRING_PREFIX = /^(?:u8|u|U|L)$/
/** C++ raw string prefixes: `R"(…)"`, `u8R"x(…)x"`. */
const CPP_RAW_PREFIX = /^(?:u8|u|U|L)?R$/
const PREPROCESSOR = /#[ \t]*[A-Za-z_]+/y
const REGEX_FLAGS = /[a-z]*/y

/** The settings the JavaScript, Python and PHP specs leave as they are. */
const PLAIN = {
  tripleQuotes: false,
  rawQuotes: '',
  chars: false,
  rawStrings: 'none',
  macros: false,
  preprocessor: false,
  numberSuffixes: false,
  driverNames: null
} as const

/** C#, Java, Rust, Go, C and C++. */
const C_FAMILY = {
  lineComments: ['//'],
  blockComments: true,
  quotes: '"',
  multilineStrings: false,
  python: false,
  tripleQuotes: false,
  rawQuotes: '',
  chars: true,
  rawStrings: 'none',
  regex: false,
  identifierKeys: false,
  keySeparator: ':',
  php: false,
  macros: false,
  preprocessor: false,
  numberSuffixes: true,
  driverNames: DRIVER_NAMES,
  identifier: WORD_IDENTIFIER,
  booleans: new Set(['true', 'false']),
  numbers: new Set<string>(),
  caseInsensitive: false
} as const

const C_SPEC: LanguageSpec = {
  ...C_FAMILY,
  preprocessor: true,
  keywords: C_KEYWORDS,
  nulls: new Set(['NULL']),
  numbers: new Set(['NAN', 'INFINITY'])
}

const JS_SPEC: LanguageSpec = {
  ...PLAIN,
  lineComments: ['//'],
  blockComments: true,
  quotes: '"\'`',
  multilineStrings: false,
  python: false,
  regex: true,
  identifierKeys: true,
  keySeparator: ':',
  php: false,
  identifier: JS_IDENTIFIER,
  keywords: JS_KEYWORDS,
  booleans: new Set(['true', 'false']),
  nulls: new Set(['null', 'undefined']),
  numbers: new Set(['NaN', 'Infinity']),
  caseInsensitive: false
}

const SPECS: Record<CodeLanguage, LanguageSpec> = {
  shell: JS_SPEC,
  javascript: JS_SPEC,
  python: {
    ...PLAIN,
    lineComments: ['#'],
    blockComments: false,
    quotes: '"\'',
    multilineStrings: false,
    python: true,
    tripleQuotes: true,
    regex: false,
    identifierKeys: false,
    keySeparator: ':',
    php: false,
    identifier: WORD_IDENTIFIER,
    keywords: PYTHON_KEYWORDS,
    booleans: new Set(['True', 'False']),
    nulls: new Set(['None']),
    numbers: new Set(),
    caseInsensitive: false
  },
  php: {
    ...PLAIN,
    lineComments: ['//', '#'],
    blockComments: true,
    quotes: '"\'',
    multilineStrings: true,
    python: false,
    regex: false,
    identifierKeys: false,
    keySeparator: '=>',
    php: true,
    identifier: WORD_IDENTIFIER,
    keywords: PHP_KEYWORDS,
    booleans: new Set(['true', 'false']),
    nulls: new Set(['null']),
    numbers: new Set(),
    caseInsensitive: true
  },
  csharp: {
    ...C_FAMILY,
    rawStrings: 'csharp',
    keywords: CSHARP_KEYWORDS,
    nulls: new Set(['null'])
  },
  java: {
    ...C_FAMILY,
    tripleQuotes: true,
    keywords: JAVA_KEYWORDS,
    nulls: new Set(['null'])
  },
  rust: {
    ...C_FAMILY,
    rawStrings: 'rust',
    multilineStrings: true,
    identifierKeys: true,
    macros: true,
    keywords: RUST_KEYWORDS,
    // `null` is only meaningful inside the `doc!` and `bson!` macros.
    nulls: new Set(['null'])
  },
  go: {
    ...C_FAMILY,
    quotes: '"`',
    rawQuotes: '`',
    identifierKeys: true,
    keywords: GO_KEYWORDS,
    nulls: new Set(['nil'])
  },
  c: C_SPEC,
  cpp: {
    ...C_SPEC,
    rawStrings: 'cpp',
    keywords: CPP_KEYWORDS,
    nulls: new Set(['NULL', 'nullptr'])
  }
}

function isWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12 || code === 11
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57
}

function matchAt(re: RegExp, text: string, index: number): string | null {
  re.lastIndex = index
  const match = re.exec(text)
  return match && match[0].length > 0 ? match[0] : null
}

/** Index of the first non-whitespace character at or after `index`. */
function skipWhitespace(text: string, index: number): number {
  let i = index
  while (i < text.length && isWhitespace(text.charCodeAt(i))) i++
  return i
}

/** End (exclusive) of the string whose opening quote is at `quoteAt`. */
function stringEnd(text: string, quoteAt: number, spec: LanguageSpec): number {
  const quote = text.charAt(quoteAt)
  const n = text.length
  if (spec.tripleQuotes && quote !== '`' && text.startsWith(quote.repeat(3), quoteAt)) {
    const close = quote.repeat(3)
    let i = quoteAt + 3
    while (i < n) {
      if (text[i] === '\\') i += 2
      else if (text.startsWith(close, i)) return i + 3
      else i++
    }
    return n
  }
  const multiline = quote === '`' || spec.multilineStrings
  const escapes = !spec.rawQuotes.includes(quote)
  let i = quoteAt + 1
  while (i < n) {
    const ch = text[i]
    if (ch === '\\' && escapes) i += 2
    else if (ch === quote) return i + 1
    else if (ch === '\n' && !multiline) return i
    else i++
  }
  return n
}

/**
 * End of the character literal (`'a'`, `'\n'`, `'\u{1F600}'`) whose quote is at `quoteAt`,
 * or -1 when there is none (a Rust lifetime `'a`, a stray quote).
 */
function charEnd(text: string, quoteAt: number): number {
  let i = quoteAt + 1
  if (text[i] === '\\') {
    // An escape: up to the closing quote, at most a few characters away on the same line.
    const limit = Math.min(text.length, quoteAt + 14)
    for (i += 2; i < limit; i++) {
      if (text[i] === "'") return i + 1
      if (text[i] === '\n') return -1
    }
    return -1
  }
  const code = text.codePointAt(i)
  if (code === undefined || text[i] === "'" || text[i] === '\n') return -1
  i += code > 0xffff ? 2 : 1
  return text[i] === "'" ? i + 1 : -1
}

/** End of a Rust raw string whose `r` (after any `b`) is at `rAt`, or -1. */
function rustRawEnd(text: string, rAt: number): number {
  let i = rAt + 1
  while (text[i] === '#') i++
  if (text[i] !== '"') return -1
  const close = '"' + '#'.repeat(i - rAt - 1)
  const end = text.indexOf(close, i + 1)
  return end < 0 ? text.length : end + close.length
}

/** End of a C# verbatim string whose opening quote is at `quoteAt` (`""` is a quote). */
function verbatimEnd(text: string, quoteAt: number): number {
  let i = quoteAt + 1
  while (i < text.length) {
    if (text[i] === '"') {
      if (text[i + 1] === '"') i += 2
      else return i + 1
    } else i++
  }
  return text.length
}

/** End of a C++ raw string `R"delim(…)delim"` whose quote is at `quoteAt`, or -1. */
function cppRawEnd(text: string, quoteAt: number): number {
  const open = text.indexOf('(', quoteAt + 1)
  if (open < 0 || open - quoteAt - 1 > 16) return -1
  const delimiter = text.slice(quoteAt + 1, open)
  if (/[\s\\)"]/.test(delimiter)) return -1
  const close = `)${delimiter}"`
  const end = text.indexOf(close, open + 1)
  return end < 0 ? text.length : end + close.length
}

/** End of a `/regex/flags` literal starting at `start`, or -1 when the line has none. */
function regexEnd(text: string, start: number): number {
  let inClass = false
  let i = start + 1
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\n' || ch === '\r') return -1
    if (ch === '\\') i += 2
    else {
      if (ch === '[') inClass = true
      else if (ch === ']') inClass = false
      else if (ch === '/' && !inClass) {
        if (i === start + 1) return -1 // `//` is a comment, not an empty regex
        const flags = matchAt(REGEX_FLAGS, text, i + 1)
        return i + 1 + (flags?.length ?? 0)
      }
      i++
    }
  }
  return -1
}

/** True when only spaces and tabs precede `index` on its line. */
function atLineStart(text: string, index: number): boolean {
  for (let i = index - 1; i >= 0; i--) {
    const ch = text[i]
    if (ch === '\n') return true
    if (ch !== ' ' && ch !== '\t') return false
  }
  return true
}

/**
 * End of a raw, verbatim or prefixed string starting at `start` (Rust `r#"…"#` and `b"…"`,
 * C# `@"…"` and `$"…"`, C++ `R"(…)"` and `u8"…"`), or -1 when none starts there.
 */
function specialStringEnd(text: string, start: number, spec: LanguageSpec): number {
  if (spec.rawStrings === 'none') return -1
  if (start > 0 && /[\p{L}\p{N}_]/u.test(text.charAt(start - 1))) return -1
  if (spec.rawStrings === 'csharp') {
    const prefix = /^(?:@\$|\$@|@|\$)"/.exec(text.slice(start, start + 3))?.[0]
    if (prefix === undefined) return -1
    const quoteAt = start + prefix.length - 1
    return prefix.includes('@') ? verbatimEnd(text, quoteAt) : stringEnd(text, quoteAt, spec)
  }
  const word = matchAt(WORD_IDENTIFIER, text, start)
  if (word === null) return -1
  const after = start + word.length
  if (spec.rawStrings === 'rust') {
    if ((word === 'r' || word === 'br') && (text[after] === '"' || text[after] === '#')) {
      return rustRawEnd(text, after - 1)
    }
    if (word === 'b' && text[after] === '"') return stringEnd(text, after, spec)
    if (word === 'b' && text[after] === "'") return charEnd(text, after)
    return -1
  }
  if (CPP_RAW_PREFIX.test(word) && text[after] === '"') return cppRawEnd(text, after)
  if (C_STRING_PREFIX.test(word)) {
    if (text[after] === '"') return stringEnd(text, after, spec)
    if (text[after] === "'") return charEnd(text, after)
  }
  return -1
}

/** Splits `code` into coloured tokens. Never throws; the token texts join back to `code`. */
export function tokenize(code: string, language: CodeLanguage): Token[] {
  const spec = SPECS[language] ?? JS_SPEC
  const tokens: Token[] = []
  const n = code.length

  const push = (kind: TokenKind, text: string): void => {
    const last = tokens[tokens.length - 1]
    if (last && last.kind === kind && (kind === 'plain' || kind === 'comment')) last.text += text
    else tokens.push({ kind, text })
  }

  // State of the last significant (non-blank, non-comment) token.
  let keyContext = true // after `{`, `,` or at the start: an `identifier:` is a key
  let afterValue = false // a `/` here divides instead of opening a regex
  let afterDot = false // `x.name`: a property, never a keyword
  let noRegexBefore = 0 // a failed regex scan already reached here: skip rescanning

  const isKeyAhead = (from: number): boolean => {
    const next = skipWhitespace(code, from)
    if (spec.keySeparator === '=>') return code.startsWith('=>', next)
    // Not `::` (a path) nor `:=` (a Go declaration).
    return code[next] === ':' && code[next + 1] !== ':' && code[next + 1] !== '='
  }

  const isQuote = (ch: string): boolean => ch !== '' && spec.quotes.includes(ch)

  const lower = (word: string): string => (spec.caseInsensitive ? word.toLowerCase() : word)

  let i = 0
  while (i < n) {
    const ch = code.charAt(i)
    const cc = code.charCodeAt(i)

    if (isWhitespace(cc)) {
      const end = skipWhitespace(code, i)
      push('plain', code.slice(i, end))
      i = end
      continue
    }

    const lineComment = spec.lineComments.find((marker) => code.startsWith(marker, i))
    if (lineComment !== undefined && !(spec.php && code.startsWith('#[', i))) {
      let end = code.indexOf('\n', i)
      if (end < 0) end = n
      if (end > i && code[end - 1] === '\r') end--
      push('comment', code.slice(i, end))
      i = end
      continue
    }

    if (spec.blockComments && code.startsWith('/*', i)) {
      const close = code.indexOf('*/', i + 2)
      const end = close < 0 ? n : close + 2
      push('comment', code.slice(i, end))
      i = end
      continue
    }

    if (spec.preprocessor && ch === '#' && atLineStart(code, i)) {
      const directive = matchAt(PREPROCESSOR, code, i) ?? '#'
      push('keyword', directive)
      i += directive.length
      // `#include <header.h>`: the header is a string.
      const next = skipWhitespace(code, i)
      if (directive.endsWith('include') && code[next] === '<') {
        const close = code.indexOf('>', next)
        const lineEnd = code.indexOf('\n', next)
        if (close > 0 && (lineEnd < 0 || close < lineEnd)) {
          push('plain', code.slice(i, next))
          push('string', code.slice(next, close + 1))
          i = close + 1
        }
      }
      keyContext = false
      afterValue = false
      afterDot = false
      continue
    }

    const special = specialStringEnd(code, i, spec)
    if (special > i) {
      push('string', code.slice(i, special))
      i = special
      keyContext = false
      afterValue = true
      afterDot = false
      continue
    }

    if (spec.chars && ch === "'") {
      const end = charEnd(code, i)
      push(end > 0 ? 'string' : 'plain', code.slice(i, end > 0 ? end : i + 1))
      i = end > 0 ? end : i + 1
      keyContext = false
      afterValue = end > 0
      afterDot = false
      continue
    }

    if (spec.php && (code.startsWith('<?php', i) || code.startsWith('?>', i))) {
      const length = code.startsWith('?>', i) ? 2 : 5
      push('keyword', code.slice(i, i + length))
      i += length
      keyContext = false
      afterValue = false
      afterDot = false
      continue
    }

    if (isQuote(ch)) {
      const end = stringEnd(code, i, spec)
      const isKey = (spec.keySeparator === '=>' || keyContext) && ch !== '`' && isKeyAhead(end)
      push(isKey ? 'key' : 'string', code.slice(i, end))
      i = end
      keyContext = false
      afterValue = true
      afterDot = false
      continue
    }

    if (isDigit(cc) || (ch === '.' && isDigit(code.charCodeAt(i + 1)))) {
      const number = matchAt(spec.numberSuffixes ? SUFFIXED_NUMBER : NUMBER, code, i) ?? ch
      push('number', number)
      i += number.length
      keyContext = false
      afterValue = true
      afterDot = false
      continue
    }

    if (spec.php && ch === '$') {
      const name = matchAt(spec.identifier, code, i + 1)
      if (name !== null) {
        push('variable', `$${name}`)
        i += 1 + name.length
        keyContext = false
        afterValue = true
        afterDot = false
        continue
      }
    }

    const word = matchAt(spec.identifier, code, i)
    if (word !== null) {
      const end = i + word.length
      if (spec.python && PYTHON_STRING_PREFIX.test(word) && isQuote(code.charAt(end))) {
        const stringStop = stringEnd(code, end, spec)
        const isKey = keyContext && isKeyAhead(stringStop)
        push(isKey ? 'key' : 'string', code.slice(i, stringStop))
        i = stringStop
        keyContext = false
        afterValue = true
        afterDot = false
        continue
      }
      if (spec.macros && code[end] === '!' && code[end + 1] !== '=') {
        // A Rust macro: `doc!` and `bson!` build BSON, the others are coloured as keywords.
        push(word === 'doc' || word === 'bson' ? 'bson' : 'keyword', `${word}!`)
        i = end + 1
        keyContext = false
        afterValue = false
        afterDot = false
        continue
      }
      let kind: TokenKind
      let value = true
      const folded = lower(word)
      const driverName =
        spec.driverNames?.get(word) ?? (word.startsWith('BCON_') ? 'bson' : undefined)
      if (spec.identifierKeys && keyContext && !afterDot && isKeyAhead(end)) kind = 'key'
      else if (driverName !== undefined && spec.driverNames !== null) kind = driverName
      else if (afterDot) kind = 'plain'
      else if (spec.booleans.has(folded)) kind = 'boolean'
      else if (spec.nulls.has(folded)) kind = 'null'
      else if (spec.numbers.has(word)) kind = 'number'
      else if (spec.keywords.has(folded)) {
        kind = 'keyword'
        value = VALUE_KEYWORDS.has(word)
      } else kind = BSON_CONSTRUCTORS.get(word) ?? 'plain'
      push(kind, word)
      i = end
      keyContext = false
      afterValue = value
      afterDot = false
      continue
    }

    if (spec.regex && ch === '/' && !afterValue && i >= noRegexBefore) {
      const end = regexEnd(code, i)
      if (end > 0) {
        push('regex', code.slice(i, end))
        i = end
        keyContext = false
        afterValue = true
        afterDot = false
        continue
      }
      const lineEnd = code.indexOf('\n', i)
      noRegexBefore = lineEnd < 0 ? n : lineEnd
    }

    // Punctuation, operators and anything else: one character, passed through.
    push('plain', ch)
    i++
    keyContext = ch === '{' || ch === ','
    afterValue = ch === ')' || ch === ']' || ch === '}'
    // `->` reaches a member (PHP, C++), but announces the return type in Rust.
    const arrow = ch === '>' && code[i - 2] === '-' && spec.rawStrings !== 'rust'
    afterDot = ch === '.' || arrow || (ch === ':' && code[i - 2] === ':')
  }
  return tokens
}
