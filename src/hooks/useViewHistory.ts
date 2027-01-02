import { useCallback, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { clearViewHistory, fetchViewHistory, recordProductView, type ViewHistory } from '../api/viewHistory'
import { queryKeys } from '../api/queryKeys'
import { addRecentId, clearRecentIds, getRecentIds, getViewStats } from '../lib/recentlyViewed'
import { useAuth } from '../context/AuthContext'

const EMPTY: ViewHistory = { ids: [], stats: {} }
const readDevice = (): ViewHistory => ({ ids: getRecentIds(), stats: getViewStats() })

// What this person has looked at: from their account when logged in, from this browser for guests.
// The two are never mixed, so people sharing a device don't see each other's history.
export function useViewHistory() {
  const { user, loading } = useAuth()
  const userId = user?.id
  const client = useQueryClient()
  // Read once, so the picks don't shuffle while someone is on the page.
  const [device, setDevice] = useState(readDevice)

  const account = useQuery({
    queryKey: queryKeys.viewHistory(userId),
    enabled: !!userId,
    queryFn: () => fetchViewHistory(userId!),
  })

  const history = loading ? EMPTY : userId ? (account.data ?? EMPTY) : device

  const record = useCallback(
    (productId: string) => {
      if (loading) return
      if (!userId) return addRecentId(productId)
      // History is a convenience: a failed save must never disturb the product page.
      recordProductView(productId)
        // Refreshed the next time a history list opens, not under the reader's feet.
        .then(() => client.invalidateQueries({ queryKey: queryKeys.viewHistory(userId), refetchType: 'none' }))
        .catch(() => {})
    },
    [client, loading, userId]
  )

  async function clear() {
    if (userId) {
      await clearViewHistory(userId)
      client.setQueryData(queryKeys.viewHistory(userId), EMPTY)
    } else {
      clearRecentIds()
      setDevice(EMPTY)
    }
  }

  return { ...history, isLoading: loading || (!!userId && account.isLoading), record, clear }
}
