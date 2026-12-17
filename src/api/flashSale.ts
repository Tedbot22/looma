// The flash sale: which items are in the current round and when it ends. The database starts, ends and re-prices
// rounds (rotate_flash_sale); the storefront only asks what is running.

import { supabase } from '../lib/supabase'
import type { ProductWithVariants } from '../lib/types'
import { run, unwrap } from './db'

export interface FlashSale {
  id: string
  starts_at: string
  ends_at: string
  product_ids: string[]
}

export const fetchFlashSale = async (): Promise<FlashSale | null> => {
  const { data, error } = await supabase.rpc('get_flash_sale')
  if (error) throw error
  return (data as FlashSale | null) ?? null
}

export async function fetchFlashProducts(ids: string[]): Promise<ProductWithVariants[]> {
  if (ids.length === 0) return []
  const rows = await unwrap<ProductWithVariants[]>(
    supabase.from('products').select('*, categories(name), product_variants(*)').in('id', ids).eq('is_active', true) as unknown as PromiseLike<{
      data: ProductWithVariants[] | null
      error: null
    }>
  )
  // Keep the order the round picked them in; leave out anything that sold out since.
  const order = new Map(ids.map((id, i) => [id, i]))
  return rows
    .filter((p) => p.product_variants.some((v) => v.is_active && v.stock > 0))
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
}

/* ------------------------------ admin ------------------------------ */

export interface FlashItem {
  product_id: string
  name: string
  base_price: number
  price: number
  pct: number
}

export const fetchFlashItems = (): Promise<FlashItem[]> => unwrap<FlashItem[]>(supabase.rpc('admin_flash_sale_items'))
export const rotateFlashSaleNow = () => run(supabase.rpc('admin_rotate_flash_sale'))
