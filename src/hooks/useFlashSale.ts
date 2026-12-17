import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchFlashProducts, fetchFlashSale } from '../api/flashSale'
import { formatCountdown } from '../lib/countdown'
import { shuffle } from '../lib/recommend'
import { randomSeed } from '../lib/todaysDeals'

export { formatCountdown }

export const flashKeys = { sale: ['flash-sale'] as const, products: (ids: string[]) => ['flash-sale', 'products', ids.join(',')] as const }

// The running flash round and its items. When the timer reaches zero it asks again, which starts the next round
// (new picks, fresh prices), so a shopper who keeps the page open sees it change by itself.
export function useFlashSale() {
  const queryClient = useQueryClient()
  const sale = useQuery({ queryKey: flashKeys.sale, queryFn: fetchFlashSale, staleTime: 30_000 })
  const ids = sale.data?.product_ids ?? []
  const products = useQuery({
    queryKey: flashKeys.products(ids),
    queryFn: () => fetchFlashProducts(ids),
    enabled: ids.length > 0,
    staleTime: 30_000,
  })

  // A new order every time the page opens, kept while it stays open so cards don't jump around when prices refresh.
  const [seed] = useState(randomSeed)
  const items = useMemo(() => shuffle(products.data ?? [], seed), [products.data, seed])

  const endsAt = sale.data ? new Date(sale.data.ends_at).getTime() : null
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (endsAt === null) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [endsAt])

  const remaining = endsAt === null ? 0 : Math.max(0, endsAt - now)
  useEffect(() => {
    if (endsAt !== null && remaining === 0) {
      // A short pause so the database has finished switching rounds, then every product list refreshes with the new prices.
      const t = setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: flashKeys.sale })
        void queryClient.invalidateQueries({ queryKey: ['products'] })
      }, 1500)
      return () => clearTimeout(t)
    }
  }, [endsAt, remaining, queryClient])

  return { sale: sale.data ?? null, items, isLoading: sale.isLoading || products.isLoading, remaining }
}
