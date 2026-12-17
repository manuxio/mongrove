import { afterEach, describe, expect, it, vi } from 'vitest'
import { SETUP_CODE_MAX_ATTEMPTS, SetupCode } from './setup-code'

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

  it('accepts the code in any case and spacing; the fifth wrong one replaces it', () => {
    const lines: string[] = []
    const code = new SetupCode({ admin: 'admin', loginUrl: 'x', log: (l) => lines.push(l) })
    code.start()
    const first = code.current()
    expect(code.check(first.toLowerCase().replace(/-/g, ' '))).toBe('ok')
    for (let i = 1; i < SETUP_CODE_MAX_ATTEMPTS; i++) expect(code.check('WRONG')).toBe('wrong')
    expect(code.check('WRONG')).toBe('replaced')
    expect(code.current()).not.toBe(first)
    expect(code.check(first)).toBe('wrong')
    expect(code.check(code.current())).toBe('ok')
    expect(lines.some((l) => l.includes('new one was generated'))).toBe(true)
    code.stop()
    expect(code.check('anything')).toBe('wrong')
  })
})
