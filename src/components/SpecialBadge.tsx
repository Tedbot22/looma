import { Flame, Zap } from 'lucide-react'
import type { SpecialLabel } from '../lib/special'
import { useSpecialLabel } from '../hooks/useSpecialLabel'

// A small pill that marks a flash-sale item or a deal. `size="lg"` is for the product page.
export default function SpecialBadge({ label, size = 'sm' }: { label: SpecialLabel | null; size?: 'sm' | 'lg' }) {
  if (!label) return null
  const flash = label === 'flash'
  const classes =
    size === 'lg'
      ? 'gap-1.5 px-3 py-1 text-sm'
      : 'gap-1 px-1.5 py-0.5 text-[11px] sm:px-2 sm:text-xs'
  return (
    <span
      className={`pointer-events-none inline-flex w-fit items-center rounded-full font-semibold shadow-sm ${classes} ${
        flash ? 'bg-amber-400 text-gray-900' : 'bg-gray-900 text-white'
      }`}
    >
      {flash ? <Zap size={size === 'lg' ? 15 : 12} className="fill-current" /> : <Flame size={size === 'lg' ? 15 : 12} />}
      {flash ? 'Flash sale' : 'Deal'}
    </span>
  )
}

// The badge for one product. A component of its own, so pages can place it anywhere in their markup.
export function ProductSpecialBadge({ product, size = 'sm' }: { product: { id: string; price: number; compare_at_price: number | null }; size?: 'sm' | 'lg' }) {
  return <SpecialBadge label={useSpecialLabel(product)} size={size} />
}
