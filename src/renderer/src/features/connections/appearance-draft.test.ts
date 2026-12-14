import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { newConnectionConfig } from '@shared/connections/defaults'
import { emptySecretFlags, type SavedConnection } from '@shared/types/connection'
import {
  appearanceEqual,
  applyAppearancePatch,
  isDraftDirty,
  useAppearanceDraft
} from './appearance-draft'
import { useConnectionsStore } from './store'

function saved(id = 'a'): SavedConnection {
  return {
    config: { ...newConnectionConfig(id, new Date('2026-01-01T00:00:00Z')), name: id },
    secrets: emptySecretFlags()
  }
}

describe('appearance helpers', () => {
  const base = saved().config.appearance

  it('compares every field, nested ones included', () => {
    expect(appearanceEqual(base, structuredClone(base))).toBe(true)
    const patches = [
      { color: '#8e44ad' },
      { environment: 'production' as const },
      { workspaceColor: { strength: 20 } },
      { workspaceColor: { style: 'line' as const } },
      { warningBar: { title: 'PROD' } },
      { warningBarColor: 'connection' },
      { readOnlyByDefault: true },
      { typedConfirmation: true }
    ]
    for (const patch of patches) {
      expect(appearanceEqual(base, applyAppearancePatch(base, patch))).toBe(false)
    }
  })

  it('merges nested groups field by field', () => {
    const next = applyAppearancePatch(base, {
      workspaceColor: { style: 'tint' },
      warningBar: { enabled: true }
    })
    expect(next.workspaceColor).toEqual({ style: 'tint', strength: base.workspaceColor.strength })
    expect(next.warningBar).toEqual({ ...base.warningBar, enabled: true })
  })
})

describe('useAppearanceDraft', () => {
  const save = vi.fn((request: { config: SavedConnection['config'] }) =>
    Promise.resolve({ config: request.config, secrets: emptySecretFlags() })
  )

  beforeAll(() => {
    vi.stubGlobal('window', { api: { connections: { save } } })
  })

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    save.mockClear()
    useAppearanceDraft.getState().clear()
    useConnectionsStore.setState({ saved: [saved('a'), saved('b')] })
  })

  it('is clean after loading and dirty after a change, clean again after undoing it', () => {
    const draft = useAppearanceDraft.getState()
    draft.load(saved('a'))
    expect(isDraftDirty(useAppearanceDraft.getState())).toBe(false)
    draft.update({ workspaceColor: { style: 'tint', strength: 24 } })
    expect(isDraftDirty(useAppearanceDraft.getState())).toBe(true)
    draft.update({ workspaceColor: { style: 'none', strength: 12 } })
    expect(isDraftDirty(useAppearanceDraft.getState())).toBe(false)
  })

  it('does not save or touch the connections store until save', async () => {
    const draft = useAppearanceDraft.getState()
    draft.load(saved('a'))
    draft.update({ color: '#c0392b' })
    expect(save).not.toHaveBeenCalled()
    expect(useConnectionsStore.getState().saved[0]?.config.appearance.color).toBeNull()

    expect(await useAppearanceDraft.getState().save()).toBe(true)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0]?.[0].config.appearance.color).toBe('#c0392b')
    expect(useConnectionsStore.getState().saved[0]?.config.appearance.color).toBe('#c0392b')
    expect(isDraftDirty(useAppearanceDraft.getState())).toBe(false)
  })

  it('discards back to the saved values', () => {
    const draft = useAppearanceDraft.getState()
    draft.load(saved('a'))
    draft.update({ warningBar: { enabled: true } })
    useAppearanceDraft.getState().discard()
    const state = useAppearanceDraft.getState()
    expect(isDraftDirty(state)).toBe(false)
    expect(state.draft?.warningBar.enabled).toBe(false)
  })

  it('keeps unsaved changes when the same connection is loaded again', () => {
    const draft = useAppearanceDraft.getState()
    draft.load(saved('a'))
    draft.update({ readOnlyByDefault: true })
    draft.load(saved('a'))
    expect(useAppearanceDraft.getState().draft?.readOnlyByDefault).toBe(true)
  })

  it('follows outside changes of the same connection while clean', () => {
    const draft = useAppearanceDraft.getState()
    draft.load(saved('a'))
    const changed = saved('a')
    changed.config.appearance = { ...changed.config.appearance, environment: 'test' }
    draft.load(changed)
    expect(useAppearanceDraft.getState().draft?.environment).toBe('test')
  })

  it('starts a new draft for another connection', () => {
    const draft = useAppearanceDraft.getState()
    draft.load(saved('a'))
    draft.update({ typedConfirmation: true })
    useAppearanceDraft.getState().discard()
    draft.load(saved('b'))
    expect(useAppearanceDraft.getState()).toMatchObject({ connectionId: 'b' })
  })

  it('keeps the draft and the error when saving fails', async () => {
    save.mockRejectedValueOnce(new Error('disk full'))
    const draft = useAppearanceDraft.getState()
    draft.load(saved('a'))
    draft.update({ color: '#8e44ad' })
    expect(await useAppearanceDraft.getState().save()).toBe(false)
    const state = useAppearanceDraft.getState()
    expect(isDraftDirty(state)).toBe(true)
    expect(state.draft?.color).toBe('#8e44ad')
    expect(state.error).toBeInstanceOf(Error)
    expect(state.saving).toBe(false)
  })
})
