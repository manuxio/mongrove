/** File names of exported namespaces (features/import-export.md, "File names"). */
import { extensionOf, type ExportFormat, type Namespace } from '@shared/types/import-export'

// eslint-disable-next-line no-control-regex -- control characters are what it removes
const UNSAFE = /[<>:"/\\|?*\u0000-\u001f]/g
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i
const MAX_NAME = 200

/** A name safe on every file system: unsafe characters become `_`, never `.` or `..`. */
export function safeFileName(name: string): string {
  let safe = name.replace(UNSAFE, '_').replace(/[. ]+$/, '_')
  if (safe === '' || safe === '.' || safe === '..') safe = '_'
  if (RESERVED.test(safe)) safe = `_${safe}`
  return safe.length > MAX_NAME ? safe.slice(0, MAX_NAME) : safe
}

export interface NamespaceFiles {
  data: string
  metadata: string
}

/**
 * Relative names of the files of each namespace: `<collection>.<ext>` for a single one,
 * `<database>/<collection>.<ext>` for several. Names that collide (after making them safe,
 * compared without case) get a `-2`, `-3`… suffix.
 */
export function namespaceFileNames(
  namespaces: readonly Namespace[],
  format: ExportFormat,
  gzip: boolean
): NamespaceFiles[] {
  const used = new Set<string>()
  const suffix = gzip ? '.gz' : ''
  const extension = extensionOf(format)
  return namespaces.map((namespace) => {
    const folder = namespaces.length > 1 ? `${safeFileName(namespace.database)}/` : ''
    const base = safeFileName(namespace.collection)
    let candidate = `${folder}${base}`
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${folder}${base}-${n}`
    used.add(candidate.toLowerCase())
    return {
      data: `${candidate}.${extension}${suffix}`,
      metadata: `${candidate}.metadata.json${suffix}`
    }
  })
}

/** The metadata file next to a chosen BSON file: `x.bson[.gz]` → `x.metadata.json[.gz]`. */
export function siblingMetadataPath(path: string, gzip: boolean): string {
  const suffix = gzip ? '.gz' : ''
  const stripped = path.replace(/\.gz$/i, '').replace(/\.bson$/i, '')
  return `${stripped}.metadata.json${suffix}`
}
