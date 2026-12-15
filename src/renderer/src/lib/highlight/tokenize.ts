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
  /** Python: triple-quoted strings and r/b/f/u prefixes. */
  python: boolean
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

const JS_IDENTIFIER = /[\p{L}\p{Nl}_$][\p{L}\p{N}_$]*/uy
const WORD_IDENTIFIER = /[\p{L}\p{Nl}_][\p{L}\p{N}_]*/uy
const NUMBER =
  /0[xX][\da-fA-F_]+n?|0[bB][01_]+n?|0[oO][0-7_]+n?|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?[njJ]?/y
const PYTHON_STRING_PREFIX = /^(?:[rubf]|rb|br|fr|rf)$/i
const REGEX_FLAGS = /[a-z]*/y

const JS_SPEC: LanguageSpec = {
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
    lineComments: ['#'],
    blockComments: false,
    quotes: '"\'',
    multilineStrings: false,
    python: true,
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
  if (spec.python && text.startsWith(quote.repeat(3), quoteAt)) {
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
  let i = quoteAt + 1
  while (i < n) {
    const ch = text[i]
    if (ch === '\\') i += 2
    else if (ch === quote) return i + 1
    else if (ch === '\n' && !multiline) return i
    else i++
  }
  return n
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
    return code[next] === ':' && code[next + 1] !== ':'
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
      const number = matchAt(NUMBER, code, i) ?? ch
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
      let kind: TokenKind
      let value = true
      const folded = lower(word)
      if (spec.identifierKeys && keyContext && !afterDot && isKeyAhead(end)) kind = 'key'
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
    afterDot =
      ch === '.' || (ch === '>' && code[i - 2] === '-') || (ch === ':' && code[i - 2] === ':')
  }
  return tokens
}
