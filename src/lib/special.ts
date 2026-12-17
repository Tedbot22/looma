// Marks items that are "special" right now, so shoppers can spot them on a product card and on the product page.
//   flash  the item is in the running flash-sale round
//   deal   the item is a big markdown: Today's deals features items marked down by 20% or more
// An item that is both shows as flash (the stronger, time-limited one).

import { discountPercent } from './format'

export type SpecialLabel = 'flash' | 'deal'

export const DEAL_MIN_PERCENT = 20 // same threshold Today's deals uses for a "big markdown"

export function specialLabel(
  product: { id: string; price: number; compare_at_price: number | null },
  flashIds: ReadonlySet<string> | readonly string[] | undefined
): SpecialLabel | null {
  const inFlash = flashIds ? ('has' in flashIds ? flashIds.has(product.id) : flashIds.includes(product.id)) : false
  if (inFlash) return 'flash'
  return (discountPercent(product.price, product.compare_at_price) ?? 0) >= DEAL_MIN_PERCENT ? 'deal' : null
}
