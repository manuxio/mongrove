/**
 * Content types of GridFS files (features/gridfs.md): from the file document, else guessed
 * from the file name's extension; and what kind of preview a type gets. Pure functions,
 * shared by main (what a media response may be served as) and the renderer (previews).
 */

/** Extension (lowercase, without the dot) → content type. */
const BY_EXTENSION: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  aac: 'audio/aac',
  m4a: 'audio/mp4',
  weba: 'audio/webm',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mov: 'video/quicktime',
  pdf: 'application/pdf',
  json: 'application/json',
  ndjson: 'application/x-ndjson',
  jsonl: 'application/x-ndjson',
  xml: 'application/xml',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  txt: 'text/plain',
  log: 'text/plain',
  md: 'text/markdown',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  ts: 'text/plain',
  ini: 'text/plain',
  conf: 'text/plain',
  sql: 'text/plain',
  sh: 'text/plain',
  py: 'text/plain',
  zip: 'application/zip',
  gz: 'application/gzip'
}

/** Text-like types that are not `text/*`. */
const TEXT_TYPES: ReadonlySet<string> = new Set([
  'application/json',
  'application/x-ndjson',
  'application/ld+json',
  'application/xml',
  'application/yaml',
  'application/x-yaml',
  'application/javascript',
  'application/x-sh',
  'application/sql'
])

/** Images, audio and video Chromium can show; only these are ever served inline. */
const INLINE_IMAGE_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/avif',
  'image/svg+xml',
  'image/x-icon',
  'image/vnd.microsoft.icon'
])

/** The lowercase extension of a file name, or '' (none, or a dot file). */
export function fileExtension(filename: string): string {
  const base = filename.slice(Math.max(filename.lastIndexOf('/'), filename.lastIndexOf('\\')) + 1)
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : ''
}

/** The content type for a file name, or null when the extension is unknown. */
export function contentTypeFromFilename(filename: string): string | null {
  return BY_EXTENSION[fileExtension(filename)] ?? null
}

/** `type/subtype` in lowercase, without parameters (`; charset=…`); null when malformed. */
export function normalizeContentType(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const type = value.split(';')[0]?.trim().toLowerCase() ?? ''
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(type) ? type : null
}

export interface ResolvedContentType {
  /** Normalised `type/subtype`, or null when unknown. */
  type: string | null
  /** True when guessed from the extension (not stored in the file document). */
  guessed: boolean
}

/**
 * The type of a file: the deprecated top-level `contentType`, else `metadata.contentType`,
 * else guessed from the file name.
 */
export function resolveContentType(file: {
  contentType?: unknown
  metadata?: unknown
  filename?: unknown
}): ResolvedContentType {
  const stored =
    normalizeContentType(file.contentType) ??
    (typeof file.metadata === 'object' && file.metadata !== null
      ? normalizeContentType((file.metadata as { contentType?: unknown }).contentType)
      : null)
  if (stored) return { type: stored, guessed: false }
  const guessed = typeof file.filename === 'string' ? contentTypeFromFilename(file.filename) : null
  return { type: guessed, guessed: guessed !== null }
}

export type PreviewKind = 'image' | 'audio' | 'video' | 'text' | 'none'

/** Which preview a content type gets (PDF and other documents: none). */
export function previewKind(type: string | null): PreviewKind {
  if (type === null) return 'none'
  if (INLINE_IMAGE_TYPES.has(type)) return 'image'
  if (type.startsWith('audio/')) return 'audio'
  if (type.startsWith('video/')) return 'video'
  if (type.startsWith('text/') || TEXT_TYPES.has(type) || type.endsWith('+json')) return 'text'
  if (type.endsWith('+xml')) return 'text'
  return 'none'
}

/**
 * The type a media link may be served as: images, audio and video only; anything else is
 * `application/octet-stream`, so no other type is ever rendered from a media URL.
 */
export function inlineMediaType(type: string | null): string {
  const kind = previewKind(type)
  return type !== null && (kind === 'image' || kind === 'audio' || kind === 'video')
    ? type
    : 'application/octet-stream'
}
