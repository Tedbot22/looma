// Customer care chat. The customer talks to the `support-chat` server function, which knows who they are from
// their login, saves each message, gets the AI's answer, and hands over to the owner when needed.
// The owner reads and closes conversations here too.

import { supabase } from '../lib/supabase'
import type { SupportMessage, SupportSnapshot } from '../lib/support'
import { run, unwrap } from './db'
import { callFunction } from './functions'

const unavailable = (status: number) => `Customer care is unavailable right now (${status}).`
const call = (body: object) => callFunction<SupportSnapshot>('support-chat', body, unavailable)

export const openSupportChat = () => call({ action: 'open' })
export const sendSupportMessage = (message: string) => call({ action: 'send', message })
export const escalateSupportChat = () => call({ action: 'escalate' })

/* ---------------------------- the owner's inbox ---------------------------- */

export interface SupportChat {
  id: string
  status: 'ai' | 'escalated' | 'resolved'
  summary: string | null
  escalation_reason: string | null
  escalated_at: string | null
  last_message_at: string
  orders: { order_number: number } | null
  profiles: { full_name: string | null; phone: string | null } | null
}

// The 100 most recent conversations in one state, most recently active first.
export const fetchSupportChats = (status: SupportChat['status']): Promise<SupportChat[]> =>
  unwrap(
    supabase
      .from('support_conversations')
      .select('id, status, summary, escalation_reason, escalated_at, last_message_at, orders(order_number), profiles(full_name, phone)')
      .eq('status', status)
      .order('last_message_at', { ascending: false })
      .limit(100)
  ) as unknown as Promise<SupportChat[]>

export const resolveSupportChat = (id: string) =>
  run(supabase.from('support_conversations').update({ status: 'resolved', resolved_at: new Date().toISOString() }).eq('id', id))

// One conversation's messages, oldest first (up to 300).
export const fetchSupportMessages = (chatId: string): Promise<SupportMessage[]> =>
  unwrap(
    supabase
      .from('support_messages')
      .select('id, role, content, created_at, sender_name')
      .eq('conversation_id', chatId)
      .order('created_at', { ascending: true })
      .limit(300)
  )

/* ---------------------------- the customer service panel ---------------------------- */

export type ServiceScope = 'waiting' | 'mine' | 'all' | 'closed'

export interface ServiceChat {
  id: string
  user_id: string
  status: 'ai' | 'escalated' | 'resolved'
  summary: string | null
  escalation_reason: string | null
  escalated_at: string | null
  last_message_at: string
  agent_id: string | null
  assigned_at: string | null
  orders: { order_number: number; id?: string } | null
  profiles: { full_name: string | null; phone: string | null } | null
}

const SERVICE_COLUMNS =
  'id, user_id, status, summary, escalation_reason, escalated_at, last_message_at, agent_id, assigned_at, orders(order_number, id), profiles(full_name, phone)'

// Chats for one tab of the panel: waiting (nobody has them), mine, all live ones, or closed.
export async function fetchServiceChats(scope: ServiceScope, meId: string): Promise<ServiceChat[]> {
  let q = supabase.from('support_conversations').select(SERVICE_COLUMNS).limit(100)
  if (scope === 'waiting') q = q.eq('status', 'escalated').is('agent_id', null).order('escalated_at', { ascending: true })
  else if (scope === 'mine') q = q.eq('status', 'escalated').eq('agent_id', meId).order('last_message_at', { ascending: false })
  else if (scope === 'all') q = q.eq('status', 'escalated').order('last_message_at', { ascending: false })
  else q = q.eq('status', 'resolved').order('resolved_at', { ascending: false })
  return unwrap(q) as unknown as Promise<ServiceChat[]>
}

export const claimSupportChat = (id: string) => unwrap<boolean>(supabase.rpc('claim_support_chat', { p_id: id }))
export const releaseSupportChat = (id: string) => run(supabase.rpc('release_support_chat', { p_id: id }))
export const closeSupportChat = (id: string) => run(supabase.rpc('resolve_support_chat', { p_id: id }))
export const sendAgentMessage = (id: string, content: string) => unwrap<string>(supabase.rpc('send_agent_message', { p_id: id, p_content: content }))
export const agentHeartbeat = (available: boolean) => run(supabase.rpc('agent_heartbeat', { p_available: available }))

export const fetchQueueCounts = async (): Promise<{ waiting: number; mine: number }> => {
  const { data } = await supabase.rpc('support_queue_counts')
  const d = (data ?? {}) as { waiting?: number; mine?: number }
  return { waiting: Number(d.waiting ?? 0), mine: Number(d.mine ?? 0) }
}

// Friendly text for the reasons the database refuses an agent action.
export function agentProblem(message: string): string {
  if (message.includes('NOT_YOUR_CHAT')) return 'This chat belongs to another agent. Take it first.'
  if (message.includes('CHAT_CLOSED')) return 'This chat has been closed.'
  if (message.includes('NOT_ALLOWED')) return "You don't have access to customer chats."
  return message
}
