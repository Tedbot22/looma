// Admin: reports, inventory, exports, campaigns and staff roles. All of them are worked out in the database.

import { supabase } from '../lib/supabase'
import type { StaffRole } from '../lib/roles'
import { run, unwrap } from './db'

/* ------------------------------ reports ------------------------------ */

export interface ProfitRow {
  key: string
  name: string
  units: number
  revenue: number
  cost: number | null
  has_cost: boolean
}
export interface Reports {
  totals: { orders: number; revenue: number; cost: number; items_without_cost: number }
  profit: ProfitRow[]
  by_category: { category: string; units: number; revenue: number }[]
  riders: { name: string; phone: string; company: string | null; assigned: number; delivered: number; problems: number; avg_minutes: number | null }[]
}
export const fetchReports = (from: string, to: string): Promise<Reports> =>
  unwrap<Reports>(supabase.rpc('admin_reports', { p_from: from, p_to: to }))

export interface OrderExportRow {
  order_number: number
  date: string
  customer: string | null
  phone: string
  status: string
  payment_method: string
  payment_status: string
  subtotal: number
  delivery_fee: number
  discount: number
  total: number
  zone: string | null
  items: string | null
}
export const fetchOrderExport = (from: string, to: string): Promise<OrderExportRow[]> =>
  unwrap<OrderExportRow[]>(supabase.rpc('admin_export_orders', { p_from: from, p_to: to }))

/* ------------------------------ inventory ------------------------------ */

export interface Inventory {
  threshold: number
  low_stock: { product_id: string; name: string; color: string | null; size: string | null; stock: number }[]
  sold_this_week: number
  in_stock_items: number
  sold_archive: { id: string; name: string; price: number; image: string | null; sold_out_at: string }[]
}
export const fetchInventory = (): Promise<Inventory> => unwrap<Inventory>(supabase.rpc('admin_inventory'))

/* ------------------------------ growth ------------------------------ */

export type Segment = 'all' | 'new' | 'repeat' | 'vip' | 'cart' | 'inactive'
export const SEGMENTS: { value: Segment; label: string; hint: string }[] = [
  { value: 'all', label: 'Everyone', hint: 'All customers' },
  { value: 'new', label: 'New, no orders yet', hint: 'Signed up but never bought' },
  { value: 'repeat', label: 'Repeat buyers', hint: '2 or more delivered orders' },
  { value: 'vip', label: 'Top spenders', hint: 'Spent at least the VIP amount (default ₦50,000)' },
  { value: 'cart', label: 'Left items in cart', hint: 'Cart untouched for 2+ hours, no order since' },
  { value: 'inactive', label: 'Gone quiet', hint: 'Nothing for 14+ days' },
]
export const fetchSegmentCounts = (): Promise<Record<Segment, number>> => unwrap(supabase.rpc('admin_segment_counts'))

export interface Campaign {
  id: string
  title: string
  body: string
  url: string
  segment: Segment
  send_email: boolean
  recipients: number
  created_at: string
}
export const fetchCampaigns = (): Promise<Campaign[]> => unwrap(supabase.rpc('admin_campaigns'))
export const sendCampaign = (input: { title: string; body: string; url: string; segment: Segment; email: boolean }): Promise<number> =>
  unwrap<number>(supabase.rpc('send_campaign', { p_title: input.title, p_body: input.body, p_url: input.url, p_segment: input.segment, p_email: input.email }))

/* ------------------------------ staff ------------------------------ */

export interface StaffMember {
  id: string
  full_name: string | null
  email: string
  staff_role: StaffRole
}
export const fetchStaff = (): Promise<StaffMember[]> => unwrap(supabase.rpc('admin_staff_list'))
export const setStaffRole = (email: string, role: StaffRole | null) => run(supabase.rpc('set_staff_role', { p_email: email, p_role: role }))

/* ------------------------------ team performance ------------------------------ */

export interface TeamMember {
  id: string
  name: string
  role: StaffRole
  online: boolean | null
  chats_open: number
  chats_resolved: number
  chat_first_reply_min: number | null
  messages_sent: number
  returns_open: number
  returns_stuck: number
  returns_closed: number
  return_hours_to_finish: number | null
  return_first_decision_min: number | null
}
export interface TeamReport {
  unassigned: { returns: number; chats: number }
  staff: TeamMember[]
}
export const fetchTeam = (from: string, to: string): Promise<TeamReport> => unwrap<TeamReport>(supabase.rpc('admin_team_performance', { p_from: from, p_to: to }))

export interface OpenTasks {
  returns: { id: string; order_number: number; status: string; assigned_to: string | null; since: string; customer: string | null }[]
  chats: { id: string; agent_id: string | null; since: string; customer: string | null; summary: string | null }[]
}
export const fetchOpenTasks = (): Promise<OpenTasks> => unwrap<OpenTasks>(supabase.rpc('admin_open_tasks'))
export const assignChatTo = (chatId: string, agentId: string) => run(supabase.rpc('assign_support_chat', { p_id: chatId, p_agent: agentId }))

export interface MissedChats {
  missed: Record<string, number> // agent id -> chats that moved on because they did not answer in time
  to_assistant: number // chats nobody answered, sent back to the virtual assistant
  closed_no_reply: number // chats closed because the customer went quiet
}
export const fetchMissedChats = (from: string, to: string): Promise<MissedChats> => unwrap<MissedChats>(supabase.rpc('admin_missed_chats', { p_from: from, p_to: to }))

export type ChatFeedback = Record<string, { answered: number; satisfied: number; resolved: number }>
export const fetchChatFeedback = (from: string, to: string): Promise<ChatFeedback> => unwrap<ChatFeedback>(supabase.rpc('admin_chat_feedback', { p_from: from, p_to: to }))

export interface FeedbackOverview {
  totals: { answered: number; satisfied: number; resolved: number; agent_answered: number; agent_satisfied: number; assistant_answered: number; assistant_satisfied: number }
  ended: number // conversations that ended in the period (so the response rate can be shown)
  recent: { created_at: string; satisfied: boolean; resolved: boolean; comment: string | null; handled_by: 'agent' | 'assistant'; customer: string | null; agent: string | null }[]
}
export const fetchFeedbackOverview = (from: string, to: string): Promise<FeedbackOverview> => unwrap<FeedbackOverview>(supabase.rpc('admin_feedback_overview', { p_from: from, p_to: to }))
