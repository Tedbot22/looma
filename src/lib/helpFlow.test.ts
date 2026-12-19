import { describe, expect, it } from 'vitest'
import { FAQ, locksTyping, orderAnswer, promptFor, step, type FlowState, type HelpContext } from './helpFlow'
import type { HelpOrder } from '../api/support'

const order = (over: Partial<HelpOrder> = {}): HelpOrder => ({
  id: 'o1',
  order_number: 1042,
  status: 'confirmed',
  payment_method: 'online',
  payment_status: 'paid',
  total: 12500,
  delivery_fee: 500,
  created_at: '2026-12-10T10:00:00Z',
  expires_at: null,
  items: ['Denim jacket'],
  ...over,
})

const ctx = (over: Partial<HelpContext> = {}): HelpContext => ({
  orders: [order()],
  returnWindowDays: 3,
  deliveredAt: {},
  returns: [],
  now: new Date('2026-12-18T12:00:00Z').getTime(),
  ...over,
})

describe('the menus', () => {
  it('starts by asking whether it is about an order', () => {
    expect(promptFor({ node: 'root' })?.options.map((o) => o.id)).toEqual(['yes_order', 'no_order'])
  })
  it('keeps typing locked while a menu shows, and unlocks it for free text', () => {
    expect(locksTyping({ node: 'main_menu' })).toBe(true)
    expect(locksTyping({ node: 'faq:delivery' })).toBe(true)
    expect(locksTyping({ node: 'free' })).toBe(false)
    expect(locksTyping(null)).toBe(false)
  })
  it('every topic has questions and a way back', () => {
    for (const topic of Object.keys(FAQ)) {
      const p = promptFor({ node: `faq:${topic}` as FlowState['node'] })!
      expect(p.options.length).toBeGreaterThan(2)
      expect(p.options.at(-1)?.id).toBe('back')
    }
  })
  it('never offers a "talk to an agent" choice in a normal menu', () => {
    for (const node of ['root', 'main_menu', 'order_menu', 'followup'] as const) {
      expect(promptFor({ node })!.options.some((o) => /agent|human|owner/i.test(o.label))).toBe(false)
    }
  })
})

describe('moving through the flow', () => {
  it('asks which order when there are orders, and says so when there are none', () => {
    expect(step({ node: 'root' }, 'yes_order', ctx()).next.node).toBe('pick_order')
    const none = step({ node: 'root' }, 'yes_order', ctx({ orders: [] }))
    expect(none.next.node).toBe('main_menu')
    expect(none.bot[0]).toMatch(/couldn't find any orders/)
  })
  it('remembers the chosen order', () => {
    const s = step({ node: 'pick_order' }, 'o1', ctx())
    expect(s.user).toBe('Order #1042')
    expect(s.next).toEqual({ node: 'order_menu', orderId: 'o1' })
  })
  it('answers a general question and then asks if it helped', () => {
    const s = step({ node: 'faq:payments' }, 'voucher', ctx())
    expect(s.bot[0]).toMatch(/voucher box/)
    expect(s.next.node).toBe('followup')
  })
  it('lets typing through only when the customer asks for it', () => {
    expect(step({ node: 'main_menu' }, 'other', ctx()).next.node).toBe('free')
    expect(step({ node: 'followup' }, 'more', ctx()).next.node).toBe('free')
  })
  it('ends the conversation when the customer says it helped', () => {
    expect(step({ node: 'followup' }, 'solved', ctx()).close).toBe(true)
  })
  it('only connects an agent when the customer confirms, after a problem the assistant cannot fix', () => {
    const s = step(
      { node: 'order_menu', orderId: 'o1' },
      'payment',
      ctx({ orders: [order({ status: 'pending_payment', payment_status: 'pending' })] })
    )
    expect(s.next.node).toBe('needs_agent')
    expect(s.escalate).toBeUndefined()
    expect(step({ node: 'needs_agent' }, 'connect', ctx()).escalate).toBe(true)
    expect(step({ node: 'needs_agent' }, 'back', ctx()).escalate).toBeUndefined()
  })
})

describe('answers about an order', () => {
  it('explains each stage of confirmation', () => {
    expect(orderAnswer('confirmation', order({ status: 'placed' }), ctx()).text).toMatch(/waiting for the store to confirm/)
    expect(orderAnswer('confirmation', order({ status: 'confirmed' }), ctx()).text).toMatch(/confirmed order #1042/)
  })
  it('tells the customer how the rider confirms delivery', () => {
    expect(orderAnswer('delivery', order({ status: 'out_for_delivery' }), ctx()).text).toMatch(/QR code/)
  })
  it('brings in an agent for a delivered order that never arrived', () => {
    const a = orderAnswer('delivery', order({ status: 'delivered' }), ctx({ deliveredAt: { o1: '2026-12-17T09:00:00Z' } }))
    expect(a.needsAgent).toBe(true)
  })
  it('lets the customer cancel until the order goes out for delivery', () => {
    expect(orderAnswer('cancel', order({ status: 'placed' }), ctx()).text).toMatch(/Cancel order/)
    expect(orderAnswer('cancel', order({ status: 'out_for_delivery' }), ctx()).text).toMatch(/can no longer be cancelled/)
    expect(orderAnswer('cancel', order({ status: 'delivered' }), ctx()).text).toMatch(/can't be cancelled/)
  })
  it('points to the return button inside the window, and offers help once it has closed', () => {
    const inside = orderAnswer('returns', order({ status: 'delivered' }), ctx({ deliveredAt: { o1: '2026-12-17T09:00:00Z' } }))
    expect(inside.text).toMatch(/Return or report a problem/)
    expect(inside.needsAgent).toBeUndefined()
    const late = orderAnswer('returns', order({ status: 'delivered' }), ctx({ deliveredAt: { o1: '2026-12-01T09:00:00Z' } }))
    expect(late.text).toMatch(/has closed/)
    expect(late.needsAgent).toBe(true)
  })
  it('reports the stage of a return when asked about a refund', () => {
    const a = orderAnswer('refund', order(), ctx({ returns: [{ order_id: 'o1', status: 'refund_due' }] }))
    expect(a.text).toMatch(/refund on the way/)
  })
  it('handles pay on delivery without talking about online payment problems', () => {
    expect(orderAnswer('payment', order({ payment_method: 'on_delivery', payment_status: 'pending' }), ctx()).text).toMatch(
      /pay on delivery/
    )
  })
})
