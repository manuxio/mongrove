import { app, Menu } from 'electron'
import type { i18n } from 'i18next'
import { createI18n } from '@shared/i18n/create-i18n'
import type { LanguageCode } from '@shared/locales/languages'
import { buildMenuTemplate, type MenuActions, type MenuTranslate } from './menu-template'

let instance: i18n | undefined
let menuActions: MenuActions = {}

/** Sets the callbacks of the app's own menu items (call before `applyAppMenu`). */
export function setMenuActions(actions: MenuActions): void {
  menuActions = actions
}

function current(): i18n {
  if (!instance) throw new Error('initMainI18n() must be called before using i18n in main')
  return instance
}

/** Creates the main-process i18n instance. Call once, before creating windows or menus. */
export function initMainI18n(language: LanguageCode): i18n {
  instance = createI18n(language)
  return instance
}

/** Translates a main-process text (dialogs, notifications). Keys may use `namespace:key`. */
export function mainT(key: string, values?: Record<string, unknown>): string {
  return String(current().t(key, values ?? {}))
}

/** Switches the main-process language and rebuilds the application menu. */
export async function changeMainLanguage(language: LanguageCode): Promise<void> {
  const i18n = current()
  if (i18n.language !== language) await i18n.changeLanguage(language)
  applyAppMenu()
}

/** Builds the translated application menu. */
export function buildAppMenu(t: MenuTranslate): Menu {
  return Menu.buildFromTemplate(
    buildMenuTemplate(t, {
      platform: process.platform,
      appName: mainT('common:appName'),
      devItems: !app.isPackaged,
      actions: menuActions
    })
  )
}

/** Sets the application menu in the current language. */
export function applyAppMenu(): void {
  const t: MenuTranslate = (key, values) => mainT(`menu:${key}`, values)
  Menu.setApplicationMenu(buildAppMenu(t))
}
