/// <reference types="vite/client" />
import type { Resource, ResourceLanguage } from 'i18next'
import { FALLBACK_LANGUAGE, SUPPORTED_LANGUAGES } from './languages'

export * from './languages'

/** Namespace used by `t()` when no namespace is given. */
export const DEFAULT_NAMESPACE = 'common'

/** File, per language, that lists keys still waiting for a translation. Not a namespace. */
export const TODO_FILE = '_todo.json'

/** A translation file: nested objects whose leaves are ICU messages. */
export interface TranslationTree {
  [key: string]: string | TranslationTree
}

// Every `<language>/<area>.json` file, bundled at build time. Vite resolves the glob in the
// main, preload and renderer bundles alike (and in Vitest), so a new area file is picked up
// without touching this module.
const files = import.meta.glob<TranslationTree>(['./*/*.json', '!./*/_todo.json'], {
  eager: true,
  import: 'default'
})

function parsePath(path: string): { language: string; namespace: string } | undefined {
  const match = /^\.\/([^/]+)\/([^/]+)\.json$/.exec(path)
  if (!match?.[1] || !match[2]) return undefined
  return { language: match[1], namespace: match[2] }
}

function buildResources(): Resource {
  const resources: Record<string, ResourceLanguage> = {}
  for (const [path, tree] of Object.entries(files)) {
    const parsed = parsePath(path)
    if (!parsed) continue
    if (!(SUPPORTED_LANGUAGES as readonly string[]).includes(parsed.language)) continue
    const language = (resources[parsed.language] ??= {})
    language[parsed.namespace] = tree
  }
  return resources
}

/** i18next resources: `resources[language][namespace]` for every supported language. */
export const resources: Resource = buildResources()

/** All namespaces, i.e. the area files of the base language (English). */
export const NAMESPACES: readonly string[] = Object.keys(resources[FALLBACK_LANGUAGE] ?? {}).sort()
