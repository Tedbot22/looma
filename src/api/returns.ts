// Returns and refund requests (customer side and admin side), and "Buy again" on past orders.

import { supabase } from '../lib/supabase'
import type { ProductWithVariants } from '../lib/types'
import type { PendingMedia } from '../lib/reviewMedia'
import { errorMessage, run, unwrap } from './db'
import { uploadReviewMedia } from './storage'

export type ReturnReason = 'wrong_item' | 'damaged' | 'not_as_described' | 'wrong_size' | 'changed_mind' | 'other'
export type ReturnStatus =
  | 'pending'
  | 'approved'
  | 'pickup_assigned'
  | 'picked_up'
  | 'received'
  | 'refund_due'
  | 'replacement_assigned'
  | 'replacement_out'
  | 'completed'
  | 'rejected'

export const isOpenReturn = (s: ReturnStatus) => s !== 'completed' && s !== 'rejected'

export const RETURN_REASONS: { value: ReturnReason; label: string }[] = [
  { value: 'wrong_item', label: 'I received the wrong item' },
  { value: 'damaged', label: 'It arrived damaged or has a flaw' },
  { value: 'not_as_described', label: 'Not as described or pictured' },
  { value: 'wrong_size', label: "It doesn't fit" },
  { value: 'changed_mind', label: 'I changed my mind' },
  { value: 'other', label: 'Something else' },
]

// What the customer sees for each step.
export const RETURN_STATUS_LABEL: Record<ReturnStatus, string> = {
  pending: 'Request received',
  approved: 'Approved',
  pickup_assigned: 'Pickup arranged',
  picked_up: 'Item collected',
  received: 'Item received',
  refund_due: 'Refund on the way',
  replacement_assigned: 'Replacement being prepared',
  replacement_out: 'Replacement on its way',
  completed: 'Completed',
  rejected: 'Not approved',
}

export interface ReturnRequest {
  id: string
  order_id: string
  user_id: string
  item_ids: string[]
  reason: ReturnReason
  wants: 'refund' | 'exchange'
  details: string | null
  photos: string[]
  status: ReturnStatus
  admin_note: string | null
  created_at: string
  resolved_at: string | null
  assigned_to: string | null
  resolution: 'refund' | 'exchange' | null
  refund_amount: number | null
  refund_note: string | null
  refunded_at: string | null
  last_stage_at: string
}

export const MAX_RETURN_PHOTOS = 4
export const DEFAULT_RETURN_WINDOW_DAYS = 3

export const fetchMyReturns = (): Promise<ReturnRequest[]> =>
  unwrap(supabase.from('return_requests').select('*').order('created_at', { ascending: false }))

// When each of these orders was delivered, so the app only offers "Return" while the window is open.
export async function fetchDeliveredAt(orderIds: string[]): Promise<Record<string, string>> {
  if (orderIds.length === 0) return {}
  const rows = await unwrap<{ order_id: string; created_at: string }[]>(
    supabase.from('order_events').select('order_id, created_at').eq('status', 'delivered').in('order_id', orderIds)
  )
  const out: Record<string, string> = {}
  for (const r of rows) if (!out[r.order_id] || r.created_at > out[r.order_id]) out[r.order_id] = r.created_at
  return out
}

export interface ReturnableItem {
  id: string
  name: string
  quantity: number
  unit_price: number
  variant_id: string | null
}

export const fetchOrderItems = (orderId: string): Promise<ReturnableItem[]> =>
  unwrap(supabase.from('order_items').select('id, name, quantity, unit_price, variant_id').eq('order_id', orderId))

export interface ReturnInput {
  userId: string
  orderId: string
  itemIds: string[]
  reason: ReturnReason
  wants: 'refund' | 'exchange'
  details: string
  photos: PendingMedia[]
}

export async function submitReturn(input: ReturnInput): Promise<string> {
  const urls: string[] = []
  for (const photo of input.photos) urls.push(await uploadReviewMedia(input.userId, photo))
  return unwrap<string>(
    supabase.rpc('request_return', {
      p_order_id: input.orderId,
      p_item_ids: input.itemIds,
      p_reason: input.reason,
      p_wants: input.wants,
      p_details: input.details,
      p_photos: urls,
    })
  )
}

// A plain-words reason for a refused request.
export function returnProblem(err: unknown): string {
  const m = errorMessage(err)
  if (m.includes('WINDOW_CLOSED')) return 'The return period for this order has ended.'
  if (m.includes('ALREADY_OPEN')) return 'You already have an open request for this order.'
  if (m.includes('NOT_DELIVERED')) return 'Requests can only be made once the order is delivered.'
  if (m.includes('NO_ITEMS')) return 'Choose at least one item.'
  return m
}

/* ------------------------------ timeline ------------------------------ */

export interface ReturnEvent {
  id: string
  return_id: string
  order_id: string
  stage: string
  note: string | null
  actor: string | null
  internal: boolean
  created_at: string
}

// The steps of a return for one order (the customer sees the ones that are not internal).
export const fetchReturnEvents = (orderId: string): Promise<ReturnEvent[]> =>
  unwrap(supabase.from('return_events').select('*').eq('order_id', orderId).order('created_at', { ascending: true }))

/* ------------------------------ staff desk ------------------------------ */

export interface ReturnLeg {
  id: string
  return_id: string
  kind: 'pickup' | 'replacement'
  rider_name: string
  rider_phone: string | null
  company: string | null
  status: 'assigned' | 'done' | 'failed'
  created_at: string
}

export interface AdminReturn extends ReturnRequest {
  orders: {
    order_number: number
    phone: string
    total: number
    delivery_fee: number
    payment_method: 'online' | 'on_delivery'
    payment_status: string
    payment_reference: string | null
    paystack_transaction_id: number | null
  } | null
  customer_name: string | null
  assignee_name: string | null
  legs: ReturnLeg[]
  events: ReturnEvent[]
  items: ReturnableItem[]
}

// Where to send the staff member to refund a payment: straight to the payment in Paystack when we know its number,
// otherwise to the transactions list (with the reference to copy and search).
export function paystackLink(order: { paystack_transaction_id: number | null } | null): string {
  return order?.paystack_transaction_id
    ? `https://dashboard.paystack.com/#/transactions/${order.paystack_transaction_id}`
    : 'https://dashboard.paystack.com/#/transactions'
}

export type ReturnScope = 'action' | 'progress' | 'done' | 'all'

const ACTION: ReturnStatus[] = ['pending', 'received', 'refund_due', 'replacement_assigned', 'approved']
const PROGRESS: ReturnStatus[] = ['pickup_assigned', 'picked_up', 'replacement_out']

// The returns for the staff desk, with the customer's name, who is handling each one, the riders and the timeline.
// Customer and staff names are looked up separately: these tables point at logins (auth.users), not at profiles.
export async function fetchAdminReturns(scope: ReturnScope, onlyMine: string | null): Promise<AdminReturn[]> {
  type Row = Omit<AdminReturn, 'customer_name' | 'assignee_name' | 'legs' | 'events' | 'items'>
  let q = supabase
    .from('return_requests')
    .select('*, orders(order_number, phone, total, delivery_fee, payment_method, payment_status, payment_reference, paystack_transaction_id)')
    .order('last_stage_at', { ascending: false })
    .limit(150)
  if (scope === 'action') q = q.in('status', ACTION)
  else if (scope === 'progress') q = q.in('status', PROGRESS)
  else if (scope === 'done') q = q.in('status', ['completed', 'rejected'])
  if (onlyMine) q = q.eq('assigned_to', onlyMine)
  const rows = await unwrap<Row[]>(q as unknown as PromiseLike<{ data: Row[] | null; error: null }>)
  if (rows.length === 0) return []

  const ids = rows.map((r) => r.id)
  const people = [...new Set(rows.flatMap((r) => [r.user_id, r.assigned_to].filter((x): x is string => !!x)))]
  const [{ data: profs }, { data: legs }, { data: events }, { data: items }] = await Promise.all([
    supabase.from('profiles').select('id, full_name').in('id', people),
    supabase.from('return_legs').select('*').in('return_id', ids).order('created_at', { ascending: true }),
    supabase.from('return_events').select('*').in('return_id', ids).order('created_at', { ascending: true }),
    supabase.from('order_items').select('id, order_id, name, quantity, unit_price, variant_id').in('order_id', [...new Set(rows.map((r) => r.order_id))]),
  ])
  const name = new Map((profs ?? []).map((p) => [p.id as string, p.full_name as string | null]))
  return rows.map((r) => ({
    ...r,
    customer_name: name.get(r.user_id) ?? null,
    assignee_name: r.assigned_to ? (name.get(r.assigned_to) ?? 'Staff member') : null,
    legs: ((legs ?? []) as ReturnLeg[]).filter((l) => l.return_id === r.id),
    events: ((events ?? []) as ReturnEvent[]).filter((e) => e.return_id === r.id),
    items: ((items ?? []) as (ReturnableItem & { order_id: string })[]).filter((i) => i.order_id === r.order_id && r.item_ids.includes(i.id)),
  }))
}

export interface AdvanceData {
  rider_name?: string
  rider_phone?: string
  company?: string
  refund_amount?: number
  refund_note?: string
}

// One call for every step; the database checks the order of steps and who is allowed.
export const advanceReturn = (id: string, to: ReturnStatus, note?: string, data?: AdvanceData) =>
  run(supabase.rpc('advance_return', { p_id: id, p_to: to, p_note: note ?? null, p_data: data ?? {} }))

export const assignReturn = (id: string, staffId: string) => run(supabase.rpc('assign_return', { p_id: id, p_staff: staffId }))

export interface StaffOption {
  id: string
  full_name: string | null
  staff_role: string | null
}
export async function fetchReturnsStaff(): Promise<StaffOption[]> {
  const { data } = await supabase.from('profiles').select('id, full_name, staff_role').eq('is_admin', true).in('staff_role', ['returns_staff', 'manager', 'owner'])
  return (data ?? []) as StaffOption[]
}

export const countOpenReturns = async (): Promise<number> => {
  const { data } = await supabase.rpc('count_open_returns')
  return typeof data === 'number' ? data : 0
}

export function returnStepProblem(message: string): string {
  if (message.includes('NOT_YOUR_RETURN')) return 'This return is assigned to someone else.'
  if (message.includes('BAD_STEP')) return 'That step is not allowed from here. Refresh and try again.'
  if (message.includes('RIDER_REQUIRED')) return "Enter the courier's name."
  if (message.includes('AMOUNT_REQUIRED')) return 'Enter the amount you refunded.'
  if (message.includes('REASON_REQUIRED')) return 'Give a short reason. The customer is sent it.'
  if (message.includes('NOT_ALLOWED')) return "You can't change returns."
  return message
}

/* ------------------------------ buy again ------------------------------ */

export interface BuyAgainResult {
  available: { product: ProductWithVariants; variantId: string; quantity: number }[]
  unavailable: string[] // names of items that are gone
  categoryId: string | null // where "view similar" should go
}

// Works out what from a past order can be bought again right now. One-of-a-kind pieces are often gone, so the
// result also says where to find similar ones.
export async function planBuyAgain(orderId: string): Promise<BuyAgainResult> {
  const items = await fetchOrderItems(orderId)
  const variantIds = items.map((i) => i.variant_id).filter((v): v is string => !!v)
  type Row = { id: string; stock: number; is_active: boolean; products: ProductWithVariants }
  const rows = variantIds.length
    ? await unwrap<Row[]>(
        supabase
          .from('product_variants')
          .select('id, stock, is_active, products(*, categories(name), product_variants(*))')
          .in('id', variantIds) as unknown as PromiseLike<{ data: Row[] | null; error: null }>
      )
    : []
  const byVariant = new Map(rows.map((r) => [r.id, r]))

  const available: BuyAgainResult['available'] = []
  const unavailable: string[] = []
  let categoryId: string | null = null
  for (const item of items) {
    const row = item.variant_id ? byVariant.get(item.variant_id) : undefined
    if (row?.products) categoryId ??= row.products.category_id
    if (row && row.is_active && row.stock > 0 && row.products?.is_active) {
      available.push({ product: row.products, variantId: row.id, quantity: Math.min(item.quantity, row.stock) })
    } else {
      unavailable.push(item.name)
    }
  }
  return { available, unavailable, categoryId }
}
