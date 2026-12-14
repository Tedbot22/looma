import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ConnectionError,
  RequestTimeoutError,
  SLOW_AFTER_MS,
  classifyFailure,
  createTimeoutFetch,
  friendlyMessage,
  getConnection,
  importWithRetry,
  resetConnection,
  timeoutFor,
} from './network'

describe('classifyFailure', () => {
  it('recognises timeouts, including ones wrapped by Supabase', () => {
    expect(classifyFailure(new RequestTimeoutError(1000))).toBe('timeout')
    expect(classifyFailure({ message: 'RequestTimeoutError: Request timed out after 25000ms', code: 'REQUEST_TIMEOUT' })).toBe('timeout')
  })
  it('recognises dropped connections', () => {
    expect(classifyFailure({ message: 'TypeError: Failed to fetch' })).toBe('network')
    expect(classifyFailure({ name: 'FunctionsFetchError', message: 'Failed to send a request to the Edge Function' })).toBe('network')
    expect(classifyFailure({ status: 0, message: 'x' })).toBe('network')
  })
  it('does not mistake database answers for connection problems', () => {
    expect(classifyFailure({ message: 'OUT_OF_STOCK', code: 'P0001' })).toBe('other')
    expect(classifyFailure({ message: 'canceling statement due to statement timeout', code: '57014' })).toBe('other')
    expect(friendlyMessage(new Error('boom'))).toBeNull()
  })
  it('keeps the kind of a ConnectionError', () => {
    expect(classifyFailure(new ConnectionError('offline'))).toBe('offline')
  })
})

describe('timeoutFor', () => {
  it('gives uploads and checkout more time than reads', () => {
    expect(timeoutFor('https://x.supabase.co/rest/v1/products')).toBe(25_000)
    expect(timeoutFor('https://x.supabase.co/rest/v1/rpc/place_order')).toBeGreaterThan(40_000)
    expect(timeoutFor('https://x.supabase.co/storage/v1/object/a')).toBeGreaterThan(60_000)
  })
})

describe('createTimeoutFetch', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetConnection()
  })
  afterEach(() => vi.useRealTimers())

  const hanging = (): typeof fetch => (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    })

  it('rejects with a timeout when the server never answers, and flags the slow connection meanwhile', async () => {
    const f = createTimeoutFetch(hanging())
    const result = f('https://x.supabase.co/rest/v1/products').catch((e) => e)
    await vi.advanceTimersByTimeAsync(SLOW_AFTER_MS + 1)
    expect(getConnection().slow).toBe(true)
    await vi.advanceTimersByTimeAsync(25_000)
    expect(await result).toBeInstanceOf(RequestTimeoutError)
    expect(getConnection().slow).toBe(false)
  })

  it('passes a normal answer through and clears the failing flag', async () => {
    const ok = createTimeoutFetch(async () => new Response('{}'))
    await expect(ok('https://x.supabase.co/rest/v1/a')).resolves.toBeInstanceOf(Response)
    expect(getConnection().failing).toBe(false)
  })

  it('says "trouble connecting" after repeated failures', async () => {
    const down = createTimeoutFetch(async () => {
      throw new TypeError('Failed to fetch')
    })
    await down('https://x.supabase.co/rest/v1/a').catch(() => {})
    expect(getConnection().failing).toBe(false)
    await down('https://x.supabase.co/rest/v1/a').catch(() => {})
    expect(getConnection().failing).toBe(true)
  })

  it('does not treat a caller-cancelled request as a failure', async () => {
    const controller = new AbortController()
    const f = createTimeoutFetch(hanging())
    const result = f('https://x.supabase.co/rest/v1/a', { signal: controller.signal }).catch((e) => e)
    controller.abort()
    expect((await result).name).toBe('AbortError')
    expect(getConnection().failing).toBe(false)
  })
})

describe('importWithRetry', () => {
  it('retries a failed download and then succeeds', async () => {
    vi.useFakeTimers()
    const load = vi.fn().mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module')).mockResolvedValue({ default: 1 })
    const promise = importWithRetry(load)
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(promise).resolves.toEqual({ default: 1 })
    expect(load).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })
})
