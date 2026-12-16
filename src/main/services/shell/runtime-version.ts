import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

/** The version of the bundled mongosh runtime (`@mongosh/shell-api`), or '' if unknown. */
export function mongoshRuntimeVersion(): string {
  try {
    const require = createRequire(import.meta.url)
    const entry = require.resolve('@mongosh/shell-api')
    const pkg = JSON.parse(readFileSync(join(dirname(entry), '..', 'package.json'), 'utf8')) as {
      version?: unknown
    }
    return typeof pkg.version === 'string' ? pkg.version : ''
  } catch {
    return ''
  }
}
