import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router-dom'
import { Bell, BellOff, MessageCircleQuestion } from 'lucide-react'
import { toast } from 'sonner'
import { addStockAlert, hasStockAlert, removeStockAlert } from '../api/stockAlerts'
import { useAuth } from '../context/AuthContext'
import { errorMessage } from '../api/db'
import { ASK_ABOUT_ITEM_EVENT } from '../lib/askAboutItem'


export function AskAboutItem({ productId, name }: { productId: string; name: string }) {
  const { user } = useAuth()
  const location = useLocation()

  if (!user) {
    return (
      <Link
        to={`/login?next=${encodeURIComponent(location.pathname)}`}
        className="flex items-center justify-center gap-2 text-sm font-medium text-brand underline"
      >
        <MessageCircleQuestion size={16} /> Sign in to ask about this item
      </Link>
    )
  }
  return (
    <button
      type="button"
      onClick={() =>
        window.dispatchEvent(new CustomEvent(ASK_ABOUT_ITEM_EVENT, { detail: { name, url: `${window.location.origin}/product/${productId}` } }))
      }
      className="flex w-full items-center justify-center gap-2 rounded-lg border border-gray-200 py-2.5 text-sm font-medium text-gray-700 hover:border-brand hover:text-brand"
    >
      <MessageCircleQuestion size={18} /> Ask about this item
    </button>
  )
}

// Shown instead of "Add to cart" when the item is gone: a "Sold out" note and a switch for a back-in-stock alert.
export function SoldOutPanel({ productId }: { productId: string }) {
  const { user } = useAuth()
  const location = useLocation()
  const queryClient = useQueryClient()
  const key = ['stock-alert', user?.id, productId]

  const { data: watching } = useQuery({ queryKey: key, queryFn: () => hasStockAlert(productId), enabled: !!user })

  const toggle = useMutation({
    mutationFn: () => (watching ? removeStockAlert(productId) : addStockAlert(productId)),
    onSuccess: () => {
      toast.success(watching ? 'Alert removed' : "We'll let you know if it comes back")
      void queryClient.invalidateQueries({ queryKey: key })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  return (
    <div className="space-y-2">
      <p className="rounded-lg bg-gray-100 py-3 text-center font-semibold text-gray-500">Sold out</p>
      {user ? (
        <button
          type="button"
          onClick={() => toggle.mutate()}
          disabled={toggle.isPending}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-brand py-2.5 text-sm font-semibold text-brand hover:bg-brand/5 disabled:opacity-60"
        >
          {watching ? <BellOff size={18} /> : <Bell size={18} />}
          {watching ? 'Cancel back-in-stock alert' : 'Notify me if it is back in stock'}
        </button>
      ) : (
        <Link to={`/login?next=${encodeURIComponent(location.pathname)}`} className="block text-center text-sm font-medium text-brand underline">
          Sign in to get a back-in-stock alert
        </Link>
      )}
    </div>
  )
}
