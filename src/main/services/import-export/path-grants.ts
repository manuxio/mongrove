/**
 * Desktop: the paths the user picked in a native dialog during this session. Import and
 * export only touch granted paths, so a compromised renderer cannot read or overwrite
 * arbitrary files by sending a path of its own (features/import-export.md, "Safety").
 */
import { resolve } from 'node:path'

export type GrantKind = 'read' | 'write' | 'folder'

/** Grants kept per kind (oldest forgotten first). */
const MAX_GRANTS = 200

export class PathGrants {
  private readonly grants: Record<GrantKind, string[]> = { read: [], write: [], folder: [] }

  constructor(private readonly caseInsensitive = process.platform !== 'linux') {}

  private key(path: string): string {
    const absolute = resolve(path)
    return this.caseInsensitive ? absolute.toLowerCase() : absolute
  }

  grant(path: string, kind: GrantKind): void {
    const key = this.key(path)
    const list = this.grants[kind]
    const existing = list.indexOf(key)
    if (existing !== -1) list.splice(existing, 1)
    list.push(key)
    if (list.length > MAX_GRANTS) list.shift()
  }

  allows(path: string, kind: GrantKind): boolean {
    return this.grants[kind].includes(this.key(path))
  }
}
