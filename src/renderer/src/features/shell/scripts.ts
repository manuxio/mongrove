/**
 * Saved SmartShell scripts (features/smartshell.md, "Saved scripts"): which scripts a tab
 * offers. Pure helpers, no React or IPC.
 */
import type { SavedScript, SavedScriptScope } from '@shared/types/library'

/** Scripts usable on a connection: its own first, then the global ones, each by name. */
export function savedScriptsFor(
  scripts: readonly SavedScript[],
  connectionId: string
): SavedScript[] {
  const byName = (a: SavedScript, b: SavedScript): number => a.name.localeCompare(b.name)
  const own = scripts.filter((s) => s.scope === 'connection' && s.connectionId === connectionId)
  const global = scripts.filter((s) => s.scope === 'global')
  return [...own.sort(byName), ...global.sort(byName)]
}

/** The script a save with this name and scope replaces, if any. */
export function replacedScript(
  scripts: readonly SavedScript[],
  name: string,
  scope: SavedScriptScope,
  connectionId: string
): SavedScript | undefined {
  return scripts.find(
    (s) =>
      s.name === name &&
      s.scope === scope &&
      (scope === 'global' || s.connectionId === connectionId)
  )
}

/** Scripts whose name, description or code contain every word of `search`. */
export function searchScripts(scripts: readonly SavedScript[], search: string): SavedScript[] {
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return [...scripts]
  return scripts.filter((script) => {
    const text = `${script.name}\n${script.description}\n${script.code}`.toLowerCase()
    return terms.every((term) => text.includes(term))
  })
}
