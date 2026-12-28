import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Eye, EyeOff, ImagePlus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useDialog } from '../../context/DialogContext'
import {
  addBanner,
  deleteBanner,
  fetchAdminBanners,
  reorderBanners,
  setBannerActive,
  setBannerImage,
  updateBanner,
} from '../../api/adminCatalog'
import { errorMessage } from '../../api/db'
import { invalidateAll, queryKeys } from '../../api/queryKeys'
import type { BannerRow } from '../../lib/types'
import { uploadProductImage } from '../../api/storage'
import { BANNER_MOBILE_SIZE_HINT, BANNER_SIZE_HINT } from '../../lib/layout'
import { ListSkeleton } from '../../components/Skeleton'

const inputClass =
  'w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm outline-none focus:border-brand'
const labelClass = 'mb-1 block text-xs font-medium text-gray-500'

// A button needs somewhere to go: a page on the site (/shop) or a full https:// address.
const validLink = (v: string) => /^(\/(?!\/)|https?:\/\/)\S+$/.test(v)

function BannerCard({
  banner,
  isFirst,
  isLast,
  onChanged,
  onMove,
}: {
  banner: BannerRow
  isFirst: boolean
  isLast: boolean
  onChanged: () => void
  onMove: (direction: -1 | 1) => void
}) {
  const [title, setTitle] = useState(banner.title ?? '')
  const [subtitle, setSubtitle] = useState(banner.subtitle ?? '')
  const [linkUrl, setLinkUrl] = useState(banner.link_url ?? '')
  const [busy, setBusy] = useState(false)
  const dialog = useDialog()

  const changed =
    title.trim() !== (banner.title ?? '') ||
    subtitle.trim() !== (banner.subtitle ?? '') ||
    linkUrl.trim() !== (banner.link_url ?? '')

  async function save() {
    if (linkUrl.trim() && !validLink(linkUrl.trim())) {
      return toast.error('The link must be a page on the site, like /shop, or a full address starting with https://')
    }

    setBusy(true)
    try {
      await updateBanner(banner.id, {
        title: title.trim() || null,
        subtitle: subtitle.trim() || null,
        button_label: null, // banners have no button: the picture itself is the link
        link_url: linkUrl.trim() || null,
      })
    } catch (err) {
      return toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
    toast.success('Banner saved')
    onChanged()
  }

  async function replace(column: 'image_url' | 'mobile_image_url', file: File) {
    setBusy(true)
    try {
      await setBannerImage(banner.id, column, await uploadProductImage(file, 2400))
      toast.success('Image saved')
      onChanged()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function toggleActive() {
    setBusy(true)
    try {
      await setBannerActive(banner.id, !banner.is_active)
    } catch (err) {
      return toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
    toast.success(banner.is_active ? 'Banner hidden from the home page' : 'Banner is now showing')
    onChanged()
  }

  async function remove() {
    const ok = await dialog.confirm({
      title: 'Delete this banner?',
      message: 'This cannot be undone.',
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    setBusy(true)
    try {
      await deleteBanner(banner.id)
    } catch (err) {
      return toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
    toast.success('Banner deleted')
    onChanged()
  }

  return (
    <li className={`overflow-hidden rounded-xl border bg-white ${banner.is_active ? 'border-gray-200' : 'border-dashed border-gray-300'}`}>
      {/* Both pictures, each in the shape customers see. Tap one to replace it. */}
      <div className="grid items-start gap-3 p-4 pb-0 sm:grid-cols-[2fr_1fr]">
        {(
          [
            { column: 'image_url', label: 'Computer', shape: 'aspect-[1247/356]', src: banner.image_url },
            { column: 'mobile_image_url', label: 'Phone', shape: 'aspect-[660/330]', src: banner.mobile_image_url },
          ] as const
        ).map((slot) => (
          <label key={slot.column} className="block cursor-pointer">
            <span className={labelClass}>
              {slot.label}: {slot.src ? 'tap to replace' : 'tap to add'}
            </span>
            <span className={`flex ${slot.shape} items-center justify-center overflow-hidden rounded-lg bg-gray-100 text-xs text-gray-400`}>
              {slot.src ? (
                <img src={slot.src} alt="" loading="lazy" className={`h-full w-full object-cover ${banner.is_active ? '' : 'opacity-50 grayscale'}`} />
              ) : (
                'Uses the computer image'
              )}
            </span>
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) replace(slot.column, file)
              }}
            />
          </label>
        ))}
      </div>

      <div className="space-y-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={labelClass}>Headline (optional)</label>
            <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Fresh fits. Student prices." />
          </div>
          <div>
            <label className={labelClass}>Line of text (optional)</label>
            <input className={inputClass} value={subtitle} onChange={(e) => setSubtitle(e.target.value)} placeholder="New arrivals every week" />
          </div>
          <div>
            <label className={labelClass}>Tapping the banner opens (optional)</label>
            <input className={inputClass} value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="/shop" />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1">
            <button aria-label="Move earlier" disabled={isFirst || busy} onClick={() => onMove(-1)} className="rounded-lg border border-gray-200 p-2 text-gray-500 hover:border-brand hover:text-brand disabled:opacity-30">
              <ArrowUp size={16} />
            </button>
            <button aria-label="Move later" disabled={isLast || busy} onClick={() => onMove(1)} className="rounded-lg border border-gray-200 p-2 text-gray-500 hover:border-brand hover:text-brand disabled:opacity-30">
              <ArrowDown size={16} />
            </button>
            <button onClick={toggleActive} disabled={busy} className="ml-2 flex items-center gap-1.5 text-sm font-medium text-gray-500 hover:text-brand disabled:opacity-60">
              {banner.is_active ? <Eye size={15} /> : <EyeOff size={15} />}
              {banner.is_active ? 'Showing' : 'Hidden'}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button aria-label="Delete banner" onClick={remove} disabled={busy} className="rounded-lg p-2 text-gray-400 hover:text-sale disabled:opacity-60">
              <Trash2 size={16} />
            </button>
            <button onClick={save} disabled={busy || !changed} className="rounded-lg bg-brand px-4 py-1.5 text-sm font-semibold text-white hover:bg-brand-light disabled:opacity-40">
              Save
            </button>
          </div>
        </div>
      </div>
    </li>
  )
}

export default function AdminBanners() {
  const queryClient = useQueryClient()
  const [uploading, setUploading] = useState(false)
  const [desktopFile, setDesktopFile] = useState<File | null>(null)
  const [mobileFile, setMobileFile] = useState<File | null>(null)

  const { data: banners, isLoading, error } = useQuery({
    queryKey: queryKeys.admin.banners(),
    queryFn: fetchAdminBanners, // the owner's access rules include hidden banners
  })

  // The home page caches its banners, so refresh them after any change.
  const refresh = () => invalidateAll(queryClient, [queryKeys.admin.banners(), queryKeys.banners()])

  async function add() {
    if (!desktopFile) return
    setUploading(true)
    try {
      const order = Math.max(-1, ...(banners ?? []).map((b) => b.sort_order)) + 1
      const url = await uploadProductImage(desktopFile, 2400) // wide banners keep more detail than product photos
      const mobileUrl = mobileFile ? await uploadProductImage(mobileFile, 2400) : undefined
      await addBanner(url, order, mobileUrl)
      setDesktopFile(null)
      setMobileFile(null)
      toast.success('Banner added')
      await refresh()
    } catch (err) {
      toast.error(`Upload failed: ${errorMessage(err)}`)
    } finally {
      setUploading(false)
    }
  }

  // Swap with the neighbour, then rewrite every banner's position so the order is always clean.
  async function move(index: number, direction: -1 | 1) {
    if (!banners) return
    const target = index + direction
    if (target < 0 || target >= banners.length) return

    const reordered = [...banners]
    ;[reordered[index], reordered[target]] = [reordered[target], reordered[index]]

    try {
      await reorderBanners(reordered)
    } catch (err) {
      return toast.error(errorMessage(err))
    }
    refresh()
  }

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-xl font-bold">Home page banners</h1>
      <p className="mb-5 mt-1 text-sm text-gray-500">
        These slide across the top of the home page, in the order shown here. Each banner takes two images:{' '}
        {BANNER_SIZE_HINT} and {BANNER_MOBILE_SIZE_HINT}. If you add none, a simple welcome message is shown instead.
      </p>

      <div className="mb-6 rounded-xl border-2 border-dashed border-gray-300 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          {[
            { label: BANNER_SIZE_HINT, file: desktopFile, set: setDesktopFile },
            { label: BANNER_MOBILE_SIZE_HINT, file: mobileFile, set: setMobileFile },
          ].map((pick) => (
            <label key={pick.label} className="flex cursor-pointer items-center gap-2 rounded-lg border border-gray-200 p-3 text-sm text-gray-600 hover:border-brand">
              <ImagePlus size={18} className="shrink-0" />
              <span className="min-w-0 truncate">{pick.file?.name ?? pick.label}</span>
              <input type="file" accept="image/*" className="sr-only" disabled={uploading} onChange={(e) => pick.set(e.target.files?.[0] ?? null)} />
            </label>
          ))}
        </div>
        <button onClick={add} disabled={!desktopFile || uploading} className="mt-3 w-full rounded-lg bg-brand py-2 text-sm font-semibold text-white hover:bg-brand-light disabled:opacity-40">
          {uploading ? 'Uploading…' : 'Add banner'}
        </button>
      </div>

      {isLoading && <ListSkeleton rows={2} withImage />}
      {error && <p className="text-red-600">Couldn't load banners: {(error as Error).message}</p>}
      {banners && banners.length === 0 && <p className="py-10 text-center text-gray-400">No banners yet. Add your first image above.</p>}

      <ul className="space-y-5">
        {banners?.map((b, i) => (
          <BannerCard
            key={b.id}
            banner={b}
            isFirst={i === 0}
            isLast={i === banners.length - 1}
            onChanged={refresh}
            onMove={(direction) => move(i, direction)}
          />
        ))}
      </ul>
    </div>
  )
}
