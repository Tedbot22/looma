import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { signInWithGoogle, signInWithGoogleToken } from '../api/auth'
import { errorMessage } from '../api/db'
import { createNonce, GOOGLE_CLIENT_ID, loadGoogleIdentity } from '../lib/googleIdentity'

// Google's "G" mark, in its brand colours (they must not be recoloured).
function GoogleG() {
  return (
    <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}

// The older way: send the whole page to Google through Supabase. Kept as a backup.
function RedirectButton({ next }: { next: string }) {
  const [busy, setBusy] = useState(false)

  async function go() {
    setBusy(true)
    try {
      await signInWithGoogle(next) // the browser leaves for Google; nothing more to do here
    } catch (err) {
      setBusy(false)
      toast.error(errorMessage(err))
    }
  }

  return (
    <button
      type="button"
      onClick={go}
      disabled={busy}
      className="flex w-full items-center justify-center gap-3 rounded-lg border border-gray-300 bg-white py-3 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-60"
    >
      <GoogleG />
      {busy ? 'Opening Google…' : 'Continue with Google'}
    </button>
  )
}

interface Props {
  next: string
  onStart: () => void // called before the session is created, so the page knows Google is signing them in
  onFail: () => void
}

// "Continue with Google". Used on both the login and signup pages: Google decides whether it is a new or returning customer.
export default function GoogleButton({ next, onStart, onFail }: Props) {
  const holder = useRef<HTMLDivElement>(null)
  const [unavailable, setUnavailable] = useState(!GOOGLE_CLIENT_ID)
  const handlers = useRef({ onStart, onFail })
  useEffect(() => {
    handlers.current = { onStart, onFail }
  })

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) return
    let gone = false

    Promise.all([loadGoogleIdentity(), createNonce()])
      .then(([google, nonce]) => {
        const element = holder.current
        if (gone || !element) return
        google.initialize({
          client_id: GOOGLE_CLIENT_ID,
          nonce: nonce.hashed,
          callback: async ({ credential }) => {
            handlers.current.onStart()
            try {
              await signInWithGoogleToken(credential, nonce.raw)
            } catch (err) {
              handlers.current.onFail()
              const message = errorMessage(err)
              toast.error(
                /banned/i.test(message)
                  ? 'This account has been deactivated. Contact us if you would like it reactivated.'
                  : message
              )
            }
          },
        })
        google.renderButton(element, {
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          logo_alignment: 'center',
          width: Math.min(element.offsetWidth, 400), // Google's widest button
        })
      })
      .catch(() => {
        if (!gone) setUnavailable(true)
      })

    return () => {
      gone = true
    }
  }, [])

  if (unavailable) return <RedirectButton next={next} />
  return <div ref={holder} className="flex min-h-11 w-full justify-center" />
}
