import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as supabaseModule from '../lib/supabase'
import { describe as steps, type FakeSupabase } from '../test/fakeSupabase'
import { claimReferralCode, completeGoogleProfile, signInWithGoogle, signInWithGoogleToken } from '../api/auth'

const signInWithOAuth = vi.fn()
const updateUser = vi.fn()
const signInWithIdToken = vi.fn()

vi.mock('../lib/supabase', async () => {
  const { fakeSupabase } = await import('../test/fakeSupabase')
  const fake = fakeSupabase()
  Object.assign(fake.client.auth, {
    signInWithOAuth: (...args: unknown[]) => signInWithOAuth(...args),
    signInWithIdToken: (...args: unknown[]) => signInWithIdToken(...args),
    updateUser: (...args: unknown[]) => updateUser(...args),
  })
  return { supabase: fake.client, fake }
})
const fake = (supabaseModule as unknown as { fake: FakeSupabase }).fake

beforeEach(() => {
  vi.stubGlobal('window', { location: { origin: 'https://Looma.test' } }) // these tests run without a browser
  fake.reset()
  signInWithOAuth.mockReset().mockResolvedValue({ error: null })
  signInWithIdToken.mockReset().mockResolvedValue({ error: null })
  updateUser.mockReset().mockResolvedValue({ error: null })
})

describe('signInWithGoogle', () => {
  it('returns to the callback page and remembers where the customer was going', async () => {
    await signInWithGoogle('/checkout?x=1')
    const options = signInWithOAuth.mock.calls[0][0]
    expect(options.provider).toBe('google')
    expect(options.options.redirectTo).toBe(`https://Looma.test/auth/callback?next=${encodeURIComponent('/checkout?x=1')}`)
  })

  it('never carries an outside address through the redirect', async () => {
    await signInWithGoogle('https://evil.com')
    expect(signInWithOAuth.mock.calls[0][0].options.redirectTo).toBe(`https://Looma.test/auth/callback?next=%2F`)
  })

  it('throws when Google cannot be opened', async () => {
    signInWithOAuth.mockResolvedValue({ error: new Error('provider is not enabled') })
    await expect(signInWithGoogle('/')).rejects.toThrow('provider is not enabled')
  })
})

describe('signInWithGoogleToken', () => {
  it('hands the Google token and the nonce to Supabase', async () => {
    await signInWithGoogleToken('token', 'nonce')
    expect(signInWithIdToken).toHaveBeenCalledWith({ provider: 'google', token: 'token', nonce: 'nonce' })
  })

  it('throws when Supabase rejects the token', async () => {
    signInWithIdToken.mockResolvedValue({ error: new Error('bad token') })
    await expect(signInWithGoogleToken('token', 'nonce')).rejects.toThrow('bad token')
  })
})

describe('claimReferralCode', () => {
  it('asks the database, tidying the code first', async () => {
    fake.respondWith(() => ({ data: true }))
    await expect(claimReferralCode('  ada1 ')).resolves.toBe(true)
    expect(fake.calls[0].target).toBe('claim_referral_code')
    expect(steps(fake.calls[0])).toBe('args({"p_code":"ADA1"})')
  })
})

describe('completeGoogleProfile', () => {
  it('saves the phone number, records the Terms agreement and claims the referral code', async () => {
    fake.respondWith((call) => (call.target === 'claim_referral_code' ? { data: true } : undefined))
    const result = await completeGoogleProfile({ userId: 'u1', name: ' Ada ', phone: ' 08012345678 ', referralCode: 'ada1' })
    expect(result.referralApplied).toBe(true)
    expect(steps(fake.calls[0])).toBe('update({"full_name":"Ada","phone":"08012345678"}) > eq(id, u1)')
    expect(updateUser.mock.calls[0][0].data.terms_accepted_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(fake.calls[1].target).toBe('claim_referral_code')
  })

  it('skips the referral step when no code was given', async () => {
    const result = await completeGoogleProfile({ userId: 'u1', name: 'Ada', phone: '08012345678', referralCode: '  ' })
    expect(result.referralApplied).toBe(false)
    expect(fake.calls.map((c) => c.target)).toEqual(['profiles'])
  })

  it('does not fail the signup when the referral code cannot be claimed', async () => {
    fake.respondWith((call) => (call.target === 'claim_referral_code' ? { error: { message: 'boom' } } : undefined))
    await expect(completeGoogleProfile({ userId: 'u1', name: 'Ada', phone: '08012345678', referralCode: 'BAD' })).resolves.toEqual({
      referralApplied: false,
    })
  })

  it('fails when the Terms agreement cannot be recorded', async () => {
    updateUser.mockResolvedValue({ error: new Error('session expired') })
    await expect(completeGoogleProfile({ userId: 'u1', name: 'Ada', phone: '08012345678', referralCode: '' })).rejects.toThrow('session expired')
  })
})
