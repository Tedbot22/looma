// Everything about "the network is slow, down or flaky" lives here, so the rest of the app can stay simple:
//
//   1. createTimeoutFetch()  every request to Supabase gets a deadline, so a bad connection ends in a clear
//                            error instead of a spinner that never stops.
//   2. connection store      tells the UI if the customer is offline, on a slow connection, or if requests
//                            keep failing even though the phone says it is online (weak signal, captive wifi).
//   3. classifyFailure()     turns any thrown thing into "offline" | "timeout" | "network" | "other", and
//                            friendlyMessage() into words a customer understands.

import { useSyncExternalStore } from 'react'

/* ------------------------------ errors ------------------------------ */

export type FailureKind = 'offline' | 'timeout' | 'network' | 'other'

export const MESSAGES = {
  offline: "You're offline. Check your internet connection and try again.",
  timeout: 'This is taking longer than expected. Your connection may be slow, so please try again.',
  network: "We couldn't reach Looma. Check your connection and try again.",
} as const

// Thrown for any request that could not be completed because of the connection (not because the server said no).
// Its message is already written for customers, so `(err as Error).message` in a toast is always fine.
export class ConnectionError extends Error {
  readonly kind: Exclude<FailureKind, 'other'>
  constructor(kind: Exclude<FailureKind, 'other'>) {
    super(MESSAGES[kind])
    this.name = 'ConnectionError'
    this.kind = kind
  }
}

// What the fetch wrapper throws when the deadline passes. `code` is copied into Supabase's error objects.
export class RequestTimeoutError extends Error {
  readonly code = 'REQUEST_TIMEOUT'
  readonly afterMs: number
  constructor(afterMs: number) {
    super(`Request timed out after ${afterMs}ms`)
    this.name = 'RequestTimeoutError'
    this.afterMs = afterMs
  }
}

const TIMEOUT_PATTERN = /RequestTimeoutError|REQUEST_TIMEOUT|timed? ?out/i
const NETWORK_PATTERN =
  /failed to fetch|networkerror|network request failed|load failed|fetch failed|failed to send a request|AuthRetryableFetchError|ERR_INTERNET|ERR_NETWORK|ECONNRESET|ENOTFOUND/i

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false

export function classifyFailure(err: unknown): FailureKind {
  if (err instanceof ConnectionError) return err.kind
  const e = err as { name?: unknown; code?: unknown; message?: unknown; status?: unknown } | null
  if (e?.code === '57014') return 'other' // the database's own "statement timeout": not a connection problem
  const text = `${e?.name ?? ''} ${e?.code ?? ''} ${typeof e?.message === 'string' ? e.message : ''}`
  if (TIMEOUT_PATTERN.test(text)) return 'timeout'
  // Supabase's auth client reports "could not reach the server" as status 0.
  if (NETWORK_PATTERN.test(text) || e?.status === 0) return isOffline() ? 'offline' : 'network'
  return 'other'
}

// True when the request probably never completed, so trying again is sensible (and, for an order, so we
// must check what happened before trying again).
export const isConnectionFailure = (err: unknown) => classifyFailure(err) !== 'other'

// A customer-friendly sentence for connection problems, or null when it is some other kind of error.
export function friendlyMessage(err: unknown): string | null {
  const kind = classifyFailure(err)
  return kind === 'other' ? null : MESSAGES[kind]
}

/* ------------------------------ connection state ------------------------------ */

export interface ConnectionState {
  online: boolean
  /** Some request has been waiting longer than SLOW_AFTER_MS. */
  slow: boolean
  /** Several requests in a row failed to reach the server, even though the device says it's online. */
  failing: boolean
}

export const SLOW_AFTER_MS = 6_000
const FAILING_AFTER = 2 // consecutive connection failures before we say "trouble connecting"

let state: ConnectionState = {
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  slow: false,
  failing: false,
}
const listeners = new Set<() => void>()
let slowCount = 0
let consecutiveFailures = 0

function set(patch: Partial<ConnectionState>) {
  const next = { ...state, ...patch }
  if (next.online === state.online && next.slow === state.slow && next.failing === state.failing) return
  state = next
  listeners.forEach((l) => l())
}

export const getConnection = () => state
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useConnection = (): ConnectionState => useSyncExternalStore(subscribe, getConnection, getConnection)

function recordSuccess() {
  consecutiveFailures = 0
  set({ failing: false, online: true })
}

function recordFailure(kind: FailureKind) {
  if (kind === 'other') return
  consecutiveFailures++
  if (consecutiveFailures >= FAILING_AFTER) set({ failing: true })
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    consecutiveFailures = 0
    set({ online: true, failing: false })
  })
  window.addEventListener('offline', () => set({ online: false }))
}

// Test helper: back to a clean slate.
export function resetConnection(online = true) {
  slowCount = 0
  consecutiveFailures = 0
  state = { online, slow: false, failing: false }
  listeners.forEach((l) => l())
}

/* ------------------------------ fetch with a deadline ------------------------------ */

// How long each kind of request may take before we give up. Uploads get far longer than reads.
export function timeoutFor(url: string): number {
  if (url.includes('/storage/v1/')) return 120_000 // photo and video uploads on a weak connection
  if (url.includes('/rpc/place_order')) return 45_000 // checkout: be patient, a wrong "failed" here is costly
  if (url.includes('/functions/v1/')) return 40_000 // payments, delivery prices, notifications
  return 25_000
}

const urlOf = (input: RequestInfo | URL) =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

export function createTimeoutFetch(base: typeof fetch = (...args) => fetch(...args)): typeof fetch {
  return async (input, init) => {
    const url = urlOf(input)
    const ms = timeoutFor(url)
    const controller = new AbortController()
    const outer = init?.signal
    const abortWithOuter = () => controller.abort(outer?.reason)
    if (outer?.aborted) abortWithOuter()
    else outer?.addEventListener('abort', abortWithOuter, { once: true })

    let timedOut = false
    const deadline = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, ms)
    let slowMarked = false
    const slowTimer = setTimeout(() => {
      slowMarked = true
      slowCount++
      set({ slow: true })
    }, SLOW_AFTER_MS)

    try {
      const response = await base(input, { ...init, signal: controller.signal })
      recordSuccess()
      return response
    } catch (err) {
      // A caller who cancelled on purpose (for example a search box that moved on) is not a failure.
      if (outer?.aborted && !timedOut) throw err
      const failure = timedOut ? new RequestTimeoutError(ms) : err
      recordFailure(classifyFailure(failure))
      throw failure
    } finally {
      clearTimeout(deadline)
      clearTimeout(slowTimer)
      outer?.removeEventListener('abort', abortWithOuter)
      if (slowMarked) {
        slowCount = Math.max(0, slowCount - 1)
        if (slowCount === 0) set({ slow: false })
      }
    }
  }
}

/* ------------------------------ waiting for the network ------------------------------ */

// Resolves when the device is back online (immediately if it already is), or after `maxMs`, whichever is first.
export function whenOnline(maxMs = 30_000): Promise<void> {
  if (!isOffline()) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      window.removeEventListener('online', done)
      resolve()
    }
    const timer = setTimeout(done, maxMs)
    window.addEventListener('online', done, { once: true })
  })
}

// Like React.lazy's import(), but a page that fails to download (weak signal) is retried a couple of times,
// and if the phone is offline it waits for the connection first. A page that is genuinely gone still fails.
export async function importWithRetry<T>(load: () => Promise<T>, attempts = 3, delayMs = 1_000): Promise<T> {
  let lastError: unknown
  for (let i = 0; i < attempts; i++) {
    try {
      await whenOnline()
      return await load()
    } catch (err) {
      lastError = err
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs * (i + 1)))
    }
  }
  throw lastError
}
