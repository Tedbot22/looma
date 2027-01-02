import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { errorMessage } from '../../api/db'
import { fetchOrderExport, fetchReports } from '../../api/adminOps'
import { downloadCsv, toCsv } from '../../lib/csv'
import { formatNaira } from '../../lib/format'
import { ListSkeleton } from '../../components/Skeleton'

const iso = (d: Date) => d.toISOString().slice(0, 10)
const daysAgo = (n: number) => iso(new Date(Date.now() - n * 86_400_000))

const th = 'px-3 py-2 text-left text-xs font-medium text-gray-500'
const td = 'px-3 py-2 text-sm'

// Admin, then Reports: profit per item, sales by category, rider performance, and a spreadsheet of orders.
// Money here is item sales only (delivery fees and vouchers are not counted); orders that were cancelled or never paid are left out.
export default function AdminReports() {
  const [from, setFrom] = useState(daysAgo(30))
  const [to, setTo] = useState(iso(new Date()))
  const valid = from !== '' && to !== '' && from <= to
  const { data, isLoading, error } = useQuery({ queryKey: ['admin-reports', from, to], queryFn: () => fetchReports(from, to), enabled: valid })

  async function exportOrders() {
    try {
      const rows = await fetchOrderExport(from, to)
      downloadCsv(
        `orders-${from}-to-${to}.csv`,
        toCsv(rows, [
          { header: 'Order', value: (r) => r.order_number },
          { header: 'Date', value: (r) => new Date(r.date).toLocaleString('en-NG') },
          { header: 'Customer', value: (r) => r.customer },
          { header: 'Phone', value: (r) => r.phone },
          { header: 'Status', value: (r) => r.status },
          { header: 'Payment method', value: (r) => r.payment_method },
          { header: 'Payment status', value: (r) => r.payment_status },
          { header: 'Items', value: (r) => r.items },
          { header: 'Subtotal', value: (r) => r.subtotal },
          { header: 'Delivery fee', value: (r) => r.delivery_fee },
          { header: 'Discount', value: (r) => r.discount },
          { header: 'Total', value: (r) => r.total },
          { header: 'Zone', value: (r) => r.zone },
        ])
      )
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  function exportProfit() {
    if (!data) return
    downloadCsv(
      `profit-${from}-to-${to}.csv`,
      toCsv(data.profit, [
        { header: 'Item', value: (r) => r.name },
        { header: 'Units sold', value: (r) => r.units },
        { header: 'Revenue', value: (r) => r.revenue },
        { header: 'Cost', value: (r) => r.cost },
        { header: 'Profit', value: (r) => (r.has_cost && r.cost !== null ? r.revenue - r.cost : '') },
      ])
    )
  }

  const profit = data ? data.totals.revenue - data.totals.cost : 0

  return (
    <div>
      <h1 className="mb-1 text-2xl font-bold">Reports</h1>
      <p className="mb-4 text-sm text-gray-500">Item sales only (delivery fees and vouchers are left out). Cancelled and unpaid orders are not counted.</p>

      <div className="mb-5 flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block text-xs font-medium text-gray-500">From</span>
          <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="rounded-lg border border-gray-200 px-3 py-2 text-sm" />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs font-medium text-gray-500">To</span>
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="rounded-lg border border-gray-200 px-3 py-2 text-sm" />
        </label>
        {[7, 30, 90].map((n) => (
          <button key={n} type="button" onClick={() => { setFrom(daysAgo(n)); setTo(iso(new Date())) }} className="rounded-full border border-gray-200 px-3 py-2 text-xs font-medium text-gray-600 hover:border-brand">
            Last {n} days
          </button>
        ))}
        <button type="button" onClick={() => void exportOrders()} disabled={!valid} className="ml-auto flex items-center gap-2 rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium hover:border-brand disabled:opacity-50">
          <Download size={16} /> Orders (CSV)
        </button>
      </div>

      {!valid && <p className="text-sm text-amber-700">Choose a start date that is not after the end date.</p>}
      {isLoading && <ListSkeleton rows={4} />}
      {error && <p className="text-red-600">Couldn't load the report. {errorMessage(error)}</p>}

      {data && (
        <div className="space-y-8">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Orders" value={String(data.totals.orders)} />
            <Stat label="Item sales" value={formatNaira(data.totals.revenue)} />
            <Stat label="Cost of items" value={formatNaira(data.totals.cost)} />
            <Stat label="Profit (items with a cost)" value={formatNaira(profit)} />
          </div>
          {data.totals.items_without_cost > 0 && (
            <p className="-mt-4 text-xs text-amber-700">
              {data.totals.items_without_cost} sold item(s) have no cost price yet, so their profit is not included. Add "What you paid" on the product page.
            </p>
          )}

          <section>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-semibold">Profit by item</h2>
              <button type="button" onClick={exportProfit} className="flex items-center gap-1 text-sm font-medium text-brand">
                <Download size={14} /> CSV
              </button>
            </div>
            <Table
              head={['Item', 'Sold', 'Sales', 'Cost', 'Profit']}
              rows={data.profit.map((r) => [
                r.name,
                r.units,
                formatNaira(r.revenue),
                r.cost === null ? '—' : formatNaira(r.cost),
                r.has_cost && r.cost !== null ? formatNaira(r.revenue - r.cost) : '—',
              ])}
              empty="No sales in this period."
            />
          </section>

          <section>
            <h2 className="mb-2 font-semibold">Sales by category</h2>
            <Table head={['Category', 'Sold', 'Sales']} rows={data.by_category.map((r) => [r.category, r.units, formatNaira(r.revenue)])} empty="No sales in this period." />
          </section>

          <section>
            <h2 className="mb-2 font-semibold">Couriers</h2>
            <Table
              head={['Courier', 'Company', 'Assigned', 'Delivered', 'Problems', 'Avg. time']}
              rows={data.riders.map((r) => [r.name, r.company ?? '—', r.assigned, r.delivered, r.problems, r.avg_minutes === null ? '—' : `${r.avg_minutes} min`])}
              empty="No deliveries in this period."
            />
            <p className="mt-1 text-xs text-gray-400">Average time is from assignment to confirmed delivery. Problems are failed, cancelled or reassigned deliveries.</p>
          </section>
        </div>
      )}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="mt-1 text-lg font-bold">{value}</p>
    </div>
  )
}

function Table({ head, rows, empty }: { head: string[]; rows: (string | number)[][]; empty: string }) {
  if (rows.length === 0) return <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-400">{empty}</p>
  return (
    <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
      <table className="w-full min-w-[32rem]">
        <thead className="border-b border-gray-100">
          <tr>{head.map((h) => <th key={h} className={th}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j} className={td}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
