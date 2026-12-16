/**
 * Monaco themes that follow the app's appearance: colours from the CSS tokens of
 * app/styles.css (theme and accent preset, see app/theme.ts), the code font and the code font
 * size (`--font-mono`, `--text-code`, see app/code-font.ts). Part of the lazy ShellEditor chunk.
 */
import { monaco } from './monaco'
import { cssColorToHex, editorTheme, PALETTE_VARIABLES, type EditorPalette } from './editor-logic'

const LIGHT_THEME = 'mongrove-light'
const DARK_THEME = 'mongrove-dark'
/** Fallback when the tokens cannot be read: `text-code` of app/styles.css, in rem. */
const CODE_FONT_REM = 0.8125
const FALLBACK_FONT_FAMILY = "'JetBrains Mono Variable', ui-monospace, monospace"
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

/**
 * The code font size in px: the `--text-code` token (Settings › Code font size, or `text-ui`
 * at the current interface text size), resolved by a hidden probe element.
 */
export function codeFontSize(): number {
  const probe = document.createElement('span')
  probe.style.display = 'none'
  probe.style.fontSize = `var(--text-code, ${CODE_FONT_REM}rem)`
  document.body.appendChild(probe)
  try {
    const px = parseFloat(getComputedStyle(probe).fontSize)
    if (px > 0) return Math.round(px * 10) / 10
  } finally {
    probe.remove()
  }
  const root = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  return Math.round(root * CODE_FONT_REM * 10) / 10
}

/** The code font (Settings › Code font): the `--font-mono` token of <html>. */
export function codeFontFamily(): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim()
  return value === '' ? FALLBACK_FONT_FAMILY : value
}

/**
 * Calls `onChange` when the appearance changes: the `dark` class, the interface text size and
 * the code font on <html>, or the accent <style> in <head>. Returns the function that stops watching.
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
