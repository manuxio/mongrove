import logoDark from '@brand/logo-vertical-dark.svg?raw'
import logoLight from '@brand/logo-vertical-light.svg?raw'
import { sanitizeSettings } from '../services/settings/settings-validation'

/** Background colours of the brand palette (build/README.md), one per theme. */
export const SPLASH_BACKGROUND = { light: '#EEF4F0', dark: '#151B1E' } as const

export type SplashTheme = keyof typeof SPLASH_BACKGROUND

/**
 * The splash follows the saved theme setting (the window that opens next uses it too);
 * with "system", or when settings cannot be read, it follows the OS.
 */
export function splashTheme(settingsJson: string | undefined, systemDark: boolean): SplashTheme {
  let theme = 'system'
  if (settingsJson !== undefined) {
    try {
      theme = sanitizeSettings(JSON.parse(settingsJson) as unknown).theme
    } catch {
      // Unreadable settings: the settings service will fall back to defaults too.
    }
  }
  if (theme === 'light' || theme === 'dark') return theme
  return systemDark ? 'dark' : 'light'
}

/**
 * Content-Security-Policy of the splash page: no script, no network, no frames; only the
 * inline style and the inline SVG of the page itself.
 */
export const SPLASH_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'"

/** The splash page: the vertical logo, centred on the theme's background. */
export function splashHtml(theme: SplashTheme): string {
  const logo = theme === 'dark' ? logoDark : logoLight
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${SPLASH_CSP}">
<title>Mongrove</title>
<style>
html, body { margin: 0; height: 100%; overflow: hidden; background: ${SPLASH_BACKGROUND[theme]}; }
body { display: flex; align-items: center; justify-content: center; cursor: default; user-select: none; }
svg { width: 168px; height: auto; animation: splash-in 400ms ease-out both; }
@keyframes splash-in { from { opacity: 0; transform: scale(0.96); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { svg { animation: none; } }
</style>
</head>
<body>${logo}</body>
</html>`
}
