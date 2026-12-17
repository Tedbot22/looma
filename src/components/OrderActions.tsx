import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { PackageX, Repeat2, Search } from 'lucide-react'
import { toast } from 'sonner'
import { useCart } from '../context/CartContext'
import { DEFAULT_RETURN_WINDOW_DAYS, planBuyAgain, RETURN_STATUS_LABEL, type ReturnRequest } from '../api/returns'
import { toCartItem } from '../lib/variants'
import { errorMessage } from '../api/db'
import ReturnDialog from './ReturnDialog'

const STATUS_STYLE = (s: ReturnRequest['status']) =>
  s === 'completed' ? 'bg-green-100 text-green-700' : s === 'rejected' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'

// Under a delivered order: Buy again, View similar, and Return / report a problem (or the state of the request).
export default function OrderActions({
  orderId,
  orderNumber,
  deliveredAt,
  windowDays = DEFAULT_RETURN_WINDOW_DAYS,
  request,
}: {
  orderId: string
  orderNumber: number
  deliveredAt?: string
  windowDays?: number
  request?: ReturnRequest
}) {
  const navigate = useNavigate()
  const { addItem } = useCart()
  const [dialog, setDialog] = useState(false)

  const buyAgain = useMutation({
    mutationFn: () => planBuyAgain(orderId),
    onSuccess: (plan) => {
      if (plan.available.length === 0) {
        toast.message('These pieces are gone, so here are similar ones.')
        navigate(plan.categoryId ? `/shop/${plan.categoryId}?sort=newest` : '/shop?sort=newest')
        return
      }
      for (const a of plan.available) {
        const variant = a.product.product_variants.find((v) => v.id === a.variantId)
        if (variant) addItem(toCartItem(a.product, variant), a.quantity)
      }
      toast.success(
        plan.unavailable.length > 0
          ? `Added ${plan.available.length} to your cart. ${plan.unavailable.length} no longer available.`
          : `Added ${plan.available.length} to your cart.`
      )
      navigate('/cart')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  const windowOpen = !!deliveredAt && Date.now() - new Date(deliveredAt).getTime() < windowDays * 86_400_000
  const canRequest = windowOpen && (!request || request.status === 'rejected')

  const btn = 'flex items-center gap-1.5 rounded-full border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 hover:border-brand hover:text-brand disabled:opacity-60'

  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn} disabled={buyAgain.isPending} onClick={() => buyAgain.mutate()}>
          <Repeat2 size={14} /> {buyAgain.isPending ? 'Checking…' : 'Buy again'}
        </button>
        <button
          type="button"
          className={btn}
          onClick={() =>
            void planBuyAgain(orderId)
              .then((p) => navigate(p.categoryId ? `/shop/${p.categoryId}?sort=newest` : '/shop?sort=newest'))
              .catch((e) => toast.error(errorMessage(e)))
          }
        >
          <Search size={14} /> View similar
        </button>
        {canRequest && (
          <button type="button" className={btn} onClick={() => setDialog(true)}>
            <PackageX size={14} /> Return or report a problem
          </button>
        )}
      </div>

      {request && (
        <div className="rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600">
          <span className={`mr-2 rounded-full px-2 py-0.5 font-semibold ${STATUS_STYLE(request.status)}`}>{RETURN_STATUS_LABEL[request.status]}</span>
          Return request sent {new Date(request.created_at).toLocaleDateString('en-NG', { dateStyle: 'medium' })}.
          <span className="block text-gray-500">Follow the steps under Tracking.</span>
        </div>
      )}

      {dialog && <ReturnDialog orderId={orderId} orderNumber={orderNumber} onClose={() => setDialog(false)} />}
    </div>
  )
}
