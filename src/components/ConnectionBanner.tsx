import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2, RefreshCw, Wifi, WifiOff } from 'lucide-react'
import { useConnection } from '../lib/network'

// A slim bar at the bottom of the screen that tells the customer what the connection is doing:
//   offline            "You're offline. ..."                    (stays until the phone is back online)
//   failing            "Having trouble reaching Looma"  + Retry (online on paper, but requests keep failing)
//   slow               "Slow connection. Still loading..."      (a request has been waiting for a while)
//   just recovered     "Back online" for a few seconds
// It never blocks the page, and shows nothing at all while everything is fine.
export default function ConnectionBanner() {
  const { online, failing, slow } = useConnection()
  const queryClient = useQueryClient()
  const [recovered, setRecovered] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const wasProblem = useRef(false)
  const problem = !online || failing

  useEffect(() => {
    if (problem) {
      wasProblem.current = true
      return
    }
    if (!wasProblem.current) return
    wasProblem.current = false
    setRecovered(true)
    const timer = setTimeout(() => setRecovered(false), 3_000)
    return () => clearTimeout(timer)
  }, [problem])

  async function retry() {
    setRetrying(true)
    try {
      await queryClient.refetchQueries({ predicate: (q) => q.state.status === 'error' || q.state.fetchStatus === 'paused' })
    } finally {
      setRetrying(false)
    }
  }

  let tone = ''
  let content = null
  if (!online) {
    tone = 'bg-gray-900 text-white'
    content = (
      <>
        <WifiOff size={16} className="shrink-0" />
        <span>You're offline. The page will reload when you're back online.</span>
      </>
    )
  } else if (failing) {
    tone = 'bg-amber-500 text-white'
    content = (
      <>
        <WifiOff size={16} className="shrink-0" />
        <span>Having trouble reaching Looma. Your connection may be weak.</span>
        <button
          type="button"
          onClick={retry}
          disabled={retrying}
          className="ml-1 inline-flex items-center gap-1 rounded-full bg-white/20 px-3 py-1 text-xs font-semibold hover:bg-white/30 disabled:opacity-60"
        >
          <RefreshCw size={12} className={retrying ? 'animate-spin' : ''} />
          Retry
        </button>
      </>
    )
  } else if (recovered) {
    tone = 'bg-green-600 text-white'
    content = (
      <>
        <Wifi size={16} className="shrink-0" />
        <span>Back online</span>
      </>
    )
  } else if (slow) {
    tone = 'bg-gray-700 text-white'
    content = (
      <>
        <Loader2 size={16} className="shrink-0 animate-spin" />
        <span>Slow connection. Still loading…</span>
      </>
    )
  }

  if (!content) return null
  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed inset-x-0 bottom-0 z-[65] flex items-center justify-center gap-2 px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] text-sm ${tone}`}
    >
      {content}
    </div>
  )
}
