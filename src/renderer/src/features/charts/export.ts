/** Saving a chart's image or data (features/query-charts.md, *Export*): a browser download. */

function download(url: string, fileName: string, revoke: boolean): void {
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Revoked later: the download reads the blob asynchronously.
  if (revoke) window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export function downloadText(text: string, fileName: string, mimeType: string): void {
  download(
    URL.createObjectURL(new Blob([text], { type: `${mimeType};charset=utf-8` })),
    fileName,
    true
  )
}

export function downloadDataUrl(dataUrl: string, fileName: string): void {
  download(dataUrl, fileName, false)
}

/** A file name from the collection and the chart type (not translated: a file name). */
export function exportFileName(collection: string, type: string, extension: string): string {
  const safe = collection.replace(/[^\w.-]+/g, '_').slice(0, 80) || 'chart'
  return `${safe}-${type}.${extension}`
}

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

/** An SVG of a single value (no ECharts needed). */
export function singleValueSvg(
  value: string,
  caption: string,
  colors: { fg: string; fgMuted: string; surface: string; font: string }
): string {
  const width = 480
  const height = 240
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="100%" height="100%" fill="${escapeXml(colors.surface)}"/>`,
    `<text x="50%" y="48%" text-anchor="middle" font-family="${escapeXml(colors.font)}" font-size="56" font-weight="600" fill="${escapeXml(colors.fg)}">${escapeXml(value)}</text>`,
    `<text x="50%" y="70%" text-anchor="middle" font-family="${escapeXml(colors.font)}" font-size="16" fill="${escapeXml(colors.fgMuted)}">${escapeXml(caption)}</text>`,
    '</svg>'
  ].join('')
}

/** Rasterises an SVG to a PNG data URL (twice its size). */
export async function svgToPng(svg: string): Promise<string> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const image = new Image()
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('SVG could not be loaded'))
      image.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = image.width * 2
    canvas.height = image.height * 2
    const context = canvas.getContext('2d')
    if (!context) throw new Error('No 2D context')
    context.scale(2, 2)
    context.drawImage(image, 0, 0)
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(url)
  }
}
