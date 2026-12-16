// Generates the app icons in build/ from build/brand/app-icon-dark.svg.
//
//   npx electron scripts/generate-icons.mjs
//
// Electron (already a dev dependency) rasterises the SVG with Chromium: the SVG is drawn on a
// canvas at each size, so the PNGs have exact pixel sizes whatever the display scaling.
// Output (see build/README.md):
//   build/icon.png   1024x1024, full bleed (Linux, BrowserWindow icon, electron-builder fallback)
//   build/icon.ico   16, 24, 32, 48, 64, 128, 256 (PNG-compressed entries, Windows Vista+)
//   build/icon.icns  16..1024 (PNG entries, macOS 10.7+), drawn on Apple's icon grid: the
//                    rounded square takes 824 of 1024 px, centred, like other dock icons.
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow } from 'electron'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const buildDir = join(root, 'build')
const SOURCE = join(buildDir, 'brand', 'app-icon-dark.svg')

const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
// ICNS element types holding PNG data, by pixel size.
const ICNS_TYPES = [
  ['icp4', 16],
  ['icp5', 32],
  ['icp6', 64],
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024],
  ['ic11', 32],
  ['ic12', 64],
  ['ic13', 256],
  ['ic14', 512]
]
/** Share of the canvas taken by the rounded square in macOS icons (824 / 1024). */
const MAC_CONTENT_SCALE = 824 / 1024

/** Renders the SVG at `size` px (content scaled by `scale`, centred) and returns PNG bytes. */
async function render(win, svg, size, scale = 1) {
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
  const script = `(async () => {
    const img = new Image();
    img.src = ${JSON.stringify(dataUrl)};
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = ${size};
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    const inner = ${size} * ${scale};
    const offset = (${size} - inner) / 2;
    ctx.drawImage(img, offset, offset, inner, inner);
    return canvas.toDataURL('image/png');
  })()`
  const result = await win.webContents.executeJavaScript(script)
  return Buffer.from(result.slice(result.indexOf(',') + 1), 'base64')
}

/** Packs PNG images into an ICO file (PNG-compressed entries). */
function packIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // 1 = icon
  header.writeUInt16LE(images.length, 4)
  const entries = []
  let offset = 6 + 16 * images.length
  for (const { size, png } of images) {
    const entry = Buffer.alloc(16)
    entry.writeUInt8(size >= 256 ? 0 : size, 0) // 0 means 256
    entry.writeUInt8(size >= 256 ? 0 : size, 1)
    entry.writeUInt8(0, 2) // no palette
    entry.writeUInt8(0, 3)
    entry.writeUInt16LE(1, 4) // colour planes
    entry.writeUInt16LE(32, 6) // bits per pixel
    entry.writeUInt32LE(png.length, 8)
    entry.writeUInt32LE(offset, 12)
    offset += png.length
    entries.push(entry)
  }
  return Buffer.concat([header, ...entries, ...images.map((image) => image.png)])
}

/** Packs PNG images into an ICNS file. */
function packIcns(elements) {
  const chunks = elements.map(({ type, png }) => {
    const head = Buffer.alloc(8)
    head.write(type, 0, 'ascii')
    head.writeUInt32BE(png.length + 8, 4)
    return Buffer.concat([head, png])
  })
  const body = Buffer.concat(chunks)
  const head = Buffer.alloc(8)
  head.write('icns', 0, 'ascii')
  head.writeUInt32BE(body.length + 8, 4)
  return Buffer.concat([head, body])
}

async function main() {
  const svg = await readFile(SOURCE, 'utf8')
  const win = new BrowserWindow({
    show: false,
    width: 200,
    height: 200,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false }
  })
  await win.loadURL('data:text/html;charset=utf-8,<!doctype html><title>icons</title>')

  const png1024 = await render(win, svg, 1024)
  await writeFile(join(buildDir, 'icon.png'), png1024)

  const ico = []
  for (const size of ICO_SIZES) ico.push({ size, png: await render(win, svg, size) })
  await writeFile(join(buildDir, 'icon.ico'), packIco(ico))

  const macPngs = new Map()
  const icns = []
  for (const [type, size] of ICNS_TYPES) {
    if (!macPngs.has(size)) macPngs.set(size, await render(win, svg, size, MAC_CONTENT_SCALE))
    icns.push({ type, png: macPngs.get(size) })
  }
  await writeFile(join(buildDir, 'icon.icns'), packIcns(icns))

  win.destroy()
  console.log('Wrote build/icon.png, build/icon.ico, build/icon.icns')
}

app.disableHardwareAcceleration()
app
  .whenReady()
  .then(main)
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error)
      app.exit(1)
    }
  )
