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

describe('tokenize — csharp', () => {
  it('colours keywords, driver types and verbatim strings', () => {
    const code = `using MongoDB.Bson;
var filter = new BsonDocument { { "n", new BsonInt64(5L) }, { "r", new BsonRegularExpression(@"a\\d""x""", "i") } };
var c = 'x'; // done
var m = 1.5m;`
    expect(colored(code, 'csharp')).toEqual([
      'keyword:using',
      'keyword:var',
      'keyword:new',
      'string:"n"',
      'keyword:new',
      'number:BsonInt64',
      'number:5L',
      'string:"r"',
      'keyword:new',
      'bson:BsonRegularExpression',
      'string:@"a\\d""x"""',
      'string:"i"',
      'keyword:var',
      "string:'x'",
      'comment:// done',
      'keyword:var',
      'number:1.5m'
    ])
  })

  it('reads interpolated and multi-line verbatim strings', () => {
    expect(colored('$"a {b}" + @"line\nnext"', 'csharp')).toEqual([
      'string:$"a {b}"',
      'string:@"line\nnext"'
    ])
    expect(kindOf('BsonNull.Value', 'csharp', 'BsonNull')).toBe('null')
    expect(kindOf('BsonMinKey.Value', 'csharp', 'BsonMinKey')).toBe('bson')
  })
})

describe('tokenize — java', () => {
  it('colours keywords, long literals, chars and text blocks', () => {
    const code = `import org.bson.types.ObjectId;
Document filter = new Document("_id", new ObjectId("1")).append("n", 9007199254740993L);
char c = '\\n';
String t = """
  multi "line"
  """;`
    expect(colored(code, 'java')).toEqual([
      'keyword:import',
      'objectId:ObjectId',
      'keyword:new',
      'string:"_id"',
      'keyword:new',
      'objectId:ObjectId',
      'string:"1"',
      'string:"n"',
      'number:9007199254740993L',
      'keyword:char',
      "string:'\\n'",
      'string:"""\n  multi "line"\n  """'
    ])
  })

  it('colours BSON classes and constants', () => {
    expect(kindOf('new BsonTimestamp(1, 2)', 'java', 'BsonTimestamp')).toBe('bson')
    expect(kindOf('Decimal128.parse("1")', 'java', 'Decimal128')).toBe('number')
    expect(kindOf('x = null', 'java', 'null')).toBe('null')
  })
})

describe('tokenize — rust', () => {
  it('colours macros, document keys, suffixed numbers and raw strings', () => {
    const code = `let filter = doc! { "n": 5_i64, "r": Regex { pattern: r#""a"\\d"#.to_string() }, "x": null };
println!("{}", b"bytes");`
    expect(colored(code, 'rust')).toEqual([
      'keyword:let',
      'bson:doc!',
      'key:"n"',
      'number:5_i64',
      'key:"r"',
      'bson:Regex',
      'key:pattern',
      'string:r#""a"\\d"#',
      'key:"x"',
      'null:null',
      'keyword:println!',
      'string:"{}"',
      'string:b"bytes"'
    ])
  })

  it('tells chars from lifetimes and paths from keys', () => {
    expect(colored("fn f<'a>(x: &'a str) -> char { 'x' }", 'rust')).toEqual([
      'keyword:fn',
      'keyword:str',
      'keyword:char',
      "string:'x'"
    ])
    expect(colored('{ a::b }', 'rust')).toEqual([])
    expect(kindOf('let c = Bson::MinKey;', 'rust', 'MinKey')).toBe('bson')
    expect(kindOf('x != y', 'rust', 'x')).toBe('plain')
  })
})

describe('tokenize — go', () => {
  it('colours struct keys, typed values and raw strings', () => {
    const code = `filter := bson.D{{Key: "r", Value: bson.Regex{Pattern: \`a\\d+\\\`, Options: "i"}}}
var n = int64(5) // big`
    expect(colored(code, 'go')).toEqual([
      'key:Key',
      'string:"r"',
      'key:Value',
      'bson:Regex',
      'key:Pattern',
      'string:`a\\d+\\`',
      'key:Options',
      'string:"i"',
      'keyword:var',
      'keyword:int64',
      'number:5',
      'comment:// big'
    ])
  })

  it('does not read declarations as keys', () => {
    expect(
      colored('{\nctx := context.Background()\nclient, err := f()\nif err != nil {}', 'go')
    ).toEqual(['keyword:if', 'null:nil'])
    expect(kindOf('bson.ObjectIDFromHex("1")', 'go', 'ObjectIDFromHex')).toBe('objectId')
    expect(kindOf("r := 'x'", 'go', "'x'")).toBe('string')
  })
})

describe('tokenize — c', () => {
  it('colours directives, BCON macros and octal escapes', () => {
    const code = `#include <mongoc/mongoc.h>
bson_t *filter = BCON_NEW("a", BCON_INT64(5), "s", BCON_UTF8("x\\001?\\?="), "n", BCON_NULL);
/* done */ return 0x1Fu;`
    expect(colored(code, 'c')).toEqual([
      'keyword:#include',
      'string:<mongoc/mongoc.h>',
      'bson:BCON_NEW',
      'string:"a"',
      'number:BCON_INT64',
      'number:5',
      'string:"s"',
      'string:BCON_UTF8',
      'string:"x\\001?\\?="',
      'string:"n"',
      'null:BCON_NULL',
      'comment:/* done */',
      'keyword:return',
      'number:0x1Fu'
    ])
  })

  it('reads a directive only at the start of a line', () => {
    expect(kindOf('  #define X 1', 'c', '#define')).toBe('keyword')
    expect(kindOf('a # b', 'c', '#')).toBe('plain')
    expect(colored('double d = NAN; char c = NULL;', 'c')).toEqual([
      'keyword:double',
      'number:NAN',
      'keyword:char',
      'null:NULL'
    ])
  })
})

describe('tokenize — cpp', () => {
  it('colours builders, BSON types and raw strings', () => {
    const code = `auto filter = make_document(kvp("r", bsoncxx::types::b_regex{R"x(a\\d+)")x", "i"}), kvp("n", bsoncxx::types::b_null{}));
const std::uint8_t b[] = {0x01}; // bytes`
    expect(colored(code, 'cpp')).toEqual([
      'keyword:auto',
      'string:"r"',
      'bson:b_regex',
      'string:R"x(a\\d+)")x"',
      'string:"i"',
      'string:"n"',
      'null:b_null',
      'keyword:const',
      'number:0x01',
      'comment:// bytes'
    ])
  })

  it('reads prefixed strings and C++ keywords', () => {
    expect(colored('auto s = u8"x"; nullptr; static_cast<int>(1.5f);', 'cpp')).toEqual([
      'keyword:auto',
      'string:u8"x"',
      'null:nullptr',
      'keyword:static_cast',
      'keyword:int',
      'number:1.5f'
    ])
    expect(kindOf('bsoncxx::oid{"1"}', 'cpp', 'oid')).toBe('objectId')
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
    '#[Attr] $x',
    "'",
    "'\\",
    "'ab",
    'r#"',
    'r##"a"#',
    '@"',
    '@"a""',
    '$@"',
    'R"(',
    'R"x(a)y"',
    'u8"',
    '#include <',
    '#',
    '`a\\',
    '5_i64x.0f',
    'doc!',
    "b'"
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
