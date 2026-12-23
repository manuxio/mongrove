import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { defaultAppDir, shellWorkerExecArgv } from './worker-flags'

describe('shellWorkerExecArgv', () => {
  it('limits the heap, disables code generation and limits reads to the built server and node_modules (POSIX)', () => {
    expect(shellWorkerExecArgv('/app', 'linux', false)).toEqual([
      '--max-old-space-size=512',
      '--disallow-code-generation-from-strings',
      '--permission',
      '--allow-fs-read=/app/out/server',
      '--allow-fs-read=/app/node_modules'
    ])
  })

  it('allows the network where the permission model restricts it (Node 25 and later)', () => {
    expect(shellWorkerExecArgv('/app', 'linux', true)).toContain('--allow-net')
    expect(shellWorkerExecArgv('/app', 'linux', false)).not.toContain('--allow-net')
  })

  it('never grants writes, child processes, workers, addons or WASI', () => {
    const flags = shellWorkerExecArgv('/app', 'linux')
    for (const flag of flags) {
      expect(flag).not.toMatch(/^--allow-(fs-write|child-process|worker|addons|wasi)/)
    }
  })

  it('allows both drive-letter cases on Windows', () => {
    expect(shellWorkerExecArgv('C:\\Program Files\\Mongrove', 'win32', false)).toEqual([
      '--max-old-space-size=512',
      '--disallow-code-generation-from-strings',
      '--permission',
      '--allow-fs-read=C:\\Program Files\\Mongrove\\out\\server',
      '--allow-fs-read=c:\\Program Files\\Mongrove\\out\\server',
      '--allow-fs-read=C:\\Program Files\\Mongrove\\node_modules',
      '--allow-fs-read=c:\\Program Files\\Mongrove\\node_modules'
    ])
  })
})

describe('defaultAppDir', () => {
  it('finds the folder with package.json above the given one', () => {
    const repo = resolve(import.meta.dirname, '..', '..', '..')
    expect(defaultAppDir(join(repo, 'out', 'server'))).toBe(repo)
    expect(existsSync(join(defaultAppDir(), 'package.json'))).toBe(true)
  })
})
