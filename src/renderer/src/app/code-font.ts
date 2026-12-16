import type { CodeFont } from '@shared/types/settings'

/** Bundled JetBrains Mono, then the generic monospaced font: the end of every stack. */
const FALLBACK = "'JetBrains Mono Variable', ui-monospace, monospace"

/** The platform's own monospaced fonts, in the order the platforms are most likely to have them. */
const SYSTEM_MONO =
  "ui-monospace, 'Cascadia Mono', 'SF Mono', Menlo, Consolas, 'DejaVu Sans Mono', 'Liberation Mono', monospace"

/**
 * CSS font stack of each code font (Settings › Appearance › Code font). A font that is not
 * installed falls back to the bundled JetBrains Mono; only local fonts are used (the CSP
 * allows no font downloads).
 */
export const CODE_FONT_STACKS: Record<CodeFont, string> = {
  'jetbrains-mono': `'JetBrains Mono Variable', ${SYSTEM_MONO}`,
  'cascadia-mono': `'Cascadia Mono', 'Cascadia Code', ${FALLBACK}`,
  consolas: `Consolas, ${FALLBACK}`,
  'sf-mono': `'SF Mono', SFMono-Regular, ${FALLBACK}`,
  menlo: `Menlo, ${FALLBACK}`,
  'fira-code': `'Fira Code', 'Fira Mono', ${FALLBACK}`,
  'source-code-pro': `'Source Code Pro', ${FALLBACK}`,
  'dejavu-sans-mono': `'DejaVu Sans Mono', ${FALLBACK}`,
  system: SYSTEM_MONO
}

/**
 * Applies the code font and the code editor font size by overriding the `--font-mono` and
 * `--text-code` tokens of styles.css on <html>: every `font-mono` text and every code editor
 * (Monaco included, see shell/editor/editor-theme.ts) follows at once. The defaults remove
 * the overrides, so the stylesheet values apply.
 */
export function applyCodeFont(font: CodeFont, sizePx: number): void {
  const style = document.documentElement.style
  if (font === 'jetbrains-mono') style.removeProperty('--font-mono')
  else style.setProperty('--font-mono', CODE_FONT_STACKS[font])
  if (sizePx > 0) style.setProperty('--text-code', `${sizePx}px`)
  else style.removeProperty('--text-code')
}
