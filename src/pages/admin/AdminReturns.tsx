import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../context/AuthContext'
import { useProfile } from '../../hooks/useProfile'
import { roleOf } from '../../lib/roles'
import { errorMessage } from '../../api/db'
import {
  advanceReturn,
  assignReturn,
  fetchAdminReturns,
  fetchReturnsStaff,
  paystackLink,
  RETURN_REASONS,
  RETURN_STATUS_LABEL,
  returnStepProblem,
  type AdminReturn,
  type AdvanceData,
  type ReturnScope,
  type ReturnStatus,
} from '../../api/returns'
import { formatNaira } from '../../lib/format'
import { ListSkeleton } from '../../components/Skeleton'

const TABS: { value: ReturnScope; label: string }[] = [
  { value: 'action', label: 'Needs action' },
  { value: 'progress', label: 'On the road' },
  { value: 'done', label: 'Done' },
  { value: 'all', label: 'All' },
]

const input = 'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-brand'

const hoursSince = (iso: string) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 3_600_000))

// Admin, then Returns: the returns desk. Each return is handled by one assigned staff member and moves through
// approval, pickup, receipt and then a refund or a replacement. Every step tells the customer by notification and email.
export default function AdminReturns() {
  const { user } = useAuth()
  const { data: profile } = useProfile()
  const role = roleOf(profile)
  const [scope, setScope] = useState<ReturnScope>('action')
  const [mine, setMine] = useState(role === 'returns_staff')
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-returns', scope, mine, user?.id],
    queryFn: () => fetchAdminReturns(scope, mine ? user!.id : null),
    enabled: !!user,
    refetchInterval: 20_000,
  })

  return (
    <div>
      <h1 className="mb-1 text-2xl font-bold">Returns</h1>
      <p className="mb-4 text-sm text-gray-500">
        {role === 'returns_staff' ? 'The returns assigned to you.' : 'Every return has one staff member responsible for it.'} Each step is sent to the customer by notification and email.
      </p>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            onClick={() => setScope(t.value)}
            className={`rounded-full border px-4 py-1.5 text-sm font-medium ${scope === t.value ? 'border-brand bg-brand text-white' : 'border-gray-200 text-gray-600 hover:border-brand'}`}
          >
            {t.label}
          </button>
        ))}
        <label className="ml-auto flex items-center gap-2 text-sm text-gray-600">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only mine
        </label>
      </div>
      {isLoading && <ListSkeleton rows={3} />}
      {error && <p className="text-red-600">Couldn't load returns. {errorMessage(error)}</p>}
      {data?.length === 0 && <p className="py-10 text-center text-gray-400">Nothing here.</p>}
      <ul className="space-y-3">
        {data?.map((r) => (
          <ReturnCard key={r.id} r={r} meId={user?.id ?? ''} role={role} />
        ))}
      </ul>
    </div>
  )
}

function ReturnCard({ r, meId, role }: { r: AdminReturn; meId: string; role: ReturnType<typeof roleOf> }) {
  const queryClient = useQueryClient()
  const managerUp = role === 'owner' || role === 'manager'
  const canAct = managerUp || (role === 'returns_staff' && r.assigned_to === meId)

  const [rider, setRider] = useState({ name: '', phone: '', company: '' })
  const [reason, setReason] = useState('')
  const [amount, setAmount] = useState('')
  const [refundNote, setRefundNote] = useState('')
  const [open, setOpen] = useState(r.status === 'pending')

  const itemsTotal = r.items.reduce((sum, i) => sum + i.quantity * Number(i.unit_price), 0)
  const staff = useQuery({ queryKey: ['returns-staff'], queryFn: fetchReturnsStaff, enabled: managerUp && open, staleTime: 60_000 })

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-returns'] })
    void queryClient.invalidateQueries({ queryKey: ['admin-open-returns'] })
    void queryClient.invalidateQueries({ queryKey: ['admin-team'] })
  }
  const step = useMutation({
    mutationFn: (v: { to: ReturnStatus; note?: string; data?: AdvanceData }) => advanceReturn(r.id, v.to, v.note, v.data),
    onSuccess: () => {
      toast.success('Done. The customer has been told.')
      setReason('')
      refresh()
    },
    onError: (e) => toast.error(returnStepProblem(errorMessage(e))),
  })
  const assign = useMutation({
    mutationFn: (staffId: string) => assignReturn(r.id, staffId),
    onSuccess: () => {
      toast.success('Reassigned. They have been notified.')
      refresh()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  const riderData = (): AdvanceData => ({ rider_name: rider.name.trim(), rider_phone: rider.phone.trim(), company: rider.company.trim() })
  const online = r.orders?.payment_method === 'online'
  const stale = !['completed', 'rejected'].includes(r.status) && hoursSince(r.last_stage_at) >= 48

  return (
    <li className="rounded-xl border border-gray-200 bg-white p-4">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full flex-wrap items-start justify-between gap-2 text-left">
        <span>
          <span className="block font-semibold">
            Order #{r.orders?.order_number} · {r.customer_name ?? 'Customer'}
          </span>
          <span className="text-xs text-gray-500">
            {RETURN_REASONS.find((x) => x.value === r.reason)?.label} · wants {r.wants === 'refund' ? 'a refund' : 'an exchange'} · {r.assignee_name ? `with ${r.assignee_name}` : 'nobody assigned'}
          </span>
        </span>
        <span className="flex items-center gap-2">
          {stale && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">Waiting {hoursSince(r.last_stage_at)}h</span>}
          <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold text-gray-700">{RETURN_STATUS_LABEL[r.status]}</span>
        </span>
      </button>

      {open && (
        <div className="mt-4 space-y-4">
          {r.items.length > 0 && (
            <ul className="text-sm text-gray-600">
              {r.items.map((i) => (
                <li key={i.id}>
                  {i.name} × {i.quantity} ({formatNaira(i.unit_price)})
                </li>
              ))}
            </ul>
          )}
          {r.details && <p className="whitespace-pre-wrap rounded-lg bg-gray-50 p-3 text-sm text-gray-700">{r.details}</p>}
          {r.photos.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {r.photos.map((url) => (
                <a key={url} href={url} target="_blank" rel="noopener noreferrer">
                  <img src={url} alt="Customer photo" className="h-20 w-20 rounded-lg object-cover" />
                </a>
              ))}
            </div>
          )}

          {r.legs.length > 0 && (
            <ul className="space-y-1 text-sm">
              {r.legs.map((l) => (
                <li key={l.id} className={l.status === 'failed' ? 'text-gray-400 line-through' : 'text-gray-700'}>
                  {l.kind === 'pickup' ? 'Pickup' : 'Replacement'} courier: <span className="font-medium">{l.rider_name}</span>
                  {l.rider_phone ? ` · ${l.rider_phone}` : ''}
                  {l.company ? ` · ${l.company}` : ''} ({l.status === 'done' ? 'done' : l.status === 'failed' ? 'changed' : 'on it'})
                </li>
              ))}
            </ul>
          )}

          {online && (r.status === 'received' || r.status === 'refund_due' || r.status === 'completed') && (
            <div className="rounded-lg border border-gray-200 p-3 text-sm">
              <p className="mb-2 font-medium">Payment</p>
              <p className="text-gray-600">
                Paid online · items in this return {formatNaira(itemsTotal)} · delivery fee {formatNaira(Number(r.orders?.delivery_fee ?? 0))} · order total {formatNaira(Number(r.orders?.total ?? 0))}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <a href={paystackLink(r.orders)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white">
                  <ExternalLink size={14} /> Open in Paystack
                </a>
                {r.orders?.payment_reference && (
                  <button
                    type="button"
                    onClick={() => void navigator.clipboard.writeText(r.orders!.payment_reference!).then(() => toast.success('Reference copied'))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-sm hover:border-brand"
                  >
                    <Copy size={14} /> Copy reference
                  </button>
                )}
              </div>
              {!r.orders?.paystack_transaction_id && <p className="mt-2 text-xs text-gray-400">This payment was made before direct links were saved. Paste the reference into Paystack's search.</p>}
              {r.status === 'completed' && r.refund_amount != null && (
                <p className="mt-2 text-gray-600">
                  Refunded {formatNaira(Number(r.refund_amount))}
                  {r.refund_note ? ` · ${r.refund_note}` : ''}
                </p>
              )}
            </div>
          )}
          {!online && r.resolution === 'refund' && r.status !== 'completed' && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">This order was pay-on-delivery, so there is no Paystack payment. Refund the customer yourself (transfer or cash) and record it below.</p>
          )}

          {canAct ? (
            <div className="space-y-2 rounded-lg bg-gray-50 p-3">
              {r.status === 'pending' && (
                <>
                  <textarea className={input} rows={2} maxLength={300} placeholder="Reason, only needed if you reject (the customer is sent it)" value={reason} onChange={(e) => setReason(e.target.value)} />
                  <div className="flex gap-2">
                    <Action label="Approve" busy={step.isPending} onClick={() => step.mutate({ to: 'approved' })} primary />
                    <Action label="Reject" busy={step.isPending} onClick={() => step.mutate({ to: 'rejected', note: reason })} danger />
                  </div>
                </>
              )}
              {(r.status === 'approved' || r.status === 'pickup_assigned' || r.status === 'replacement_assigned' || r.status === 'replacement_out') && (
                <RiderFields rider={rider} setRider={setRider} legend={r.status === 'approved' || r.status === 'pickup_assigned' ? 'Pickup courier' : 'Delivery courier for the replacement'} />
              )}
              {r.status === 'approved' && <Action label="Assign pickup courier" busy={step.isPending} onClick={() => step.mutate({ to: 'pickup_assigned', data: riderData() })} primary />}
              {r.status === 'pickup_assigned' && (
                <div className="flex flex-wrap gap-2">
                  <Action label="Mark picked up" busy={step.isPending} onClick={() => step.mutate({ to: 'picked_up' })} primary />
                  <Action label="Change courier" busy={step.isPending} onClick={() => step.mutate({ to: 'pickup_assigned', data: riderData() })} />
                </div>
              )}
              {r.status === 'picked_up' && <Action label="Mark received at the store" busy={step.isPending} onClick={() => step.mutate({ to: 'received' })} primary />}
              {r.status === 'received' && (
                <div className="space-y-2">
                  <p className="text-sm text-gray-600">Checked the item? The customer asked for {r.wants === 'refund' ? 'a refund' : 'an exchange'}. Choose what happens next.</p>
                  <div className="flex flex-wrap gap-2">
                    <Action label="Refund the customer" busy={step.isPending} onClick={() => step.mutate({ to: 'refund_due' })} primary />
                    <Action label="Send a replacement" busy={step.isPending} onClick={() => step.mutate({ to: 'replacement_assigned' })} />
                  </div>
                </div>
              )}
              {r.status === 'refund_due' && (
                <div className="space-y-2">
                  <p className="text-sm text-gray-600">Refund in Paystack, then record it here. Items in this return come to {formatNaira(itemsTotal)}.</p>
                  <input className={input} inputMode="decimal" placeholder={`Amount refunded (₦), for example ${itemsTotal}`} value={amount} onChange={(e) => setAmount(e.target.value)} />
                  <input className={input} maxLength={200} placeholder="Note, such as the refund reference (optional)" value={refundNote} onChange={(e) => setRefundNote(e.target.value)} />
                  <Action
                    label="Refund sent, complete"
                    busy={step.isPending}
                    onClick={() => step.mutate({ to: 'completed', data: { refund_amount: Number(amount), refund_note: refundNote.trim() } })}
                    primary
                  />
                </div>
              )}
              {r.status === 'replacement_assigned' && <Action label="Dispatch replacement" busy={step.isPending} onClick={() => step.mutate({ to: 'replacement_out', data: riderData() })} primary />}
              {r.status === 'replacement_out' && (
                <div className="flex flex-wrap gap-2">
                  <Action label="Replacement delivered, complete" busy={step.isPending} onClick={() => step.mutate({ to: 'completed' })} primary />
                  <Action label="Change courier" busy={step.isPending} onClick={() => step.mutate({ to: 'replacement_out', data: riderData() })} />
                </div>
              )}
              {(r.status === 'completed' || r.status === 'rejected') && <p className="text-sm text-gray-500">This return is closed.</p>}
            </div>
          ) : (
            <p className="text-xs text-gray-400">Only {r.assignee_name ?? 'the assigned staff member'} or a manager can move this return.</p>
          )}

          {managerUp && !['completed', 'rejected'].includes(r.status) && (
            <label className="flex items-center gap-2 text-sm text-gray-600">
              Handled by
              <select className="rounded-lg border border-gray-200 px-2 py-1.5 text-sm" value={r.assigned_to ?? ''} disabled={assign.isPending} onChange={(e) => e.target.value && assign.mutate(e.target.value)}>
                <option value="">Nobody</option>
                {staff.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name ?? 'Staff'} ({s.staff_role})
                  </option>
                ))}
              </select>
            </label>
          )}

          <ol className="space-y-1 border-t border-gray-100 pt-3 text-xs text-gray-500">
            {r.events.map((e) => (
              <li key={e.id}>
                {new Date(e.created_at).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' })} · {e.stage === 'assigned' ? 'Reassigned' : (RETURN_STATUS_LABEL[e.stage as ReturnStatus] ?? e.stage)}
              </li>
            ))}
          </ol>
        </div>
      )}
    </li>
  )
}

function Action({ label, onClick, busy, primary, danger }: { label: string; onClick: () => void; busy: boolean; primary?: boolean; danger?: boolean }) {
  const style = primary ? 'bg-brand text-white' : danger ? 'border border-red-200 text-red-600' : 'border border-gray-300 text-gray-700'
  return (
    <button type="button" disabled={busy} onClick={onClick} className={`rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60 ${style}`}>
      {label}
    </button>
  )
}

function RiderFields({ rider, setRider, legend }: { rider: { name: string; phone: string; company: string }; setRider: (r: { name: string; phone: string; company: string }) => void; legend: string }) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{legend}</p>
      <div className="grid gap-2 sm:grid-cols-3">
        <input className={input} placeholder="Courier name" value={rider.name} onChange={(e) => setRider({ ...rider, name: e.target.value })} />
        <input className={input} placeholder="Phone" value={rider.phone} onChange={(e) => setRider({ ...rider, phone: e.target.value })} />
        <input className={input} placeholder="Company (optional)" value={rider.company} onChange={(e) => setRider({ ...rider, company: e.target.value })} />
      </div>
    </div>
  )
}
