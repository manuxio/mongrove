import { describe, expect, it } from 'vitest'
import { createI18n } from './create-i18n'
import { resolveLanguageSetting } from './resolve'

describe('createI18n', () => {
  it('is ready synchronously and uses the default namespace', () => {
    const i18n = createI18n('en')
    expect(i18n.isInitialized).toBe(true)
    expect(i18n.t('actions.cancel')).toBe('Cancel')
    expect(i18n.t('settings:language.label')).toBe('Language')
  })

  it('formats ICU plurals and variables per language', () => {
    const en = createI18n('en')
    expect(en.t('documentCount', { count: 0 })).toBe('No documents')
    expect(en.t('documentCount', { count: 1 })).toBe('1 document')
    expect(en.t('documentCount', { count: 1234 })).toBe('1,234 documents')
    expect(en.t('menu:app.quit', { appName: 'Mongrove' })).toBe('Quit Mongrove')

    const it = createI18n('it')
    expect(it.t('documentCount', { count: 1 })).toBe('1 documento')
    expect(it.t('documentCount', { count: 1234 })).toBe('1234 documenti')
    expect(it.t('menu:app.quit', { appName: 'Mongrove' })).toBe('Esci da Mongrove')
  })

  it('changes language at runtime', async () => {
    const i18n = createI18n('en')
    await i18n.changeLanguage('it')
    expect(i18n.t('actions.save')).toBe('Salva')
  })

  it('creates independent instances', () => {
    const en = createI18n('en')
    const it = createI18n('it')
    expect(en.t('actions.save')).toBe('Save')
    expect(it.t('actions.save')).toBe('Salva')
  })
})

describe('resolveLanguageSetting', () => {
  it('uses the explicit language or resolves the system locale', () => {
    expect(resolveLanguageSetting('it', 'en-US')).toBe('it')
    expect(resolveLanguageSetting('system', 'it-IT')).toBe('it')
    expect(resolveLanguageSetting('system', 'de-DE')).toBe('en')
    expect(resolveLanguageSetting('system', undefined)).toBe('en')
  })
})
