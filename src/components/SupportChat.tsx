import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  HeartHandshake,
  Lock,
  MessageCircle,
  Package,
  Send,
  ThumbsDown,
  ThumbsUp,
  Truck,
  Undo2,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../context/AuthContext'
import { useProfile } from '../hooks/useProfile'
import { useAppSettings } from '../hooks/useAppSettings'
import { STORE_NAME } from '../config'
import LoomaLogo from './LoomaLogo'
import { ASK_ABOUT_ITEM_EVENT } from '../lib/askAboutItem'
import {
  addGuidedMessages,
  closeMySupportChat,
  escalateSupportChat,
  fetchHelpOrders,
  fetchMyChats,
  getSupportChat,
  hasAnsweredSurvey,
  resumeSupportChat,
  sendSupportMessage,
  startSupportChat,
  submitSurvey,
  type HelpOrder,
  type MyChat,
} from '../api/support'
import { fetchDeliveredAt, fetchMyReturns } from '../api/returns'
import { locksTyping, promptFor, step, STATUS_TEXT, type FlowState, type HelpContext } from '../lib/helpFlow'
import { MAX_SUPPORT_MESSAGE, type SupportMessage, type SupportSnapshot } from '../lib/support'
import { formatNaira } from '../lib/format'

type View = 'home' | 'chat' | 'survey'
// The home screen's topic tiles: each starts a conversation already at that topic.
const TILES = [
  { id: 'orders', label: 'My orders', icon: Package, option: 'yes_order', from: 'root' },
  { id: 'delivery', label: 'Delivery', icon: Truck, option: 'delivery', from: 'main_menu' },
  { id: 'payments', label: 'Payments', icon: CreditCard, option: 'payments', from: 'main_menu' },
  { id: 'returns', label: 'Returns', icon: Undo2, option: 'returns', from: 'main_menu' },
] as const

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit' })
const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000))
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`
}

// The customer care window for signed-in customers.
//   Home   - start a conversation (or continue the open one), topic tiles, and past conversations.
//   Chat   - the virtual assistant offers menus and answers; the customer taps. Typing is locked while a menu is
//            showing, and unlocks when the assistant asks for a written question. A person is only brought in when
//            the problem is beyond the assistant, and replies live in this same window.
//   Survey - a short survey once a conversation has ended.
// Nothing here starts a conversation by itself, except "Ask about this item" (the customer asked to talk, so one is
// started if none is open). A closed conversation stays closed until the customer starts a new one.
//
// Two ways to show it:
//   widget - the floating window on larger screens (the default).
//   page   - the same chat filling the screen, used by the /help page. On a phone every way into customer care
//            (the Help button, "Ask about this item", a notification) goes to that page instead of the window.
const PHONE_QUERY = '(max-width: 639px)' // the same breakpoint as Tailwind's `sm:` used below
const isPhone = () => typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches

type AskState = { ask?: { name: string; url: string } } | null

export default function SupportChat({ variant = 'widget', onExit }: { variant?: 'widget' | 'page'; onExit?: () => void }) {
  const isPage = variant === 'page'
  const navigate = useNavigate()
  const location = useLocation()
  const { user } = useAuth()
  const { data: profile } = useProfile()
  const { data: settings } = useAppSettings()
  const queryClient = useQueryClient()
  const [windowOpen, setOpen] = useState(false)
  const open = isPage || windowOpen // the page is always "open"
  const [view, setView] = useState<View>('home')
  const [viewId, setViewId] = useState<string | null>(null) // the conversation on screen
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const [flow, setFlow] = useState<FlowState | null>(null) // which menu is showing
  const [orderLink, setOrderLink] = useState<{ label: string; to: string } | null>(null)
  const [guidedBusy, setGuidedBusy] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const rootShownFor = useRef<string | null>(null)
  const autostart = useRef<{ from: FlowState['node']; option: string } | null>(null)
  const asking = useRef(false) // an "Ask about this item" is being set up (ignores a double tap)
  const askHandledFor = useRef<string | null>(null) // the page visit whose "ask" has been dealt with
  const listKey = ['support-list', user?.id]
  const chatKey = (id: string | null) => ['support-chat', user?.id, id]

  const list = useQuery({
    queryKey: listKey,
    queryFn: fetchMyChats,
    enabled: !!user && open,
    staleTime: 0,
    refetchInterval: view === 'home' ? 15_000 : false,
  })
  const openChat: MyChat | undefined = list.data?.find((c) => c.status !== 'resolved')

  const convo = useQuery({
    queryKey: chatKey(viewId),
    queryFn: () => getSupportChat(viewId!),
    enabled: !!user && open && view !== 'home' && !!viewId,
    staleTime: 0,
    // While a person is on the other end, check for their replies every few seconds.
    refetchInterval: (q) => (q.state.data?.conversation.status === 'escalated' ? 4000 : false),
  })
  const snap = convo.data
  const messages: SupportMessage[] = snap?.messages ?? []
  const status = snap?.conversation.status
  const conversationId = snap?.conversation.id ?? viewId ?? undefined
  const escalated = status === 'escalated'
  const closed = status === 'resolved'
  const agentName = snap?.conversation.agent_name ?? null

  // Orders, for "which order is this about?" and the answers about one order. Loaded only while the assistant is helping.
  const assisting = view === 'chat' && status === 'ai'
  const orders = useQuery({
    queryKey: ['help-orders', user?.id],
    queryFn: fetchHelpOrders,
    enabled: !!user && assisting,
    staleTime: 30_000,
  })
  const deliveredIds = (orders.data ?? []).filter((o) => o.status === 'delivered').map((o) => o.id)
  const delivered = useQuery({
    queryKey: ['help-delivered', deliveredIds.join(',')],
    queryFn: () => fetchDeliveredAt(deliveredIds),
    enabled: assisting && deliveredIds.length > 0,
  })
  const returns = useQuery({ queryKey: ['my-returns'], queryFn: fetchMyReturns, enabled: !!user && assisting })
  const helpCtx: HelpContext = useMemo(
    () => ({
      orders: orders.data ?? [],
      returnWindowDays: Number(settings?.return_window_days) > 0 ? Number(settings?.return_window_days) : 3,
      deliveredAt: delivered.data ?? {},
      returns: (returns.data ?? []).map((r) => ({ order_id: r.order_id, status: r.status })),
    }),
    [orders.data, settings?.return_window_days, delivered.data, returns.data]
  )

  const survey = useQuery({
    queryKey: ['support-survey', conversationId],
    queryFn: () => hasAnsweredSurvey(conversationId!),
    enabled: !!conversationId && closed,
  })
  const surveyDue = closed && survey.data === false

  const send = useMutation({
    mutationFn: sendSupportMessage,
    onSettled: () => setPending(null),
    onSuccess: (snapshot) => queryClient.setQueryData<SupportSnapshot>(chatKey(viewId), snapshot),
    onError: (e: Error) => {
      toast.error(e.message)
      void queryClient.invalidateQueries({ queryKey: chatKey(viewId) }) // it may have ended while the customer was typing
    },
  })
  const escalate = useMutation({
    mutationFn: escalateSupportChat,
    onSuccess: (snapshot) => queryClient.setQueryData<SupportSnapshot>(chatKey(viewId), snapshot),
    onError: (e: Error) => toast.error(e.message),
  })
  const begin = useMutation({
    mutationFn: startSupportChat,
    onSuccess: (snapshot) => {
      queryClient.setQueryData<SupportSnapshot>(chatKey(snapshot.conversation.id), snapshot)
      void queryClient.invalidateQueries({ queryKey: listKey })
      setViewId(snapshot.conversation.id)
      setFlow(null)
      setOrderLink(null)
      setView('chat')
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const busy = send.isPending || escalate.isPending || guidedBusy
  const menu = flow ? promptFor(flow) : null
  const promptActive = locksTyping(flow) && status === 'ai'

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length, pending, view, busy, flow])

  // A brand-new, empty conversation with the assistant opens with its first question (once per conversation).
  useEffect(() => {
    if (view !== 'chat' || status !== 'ai' || messages.length > 0 || !conversationId) return
    if (rootShownFor.current === conversationId || autostart.current) return
    rootShownFor.current = conversationId
    setFlow({ node: 'root' })
  }, [view, status, messages.length, conversationId])

  // When the conversation ends, refresh the list so "Start a new conversation" unlocks. Menus go away.
  useEffect(() => {
    if (closed) {
      setFlow(null)
      void queryClient.invalidateQueries({ queryKey: listKey })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closed])
  useEffect(() => {
    if (escalated) setFlow(null)
  }, [escalated])

  // A tile on the home screen starts a conversation and goes straight to that topic.
  useEffect(() => {
    if (!autostart.current || status !== 'ai' || !conversationId || messages.length > 0) return
    const go = autostart.current
    autostart.current = null
    rootShownFor.current = conversationId
    void choose(go.option, { node: go.from })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, conversationId, messages.length])

  // A phone notification about an agent's reply opens the store at /?help=1: continue the open conversation.
  // On a phone that means the customer care page.
  useEffect(() => {
    if (new URLSearchParams(location.search).get('help') !== '1') return
    if (!isPage && isPhone()) {
      navigate('/help?help=1', { replace: true })
      return
    }
    setOpen(true)
    void resumeSupportChat()
      .then((r) => {
        if (!r.conversation) return
        queryClient.setQueryData(chatKey(r.conversation.id), r)
        setViewId(r.conversation.id)
        setView('chat')
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // "Ask about this item": continue the open conversation, or, if none is open, start one automatically
  // (the customer asked to talk to us). The question is pre-typed so they only finish the sentence.
  async function askAbout(name: string, url: string) {
    if (asking.current) return
    asking.current = true
    setOpen(true)
    setDraft(`Hi, I have a question about "${name}" (${url}): `)
    try {
      const r = await resumeSupportChat()
      const snapshot = r.conversation ? (r as SupportSnapshot) : await startSupportChat()
      const id = snapshot.conversation.id
      queryClient.setQueryData(chatKey(id), snapshot)
      void queryClient.invalidateQueries({ queryKey: listKey })
      autostart.current = null
      rootShownFor.current = id // a question typed in words: skip the menus
      setViewId(id)
      setOrderLink(null)
      setFlow({ node: 'free' })
      setView('chat')
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      asking.current = false
    }
  }
  // Kept in a ref so the listener below always calls the latest version (it is added only when the customer changes).
  const askAboutRef = useRef(askAbout)
  askAboutRef.current = askAbout

  useEffect(() => {
    const onAsk = (e: Event) => {
      const { name, url } = (e as CustomEvent<{ name: string; url: string }>).detail
      if (!isPage && isPhone()) {
        navigate('/help', { state: { ask: { name, url } } satisfies AskState })
        return
      }
      void askAboutRef.current(name, url)
    }
    window.addEventListener(ASK_ABOUT_ITEM_EVENT, onAsk)
    return () => window.removeEventListener(ASK_ABOUT_ITEM_EVENT, onAsk)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The page was opened by "Ask about this item" on a phone: do it now, once per visit.
  useEffect(() => {
    const ask = (location.state as AskState)?.ask
    if (!isPage || !ask || !user || askHandledFor.current === location.key) return
    askHandledFor.current = location.key
    void askAboutRef.current(ask.name, ask.url)
    navigate(location.pathname + location.search, { replace: true, state: null }) // a refresh must not ask again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPage, user, location.key])

  // Phone page only: each step into the chat (home -> conversation -> survey) is a real history entry, so the phone's
  // Back button (and the browser's) steps back inside customer care instead of leaving the whole page.
  // The screen is remembered in the entry's state, which is what Back and Forward restore.
  const historyView: View = (location.state as { careView?: View } | null)?.careView ?? 'home'
  useEffect(() => {
    if (!isPage || view === historyView) return
    navigate(location.pathname + location.search, {
      state: { ...((location.state as object | null) ?? {}), careView: view },
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]) // pushes on a screen change made inside the chat
  const firstSync = useRef(true)
  useEffect(() => {
    if (firstSync.current) {
      // A reload or a fresh visit lands on the home screen, so forget a screen remembered by an old entry.
      firstSync.current = false
      if (isPage && historyView !== 'home') {
        navigate(location.pathname + location.search, {
          replace: true,
          state: { ...((location.state as object | null) ?? {}), careView: 'home' },
        })
      }
      return
    }
    if (!isPage || view === historyView) return
    setView(historyView)
    if (historyView === 'home') {
      setFlow(null)
      void queryClient.invalidateQueries({ queryKey: listKey })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]) // follows Back / Forward

  if (!user) return null

  // Taps on a menu option: save what the customer "said" and the assistant's answer, then show the next menu.
  async function choose(optionId: string, from: FlowState | null = flow) {
    if (!from || !conversationId || guidedBusy) return
    // The orders are needed for most steps: wait for them if they have not arrived yet.
    const ordersNow: HelpOrder[] =
      orders.data ?? (await queryClient.fetchQuery({ queryKey: ['help-orders', user?.id], queryFn: fetchHelpOrders }))
    const ctx = { ...helpCtx, orders: ordersNow }
    const result = step(from, optionId, ctx)
    const lines = [
      { role: 'user' as const, content: result.user },
      ...result.bot.map((content) => ({ role: 'assistant' as const, content })),
    ].filter((m) => m.content)
    setGuidedBusy(true)
    try {
      if (lines.length) await addGuidedMessages(conversationId, lines)
      queryClient.setQueryData<SupportSnapshot>(chatKey(viewId ?? conversationId), (old) =>
        old
          ? {
              ...old,
              messages: [
                ...old.messages,
                ...lines.map((m, i) => ({
                  id: `local-${Date.now()}-${i}`,
                  role: m.role,
                  content: m.content,
                  created_at: new Date().toISOString(),
                })),
              ],
            }
          : old
      )
      if (result.close) {
        await closeMySupportChat(conversationId)
        await queryClient.invalidateQueries({ queryKey: chatKey(viewId ?? conversationId) })
        return
      }
      setOrderLink(result.link ?? null)
      setFlow(result.next)
      if (result.escalate) escalate.mutate()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setGuidedBusy(false)
    }
  }

  function sendText(text: string) {
    const value = text.trim()
    if (!value || busy || promptActive) return
    setPending(value)
    send.mutate(value)
  }
  function submit() {
    if (!draft.trim()) return
    const value = draft
    setDraft('')
    sendText(value)
  }

  // Starting is only possible when no conversation is open (the buttons are disabled otherwise, and the database
  // allows one open conversation per customer).
  function startNew(tile?: (typeof TILES)[number]) {
    if (openChat || list.isLoading || begin.isPending) return
    autostart.current = tile ? { from: tile.from, option: tile.option } : null
    begin.mutate()
  }
  function openConversation(c: MyChat) {
    setFlow(null)
    setOrderLink(null)
    rootShownFor.current = c.id
    setViewId(c.id)
    setView('chat')
  }
  // Going back a screen. On the phone page this steps back through the history entries made above, so the
  // stack stays tidy and the Back button and the on-screen arrow always agree.
  function toView(next: View) {
    const depth = { home: 0, chat: 1, survey: 2 }
    const steps = depth[view] - depth[next]
    if (isPage && steps > 0 && historyView === view) {
      navigate(-steps)
      return
    }
    setView(next)
    if (next === 'home') {
      setFlow(null)
      void queryClient.invalidateQueries({ queryKey: listKey })
    }
  }
  const goHome = () => toView('home')

  if (!open) {
    return (
      <button
        onClick={() => (isPhone() ? navigate('/help') : setOpen(true))}
        aria-label="Chat with customer care"
        className="fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-full bg-brand px-4 py-3 text-sm font-semibold text-white shadow-lg hover:bg-brand-light sm:left-6"
      >
        <MessageCircle size={20} /> Help
      </button>
    )
  }

  const firstName = (profile?.full_name ?? '').trim().split(/\s+/)[0]

  return (
    <div
      role="dialog"
      aria-label="Customer care chat"
      className={
        isPage
          ? 'flex h-full flex-col overflow-hidden bg-white'
          : 'fixed inset-x-0 bottom-0 z-50 flex h-[82vh] flex-col overflow-hidden rounded-t-3xl border border-gray-200 bg-white shadow-2xl sm:inset-x-auto sm:bottom-6 sm:left-6 sm:h-[38rem] sm:w-96 sm:rounded-3xl'
      }
    >
      <Header
        // On the page, "back" from the home screen leaves the page, so there is no separate minimise button.
        onBack={view === 'home' ? (isPage ? onExit : undefined) : view === 'survey' ? () => toView('chat') : goHome}
        onClose={isPage ? undefined : () => setOpen(false)}
        subtitle={
          view === 'home'
            ? 'We usually reply instantly'
            : escalated
              ? agentName
                ? `With ${agentName}`
                : 'Waiting for an agent'
              : closed
                ? 'Conversation ended'
                : 'Virtual assistant'
        }
        live={view !== 'home' && !closed}
      />

      {view === 'home' && (
        <Home
          name={firstName}
          chats={list.data ?? []}
          loading={list.isLoading}
          hasOpen={!!openChat}
          starting={begin.isPending}
          onStart={() => startNew()}
          onTile={startNew}
          onOpen={openConversation}
        />
      )}

      {view === 'survey' && conversationId && (
        <Survey
          onSubmit={async (satisfied, resolved, comment) => {
            await submitSurvey(conversationId, satisfied, resolved, comment)
            await queryClient.invalidateQueries({ queryKey: ['support-survey', conversationId] })
            toast.success('Thank you for your feedback!')
            toView('chat')
          }}
        />
      )}

      {view === 'chat' && (
        <>
          <div className="flex-1 space-y-4 overflow-y-auto bg-white px-4 py-4">
            <Bubble
              role="assistant"
              text={`Hi${firstName ? ` ${firstName}` : ''}, I'm ${STORE_NAME}'s virtual assistant. I'm here to answer your questions.`}
            />
            {convo.isLoading && <p className="text-center text-xs text-gray-400">Loading…</p>}
            {convo.error && <p className="text-center text-xs text-red-600">Couldn't load this conversation. Please try again.</p>}

            {messages.map((m) => (
              <Bubble key={m.id} role={m.role} text={m.content} name={m.sender_name} at={m.created_at} />
            ))}
            {pending && <Bubble role="user" text={pending} />}
            {(send.isPending || (guidedBusy && !pending)) && <TypingDots />}

            {!busy && flow?.node === 'pick_order' && status === 'ai' && (
              <OrderPicker
                orders={orders.data ?? []}
                loading={orders.isLoading}
                onPick={(id) => void choose(id)}
                onBack={() => void choose('back')}
              />
            )}
            {!busy && menu && status === 'ai' && (
              <Menu title={menu.title}>
                {menu.options.map((o) => (
                  <Choice key={o.id} onClick={() => void choose(o.id)}>
                    {o.label}
                  </Choice>
                ))}
                {orderLink && flow?.node === 'followup' && (
                  <Link
                    to={orderLink.to}
                    onClick={() => setOpen(false)}
                    className="mt-1 block rounded-full border border-dashed border-brand/40 px-4 py-2 text-center text-sm font-medium text-brand hover:bg-brand/5"
                  >
                    {orderLink.label}
                  </Link>
                )}
              </Menu>
            )}
            {!busy && orderLink && flow?.node === 'needs_agent' && (
              <Link
                to={orderLink.to}
                onClick={() => setOpen(false)}
                className="ml-9 inline-block rounded-full border border-dashed border-brand/40 px-4 py-2 text-sm font-medium text-brand hover:bg-brand/5"
              >
                {orderLink.label}
              </Link>
            )}

            {surveyDue && (
              <Menu title="How did we do?" note="Two quick questions help us improve our service.">
                <button
                  type="button"
                  onClick={() => setView('survey')}
                  className="w-full rounded-full bg-brand px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-light"
                >
                  Rate this conversation
                </button>
              </Menu>
            )}
            <div ref={bottomRef} />
          </div>

          {escalated && (
            <p className="flex items-start gap-2 border-t border-amber-100 bg-amber-50 px-4 py-2 text-xs text-amber-800">
              <HeartHandshake size={16} className="mt-0.5 shrink-0" />
              {agentName
                ? `You're chatting with ${agentName} from customer care.`
                : 'An agent has been notified and will contact you soon.'}
            </p>
          )}

          {closed ? (
            // The conversation has ended: no typing box. A new one starts only when the customer chooses to.
            <div className="border-t border-gray-100 bg-gray-50 px-4 py-4 text-center">
              <p className="flex items-center justify-center gap-1.5 text-sm font-medium text-gray-700">
                <Check size={16} className="text-green-600" /> This conversation has ended
              </p>
              <button
                type="button"
                onClick={() => startNew()}
                disabled={!!openChat || begin.isPending}
                className="mt-3 w-full rounded-full border-2 border-brand py-2.5 text-sm font-semibold text-brand hover:bg-brand hover:text-white disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-brand"
              >
                {begin.isPending ? 'Starting…' : 'Start a new conversation'}
              </button>
            </div>
          ) : (
            <div className={`border-t border-gray-100 bg-white p-3 ${isPage ? 'pb-[max(0.75rem,env(safe-area-inset-bottom))]' : ''}`}>
              {status === 'ai' && !promptActive && flow?.node === 'free' && !busy && (
                <button onClick={() => setFlow({ node: 'main_menu' })} className="mb-2 text-xs font-medium text-brand underline">
                  Back to main menu
                </button>
              )}
              {status === 'ai' && !flow && messages.length > 0 && !busy && (
                <button onClick={() => setFlow({ node: 'main_menu' })} className="mb-2 text-xs font-medium text-brand underline">
                  Show the main menu
                </button>
              )}
              <div className="flex items-end gap-2">
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      submit()
                    }
                  }}
                  maxLength={MAX_SUPPORT_MESSAGE}
                  rows={1}
                  // Nothing can be typed while the assistant is working on a reply or showing a menu.
                  disabled={busy || promptActive}
                  placeholder={promptActive ? 'Choose an option above to continue' : busy ? 'Please wait…' : 'Type your message…'}
                  className="max-h-28 min-h-10 flex-1 resize-none rounded-2xl border border-gray-200 px-4 py-2.5 text-sm outline-none focus:border-brand disabled:bg-gray-50 disabled:text-gray-400"
                />
                <button
                  onClick={submit}
                  disabled={busy || promptActive || !draft.trim()}
                  aria-label="Send"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand text-white hover:bg-brand-light disabled:opacity-30"
                >
                  {promptActive ? <Lock size={16} /> : <Send size={17} />}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/* ------------------------------ header and home ------------------------------ */

function Header({ onBack, onClose, subtitle, live }: { onBack?: () => void; onClose?: () => void; subtitle: string; live: boolean }) {
  return (
    <div className="flex items-center gap-3 border-b border-gray-100 bg-white px-4 py-3">
      {onBack && (
        <button onClick={onBack} aria-label="Back" className="-ml-1 rounded-full p-1.5 text-gray-600 hover:bg-gray-100">
          <ArrowLeft size={20} />
        </button>
      )}
      <LoomaLogo size={36} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold leading-tight">{STORE_NAME} Care</p>
        <p className="flex items-center gap-1.5 text-xs leading-tight text-gray-500">
          {live && <span className="h-1.5 w-1.5 rounded-full bg-green-500" />}
          {subtitle}
        </p>
      </div>
      {onClose && (
        <button onClick={onClose} aria-label="Minimise chat" className="rounded-full p-1.5 text-gray-500 hover:bg-gray-100">
          <ChevronDown size={22} />
        </button>
      )}
    </div>
  )
}

function Home({
  name,
  chats,
  loading,
  hasOpen,
  starting,
  onStart,
  onTile,
  onOpen,
}: {
  name: string
  chats: MyChat[]
  loading: boolean
  hasOpen: boolean
  starting: boolean
  onStart: () => void
  onTile: (t: (typeof TILES)[number]) => void
  onOpen: (c: MyChat) => void
}) {
  const open = chats.find((c) => c.status !== 'resolved')
  const past = chats.filter((c) => c.status === 'resolved')
  return (
    <div className="flex-1 overflow-y-auto px-5 py-5">
      <h2 className="text-2xl font-bold leading-tight">Hi{name ? ` ${name}` : ''},</h2>
      <p className="text-gray-500">how can we help today?</p>

      {open ? (
        <button
          type="button"
          onClick={() => onOpen(open)}
          className="mt-5 flex w-full items-center gap-3 rounded-2xl bg-brand/5 p-4 text-left ring-1 ring-brand/15 hover:bg-brand/10"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand text-white">
            <MessageCircle size={18} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">Continue your conversation</span>
            <span className="block truncate text-xs text-gray-500">{open.preview}</span>
          </span>
          <ChevronRight size={18} className="shrink-0 text-brand" />
        </button>
      ) : (
        <button
          type="button"
          onClick={onStart}
          disabled={loading || starting}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-brand py-3.5 text-sm font-semibold text-white hover:bg-brand-light disabled:opacity-50"
        >
          <MessageCircle size={18} /> {starting ? 'Starting…' : 'Start a conversation'}
        </button>
      )}
      {hasOpen && <p className="mt-2 text-center text-xs text-gray-400">You can start a new conversation once this one ends.</p>}

      <p className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-gray-400">Quick help</p>
      <div className="grid grid-cols-2 gap-3">
        {TILES.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onTile(t)}
            disabled={hasOpen || loading || starting}
            className="flex items-center gap-2 rounded-2xl border border-gray-200 px-3 py-3 text-left text-sm font-medium text-gray-700 hover:border-brand hover:text-brand disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-gray-200 disabled:hover:text-gray-700"
          >
            <t.icon size={18} className="shrink-0 text-brand" /> {t.label}
          </button>
        ))}
      </div>

      <p className="mb-1 mt-6 text-xs font-semibold uppercase tracking-wide text-gray-400">Past conversations</p>
      {loading && <p className="text-xs text-gray-400">Loading…</p>}
      {!loading && past.length === 0 && <p className="text-sm text-gray-400">Nothing yet.</p>}
      <ul className="divide-y divide-gray-100">
        {past.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onOpen(c)} className="flex w-full items-center gap-3 py-3 text-left">
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{c.title}</span>
                <span className="block truncate text-xs text-gray-500">{c.preview}</span>
              </span>
              <span className="shrink-0 text-xs text-gray-400">{ago(c.last_message_at)}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-center text-[11px] text-gray-400">
        Read our{' '}
        <a href="/privacy" target="_blank" rel="noopener noreferrer" className="underline">
          privacy notice
        </a>
      </p>
    </div>
  )
}

/* ------------------------------ survey ------------------------------ */

function Survey({ onSubmit }: { onSubmit: (satisfied: boolean, resolved: boolean, comment: string) => Promise<void> }) {
  const [satisfied, setSatisfied] = useState<boolean | null>(null)
  const [resolved, setResolved] = useState<boolean | null>(null)
  const [comment, setComment] = useState('')
  const [saving, setSaving] = useState(false)
  const ready = satisfied !== null && resolved !== null

  return (
    <div className="flex-1 space-y-6 overflow-y-auto p-5">
      <div>
        <h2 className="text-xl font-bold">How did we do?</h2>
        <p className="mt-1 text-sm text-gray-500">Thank you for contacting us. Two quick questions help us look after you better.</p>
      </div>
      <Question label="Were you satisfied with the support you received today?" value={satisfied} onChange={setSatisfied} />
      <Question label="Did we resolve your issue?" value={resolved} onChange={setResolved} />
      <div>
        <label htmlFor="survey-comment" className="mb-1 block text-sm font-medium">
          Anything else you'd like to tell us? <span className="font-normal text-gray-400">(optional)</span>
        </label>
        <textarea
          id="survey-comment"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={500}
          rows={3}
          className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm outline-none focus:border-brand"
        />
      </div>
      <button
        type="button"
        disabled={!ready || saving}
        onClick={() => {
          setSaving(true)
          onSubmit(satisfied!, resolved!, comment.trim())
            .catch((e: Error) => toast.error(e.message))
            .finally(() => setSaving(false))
        }}
        className="w-full rounded-full bg-brand py-3 text-sm font-semibold text-white hover:bg-brand-light disabled:opacity-40"
      >
        {saving ? 'Sending…' : 'Submit'}
      </button>
    </div>
  )
}

function Question({ label, value, onChange }: { label: string; value: boolean | null; onChange: (v: boolean) => void }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">{label}</legend>
      <div className="grid grid-cols-2 gap-3">
        {([true, false] as const).map((v) => (
          <button
            key={String(v)}
            type="button"
            aria-pressed={value === v}
            onClick={() => onChange(v)}
            className={`flex items-center justify-center gap-2 rounded-xl border py-3 text-sm font-semibold ${value === v ? 'border-brand bg-brand text-white' : 'border-gray-200 text-gray-600 hover:border-brand'}`}
          >
            {v ? <ThumbsUp size={16} /> : <ThumbsDown size={16} />} {v ? 'Yes' : 'No'}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

/* ------------------------------ menus and messages ------------------------------ */

// A question from the assistant with choices. The typing box stays locked until one is chosen.
function Menu({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-end gap-2" role="group" aria-label={title}>
      <LoomaLogo size={28} />
      <div className="w-full max-w-[88%] rounded-2xl rounded-bl-md border border-brand/15 bg-white p-3 shadow-sm">
        <p className="px-1 pb-2 text-sm font-semibold">{title}</p>
        {note && <p className="px-1 pb-2 text-xs text-gray-500">{note}</p>}
        <div className="space-y-2">{children}</div>
      </div>
    </div>
  )
}

function Choice({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center justify-between gap-2 rounded-full border border-brand/25 bg-white px-4 py-2.5 text-left text-sm font-medium text-brand hover:bg-brand hover:text-white"
    >
      {children}
      <ChevronRight size={16} className="shrink-0 opacity-60" />
    </button>
  )
}

// The customer's latest orders, side by side, to pick the one the question is about.
function OrderPicker({
  orders,
  loading,
  onPick,
  onBack,
}: {
  orders: HelpOrder[]
  loading: boolean
  onPick: (id: string) => void
  onBack: () => void
}) {
  return (
    <div className="flex items-end gap-2" role="group" aria-label="Pick an order">
      <LoomaLogo size={28} />
      <div className="min-w-0 flex-1">
        {loading && <p className="text-xs text-gray-400">Looking up your orders…</p>}
        <ul className="no-scrollbar flex snap-x gap-3 overflow-x-auto pb-1">
          {orders.map((o) => (
            <li key={o.id} className="w-56 shrink-0 snap-start rounded-2xl border border-brand/15 bg-white p-3 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">Order #{o.order_number}</span>
                <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-medium capitalize text-gray-600">
                  {o.status.replace(/_/g, ' ')}
                </span>
              </div>
              <p className="mt-1 line-clamp-2 text-xs text-gray-500">{o.items.join(', ') || 'Items not available'}</p>
              <p className="mt-2 text-xs text-gray-500">
                {formatNaira(o.total)} · {new Date(o.created_at).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' })}
              </p>
              <p className="text-[11px] text-gray-400">{STATUS_TEXT[o.status]}</p>
              <button
                type="button"
                onClick={() => onPick(o.id)}
                className="mt-3 w-full rounded-full bg-brand py-2 text-xs font-semibold text-white hover:bg-brand-light"
              >
                Choose this order
              </button>
            </li>
          ))}
        </ul>
        <button type="button" onClick={onBack} className="mt-2 text-xs font-medium text-brand underline">
          None of these
        </button>
      </div>
    </div>
  )
}

function Bubble({ role, text, name, at }: { role: 'user' | 'assistant' | 'agent'; text: string; name?: string | null; at?: string }) {
  const mine = role === 'user'
  return (
    <div className={`flex items-end gap-2 ${mine ? 'justify-end' : 'justify-start'}`}>
      {!mine && <LoomaLogo size={28} />}
      <div className="max-w-[80%]">
        {role === 'agent' && <p className="mb-0.5 ml-1 text-[11px] font-medium text-gray-500">{name || 'Customer care'}</p>}
        <p
          className={`whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm ${
            mine ? 'rounded-br-md bg-brand text-white' : 'rounded-bl-md border border-brand/10 bg-brand/5 text-gray-900'
          }`}
        >
          {text}
        </p>
        {at && <p className={`mt-1 text-[11px] text-gray-400 ${mine ? 'text-right' : 'ml-1'}`}>{clock(at)}</p>}
      </div>
    </div>
  )
}

// Three bouncing dots while the assistant is replying.
function TypingDots() {
  return (
    <div className="flex items-end gap-2" role="status" aria-label="The assistant is typing">
      <LoomaLogo size={28} />
      <div className="flex items-center gap-1 rounded-2xl rounded-bl-md border border-brand/10 bg-brand/5 px-4 py-3">
        {[0, 150, 300].map((delay) => (
          <span key={delay} className="h-2 w-2 animate-bounce rounded-full bg-brand/40" style={{ animationDelay: `${delay}ms` }} />
        ))}
      </div>
    </div>
  )
}
