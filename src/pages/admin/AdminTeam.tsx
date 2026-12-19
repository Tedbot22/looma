import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { errorMessage } from '../../api/db'
import {
  assignChatTo,
  fetchChatFeedback,
  fetchFeedbackOverview,
  fetchMissedChats,
  fetchOpenTasks,
  fetchTeam,
  type TeamMember,
} from '../../api/adminOps'
import { assignReturn, RETURN_STATUS_LABEL, type ReturnStatus } from '../../api/returns'
import { ListSkeleton } from '../../components/Skeleton'

const iso = (d: Date) => d.toISOString().slice(0, 10)
const daysAgo = (n: number) => iso(new Date(Date.now() - n * 86_400_000))

const ROLE_NAME: Record<string, string> = {
  customer_service: 'Customer service',
  returns_staff: 'Returns and refunds',
  manager: 'Manager',
  owner: 'Owner',
}
const mins = (m: number | null) => (m === null ? '—' : m < 60 ? `${m} min` : `${(m / 60).toFixed(1)} h`)
const hrs = (h: number | null) => (h === null ? '—' : `${h} h`)
const ago = (iso: string) => {
  const h = Math.round((Date.now() - new Date(iso).getTime()) / 3_600_000)
  return h < 1 ? 'under an hour' : h < 48 ? `${h} h` : `${Math.round(h / 24)} days`
}

// Admin, then Team (owner and managers): how each person is handling the work given to them, what is open right
// now, and a way to hand a chat or a return to someone else.
export default function AdminTeam() {
  const queryClient = useQueryClient()
  const [days, setDays] = useState(30)
  const from = daysAgo(days)
  const to = iso(new Date())
  const team = useQuery({ queryKey: ['admin-team', from, to], queryFn: () => fetchTeam(from, to), refetchInterval: 30_000 })
  const missed = useQuery({ queryKey: ['admin-missed', from, to], queryFn: () => fetchMissedChats(from, to), refetchInterval: 30_000 })
  const feedback = useQuery({ queryKey: ['admin-feedback', from, to], queryFn: () => fetchChatFeedback(from, to), refetchInterval: 60_000 })
  const overview = useQuery({
    queryKey: ['admin-feedback-overview', from, to],
    queryFn: () => fetchFeedbackOverview(from, to),
    refetchInterval: 60_000,
  })
  const tasks = useQuery({ queryKey: ['admin-tasks'], queryFn: fetchOpenTasks, refetchInterval: 30_000 })

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-tasks'] })
    void queryClient.invalidateQueries({ queryKey: ['admin-team'] })
  }
  const handChat = useMutation({
    mutationFn: (v: { id: string; to: string }) => assignChatTo(v.id, v.to),
    onSuccess: () => {
      toast.success('Chat reassigned')
      refresh()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const handReturn = useMutation({
    mutationFn: (v: { id: string; to: string }) => assignReturn(v.id, v.to),
    onSuccess: () => {
      toast.success('Return reassigned')
      refresh()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  const staff = team.data?.staff ?? []
  const nameOf = (id: string | null) => staff.find((s) => s.id === id)?.name ?? (id ? 'Staff member' : 'Nobody')
  const agents = staff.filter((s) => s.role === 'customer_service' || s.role === 'manager')
  const returners = staff.filter((s) => s.role === 'returns_staff' || s.role === 'manager')

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Team</h1>
          <p className="text-sm text-gray-500">
            How each person handles what is assigned to them. Times run from when the task was handed over.
          </p>
        </div>
        <div className="flex gap-2">
          {[7, 30, 90].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setDays(n)}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium ${days === n ? 'border-brand bg-brand text-white' : 'border-gray-200 text-gray-600 hover:border-brand'}`}
            >
              Last {n} days
            </button>
          ))}
        </div>
      </div>

      {team.isLoading && <ListSkeleton rows={3} />}
      {team.error && <p className="text-red-600">Couldn't load the team report. {errorMessage(team.error)}</p>}

      {team.data && (team.data.unassigned.returns > 0 || team.data.unassigned.chats > 0) && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Nobody is handling {team.data.unassigned.returns > 0 && <b>{team.data.unassigned.returns} return(s)</b>}
          {team.data.unassigned.returns > 0 && team.data.unassigned.chats > 0 && ' and '}
          {team.data.unassigned.chats > 0 && <b>{team.data.unassigned.chats} chat(s)</b>}. Assign them below, or add staff with the matching
          role under Staff.
        </div>
      )}

      {missed.data && (missed.data.to_assistant > 0 || missed.data.closed_no_reply > 0) && (
        <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-600">
          In this period: <b>{missed.data.to_assistant}</b> chat(s) went back to the virtual assistant because no agent answered in time,
          and <b>{missed.data.closed_no_reply}</b> were closed because the customer stopped replying.
        </p>
      )}

      <section>
        <h2 className="mb-3 font-semibold">People</h2>
        {staff.length === 0 && !team.isLoading && (
          <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-400">
            No customer service, returns or manager staff yet. Add them under Staff.
          </p>
        )}
        <div className="grid gap-3 md:grid-cols-2">
          {staff.map((m) => (
            <Card key={m.id} m={m} missed={missed.data?.missed[m.id] ?? 0} feedback={feedback.data?.[m.id]} />
          ))}
        </div>
      </section>

      <FeedbackSection data={overview.data} loading={overview.isLoading} error={overview.error} />

      <section>
        <h2 className="mb-3 font-semibold">Open returns</h2>
        {tasks.data?.returns.length === 0 && (
          <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-400">No open returns.</p>
        )}
        <ul className="space-y-2">
          {tasks.data?.returns.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm"
            >
              <span>
                <span className="font-medium">Order #{r.order_number}</span> · {r.customer ?? 'Customer'} ·{' '}
                {RETURN_STATUS_LABEL[r.status as ReturnStatus] ?? r.status}
                <span className="ml-2 text-xs text-gray-400">for {ago(r.since)}</span>
              </span>
              <Picker
                value={r.assigned_to}
                options={returners}
                onPick={(to) => handReturn.mutate({ id: r.id, to })}
                label={nameOf(r.assigned_to)}
              />
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-3 font-semibold">Open chats</h2>
        {tasks.data?.chats.length === 0 && (
          <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-400">No chats waiting for a person.</p>
        )}
        <ul className="space-y-2">
          {tasks.data?.chats.map((c) => (
            <li
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm"
            >
              <span className="min-w-0">
                <span className="font-medium">{c.customer ?? 'Customer'}</span>
                <span className="ml-2 text-xs text-gray-400">last message {ago(c.since)} ago</span>
                {c.summary && <span className="block truncate text-xs text-gray-500">{c.summary}</span>}
              </span>
              <Picker value={c.agent_id} options={agents} onPick={(to) => handChat.mutate({ id: c.id, to })} label={nameOf(c.agent_id)} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

function Picker({
  value,
  options,
  onPick,
  label,
}: {
  value: string | null
  options: TeamMember[]
  onPick: (id: string) => void
  label: string
}) {
  return (
    <label className="flex items-center gap-2 text-xs text-gray-500">
      With
      <select
        value={value ?? ''}
        onChange={(e) => e.target.value && onPick(e.target.value)}
        className="rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-800"
        aria-label={`Handled by ${label}`}
      >
        <option value="">Nobody</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  )
}

function Stat({ label, value, warn }: { label: string; value: string | number; warn?: boolean }) {
  return (
    <div>
      <p className="text-[11px] text-gray-500">{label}</p>
      <p className={`text-sm font-semibold ${warn ? 'text-red-600' : ''}`}>{value}</p>
    </div>
  )
}

function Card({
  m,
  missed,
  feedback,
}: {
  m: TeamMember
  missed: number
  feedback?: { answered: number; satisfied: number; resolved: number }
}) {
  const chats = m.role === 'customer_service' || m.role === 'manager' || m.role === 'owner'
  const returns = m.role === 'returns_staff' || m.role === 'manager'
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <p className="font-semibold">{m.name}</p>
          <p className="text-xs text-gray-500">{ROLE_NAME[m.role] ?? m.role}</p>
        </div>
        {m.role === 'customer_service' && (
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${m.online ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}
          >
            {m.online ? 'Online' : 'Offline'}
          </span>
        )}
      </div>
      {chats && (
        <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
          <Stat label="Chats open" value={m.chats_open} />
          <Stat label="Chats closed" value={m.chats_resolved} />
          <Stat label="First reply" value={mins(m.chat_first_reply_min)} />
          <Stat label="Messages" value={m.messages_sent} />
          <Stat label="Missed (timed out)" value={missed} warn={missed > 0} />
          <Stat
            label="Satisfied"
            value={
              feedback && feedback.answered > 0
                ? `${Math.round((feedback.satisfied / feedback.answered) * 100)}% (${feedback.answered})`
                : '—'
            }
          />
          <Stat
            label="Resolved"
            value={feedback && feedback.answered > 0 ? `${Math.round((feedback.resolved / feedback.answered) * 100)}%` : '—'}
          />
        </div>
      )}
      {returns && (
        <div className="grid grid-cols-4 gap-2">
          <Stat label="Returns open" value={m.returns_open} />
          <Stat label="Stuck 48h+" value={m.returns_stuck} warn={m.returns_stuck > 0} />
          <Stat label="Closed" value={m.returns_closed} />
          <Stat label="To finish" value={hrs(m.return_hours_to_finish)} />
          <Stat label="First decision" value={mins(m.return_first_decision_min)} />
        </div>
      )}
    </div>
  )
}

const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : '—')

// What customers said in the survey after their conversations ended.
function FeedbackSection({
  data,
  loading,
  error,
}: {
  data?: import('../../api/adminOps').FeedbackOverview
  loading: boolean
  error: unknown
}) {
  if (loading) return null
  if (error || !data) return <p className="text-sm text-red-600">Couldn't load customer feedback.</p>
  const t = data.totals
  return (
    <section>
      <h2 className="mb-3 font-semibold">Customer feedback</h2>
      <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Surveys answered" value={`${t.answered} of ${data.ended}`} />
        <Stat label="Satisfied" value={pct(t.satisfied, t.answered)} />
        <Stat label="Issue resolved" value={pct(t.resolved, t.answered)} />
        <Stat
          label="Assistant / agent satisfied"
          value={`${pct(t.assistant_satisfied, t.assistant_answered)} / ${pct(t.agent_satisfied, t.agent_answered)}`}
        />
      </div>
      {data.recent.length === 0 ? (
        <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-400">No survey answers in this period yet.</p>
      ) : (
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
          {data.recent.map((r, i) => (
            <li key={i} className="px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-semibold ${r.satisfied ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}
                >
                  {r.satisfied ? 'Satisfied' : 'Not satisfied'}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-semibold ${r.resolved ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-800'}`}
                >
                  {r.resolved ? 'Resolved' : 'Not resolved'}
                </span>
                <span className="text-xs text-gray-500">
                  {r.customer ?? 'Customer'} · {r.handled_by === 'agent' ? `with ${r.agent ?? 'an agent'}` : 'with the assistant'} ·{' '}
                  {new Date(r.created_at).toLocaleDateString('en-NG', { dateStyle: 'medium' })}
                </span>
              </div>
              {r.comment && <p className="mt-1 text-gray-700">{r.comment}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
