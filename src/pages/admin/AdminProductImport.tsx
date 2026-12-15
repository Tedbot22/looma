import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Download,
  FileSpreadsheet,
  History,
  ImageOff,
  ImagePlus,
  X,
  XCircle,
} from 'lucide-react'
import { toast } from 'sonner'
import { fetchAdminProducts } from '../../api/adminCatalog'
import { importProducts, type ImportItem } from '../../api/adminImport'
import { fetchCategories } from '../../api/catalog'
import { errorMessage } from '../../api/db'
import { invalidateAll, queryKeys } from '../../api/queryKeys'
import ConfirmDialog from '../../components/admin/ConfirmDialog'
import { formatNaira } from '../../lib/format'
import {
  MAX_IMPORT_PRODUCTS,
  buildPhotoLookup,
  checkDraft,
  parseProductSheet,
  templateCsv,
  type CheckedDraft,
  type ProductDraft,
} from '../../lib/productImport'

const inputClass = 'w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-brand'

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob(['\uFEFF' + text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export default function AdminProductImport() {
  const queryClient = useQueryClient()
  const csvInput = useRef<HTMLInputElement>(null)
  const photoInput = useRef<HTMLInputElement>(null)

  const [drafts, setDrafts] = useState<ProductDraft[] | null>(null) // null = still on the first step
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [photos, setPhotos] = useState<File[]>([])
  const [createMissing, setCreateMissing] = useState(false)
  const [unknownColumns, setUnknownColumns] = useState<string[]>([])
  const [pasted, setPasted] = useState('')
  const [label, setLabel] = useState('') // the owner's optional name for this upload
  const [sourceFile, setSourceFile] = useState('')
  const [batchId, setBatchId] = useState<string | null>(null) // set after the first push; retries join the same upload
  const [readError, setReadError] = useState<string | null>(null)
  const [failures, setFailures] = useState<Map<string, string>>(new Map())
  const [confirming, setConfirming] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [finished, setFinished] = useState<number | null>(null) // how many products the last push added

  const { data: categories } = useQuery({ queryKey: queryKeys.categories(), queryFn: fetchCategories })
  const { data: products } = useQuery({ queryKey: queryKeys.admin.products(), queryFn: fetchAdminProducts })

  const existingNames = useMemo(() => new Set((products ?? []).map((p) => p.name.trim().toLowerCase())), [products])
  const photoLookup = useMemo(() => buildPhotoLookup(photos), [photos])

  // Previews for photos picked from the device. They are released when the picks change.
  const previews = useMemo(() => new Map(photos.map((f) => [f, URL.createObjectURL(f)] as const)), [photos])
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews])

  // Don't let the tab close in the middle of a push.
  const pushing = progress !== null
  useEffect(() => {
    if (!pushing) return
    const stop = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', stop)
    return () => window.removeEventListener('beforeunload', stop)
  }, [pushing])

  const checks = useMemo(() => {
    const map = new Map<string, CheckedDraft>()
    for (const d of drafts ?? []) {
      map.set(
        d.id,
        checkDraft(d, { categories: categories ?? [], createMissingCategories: createMissing, existingNames, photos: photoLookup })
      )
    }
    return map
  }, [drafts, categories, createMissing, existingNames, photoLookup])

  /* ------------------------------ step 1: read the sheet ------------------------------ */

  function startReview(text: string, source: string) {
    const result = parseProductSheet(text)
    if (result.fatal) {
      setReadError(result.fatal)
      return
    }
    if (result.drafts.length > MAX_IMPORT_PRODUCTS) {
      setReadError(`That's ${result.drafts.length} products. Import up to ${MAX_IMPORT_PRODUCTS} at a time.`)
      return
    }
    setReadError(null)
    setUnknownColumns(result.unknownColumns)
    setDrafts(result.drafts)
    // Products already in the store start unticked, so a repeat upload doesn't create copies.
    setExcluded(new Set(result.drafts.filter((d) => existingNames.has(d.name.trim().toLowerCase())).map((d) => d.id)))
    setExpanded(new Set())
    setFailures(new Map())
    setFinished(null)
    setBatchId(null)
    setSourceFile(source)
  }

  async function handleCsv(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.size > 2 * 1024 * 1024) return setReadError('That file is too big. Keep it under 2 MB.')
    if (/\.xlsx?$/i.test(file.name)) {
      return setReadError('Excel files (.xlsx) can\'t be read yet. In Excel choose File → Save As → CSV, then upload that.')
    }
    startReview(await file.text(), file.name)
  }

  function reset() {
    setDrafts(null)
    setPhotos([])
    setPasted('')
    setLabel('')
    setSourceFile('')
    setBatchId(null)
    setReadError(null)
    setFailures(new Map())
    setFinished(null)
  }

  /* ------------------------------ step 2: review and fix ------------------------------ */

  const patch = (id: string, change: Partial<ProductDraft>) =>
    setDrafts((prev) => prev?.map((d) => (d.id === id ? { ...d, ...change } : d)) ?? null)

  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  }

  const removeDraft = (id: string) => setDrafts((prev) => prev?.filter((d) => d.id !== id) ?? null)

  function addPhotos(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []).filter((f) => f.type.startsWith('image/'))
    e.target.value = ''
    // A photo picked again replaces the earlier one with the same name.
    setPhotos((prev) => [...prev.filter((p) => !picked.some((n) => n.name.toLowerCase() === p.name.toLowerCase())), ...picked])
  }

  const list = drafts ?? []
  const included = list.filter((d) => !excluded.has(d.id))
  const pushable = included.filter((d) => checks.get(d.id)!.errors.length === 0)
  const blocked = included.length - pushable.length
  const withWarnings = pushable.filter((d) => checks.get(d.id)!.warnings.length > 0).length
  const photoRefsMissing = list.some((d) => checks.get(d.id)!.warnings.some((w) => w.startsWith('Photo not picked')))

  /* ------------------------------ step 3: the push ------------------------------ */

  async function push() {
    setConfirming(false)
    const items: ImportItem[] = pushable.map((d) => {
      const c = checks.get(d.id)!
      return {
        id: d.id,
        name: d.name,
        categoryId: c.categoryId,
        newCategory: c.newCategory,
        price: c.price,
        compareAt: c.compareAt,
        description: d.description,
        details: d.details,
        images: c.images,
        sizeGuide: c.sizeGuide,
        isActive: c.isActive,
        variants: d.variants,
      }
    })

    setFailures(new Map())
    setProgress({ done: 0, total: items.length })
    let outcome
    try {
      outcome = await importProducts(items, (done, total) => setProgress({ done, total }), { batchId, label, sourceFile })
    } catch (err) {
      // Raised before anything was added (the upload couldn't be recorded), so nothing needs undoing.
      toast.error(`Nothing was added: ${errorMessage(err)}`)
      return
    } finally {
      setProgress(null)
    }

    const { results } = outcome
    setBatchId(outcome.batchId)
    const added = new Set(results.filter((r) => r.ok).map((r) => r.id))
    const failed = new Map(results.flatMap((r) => (r.ok ? [] : [[r.id, r.error] as const])))
    setFailures(failed)
    // Products that went in leave the list; the ones that failed stay, with the reason, ready to retry.
    setDrafts((prev) => prev?.filter((d) => !added.has(d.id)) ?? null)
    setFinished((prev) => (prev ?? 0) + added.size)

    if (added.size > 0) {
      await invalidateAll(queryClient, [
        queryKeys.admin.products(),
        queryKeys.admin.categories(),
        queryKeys.admin.importBatches(),
        queryKeys.categories(),
        queryKeys.products.root(),
        queryKeys.product.root(),
        queryKeys.variantInfo.root(),
      ])
      toast.success(`Added ${added.size} ${added.size === 1 ? 'product' : 'products'} to the store`)
    }
    if (failed.size > 0) toast.error(`${failed.size} couldn't be added. They're still on this page with the reason.`)
  }

  /* ---------------------------------- screens ---------------------------------- */

  const header = (
    <div className="mb-5 flex items-center gap-2">
      <Link
        to="/admin/products"
        aria-label="Back to products"
        className="rounded-lg border border-gray-200 bg-white p-2 text-gray-500 hover:border-brand hover:text-brand"
      >
        <ArrowLeft size={16} />
      </Link>
      <h1 className="text-xl font-bold">Import products</h1>
      <Link
        to="/admin/products/imports"
        className="ml-auto flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:border-brand hover:text-brand"
      >
        <History size={16} /> Upload history
      </Link>
    </div>
  )

  // Everything went in.
  if (drafts && drafts.length === 0 && finished) {
    return (
      <div>
        {header}
        <div className="rounded-xl border border-gray-200 bg-white p-8 text-center">
          <CheckCircle2 size={40} className="mx-auto text-green-600" />
          <p className="mt-3 text-lg font-semibold">
            {finished} {finished === 1 ? 'product' : 'products'} added
          </p>
          <p className="mt-1 text-sm text-gray-500">They're in your store now. Hidden ones stay hidden until you show them.</p>
          <div className="mt-5 flex justify-center gap-2">
            {batchId && (
              <Link
                to={`/admin/products/imports/${batchId}`}
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-light"
              >
                View this upload
              </Link>
            )}
            <Link to="/admin/products" className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium hover:border-brand">
              See products
            </Link>
            <button onClick={reset} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium hover:border-brand">
              Import more
            </button>
          </div>
        </div>
      </div>
    )
  }

  // Step 1: choose the sheet.
  if (!drafts) {
    return (
      <div>
        {header}
        <div className="space-y-4">
          <section className="rounded-xl border border-gray-200 bg-white p-5">
            <h2 className="font-semibold">1. Fill in the sheet</h2>
            <p className="mt-1 text-sm text-gray-600">
              One row per product. For a product in several colours, repeat its name and category on a new row for each colour, and
              put that colour's photos on its row: the first photo becomes the colour's picture, so choosing the colour in the store
              jumps to it. Write sizes in one cell like <code className="rounded bg-gray-100 px-1">S:2|M:3|L:1</code> (size:stock). Photos can be web
              links, or file names that you pick on the next screen.
            </p>
            <button
              onClick={() => download('looma-products-template.csv', templateCsv((categories ?? []).map((c) => c.name)))}
              className="mt-3 flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium hover:border-brand hover:text-brand"
            >
              <Download size={16} /> Download template
            </button>
          </section>

          <section className="rounded-xl border border-gray-200 bg-white p-5">
            <h2 className="font-semibold">2. Upload it</h2>
            <p className="mt-1 text-sm text-gray-600">Save the sheet as CSV (in Excel: File → Save As → CSV). You'll check everything before anything is added.</p>
            <input ref={csvInput} type="file" accept=".csv,.tsv,.txt,text/csv" onChange={handleCsv} className="hidden" />
            <button
              onClick={() => csvInput.current?.click()}
              disabled={!categories || !products}
              className="mt-3 flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-light disabled:opacity-60"
            >
              <FileSpreadsheet size={16} /> Choose CSV file
            </button>

            <details className="mt-4 text-sm">
              <summary className="cursor-pointer text-gray-600 hover:text-brand">Or paste rows copied from Google Sheets or Excel</summary>
              <textarea
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
                rows={6}
                placeholder="Paste here, including the title row"
                className={`${inputClass} mt-2 font-mono text-xs`}
              />
              <button
                onClick={() => startReview(pasted, 'Pasted rows')}
                disabled={!pasted.trim() || !categories || !products}
                className="mt-2 rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium hover:border-brand disabled:opacity-60"
              >
                Review pasted rows
              </button>
            </details>

            {readError && (
              <p role="alert" className="mt-4 flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">
                <XCircle size={16} className="mt-0.5 shrink-0" /> {readError}
              </p>
            )}
          </section>
        </div>
      </div>
    )
  }

  // Step 2: review.
  return (
    <div className={included.length > 0 ? 'pb-28' : ''}>
      {header}

      {finished !== null && finished > 0 && failures.size > 0 && (
        <p className="mb-3 rounded-lg bg-green-50 p-3 text-sm text-green-800">
          {finished} added. The ones below didn't go in. Fix them or untick them, then push again.
        </p>
      )}

      {unknownColumns.length > 0 && (
        <p className="mb-3 flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          These columns weren't recognised and were skipped: {unknownColumns.join(', ')}.
        </p>
      )}

      <div className="mb-4 rounded-xl border border-gray-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-full bg-green-100 px-2.5 py-1 font-medium text-green-800">{pushable.length} ready</span>
          {blocked > 0 && <span className="rounded-full bg-red-100 px-2.5 py-1 font-medium text-red-700">{blocked} need fixing</span>}
          {withWarnings > 0 && <span className="rounded-full bg-amber-100 px-2.5 py-1 font-medium text-amber-700">{withWarnings} with warnings</span>}
          {list.length - included.length > 0 && (
            <span className="rounded-full bg-gray-100 px-2.5 py-1 font-medium text-gray-600">{list.length - included.length} skipped</span>
          )}
          <button onClick={reset} className="ml-auto text-gray-500 hover:text-brand">
            Start over
          </button>
        </div>

        <div className="mt-3 border-t border-gray-100 pt-3">
          <label className="block text-sm text-gray-700">
            Name this upload <span className="text-gray-400">(optional, helps you find it in the history)</span>
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value.slice(0, 120))}
              placeholder="e.g. December thrift haul"
              className={`${inputClass} mt-1`}
            />
          </label>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-gray-100 pt-3">
          <input ref={photoInput} type="file" accept="image/*" multiple onChange={addPhotos} className="hidden" />
          <button
            onClick={() => photoInput.current?.click()}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium hover:border-brand hover:text-brand ${
              photoRefsMissing ? 'border-amber-300 bg-amber-50' : 'border-gray-200'
            }`}
          >
            <ImagePlus size={16} /> Add photos{photos.length > 0 && ` (${photos.length} picked)`}
          </button>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={createMissing} onChange={(e) => setCreateMissing(e.target.checked)} className="h-4 w-4 accent-brand" />
            Create missing categories
          </label>
        </div>
      </div>

      <ul className="space-y-3">
        {list.map((d) => {
          const c = checks.get(d.id)!
          const isIncluded = !excluded.has(d.id)
          const open = expanded.has(d.id)
          const failure = failures.get(d.id)
          const cover = c.images[0] ? (c.images[0].url ?? previews.get(c.images[0].file!) ?? null) : null
          const totalStock = d.variants.reduce((n, v) => n + v.stock, 0)
          const hasError = c.errors.length > 0 || !!failure

          return (
            <li
              key={d.id}
              className={`rounded-xl border bg-white p-3 ${hasError && isIncluded ? 'border-red-300' : isIncluded ? 'border-gray-200' : 'border-gray-200 opacity-60'}`}
            >
              <div className="flex items-start gap-3">
                <input
                  type="checkbox"
                  aria-label={`Include ${d.name || 'product'}`}
                  checked={isIncluded}
                  onChange={() => setExcluded((prev) => toggle(prev, d.id))}
                  className="mt-2 h-4 w-4 shrink-0 accent-brand"
                />
                <div className="h-20 w-16 shrink-0 overflow-hidden rounded-lg bg-gray-100">
                  {cover ? (
                    <img src={cover} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full items-center justify-center text-gray-300">
                      <ImageOff size={18} />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-2">
                  <input
                    aria-label="Product name"
                    value={d.name}
                    onChange={(e) => patch(d.id, { name: e.target.value })}
                    placeholder="Product name"
                    className={`${inputClass} font-medium`}
                  />
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    <select
                      aria-label="Category"
                      value={c.categoryId ? (categories?.find((x) => x.id === c.categoryId)?.name ?? d.category) : d.category}
                      onChange={(e) => patch(d.id, { category: e.target.value })}
                      className={`${inputClass} col-span-2 sm:col-span-1`}
                    >
                      {!c.categoryId && <option value={d.category}>{d.category ? `${d.category}${c.newCategory ? ' (new)' : ''}` : 'Choose category…'}</option>}
                      {categories?.map((x) => (
                        <option key={x.id} value={x.name}>
                          {x.name}
                        </option>
                      ))}
                    </select>
                    <input aria-label="Price" inputMode="decimal" value={d.price} onChange={(e) => patch(d.id, { price: e.target.value })} placeholder="Price" className={inputClass} />
                    <input
                      aria-label="Original price"
                      inputMode="decimal"
                      value={d.compareAt}
                      onChange={(e) => patch(d.id, { compareAt: e.target.value })}
                      placeholder="Original price"
                      className={inputClass}
                    />
                  </div>
                </div>

                <button
                  aria-label={`Remove ${d.name || 'product'} from this import`}
                  title="Remove from this import"
                  onClick={() => removeDraft(d.id)}
                  className="shrink-0 rounded-lg border border-gray-200 p-2 text-gray-500 hover:border-sale hover:text-sale"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Messages */}
              {(failure || c.errors.length > 0 || c.warnings.length > 0) && (
                <ul className="mt-2 space-y-1 pl-7 text-xs">
                  {failure && (
                    <li className="flex gap-1.5 text-red-700">
                      <XCircle size={14} className="mt-px shrink-0" /> Not added: {failure}
                    </li>
                  )}
                  {c.errors.map((m) => (
                    <li key={m} className="flex gap-1.5 text-red-700">
                      <XCircle size={14} className="mt-px shrink-0" /> {m}
                    </li>
                  ))}
                  {c.warnings.map((m) => (
                    <li key={m} className="flex gap-1.5 text-amber-700">
                      <AlertTriangle size={14} className="mt-px shrink-0" /> {m}
                    </li>
                  ))}
                </ul>
              )}

              <button
                onClick={() => setExpanded((prev) => toggle(prev, d.id))}
                aria-expanded={open}
                className="mt-2 flex items-center gap-1 pl-7 text-xs text-gray-500 hover:text-brand"
              >
                <ChevronDown size={14} className={open ? 'rotate-180' : ''} />
                {d.variants.length} {d.variants.length === 1 ? 'option' : 'options'}, {totalStock} in stock
                {Number.isFinite(c.price) && c.price > 0 && <span className="ml-2 text-gray-400">{formatNaira(c.price)}</span>}
              </button>

              {open && (
                <div className="mt-2 space-y-2 pl-7 text-xs text-gray-600">
                  <table className="w-full max-w-sm">
                    <thead>
                      <tr className="text-left text-gray-400">
                        <th className="pb-1 font-medium">Colour</th>
                        <th className="pb-1 font-medium">Photo</th>
                        <th className="pb-1 font-medium">Size</th>
                        <th className="pb-1 font-medium">Stock</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.variants.map((v, i) => (
                        <tr key={i}>
                          <td className="py-0.5">{v.color ?? '-'}</td>
                          <td className="py-0.5">
                            {(() => {
                              const img = v.color ? c.images.find((x) => x.ref === v.imageRef) : undefined
                              const src = img ? (img.url ?? previews.get(img.file!) ?? null) : null
                              return src ? <img src={src} alt={`${v.color} photo`} className="h-8 w-6 rounded object-cover" /> : '-'
                            })()}
                          </td>
                          <td className="py-0.5">{v.size ?? '-'}</td>
                          <td className="py-0.5">{v.stock}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {d.description && <p className="max-w-prose">{d.description}</p>}
                  {c.images.length > 1 && <p>{c.images.length} photos</p>}
                  <p className="text-gray-400">From sheet line {d.line}.</p>
                </div>
              )}
            </li>
          )
        })}
      </ul>

      {/* Push bar */}
      {included.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white p-3 shadow-lg">
          <div className="mx-auto flex max-w-4xl items-center gap-3">
            <p className="mr-auto text-sm text-gray-600">
              {blocked > 0 ? `${blocked} still need fixing and will be left out.` : 'Nothing is added until you push.'}
            </p>
            <button
              onClick={() => setConfirming(true)}
              disabled={pushable.length === 0 || pushing}
              className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-light disabled:opacity-60"
            >
              Push {pushable.length} {pushable.length === 1 ? 'product' : 'products'}
            </button>
          </div>
        </div>
      )}

      {confirming && (
        <ConfirmDialog
          title={`Add ${pushable.length} ${pushable.length === 1 ? 'product' : 'products'} to your store?`}
          confirmLabel="Push to store"
          onConfirm={push}
          onCancel={() => setConfirming(false)}
        >
          <p>
            {pushable.length === 1 ? 'It goes' : 'They go'} live right away, except any marked hidden.
            {blocked > 0 && ` ${blocked} with problems will be left out.`}
            {withWarnings > 0 && ` ${withWarnings} ${withWarnings === 1 ? 'has' : 'have'} warnings (like missing photos).`}
          </p>
        </ConfirmDialog>
      )}

      {progress && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="alertdialog" aria-modal="true" aria-label="Adding products">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <p className="font-semibold">Adding products…</p>
            <p className="mt-1 text-sm text-gray-600">
              {progress.done} of {progress.total}. Keep this page open.
            </p>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-gray-100">
              <div className="h-full bg-brand transition-all" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
