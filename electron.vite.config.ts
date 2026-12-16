import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const shared = resolve(import.meta.dirname, 'src/shared')
// Logo sources (build/README.md), imported by the splash and the renderer.
const brand = resolve(import.meta.dirname, 'build/brand')

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': shared, '@brand': brand } }
  },
  preload: {
    resolve: { alias: { '@shared': shared } },
    build: {
      rollupOptions: {
        // Sandboxed preload scripts must be CommonJS.
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@shared': shared,
        '@brand': brand,
        '@renderer': resolve(import.meta.dirname, 'src/renderer/src')
      }
    },
    plugins: [react(), tailwindcss()]
  }
})
