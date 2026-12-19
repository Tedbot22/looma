// Customer care chat. The customer talks to the `support-chat` server function, which knows who they are from
// their login, saves each message, gets the AI's answer, and hands over to the owner when needed.
// The owner reads and closes conversations here too.

import { supabase } from '../lib/supabase'
import type { ResumeSnapshot, SupportMessage, SupportSnapshot } from '../lib/support'
import { run, unwrap } from './db'
import { callFunction } from './functions'

const unavailable = (status: number) => `Customer care is unavailable right now (${status}).`
const call = (body: object) => callFunction<SupportSnapshot>('support-chat', body, unavailable)

// Starts a conversation (or continues the open one). Only called when the customer asks to start one.
export const openSupportChat = () => call({ action: 'open' })
export const startSupportChat = openSupportChat
// Continues the open conversation if there is one. Never starts one, so a conversation that has ended stays ended.
export const resumeSupportChat = () => callFunction<ResumeSnapshot>('support-chat', { action: 'resume' }, unavailable)
// One of the customer's own conversations, whatever its state (used while it is on screen).
export const getSupportChat = (conversationId: string) => call({ action: 'get', conversation_id: conversationId })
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

/* ---------------------------- the customer's own conversations ---------------------------- */

export interface MyChat {
  id: string
  status: 'ai' | 'escalated' | 'resolved'
  last_message_at: string
  title: string // who they were talking to: the agent's name, or the virtual assistant
  preview: string // the last message
  hadAgent: boolean
}

// The customer's recent conversations (newest first), each with its last message. They can read their own chats
// directly: the database only returns rows that belong to them.
export async function fetchMyChats(): Promise<MyChat[]> {
  const chats = await unwrap<{ id: string; status: MyChat['status']; last_message_at: string }[]>(
    supabase.from('support_conversations').select('id, status, last_message_at').order('last_message_at', { ascending: false }).limit(15)
  )
  if (chats.length === 0) return []
  const msgs = await unwrap<{ conversation_id: string; role: string; content: string; sender_name: string | null; created_at: string }[]>(
    supabase
      .from('support_messages')
      .select('conversation_id, role, content, sender_name, created_at')
      .in('conversation_id', chats.map((c) => c.id))
      .order('created_at', { ascending: false })
      .limit(300)
  )
  return chats.map((c) => {
    const mine = msgs.filter((m) => m.conversation_id === c.id)
    const agentMsg = mine.find((m) => m.role === 'agent')
    return {
      ...c,
      title: agentMsg ? (agentMsg.sender_name ?? 'Customer care') : 'Virtual assistant',
      preview: mine[0]?.content ?? 'New conversation',
      hadAgent: !!agentMsg,
    }
  })
}

// An old conversation, read-only.
export const fetchMyChatMessages = (conversationId: string): Promise<SupportMessage[]> =>
  unwrap(
    supabase
      .from('support_messages')
      .select('id, role, content, created_at, sender_name')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true })
      .limit(300)
  )

export async function hasAnsweredSurvey(conversationId: string): Promise<boolean> {
  const rows = await unwrap<{ conversation_id: string }[]>(supabase.from('support_feedback').select('conversation_id').eq('conversation_id', conversationId))
  return rows.length > 0
}

export const submitSurvey = (conversationId: string, satisfied: boolean, resolved: boolean, comment: string) =>
  run(supabase.rpc('submit_support_feedback', { p_conversation: conversationId, p_satisfied: satisfied, p_resolved: resolved, p_comment: comment }))

/* ---------------------------- guided help ---------------------------- */

export const closeMySupportChat = (conversationId: string) => run(supabase.rpc('close_my_support_chat', { p_id: conversationId }))

// Saves menu choices and answers in the customer's open chat, so the assistant and any agent can see them.
export const addGuidedMessages = (conversationId: string, messages: { role: 'user' | 'assistant'; content: string }[]) =>
  run(supabase.rpc('add_guided_messages', { p_id: conversationId, p_messages: messages }))

export interface HelpOrder {
  id: string
  order_number: number
  status: 'pending_payment' | 'placed' | 'confirmed' | 'out_for_delivery' | 'delivered' | 'cancelled'
  payment_method: 'online' | 'on_delivery'
  payment_status: 'pending' | 'paid' | 'failed' | 'refund_pending' | 'refunded' | 'refund_failed'
  total: number
  delivery_fee: number
  created_at: string
  expires_at: string | null
  items: string[] // names of what was ordered
}

// The customer's latest orders, for the assistant's "which order is this about?" step.
export async function fetchHelpOrders(): Promise<HelpOrder[]> {
  const orders = await unwrap<Omit<HelpOrder, 'items'>[]>(
    supabase
      .from('orders')
      .select('id, order_number, status, payment_method, payment_status, total, delivery_fee, created_at, expires_at')
      .order('created_at', { ascending: false })
      .limit(5)
  )
  if (orders.length === 0) return []
  const items = await unwrap<{ order_id: string; name: string }[]>(
    supabase.from('order_items').select('order_id, name').in('order_id', orders.map((o) => o.id))
  )
  return orders.map((o) => ({ ...o, items: items.filter((i) => i.order_id === o.id).map((i) => i.name) }))
}
