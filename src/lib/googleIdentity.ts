// Google's own sign-in library ("Google Identity Services"). Signing in with it happens on Looma's address, so
// Google's screen never shows the Supabase project address.

export const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ?? ''

export interface GoogleIdentity {
  initialize(config: {
    client_id: string
    nonce: string
    callback: (response: { credential: string }) => void
  }): void
  renderButton(parent: HTMLElement, options: Record<string, string | number>): void
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleIdentity } }
  }
}

let loading: Promise<GoogleIdentity> | null = null

export function loadGoogleIdentity(): Promise<GoogleIdentity> {
  if (window.google) return Promise.resolve(window.google.accounts.id)
  loading ??= new Promise<GoogleIdentity>((resolve, reject) => {
    const script = document.createElement('script')
    const fail = () => {
      loading = null // let the next visit to the page try again
      script.remove()
      reject(new Error('Google sign-in could not load'))
    }
    const timer = setTimeout(fail, 8000)
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    script.onload = () => {
      clearTimeout(timer)
      if (window.google) resolve(window.google.accounts.id)
      else fail()
    }
    script.onerror = () => {
      clearTimeout(timer)
      fail()
    }
    document.head.appendChild(script)
  })
  return loading
}

// Ties the ID token to this page load, so a stolen token cannot be replayed.
// Google receives the SHA-256 hash; Supabase receives the original and checks that the two match.
export async function createNonce(): Promise<{ raw: string; hashed: string }> {
  const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  const raw = hex(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
  return { raw, hashed: hex(new Uint8Array(digest)) }
}
