// Build of the server-mode Node bundle (features/server-mode.md): `npm run build:server`.
// Dependencies stay external (installed with `npm ci --omit=dev` in the image); the shared
// code, including the locale files (import.meta.glob), is bundled.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

const pkg = JSON.parse(readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8')) as {
  version: string
}

export default defineConfig({
  resolve: { alias: { '@shared': resolve(import.meta.dirname, 'src/shared') } },
  define: { __MONGROVE_VERSION__: JSON.stringify(pkg.version) },
  publicDir: false,
  build: {
    ssr: resolve(import.meta.dirname, 'src/server/main.ts'),
    outDir: 'out/server',
    emptyOutDir: true,
    target: 'node24',
    sourcemap: true,
    minify: false,
    rollupOptions: { output: { format: 'es', entryFileNames: 'main.js' } }
  }
})
