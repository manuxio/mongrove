import { describe, expect, it, vi } from 'vitest'
import {
  UPDATE_POLICY_ENV,
  isTruthyFlag,
  parsePolicyFile,
  parseRegQuery,
  policyDirectory,
  readUpdatePolicy,
  type UpdatePolicyDeps
} from './update-policy'

const REG_ON = [
  '',
  'HKEY_LOCAL_MACHINE\\Software\\Policies\\Mongrove',
  '    DisableUpdateCheck    REG_DWORD    0x1',
  ''
].join('\r\n')

function deps(overrides: Partial<UpdatePolicyDeps> = {}): UpdatePolicyDeps {
  return {
    env: {},
    platform: 'linux',
    readTextFile: () => Promise.reject(new Error('ENOENT')),
    run: () => Promise.reject(new Error('exit 1')),
    ...overrides
  }
}

describe('update policy sources', () => {
  it('reads the environment flag', () => {
    for (const value of ['1', 'true', 'YES', ' on ']) expect(isTruthyFlag(value)).toBe(true)
    for (const value of [undefined, '', '0', 'false', 'no', 'disable']) {
      expect(isTruthyFlag(value)).toBe(false)
    }
  })

  it('reads the registry value from reg query', () => {
    expect(parseRegQuery(REG_ON)).toBe(true)
    expect(parseRegQuery(REG_ON.replace('0x1', '0x0'))).toBe(false)
    expect(parseRegQuery(REG_ON.replace('REG_DWORD', 'REG_SZ'))).toBe(false)
    expect(parseRegQuery('')).toBe(false)
  })

  it('reads policy.json', () => {
    expect(parsePolicyFile('{ "disableUpdateCheck": true }')).toBe(true)
    expect(parsePolicyFile('\uFEFF{ "disableUpdateCheck": true }')).toBe(true)
    expect(parsePolicyFile('{ "disableUpdateCheck": "true" }')).toBe(false)
    expect(parsePolicyFile('{ "disableUpdateCheck": false }')).toBe(false)
    expect(parsePolicyFile('not json')).toBe(false)
    expect(parsePolicyFile('null')).toBe(false)
  })

  it('places policy.json in the system configuration folder', () => {
    expect(policyDirectory('win32', { ProgramData: 'C:\\ProgramData' })).toBe(
      'C:\\ProgramData\\Mongrove'
    )
    expect(policyDirectory('win32', {})).toBeNull()
    expect(policyDirectory('darwin', {})).toBe('/Library/Application Support/Mongrove')
    expect(policyDirectory('linux', {})).toBe('/etc/mongrove')
  })
})

describe('readUpdatePolicy', () => {
  it('allows the check when nothing is set', async () => {
    expect(await readUpdatePolicy(deps())).toEqual({ disabled: false, source: null })
  })

  it('is disabled by the environment variable without reading anything else', async () => {
    const run = vi.fn<UpdatePolicyDeps['run']>()
    const policy = await readUpdatePolicy(
      deps({ env: { [UPDATE_POLICY_ENV]: '1' }, platform: 'win32', run })
    )
    expect(policy).toEqual({ disabled: true, source: 'environment' })
    expect(run).not.toHaveBeenCalled()
  })

  it('queries the HKLM policy key with the system reg.exe on Windows only', async () => {
    const run = vi.fn<UpdatePolicyDeps['run']>(() => Promise.resolve(REG_ON))
    const policy = await readUpdatePolicy(
      deps({ platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, run })
    )
    expect(policy).toEqual({ disabled: true, source: 'registry' })
    expect(run).toHaveBeenCalledWith('C:\\Windows\\System32\\reg.exe', [
      'query',
      'HKLM\\Software\\Policies\\Mongrove',
      '/v',
      'DisableUpdateCheck'
    ])
    const linuxRun = vi.fn<UpdatePolicyDeps['run']>(() => Promise.resolve(REG_ON))
    expect((await readUpdatePolicy(deps({ run: linuxRun }))).disabled).toBe(false)
    expect(linuxRun).not.toHaveBeenCalled()
  })

  it('treats a missing key or a failing reg.exe as not set', async () => {
    expect((await readUpdatePolicy(deps({ platform: 'win32' }))).disabled).toBe(false)
  })

  it('is disabled by policy.json', async () => {
    const readTextFile = vi.fn<UpdatePolicyDeps['readTextFile']>(() =>
      Promise.resolve('{"disableUpdateCheck":true}')
    )
    expect(await readUpdatePolicy(deps({ readTextFile }))).toEqual({
      disabled: true,
      source: 'file'
    })
    expect(readTextFile).toHaveBeenCalledWith('/etc/mongrove/policy.json')
    const winRead = vi.fn<UpdatePolicyDeps['readTextFile']>(() =>
      Promise.resolve('{"disableUpdateCheck":true}')
    )
    await readUpdatePolicy(
      deps({ platform: 'win32', env: { ProgramData: 'C:\\ProgramData' }, readTextFile: winRead })
    )
    expect(winRead).toHaveBeenCalledWith('C:\\ProgramData\\Mongrove\\policy.json')
  })
})
