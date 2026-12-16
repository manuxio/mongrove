import { Fragment, type ReactNode } from 'react'

const MARK = '\u0001'
const PLACEHOLDER = new RegExp(`${MARK}(\\w+)${MARK}`)

/**
 * Placeholder values for `t()` that `withNodes` can later replace with elements, so a
 * translated sentence can show names in code style without splitting it into fragments.
 */
export function nodePlaceholders<K extends string>(keys: readonly K[]): Record<K, string> {
  const result = {} as Record<K, string>
  for (const key of keys) result[key] = `${MARK}${key}${MARK}`
  return result
}

/** Replaces the placeholders of `nodePlaceholders` in a translated text with nodes. */
export function withNodes(text: string, nodes: Record<string, ReactNode>): ReactNode {
  const parts = text.split(PLACEHOLDER)
  // split() with a capture group: even indexes are text, odd indexes placeholder names.
  return parts.map((part, index) =>
    index % 2 === 0 ? part : <Fragment key={index}>{nodes[part] ?? part}</Fragment>
  )
}

/** A name from the database (field, command, user) inside a sentence. */
export function Code({ children }: { children: ReactNode }): React.JSX.Element {
  return <code className="font-mono text-fg [overflow-wrap:anywhere] select-text">{children}</code>
}
