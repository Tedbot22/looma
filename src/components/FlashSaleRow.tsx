import { Link } from 'react-router-dom'
import { ArrowRight, Zap } from 'lucide-react'
import ProductCard from './ProductCard'
import { formatCountdown, useFlashSale } from '../hooks/useFlashSale'

export function Countdown({ remaining }: { remaining: number }) {
  return (
    <span role="timer" aria-label="Time left in the flash sale" className="rounded-md bg-red-600 px-2 py-1 font-mono text-sm font-semibold tabular-nums text-white">
      {formatCountdown(remaining)}
    </span>
  )
}

// The home page's flash-sale row. Shows nothing when no round is running.
export default function FlashSaleRow({ max = 8 }: { max?: number }) {
  const { sale, items, isLoading, remaining } = useFlashSale()
  if (isLoading || !sale || items.length === 0) return null

  return (
    <section className="mt-14" aria-label="Flash sale">
      <div className="mb-6 flex items-end justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold sm:text-2xl">
            <Zap size={22} className="fill-amber-400 text-amber-500" /> Flash sale
          </h2>
          <p className="mt-1 flex items-center gap-2 text-sm text-gray-500">
            Ends in <Countdown remaining={remaining} />
          </p>
        </div>
        <Link
          to="/flash-sale"
          className="flex shrink-0 items-center gap-1.5 rounded-full border border-gray-300 px-3 py-1.5 text-xs font-medium hover:border-brand hover:text-brand"
        >
          View all <ArrowRight size={13} />
        </Link>
      </div>
      <ul className="no-scrollbar flex snap-x gap-4 overflow-x-auto pb-2 sm:gap-6">
        {items.slice(0, max).map((p) => (
          <li key={p.id} className="w-40 shrink-0 snap-start sm:w-52">
            <ProductCard product={p} />
          </li>
        ))}
      </ul>
    </section>
  )
}
