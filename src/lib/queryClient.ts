import { QueryCache, QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { isConnectionFailure } from './network'

// How many times a failed read is tried again: connection problems get two more tries (they usually pass),
// anything else one (as before). The wait grows each time: 1s, 2s, ... up to 8s.
export const retryRead = (failureCount: number, error: unknown) => failureCount < (isConnectionFailure(error) ? 2 : 1)
export const retryDelay = (attempt: number) => Math.min(1_000 * 2 ** attempt, 8_000)

// React Query caches server data and handles loading/error states for us.
export function createQueryClient() {
  return new QueryClient({
    queryCache: new QueryCache({
      // A refresh that fails while the page already has data: keep showing the data and say so once,
      // instead of the page silently going stale.
      onError: (error, query) => {
        if (query.state.data !== undefined && isConnectionFailure(error)) {
          toast.error("Couldn't refresh. Showing what we loaded earlier.", { id: 'refresh-failed' })
        }
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 60_000, // treat data as fresh for 1 minute
        retry: retryRead,
        retryDelay,
        refetchOnReconnect: true, // coming back online refreshes what is on screen
      },
      mutations: { retry: false }, // never repeat a change on its own (it could be applied twice)
    },
  })
}
