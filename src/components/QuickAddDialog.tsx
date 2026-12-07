import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { toast } from 'sonner'
import { useCart } from '../context/CartContext'
import { toCartItem } from '../lib/variants'
import QuantityStepper from './QuantityStepper'
import VariantPicker from './VariantPicker'
import PriceTag from './PriceTag'
import type { ProductVariant, ProductWithVariants } from '../lib/types'

interface Props {
  product: ProductWithVariants
  variants: ProductVariant[] // only the ones in stock (the parent guarantees at least one)
  onClose: () => void
}

// A small sheet for picking a color/size when adding straight from the shop page.
export default function QuickAddDialog({ product, variants, onClose }: Props) {
  const { items, addItem, setQuantity, removeItem } = useCart()
  const [selectedId, setSelectedId] = useState(variants[0].id)
  const selected = variants.find((v) => v.id === selectedId) ?? variants[0]

  // Close with the Escape key.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // How many of the *selected option* are in the cart. Switching option switches this count.
  const qty = items.find((i) => i.variantId === selected.id)?.quantity ?? 0

  // The sheet stays open after adding, so the button turns into a - 1 + stepper for the selected option.
  function add() {
    addItem(toCartItem(product, selected), 1)
  }

  function decrease() {
    if (qty <= 1) removeItem(selected.id)
    else setQuantity(selected.id, qty - 1)
  }

  function increase() {
    if (qty >= selected.stock) {
      toast.message(`Only ${selected.stock} available.`)
      return
    }
    setQuantity(selected.id, qty + 1)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex overflow-y-auto bg-black/40 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Choose an option for ${product.name}`}
        onClick={(e) => e.stopPropagation()}
        className="m-auto w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-semibold">{product.name}</p>
            <PriceTag price={product.price} compareAt={product.compare_at_price} />
          </div>
          <button aria-label="Close" onClick={onClose} className="p-1 text-gray-400 hover:text-gray-700">
            <X size={20} />
          </button>
        </div>

        <div className="mt-4">
          <VariantPicker product={product} variants={variants} selectedId={selected.id} onSelect={setSelectedId} />
        </div>
        {selected.stock <= 3 && (
          <p className="mt-3 text-sm font-medium text-amber-600">
            {selected.stock === 1 ? 'Only 1 left' : `Only ${selected.stock} left`}
          </p>
        )}

        <div className="mt-5">
          {qty > 0 ? (
            <>
              <QuantityStepper
                // Keyed by option so the stepper re-animates when you switch between options.
                key={selected.id}
                label={product.name}
                quantity={qty}
                max={selected.stock}
                onDecrease={decrease}
                onIncrease={increase}
              />
              <button
                type="button"
                onClick={onClose}
                className="mt-3 w-full rounded-lg border border-gray-200 py-2.5 text-sm font-semibold text-gray-700 hover:border-gray-400"
              >
                Done
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={add}
              className="w-full rounded-lg bg-brand py-3 font-semibold text-white hover:bg-brand-light"
            >
              Add to cart
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
