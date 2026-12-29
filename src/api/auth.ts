// Sign-in with Google, and finishing the account afterwards.
//
// Google gives us a name and an email, but not the phone number delivery needs, the Terms agreement or a
// referral code. Those are collected on the "finish your account" page and saved here.

import { supabase } from '../lib/supabase'
import { safeNext } from '../lib/safeNext'
import { unwrap } from './db'
import { updateProfile } from './account'

// Sends the browser to Google. It comes back to /auth/callback, which then sends the customer on to `next`.
// Supabase only returns to addresses on its "Redirect URLs" list, so the store's address must be added there.
export async function signInWithGoogle(next: string): Promise<void> {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext(next))}`,
      queryParams: { prompt: 'select_account' }, // let people pick which Google account, instead of the last one silently
    },
  })
  if (error) throw error
}

// Finishes a sign-in done with Google's own button: swaps Google's ID token for a Looma session.
export async function signInWithGoogleToken(token: string, nonce: string): Promise<void> {
  const { error } = await supabase.auth.signInWithIdToken({ provider: 'google', token, nonce })
  if (error) throw error
}

// Links the new account to whoever invited them. Returns false for an unknown code, your own code, or an account
// that already has a referrer. The database decides; none of those should stop the signup.
export const claimReferralCode = (code: string): Promise<boolean> =>
  unwrap<boolean>(supabase.rpc('claim_referral_code', { p_code: code.trim().toUpperCase() }))

export interface GoogleProfileDetails {
  userId: string
  name: string
  phone: string
  referralCode: string
}

// Saves the phone number, records when the customer agreed to the Terms, and claims the referral code if one was given.
export async function completeGoogleProfile(details: GoogleProfileDetails): Promise<{ referralApplied: boolean }> {
  await updateProfile(details.userId, { name: details.name.trim(), phone: details.phone.trim() })
  const { error } = await supabase.auth.updateUser({ data: { terms_accepted_at: new Date().toISOString() } })
  if (error) throw error

  let referralApplied = false
  if (details.referralCode.trim()) {
    try {
      referralApplied = await claimReferralCode(details.referralCode)
    } catch {
      /* a bad referral code must never block a new customer */
    }
  }
  return { referralApplied }
}
