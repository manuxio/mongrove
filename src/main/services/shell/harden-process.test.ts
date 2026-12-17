import { describe, expect, it } from 'vitest'
import { hardenWorkerProcess } from './harden-process'

describe('hardenWorkerProcess', () => {
  it('makes kill and _kill throw, for good', () => {
    const signals: unknown[] = []
    const fake = {
      pid: 2,
      ppid: 1,
      kill: (pid: number) => signals.push(pid),
      _kill: (pid: number) => signals.push(pid)
    }
    hardenWorkerProcess(fake as unknown as NodeJS.Process)
    expect(() => fake.kill(1)).toThrow(/not allowed/)
    expect(() => fake._kill(1)).toThrow(/not allowed/)
    expect(() => {
      fake.kill = () => 0
    }).toThrow(TypeError)
    expect(() => Object.defineProperty(fake, 'kill', { value: () => 0 })).toThrow(TypeError)
    expect(signals).toEqual([])
  })
})
