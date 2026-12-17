import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Download } from 'lucide-react'
import { fetchInventory } from '../../api/adminOps'
import { downloadCsv, toCsv } from '../../lib/csv'
import { formatNaira } from '../../lib/format'
import { ListSkeleton } from '../../components/Skeleton'

// Admin, then Inventory: what is nearly gone, what sold this week, and the archive of everything that has sold out.
export default function AdminInventory() {
  const { data, isLoading, error } = useQuery({ queryKey: ['admin-inventory'], queryFn: fetchInventory, refetchInterval: 60_000 })

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Inventory</h1>
      {isLoading && <ListSkeleton rows={4} />}
      {error && <p className="text-red-600">Couldn't load inventory.</p>}
      {data && (
        <div className="space-y-8">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <p className="text-xs text-gray-500">Items in stock</p>
              <p className="mt-1 text-2xl font-bold">{data.in_stock_items}</p>
            </div>
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <p className="text-xs text-gray-500">Sold out in the last 7 days</p>
              <p className="mt-1 text-2xl font-bold">{data.sold_this_week}</p>
            </div>
          </div>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-semibold">Low stock (down to {data.threshold} or fewer)</h2>
              <button
                type="button"
                onClick={() =>
                  downloadCsv('low-stock.csv', toCsv(data.low_stock, [
                    { header: 'Item', value: (r) => r.name },
                    { header: 'Colour', value: (r) => r.color },
                    { header: 'Size', value: (r) => r.size },
                    { header: 'Left', value: (r) => r.stock },
                  ]))
                }
                className="flex items-center gap-1 text-sm font-medium text-brand"
              >
                <Download size={14} /> CSV
              </button>
            </div>
            {data.low_stock.length === 0 ? (
              <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-400">Nothing is running low.</p>
            ) : (
              <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
                {data.low_stock.map((r, i) => (
                  <li key={i} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <Link to={`/admin/products/${r.product_id}`} className="font-medium hover:text-brand">
                      {r.name}
                      <span className="ml-2 font-normal text-gray-500">{[r.color, r.size].filter(Boolean).join(' / ')}</span>
                    </Link>
                    <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700">{r.stock} left</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-1 text-xs text-gray-400">The limit is the "low_stock_threshold" setting (default 1).</p>
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-semibold">Sold archive</h2>
              <button
                type="button"
                onClick={() =>
                  downloadCsv('sold-archive.csv', toCsv(data.sold_archive, [
                    { header: 'Item', value: (r) => r.name },
                    { header: 'Price', value: (r) => r.price },
                    { header: 'Sold out on', value: (r) => new Date(r.sold_out_at).toLocaleDateString('en-NG') },
                  ]))
                }
                className="flex items-center gap-1 text-sm font-medium text-brand"
              >
                <Download size={14} /> CSV
              </button>
            </div>
            {data.sold_archive.length === 0 ? (
              <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-400">Nothing has sold out yet.</p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {data.sold_archive.map((r) => (
                  <li key={r.id} className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-3">
                    <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-gray-100">{r.image && <img src={r.image} alt="" className="h-full w-full object-cover" />}</div>
                    <div className="min-w-0 text-sm">
                      <p className="truncate font-medium">{r.name}</p>
                      <p className="text-xs text-gray-500">
                        {formatNaira(r.price)} · sold {new Date(r.sold_out_at).toLocaleDateString('en-NG', { dateStyle: 'medium' })}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-1 text-xs text-gray-400">Sold items stay in the shop as "Sold out" for 7 days, then leave it. Restock one and it comes back automatically.</p>
          </section>
        </div>
      )}
    </div>
  )
}
