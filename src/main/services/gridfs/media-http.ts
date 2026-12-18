/**
 * HTTP-style responses for GridFS files (features/gridfs.md, "Media and download
 * streaming"): `Range` parsing, status, headers and a byte stream. Shared by the desktop
 * `mongrove-media://` protocol and the server-mode `/api/gridfs/<token>` route, so both
 * behave the same (seeking in audio and video, downloads with a safe file name).
 */
import type { Readable } from 'node:stream'
import { inlineMediaType, resolveContentType } from '@shared/gridfs/content-type'
import { GRIDFS_ERROR_CODES, type BucketRef } from '@shared/types/gridfs'
import { IpcRequestError } from '../../ipc/errors'
import type { GridFsService } from './gridfs-service'

/** Bytes `start` (inclusive) to `end` (exclusive). */
export interface ByteRange {
  start: number
  end: number
}

export type RangeResult =
  { kind: 'full' } | { kind: 'partial'; range: ByteRange } | { kind: 'unsatisfiable' }

/**
 * Parses a `Range` header for a file of `size` bytes. Only one `bytes=` range is honoured;
 * anything else (other units, several ranges, bad syntax) is ignored and the whole file is
 * sent, as RFC 9110 allows.
 */
const MAX_RANGE_HEADER = 200

export function parseRange(header: string | null | undefined, size: number): RangeResult {
  // A real Range header is short; whitespace is dropped first so the pattern stays linear.
  if (!header || header.length > MAX_RANGE_HEADER) return { kind: 'full' }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.replace(/\s+/g, ''))
  if (!match) return { kind: 'full' }
  const [, first = '', last = ''] = match
  if (first === '' && last === '') return { kind: 'full' }
  if (first === '') {
    // Suffix range: the last N bytes.
    const length = Number(last)
    if (length === 0 || size === 0) return { kind: 'unsatisfiable' }
    return { kind: 'partial', range: { start: Math.max(0, size - length), end: size } }
  }
  const start = Number(first)
  if (!Number.isSafeInteger(start) || start >= size) return { kind: 'unsatisfiable' }
  if (last === '') return { kind: 'partial', range: { start, end: size } }
  const lastByte = Number(last)
  if (!Number.isSafeInteger(lastByte) || lastByte < start) return { kind: 'full' }
  return { kind: 'partial', range: { start, end: Math.min(lastByte + 1, size) } }
}

/** The last path segment of a stored file name, without control characters. */
export function safeFileName(filename: string, fallback = 'download'): string {
  const base = filename.split(/[/\\]/).pop() ?? ''
  // eslint-disable-next-line no-control-regex -- removing control characters on purpose
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  return clean === '' || clean === '.' || clean === '..' ? fallback : clean
}

/**
 * `Content-Disposition` with an ASCII fallback name and the exact UTF-8 name (RFC 6266 /
 * RFC 8187), so any stored name is safe in the header.
 */
export function contentDisposition(kind: 'inline' | 'attachment', filename: string): string {
  const name = safeFileName(filename)
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\%;]/g, '_')
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  )
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

/** Headers on every file response: no script, no sniffing, no caching, same origin only. */
export const FILE_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'private, no-store',
  'Cross-Origin-Resource-Policy': 'same-origin'
}

export interface FileResponse {
  status: number
  headers: Record<string, string>
  /** Null for HEAD, errors and empty ranges. */
  body: Readable | null
}

export interface FileResponseRequest {
  method: string
  range: string | null | undefined
}

/**
 * The response for one file: 200 with the whole file, 206 with the requested range, 416
 * when the range is outside the file, 404 when the file no longer exists. Media links are
 * `inline`, but only images, audio and video keep their type (anything else is sent as
 * `application/octet-stream`); download links are attachments with the file name.
 */
export async function fileResponse(
  service: GridFsService,
  target: BucketRef & { fileId: unknown; kind: 'media' | 'download' },
  request: FileResponseRequest
): Promise<FileResponse> {
  let file
  try {
    file = await service.requireFile(target, target.fileId)
  } catch (error) {
    if (error instanceof IpcRequestError && error.code === GRIDFS_ERROR_CODES.fileNotFound) {
      return { status: 404, headers: { ...FILE_RESPONSE_HEADERS }, body: null }
    }
    throw error
  }
  const size = file.length
  const headers: Record<string, string> = {
    ...FILE_RESPONSE_HEADERS,
    'Accept-Ranges': 'bytes',
    'Content-Type':
      target.kind === 'media'
        ? inlineMediaType(resolveContentType(file.document).type)
        : 'application/octet-stream',
    'Content-Disposition': contentDisposition(
      target.kind === 'media' ? 'inline' : 'attachment',
      file.filename
    )
  }
  const range = parseRange(request.range, size)
  if (range.kind === 'unsatisfiable') {
    headers['Content-Range'] = `bytes */${size}`
    return { status: 416, headers, body: null }
  }
  const { start, end } = range.kind === 'partial' ? range.range : { start: 0, end: size }
  headers['Content-Length'] = String(end - start)
  const status = range.kind === 'partial' ? 206 : 200
  if (range.kind === 'partial') headers['Content-Range'] = `bytes ${start}-${end - 1}/${size}`
  const isHead = request.method.toUpperCase() === 'HEAD'
  return {
    status,
    headers,
    body: isHead || end === start ? null : service.openRange(target, file, start, end)
  }
}
