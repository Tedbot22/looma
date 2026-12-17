import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, CheckCircle2, MessageCircle, Phone, Send, UserCheck, UserMinus } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../context/AuthContext'
import { useProfile } from '../../hooks/useProfile'
import { roleOf } from '../../lib/roles'
import { whatsappDigits } from '../../lib/support'
import {
  agentHeartbeat,
  agentProblem,
  claimSupportChat,
  closeSupportChat,
  fetchQueueCounts,
  fetchServiceChats,
  fetchSupportMessages,
  releaseSupportChat,
  sendAgentMessage,
  type ServiceChat,
  type ServiceScope,
} from '../../api/support'
import { errorMessage } from '../../api/db'

const TABS: { value: ServiceScope; label: string }[] = [
  { value: 'waiting', label: 'Waiting' },
  { value: 'mine', label: 'Mine' },
  { value: 'all', label: 'All live' },
  { value: 'closed', label: 'Closed' },
]

const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000))
  return m < 1 ? 'just now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`
}

// Admin, then Customer service: the agent's desk. Chats the virtual assistant handed over land here, either already
// assigned to the agent with the fewest open chats or waiting in "Waiting" for any agent to take.
export default function AdminService() {
  const { user } = useAuth()
  const { data: profile } = useProfile()
  const role = roleOf(profile)
  const isAgent = role === 'customer_service'
  const queryClient = useQueryClient()
  const [scope, setScope] = useState<ServiceScope>(isAgent ? 'mine' : 'all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [online, setOnline] = useState(true)

  // "I'm online" tells the system this agent can be given new chats. It lapses by itself 90 seconds after the panel closes.
  useEffect(() => {
    if (!isAgent) return
    const beat = () => void agentHeartbeat(online).catch(() => {})
    beat()
    const timer = setInterval(beat, 30_000)
    return () => clearInterval(timer)
  }, [isAgent, online])

  const chats = useQuery({
    queryKey: ['service-chats', scope, user?.id],
    queryFn: () => fetchServiceChats(scope, user!.id),
    enabled: !!user,
    refetchInterval: 5000,
  })
  const counts = useQuery({ queryKey: ['service-counts'], queryFn: fetchQueueCounts, refetchInterval: 15_000 })
  const selected = chats.data?.find((c) => c.id === selectedId) ?? null

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Customer service</h1>
        {isAgent && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={online} onChange={(e) => setOnline(e.target.checked)} />
            <span className={online ? 'font-medium text-green-700' : 'text-gray-500'}>{online ? "I'm online, send me chats" : "I'm away"}</span>
          </label>
        )}
      </div>

      <div className="mb-3 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            onClick={() => {
              setScope(t.value)
              setSelectedId(null)
            }}
            className={`flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm font-medium ${scope === t.value ? 'border-brand bg-brand text-white' : 'border-gray-200 text-gray-600 hover:border-brand'}`}
          >
            {t.label}
            {t.value === 'waiting' && (counts.data?.waiting ?? 0) > 0 && <span className="rounded-full bg-red-500 px-1.5 text-xs text-white">{counts.data?.waiting}</span>}
            {t.value === 'mine' && (counts.data?.mine ?? 0) > 0 && <span className="rounded-full bg-amber-400 px-1.5 text-xs text-gray-900">{counts.data?.mine}</span>}
          </button>
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-[20rem_1fr]">
        <ul className={`space-y-2 ${selected ? 'hidden md:block' : ''}`}>
          {chats.isLoading && <li className="text-sm text-gray-400">Loading…</li>}
          {chats.data?.length === 0 && <li className="rounded-xl border border-gray-200 bg-white p-6 text-center text-sm text-gray-400">Nothing here.</li>}
          {chats.data?.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => setSelectedId(c.id)}
                className={`w-full rounded-xl border p-3 text-left ${selectedId === c.id ? 'border-brand bg-brand/5' : 'border-gray-200 bg-white hover:border-brand'}`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold">{c.profiles?.full_name ?? 'Customer'}</span>
                  <span className="shrink-0 text-xs text-gray-400">{ago(c.last_message_at)}</span>
                </span>
                <span className="mt-0.5 line-clamp-2 text-xs text-gray-500">{c.summary ?? 'No summary'}</span>
                {c.orders && <span className="mt-1 inline-block rounded bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-600">Order #{c.orders.order_number}</span>}
              </button>
            </li>
          ))}
        </ul>

        <div className={selected ? '' : 'hidden md:block'}>
          {selected ? (
            <Conversation
              key={selected.id}
              chat={selected}
              meId={user!.id}
              canSteal={role === 'owner' || role === 'manager'}
              onBack={() => setSelectedId(null)}
              onChanged={() => {
                void queryClient.invalidateQueries({ queryKey: ['service-chats'] })
                void queryClient.invalidateQueries({ queryKey: ['service-counts'] })
              }}
            />
          ) : (
            <div className="hidden h-64 items-center justify-center rounded-xl border border-dashed border-gray-300 text-sm text-gray-400 md:flex">
              <MessageCircle size={18} className="mr-2" /> Choose a chat
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function Conversation({ chat, meId, canSteal, onBack, onChanged }: { chat: ServiceChat; meId: string; canSteal: boolean; onBack: () => void; onChanged: () => void }) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState('')
  const bottom = useRef<HTMLDivElement>(null)
  const mine = chat.agent_id === meId
  const live = chat.status === 'escalated'
  const canWrite = live && (mine || canSteal)

  const messages = useQuery({
    queryKey: ['service-messages', chat.id],
    queryFn: () => fetchSupportMessages(chat.id),
    refetchInterval: live ? 3000 : false,
  })
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' })
  }, [messages.data?.length])

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['service-messages', chat.id] })
    onChanged()
  }
  const fail = (e: unknown) => toast.error(agentProblem(errorMessage(e)))

  const send = useMutation({ mutationFn: () => sendAgentMessage(chat.id, draft.trim()), onSuccess: () => { setDraft(''); refresh() }, onError: fail })
  const claim = useMutation({
    mutationFn: () => claimSupportChat(chat.id),
    onSuccess: (ok) => (ok ? refresh() : toast.error('Another agent is already handling this chat.')),
    onError: fail,
  })
  const release = useMutation({ mutationFn: () => releaseSupportChat(chat.id), onSuccess: refresh, onError: fail })
  const close = useMutation({ mutationFn: () => closeSupportChat(chat.id), onSuccess: () => { toast.success('Chat closed'); refresh(); onBack() }, onError: fail })

  const phone = chat.profiles?.phone

  return (
    <div className="flex h-[70vh] flex-col overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
        <div className="flex items-center gap-2">
          <button type="button" onClick={onBack} aria-label="Back to the list" className="rounded-full p-1 hover:bg-gray-100 md:hidden">
            <ArrowLeft size={18} />
          </button>
          <div>
            <p className="font-semibold">{chat.profiles?.full_name ?? 'Customer'}</p>
            <p className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
              {phone && (
                <a href={`https://wa.me/${whatsappDigits(phone)}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 hover:text-brand">
                  <Phone size={12} /> {phone}
                </a>
              )}
              {chat.orders && <span>Order #{chat.orders.order_number}</span>}
              {live && <span>{chat.agent_id ? (mine ? 'Yours' : 'With another agent') : 'Waiting for an agent'}</span>}
            </p>
          </div>
        </div>
        {live && (
          <div className="flex flex-wrap gap-2">
            {!mine && (
              <button type="button" disabled={claim.isPending} onClick={() => claim.mutate()} className="flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60">
                <UserCheck size={15} /> {chat.agent_id ? 'Take over' : 'Take this chat'}
              </button>
            )}
            {mine && (
              <button type="button" disabled={release.isPending} onClick={() => release.mutate()} className="flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-sm hover:border-brand">
                <UserMinus size={15} /> Release
              </button>
            )}
            {(mine || canSteal) && (
              <button type="button" disabled={close.isPending} onClick={() => window.confirm('Close this chat? The customer will be told it is closed.') && close.mutate()} className="flex items-center gap-1.5 rounded-lg border border-green-300 px-3 py-1.5 text-sm text-green-700 hover:bg-green-50">
                <CheckCircle2 size={15} /> Close chat
              </button>
            )}
          </div>
        )}
      </div>

      {chat.summary && (
        <p className="border-b border-amber-100 bg-amber-50 px-4 py-2 text-xs text-amber-900">
          <span className="font-semibold">Summary: </span>
          {chat.summary}
        </p>
      )}

      <div className="flex-1 space-y-2 overflow-y-auto bg-gray-50 p-4">
        {messages.data?.map((m) => {
          const customer = m.role === 'user'
          return (
            <div key={m.id} className={`flex ${customer ? 'justify-start' : 'justify-end'}`}>
              <div className="max-w-[80%]">
                <p className={`mb-0.5 text-[11px] text-gray-400 ${customer ? '' : 'text-right'}`}>
                  {customer ? (chat.profiles?.full_name ?? 'Customer') : m.role === 'agent' ? (m.sender_name ?? 'Agent') : 'Virtual assistant'} · {new Date(m.created_at).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' })}
                </p>
                <p className={`whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm ${customer ? 'rounded-bl-sm border border-gray-200 bg-white' : m.role === 'agent' ? 'rounded-br-sm bg-brand text-white' : 'rounded-br-sm border border-gray-200 bg-gray-100 text-gray-600'}`}>
                  {m.content}
                </p>
              </div>
            </div>
          )
        })}
        <div ref={bottom} />
      </div>

      {canWrite ? (
        <div className="flex items-end gap-2 border-t border-gray-100 p-3">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (draft.trim() && !send.isPending) send.mutate()
              }
            }}
            rows={2}
            maxLength={1000}
            placeholder="Type your reply (Enter to send)"
            className="max-h-32 min-h-10 flex-1 resize-none rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-brand"
          />
          <button type="button" disabled={!draft.trim() || send.isPending} onClick={() => send.mutate()} aria-label="Send" className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand text-white disabled:opacity-40">
            <Send size={18} />
          </button>
        </div>
      ) : (
        <p className="border-t border-gray-100 px-4 py-3 text-center text-xs text-gray-500">
          {live ? 'Take this chat to reply.' : 'This chat is closed.'}{' '}
          {chat.orders?.id && (
            <Link to="/admin/orders" className="text-brand underline">
              Orders
            </Link>
          )}
        </p>
      )}
    </div>
  )
}
