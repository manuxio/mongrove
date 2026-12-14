import type { MenuItemConstructorOptions } from 'electron'

/** Translates a key of the `menu` namespace. */
export type MenuTranslate = (key: string, values?: Record<string, string>) => string

export interface MenuTemplateOptions {
  platform: NodeJS.Platform
  /** Product name shown in "About", "Hide" and "Quit" items. */
  appName: string
  /** Adds reload and developer tools items (development builds only). */
  devItems: boolean
}

const separator: MenuItemConstructorOptions = { type: 'separator' }

/**
 * Builds the application menu as plain objects with role-based items and translated
 * labels. Pure: no Electron runtime needed, so it can be unit-tested.
 */
export function buildMenuTemplate(
  t: MenuTranslate,
  { platform, appName, devItems }: MenuTemplateOptions
): MenuItemConstructorOptions[] {
  const isMac = platform === 'darwin'
  const name = { appName }
  const template: MenuItemConstructorOptions[] = []

  if (isMac) {
    template.push({
      label: appName,
      submenu: [
        { role: 'about', label: t('app.about', name) },
        separator,
        { role: 'services', label: t('app.services') },
        separator,
        { role: 'hide', label: t('app.hide', name) },
        { role: 'hideOthers', label: t('app.hideOthers') },
        { role: 'unhide', label: t('app.showAll') },
        separator,
        { role: 'quit', label: t('app.quit', name) }
      ]
    })
  }

  template.push({
    label: t('file.label'),
    submenu: isMac
      ? [{ role: 'close', label: t('file.closeWindow') }]
      : [{ role: 'quit', label: t('file.quit', name) }]
  })

  template.push({
    label: t('edit.label'),
    submenu: [
      { role: 'undo', label: t('edit.undo') },
      { role: 'redo', label: t('edit.redo') },
      separator,
      { role: 'cut', label: t('edit.cut') },
      { role: 'copy', label: t('edit.copy') },
      { role: 'paste', label: t('edit.paste') },
      ...(isMac
        ? [{ role: 'pasteAndMatchStyle', label: t('edit.pasteAndMatchStyle') } as const]
        : []),
      { role: 'delete', label: t('edit.delete') },
      separator,
      { role: 'selectAll', label: t('edit.selectAll') }
    ]
  })

  template.push({
    label: t('view.label'),
    submenu: [
      ...(devItems
        ? ([
            { role: 'reload', label: t('view.reload') },
            { role: 'forceReload', label: t('view.forceReload') },
            { role: 'toggleDevTools', label: t('view.toggleDevTools') },
            separator
          ] satisfies MenuItemConstructorOptions[])
        : []),
      { role: 'resetZoom', label: t('view.resetZoom') },
      { role: 'zoomIn', label: t('view.zoomIn') },
      { role: 'zoomOut', label: t('view.zoomOut') },
      separator,
      { role: 'togglefullscreen', label: t('view.toggleFullScreen') }
    ]
  })

  template.push({
    label: t('window.label'),
    role: 'windowMenu',
    submenu: isMac
      ? [
          { role: 'minimize', label: t('window.minimize') },
          { role: 'zoom', label: t('window.zoom') },
          separator,
          { role: 'front', label: t('window.bringAllToFront') }
        ]
      : [
          { role: 'minimize', label: t('window.minimize') },
          { role: 'close', label: t('window.close') }
        ]
  })

  template.push({
    label: t('help.label'),
    role: 'help',
    submenu: isMac ? [] : [{ role: 'about', label: t('help.about', name) }]
  })

  return template
}
