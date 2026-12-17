import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ImagePlus, X } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../context/AuthContext'
import { fetchOrderItems, MAX_RETURN_PHOTOS, RETURN_REASONS, returnProblem, submitReturn, type ReturnReason } from '../api/returns'
import { formatNaira } from '../lib/format'
import { PHOTO_ACCEPT, type PendingMedia } from '../lib/reviewMedia'

// "Return or report a problem" for one delivered order: pick the items, say what is wrong, add photos.
export default function ReturnDialog({ orderId, orderNumber, onClose }: { orderId: string; orderNumber: number; onClose: () => void }) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const { data: items } = useQuery({ queryKey: ['order-items', orderId], queryFn: () => fetchOrderItems(orderId) })

  const [picked, setPicked] = useState<string[]>([])
  const [reason, setReason] = useState<ReturnReason>('damaged')
  const [wants, setWants] = useState<'refund' | 'exchange'>('refund')
  const [details, setDetails] = useState('')
  const [photos, setPhotos] = useState<PendingMedia[]>([])

  // Release the previews when the dialog closes.
  useEffect(() => () => photos.forEach((p) => URL.revokeObjectURL(p.preview)), [photos])

  const send = useMutation({
    mutationFn: () => submitReturn({ userId: user!.id, orderId, itemIds: picked, reason, wants, details: details.trim(), photos }),
    onSuccess: () => {
      toast.success("Request sent. We'll get back to you soon.")
      void queryClient.invalidateQueries({ queryKey: ['my-returns'] })
      onClose()
    },
    onError: (e) => toast.error(returnProblem(e)),
  })

  function addPhotos(files: FileList | null) {
    if (!files) return
    const next = [...photos]
    for (const file of Array.from(files)) {
      if (next.length >= MAX_RETURN_PHOTOS) break
      next.push({ key: crypto.randomUUID(), kind: 'image', file, preview: URL.createObjectURL(file) })
    }
    setPhotos(next)
  }

  const needsPhoto = reason === 'damaged' || reason === 'wrong_item' || reason === 'not_as_described'
  const problem = picked.length === 0 ? 'Choose the items.' : needsPhoto && photos.length === 0 ? 'Please add a photo showing the problem.' : null

  return (
    <div role="dialog" aria-modal="true" aria-label="Return or report a problem" className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center">
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 sm:rounded-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">Return or report a problem</h2>
            <p className="text-sm text-gray-500">Order #{orderNumber}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1 hover:bg-gray-100">
            <X size={20} />
          </button>
        </div>

        <p className="mb-4 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600">
          Please read our{' '}
          <Link to="/refund-policy" target="_blank" rel="noopener noreferrer" className="font-medium text-brand underline">
            refund policy
          </Link>{' '}
          first. It explains what we accept and how refunds are paid.
        </p>

        <p className="mb-2 text-sm font-semibold">Which items?</p>
        <ul className="mb-4 space-y-2">
          {(items ?? []).map((i) => (
            <li key={i.id}>
              <label className="flex items-center gap-3 rounded-lg border border-gray-200 px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  checked={picked.includes(i.id)}
                  onChange={() => setPicked((p) => (p.includes(i.id) ? p.filter((x) => x !== i.id) : [...p, i.id]))}
                />
                <span className="flex-1">
                  {i.name} <span className="text-gray-400">× {i.quantity}</span>
                </span>
                <span className="text-gray-500">{formatNaira(i.unit_price)}</span>
              </label>
            </li>
          ))}
        </ul>

        <label className="mb-1 block text-sm font-semibold">What went wrong?</label>
        <select value={reason} onChange={(e) => setReason(e.target.value as ReturnReason)} className="mb-4 w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm outline-none focus:border-brand">
          {RETURN_REASONS.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>

        <p className="mb-1 text-sm font-semibold">What would you like?</p>
        <div className="mb-4 flex gap-2">
          {(['refund', 'exchange'] as const).map((w) => (
            <button
              key={w}
              type="button"
              aria-pressed={wants === w}
              onClick={() => setWants(w)}
              className={`flex-1 rounded-lg border py-2 text-sm font-medium ${wants === w ? 'border-brand bg-brand text-white' : 'border-gray-200 text-gray-600'}`}
            >
              {w === 'refund' ? 'A refund' : 'An exchange'}
            </button>
          ))}
        </div>

        <label className="mb-1 block text-sm font-semibold">Tell us more</label>
        <textarea
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          maxLength={1000}
          rows={3}
          placeholder="What happened?"
          className="mb-4 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-brand"
        />

        <p className="mb-2 text-sm font-semibold">
          Photos <span className="font-normal text-gray-400">(up to {MAX_RETURN_PHOTOS})</span>
        </p>
        <div className="mb-4 flex flex-wrap gap-2">
          {photos.map((p) => (
            <div key={p.key} className="relative h-20 w-20 overflow-hidden rounded-lg bg-gray-100">
              <img src={p.preview} alt="" className="h-full w-full object-cover" />
              <button
                type="button"
                aria-label="Remove photo"
                onClick={() => {
                  URL.revokeObjectURL(p.preview)
                  setPhotos((all) => all.filter((x) => x.key !== p.key))
                }}
                className="absolute right-1 top-1 rounded-full bg-black/60 p-0.5 text-white"
              >
                <X size={12} />
              </button>
            </div>
          ))}
          {photos.length < MAX_RETURN_PHOTOS && (
            <label className="flex h-20 w-20 cursor-pointer items-center justify-center rounded-lg border border-dashed border-gray-300 text-gray-400 hover:border-brand hover:text-brand">
              <ImagePlus size={22} />
              <input type="file" accept={PHOTO_ACCEPT} multiple className="hidden" onChange={(e) => addPhotos(e.target.files)} />
            </label>
          )}
        </div>

        {problem && <p className="mb-2 text-sm text-amber-700">{problem}</p>}
        <button
          type="button"
          disabled={!!problem || send.isPending}
          onClick={() => send.mutate()}
          className="w-full rounded-lg bg-brand py-3 font-semibold text-white hover:bg-brand-light disabled:opacity-50"
        >
          {send.isPending ? 'Sending…' : 'Send request'}
        </button>
      </div>
    </div>
  )
}
