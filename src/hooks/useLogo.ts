import { useEffect } from 'react'
import { useAppSettings } from './useAppSettings'

export type LogoKey = 'logo_url' | 'logo_footer_url' | 'logo_chat_url'

// The logo the owner uploaded in Admin → Store, or the file shipped with the app if none was set.
// The last address is remembered on the device so the old logo doesn't flash up on the next visit.
export function useLogo(key: LogoKey, shipped: string): string {
  const { data } = useAppSettings()
  useEffect(() => {
    if (!data) return
    try {
      localStorage.setItem(key, data[key] ?? '')
    } catch {
      // storage blocked: nothing to remember
    }
  }, [data, key])
  if (data) return data[key] || shipped
  try {
    return localStorage.getItem(key) || shipped
  } catch {
    return shipped
  }
}
