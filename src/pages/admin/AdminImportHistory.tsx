import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ChevronRight, FileSpreadsheet, FileUp } from 'lucide-react'
import { fetchImportBatches, type ImportBatchSummary } from '../../api/adminImportHistory'
import { queryKeys } from '../../api/queryKeys'
import { ListSkeleton } from '../../components/Skeleton'
import { batchTitle, formatDateTime } from '../../lib/format'

const pill = 'rounded-full px-2 py-0.5 text-xs font-medium'

function BatchCard({ b }: { b: ImportBatchSummary }) {
  const removed = Math.max(0, b.product_count - b.remaining)
  return (
    <li>
      <Link
        to={`/admin/products/imports/${b.id}`}
        className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 hover:border-brand"
      >
        <div className="grid h-16 w-16 shrink-0 grid-cols-2 gap-0.5 overflow-hidden rounded-lg bg-gray-100">
          {b.covers.length === 0 && (
            <div className="col-span-2 flex items-center justify-center text-gray-300">
              <FileSpreadsheet size={20} />
            </div>
          )}
          {b.covers.slice(0, b.covers.length >= 4 ? 4 : 1).map((src) => (
            <img
              key={src}
              src={src}
              alt=""
              loading="lazy"
              decoding="async"
              className={`h-full w-full object-cover ${b.covers.length >= 4 ? '' : 'col-span-2 row-span-2'}`}
            />
          ))}
        </div>

        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{batchTitle(b)}</p>
          <p className="truncate text-xs text-gray-500">
            {b.label ? `${formatDateTime(b.created_at)}` : null}
            {b.label && b.source_file ? ' · ' : null}
            {b.source_file}
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <span className={`${pill} bg-gray-100 text-gray-700`}>{b.product_count} uploaded</span>
            {b.live > 0 && <span className={`${pill} bg-green-100 text-green-800`}>{b.live} live</span>}
            {b.hidden > 0 && <span className={`${pill} bg-amber-100 text-amber-700`}>{b.hidden} hidden</span>}
            {removed > 0 && <span className={`${pill} bg-red-100 text-red-700`}>{removed} removed</span>}
          </div>
        </div>
        <ChevronRight size={18} className="shrink-0 text-gray-400" />
      </Link>
    </li>
  )
}

export default function AdminImportHistory() {
  const { data: batches, isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.admin.importBatches(),
    queryFn: fetchImportBatches,
  })

  return (
    <div>
      <div className="mb-5 flex items-center gap-2">
        <Link
          to="/admin/products"
          aria-label="Back to products"
          className="rounded-lg border border-gray-200 bg-white p-2 text-gray-500 hover:border-brand hover:text-brand"
        >
          <ArrowLeft size={16} />
        </Link>
        <h1 className="text-xl font-bold">Upload history</h1>
        <Link
          to="/admin/products/import"
          className="ml-auto flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-light"
        >
          <FileUp size={16} /> Import
        </Link>
      </div>

      {isLoading && <ListSkeleton rows={4} withImage />}
      {error && (
        <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
          Couldn't load the history: {(error as Error).message}{' '}
          <button onClick={() => refetch()} className="font-semibold underline">
            Try again
          </button>
        </div>
      )}
      {batches && batches.length === 0 && (
        <p className="py-16 text-center text-gray-400">
          No uploads yet. Products you add with Import will be listed here, so you can see when they went in and manage
          them together.
        </p>
      )}
      {batches && batches.length > 0 && (
        <ul className="space-y-3">
          {batches.map((b) => (
            <BatchCard key={b.id} b={b} />
          ))}
        </ul>
      )}
      {batches && batches.length >= 100 && <p className="mt-4 text-center text-xs text-gray-400">Showing the latest 100 uploads.</p>}
    </div>
  )
}
