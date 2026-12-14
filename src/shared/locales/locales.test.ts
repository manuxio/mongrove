import { IntlMessageFormat } from 'intl-messageformat'
import { describe, expect, it } from 'vitest'
import { DEFAULT_NAMESPACE, NAMESPACES, TODO_FILE, resources } from './index'
import { FALLBACK_LANGUAGE, SUPPORTED_LANGUAGES } from './languages'

// Every JSON file under a language folder, `_todo.json` included. Loaded through Vite (not
// node:fs) so this file also type-checks in the renderer project.
const rawFiles = import.meta.glob<unknown>('./*/*.json', { eager: true, import: 'default' })

const contents = new Map<string, Map<string, unknown>>()
for (const [path, content] of Object.entries(rawFiles)) {
  const match = /^\.\/([^/]+)\/([^/]+\.json)$/.exec(path)
  if (!match?.[1] || !match[2]) continue
  const files = contents.get(match[1]) ?? new Map<string, unknown>()
  files.set(match[2], content)
  contents.set(match[1], files)
}

const languageDirs = [...contents.keys()].sort()

function namespaceFiles(language: string): string[] {
  return [...(contents.get(language)?.keys() ?? [])].filter((file) => file !== TODO_FILE).sort()
}

function readTree(language: string, file: string): unknown {
  return contents.get(language)?.get(file)
}

/** Flattens a translation tree into `key.path -> message`; non-string leaves are reported. */
function flatten(
  tree: unknown,
  prefix = '',
  out = new Map<string, unknown>()
): Map<string, unknown> {
  if (tree !== null && typeof tree === 'object' && !Array.isArray(tree)) {
    for (const [key, value] of Object.entries(tree)) {
      const path = prefix ? `${prefix}.${key}` : key
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        flatten(value, path, out)
      } else {
        out.set(path, value)
      }
    }
  }
  return out
}

/** Names of the ICU arguments a message uses (`{count}`, `{count, plural, …}`, …). */
function argumentNames(message: string, locale: string): string[] {
  const names = new Set<string>()
  const visit = (elements: unknown): void => {
    if (!Array.isArray(elements)) return
    for (const element of elements as Record<string, unknown>[]) {
      if (typeof element['value'] === 'string' && element['type'] !== 0) {
        // Type 0 is a literal; every other element with a string value is an argument.
        names.add(element['value'])
      }
      const options = element['options']
      if (options && typeof options === 'object') {
        for (const option of Object.values(options as Record<string, { value: unknown }>)) {
          visit(option.value)
        }
      }
      visit(element['children'])
    }
  }
  visit(new IntlMessageFormat(message, locale).getAst())
  return [...names].sort()
}

function todoKeys(language: string): string[] {
  const content = contents.get(language)?.get(TODO_FILE)
  if (content === undefined) return []
  if (!Array.isArray(content) || !content.every((entry) => typeof entry === 'string')) {
    throw new Error(`${language}/${TODO_FILE} must be a JSON array of "namespace:key.path" strings`)
  }
  return content
}

const englishFiles = namespaceFiles(FALLBACK_LANGUAGE)

describe('locale files', () => {
  it('has a folder for every supported language and no unlisted folder', () => {
    expect([...languageDirs].sort()).toEqual([...SUPPORTED_LANGUAGES].sort())
  })

  it('bundles every English area file as a namespace, including the default one', () => {
    expect([...NAMESPACES]).toEqual(englishFiles.map((file) => file.replace(/\.json$/, '')))
    expect(NAMESPACES).toContain(DEFAULT_NAMESPACE)
    for (const language of SUPPORTED_LANGUAGES) {
      expect(Object.keys(resources[language] ?? {}).sort()).toEqual([...NAMESPACES])
    }
  })

  describe.each(languageDirs)('%s', (language) => {
    it('has the same files as English', () => {
      const files = namespaceFiles(language)
      expect({
        missing: englishFiles.filter((file) => !files.includes(file)),
        extra: files.filter((file) => !englishFiles.includes(file))
      }).toEqual({ missing: [], extra: [] })
    })

    it.each(englishFiles)('%s has the same keys as English and only string messages', (file) => {
      const english = flatten(readTree(FALLBACK_LANGUAGE, file))
      const translated = flatten(readTree(language, file))
      const nonStrings = [...translated].filter(([, value]) => typeof value !== 'string')
      expect({
        missing: [...english.keys()].filter((key) => !translated.has(key)),
        extra: [...translated.keys()].filter((key) => !english.has(key)),
        notStrings: nonStrings.map(([key]) => key)
      }).toEqual({ missing: [], extra: [], notStrings: [] })
    })

    it.each(englishFiles)('%s messages are valid ICU and use the same arguments', (file) => {
      const english = flatten(readTree(FALLBACK_LANGUAGE, file))
      const problems: string[] = []
      for (const [key, message] of flatten(readTree(language, file))) {
        if (typeof message !== 'string') continue
        try {
          const args = argumentNames(message, language)
          const reference = english.get(key)
          if (typeof reference === 'string') {
            const expected = argumentNames(reference, FALLBACK_LANGUAGE)
            if (args.join() !== expected.join()) {
              problems.push(`${key}: arguments [${args.join()}], English has [${expected.join()}]`)
            }
          }
        } catch (error) {
          problems.push(`${key}: ${(error as Error).message}`)
        }
      }
      expect(problems).toEqual([])
    })

    it(`${TODO_FILE} only lists existing keys that are still in English`, () => {
      const problems: string[] = []
      for (const entry of todoKeys(language)) {
        const [namespace, key] = entry.split(':')
        if (!namespace || !key) {
          problems.push(`${entry}: expected "namespace:key.path"`)
          continue
        }
        const file = `${namespace}.json`
        const english = englishFiles.includes(file)
          ? flatten(readTree(FALLBACK_LANGUAGE, file)).get(key)
          : undefined
        if (english === undefined) {
          problems.push(`${entry}: no such key in English`)
        } else if (language !== FALLBACK_LANGUAGE) {
          const translated = flatten(readTree(language, file)).get(key)
          if (translated !== english) problems.push(`${entry}: already translated, remove it`)
        }
      }
      expect(problems).toEqual([])
    })
  })
})
