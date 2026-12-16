/**
 * Monaco themes that follow the app's appearance: colours from the CSS tokens of
 * app/styles.css (theme and accent preset, see app/theme.ts) and the code font size of the
 * interface text size. Part of the lazy ShellEditor chunk.
 */
import { monaco } from './monaco'
import { cssColorToHex, editorTheme, PALETTE_VARIABLES, type EditorPalette } from './editor-logic'

const LIGHT_THEME = 'mongrove-light'
const DARK_THEME = 'mongrove-dark'
/** `text-ui` of app/styles.css, in rem. */
const CODE_FONT_REM = 0.8125
/** The accent preset's <style> element (app/theme.ts). */
const ACCENT_STYLE_ID = 'mg-accent'

const isDark = (): boolean => document.documentElement.classList.contains('dark')

/** Reads the palette from the CSS variables, resolved to rgb() by a hidden probe element. */
function readPalette(): EditorPalette {
  const probe = document.createElement('span')
  probe.style.display = 'none'
  document.body.appendChild(probe)
  try {
    const entries = Object.entries(PALETTE_VARIABLES).map(([key, variable]) => {
      probe.style.color = `var(${variable})`
      return [key, cssColorToHex(getComputedStyle(probe).color, isDark() ? '#ffffff' : '#000000')]
    })
    return Object.fromEntries(entries) as EditorPalette
  } finally {
    probe.remove()
  }
}

/** Defines the theme of the current appearance and applies it (Monaco themes are global). */
export function applyEditorTheme(): void {
  const dark = isDark()
  const name = dark ? DARK_THEME : LIGHT_THEME
  monaco.editor.defineTheme(name, editorTheme(readPalette(), dark))
  monaco.editor.setTheme(name)
}

/** The code font size in px: `text-ui` at the current interface text size. */
export function codeFontSize(): number {
  const root = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  return Math.round(root * CODE_FONT_REM * 10) / 10
}

/**
 * Calls `onChange` when the appearance changes: the `dark` class and the interface text size
 * on <html>, or the accent <style> in <head>. Returns the function that stops watching.
 */
export function watchAppearance(onChange: () => void): () => void {
  let frame = 0
  const schedule = (): void => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(onChange)
  }
  const root = new MutationObserver(schedule)
  root.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] })
  // Only the accent preset (app/theme.ts), not the style elements Monaco itself adds.
  const isAccent = (node: Node): boolean =>
    node instanceof Element
      ? node.id === ACCENT_STYLE_ID
      : node.parentElement?.id === ACCENT_STYLE_ID
  const head = new MutationObserver((records) => {
    if (records.some((r) => isAccent(r.target) || [...r.addedNodes].some(isAccent))) schedule()
  })
  head.observe(document.head, { childList: true, subtree: true, characterData: true })
  return () => {
    cancelAnimationFrame(frame)
    root.disconnect()
    head.disconnect()
  }
}
