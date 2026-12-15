import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, isAbsolute, join, relative, resolve } from 'node:path'

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm'
}

/** Vite puts content-hashed files in `assets/`: they never change and can be cached forever. */
const IMMUTABLE_PREFIX = 'assets/'

export interface StaticFile {
  path: string
  size: number
  contentType: string
  cacheControl: string
}

/**
 * Resolves a URL path to a file inside `root`, or null (missing, a folder, or outside the
 * root: `..`, encoded separators and NUL bytes are refused).
 */
export async function resolveStaticFile(root: string, urlPath: string): Promise<StaticFile | null> {
  let decoded: string
  try {
    decoded = decodeURIComponent(urlPath)
  } catch {
    return null
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null
  const base = resolve(root)
  const path = resolve(join(base, decoded))
  const rel = relative(base, path)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null
  let info
  try {
    info = await stat(path)
  } catch {
    return null
  }
  if (!info.isFile()) return null
  const extension = extname(path).toLowerCase()
  const immutable = rel.split(/[\\/]/).join('/').startsWith(IMMUTABLE_PREFIX)
  return {
    path,
    size: info.size,
    contentType: CONTENT_TYPES[extension] ?? 'application/octet-stream',
    cacheControl: immutable ? 'public, max-age=31536000, immutable' : 'no-cache'
  }
}

export function sendStaticFile(
  request: IncomingMessage,
  response: ServerResponse,
  file: StaticFile
): void {
  response.statusCode = 200
  response.setHeader('Content-Type', file.contentType)
  response.setHeader('Content-Length', file.size)
  response.setHeader('Cache-Control', file.cacheControl)
  if (request.method === 'HEAD') {
    response.end()
    return
  }
  const stream = createReadStream(file.path)
  stream.on('error', () => response.destroy())
  stream.pipe(response)
}
