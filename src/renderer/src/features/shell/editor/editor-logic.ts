/**
 * Pure logic of the SmartShell editor (no Monaco import, so it is unit-tested in node):
 * the text a completion replaces, the history-recall decision and the Monaco theme built
 * from the app's colour tokens.
 */

/**
 * How many characters before the cursor a mongosh completion replaces. mongosh completes
 * whole expressions (`db.items.fi` → `db.items.find`), so the replaced text is the longest
 * end of `lineBeforeCursor` that is a start of `completion`; 0 means "insert at the cursor".
 */
export function completionReplaceLength(lineBeforeCursor: string, completion: string): number {
  for (let length = Math.min(lineBeforeCursor.length, completion.length); length > 0; length--) {
    if (lineBeforeCursor.endsWith(completion.slice(0, length))) return length
  }
  return 0
}

/**
 * What the suggestion list shows for a completion: only the part from the word being typed
 * on (`find`, `address.city`), not the whole expression mongosh returns.
 */
export function completionLabel(
  lineBeforeCursor: string,
  completion: string,
  replaceLength: number
): string {
  const typedWord = /[\w$]*$/.exec(lineBeforeCursor)?.[0] ?? ''
  const start = replaceLength - typedWord.length
  const label = start > 0 && start < completion.length ? completion.slice(start) : completion
  return label === '' ? completion : label
}

/** The text of the last line of `code` (the line of the cursor when `code` ends there). */
export function lastLine(code: string): string {
  return code.slice(code.lastIndexOf('\n') + 1)
}

/**
 * Whether ↑/↓ recalls history instead of moving the cursor: ↑ on the first line, ↓ on the
 * last line, with no selection (the suggestion widget is checked by the caller).
 */
export function isHistoryKey(
  direction: 'previous' | 'next',
  cursorLine: number,
  lineCount: number,
  hasSelection: boolean
): boolean {
  if (hasSelection) return false
  return direction === 'previous' ? cursorLine === 1 : cursorLine === lineCount
}

/** The colour tokens of app/styles.css the editor theme uses, as `#rrggbb` values. */
export interface EditorPalette {
  surface: string
  fg: string
  fgMuted: string
  border: string
  borderStrong: string
  hover: string
  accent: string
  accentSubtle: string
  focus: string
  popover: string
  scrollbar: string
  scrollbarHover: string
  syntaxString: string
  syntaxNumber: string
  syntaxKeyword: string
  syntaxType: string
  syntaxOther: string
}

/** The CSS variable each palette entry is read from. */
export const PALETTE_VARIABLES: Record<keyof EditorPalette, string> = {
  surface: '--mg-surface',
  fg: '--mg-fg',
  fgMuted: '--mg-fg-muted',
  border: '--mg-border',
  borderStrong: '--mg-border-strong',
  hover: '--mg-hover',
  accent: '--mg-accent',
  accentSubtle: '--mg-accent-subtle',
  focus: '--mg-focus',
  popover: '--mg-popover',
  scrollbar: '--mg-scrollbar',
  scrollbarHover: '--mg-scrollbar-hover',
  syntaxString: '--mg-syntax-string',
  syntaxNumber: '--mg-syntax-number',
  syntaxKeyword: '--mg-syntax-boolean',
  syntaxType: '--mg-syntax-objectid',
  syntaxOther: '--mg-syntax-other'
}

/**
 * Converts a computed CSS colour (`rgb(r, g, b)`, `rgba(r, g, b, a)` or `#rgb`/`#rrggbb`) to
 * `#rrggbb`; `fallback` when it cannot be read.
 */
export function cssColorToHex(value: string, fallback: string): string {
  const text = value.trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(text)) return text
  if (/^#[0-9a-f]{3}$/.test(text)) {
    return `#${[...text.slice(1)].map((c) => c + c).join('')}`
  }
  const match = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(text)
  if (!match) return fallback
  return `#${match
    .slice(1, 4)
    .map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0'))
    .join('')}`
}

/** Monaco's standalone theme data (structurally the same as `editor.IStandaloneThemeData`). */
export interface EditorThemeData {
  base: 'vs' | 'vs-dark'
  inherit: boolean
  rules: { token: string; foreground?: string; fontStyle?: string }[]
  colors: Record<string, string>
}

/** `#rrggbb` + alpha (0–255) → `#rrggbbaa`. */
function alpha(hex: string, value: number): string {
  return `${hex}${Math.round(value).toString(16).padStart(2, '0')}`
}

/** The Monaco theme matching the app's colours (light or dark). */
export function editorTheme(palette: EditorPalette, dark: boolean): EditorThemeData {
  const c = (hex: string): string => hex.slice(1)
  return {
    base: dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: [
      { token: '', foreground: c(palette.fg) },
      { token: 'keyword', foreground: c(palette.syntaxKeyword) },
      { token: 'string', foreground: c(palette.syntaxString) },
      { token: 'string.escape', foreground: c(palette.syntaxOther) },
      { token: 'number', foreground: c(palette.syntaxNumber) },
      { token: 'regexp', foreground: c(palette.syntaxOther) },
      { token: 'type.identifier', foreground: c(palette.syntaxType) },
      { token: 'comment', foreground: c(palette.fgMuted), fontStyle: 'italic' },
      { token: 'delimiter', foreground: c(palette.fg) },
      { token: 'identifier', foreground: c(palette.fg) }
    ],
    colors: {
      'editor.background': palette.surface,
      'editor.foreground': palette.fg,
      'editorCursor.foreground': palette.accent,
      'editor.lineHighlightBackground': alpha(palette.hover, 0x99),
      'editor.lineHighlightBorder': '#00000000',
      'editor.selectionBackground': alpha(palette.accent, dark ? 0x55 : 0x40),
      'editor.inactiveSelectionBackground': alpha(palette.accent, 0x26),
      'editor.wordHighlightBackground': alpha(palette.accent, 0x1f),
      'editor.findMatchHighlightBackground': alpha(palette.syntaxNumber, 0x40),
      'editorLineNumber.foreground': palette.fgMuted,
      'editorLineNumber.activeForeground': palette.fg,
      'editorIndentGuide.background1': palette.border,
      'editorWhitespace.foreground': palette.borderStrong,
      'editorBracketMatch.background': alpha(palette.accent, 0x26),
      'editorBracketMatch.border': palette.accent,
      'editorWidget.background': palette.popover,
      'editorWidget.border': palette.border,
      'editorSuggestWidget.background': palette.popover,
      'editorSuggestWidget.border': palette.border,
      'editorSuggestWidget.foreground': palette.fg,
      'editorSuggestWidget.selectedBackground': palette.accentSubtle,
      'editorSuggestWidget.selectedForeground': palette.fg,
      'editorSuggestWidget.highlightForeground': palette.accent,
      'editorSuggestWidget.focusHighlightForeground': palette.accent,
      'list.hoverBackground': palette.hover,
      focusBorder: palette.focus,
      'input.background': palette.surface,
      'input.border': palette.border,
      'scrollbarSlider.background': alpha(palette.scrollbar, 0xb3),
      'scrollbarSlider.hoverBackground': palette.scrollbarHover,
      'scrollbarSlider.activeBackground': palette.scrollbarHover,
      'scrollbar.shadow': '#00000000'
    }
  }
}
