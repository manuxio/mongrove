/**
 * React rendering of highlighted code: one `<span>` per coloured token, plain text as is.
 *
 * Colours are the theme tokens of the tree view (`--mg-syntax-*`, the key colour, muted
 * text), so a value looks the same in the tree, the JSON tab and the Query code. Only colours
 * change between tokens, never weight or style, so the text keeps the exact width of the
 * editable layer laid over it in `CodeEditor`.
 */
import { useMemo, type ReactNode } from 'react'
import type { CodeLanguage } from './languages'
import { tokenize, type Token, type TokenKind } from './tokenize'

export const TOKEN_CLASSES: Record<TokenKind, string> = {
  plain: '',
  key: 'text-accent-text',
  string: 'text-syntax-string',
  regex: 'text-syntax-string',
  number: 'text-syntax-number',
  boolean: 'text-syntax-boolean',
  null: 'text-fg-muted',
  keyword: 'text-accent',
  comment: 'text-fg-muted',
  objectId: 'text-syntax-objectid',
  bson: 'text-syntax-other',
  variable: 'text-syntax-boolean'
}

/** Above this length the text is shown without colours (typing stays responsive). */
export const MAX_HIGHLIGHT_LENGTH = 500_000

/** Tokens as React nodes. */
export function renderTokens(tokens: readonly Token[]): ReactNode[] {
  return tokens.map((token, index) => {
    const className = TOKEN_CLASSES[token.kind]
    return className ? (
      <span key={index} className={className}>
        {token.text}
      </span>
    ) : (
      token.text
    )
  })
}

/** Highlighted `code` as React nodes (plain text when too long). */
export function highlightCode(code: string, language: CodeLanguage): ReactNode[] {
  if (code.length > MAX_HIGHLIGHT_LENGTH) return [code]
  return renderTokens(tokenize(code, language))
}

/** Memoised highlighted code, to put inside a `<pre>` or `<code>`. */
export function Highlighted({
  code,
  language
}: {
  code: string
  language: CodeLanguage
}): React.JSX.Element {
  const nodes = useMemo(() => highlightCode(code, language), [code, language])
  return <>{nodes}</>
}
