import { describe, expect, it } from 'vitest'
import { newConnectionConfig } from '@shared/connections/defaults'
import { emptySecretFlags } from '@shared/types/connection'
import type { ImportPreview } from '@shared/types/connection-transfer'
import { applyRequest, countChosen, initialChoices, selectAll } from './import-choices'
import { hasMissingSecrets, missingSecrets } from './missing-secrets'

const NOW = new Date('2026-12-16T00:00:00Z')

const preview: ImportPreview = {
  previewId: 'p1',
  format: 'uriList',
  problems: [],
  items: [
    { index: 0, config: newConnectionConfig('import-1', NOW), warnings: [] },
    {
      index: 1,
      config: newConnectionConfig('import-2', NOW),
      warnings: [],
      duplicate: { connectionId: 'a', name: 'A', by: 'name' }
    },
    { index: 2, config: newConnectionConfig('import-3', NOW), warnings: [] }
  ]
}

describe('import choices', () => {
  it('selects new connections and skips duplicates by default', () => {
    const choices = initialChoices(preview.items)
    expect(choices).toEqual({ 0: 'import', 1: 'skip', 2: 'import' })
    expect(countChosen(choices)).toBe(2)
  })

  it('builds the apply request from the choices', () => {
    const choices = { ...initialChoices(preview.items), 1: 'replace' as const, 2: 'skip' as const }
    expect(applyRequest(preview, choices)).toEqual({
      previewId: 'p1',
      items: [
        { index: 0, action: 'import' },
        { index: 1, action: 'replace' }
      ]
    })
  })

  it('select all leaves duplicate resolutions alone; select none skips everything', () => {
    const choices = { 0: 'skip' as const, 1: 'rename' as const, 2: 'skip' as const }
    expect(selectAll(preview.items, choices, true)).toEqual({
      0: 'import',
      1: 'rename',
      2: 'import'
    })
    expect(selectAll(preview.items, choices, false)).toEqual({ 0: 'skip', 1: 'skip', 2: 'skip' })
  })
})

describe('missing secrets', () => {
  it('asks for a password when there is a user and no stored password', () => {
    const config = newConnectionConfig('c', NOW)
    expect(hasMissingSecrets({ config, secrets: emptySecretFlags() })).toBe(false)
    config.auth = { mechanism: 'DEFAULT', username: 'u' }
    config.ssh = {
      enabled: true,
      host: 'jump.example.com',
      port: 22,
      username: 'o',
      auth: 'password'
    }
    expect(missingSecrets({ config, secrets: emptySecretFlags() })).toEqual({
      password: true,
      sshPassword: true
    })
    expect(
      hasMissingSecrets({
        config,
        secrets: { ...emptySecretFlags(), password: true, sshPassword: true }
      })
    ).toBe(false)
  })
})
