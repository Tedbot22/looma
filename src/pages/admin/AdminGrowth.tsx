import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Send, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { errorMessage } from '../../api/db'
import { fetchCampaigns, fetchSegmentCounts, sendCampaign, SEGMENTS, type Segment } from '../../api/adminOps'
import { fetchFlashItems, rotateFlashSaleNow } from '../../api/flashSale'
import { saveAppSettings } from '../../api/settings'
import { queryKeys } from '../../api/queryKeys'
import { useAppSettings } from '../../hooks/useAppSettings'
import { formatNaira } from '../../lib/format'
import { useFlashSale, formatCountdown } from '../../hooks/useFlashSale'

const input = 'w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm outline-none focus:border-brand'

// Admin, then Growth: send a message to a group of customers, and run the flash sale.
export default function AdminGrowth() {
  return (
    <div className="space-y-10">
      <h1 className="text-2xl font-bold">Growth</h1>
      <Campaigns />
      <FlashAdmin />
    </div>
  )
}

function Campaigns() {
  const queryClient = useQueryClient()
  const counts = useQuery({ queryKey: ['admin-segments'], queryFn: fetchSegmentCounts })
  const past = useQuery({ queryKey: ['admin-campaigns'], queryFn: fetchCampaigns })
  const [segment, setSegment] = useState<Segment>('cart')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [url, setUrl] = useState('/shop')
  const [email, setEmail] = useState(false)
  const [confirming, setConfirming] = useState(false)

  const send = useMutation({
    mutationFn: () => sendCampaign({ title: title.trim(), body: body.trim(), url: url.trim() || '/', segment, email }),
    onSuccess: (n) => {
      toast.success(`Queued for ${n} customer${n === 1 ? '' : 's'}. Anyone who turned off offers is skipped when it sends.`)
      setTitle('')
      setBody('')
      setConfirming(false)
      void queryClient.invalidateQueries({ queryKey: ['admin-campaigns'] })
    },
    onError: (e) => {
      setConfirming(false)
      toast.error(errorMessage(e))
    },
  })

  const count = counts.data?.[segment]
  const ready = title.trim() !== '' && body.trim() !== ''

  return (
    <section>
      <h2 className="mb-1 text-lg font-semibold">Message a group of customers</h2>
      <p className="mb-4 text-sm text-gray-500">Goes out as a phone notification, and as an email too if you tick it. It is sent in the daytime and respects each customer's offers switch.</p>

      <div className="mb-4 grid gap-2 sm:grid-cols-2">
        {SEGMENTS.map((s) => (
          <button
            key={s.value}
            type="button"
            aria-pressed={segment === s.value}
            onClick={() => { setSegment(s.value); setConfirming(false) }}
            className={`rounded-xl border p-3 text-left ${segment === s.value ? 'border-brand bg-brand/5' : 'border-gray-200 bg-white hover:border-brand'}`}
          >
            <span className="flex items-center justify-between text-sm font-semibold">
              {s.label}
              <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs">{counts.data ? counts.data[s.value] : '…'}</span>
            </span>
            <span className="text-xs text-gray-500">{s.hint}</span>
          </button>
        ))}
      </div>

      <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-gray-500">Title ({title.length}/60)</label>
          <input className={input} maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New drop this weekend" />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-gray-500">Message ({body.length}/160)</label>
          <textarea className={input} rows={2} maxLength={160} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Fresh pieces just landed. One of each, first come first served." />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-gray-500">Opens this page in the store</label>
          <input className={input} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="/shop" />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} /> Also send as an email
        </label>

        {!confirming ? (
          <button type="button" disabled={!ready || count === 0} onClick={() => setConfirming(true)} className="flex items-center gap-2 rounded-lg bg-brand px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
            <Send size={16} /> Review and send
          </button>
        ) : (
          <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-medium">Send to {count} customer{count === 1 ? '' : 's'} ({SEGMENTS.find((s) => s.value === segment)?.label})? This can't be undone.</p>
            <div className="mt-2 flex gap-2">
              <button type="button" disabled={send.isPending} onClick={() => send.mutate()} className="rounded-lg bg-brand px-4 py-2 font-semibold text-white disabled:opacity-60">
                {send.isPending ? 'Sending…' : 'Yes, send'}
              </button>
              <button type="button" onClick={() => setConfirming(false)} className="rounded-lg border border-gray-300 px-4 py-2">
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {past.data && past.data.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-2 text-sm font-semibold">Recent messages</h3>
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white text-sm">
            {past.data.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{c.title}</span>
                  <span className="text-xs text-gray-500">
                    {SEGMENTS.find((s) => s.value === c.segment)?.label} · {new Date(c.created_at).toLocaleDateString('en-NG', { dateStyle: 'medium' })}{c.send_email ? ' · with email' : ''}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-gray-500">{c.recipients} queued</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function FlashAdmin() {
  const queryClient = useQueryClient()
  const { data: settings } = useAppSettings()
  const flash = useFlashSale()
  const items = useQuery({ queryKey: ['admin-flash-items', flash.sale?.id], queryFn: fetchFlashItems })
  const [hours, setHours] = useState<string | null>(null)
  const [size, setSize] = useState<string | null>(null)

  const enabled = (settings?.flash_sale_enabled ?? 'true') !== 'false'
  const save = useMutation({
    mutationFn: (rows: { key: string; value: string }[]) => saveAppSettings(rows),
    onSuccess: () => {
      toast.success('Saved. It applies from the next round.')
      void queryClient.invalidateQueries({ queryKey: queryKeys.appSettings() })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const rotate = useMutation({
    mutationFn: rotateFlashSaleNow,
    onSuccess: () => {
      toast.success('New round started')
      void queryClient.invalidateQueries({ queryKey: ['flash-sale'] })
      void queryClient.invalidateQueries({ queryKey: ['admin-flash-items'] })
      void queryClient.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  return (
    <section>
      <h2 className="mb-1 flex items-center gap-2 text-lg font-semibold">
        <Zap size={18} className="text-amber-500" /> Flash sale
      </h2>
      <p className="mb-4 text-sm text-gray-500">
        Each round picks a set of in-stock items (new arrivals first; if nothing new came in, the current items are reshuffled) and moves each price by a random amount between −5% and +5%.
        When the round ends, prices go back to yours and the next round starts. A price you edit by hand during a round is kept.
      </p>

      <div className="mb-4 grid gap-3 rounded-xl border border-gray-200 bg-white p-4 sm:grid-cols-3">
        <label className="text-sm">
          <span className="mb-1 block text-xs font-medium text-gray-500">Round length (hours)</span>
          <input className={input} inputMode="decimal" value={hours ?? settings?.flash_sale_hours ?? '6'} onChange={(e) => setHours(e.target.value)} />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs font-medium text-gray-500">Items per round</span>
          <input className={input} inputMode="numeric" value={size ?? settings?.flash_sale_size ?? '12'} onChange={(e) => setSize(e.target.value)} />
        </label>
        <div className="flex items-end gap-2">
          <button
            type="button"
            disabled={save.isPending}
            onClick={() =>
              save.mutate([
                { key: 'flash_sale_hours', value: String(Math.min(72, Math.max(0.25, Number(hours ?? settings?.flash_sale_hours ?? 6) || 6))) },
                { key: 'flash_sale_size', value: String(Math.min(40, Math.max(2, Math.round(Number(size ?? settings?.flash_sale_size ?? 12) || 12)))) },
              ])
            }
            className="rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
          >
            Save
          </button>
        </div>
        <label className="flex items-center gap-2 text-sm sm:col-span-3">
          <input type="checkbox" checked={enabled} onChange={(e) => save.mutate([{ key: 'flash_sale_enabled', value: e.target.checked ? 'true' : 'false' }])} />
          Flash sale is on {!enabled && <span className="text-gray-500">(the current round is ended when you press "Start a new round" or when it runs out)</span>}
        </label>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <p className="text-sm text-gray-600">{flash.sale ? <>Current round ends in <span className="font-mono font-semibold">{formatCountdown(flash.remaining)}</span></> : 'No round is running.'}</p>
        <button type="button" disabled={rotate.isPending} onClick={() => rotate.mutate()} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium hover:border-brand disabled:opacity-60">
          {rotate.isPending ? 'Starting…' : 'Start a new round now'}
        </button>
      </div>

      {items.data && items.data.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
          <table className="w-full min-w-[28rem] text-sm">
            <thead className="border-b border-gray-100 text-xs text-gray-500">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Item</th>
                <th className="px-3 py-2 text-right font-medium">Your price</th>
                <th className="px-3 py-2 text-right font-medium">Round price</th>
                <th className="px-3 py-2 text-right font-medium">Change</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.data.map((r) => (
                <tr key={r.product_id}>
                  <td className="px-3 py-2">{r.name}</td>
                  <td className="px-3 py-2 text-right">{formatNaira(r.base_price)}</td>
                  <td className="px-3 py-2 text-right font-medium">{formatNaira(r.price)}</td>
                  <td className={`px-3 py-2 text-right ${Number(r.pct) < 0 ? 'text-green-600' : Number(r.pct) > 0 ? 'text-red-600' : 'text-gray-400'}`}>
                    {Number(r.pct) > 0 ? '+' : ''}
                    {Number(r.pct).toFixed(1)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
