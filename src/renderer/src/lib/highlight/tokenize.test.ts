import { describe, expect, it } from 'vitest'
import { CODE_LANGUAGES, type CodeLanguage } from './languages'
import { tokenize, type TokenKind } from './tokenize'

/** Non-plain tokens as `kind:text` pairs. */
function colored(code: string, language: CodeLanguage): string[] {
  return tokenize(code, language)
    .filter((token) => token.kind !== 'plain')
    .map((token) => `${token.kind}:${token.text}`)
}

/** Kind of the token `text` (plain text is merged, so a missing token means plain). */
function kindOf(code: string, language: CodeLanguage, text: string): TokenKind {
  return tokenize(code, language).find((token) => token.text === text)?.kind ?? 'plain'
}

describe('tokenize — shell', () => {
  it('colours a document like the tree view', () => {
    const code = `{
  _id: ObjectId("64b7f0c2a1e4d93a1b2c3d4e"),
  "name": 'Ada',
  age: NumberLong("42"),
  score: -3.5e2,
  ok: true,
  gone: null,
  at: ISODate("2024-01-01T00:00:00Z"),
  re: /^a[/]b$/i
}`
    expect(colored(code, 'shell')).toEqual([
      'key:_id',
      'objectId:ObjectId',
      'string:"64b7f0c2a1e4d93a1b2c3d4e"',
      'key:"name"',
      "string:'Ada'",
      'key:age',
      'number:NumberLong',
      'string:"42"',
      'key:score',
      'number:3.5e2',
      'key:ok',
      'boolean:true',
      'key:gone',
      'null:null',
      'key:at',
      'bson:ISODate',
      'string:"2024-01-01T00:00:00Z"',
      'key:re',
      'regex:/^a[/]b$/i'
    ])
  })

  it('knows the other BSON constructors', () => {
    for (const name of ['NumberInt', 'NumberDecimal', 'Int32', 'Double']) {
      expect(kindOf(`${name}(1)`, 'shell', name)).toBe('number')
    }
    for (const name of ['UUID', 'BinData', 'Timestamp', 'MinKey', 'MaxKey']) {
      expect(kindOf(`${name}()`, 'shell', name)).toBe('bson')
    }
  })

  it('tells division from regex and keys from values', () => {
    expect(colored('a / b / c', 'shell')).toEqual([])
    expect(colored('x = (a) / 2', 'shell')).toEqual(['number:2'])
    expect(kindOf('f({ a: b ? c : d })', 'shell', 'c')).toBe('plain')
    expect(kindOf('db.coll.find({ status: "A" })', 'shell', 'find')).toBe('plain')
    expect(kindOf('x.default', 'shell', 'default')).toBe('plain')
  })

  it('handles comments and unterminated strings', () => {
    expect(colored('a // note\n/* block */ b', 'shell')).toEqual([
      'comment:// note',
      'comment:/* block */'
    ])
    expect(colored('"open\nnext', 'shell')).toEqual(['string:"open'])
    expect(colored('/* open', 'shell')).toEqual(['comment:/* open'])
  })
})

describe('tokenize — javascript', () => {
  it('colours keywords, template strings and numbers', () => {
    const code = 'const docs = await coll.find({ a: 1n }).toArray() // all\nreturn `x ${y}`'
    expect(colored(code, 'javascript')).toEqual([
      'keyword:const',
      'keyword:await',
      'key:a',
      'number:1n',
      'comment:// all',
      'keyword:return',
      'string:`x ${y}`'
    ])
  })

  it('reads a regex after a keyword or an operator', () => {
    expect(kindOf('return /a b/g', 'javascript', '/a b/g')).toBe('regex')
    expect(kindOf('x = /a/', 'javascript', '/a/')).toBe('regex')
  })
})

describe('tokenize — python', () => {
  it('colours strings with prefixes and triple quotes', () => {
    const code = `# find
doc = {"name": f"{x}", 'n': 0x1F, "ok": True, "none": None}
text = """multi
line"""
raw = rb'\\d'`
    expect(colored(code, 'python')).toEqual([
      'comment:# find',
      'key:"name"',
      'string:f"{x}"',
      "key:'n'",
      'number:0x1F',
      'key:"ok"',
      'boolean:True',
      'key:"none"',
      'null:None',
      'string:"""multi\nline"""',
      "string:rb'\\d'"
    ])
  })

  it('colours keywords and BSON helpers, not lowercase literals', () => {
    expect(colored('from bson import ObjectId\nif x is not None: pass', 'python')).toEqual([
      'keyword:from',
      'keyword:import',
      'objectId:ObjectId',
      'keyword:if',
      'keyword:is',
      'keyword:not',
      'null:None',
      'keyword:pass'
    ])
    expect(colored('true', 'python')).toEqual([])
  })
})

describe('tokenize — php', () => {
  it('colours variables, array keys and keywords', () => {
    const code = `<?php
$filter = ['status' => "A", 'qty' => 5, "ok" => TRUE]; # note
foreach ($cursor as $doc) { echo $doc->name; }`
    expect(colored(code, 'php')).toEqual([
      'keyword:<?php',
      'variable:$filter',
      "key:'status'",
      'string:"A"',
      "key:'qty'",
      'number:5',
      'key:"ok"',
      'boolean:TRUE',
      'comment:# note',
      'keyword:foreach',
      'variable:$cursor',
      'keyword:as',
      'variable:$doc',
      'keyword:echo',
      'variable:$doc'
    ])
  })

  it('colours BSON classes and keeps properties plain', () => {
    expect(kindOf('new MongoDB\\BSON\\ObjectId($id)', 'php', 'ObjectId')).toBe('objectId')
    expect(kindOf('$a->class', 'php', 'class')).toBe('plain')
  })
})

describe('tokenize — robustness', () => {
  const samples = [
    '',
    '"',
    "'",
    '`',
    '/',
    '/*',
    '\\',
    '"\\',
    '$',
    '<?',
    '"""',
    "r'",
    'r',
    '{ a: /[/ }',
    'ünïcödé: "✓" 🚀 { é: 1 }',
    '\r\n// x\r\ny',
    '1.2.3e+-4..5',
    '#[Attr] $x'
  ]

  it('never throws and always gives back the input', () => {
    for (const language of CODE_LANGUAGES) {
      for (const code of samples) {
        const text = tokenize(code, language)
          .map((token) => token.text)
          .join('')
        expect(text).toBe(code)
      }
    }
  })

  it('runs in linear time on large and adversarial input', () => {
    const big = `{ a: "x", b: 1, c: ObjectId("0"), d: /r/ }\n`.repeat(20_000)
    const slashes = '( / '.repeat(50_000)
    const started = performance.now()
    for (const language of CODE_LANGUAGES) {
      expect(tokenize(big, language).length).toBeGreaterThan(0)
      expect(tokenize(slashes, language).length).toBeGreaterThan(0)
    }
    expect(performance.now() - started).toBeLessThan(5000)
  })
})
