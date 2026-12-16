/** Styles copied to the mirror so that its text wraps exactly like the textarea's. */
const MIRRORED = [
  'boxSizing',
  'width',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'borderStyle',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'fontVariant',
  'fontVariantLigatures',
  'letterSpacing',
  'lineHeight',
  'tabSize',
  'textIndent',
  'textTransform',
  'whiteSpace',
  'wordBreak',
  'overflowWrap',
  'wordSpacing'
] as const

export interface CaretRect {
  /** Viewport coordinates of the caret's top-left corner. */
  left: number
  top: number
  /** Line height at the caret. */
  height: number
}

/**
 * Viewport position of a character offset in a textarea, measured with an off-screen mirror
 * element that wraps the text the same way.
 */
export function caretCoordinates(textarea: HTMLTextAreaElement, position: number): CaretRect {
  const style = window.getComputedStyle(textarea)
  const mirror = document.createElement('div')
  for (const property of MIRRORED) mirror.style[property] = style[property]
  mirror.style.position = 'absolute'
  mirror.style.visibility = 'hidden'
  mirror.style.top = '0'
  mirror.style.left = '-9999px'
  mirror.style.overflow = 'hidden'
  mirror.style.height = 'auto'
  if (textarea.getAttribute('wrap') === 'off') mirror.style.whiteSpace = 'pre'
  else if (style.whiteSpace === 'normal' || style.whiteSpace === '')
    mirror.style.whiteSpace = 'pre-wrap'
  mirror.textContent = textarea.value.slice(0, position)
  const marker = document.createElement('span')
  // A zero-width character keeps the span on the caret's line.
  marker.textContent = textarea.value.slice(position, position + 1) || '\u200b'
  mirror.appendChild(marker)
  document.body.appendChild(mirror)
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.4 || 16
  const box = textarea.getBoundingClientRect()
  const rect = {
    left: box.left + marker.offsetLeft - textarea.scrollLeft,
    top: box.top + marker.offsetTop - textarea.scrollTop,
    height: lineHeight
  }
  mirror.remove()
  return rect
}
