import { fromIpc } from '@shared/bson-serialize'
import type { IndexInfo } from '@shared/types/explorer'

/** Index key in shell style, e.g. `{ a: 1, b: -1 }` or `{ "$**": "text" }`. Not translated. */
export function formatIndexKey(key: IndexInfo['key']): string {
  const doc = fromIpc<Record<string, unknown>>(key)
  if (doc === null || typeof doc !== 'object') return ''
  const fields = Object.entries(doc).map(([name, value]) => {
    const field =
      /^[A-Za-z_$][\w$]*$/.test(name) && !name.startsWith('$') ? name : JSON.stringify(name)
    // Int32 / Double / Long print their numeric value; strings ("text", "2dsphere") are quoted.
    const shown = typeof value === 'string' ? JSON.stringify(value) : String(value)
    return `${field}: ${shown}`
  })
  return fields.length > 0 ? `{ ${fields.join(', ')} }` : '{}'
}

export type IndexBadge =
  { key: 'unique' | 'sparse' | 'partial' | 'hidden' } | { key: 'ttl'; seconds: number }

/** The option badges of an index, in display order. */
export function indexBadges(index: IndexInfo): IndexBadge[] {
  const badges: IndexBadge[] = []
  if (index.unique) badges.push({ key: 'unique' })
  if (index.sparse) badges.push({ key: 'sparse' })
  if (index.expireAfterSeconds !== undefined) {
    badges.push({ key: 'ttl', seconds: index.expireAfterSeconds })
  }
  if (index.partialFilterExpression !== undefined) badges.push({ key: 'partial' })
  if (index.hidden) badges.push({ key: 'hidden' })
  return badges
}
