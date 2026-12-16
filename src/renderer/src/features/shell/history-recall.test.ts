import { describe, expect, it } from 'vitest'
import type { HistoryEntry } from '@shared/types/history'
import { NO_RECALL, recallStep, searchShellHistory, shellHistoryTexts } from './history-recall'

function entry(text: string | null, patch: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    id: text ?? 'x',
    at: '2026-12-16T10:00:00.000Z',
    type: 'shell',
    connectionId: 'c1',
    connectionName: 'Local',
    environment: 'none',
    database: 'test',
    collection: null,
    query: null,
    text,
    durationMs: 1,
    resultCount: null,
    hasMore: false,
    outcome: 'success',
    error: null,
    note: null,
    savedQueryId: null,
    ...patch
  }
}

describe('shellHistoryTexts', () => {
  it('keeps the shell runs of the connection, newest first, without repeats', () => {
    const entries = [
      entry('db.a.find()'),
      entry('show dbs'),
      entry('db.a.find()'),
      entry('db.b.find()', { connectionId: 'c2' }),
      entry('db.c.find()', { type: 'aggregate' }),
      entry(null),
      entry('  ')
    ]
    expect(shellHistoryTexts(entries, 'c1')).toEqual(['db.a.find()', 'show dbs'])
  })
})

describe('recallStep', () => {
  const history = ['newest', 'middle', 'oldest']
  const load = (): string[] => history

  it('walks back and forth and brings the draft back', () => {
    let step = recallStep(NO_RECALL, 'previous', 'my draft', load)
    expect(step.text).toBe('newest')
    step = recallStep(step.state, 'previous', 'newest', load)
    expect(step.text).toBe('middle')
    step = recallStep(step.state, 'previous', 'middle', load)
    expect(step.text).toBe('oldest')
    // Nothing older: nothing changes.
    const end = recallStep(step.state, 'previous', 'oldest', load)
    expect(end.text).toBeNull()
    expect(end.state).toBe(step.state)
    step = recallStep(step.state, 'next', 'oldest', load)
    expect(step.text).toBe('middle')
    step = recallStep(step.state, 'next', 'middle', load)
    expect(step.text).toBe('newest')
    step = recallStep(step.state, 'next', 'newest', load)
    expect(step.text).toBe('my draft')
    expect(step.state).toEqual(NO_RECALL)
  })

  it('does nothing on ↓ without a navigation, or ↑ without history', () => {
    expect(recallStep(NO_RECALL, 'next', 'x', load).text).toBeNull()
    expect(recallStep(NO_RECALL, 'previous', 'x', () => []).text).toBeNull()
  })

  it('keeps the list fixed while navigating', () => {
    const first = recallStep(NO_RECALL, 'previous', '', load)
    const second = recallStep(first.state, 'previous', '', () => ['other'])
    expect(second.text).toBe('middle')
  })
})

describe('searchShellHistory', () => {
  it('matches every word, case-insensitive', () => {
    const texts = ['db.Orders.find({})', 'db.users.find({ active: true })', 'show dbs']
    expect(searchShellHistory(texts, '')).toEqual(texts)
    expect(searchShellHistory(texts, 'FIND orders')).toEqual(['db.Orders.find({})'])
    expect(searchShellHistory(texts, 'nothing')).toEqual([])
  })
})
