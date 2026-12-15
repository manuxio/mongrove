/**
 * Copies text to the clipboard.
 *
 * `navigator.clipboard` exists only in secure contexts (HTTPS or localhost). Server mode may be
 * served over plain HTTP, so this falls back to a hidden textarea and `document.execCommand`.
 * Rejects when neither works.
 */
export async function copyText(text: string): Promise<void> {
  // eslint-disable-next-line no-restricted-properties -- this helper is the guarded wrapper
  const clipboard = window.isSecureContext ? navigator.clipboard : undefined
  if (typeof clipboard?.writeText === 'function') {
    await clipboard.writeText(text)
    return
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  area.style.pointerEvents = 'none'
  document.body.appendChild(area)
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
  area.select()
  // execCommand is deprecated but is the only clipboard API outside secure contexts.
  const copied = document.execCommand('copy')
  area.remove()
  previous?.focus()
  if (!copied) throw new Error('Copy to clipboard failed')
}
