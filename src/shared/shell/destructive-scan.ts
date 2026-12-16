/**
 * Destructive-call scanner of the SmartShell (features/smartshell.md, Safety rule 3).
 *
 * Before a run, the code is scanned for destructive calls so the UI can ask for a
 * confirmation. The scan works on tokens (acorn's tokenizer), so comments and string values
 * never count. It is best effort: code built at run time can hide a call; the read-only
 * guard in the service provider is the real protection.
 *
 * What counts:
 * - a destructive method name called as a member: `db.c.drop()`, `db.c?.drop()`,
 *   `db.c.drop?.()`, `db.c["drop"]()`. Without call parentheses (`x.drop`) or as a bare
 *   function (`drop()`) it does not count;
 * - `$out` / `$merge` as an object key: `{ $out: … }`, `{ "$out": … }`, `{ ["$out"]: … }`.
 *   As a plain string value (`print("$out")`) it does not count;
 * - `.runCommand(…)` / `.adminCommand(…)` whose argument is an object literal with a
 *   destructive command as its first key (`{ drop: "c" }`, `{ "delete": "c" }`), or a
 *   string naming one (`db.adminCommand("shutdown")`). The command name is reported.
 * Code that cannot be tokenized (incomplete while typing) is scanned up to the error.
 */

import { tokenizer, tokTypes as tt, type Token } from 'acorn'

/** Collection / database methods that destroy or overwrite data. */
export const DESTRUCTIVE_METHODS = [
  'drop',
  'dropDatabase',
  'dropIndex',
  'dropIndexes',
  'renameCollection',
  'deleteOne',
  'deleteMany',
  'remove',
  'findOneAndDelete',
  'updateMany',
  'replaceOne'
] as const

/** Aggregation stages that write. */
export const DESTRUCTIVE_STAGES = ['$out', '$merge'] as const

/** Database commands (first key of a `runCommand` / `adminCommand` document). */
export const DESTRUCTIVE_COMMANDS = [
  'drop',
  'dropDatabase',
  'dropIndexes',
  'deleteIndexes',
  'delete',
  'renameCollection',
  'shutdown'
] as const

/** Every name the scanner can report. */
export const DESTRUCTIVE_NAMES: readonly string[] = [
  ...new Set<string>([...DESTRUCTIVE_METHODS, ...DESTRUCTIVE_STAGES, ...DESTRUCTIVE_COMMANDS])
]

export interface DestructiveCall {
  name: string
  /** 1-based line of the first occurrence. */
  line: number
}

const METHODS = new Set<string>(DESTRUCTIVE_METHODS)
const STAGES = new Set<string>(DESTRUCTIVE_STAGES)
const COMMANDS = new Set<string>(DESTRUCTIVE_COMMANDS)
const COMMAND_RUNNERS = new Set(['runCommand', 'adminCommand'])

/** Reads every token it can; stops quietly at the first tokenizer error. */
function readTokens(code: string): Token[] {
  const tokens: Token[] = []
  try {
    const source = tokenizer(code, {
      ecmaVersion: 'latest',
      sourceType: 'script',
      allowAwaitOutsideFunction: true,
      allowReturnOutsideFunction: true,
      allowHashBang: true,
      locations: true
    })
    for (;;) {
      const token = source.getToken()
      if (token.type === tt.eof) break
      tokens.push(token)
    }
  } catch {
    // Incomplete or invalid code: keep the tokens read so far.
  }
  return tokens
}

/** Runtime value of a token (not in acorn's type declarations). */
function valueOf(token: Token): unknown {
  return (token as Token & { value?: unknown }).value
}

/** The word of an identifier or keyword token (`delete` is a keyword), else undefined. */
function wordOf(token: Token | undefined): string | undefined {
  if (!token) return undefined
  if (token.type === tt.name || token.type.keyword !== undefined) {
    const value = valueOf(token)
    return typeof value === 'string' ? value : undefined
  }
  return undefined
}

function stringOf(token: Token | undefined): string | undefined {
  if (!token || token.type !== tt.string) return undefined
  const value = valueOf(token)
  return typeof value === 'string' ? value : undefined
}

function is(token: Token | undefined, type: (typeof tt)[keyof typeof tt]): boolean {
  return token !== undefined && token.type === type
}

/** True when tokens[i] starts a call: `(` or `?.(`. */
function isCallAt(tokens: Token[], i: number): boolean {
  return is(tokens[i], tt.parenL) || (is(tokens[i], tt.questionDot) && is(tokens[i + 1], tt.parenL))
}

/** Index just after the call's `(` at tokens[i], or -1 when tokens[i] does not start a call. */
function callArgsAt(tokens: Token[], i: number): number {
  if (is(tokens[i], tt.parenL)) return i + 1
  if (is(tokens[i], tt.questionDot) && is(tokens[i + 1], tt.parenL)) return i + 2
  return -1
}

interface Member {
  name: string
  /** Index of the first token after the member name. */
  next: number
}

/**
 * Reads a member name at tokens[i]: `.name`, `?.name`, `["name"]`, `?.["name"]`.
 * Returns undefined when tokens[i] does not start a member access.
 */
function memberAt(tokens: Token[], i: number): Member | undefined {
  const first = tokens[i]
  if (is(first, tt.dot) || is(first, tt.questionDot)) {
    const name = wordOf(tokens[i + 1])
    if (name !== undefined) return { name, next: i + 2 }
    if (is(first, tt.questionDot) && is(tokens[i + 1], tt.bracketL)) {
      return computedAt(tokens, i + 1)
    }
    return undefined
  }
  if (is(first, tt.bracketL) && i > 0 && endsExpression(tokens[i - 1])) {
    return computedAt(tokens, i)
  }
  return undefined
}

/** `["name"]` starting at tokens[i] (the `[`). */
function computedAt(tokens: Token[], i: number): Member | undefined {
  const name = stringOf(tokens[i + 1])
  if (name === undefined || !is(tokens[i + 2], tt.bracketR)) return undefined
  return { name, next: i + 3 }
}

/** True when a token can end an expression, so a following `[` is a member access. */
function endsExpression(token: Token | undefined): boolean {
  return (
    wordOf(token) !== undefined ||
    is(token, tt.parenR) ||
    is(token, tt.bracketR) ||
    is(token, tt.string) ||
    is(token, tt.backQuote)
  )
}

/** Key of an object property starting at tokens[i] (`key:`, `"key":`, `["key"]:`). */
function keyAt(tokens: Token[], i: number): string | undefined {
  const word = wordOf(tokens[i]) ?? stringOf(tokens[i])
  if (word !== undefined) return is(tokens[i + 1], tt.colon) ? word : undefined
  const computed = is(tokens[i], tt.bracketL) ? computedAt(tokens, i) : undefined
  if (computed && is(tokens[computed.next], tt.colon)) return computed.name
  return undefined
}

/** Destructive command named by the argument starting at tokens[i], if any. */
function commandAt(tokens: Token[], i: number): string | undefined {
  const asString = stringOf(tokens[i])
  if (asString !== undefined) return COMMANDS.has(asString) ? asString : undefined
  if (!is(tokens[i], tt.braceL)) return undefined
  const key = keyAt(tokens, i + 1)
  return key !== undefined && COMMANDS.has(key) ? key : undefined
}

/**
 * Finds the destructive calls in shell code. Unique by name, in order of first appearance.
 * Never throws.
 */
export function findDestructiveCalls(code: string): DestructiveCall[] {
  const tokens = readTokens(code)
  const found = new Map<string, number>()
  const add = (name: string, token: Token | undefined): void => {
    if (!found.has(name)) found.set(name, token?.loc?.start.line ?? 1)
  }

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]

    // `$out` / `$merge` as an object key, right after `{` or `,`.
    if (i > 0 && (is(tokens[i - 1], tt.braceL) || is(tokens[i - 1], tt.comma))) {
      const key = keyAt(tokens, i)
      if (key !== undefined && STAGES.has(key)) {
        add(key, token)
        continue
      }
    }

    const member = memberAt(tokens, i)
    if (!member || !isCallAt(tokens, member.next)) continue
    if (METHODS.has(member.name)) {
      add(member.name, tokens[i + 1])
    } else if (COMMAND_RUNNERS.has(member.name)) {
      const command = commandAt(tokens, callArgsAt(tokens, member.next))
      if (command !== undefined) add(command, tokens[i + 1])
    }
  }

  return [...found].map(([name, line]) => ({ name, line }))
}
