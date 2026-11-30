import { useEffect, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { useAuth } from '../context/AuthContext'
import { useProfile } from '../hooks/useProfile'
import { safeNext } from '../lib/safeNext'

// Where Google sends the customer back to. Supabase turns the return into a login by itself; this page waits for
// that, then decides where to go: straight on, or to "finish your account" if there is no phone number yet.
// If something went wrong (cancelled, deactivated account...) Supabase adds an error to the address.
function returnedError(): string | null {
  const read = (raw: string) => {
    const p = new URLSearchParams(raw.replace(/^[?#]/, ''))
    return p.get('error_description') ?? p.get('error')
  }
  return read(window.location.search) ?? read(window.location.hash)
}

const GIVE_UP_AFTER_MS = 12_000

export default function AuthCallback() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const { user, loading } = useAuth()
  const { data: profile, isError } = useProfile()
  const [error] = useState(returnedError) // read once; Supabase clears the address after it handles it

  useEffect(() => {
    if (!error) return
    const banned = /banned/i.test(error)
    const cancelled = /access_denied|denied/i.test(error)
    toast.error(
      banned
        ? 'This account has been deactivated. Contact us if you would like it reactivated.'
        : cancelled
          ? 'Google sign-in was cancelled.'
          : 'We could not sign you in with Google. Please try again.'
    )
    navigate(`/login${params.get('next') ? `?next=${encodeURIComponent(next)}` : ''}`, { replace: true })
  }, [error, navigate, next, params])

  // Nothing arrived (the link was opened by itself, or the network dropped): do not leave them on a spinner.
  useEffect(() => {
    if (error || user) return
    const t = setTimeout(() => {
      toast.error('We could not sign you in. Please try again.')
      navigate('/login', { replace: true })
    }, GIVE_UP_AFTER_MS)
    return () => clearTimeout(t)
  }, [error, user, navigate])

  if (error) return null
  if (!loading && !user) return <p className="py-20 text-center text-gray-400">Signing you in…</p>

  if (user && (profile || isError)) {
    // A returning customer already has a phone number. A new Google customer does not, so they finish their account first.
    // (If the profile could not be read, carry on: checkout asks for the phone number anyway.)
    const needsDetails = !!profile && !profile.phone?.trim()
    return <Navigate to={needsDetails ? `/complete-profile?next=${encodeURIComponent(next)}` : next} replace />
  }

  return <p className="py-20 text-center text-gray-400">Signing you in…</p>
}
