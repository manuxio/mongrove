import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve(import.meta.dirname, 'src/shared'),
      '@brand': resolve(import.meta.dirname, 'build/brand'),
      '@renderer': resolve(import.meta.dirname, 'src/renderer/src')
    }
  },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'tests/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['tests/setup-mongod.ts'],
    testTimeout: 60000,
    // Starting mongodb-memory-server in beforeAll can exceed the 10 s default on loaded CI runners.
    hookTimeout: 60000
  }
})
