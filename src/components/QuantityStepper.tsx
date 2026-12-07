import { Minus, Plus } from 'lucide-react'

interface Props {
  label: string // e.g. the product name, used for screen readers
  quantity: number
  max: number // stock available for this variant
  onDecrease: () => void
  onIncrease: () => void
  className?: string
}

// The "- 1 +" control: only the - and + buttons are brand coloured, the count in the middle has no background.
// Shared by the product card and the quick-add sheet so they always look and behave the same.
export default function QuantityStepper({ label, quantity, max, onDecrease, onIncrease, className = '' }: Props) {
  return (
    <div
      role="group"
      aria-label={`${label} quantity in cart`}
      className={`pop-in flex items-center justify-between gap-2 ${className}`}
    >
      <button
        type="button"
        onClick={onDecrease}
        aria-label={quantity <= 1 ? `Remove ${label} from cart` : 'One less'}
        className="rounded-md bg-brand p-2.5 text-white transition-transform hover:bg-brand-light active:scale-90 sm:px-3"
      >
        <Minus size={16} />
      </button>
      <span className="text-sm font-bold tabular-nums text-gray-900" aria-live="polite">
        <span key={quantity} className="count-bump">
          {quantity}
        </span>
      </span>
      <button
        type="button"
        onClick={onIncrease}
        aria-label="One more"
        disabled={quantity >= max}
        className="rounded-md bg-brand p-2.5 text-white transition-transform hover:bg-brand-light active:scale-90 disabled:opacity-40 sm:px-3"
      >
        <Plus size={16} />
      </button>
    </div>
  )
}
