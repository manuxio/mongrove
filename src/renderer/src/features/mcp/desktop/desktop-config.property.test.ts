/**
 * Property-based (fuzz) test of shellWord: every word, once quoted, must read back as one
 * unchanged argument (see tests/fuzz/parsers.property.test.ts for the parsers).
 */
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { shellWord } from './desktop-config'

const RUNS = { numRuns: 2000 }

/**
 * Splits a command line into words the way Windows programs do (CommandLineToArgvW rules,
 * which POSIX shells agree with for the words shellWord produces).
 */
function windowsArgv(line: string): string[] {
  const words: string[] = []
  let word = ''
  let inWord = false
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '\\') {
      let count = 0
      while (line[i] === '\\') {
        count++
        i++
      }
      if (line[i] === '"') {
        word += '\\'.repeat(Math.floor(count / 2))
        if (count % 2 === 1) word += '"'
        else quoted = !quoted
      } else {
        word += '\\'.repeat(count)
        i--
      }
      inWord = true
    } else if (ch === '"') {
      quoted = !quoted
      inWord = true
    } else if (ch === ' ' && !quoted) {
      if (inWord) words.push(word)
      word = ''
      inWord = false
    } else {
      word += ch
      inWord = true
    }
  }
  if (inWord) words.push(word)
  return words
}

describe('shellWord (fuzz)', () => {
  it('quotes every word so that it reads back as one unchanged argument', async () => {
    // Words without line breaks or control characters: the snippet holds paths and tokens.
    const word = fc.string({
      unit: fc.constantFrom(...'ab Z09_-./\\:"\'%$`!&|<>'.split('')),
      minLength: 1,
      maxLength: 40
    })
    await fc.assert(
      fc.property(word, (w) => {
        expect(windowsArgv(shellWord(w))).toEqual([w])
      }),
      RUNS
    )
  })

  it('leaves safe words untouched', async () => {
    const safe = fc.string({
      unit: fc.constantFrom(...'aZ09_@%+=:,./\\-'.split('')),
      minLength: 1,
      maxLength: 40
    })
    await fc.assert(
      fc.property(safe, (w) => {
        expect(shellWord(w)).toBe(w)
      }),
      RUNS
    )
  })
})
