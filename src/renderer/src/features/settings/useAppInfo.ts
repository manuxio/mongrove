import { useEffect, useState } from 'react'
import type { AppInfo } from '@shared/types/settings'
import { settingsBridge } from './settings-api'

let cached: Promise<AppInfo> | undefined

/** App version, platform and OS locale (read once per window). `null` if unavailable. */
export function useAppInfo(): AppInfo | null | undefined {
  const [info, setInfo] = useState<AppInfo | null>()
  useEffect(() => {
    let active = true
    cached ??= settingsBridge().app.getInfo()
    cached
      .then((value) => {
        if (active) setInfo(value)
      })
      .catch(() => {
        cached = undefined
        if (active) setInfo(null)
      })
    return () => {
      active = false
    }
  }, [])
  return info
}
