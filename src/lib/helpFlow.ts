// The assistant's guided help: menus a customer can tap, and answers that try to solve the problem before anyone
// is called in. Plain functions with no screen code, so every branch can be tested.
//
// How it fits together: the chat keeps a FlowState (which menu is showing). When the customer taps an option,
// step() says what the customer "said", what the assistant answers, and which menu comes next. The chat saves those
// two lines in the conversation (so the AI assistant and any agent can read them) and shows the next menu.
// An agent is only offered when the problem is beyond what the assistant can do (a payment that went wrong, a
// delivery marked delivered that never arrived, a refund that failed, a return window that has closed).

import type { HelpOrder } from '../api/support'

export type FaqTopic = 'ordering' | 'delivery' | 'payments' | 'returns' | 'account' | 'items'

export type Node =
  | 'root' // "Are you contacting us about an existing order?"
  | 'pick_order' // the customer's recent orders
  | 'order_menu' // what about this order?
  | 'main_menu'
  | `faq:${FaqTopic}`
  | 'followup' // "Did that answer your question?"
  | 'needs_agent' // beyond the assistant: offer to connect
  | 'free' // the customer types; the AI assistant answers

export interface FlowState {
  node: Node
  orderId?: string
}

export interface Option {
  id: string
  label: string
}
export interface Prompt {
  title: string
  options: Option[]
}

export interface HelpContext {
  orders: HelpOrder[]
  returnWindowDays: number
  deliveredAt: Record<string, string> // order id -> when it was delivered
  returns: { order_id: string; status: string }[]
  now?: number
}

export interface Step {
  user: string // what the customer "said" by tapping
  bot: string[] // what the assistant answers
  next: FlowState
  link?: { label: string; to: string } // a button to show with the next menu
  close?: boolean // end the conversation (the customer is done)
  escalate?: boolean // bring in an agent
}

/* ------------------------------ menus ------------------------------ */

const BACK: Option = { id: 'back', label: 'Back to main menu' }

export const MAIN_MENU_TOPICS: { id: string; label: string; topic?: FaqTopic }[] = [
  { id: 'order', label: 'Order related inquiry' },
  { id: 'ordering', label: 'I want to place an order', topic: 'ordering' },
  { id: 'delivery', label: 'Delivery information', topic: 'delivery' },
  { id: 'payments', label: 'Payments and vouchers', topic: 'payments' },
  { id: 'returns', label: 'Returns and refunds', topic: 'returns' },
  { id: 'items', label: 'Items and sizing', topic: 'items' },
  { id: 'account', label: 'Account and profile', topic: 'account' },
  { id: 'other', label: 'Another general inquiry' },
]

const ORDER_MENU: Option[] = [
  { id: 'confirmation', label: 'Order confirmation' },
  { id: 'tracking', label: 'Order tracking' },
  { id: 'payment', label: 'Payment issue' },
  { id: 'delivery', label: 'Delivery issue' },
  { id: 'cancel', label: 'Cancel this order' },
  { id: 'returns', label: 'Returns and refunds' },
  { id: 'refund', label: 'Refund status' },
  { id: 'other', label: 'Other order inquiry' },
  { id: 'elsewhere', label: 'Not about this order' },
]

export function promptFor(state: FlowState): Prompt | null {
  switch (state.node) {
    case 'root':
      return {
        title: 'Are you contacting us about an existing order?',
        options: [
          { id: 'yes_order', label: "Yes, it's about an order" },
          { id: 'no_order', label: 'No, something else' },
        ],
      }
    case 'main_menu':
      return { title: 'What can I help you with?', options: MAIN_MENU_TOPICS.map(({ id, label }) => ({ id, label })) }
    case 'order_menu':
      return { title: 'What about this order?', options: ORDER_MENU }
    case 'followup':
      return {
        title: 'Did that answer your question?',
        options: [
          { id: 'solved', label: 'Yes, that helped' },
          { id: 'more', label: 'No, I need more help' },
          { id: 'menu', label: 'I have another question' },
        ],
      }
    case 'needs_agent':
      return {
        title: 'This one needs a member of our team',
        options: [
          { id: 'connect', label: 'Connect me with an agent' },
          { id: 'back', label: 'Back to main menu' },
        ],
      }
    default:
      if (state.node.startsWith('faq:')) {
        const topic = state.node.slice(4) as FaqTopic
        return { title: FAQ[topic].title, options: [...FAQ[topic].items.map(({ id, label }) => ({ id, label })), BACK] }
      }
      return null
  }
}

/** Does the customer have to choose before typing? (The typing box stays locked until they do.) */
export const locksTyping = (state: FlowState | null): boolean => !!state && state.node !== 'free'

/* ------------------------------ answers ------------------------------ */

const money = (n: number) => `₦${Number(n).toLocaleString('en-NG')}`
const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })

export const STATUS_TEXT: Record<HelpOrder['status'], string> = {
  pending_payment: 'waiting for payment',
  placed: 'placed and waiting for the store to confirm it',
  confirmed: 'confirmed by the store and being prepared',
  out_for_delivery: 'out for delivery',
  delivered: 'delivered',
  cancelled: 'cancelled',
}

const RETURN_STAGE: Record<string, string> = {
  pending: 'request received',
  approved: 'approved',
  pickup_assigned: 'pickup arranged',
  picked_up: 'item collected',
  received: 'item received and being checked',
  refund_due: 'refund on the way',
  replacement_assigned: 'replacement being prepared',
  replacement_out: 'replacement on its way',
  completed: 'completed',
  rejected: 'not approved',
}

interface Faq {
  title: string
  items: { id: string; label: string; answer: (c: HelpContext) => string }[]
}

// Questions customers of online stores (Jumia, ASOS, Depop, Vinted and others) ask most, answered with what this
// store really does. Nothing here promises more than the store offers.
export const FAQ: Record<FaqTopic, Faq> = {
  ordering: {
    title: 'Placing an order',
    items: [
      {
        id: 'how',
        label: 'How do I place an order?',
        answer: () =>
          'Open an item, choose your size and colour, and tap Add to cart. Then open your cart and go to Checkout: pick your campus or home address, choose Pay on delivery or Pay online, and place the order. You need to be signed in so we can keep your order records.',
      },
      {
        id: 'available',
        label: 'Is an item still available?',
        answer: () =>
          'Most pieces are one of a kind. If a product page says "Sold out", it has gone. Tap "Notify me if it\'s back in stock" on that page and we\'ll alert you if it returns. Items that are available can be added to your cart straight away.',
      },
      {
        id: 'change',
        label: 'Can I change my order?',
        answer: () =>
          'An order can\'t be edited once it is placed. Until it goes out for delivery you can cancel it yourself (open the order from Account, then My orders, and tap "Cancel order") and place a new one with the right items or address.',
      },
      {
        id: 'track',
        label: 'How do I track my order?',
        answer: () =>
          'Open Account, then My orders, and tap the order. The Tracking card shows each step: placed, confirmed by the store, out for delivery and delivered. We also send a notification and an email at every step.',
      },
    ],
  },
  delivery: {
    title: 'Delivery',
    items: [
      {
        id: 'fee',
        label: 'How much is delivery?',
        answer: () =>
          'The delivery fee depends on where you are: campus delivery zones have a set fee, and home delivery is priced by distance. You see the exact fee at checkout before you pay.',
      },
      {
        id: 'time',
        label: 'How long will delivery take?',
        answer: () =>
          'Once you place an order the store confirms it, then a rider brings it. You are notified at each step, and the Tracking card on your order shows where it is. Timing depends on your area and how busy we are.',
      },
      {
        id: 'areas',
        label: 'Which areas do you deliver to?',
        answer: () =>
          'At checkout you choose from the campus zones and home delivery areas we cover. If your area is not listed there, we do not deliver to it yet.',
      },
      {
        id: 'rider',
        label: 'What happens when the rider arrives?',
        answer: () =>
          'Show the QR code on your order page so the rider can scan it. That confirms you are getting the right order. If a scan is not possible, the rider can ask for a 6-digit code to be texted to the phone number on your order. Only give that code to the rider in person.',
      },
      {
        id: 'address',
        label: 'Can I change my delivery address?',
        answer: () =>
          "The address on an order can't be changed after it is placed. If it has not gone out for delivery yet, cancel the order and place it again with the right address. You can save addresses at checkout to make this quicker.",
      },
    ],
  },
  payments: {
    title: 'Payments and vouchers',
    items: [
      {
        id: 'methods',
        label: 'What payment options are there?',
        answer: () =>
          'You can Pay on delivery (pay the rider when your order arrives) or Pay online by card, bank transfer or USSD. You choose at checkout.',
      },
      {
        id: 'voucher',
        label: 'How do I use a voucher?',
        answer: () =>
          'At checkout, type your voucher code in the voucher box and apply it. If you already have vouchers in your account, we apply the best one for you automatically and you can choose a different one or none. Your vouchers are under Account, then Vouchers.',
      },
      {
        id: 'failed',
        label: 'My payment failed',
        answer: () =>
          "If a payment does not go through, you are not charged for the order. Open the order from Account, then My orders, and try the payment again, or place the order again. If you were charged but the order still says it is waiting for payment, tell me and I'll bring in a team member.",
      },
      {
        id: 'invite',
        label: 'How do I invite a friend?',
        answer: () => 'Open Account, then Invite. You will find your personal invite link there to share with friends.',
      },
    ],
  },
  returns: {
    title: 'Returns and refunds',
    items: [
      {
        id: 'policy',
        label: 'What is the return policy?',
        answer: (c) =>
          `You can ask for a return or refund within ${c.returnWindowDays} days of delivery if an item is not what you ordered, is damaged or flawed, is not as described, or does not fit (unworn and unwashed). Our full refund policy is at /refund-policy.`,
      },
      {
        id: 'how',
        label: 'How do I return an item?',
        answer: () =>
          'Open the delivered order from Account, then My orders, and tap "Return or report a problem". Choose the items, tell us what went wrong and add photos. We arrange the pickup and keep you posted at every step in the order\'s Tracking card.',
      },
      {
        id: 'refund_time',
        label: 'How long do refunds take?',
        answer: () =>
          'We send your refund after the item has reached us and been checked. It goes back to the way you paid, and bank or card processing can take a few business days to show in your account.',
      },
      {
        id: 'damaged',
        label: 'My item is damaged or wrong',
        answer: (c) =>
          `I'm sorry about that. Open the delivered order and tap "Return or report a problem", choose the item, and add clear photos of the problem. Please do this within ${c.returnWindowDays} days of delivery so we can sort it out quickly.`,
      },
    ],
  },
  items: {
    title: 'Items and sizing',
    items: [
      {
        id: 'condition',
        label: 'What condition are the items in?',
        answer: () =>
          "Every product page shows the item's condition (new with tags, like new, good or fair) under Product details. Look through all the photos too: they show the real item.",
      },
      {
        id: 'size',
        label: 'Which size should I choose?',
        answer: () =>
          'Compare your own measurements with the ones listed under Product details (measured flat, so allow up to 2 cm either way) and check the size guide on the page. Second-hand sizes can vary, so the measurements are the safest guide.',
      },
      {
        id: 'sold',
        label: 'The item I wanted is sold out',
        answer: () =>
          'Most pieces are one of a kind, so once sold they are gone. On the product page, tap "Notify me if it\'s back in stock" in case it returns, and check the Shop sorted by Newest to see fresh arrivals.',
      },
    ],
  },
  account: {
    title: 'Account and profile',
    items: [
      {
        id: 'password',
        label: 'I forgot my password',
        answer: () =>
          'On the login page tap "Forgot password", enter your email and we will send you a link to set a new one. Check your spam folder if it does not arrive.',
      },
      {
        id: 'details',
        label: 'Change my name or phone number',
        answer: () => 'Open Account, then Edit profile, change your name or phone number and save.',
      },
      {
        id: 'vouchers',
        label: 'Where are my vouchers?',
        answer: () => 'Open Account, then Vouchers. Vouchers you can use are listed there and are applied at checkout.',
      },
    ],
  },
}

/* ------------------------------ answers about one order ------------------------------ */

export interface OrderAnswer {
  text: string
  needsAgent?: boolean
  link?: boolean // show a "View order" button
}

export function orderAnswer(topic: string, o: HelpOrder, c: HelpContext): OrderAnswer {
  const n = `#${o.order_number}`
  const days = c.returnWindowDays
  const now = c.now ?? Date.now()
  const delivered = c.deliveredAt[o.id]
  const closesAt = delivered ? new Date(new Date(delivered).getTime() + days * 86_400_000) : null

  switch (topic) {
    case 'confirmation': {
      const text: Record<HelpOrder['status'], string> = {
        pending_payment: `Order ${n} is still waiting for payment, so the store hasn't confirmed it yet. Open it from Account, then My orders, and complete the payment to confirm it.${o.expires_at ? ` Unpaid orders expire, and this one expires on ${day(o.expires_at)}.` : ''}`,
        placed: `Order ${n} was placed on ${day(o.created_at)} and is waiting for the store to confirm it. You'll get a notification and an email as soon as it is confirmed.`,
        confirmed: `Good news: the store has confirmed order ${n} and is getting it ready. You'll be notified when it goes out for delivery.`,
        out_for_delivery: `Order ${n} is confirmed and already out for delivery.`,
        delivered: `Order ${n} was confirmed and has been delivered.`,
        cancelled: `Order ${n} was cancelled, so it was not confirmed.`,
      }
      return { text: text[o.status], link: true }
    }
    case 'tracking':
      return {
        text: `Order ${n} is ${STATUS_TEXT[o.status]}. You can follow every step in the Tracking card on the order page, and we notify you at each step.${o.status === 'out_for_delivery' ? ' The rider will scan the QR code on your order page when they arrive, so please keep your phone close.' : ''}`,
        link: true,
      }
    case 'payment': {
      if (o.status === 'cancelled' && o.payment_method === 'online' && o.payment_status === 'paid')
        return {
          text: `Order ${n} was cancelled after you paid online. Your refund is being arranged and goes back to the way you paid; it can take a few business days to show.`,
          link: true,
        }
      if (o.payment_method === 'on_delivery')
        return {
          text: `Order ${n} is pay on delivery, so there is nothing to pay online. You pay ${money(o.total)} to the rider when it arrives.`,
          link: true,
        }
      switch (o.payment_status) {
        case 'paid':
          return {
            text: `We received your online payment for order ${n}. If your bank still shows the money as pending, it usually settles within a few business days.`,
            link: true,
          }
        case 'failed':
          return {
            text: `The payment for order ${n} did not go through, so you were not charged for it. Open the order to try again, or place the order again.`,
            link: true,
          }
        case 'refund_pending':
          return {
            text: `Your refund for order ${n} is being processed. It goes back to the way you paid and can take a few business days to show.`,
            link: true,
          }
        case 'refunded':
          return {
            text: `Order ${n} has been refunded to the way you paid. Bank and card processing can take a few business days to show.`,
            link: true,
          }
        case 'refund_failed':
          return {
            text: `The refund for order ${n} ran into a problem. This needs a member of our team to fix, so I'll bring one in.`,
            needsAgent: true,
            link: true,
          }
        default:
          return {
            text: `We haven't received a payment for order ${n} yet. We re-check pending online payments automatically, so one that went through often clears by itself shortly. You can also open the order and pay again. If you were charged and it still shows as unpaid, I can bring in a team member.`,
            needsAgent: true,
            link: true,
          }
      }
    }
    case 'delivery': {
      switch (o.status) {
        case 'pending_payment':
        case 'placed':
        case 'confirmed':
          return {
            text: `Order ${n} has not gone out for delivery yet (it is ${STATUS_TEXT[o.status]}). We'll notify you the moment a rider is on the way.`,
            link: true,
          }
        case 'out_for_delivery':
          return {
            text: `Order ${n} is out for delivery. When the rider arrives, show the QR code on your order page so they can scan it. If that is not possible, the rider can ask for a 6-digit code to be texted to the phone number on your order. Please keep your phone on and within reach.`,
            link: true,
          }
        case 'delivered':
          return {
            text: `Order ${n} is marked as delivered${delivered ? ` on ${day(delivered)}` : ''}. If you have not received it, I'll bring in a team member to look into it straight away.`,
            needsAgent: true,
            link: true,
          }
        default:
          return { text: `Order ${n} was cancelled, so it will not be delivered.`, link: true }
      }
    }
    case 'cancel': {
      if (o.status === 'pending_payment' || o.status === 'placed' || o.status === 'confirmed')
        return {
          text: `You can cancel order ${n} yourself: open it from Account, then My orders, and tap "Cancel order".${o.payment_method === 'online' && o.payment_status === 'paid' ? ' Because you paid online, your payment is refunded to the way you paid.' : ''}`,
          link: true,
        }
      if (o.status === 'out_for_delivery')
        return {
          text: `Order ${n} is already out for delivery, so it can no longer be cancelled online. Once it arrives, if anything is wrong you can tap "Return or report a problem" on the order within ${days} days.`,
          link: true,
        }
      if (o.status === 'delivered')
        return {
          text: `Order ${n} has been delivered, so it can't be cancelled. If something is wrong with it, open the order and tap "Return or report a problem" within ${days} days of delivery.`,
          link: true,
        }
      return {
        text: `Order ${n} is already cancelled.${o.payment_method === 'online' && o.payment_status === 'refund_pending' ? ' Your refund is being processed.' : ''}`,
        link: true,
      }
    }
    case 'returns': {
      if (o.status !== 'delivered')
        return {
          text: `Returns open once an order has been delivered. Order ${n} is ${STATUS_TEXT[o.status]}.${o.status === 'confirmed' || o.status === 'placed' || o.status === 'pending_payment' ? ' Until it goes out for delivery you can cancel it from the order page.' : ''}`,
          link: true,
        }
      if (closesAt && now <= closesAt.getTime())
        return {
          text: `Order ${n} was delivered on ${day(delivered)}. You can return items or report a problem until ${day(closesAt.toISOString())}. Open the order and tap "Return or report a problem", choose the items, say what is wrong and add photos. Our refund policy is at /refund-policy.`,
          link: true,
        }
      return {
        text: `The ${days}-day return window for order ${n} has closed${closesAt ? ` (it ended on ${day(closesAt.toISOString())})` : ''}, so I can't open a return for it myself. If you think something is wrong, I can bring in a team member.`,
        needsAgent: true,
        link: true,
      }
    }
    case 'refund': {
      const ret = c.returns.find((r) => r.order_id === o.id)
      if (ret)
        return {
          text: `Your return for order ${n} is at this step: ${RETURN_STAGE[ret.status] ?? ret.status}. Every step is shown in the order's Tracking card. Refunds are sent after we receive and check the item, and can take a few business days to show in your account.`,
          link: true,
        }
      if (o.payment_status === 'refund_pending')
        return {
          text: `Your refund for order ${n} is being processed. It goes back to the way you paid and can take a few business days to show.`,
          link: true,
        }
      if (o.payment_status === 'refunded')
        return {
          text: `Order ${n} has been refunded to the way you paid. Bank and card processing can take a few business days to show.`,
          link: true,
        }
      if (o.payment_status === 'refund_failed')
        return {
          text: `The refund for order ${n} ran into a problem. A member of our team needs to fix this, so I'll bring one in.`,
          needsAgent: true,
          link: true,
        }
      return {
        text: `I can't see a refund or a return on order ${n}. Refunds happen when a paid order is cancelled or a return is completed.`,
        link: true,
      }
    }
    default:
      return { text: `Tell me more about order ${n} and I'll do my best to help.` }
  }
}

/* ------------------------------ taps ------------------------------ */

const shortOrder = (o: HelpOrder) => `Order #${o.order_number}`

// What happens when the customer taps `optionId` in the menu for `state`. orderId (for pick_order) is the tapped order.
export function step(state: FlowState, optionId: string, c: HelpContext): Step {
  const order = state.orderId ? c.orders.find((o) => o.id === state.orderId) : undefined
  const toOrders = (user: string): Step =>
    c.orders.length === 0
      ? { user, bot: ["I couldn't find any orders on your account yet."], next: { node: 'main_menu' } }
      : { user, bot: ['Which order is this about?'], next: { node: 'pick_order' } }

  switch (state.node) {
    case 'root':
      return optionId === 'yes_order'
        ? toOrders("Yes, it's about an order")
        : { user: 'No, something else', bot: [], next: { node: 'main_menu' } }

    case 'pick_order': {
      const picked = c.orders.find((o) => o.id === optionId)
      if (!picked) return { user: 'Back', bot: [], next: { node: 'main_menu' } }
      return {
        user: shortOrder(picked),
        bot: [`Thanks. What can I help you with for order #${picked.order_number}?`],
        next: { node: 'order_menu', orderId: picked.id },
      }
    }

    case 'main_menu': {
      const item = MAIN_MENU_TOPICS.find((t) => t.id === optionId)
      if (!item) return { user: 'Back', bot: [], next: { node: 'main_menu' } }
      if (item.id === 'order') return toOrders(item.label)
      if (item.id === 'other')
        return { user: item.label, bot: ["Of course. Type your question below and I'll do my best to help."], next: { node: 'free' } }
      return { user: item.label, bot: [], next: { node: `faq:${item.topic!}` } }
    }

    case 'order_menu': {
      const label = ORDER_MENU.find((o) => o.id === optionId)?.label ?? optionId
      if (optionId === 'elsewhere') return { user: label, bot: [], next: { node: 'main_menu' } }
      if (!order) return { user: label, bot: ['I lost track of which order this is. Which one is it?'], next: { node: 'pick_order' } }
      if (optionId === 'other')
        return {
          user: label,
          bot: [`Sure. Tell me what is happening with order #${order.order_number} and I'll do my best to help.`],
          next: { node: 'free', orderId: order.id },
        }
      const a = orderAnswer(optionId, order, c)
      return {
        user: label,
        bot: [a.text],
        next: { node: a.needsAgent ? 'needs_agent' : 'followup', orderId: order.id },
        link: a.link ? { label: `View order #${order.order_number}`, to: `/order/${order.id}` } : undefined,
      }
    }

    case 'followup':
      if (optionId === 'solved') return { user: 'Yes, that helped', bot: [], next: { node: 'main_menu' }, close: true }
      if (optionId === 'more')
        return {
          user: 'No, I need more help',
          bot: [
            "I'm sorry that didn't solve it. Tell me a bit more about what is happening and I'll do my best to help. If it's something I can't sort out myself, I'll bring in a member of our team.",
          ],
          next: { node: 'free', orderId: state.orderId },
        }
      return { user: 'I have another question', bot: [], next: { node: 'main_menu' } }

    case 'needs_agent':
      if (optionId === 'connect') return { user: 'Connect me with an agent', bot: [], next: { node: 'free' }, escalate: true }
      return { user: 'Back to main menu', bot: [], next: { node: 'main_menu' } }

    default: {
      if (state.node.startsWith('faq:')) {
        const topic = state.node.slice(4) as FaqTopic
        if (optionId === 'back') return { user: BACK.label, bot: [], next: { node: 'main_menu' } }
        const item = FAQ[topic].items.find((i) => i.id === optionId)
        if (!item) return { user: BACK.label, bot: [], next: { node: 'main_menu' } }
        const needsAgent = topic === 'payments' && item.id === 'failed'
        return { user: item.label, bot: [item.answer(c)], next: { node: needsAgent ? 'needs_agent' : 'followup' } }
      }
      return { user: '', bot: [], next: { node: 'free' } }
    }
  }
}
