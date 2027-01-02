import { Check, X } from 'lucide-react'
import type { ReturnEvent, ReturnRequest } from '../api/returns'

interface Step {
  stage: string
  label: string
}

const COMMON: Step[] = [
  { stage: 'pending', label: 'Return requested' },
  { stage: 'approved', label: 'Approved' },
  { stage: 'pickup_assigned', label: 'Pickup arranged' },
  { stage: 'picked_up', label: 'Item collected' },
  { stage: 'received', label: 'Item received and checked' },
]
const REFUND: Step[] = [
  { stage: 'refund_due', label: 'Refund on the way' },
  { stage: 'completed', label: 'Refund sent' },
]
const EXCHANGE: Step[] = [
  { stage: 'replacement_assigned', label: 'Replacement being prepared' },
  { stage: 'replacement_out', label: 'Replacement on its way' },
  { stage: 'completed', label: 'Exchange complete' },
]

const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' })

// The return and refund journey, shown in the order's Tracking card after the delivery steps.
// What the customer wanted decides the path until the store has checked the item and chosen one.
export default function ReturnTimeline({ request, events }: { request: ReturnRequest; events: ReturnEvent[] }) {
  const latest = new Map<string, ReturnEvent>()
  for (const e of events) if (!e.internal) latest.set(e.stage, e)
  const rejected = request.status === 'rejected'

  const path = (request.resolution ?? request.wants) === 'exchange' ? EXCHANGE : REFUND
  const steps = rejected ? [COMMON[0]] : [...COMMON, ...path]
  let reached = -1
  steps.forEach((s, i) => {
    if (latest.has(s.stage)) reached = i
  })
  const finished = request.status === 'completed'

  return (
    <div>
      <h3 className="mb-3 text-sm font-semibold text-gray-700">Return and refund</h3>
      <ol>
        {steps.map((s, i) => (
          <Row
            key={s.stage}
            label={s.label}
            done={i <= reached}
            current={!finished && !rejected && i === reached}
            event={latest.get(s.stage)}
            detail={s.stage === 'pickup_assigned' || s.stage === 'replacement_out' ? riderLine(latest.get(s.stage)?.note) : undefined}
            last={!rejected && i === steps.length - 1}
          />
        ))}
        {rejected && <Row label="Not approved" done failed event={latest.get('rejected')} last />}
      </ol>
    </div>
  )
}

const riderLine = (note: string | null | undefined) => (note ? `Courier: ${note}` : undefined)

function Row({ label, done, current, failed, event, detail, last }: { label: string; done: boolean; current?: boolean; failed?: boolean; event?: ReturnEvent; detail?: string; last?: boolean }) {
  const dot = failed ? 'bg-red-600 text-white' : done ? 'bg-brand text-white' : 'border-2 border-gray-200 bg-white text-transparent'
  return (
    <li className="flex gap-3">
      <div className="flex flex-col items-center">
        <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${dot} ${current ? 'ring-4 ring-gray-200' : ''}`}>
          {failed ? <X size={14} /> : <Check size={14} />}
        </span>
        {!last && <span className={`w-0.5 flex-1 ${done && !failed ? 'bg-brand' : 'bg-gray-200'}`} />}
      </div>
      <div className="pb-5">
        <p className={`text-sm font-medium ${done ? 'text-gray-900' : 'text-gray-400'}`}>{label}</p>
        {event && <p className="text-xs text-gray-400">{when(event.created_at)}</p>}
        {event && detail && <p className="mt-0.5 text-xs text-gray-500">{detail}</p>}
      </div>
    </li>
  )
}
