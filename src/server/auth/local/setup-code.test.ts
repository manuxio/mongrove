import { afterEach, describe, expect, it, vi } from 'vitest'
import { SetupCode } from './setup-code'

describe('SetupCode', () => {
  afterEach(() => vi.useRealTimers())

  it('logs a 12-character code at start and every 10 minutes until stopped', () => {
    vi.useFakeTimers()
    const lines: string[] = []
    const code = new SetupCode({
      admin: 'admin',
      loginUrl: 'https://mongrove.example.com/auth/login',
      log: (line) => lines.push(line)
    })
    code.start()
    expect(code.current()).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    expect(lines).toEqual([
      `[auth] first administrator "admin" is not set up: open https://mongrove.example.com/auth/login and use the setup code ${code.current()}`
    ])
    vi.advanceTimersByTime(10 * 60 * 1000)
    expect(lines).toHaveLength(2)
    code.stop()
    vi.advanceTimersByTime(30 * 60 * 1000)
    expect(lines).toHaveLength(2)
    expect(code.active).toBe(false)
  })

  it('accepts the code in any case and spacing; wrong ones never replace it', () => {
    const lines: string[] = []
    const code = new SetupCode({ admin: 'admin', loginUrl: 'x', log: (l) => lines.push(l) })
    code.start()
    const first = code.current()
    expect(code.check(first.toLowerCase().replace(/-/g, ' '))).toBe('ok')
    for (let i = 0; i < 12; i++) expect(code.check('WRONG')).toBe('wrong')
    expect(code.current()).toBe(first)
    expect(code.check(first)).toBe('ok')
    // A warning every fifth wrong code, never the code itself.
    const warnings = lines.filter((l) => l.includes('wrong setup codes'))
    expect(warnings).toHaveLength(2)
    expect(warnings.some((l) => l.includes(first))).toBe(false)
    code.stop()
    expect(code.check('anything')).toBe('wrong')
  })
})
