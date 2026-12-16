/**
 * Tolerant scanner for the shell-syntax query fields, used by field autocompletion
 * (features/field-autocompletion.md). It never evaluates anything and accepts incomplete
 * text: it only tracks objects, arrays, strings and comments to know
 * - where the keys are and which field path each one names (`{ address: { city: 1 } }` →
 *   `address.city`), and
 * - whether a caret position is a key position, and which fields/operators fit there.
 */

/** Same values as `ShellFieldKind` in `../parse-shell`. */
export type CompletionFieldKind = 'filter' | 'projection' | 'sort'

/** Which operators fit in a key position. */
export type OperatorSet = 'root' | 'field' | 'projection' | 'sort'

/** What the keys of one object literal mean. */
export interface KeyScope {
  /** Field path the keys are relative to (empty at the top level). */
  base: string[]
  /** Keys can be field names. */
  fields: boolean
  /** Operators that fit as keys, or null. */
  operators: OperatorSet | null
}

/** A key written in the text, with the field path it names. */
export interface KeyToken {
  key: string
  /** Full path segments (scope base + the key split on dots). */
  path: string[]
  /** Range of the key token in the text, quotes included. */
  start: number
  end: number
  quote: '"' | "'" | null
}

interface ObjectFrame {
  kind: 'object'
  scope: KeyScope | null
  /** key: expecting a key; colon: after a key; value: after `:`; after: after a value. */
  state: 'key' | 'colon' | 'value' | 'after'
  key: string | null
}

interface ListFrame {
  kind: 'array' | 'paren' | 'top'
  /** Scope of object literals that are elements of this list. */
  element: KeyScope | null
  expectValue: boolean
}

type Frame = ObjectFrame | ListFrame

interface OpenString {
  quote: string
  start: number
  /** The string started where a key was expected, in an object with a key scope. */
  scope: KeyScope | null
}

interface ScanResult {
  top: Frame
  keys: KeyToken[]
  openString: OpenString | null
  inComment: boolean
}

const IDENT_CHAR = /[\p{L}\p{N}_$.]/u
const SPACE = /\s/
const LOGICAL = new Set(['$and', '$or', '$nor'])

export function isIdentChar(ch: string | undefined): boolean {
  return ch !== undefined && IDENT_CHAR.test(ch)
}

export function rootScope(kind: CompletionFieldKind): KeyScope {
  return { base: [], fields: true, operators: kind === 'filter' ? 'root' : null }
}

/** Scope of an object literal that is the value of `parent.key`. */
function childScope(parent: ObjectFrame, kind: CompletionFieldKind): KeyScope | null {
  const scope = parent.scope
  const key = parent.key
  if (!scope || key === null) return null
  if (!key.startsWith('$')) {
    if (!scope.fields) return null
    const base = [...scope.base, ...key.split('.')]
    if (kind === 'filter') return { base, fields: true, operators: 'field' }
    return { base, fields: false, operators: kind }
  }
  if (key === '$elemMatch') return { base: scope.base, fields: true, operators: 'field' }
  if (key === '$not') return { base: scope.base, fields: false, operators: 'field' }
  return null
}

/** Scope of the object elements of an array that is the value of `parent.key`. */
function arrayElementScope(parent: ObjectFrame): KeyScope | null {
  const scope = parent.scope
  if (!scope || parent.key === null || !LOGICAL.has(parent.key)) return null
  return { base: scope.base, fields: true, operators: 'root' }
}

/** Index of the closing quote of the string opened at `start`, or -1. */
function stringEnd(text: string, start: number, end: number): number {
  const quote = text[start]
  for (let i = start + 1; i < end; i++) {
    const ch = text[i]
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === quote) return i
    if (ch === '\n' && quote !== '`') return -1
  }
  return -1
}

/** Index after a regex literal opened at `start` (flags included). */
function regexEnd(text: string, start: number, end: number): number {
  let inClass = false
  for (let i = start + 1; i < end; i++) {
    const ch = text[i]
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === '\n') return i
    if (ch === '[') inClass = true
    else if (ch === ']') inClass = false
    else if (ch === '/' && !inClass) {
      let j = i + 1
      while (j < end && /[a-z]/i.test(text[j] ?? '')) j++
      return j
    }
  }
  return end
}

function unescape(content: string): string {
  return content.replace(/\\(.)/g, '$1')
}

function isValuePosition(frame: Frame): boolean {
  return frame.kind === 'object' ? frame.state === 'value' : frame.expectValue
}

function valueDone(frame: Frame): void {
  if (frame.kind === 'object') {
    if (frame.state === 'value') frame.state = 'after'
  } else {
    frame.expectValue = false
  }
}

/** Scans `text[0, end)`. */
function scan(text: string, kind: CompletionFieldKind, end = text.length): ScanResult {
  const frames: Frame[] = [{ kind: 'top', element: rootScope(kind), expectValue: true }]
  const keys: KeyToken[] = []
  let openString: OpenString | null = null
  let inComment = false
  const top = (): Frame => frames[frames.length - 1] as Frame

  const recordKey = (
    frame: ObjectFrame,
    key: string,
    start: number,
    stop: number,
    quote: KeyToken['quote']
  ): void => {
    frame.key = key
    frame.state = 'colon'
    const scope = frame.scope
    if (scope?.fields && !key.startsWith('$') && key !== '') {
      keys.push({ key, path: [...scope.base, ...key.split('.')], start, end: stop, quote })
    }
  }

  let i = 0
  while (i < end) {
    const ch = text[i] as string
    const next = text[i + 1]
    const frame = top()

    if (ch === '/' && next === '/') {
      const newline = text.indexOf('\n', i)
      if (newline === -1 || newline >= end) {
        inComment = true
        break
      }
      i = newline + 1
      continue
    }
    if (ch === '/' && next === '*') {
      const close = text.indexOf('*/', i + 2)
      if (close === -1 || close + 2 > end) {
        inComment = true
        break
      }
      i = close + 2
      continue
    }
    if (SPACE.test(ch)) {
      i++
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const atKey = frame.kind === 'object' && frame.state === 'key' && ch !== '`'
      const close = stringEnd(text, i, end)
      if (close === -1) {
        openString = {
          quote: ch,
          start: i,
          scope: atKey && frame.kind === 'object' ? frame.scope : null
        }
        break
      }
      if (atKey && frame.kind === 'object') {
        recordKey(frame, unescape(text.slice(i + 1, close)), i, close + 1, ch)
      } else {
        valueDone(frame)
      }
      i = close + 1
      continue
    }
    if (ch === '{') {
      let scope: KeyScope | null = null
      if (frame.kind === 'object') {
        if (frame.state === 'value') scope = childScope(frame, kind)
      } else if (frame.expectValue) {
        scope = frame.element
      }
      frames.push({ kind: 'object', scope, state: 'key', key: null })
      i++
      continue
    }
    if (ch === '[' || ch === '(') {
      const element =
        ch === '[' && frame.kind === 'object' && frame.state === 'value'
          ? arrayElementScope(frame)
          : null
      frames.push({ kind: ch === '[' ? 'array' : 'paren', element, expectValue: true })
      i++
      continue
    }
    if (ch === '}' || ch === ']' || ch === ')') {
      if (frames.length > 1) frames.pop()
      valueDone(top())
      i++
      continue
    }
    if (ch === ':') {
      if (frame.kind === 'object' && frame.state === 'colon') frame.state = 'value'
      i++
      continue
    }
    if (ch === ',') {
      if (frame.kind === 'object') {
        frame.state = 'key'
        frame.key = null
      } else {
        frame.expectValue = true
      }
      i++
      continue
    }
    if (ch === '/' && isValuePosition(frame)) {
      i = regexEnd(text, i, end)
      valueDone(frame)
      continue
    }
    if (isIdentChar(ch)) {
      let j = i + 1
      while (j < end && isIdentChar(text[j])) j++
      if (frame.kind === 'object' && frame.state === 'key') {
        recordKey(frame, text.slice(i, j), i, j, null)
      } else {
        valueDone(frame)
      }
      i = j
      continue
    }
    i++
  }
  return { top: top(), keys, openString, inComment }
}

/** Every key of the text that names a field (operators excluded), in order. */
export function scanKeys(text: string, kind: CompletionFieldKind): KeyToken[] {
  return scan(text, kind).keys
}

/** A key position at the caret: what is typed so far and what fits there. */
export interface CompletionContext {
  scope: KeyScope
  /** Text typed so far (without the opening quote). */
  prefix: string
  /** Range the accepted suggestion replaces (inside the quotes when quoted). */
  start: number
  end: number
  quote: '"' | "'" | null
}

/** The key position at `caret`, or null when the caret is not where a key is expected. */
export function completionContext(
  text: string,
  caret: number,
  kind: CompletionFieldKind
): CompletionContext | null {
  if (caret < 0 || caret > text.length) return null
  const atCaret = scan(text, kind, caret)
  if (atCaret.inComment) return null
  if (atCaret.openString) {
    const { quote, start, scope } = atCaret.openString
    if (!scope || (quote !== '"' && quote !== "'")) return null
    const prefix = text.slice(start + 1, caret)
    if (prefix.includes('\\')) return null
    let stop = caret
    while (stop < text.length && text[stop] !== quote && text[stop] !== '\n') stop++
    return { scope, prefix, start: start + 1, end: stop, quote }
  }

  let identStart = caret
  while (identStart > 0 && isIdentChar(text[identStart - 1])) identStart--
  const before = identStart === caret ? atCaret : scan(text, kind, identStart)
  if (before.inComment || before.openString) return null
  const frame = before.top
  if (frame.kind !== 'object' || frame.state !== 'key' || !frame.scope) return null
  let stop = caret
  while (stop < text.length && isIdentChar(text[stop])) stop++
  return {
    scope: frame.scope,
    prefix: text.slice(identStart, caret),
    start: identStart,
    end: stop,
    quote: null
  }
}
