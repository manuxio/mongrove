import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setAppMode, useAppMode, type AppModeState } from '../../platform/mode'
import { TopBar } from './TopBar'
import { windowChromeOf } from './window-chrome'

// The logo reads the theme from the document, which server rendering has not.
vi.mock('../../components/ui/BrandLogo', () => ({
  BrandLogo: () => <img alt="brand.logoAlt" />
}))

// Server rendering reads a zustand store's initial state: the mode comes from here instead.
let appMode: Pick<AppModeState, 'mode' | 'platform'> = { mode: 'desktop' }
vi.mock('./window-chrome', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./window-chrome')>()
  return {
    ...actual,
    useWindowChrome: () => actual.windowChromeOf(appMode.mode, appMode.platform)
  }
})

function render(): string {
  return renderToStaticMarkup(<TopBar isDark={false} onToggleTheme={() => undefined} />)
}

// Without an initialised i18n instance react-i18next returns the keys.
describe('TopBar as the window title bar', () => {
  afterEach(() => {
    appMode = { mode: 'desktop' }
  })

  it('is a drag region with the menu button on Windows and Linux', () => {
    for (const platform of ['win32', 'linux']) {
      appMode = { mode: 'desktop', platform }
      const html = render()
      expect(html).toContain('data-title-bar="overlay"')
      expect(html).toContain('aria-label="topBar.appMenu"')
      expect(html).toContain('aria-haspopup="menu"')
      // The menu button comes before the logo.
      expect(html.indexOf('topBar.appMenu')).toBeLessThan(html.indexOf('brand.logoAlt'))
    }
  })

  it('leaves room for the traffic lights on macOS, without a menu button', () => {
    appMode = { mode: 'desktop', platform: 'darwin' }
    const html = render()
    expect(html).toContain('data-title-bar="traffic-lights"')
    expect(html).not.toContain('topBar.appMenu')
  })

  it('is a plain header in server mode', () => {
    appMode = { mode: 'server', platform: 'win32' }
    const html = render()
    expect(html).not.toContain('data-title-bar')
    expect(html).not.toContain('topBar.appMenu')
  })
})

describe('windowChromeOf', () => {
  it('depends on the mode and the platform', () => {
    expect(windowChromeOf('desktop', 'win32')).toBe('overlay')
    expect(windowChromeOf('desktop', 'linux')).toBe('overlay')
    expect(windowChromeOf('desktop', 'darwin')).toBe('traffic-lights')
    expect(windowChromeOf('desktop', undefined)).toBe('none')
    expect(windowChromeOf('server', 'win32')).toBe('none')
  })
})

describe('setAppMode', () => {
  it("keeps the desktop platform, not the server's", () => {
    setAppMode({ mode: 'desktop', user: null, platform: 'win32' })
    expect(useAppMode.getState().platform).toBe('win32')
    setAppMode({ mode: 'server', user: null, platform: 'linux' })
    expect(useAppMode.getState().platform).toBeUndefined()
    setAppMode({ mode: 'desktop', user: null })
  })
})
