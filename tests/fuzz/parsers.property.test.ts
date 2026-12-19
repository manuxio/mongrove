/**
 * Property-based (fuzz) tests for the parsers that read untrusted text: HTTP `Range`
 * headers, connection strings, the Query/Projection/Sort fields and pasted documents (the
 * shell quoting of the MCP snippet has its own, in desktop-config.property.test.ts).
 * fast-check generates thousands of inputs per run and shrinks any failure to a minimal case.
 * The invariants: never throw, never hang, and keep the guarantees the hand-written tests
 * check on a few examples.
 */
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { parseRange } from '../../src/main/services/gridfs/media-http'
import {
  describeUri,
  parseConnectionUri,
  stripUriCredentials,
  uriHasPassword
} from '../../src/shared/connections/uri'
import { textToDocument } from '../../src/shared/documents/json-text'
import { parsePastedText } from '../../src/shared/documents/paste-parser'
import { parseShellField } from '../../src/shared/query/parse-shell'

const RUNS = { numRuns: 2000 }

/** Text that looks a bit like the real input, plus arbitrary Unicode. */
function noisy(alphabet: string): fc.Arbitrary<string> {
  return fc.oneof(
    fc.string({ unit: fc.constantFrom(...alphabet.split('')), maxLength: 60 }),
    fc.string({ unit: 'grapheme', maxLength: 60 }),
    fc.string({ unit: 'binary', maxLength: 60 })
  )
}

describe('parseRange (fuzz)', () => {
  const size = fc.nat({ max: 1_000_000 })

  it('never throws and returns a range inside the file', async () => {
    await fc.assert(
      fc.property(
        fc.option(noisy('bytes=0123456789-, \t'), { nil: undefined }),
        size,
        (header, n) => {
          const result = parseRange(header, n)
          if (result.kind === 'partial') {
            expect(result.range.start).toBeGreaterThanOrEqual(0)
            expect(result.range.start).toBeLessThan(result.range.end)
            expect(result.range.end).toBeLessThanOrEqual(n)
          }
        }
      ),
      RUNS
    )
  })

  it('honours a well-formed first-last range', async () => {
    await fc.assert(
      fc.property(fc.nat({ max: 10_000 }), fc.nat({ max: 10_000 }), size, (a, b, n) => {
        const [first, last] = a <= b ? [a, b] : [b, a]
        const result = parseRange(`bytes=${first}-${last}`, n)
        if (first >= n) expect(result).toEqual({ kind: 'unsatisfiable' })
        else
          expect(result).toEqual({
            kind: 'partial',
            range: { start: first, end: Math.min(last + 1, n) }
          })
      }),
      RUNS
    )
  })

  it('stays fast on long hostile headers', () => {
    const header = `bytes=${'0'.repeat(50_000)}-${' '.repeat(50_000)}x`
    const started = performance.now()
    expect(parseRange(header, 10)).toEqual({ kind: 'full' })
    expect(performance.now() - started).toBeLessThan(100)
  })
})

describe('connection strings (fuzz)', () => {
  const uriLike = noisy('mongodb+srv://@:/?&=,.%[]abcxyz0123456789')

  it('never throws on arbitrary text', async () => {
    await fc.assert(
      fc.property(uriLike, (text) => {
        const parsed = parseConnectionUri(text)
        expect(typeof parsed.ok).toBe('boolean')
        describeUri(text)
        uriHasPassword(text)
        const stripped = stripUriCredentials(text)
        if (stripped !== null) expect(uriHasPassword(stripped)).toBe(false)
      }),
      RUNS
    )
  })

  const hostname = fc.stringMatching(/^[a-z][a-z0-9-]{0,14}(\.[a-z][a-z0-9-]{0,14}){0,2}$/)
  const port = fc.integer({ min: 1, max: 65_535 })

  it('reads back the hosts and the credentials of a generated URI', async () => {
    const user = fc.string({ minLength: 1, maxLength: 12 })
    const password = fc.string({ minLength: 1, maxLength: 12 })
    await fc.assert(
      fc.property(
        fc.uniqueArray(fc.tuple(hostname, port), {
          minLength: 1,
          maxLength: 3,
          selector: ([h]) => h
        }),
        user,
        password,
        (hosts, u, p) => {
          const list = hosts.map(([h, n]) => `${h}:${n}`).join(',')
          const uri = `mongodb://${encodeURIComponent(u)}:${encodeURIComponent(p)}@${list}/`
          const parsed = parseConnectionUri(uri)
          expect(parsed.ok).toBe(true)
          if (!parsed.ok) return
          // One host becomes a direct connection; several keep the URI (without credentials).
          expect(describeUri(uri)?.hosts).toEqual(hosts.map(([host, n]) => ({ host, port: n })))
          expect(parsed.secrets.password).toBe(p)
          if (parsed.config.uri !== undefined) expect(parsed.config.uri).toBe(`mongodb://${list}/`)
          expect(stripUriCredentials(uri)).toBe(`mongodb://${list}/`)
        }
      ),
      RUNS
    )
  })
})

describe('query field and document text (fuzz)', () => {
  const shellLike = noisy('{}[]()":\',.$ -_abcxyz0123456789/*\n\\ObjectIdISODatenew')

  it('never throws on arbitrary text', async () => {
    await fc.assert(
      fc.property(shellLike, (text) => {
        expect(typeof parseShellField(text, 'filter').ok).toBe('boolean')
        expect(typeof textToDocument(text).ok).toBe('boolean')
        expect(Array.isArray(parsePastedText(text))).toBe(true)
      }),
      RUNS
    )
  })

  it('accepts every JSON object', async () => {
    const value = fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null))
    const object = fc.dictionary(
      fc.string({ minLength: 1 }),
      fc.oneof(value, fc.array(value), fc.dictionary(fc.string({ minLength: 1 }), value))
    )
    await fc.assert(
      fc.property(object, (o) => {
        expect(parseShellField(JSON.stringify(o), 'filter').ok).toBe(true)
      }),
      RUNS
    )
  })

  it('rejects method calls, which could run arbitrary prototype code', async () => {
    const literal = fc.oneof(
      fc
        .string({ unit: fc.constantFrom('a', 'b', '1'), maxLength: 5 })
        .map((s) => JSON.stringify(s)),
      fc.nat().map(String),
      fc.constant('[]')
    )
    const method = fc.constantFrom(
      'repeat',
      'constructor',
      'toString',
      'padStart',
      'concat',
      'fill'
    )
    await fc.assert(
      fc.property(literal, method, fc.nat({ max: 1e9 }), (lit, m, arg) => {
        expect(parseShellField(`{ a: (${lit}).${m}(${arg}) }`, 'filter').ok).toBe(false)
      }),
      RUNS
    )
  })
})
