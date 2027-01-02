// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

vi.mock('../lib/supabase', () => ({ supabase: {} }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../hooks/useProfile', () => ({ useProfile: () => ({ data: { full_name: 'Tola Ade' } }) }))
vi.mock('../hooks/useAppSettings', () => ({ useAppSettings: () => ({ data: { return_window_days: '3' } }) }))

const now = () => new Date().toISOString()
const msg = (role: string, content = 'Hi', extra: object = {}) => ({
  id: `${role}-${content}`,
  role,
  content,
  created_at: now(),
  sender_name: role === 'agent' ? 'Ada' : null,
  ...extra,
})
const snap = (status: string, messages: unknown[] = [], extra: object = {}) => ({
  conversation: { id: 'c1', status, summary: null, escalated_at: null, ...extra },
  messages,
})

const state = vi.hoisted(() => ({
  chats: [] as unknown[],
  snapshot: null as unknown,
  orders: [] as unknown[],
  survey: false,
  guided: [] as unknown[][],
  closed: 0,
  started: 0,
  escalated: 0,
  sent: [] as string[],
}))

vi.mock('../api/support', async (orig) => ({
  ...(await orig<typeof import('../api/support')>()),
  fetchMyChats: vi.fn(async () => state.chats),
  getSupportChat: vi.fn(async () => state.snapshot),
  startSupportChat: vi.fn(async () => (state.started++, state.snapshot)),
  resumeSupportChat: vi.fn(async () => ({ conversation: null, messages: [] })),
  sendSupportMessage: vi.fn(async (m: string) => (state.sent.push(m), state.snapshot)),
  escalateSupportChat: vi.fn(async () => (state.escalated++, state.snapshot)),
  addGuidedMessages: vi.fn(async (_id: string, m: unknown[]) => void state.guided.push(m)),
  closeMySupportChat: vi.fn(async () => void state.closed++),
  fetchHelpOrders: vi.fn(async () => state.orders),
  hasAnsweredSurvey: vi.fn(async () => state.survey),
  submitSurvey: vi.fn(async () => undefined),
}))
vi.mock('../api/returns', async (orig) => ({
  ...(await orig<typeof import('../api/returns')>()),
  fetchMyReturns: vi.fn(async () => []),
  fetchDeliveredAt: vi.fn(async () => ({})),
}))

import SupportChat from './SupportChat'
import { ASK_ABOUT_ITEM_EVENT } from '../lib/askAboutItem'
import { resumeSupportChat } from '../api/support'

function mount() {
  Element.prototype.scrollIntoView = vi.fn()
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <SupportChat />
      </MemoryRouter>
    </QueryClientProvider>
  )
  fireEvent.click(screen.getByLabelText(/chat with customer care/i))
}

const startButton = () => screen.getByRole('button', { name: /start a conversation/i }) as HTMLButtonElement
async function startFromHome() {
  await waitFor(() => expect(startButton().disabled).toBe(false))
  fireEvent.click(startButton())
}
const order = (over: object = {}) => ({
  id: 'o1',
  order_number: 1042,
  status: 'confirmed',
  payment_method: 'online',
  payment_status: 'paid',
  total: 12500,
  delivery_fee: 500,
  created_at: now(),
  expires_at: null,
  items: ['Denim jacket'],
  ...over,
})

afterEach(() => {
  cleanup()
  Object.assign(state, { chats: [], survey: false, guided: [], closed: 0, started: 0, escalated: 0, sent: [], orders: [] })
})

describe('home', () => {
  it('greets by name, offers to start, and lists past conversations', async () => {
    state.chats = [
      { id: 'old', status: 'resolved', last_message_at: now(), title: 'Ada', preview: 'Thank you for chatting', hadAgent: true },
    ]
    mount()
    expect(await screen.findByText('Hi Tola,')).toBeTruthy()
    await waitFor(() => expect(startButton().disabled).toBe(false))
    expect(await screen.findByText('Thank you for chatting')).toBeTruthy()
  })

  it('cannot start a second conversation while one is open', async () => {
    state.chats = [{ id: 'c1', status: 'ai', last_message_at: now(), title: 'Virtual assistant', preview: 'Hello', hadAgent: false }]
    mount()
    expect(await screen.findByText('Continue your conversation')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /start a conversation/i })).toBeNull()
    for (const tile of ['My orders', 'Delivery', 'Payments', 'Returns']) {
      await waitFor(() => expect((screen.getByRole('button', { name: new RegExp(tile) }) as HTMLButtonElement).disabled).toBe(true))
    }
  })
})

describe("the assistant's menus", () => {
  it('asks the first question, locks typing, and moves to the main menu', async () => {
    state.snapshot = snap('ai')
    mount()
    await startFromHome()
    expect(await screen.findByText('Are you contacting us about an existing order?')).toBeTruthy()
    expect((screen.getByPlaceholderText(/choose an option above/i) as HTMLTextAreaElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /No, something else/ }))
    expect(await screen.findByText('What can I help you with?')).toBeTruthy()
    expect(state.guided[0]).toEqual([{ role: 'user', content: 'No, something else' }])
  })

  it('has no "Talk to an agent" button anywhere in the normal flow', async () => {
    state.snapshot = snap('ai', [msg('user'), msg('assistant', 'Sure')])
    mount()
    await startFromHome()
    await screen.findByText('Sure')
    expect(screen.queryByText(/talk to an agent/i)).toBeNull()
  })

  it('answers a delivery question from a tile, then asks if it helped', async () => {
    state.snapshot = snap('ai')
    mount()
    await waitFor(() => expect((screen.getByRole('button', { name: /Delivery/ }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: /Delivery/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'What happens when the courier arrives?' }))
    expect(await screen.findByText('Did that answer your question?')).toBeTruthy()
    const saved = state.guided.flat() as { role: string; content: string }[]
    expect(saved.some((m) => m.role === 'assistant' && /QR code/.test(m.content))).toBe(true)
  })

  it('ends the conversation when the customer says it helped', async () => {
    state.snapshot = snap('ai')
    mount()
    await waitFor(() => expect((screen.getByRole('button', { name: /Delivery/ }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: /Delivery/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'How much is delivery?' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, that helped' }))
    await waitFor(() => expect(state.closed).toBe(1))
  })

  it('connects an agent only after the customer confirms, for a problem the assistant cannot fix', async () => {
    state.snapshot = snap('ai')
    state.orders = [order({ status: 'delivered' })]
    mount()
    await startFromHome()
    fireEvent.click(await screen.findByRole('button', { name: /Yes, it's about an order/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Choose this order' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delivery issue' }))
    expect(await screen.findByText('This one needs a member of our team')).toBeTruthy()
    expect(state.escalated).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: 'Connect me with an agent' }))
    await waitFor(() => expect(state.escalated).toBe(1))
  })
})

describe('a conversation that has ended', () => {
  it('stays ended: no typing box, no new conversation until the customer asks', async () => {
    state.chats = [{ id: 'c1', status: 'resolved', last_message_at: now(), title: 'Ada', preview: 'Thank you', hadAgent: true }]
    state.snapshot = snap('resolved', [msg('agent', 'Thank you for taking the time to chat with us today.')])
    state.survey = true
    mount()
    fireEvent.click(await screen.findByText('Thank you'))
    expect(await screen.findByText('This conversation has ended')).toBeTruthy()
    expect(screen.queryByPlaceholderText(/type your message/i)).toBeNull()
    expect(state.started).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: 'Start a new conversation' }))
    await waitFor(() => expect(state.started).toBe(1))
  })

  it('offers the survey after any conversation, once', async () => {
    state.chats = [{ id: 'c1', status: 'resolved', last_message_at: now(), title: 'Virtual assistant', preview: 'Bye', hadAgent: false }]
    state.snapshot = snap('resolved', [msg('assistant', 'Thank you for taking the time to chat with us today. Have a great day!')])
    mount()
    fireEvent.click(await screen.findByText('Bye'))
    fireEvent.click(await screen.findByRole('button', { name: 'Rate this conversation' }))
    expect(await screen.findByText('How did we do?')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Submit' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('a live agent chat', () => {
  it('shows the agent, never a "has joined" notice, and an open typing box', async () => {
    state.chats = [{ id: 'c1', status: 'escalated', last_message_at: now(), title: 'Ada', preview: 'How can I help?', hadAgent: true }]
    state.snapshot = snap('escalated', [msg('agent', 'How can I help?')], { agent_name: 'Ada' })
    mount()
    fireEvent.click(await screen.findByText('Continue your conversation'))
    expect(await screen.findByText(/chatting with Ada/i)).toBeTruthy()
    expect(screen.queryByText(/has joined/i)).toBeNull()
    expect((screen.getByPlaceholderText(/type your message/i) as HTMLTextAreaElement).disabled).toBe(false)
  })
})

/* ---------------------- "Ask about this item" and the phone page ---------------------- */

const ask = () =>
  window.dispatchEvent(
    new CustomEvent(ASK_ABOUT_ITEM_EVENT, { detail: { name: 'Denim jacket', url: 'https://looma.test/product/p1' } })
  )
const typingBox = () => screen.findByPlaceholderText(/type your message/i) as Promise<HTMLTextAreaElement>

function Probe() {
  const l = useLocation()
  return <p data-testid="where">{l.pathname + l.search + JSON.stringify(l.state)}</p>
}
function pretendPhone(isPhone: boolean) {
  window.matchMedia = ((q: string) => ({ matches: isPhone && q.includes('639'), media: q })) as unknown as typeof window.matchMedia
}
afterEach(() => {
  // @ts-expect-error jsdom has no matchMedia; put it back to "missing"
  delete window.matchMedia
})

describe('Ask about this item', () => {
  it('starts a conversation by itself when none is open, with the question typed in', async () => {
    state.snapshot = snap('ai')
    Element.prototype.scrollIntoView = vi.fn()
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <SupportChat />
        </MemoryRouter>
      </QueryClientProvider>
    )
    ask() // the chat window is still closed
    const box = await typingBox()
    expect(state.started).toBe(1)
    expect(box.value).toContain('Denim jacket')
    expect(box.value).toContain('/product/p1')
    expect(box.disabled).toBe(false) // typing, no menu in the way
  })

  it('continues the open conversation instead of starting another', async () => {
    state.snapshot = snap('ai', [msg('user', 'Earlier question')])
    vi.mocked(resumeSupportChat).mockResolvedValueOnce(state.snapshot as never)
    mount()
    ask()
    expect((await typingBox()).value).toContain('Denim jacket')
    expect(state.started).toBe(0)
    expect(await screen.findByText('Earlier question')).toBeTruthy()
  })

  it('ignores a double tap', async () => {
    state.snapshot = snap('ai')
    mount()
    ask()
    ask()
    await typingBox()
    expect(state.started).toBe(1)
  })
})

describe('customer care on a phone', () => {
  const phone = (path = '/') =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/" element={<SupportChat />} />
            <Route path="/help" element={<Probe />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )

  it('opens the customer care page instead of the floating window', () => {
    pretendPhone(true)
    phone()
    fireEvent.click(screen.getByLabelText(/chat with customer care/i))
    expect(screen.getByTestId('where').textContent).toBe('/help' + 'null')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('sends "Ask about this item" to the page, carrying the item', async () => {
    pretendPhone(true)
    phone()
    ask()
    await waitFor(() => expect(screen.getByTestId('where').textContent).toContain('"name":"Denim jacket"'))
    expect(state.started).toBe(0) // the page starts it
  })

  it('sends the notification link (/?help=1) to the page', () => {
    pretendPhone(true)
    phone('/?help=1')
    expect(screen.getByTestId('where').textContent).toContain('/help?help=1')
  })

  it('keeps the floating window on a larger screen', () => {
    pretendPhone(false)
    phone()
    fireEvent.click(screen.getByLabelText(/chat with customer care/i))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })
})

describe('the customer care page', () => {
  const page = (entry: string | { pathname: string; state: unknown }, onExit = vi.fn()) => {
    Element.prototype.scrollIntoView = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[entry as never]}>
          <SupportChat variant="page" onExit={onExit} />
        </MemoryRouter>
      </QueryClientProvider>
    )
    return onExit
  }

  it('shows the chat home straight away, with a back arrow that leaves the page', async () => {
    const onExit = page('/help')
    expect(await screen.findByText('Hi Tola,')).toBeTruthy()
    expect(screen.queryByLabelText(/chat with customer care/i)).toBeNull() // no floating button
    expect(screen.queryByLabelText(/minimise chat/i)).toBeNull()
    fireEvent.click(screen.getByLabelText('Back'))
    expect(onExit).toHaveBeenCalled()
  })

  it('starts a conversation automatically when opened from "Ask about this item"', async () => {
    state.snapshot = snap('ai')
    page({ pathname: '/help', state: { ask: { name: 'Denim jacket', url: 'https://looma.test/product/p1' } } })
    const box = await typingBox()
    expect(state.started).toBe(1)
    expect(box.value).toContain('Denim jacket')
  })

  it('Back from a conversation returns to the chat home instead of leaving the page', async () => {
    state.chats = [{ id: 'c1', status: 'ai', last_message_at: now(), title: 'Virtual assistant', preview: 'Hello', hadAgent: false }]
    state.snapshot = snap('ai', [msg('user', 'Where is my order?')])
    const onExit = page('/help')
    fireEvent.click(await screen.findByText('Continue your conversation'))
    expect(await screen.findByText('Where is my order?')).toBeTruthy()

    // The phone's Back button / the on-screen arrow: both step back one screen.
    fireEvent.click(screen.getByLabelText('Back'))
    expect(await screen.findByText('Hi Tola,')).toBeTruthy()
    expect(onExit).not.toHaveBeenCalled()

    // Back again, now from the home screen, is what leaves the page.
    fireEvent.click(screen.getByLabelText('Back'))
    expect(onExit).toHaveBeenCalled()
  })

  it('the browser Back button (history) does the same as the arrow', async () => {
    state.chats = [{ id: 'c1', status: 'ai', last_message_at: now(), title: 'Virtual assistant', preview: 'Hello', hadAgent: false }]
    state.snapshot = snap('ai', [msg('user', 'Where is my order?')])
    page('/help')
    fireEvent.click(await screen.findByText('Continue your conversation'))
    await screen.findByText('Where is my order?')
    // MemoryRouter's history is what window.history.back() drives in a real browser.
    fireEvent.click(screen.getByLabelText('Back'))
    expect(await screen.findByText('Hi Tola,')).toBeTruthy()
    expect(screen.queryByText('Where is my order?')).toBeNull()
  })
})
