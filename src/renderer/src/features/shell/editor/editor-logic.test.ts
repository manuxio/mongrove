import { describe, expect, it } from 'vitest'
import {
  completionLabel,
  completionReplaceLength,
  cssColorToHex,
  editorTheme,
  isHistoryKey,
  lastLine,
  PALETTE_VARIABLES,
  type EditorPalette
} from './editor-logic'

describe('completionReplaceLength', () => {
  it('replaces the whole expression mongosh completes', () => {
    expect(completionReplaceLength('db.items.fi', 'db.items.find')).toBe(11)
    expect(completionReplaceLength('const c = db.items.fi', 'db.items.findOne')).toBe(11)
    expect(completionReplaceLength('db.', 'db.items')).toBe(3)
  })

  it('replaces a partial word (field names, operators)', () => {
    expect(completionReplaceLength('db.items.find({ na', 'name')).toBe(2)
    expect(completionReplaceLength('{ $ma', '$match')).toBe(3)
  })

  it('inserts at the cursor when nothing before it matches', () => {
    expect(completionReplaceLength('db.items.find(', 'name')).toBe(0)
    expect(completionReplaceLength('', 'db')).toBe(0)
  })

  it('replaces at most the completion length', () => {
    expect(completionReplaceLength('db.items.find', 'db.items.find')).toBe(13)
  })
})

describe('lastLine', () => {
  it('returns the text after the last newline', () => {
    expect(lastLine('use test\ndb.it')).toBe('db.it')
    expect(lastLine('db.it')).toBe('db.it')
    expect(lastLine('a\n')).toBe('')
  })
})

describe('isHistoryKey', () => {
  it('recalls previous on the first line and next on the last line', () => {
    expect(isHistoryKey('previous', 1, 3, false)).toBe(true)
    expect(isHistoryKey('previous', 2, 3, false)).toBe(false)
    expect(isHistoryKey('next', 3, 3, false)).toBe(true)
    expect(isHistoryKey('next', 2, 3, false)).toBe(false)
    expect(isHistoryKey('next', 1, 1, false)).toBe(true)
  })

  it('never recalls with a selection', () => {
    expect(isHistoryKey('previous', 1, 1, true)).toBe(false)
  })
})

describe('cssColorToHex', () => {
  it('reads hex and rgb() colours', () => {
    expect(cssColorToHex('#1A7350', '#000000')).toBe('#1a7350')
    expect(cssColorToHex('#fff', '#000000')).toBe('#ffffff')
    expect(cssColorToHex('rgb(26, 115, 80)', '#000000')).toBe('#1a7350')
    expect(cssColorToHex('rgba(0, 0, 0, 0.5)', '#ffffff')).toBe('#000000')
    expect(cssColorToHex('rgb(26 115 80)', '#000000')).toBe('#1a7350')
  })

  it('falls back on unreadable values', () => {
    expect(cssColorToHex('', '#123456')).toBe('#123456')
    expect(cssColorToHex('oklch(0.5 0.1 120)', '#123456')).toBe('#123456')
  })
})

describe('editorTheme', () => {
  const palette = Object.fromEntries(
    Object.keys(PALETTE_VARIABLES).map((key, i) => [key, `#0000${i.toString(16).padStart(2, '0')}`])
  ) as unknown as EditorPalette

  it('uses the base theme of the mode and valid Monaco colours', () => {
    const light = editorTheme(palette, false)
    const dark = editorTheme(palette, true)
    expect(light.base).toBe('vs')
    expect(dark.base).toBe('vs-dark')
    for (const value of Object.values(dark.colors)) {
      expect(value).toMatch(/^#[0-9a-f]{6}([0-9a-f]{2})?$/)
    }
    for (const rule of dark.rules) {
      if (rule.foreground) expect(rule.foreground).toMatch(/^[0-9a-f]{6}$/)
    }
    expect(dark.colors['editor.background']).toBe(palette.surface)
  })
})

describe('completionLabel', () => {
  const label = (line: string, completion: string): string =>
    completionLabel(line, completion, completionReplaceLength(line, completion))

  it('shows the part from the typed word on', () => {
    expect(label('db.ite', 'db.items')).toBe('items')
    expect(label('db.', 'db.aggregate')).toBe('aggregate')
    expect(label('db.items.fi', 'db.items.find')).toBe('find')
    expect(label('db.items.find({ ', 'db.items.find({ address')).toBe('address')
    expect(label('db.items.find({ "addr', 'db.items.find({ "address.city')).toBe('address.city')
    expect(label('sh', 'show')).toBe('show')
    expect(label('x = db.it', 'db.items')).toBe('items')
  })
})
