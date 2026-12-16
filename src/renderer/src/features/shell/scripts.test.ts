import { describe, expect, it } from 'vitest'
import type { SavedScript } from '@shared/types/library'
import { replacedScript, savedScriptsFor, searchScripts } from './scripts'

function script(id: string, patch: Partial<SavedScript>): SavedScript {
  return {
    id,
    name: id,
    scope: 'global',
    connectionId: null,
    description: '',
    code: 'db.c.find()',
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
    ...patch
  }
}

const scripts = [
  script('g-b', { name: 'b global' }),
  script('c1-z', { name: 'z mine', scope: 'connection', connectionId: 'c1' }),
  script('c2-a', { name: 'a other', scope: 'connection', connectionId: 'c2' }),
  script('g-a', { name: 'a global', description: 'Counts the ORDERS', code: 'print(1)' }),
  script('c1-a', { name: 'a mine', scope: 'connection', connectionId: 'c1' })
]

describe('saved scripts', () => {
  it('lists the connection scripts first, then the global ones, by name', () => {
    expect(savedScriptsFor(scripts, 'c1').map((s) => s.id)).toEqual(['c1-a', 'c1-z', 'g-a', 'g-b'])
  })

  it('finds the script a save replaces', () => {
    expect(replacedScript(scripts, 'a mine', 'connection', 'c1')?.id).toBe('c1-a')
    expect(replacedScript(scripts, 'a mine', 'connection', 'c2')).toBeUndefined()
    expect(replacedScript(scripts, 'a global', 'global', 'c9')?.id).toBe('g-a')
  })

  it('searches name, description and code', () => {
    expect(searchScripts(scripts, 'orders').map((s) => s.id)).toEqual(['g-a'])
    expect(searchScripts(scripts, 'PRINT global').map((s) => s.id)).toEqual(['g-a'])
    expect(searchScripts(scripts, ' ')).toHaveLength(5)
  })
})
