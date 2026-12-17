/**
 * Machine-wide switch for administrators to disable the update check
 * (features/update-check.md, "Administrators"). Any one of these turns the check off:
 *
 * - the environment variable `MONGROVE_DISABLE_UPDATE_CHECK` set to `1`, `true`, `yes` or `on`;
 * - Windows: the policy registry value `HKLM\Software\Policies\Mongrove\DisableUpdateCheck`
 *   (DWORD, non-zero), read with the system's `reg.exe`;
 * - a `policy.json` file with `{ "disableUpdateCheck": true }` in the system configuration
 *   folder: `%ProgramData%\Mongrove\` (Windows), `/Library/Application Support/Mongrove/`
 *   (macOS), `/etc/mongrove/` (Linux).
 *
 * Every source is read once at startup; a source that cannot be read counts as "not set".
 * Electron-free: the environment, the file reader and the process runner are injected.
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { posix, win32 } from 'node:path'

export const UPDATE_POLICY_ENV = 'MONGROVE_DISABLE_UPDATE_CHECK'
export const UPDATE_POLICY_REGISTRY_KEY = 'HKLM\\Software\\Policies\\Mongrove'
export const UPDATE_POLICY_REGISTRY_VALUE = 'DisableUpdateCheck'
export const UPDATE_POLICY_FILE = 'policy.json'

/** Where the switch was found, for logs and tests; null = the check is allowed. */
export type UpdatePolicySource = 'environment' | 'registry' | 'file'

export interface UpdatePolicy {
  disabled: boolean
  source: UpdatePolicySource | null
}

export interface UpdatePolicyDeps {
  env: Record<string, string | undefined>
  platform: string
  /** Reads a UTF-8 text file; rejects when it does not exist. */
  readTextFile: (path: string) => Promise<string>
  /** Runs a program and resolves its standard output; rejects on a non-zero exit. */
  run: (file: string, args: string[]) => Promise<string>
}

const REG_TIMEOUT_MS = 5000
/** policy.json larger than this is ignored (it holds one flag). */
const MAX_POLICY_FILE_LENGTH = 64 * 1024

export function isTruthyFlag(value: string | undefined): boolean {
  if (value === undefined) return false
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase())
}

/** The system configuration folder that holds `policy.json`, or null when unknown. */
export function policyDirectory(
  platform: string,
  env: Record<string, string | undefined>
): string | null {
  if (platform === 'win32') {
    const programData = env['ProgramData'] ?? env['PROGRAMDATA']
    return programData ? win32.join(programData, 'Mongrove') : null
  }
  if (platform === 'darwin') return '/Library/Application Support/Mongrove'
  return '/etc/mongrove'
}

/** `reg.exe` by absolute path, so a program named `reg` earlier in PATH is never run. */
function regExe(env: Record<string, string | undefined>): string {
  const root = env['SystemRoot'] ?? env['SYSTEMROOT'] ?? 'C:\\Windows'
  return win32.join(root, 'System32', 'reg.exe')
}

/** Reads `DisableUpdateCheck` from the output of `reg query`; false when absent or zero. */
export function parseRegQuery(output: string): boolean {
  const match = new RegExp(
    `^\\s*${UPDATE_POLICY_REGISTRY_VALUE}\\s+REG_DWORD\\s+0x([0-9a-f]+)\\s*$`,
    'im'
  ).exec(output)
  if (!match?.[1]) return false
  return Number.parseInt(match[1], 16) !== 0
}

/** `{ "disableUpdateCheck": true }`; anything else (invalid JSON included) is "not set". */
export function parsePolicyFile(text: string): boolean {
  if (text.length > MAX_POLICY_FILE_LENGTH) return false
  try {
    const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
    return (
      typeof value === 'object' &&
      value !== null &&
      (value as Record<string, unknown>)['disableUpdateCheck'] === true
    )
  } catch {
    return false
  }
}

async function registryDisabled(deps: UpdatePolicyDeps): Promise<boolean> {
  if (deps.platform !== 'win32') return false
  try {
    const output = await deps.run(regExe(deps.env), [
      'query',
      UPDATE_POLICY_REGISTRY_KEY,
      '/v',
      UPDATE_POLICY_REGISTRY_VALUE
    ])
    return parseRegQuery(output)
  } catch {
    // The key does not exist (reg exits with 1) or reg.exe could not run.
    return false
  }
}

async function fileDisabled(deps: UpdatePolicyDeps): Promise<boolean> {
  const dir = policyDirectory(deps.platform, deps.env)
  if (dir === null) return false
  const path = (deps.platform === 'win32' ? win32 : posix).join(dir, UPDATE_POLICY_FILE)
  try {
    return parsePolicyFile(await deps.readTextFile(path))
  } catch {
    return false
  }
}

/** Reads every source; the first one that disables the check wins. */
export async function readUpdatePolicy(deps: UpdatePolicyDeps): Promise<UpdatePolicy> {
  if (isTruthyFlag(deps.env[UPDATE_POLICY_ENV])) return { disabled: true, source: 'environment' }
  if (await registryDisabled(deps)) return { disabled: true, source: 'registry' }
  if (await fileDisabled(deps)) return { disabled: true, source: 'file' }
  return { disabled: false, source: null }
}

/** The real sources of this machine. */
export function systemUpdatePolicyDeps(): UpdatePolicyDeps {
  return {
    env: process.env,
    platform: process.platform,
    readTextFile: (path) => readFile(path, 'utf8'),
    run: (file, args) =>
      new Promise((resolve, reject) => {
        execFile(
          file,
          args,
          { timeout: REG_TIMEOUT_MS, windowsHide: true, encoding: 'utf8' },
          (error, stdout) => {
            if (error) reject(new Error(error.message))
            else resolve(stdout)
          }
        )
      })
  }
}
