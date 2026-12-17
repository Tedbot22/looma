import { useQuery } from '@tanstack/react-query'
import { fetchFlashSale } from '../api/flashSale'
import { flashKeys } from './useFlashSale'
import { specialLabel, type SpecialLabel } from '../lib/special'

// "flash" / "deal" / null for one product. Every card asks, but they all share one cached flash-sale lookup.
export function useSpecialLabel(product: { id: string; price: number; compare_at_price: number | null }): SpecialLabel | null {
  const { data } = useQuery({ queryKey: flashKeys.sale, queryFn: fetchFlashSale, staleTime: 30_000 })
  return specialLabel(product, data?.product_ids)
}
