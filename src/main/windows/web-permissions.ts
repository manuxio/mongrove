/**
 * Which permissions the app's pages get (web-security.ts): the clipboard ones the app uses,
 * for the app's own pages only. Everything else is refused.
 */

/** Permissions the renderer needs: `navigator.clipboard.writeText` / `readText`. */
const GRANTED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'clipboard-read'])

/** True for a page of the app: the packaged renderer (file:) or the development server. */
export function isAppUrl(url: string, devServerUrl?: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol === 'file:') return true
  if (!devServerUrl) return false
  try {
    return parsed.origin === new URL(devServerUrl).origin
  } catch {
    return false
  }
}

/** Whether a page may use a permission: only the clipboard, only for the app's own pages. */
export function allowPermission(permission: string, url: string, devServerUrl?: string): boolean {
  return GRANTED_PERMISSIONS.has(permission) && isAppUrl(url, devServerUrl)
}
