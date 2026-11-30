import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { completeGoogleProfile } from '../api/auth'
import { errorMessage } from '../api/db'
import { queryKeys } from '../api/queryKeys'
import { REFERRAL_KEY } from '../config'
import { useAuth } from '../context/AuthContext'
import { useProfile } from '../hooks/useProfile'
import { safeNext } from '../lib/safeNext'

const inputClass = 'w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm outline-none focus:border-brand'

function savedReferral(): string {
  try {
    return localStorage.getItem(REFERRAL_KEY) ?? ''
  } catch {
    return ''
  }
}

// The step after the first "Continue with Google": the phone number delivery needs, and agreeing to the Terms.
export default function CompleteProfile() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const { user, loading } = useAuth()
  const { data: profile } = useProfile()
  const queryClient = useQueryClient()

  const [phone, setPhone] = useState('')
  const [referralCode, setReferralCode] = useState(savedReferral)
  const [acceptedTerms, setAcceptedTerms] = useState(false)
  const [saving, setSaving] = useState(false)

  if (loading || (user && !profile)) return <p className="py-20 text-center text-gray-400">Loading…</p>
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />
  // Already finished (or an email customer who wandered here): nothing to do.
  if (profile?.phone?.trim()) return <Navigate to={next} replace />

  const firstName = profile?.full_name?.trim().split(/\s+/)[0]

  async function save(e: FormEvent) {
    e.preventDefault()
    const digits = phone.replace(/\D/g, '')
    if (digits.length < 10 || digits.length > 15) {
      toast.error('Please enter a valid phone number.')
      return
    }
    if (!acceptedTerms) {
      toast.error('Please accept the Terms and Conditions to continue.')
      return
    }

    setSaving(true)
    try {
      const { referralApplied } = await completeGoogleProfile({
        userId: user!.id,
        name: profile?.full_name ?? '',
        phone,
        referralCode,
      })
      try {
        localStorage.removeItem(REFERRAL_KEY)
      } catch {
        /* storage blocked: nothing to clear */
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.account.profile(user!.id) })
      toast.success(referralApplied ? 'Account ready. Your referral was applied!' : 'Account ready!')
      navigate(next, { replace: true })
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto max-w-sm py-8">
      <h1 className="text-2xl font-bold">{firstName ? `Welcome, ${firstName}` : 'Welcome'}</h1>
      <p className="mt-1 text-sm text-gray-500">One last step: add a phone number so we can reach you about deliveries.</p>

      <form onSubmit={save} className="mt-6 space-y-3">
        <input
          className={inputClass}
          placeholder="Phone number (for delivery)"
          type="tel"
          autoComplete="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          required
        />
        <input
          className={`${inputClass} uppercase`}
          placeholder="Referral code (optional)"
          value={referralCode}
          onChange={(e) => setReferralCode(e.target.value)}
        />

        <label className="flex items-start gap-2.5 text-sm text-gray-600">
          <input
            type="checkbox"
            checked={acceptedTerms}
            onChange={(e) => setAcceptedTerms(e.target.checked)}
            required
            className="mt-0.5 h-4 w-4 shrink-0 accent-brand"
          />
          <span>
            I agree to the{' '}
            <Link to="/terms" target="_blank" className="font-medium text-brand underline">
              Terms and Conditions
            </Link>{' '}
            and{' '}
            <Link to="/privacy" target="_blank" className="font-medium text-brand underline">
              Privacy Policy
            </Link>
            .
          </span>
        </label>

        <button
          type="submit"
          disabled={saving}
          className="w-full rounded-lg bg-brand py-3 font-semibold text-white hover:bg-brand-light disabled:opacity-60"
        >
          {saving ? 'Please wait…' : 'Continue'}
        </button>
      </form>
    </div>
  )
}
