import type { MenuItemConstructorOptions } from 'electron'
import { describe, expect, it } from 'vitest'
import { createI18n } from '@shared/i18n/create-i18n'
import { buildMenuTemplate, type MenuTranslate } from './menu-template'

function translator(language: 'en' | 'it'): MenuTranslate {
  const i18n = createI18n(language)
  return (key, values) => String(i18n.t(`menu:${key}`, values ?? {}))
}

function submenu(item: MenuItemConstructorOptions | undefined): MenuItemConstructorOptions[] {
  return Array.isArray(item?.submenu) ? item.submenu : []
}

function roles(item: MenuItemConstructorOptions | undefined): (string | undefined)[] {
  return submenu(item)
    .filter((entry) => entry.type !== 'separator')
    .map((entry) => entry.role)
}

/** Every label in the template, recursively. */
function labels(items: MenuItemConstructorOptions[]): string[] {
  return items.flatMap((item) => [
    ...(item.label === undefined ? [] : [item.label]),
    ...labels(submenu(item))
  ])
}

const base = { appName: 'Mongrove', devItems: false }

describe('buildMenuTemplate', () => {
  it('puts the app menu first on macOS', () => {
    const template = buildMenuTemplate(translator('en'), { ...base, platform: 'darwin' })
    expect(template.map((item) => item.label)).toEqual([
      'Mongrove',
      'File',
      'Edit',
      'View',
      'Window',
      'Help'
    ])
    expect(submenu(template[0])[0]).toMatchObject({ role: 'about', label: 'About Mongrove' })
    expect(submenu(template[0]).at(-1)).toMatchObject({ role: 'quit', label: 'Quit Mongrove' })
    expect(roles(template[2])).toContain('pasteAndMatchStyle')
  })

  it('has no app menu on Windows and Linux; quit is in File, about in Help', () => {
    for (const platform of ['win32', 'linux'] as const) {
      const template = buildMenuTemplate(translator('en'), { ...base, platform })
      expect(template.map((item) => item.label)).toEqual(['File', 'Edit', 'View', 'Window', 'Help'])
      expect(submenu(template[0])).toEqual([{ role: 'quit', label: 'Quit Mongrove' }])
      expect(submenu(template[4])).toEqual([{ role: 'about', label: 'About Mongrove' }])
      expect(roles(template[1])).not.toContain('pasteAndMatchStyle')
    }
  })

  it('uses role-based edit items', () => {
    const template = buildMenuTemplate(translator('en'), { ...base, platform: 'win32' })
    expect(roles(template[1])).toEqual([
      'undo',
      'redo',
      'cut',
      'copy',
      'paste',
      'delete',
      'selectAll'
    ])
  })

  it('shows reload and developer tools only when asked', () => {
    const prod = buildMenuTemplate(translator('en'), { ...base, platform: 'linux' })
    expect(roles(prod[2])).not.toContain('toggleDevTools')
    const dev = buildMenuTemplate(translator('en'), { ...base, platform: 'linux', devItems: true })
    expect(roles(dev[2])).toEqual(
      expect.arrayContaining(['reload', 'forceReload', 'toggleDevTools', 'togglefullscreen'])
    )
  })

  it('translates every label', () => {
    for (const platform of ['darwin', 'win32'] as const) {
      const template = buildMenuTemplate(translator('it'), { ...base, platform, devItems: true })
      const all = labels(template)
      expect(all).toContain('Modifica')
      expect(all).toContain('Esci da Mongrove')
      // A missing key would come back as the key itself.
      expect(all.filter((label) => /^[a-z]+\.[a-zA-Z]+$/.test(label))).toEqual([])
    }
  })

  it('adds File › New window with its shortcut when the action is set', () => {
    const newWindow = (): void => undefined
    for (const platform of ['darwin', 'win32'] as const) {
      const template = buildMenuTemplate(translator('en'), {
        ...base,
        platform,
        actions: { newWindow }
      })
      const file = submenu(template[platform === 'darwin' ? 1 : 0])
      expect(file[0]).toEqual({
        label: 'New Window',
        accelerator: 'CmdOrCtrl+Shift+N',
        click: newWindow
      })
      expect(file[1]).toMatchObject({ type: 'separator' })
    }
    const it = buildMenuTemplate(translator('it'), {
      ...base,
      platform: 'linux',
      actions: { newWindow }
    })
    expect(submenu(it[0])[0]?.label).toBe('Nuova finestra')
  })
})
