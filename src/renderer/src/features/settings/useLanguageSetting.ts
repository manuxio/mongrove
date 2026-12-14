import { useCallback, useEffect, useState } from 'react'
import type { LanguageSetting } from '@shared/types/settings'
import { settingsBridge } from './settings-api'

/** Current language setting, kept in sync with changes made anywhere in the app. */
export function useLanguageSetting(): [
  LanguageSetting | undefined,
  (value: LanguageSetting) => void
] {
  const [language, setLanguage] = useState<LanguageSetting>()

  useEffect(() => {
    const api = settingsBridge()
    let active = true
    void api.settings.get().then((settings) => {
      if (active) setLanguage(settings.language)
    })
    const unsubscribe = api.settings.onChanged((settings) => setLanguage(settings.language))
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  const update = useCallback((value: LanguageSetting) => {
    setLanguage(value)
    void settingsBridge().settings.set({ language: value })
  }, [])

  return [language, update]
}
