import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Eye, EyeOff, FileSpreadsheet, ImageOff, Pencil, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { deleteProduct, moveProductsToCategory, setProductsActive, type AdminProduct } from '../../api/adminCatalog'
import { deleteImportBatchRecord, fetchImportBatch, renameImportBatch } from '../../api/adminImportHistory'
import { fetchCategories } from '../../api/catalog'
import { errorMessage } from '../../api/db'
import { invalidateAll, queryKeys } from '../../api/queryKeys'
import ConfirmDialog from '../../components/admin/ConfirmDialog'
import { ListSkeleton } from '../../components/Skeleton'
import { batchTitle, formatDateTime, formatNaira } from '../../lib/format'

const pill = 'rounded-full px-2 py-0.5 text-xs font-medium'

export default function AdminImportBatch() {
  const { batchId } = useParams<{ batchId: string }>()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [toDelete, setToDelete] = useState<AdminProduct[] | null>(null)
  const [confirmRecord, setConfirmRecord] = useState(false)
  const [typedName, setTypedName] = useState<string | null>(null) // null = not edited, show the saved name
  const [busy, setBusy] = useState(false)

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.admin.importBatch(batchId),
    queryFn: () => fetchImportBatch(batchId!),
    enabled: !!batchId,
  })
  const { data: categories } = useQuery({ queryKey: queryKeys.categories(), queryFn: fetchCategories })

  const savedLabel = data?.batch.label ?? ''
  const name = typedName ?? savedLabel

  const refresh = () =>
    invalidateAll(queryClient, [
      queryKeys.admin.importBatch(batchId),
      queryKeys.admin.importBatches(),
      queryKeys.admin.products(),
      queryKeys.admin.categories(),
      queryKeys.products.root(),
      queryKeys.product.root(),
      queryKeys.variantInfo.root(),
    ])

  const products = data?.products ?? []
  const selectedProducts = products.filter((p) => selected.has(p.id))
  const allSelected = products.length > 0 && products.every((p) => selected.has(p.id))
  const live = products.filter((p) => p.is_active).length
  const removed = data ? Math.max(0, data.batch.product_count - products.length) : 0

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(products.map((p) => p.id)))

  async function saveName() {
    setBusy(true)
    try {
      await renameImportBatch(batchId!, name)
      toast.success('Name saved')
      await refresh()
      setTypedName(null)
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function setVisibility(list: AdminProduct[], active: boolean) {
    if (list.length === 0) return
    setBusy(true)
    try {
      await setProductsActive(list.map((p) => p.id), active)
    } catch (err) {
      return toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
    toast.success(`${active ? 'Showing' : 'Hidden'}: ${list.length} ${list.length === 1 ? 'product' : 'products'}`)
    setSelected(new Set())
    refresh()
  }

  async function moveToCategory(categoryId: string) {
    if (!categoryId || selectedProducts.length === 0) return
    setBusy(true)
    try {
      await moveProductsToCategory(selectedProducts.map((p) => p.id), categoryId)
    } catch (err) {
      return toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
    toast.success(`Moved ${selectedProducts.length} to ${categories?.find((c) => c.id === categoryId)?.name ?? 'the category'}`)
    setSelected(new Set())
    refresh()
  }

  async function confirmDelete() {
    if (!toDelete) return
    setBusy(true)
    let deleted = 0
    let archived = 0
    let failed = 0
    let firstError = ''
    for (const p of toDelete) {
      try {
        const outcome = await deleteProduct(p.id, p.images)
        if (outcome === 'deleted') deleted++
        else archived++
      } catch (err) {
        failed++
        firstError ||= errorMessage(err)
      }
    }
    setBusy(false)
    setToDelete(null)
    setSelected(new Set())
    if (deleted) toast.success(`Deleted ${deleted} ${deleted === 1 ? 'product' : 'products'}`)
    if (archived) {
      toast.message(
        `${archived} ${archived === 1 ? 'product is' : 'products are'} part of past orders, so ${
          archived === 1 ? 'it was' : 'they were'
        } hidden instead of deleted. Order history is untouched.`
      )
    }
    if (failed) toast.error(`Couldn't delete ${failed}: ${firstError}`)
    refresh()
  }

  async function removeRecord() {
    setConfirmRecord(false)
    setBusy(true)
    try {
      await deleteImportBatchRecord(batchId!)
    } catch (err) {
      setBusy(false)
      return toast.error(errorMessage(err))
    }
    await invalidateAll(queryClient, [queryKeys.admin.importBatches()])
    queryClient.removeQueries({ queryKey: queryKeys.admin.importBatch(batchId) })
    toast.success('Removed from the history')
    setBusy(false)
    navigate('/admin/products/imports', { replace: true })
  }

  const back = (
    <Link
      to="/admin/products/imports"
      aria-label="Back to upload history"
      className="rounded-lg border border-gray-200 bg-white p-2 text-gray-500 hover:border-brand hover:text-brand"
    >
      <ArrowLeft size={16} />
    </Link>
  )

  if (isLoading) {
    return (
      <div>
        <div className="mb-5 flex items-center gap-2">{back}</div>
        <ListSkeleton rows={4} withImage />
      </div>
    )
  }
  if (error) {
    return (
      <div>
        <div className="mb-5 flex items-center gap-2">{back}</div>
        <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
          Couldn't load this upload: {errorMessage(error)}{' '}
          <button onClick={() => refetch()} className="font-semibold underline">
            Try again
          </button>
        </div>
      </div>
    )
  }
  if (!data) {
    return (
      <div>
        <div className="mb-5 flex items-center gap-2">{back}</div>
        <p className="py-16 text-center text-gray-400">This upload isn't in the history any more.</p>
      </div>
    )
  }

  const { batch } = data

  return (
    <div className={selected.size > 0 ? 'pb-24' : ''}>
      <div className="mb-4 flex items-center gap-2">
        {back}
        <h1 className="min-w-0 truncate text-xl font-bold">{batchTitle(batch)}</h1>
      </div>

      <section className="mb-4 rounded-xl border border-gray-200 bg-white p-4">
        <p className="text-sm text-gray-600">
          Uploaded {formatDateTime(batch.created_at)}
          {batch.source_file && (
            <>
              {' '}
              from <FileSpreadsheet size={14} className="mb-0.5 inline" /> {batch.source_file}
            </>
          )}
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <span className={`${pill} bg-gray-100 text-gray-700`}>{batch.product_count} uploaded</span>
          <span className={`${pill} bg-green-100 text-green-800`}>{live} live</span>
          {products.length - live > 0 && <span className={`${pill} bg-amber-100 text-amber-700`}>{products.length - live} hidden</span>}
          {removed > 0 && <span className={`${pill} bg-red-100 text-red-700`}>{removed} removed</span>}
        </div>

        <div className="mt-3 flex gap-2">
          <input
            aria-label="Name of this upload"
            value={name}
            onChange={(e) => setTypedName(e.target.value.slice(0, 120))}
            placeholder="Give this upload a name"
            className="min-w-0 flex-1 rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-brand"
          />
          <button
            onClick={saveName}
            disabled={busy || name.trim() === savedLabel}
            className="rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium hover:border-brand disabled:opacity-50"
          >
            Save name
          </button>
        </div>
      </section>

      {products.length === 0 && (
        <div className="py-12 text-center">
          <p className="text-gray-400">Nothing from this upload is left in the store.</p>
          <button
            onClick={() => setConfirmRecord(true)}
            disabled={busy}
            className="mt-3 rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium hover:border-sale hover:text-sale"
          >
            Remove from history
          </button>
        </div>
      )}

      {products.length > 0 && (
        <label className="mb-2 flex items-center gap-2 text-sm text-gray-500">
          <input type="checkbox" checked={allSelected} onChange={toggleAll} className="h-4 w-4 accent-brand" />
          Select all ({products.length})
        </label>
      )}

      <ul className="space-y-3">
        {products.map((p) => {
          const stock = p.product_variants.filter((v) => v.is_active).reduce((n, v) => n + v.stock, 0)
          return (
            <li
              key={p.id}
              className={`flex items-center gap-3 rounded-xl border bg-white p-3 ${selected.has(p.id) ? 'border-brand' : 'border-gray-200'}`}
            >
              <input
                type="checkbox"
                aria-label={`Select ${p.name}`}
                checked={selected.has(p.id)}
                onChange={() => toggle(p.id)}
                className="h-4 w-4 shrink-0 accent-brand"
              />
              <div className="h-20 w-16 shrink-0 overflow-hidden rounded-lg bg-gray-100">
                {p.images[0] ? (
                  <img src={p.images[0]} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center text-gray-300">
                    <ImageOff size={18} />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{p.name}</p>
                <p className="text-xs text-gray-500">{p.categories?.name ?? 'No category'}</p>
                <p className="text-sm font-semibold">{formatNaira(p.price)}</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <span className={`${pill} ${stock === 0 ? 'bg-red-100 text-red-700' : 'bg-gray-100 text-gray-600'}`}>
                    {stock === 0 ? 'Sold out' : `${stock} in stock`}
                  </span>
                  {!p.is_active && <span className={`${pill} bg-amber-100 text-amber-700`}>Hidden</span>}
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  aria-label={p.is_active ? `Hide ${p.name}` : `Show ${p.name}`}
                  title={p.is_active ? 'Hide from store' : 'Show in store'}
                  disabled={busy}
                  onClick={() => setVisibility([p], !p.is_active)}
                  className="rounded-lg border border-gray-200 p-2 text-gray-500 hover:border-brand hover:text-brand"
                >
                  {p.is_active ? <Eye size={16} /> : <EyeOff size={16} />}
                </button>
                <Link
                  to={`/admin/products/${p.id}`}
                  aria-label={`Edit ${p.name}`}
                  className="rounded-lg border border-gray-200 p-2 text-gray-500 hover:border-brand hover:text-brand"
                >
                  <Pencil size={16} />
                </Link>
                <button
                  aria-label={`Delete ${p.name}`}
                  title="Delete"
                  disabled={busy}
                  onClick={() => setToDelete([p])}
                  className="rounded-lg border border-gray-200 p-2 text-gray-500 hover:border-sale hover:text-sale"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </li>
          )
        })}
      </ul>

      {selected.size > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white p-3 shadow-lg">
          <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-2">
            <span className="mr-auto text-sm font-medium">{selected.size} selected</span>
            <select
              aria-label="Move selected to category"
              disabled={busy}
              value=""
              onChange={(e) => moveToCategory(e.target.value)}
              className="rounded-lg border border-gray-200 bg-white px-2 py-2 text-sm"
            >
              <option value="">Move to…</option>
              {categories?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button disabled={busy} onClick={() => setVisibility(selectedProducts, true)} className="rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium hover:border-brand">
              Show
            </button>
            <button disabled={busy} onClick={() => setVisibility(selectedProducts, false)} className="rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium hover:border-brand">
              Hide
            </button>
            <button
              disabled={busy}
              onClick={() => setToDelete(selectedProducts)}
              className="rounded-lg border border-sale px-3 py-2 text-sm font-medium text-sale hover:bg-red-50"
            >
              Delete
            </button>
          </div>
        </div>
      )}

      {toDelete && (
        <ConfirmDialog
          title={`Delete ${toDelete.length} ${toDelete.length === 1 ? 'product' : 'products'}?`}
          confirmLabel="Delete"
          onConfirm={confirmDelete}
          onCancel={() => setToDelete(null)}
        >
          <p>
            {toDelete.length === 1 ? `"${toDelete[0].name}" is` : 'They are'} removed from the store for good. Anything that customers
            have already ordered is hidden instead, so order history stays intact.
          </p>
        </ConfirmDialog>
      )}

      {confirmRecord && (
        <ConfirmDialog
          title="Remove this upload from the history?"
          confirmLabel="Remove"
          onConfirm={removeRecord}
          onCancel={() => setConfirmRecord(false)}
        >
          <p>Only this entry is removed. It has no products left, so nothing in your store changes.</p>
        </ConfirmDialog>
      )}
    </div>
  )
}
