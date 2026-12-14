import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Where Mongrove's own pages are served from. */
export interface SenderTrust {
  /** Directory of the built renderer (`out/renderer`); pages are loaded from file:// URLs in it. */
  rendererDir: string
  /** Dev server URL (`ELECTRON_RENDERER_URL`), only in development. */
  devServerUrl?: string | undefined
}

/**
 * True if `url` belongs to one of Mongrove's own pages: the dev server origin (development)
 * or a file:// URL inside the renderer directory. Anything else (remote pages, other local
 * files, about:blank, devtools…) is rejected.
 */
export function isTrustedSenderUrl(url: string | undefined | null, trust: SenderTrust): boolean {
  if (!url) return false
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }

  if (trust.devServerUrl) {
    try {
      const dev = new URL(trust.devServerUrl)
      if (parsed.origin !== 'null' && parsed.origin === dev.origin) return true
    } catch {
      // Malformed dev URL: fall through to the file:// check.
    }
  }

  if (parsed.protocol !== 'file:' || (parsed.host !== '' && parsed.host !== 'localhost')) {
    return false
  }
  let filePath: string
  try {
    filePath = fileURLToPath(parsed)
  } catch {
    return false
  }
  return isInside(resolve(trust.rendererDir), resolve(filePath))
}

function isInside(dir: string, file: string): boolean {
  const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin'
  const rel = caseInsensitive
    ? relative(dir.toLowerCase(), file.toLowerCase())
    : relative(dir, file)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}
