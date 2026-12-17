import { Link } from 'react-router-dom'
import { ArrowLeft, Zap } from 'lucide-react'
import ProductCard from '../components/ProductCard'
import { Countdown } from '../components/FlashSaleRow'
import { PRODUCT_GRID } from '../lib/layout'
import { ProductGridSkeleton } from '../components/Skeleton'
import { useFlashSale } from '../hooks/useFlashSale'

// Every item in the current flash round. When the timer ends, a new round (new picks, new prices) starts by itself.
export default function FlashSale() {
  const { sale, items, isLoading, remaining } = useFlashSale()

  return (
    <div>
      <Link to="/" className="mb-4 inline-flex items-center gap-1 text-sm text-gray-500 hover:text-brand">
        <ArrowLeft size={16} /> Home
      </Link>
      <h1 className="flex items-center gap-2 text-2xl font-bold">
        <Zap className="fill-amber-400 text-amber-500" /> Flash sale
      </h1>
      {sale && items.length > 0 && (
        <p className="mb-6 mt-2 flex flex-wrap items-center gap-2 text-sm text-gray-500">
          This round ends in <Countdown remaining={remaining} />. Prices and picks change every round, so grab what you love.
        </p>
      )}
      {isLoading && <ProductGridSkeleton count={8} />}
      {!isLoading && items.length === 0 && <p className="py-12 text-center text-gray-500">No flash sale right now. Check back soon.</p>}
      <div className={PRODUCT_GRID}>
        {items.map((p) => (
          <ProductCard key={p.id} product={p} />
        ))}
      </div>
    </div>
  )
}
