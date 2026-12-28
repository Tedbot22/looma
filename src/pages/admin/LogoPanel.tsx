import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { errorMessage } from '../../api/db'
import { queryKeys } from '../../api/queryKeys'
import { saveAppSettings } from '../../api/settings'
import { uploadLogo } from '../../api/storage'
import { useAppSettings } from '../../hooks/useAppSettings'
import type { LogoKey } from '../../hooks/useLogo'
import { LOGO_SRC, LOGO_SRC_2, LOGO_SRC_3 } from '../../config'

const SLOTS: { key: LogoKey; label: string; shipped: string; backdrop: string }[] = [
  { key: 'logo_url', label: 'Top of the site (light background)', shipped: LOGO_SRC, backdrop: 'bg-white' },
  { key: 'logo_footer_url', label: 'Footer (dark background)', shipped: LOGO_SRC_2, backdrop: 'bg-brand' },
  { key: 'logo_chat_url', label: 'Support chat icon (square)', shipped: LOGO_SRC_3, backdrop: 'bg-white' },
]

export default function LogoPanel() {
  const { data: settings } = useAppSettings()
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState<LogoKey | null>(null)

  // An empty value means "use the logo that came with the app".
  async function change(key: LogoKey, file: File | null) {
    setBusy(key)
    try {
      const value = file ? await uploadLogo(file) : ''
      await saveAppSettings([{ key, value }])
      await queryClient.invalidateQueries({ queryKey: queryKeys.appSettings() })
      toast.success('Logo updated')
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-5">
      <h2 className="font-semibold">Logo</h2>
      <p className="mb-4 mt-1 text-sm text-gray-500">A PNG with a transparent background works best.</p>
      <ul className="space-y-4">
        {SLOTS.map((s) => (
          <li key={s.key}>
            <p className="mb-1 text-xs font-medium text-gray-500">{s.label}</p>
            <div className="flex flex-wrap items-center gap-3">
              <span className={`flex h-14 w-40 items-center justify-center rounded-lg border border-gray-200 p-2 ${s.backdrop}`}>
                <img src={settings?.[s.key] || s.shipped} alt="" className="max-h-full max-w-full object-contain" />
              </span>
              <label className="cursor-pointer text-sm font-semibold text-brand">
                {busy === s.key ? 'Uploading…' : 'Change'}
                <input
                  type="file"
                  accept="image/png,image/webp,image/jpeg"
                  className="sr-only"
                  disabled={busy !== null}
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file) change(s.key, file)
                  }}
                />
              </label>
              {settings?.[s.key] && (
                <button type="button" disabled={busy !== null} onClick={() => change(s.key, null)} className="text-sm text-gray-500 hover:text-sale">
                  Use original
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
