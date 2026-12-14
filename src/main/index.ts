import { join } from 'node:path'
import { app, BrowserWindow, shell } from 'electron'
import { resolveLanguageSetting } from '@shared/i18n/resolve'
import { applyAppMenu, changeMainLanguage, initMainI18n } from './i18n'
import type { LanguageCode } from '@shared/locales/languages'
import type { Settings } from '@shared/types/settings'
import { setupMainProcess } from './ipc'

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true
    }
  })

  win.once('ready-to-show', () => win.show())

  // Links never open inside the app window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event) => event.preventDefault())

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return win
}

void app.whenReady().then(async () => {
  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  const { settingsService, connections } = await setupMainProcess({
    userDataDir: app.getPath('userData'),
    rendererDir: join(__dirname, '../renderer'),
    devServerUrl: !app.isPackaged ? devServerUrl : undefined
  })

  // The same OS locale is reported to the renderer by app:getInfo.
  const languageOf = (setting: Settings): LanguageCode =>
    resolveLanguageSetting(setting.language, app.getSystemLocale())
  initMainI18n(languageOf(settingsService.get()))
  applyAppMenu()
  settingsService.onChange((settings) => {
    void changeMainLanguage(languageOf(settings))
  })

  // Close MongoDB clients and SSH tunnels before quitting.
  let quitting = false
  app.on('before-quit', (event) => {
    if (quitting) return
    quitting = true
    event.preventDefault()
    void connections.manager.closeAll().finally(() => app.quit())
  })

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
