import { AlertCircle, Clock, Loader2, WifiOff } from 'lucide-react'
import { classifyFailure, type FailureKind } from '../lib/network'

const COPY: Record<FailureKind, { title: string; text: string }> = {
  offline: { title: "You're offline", text: 'Check your internet connection, then try again.' },
  timeout: { title: 'This is taking too long', text: 'Your connection seems slow. Please try again.' },
  network: { title: "Can't reach Looma", text: 'Check your connection and try again.' },
  other: { title: "Couldn't load this", text: 'Something went wrong on our side. Please try again.' },
}

// What a page shows when its data could not be loaded: says WHY in plain words and offers a Try again button.
//   const q = useQuery(...)
//   if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} />
export default function ErrorState({
  error,
  onRetry,
  retrying = false,
  title,
  compact = false,
}: {
  error: unknown
  onRetry?: () => void
  retrying?: boolean
  title?: string
  compact?: boolean
}) {
  const kind = classifyFailure(error)
  const copy = COPY[kind]
  const Icon = kind === 'timeout' ? Clock : kind === 'other' ? AlertCircle : WifiOff

  return (
    <div role="alert" className={`flex flex-col items-center text-center ${compact ? 'py-8' : 'py-16'}`}>
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-gray-100 text-gray-500">
        <Icon size={22} />
      </span>
      <h2 className="mt-4 text-base font-semibold text-gray-900">{title ?? copy.title}</h2>
      <p className="mt-1 max-w-xs text-sm text-gray-500">{copy.text}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="mt-5 inline-flex items-center gap-2 rounded-full bg-brand px-6 py-2.5 text-sm font-medium text-white hover:bg-brand-light disabled:opacity-60"
        >
          {retrying && <Loader2 size={14} className="animate-spin" />}
          {retrying ? 'Trying again…' : 'Try again'}
        </button>
      )}
    </div>
  )
}
