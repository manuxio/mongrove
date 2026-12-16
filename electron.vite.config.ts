import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const shared = resolve(import.meta.dirname, 'src/shared')
// Logo sources (build/README.md), imported by the splash and the renderer.
const brand = resolve(import.meta.dirname, 'build/brand')

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': shared, '@brand': brand } },
    build: {
      rollupOptions: {
        // The app (the default entry, out/main/index.js) and the SmartShell worker process
        // (out/main/shell-worker.js, started with utilityProcess; features/smartshell.md), and
        // the MCP stdio launcher (out/main/mcp-bridge.js, run in Node mode; features/mcp-server.md).
        input: {
          index: resolve(import.meta.dirname, 'src/main/index.ts'),
          'shell-worker': resolve(import.meta.dirname, 'src/main/services/shell/worker-entry.ts'),
          'mcp-bridge': resolve(import.meta.dirname, 'src/main/mcp-bridge.ts')
        },
        output: { entryFileNames: '[name].js' }
      }
    }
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
