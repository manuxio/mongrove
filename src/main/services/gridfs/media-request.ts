import { Readable } from 'node:stream'
import type { GridFsLinks } from './gridfs-links'
import type { GridFsService } from './gridfs-service'
import { FILE_RESPONSE_HEADERS, fileResponse } from './media-http'

/** Host of the media URLs: `mongrove-media://file/<token>`. */
export const MEDIA_HOST = 'file'

function plain(status: number): Response {
  return new Response(null, { status, headers: { ...FILE_RESPONSE_HEADERS } })
}

/**
 * Answers a request of the desktop media protocol (features/gridfs.md): only GET / HEAD of
 * `mongrove-media://file/<token>` with a live media link; the file is streamed with Range
 * support. Electron-free (a fetch `Request` in, a `Response` out), so it is unit-tested.
 */
export async function handleMediaRequest(
  request: Request,
  links: GridFsLinks,
  service: GridFsService,
  log: (message: string, error: unknown) => void = (message, error) => console.error(message, error)
): Promise<Response> {
  const method = request.method.toUpperCase()
  if (method !== 'GET' && method !== 'HEAD') return plain(405)
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return plain(400)
  }
  if (url.host !== MEDIA_HOST) return plain(404)
  const target = links.use(url.pathname.replace(/^\//, ''))
  if (!target || target.kind === 'upload') return plain(404)
  try {
    const response = await fileResponse(
      service,
      { ...target, kind: target.kind },
      { method, range: request.headers.get('range') }
    )
    const body = response.body ? (Readable.toWeb(response.body) as unknown as ReadableStream) : null
    return new Response(body, { status: response.status, headers: response.headers })
  } catch (error) {
    // Not connected any more, or a server error: nothing useful for a media element.
    log('[gridfs] media request failed', error)
    return plain(503)
  }
}
