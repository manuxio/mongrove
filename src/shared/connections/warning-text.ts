export type WarningVariable = 'connection' | 'host' | 'database' | 'user' | 'mode'

const KNOWN: ReadonlySet<string> = new Set<WarningVariable>([
  'connection',
  'host',
  'database',
  'user',
  'mode'
])

/**
 * Substitutes `{connection}`, `{host}`, `{database}`, `{user}` and `{mode}` in a warning bar
 * text (§13). Unknown variables, and known ones without a value, are left as written.
 */
export function renderWarningText(
  template: string,
  vars: Partial<Record<WarningVariable, string>>
): string {
  return template.replace(/\{([A-Za-z]+)\}/g, (whole, name: string) => {
    if (!KNOWN.has(name)) return whole
    const value = vars[name as WarningVariable]
    return value === undefined ? whole : value
  })
}
