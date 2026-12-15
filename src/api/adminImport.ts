// Pushes reviewed products from the bulk import into the store: photos first, then the product and its options.
// One product failing never stops the rest. Each result says what happened, so the screen can keep the failed
// ones for another try.

import { supabase } from '../lib/supabase'
import { addCategory, createProductWithVariants, type ProductPayload } from './adminCatalog'
import { errorMessage, run, unwrap } from './db'
import { uploadProductImage } from './storage'
import type { ResolvedImage } from '../lib/productImport'

export interface ImportItem {
  id: string // the draft's local id
  name: string
  categoryId: string | null
  newCategory: string | null // created first when categoryId is null
  price: number
  compareAt: number | null
  description: string
  details: string
  images: ResolvedImage[]
  sizeGuide: 'clothing' | 'shoes' | 'none' | null
  isActive: boolean
  variants: { color: string | null; size: string | null; stock: number; imageRef: string | null }[]
}

export type ImportResult = { id: string; ok: true; productId: string } | { id: string; ok: false; error: string }

// Creates the categories that don't exist yet (once each) and returns name -> id.
async function ensureCategories(names: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const unique = [...new Set(names.map((n) => n.trim()).filter(Boolean))]
  if (unique.length === 0) return out

  const { data: existing } = await supabase.from('categories').select('id, name, sort_order')
  const rows = (existing ?? []) as { id: string; name: string; sort_order: number }[]
  let nextOrder = rows.reduce((m, r) => Math.max(m, r.sort_order), -1) + 1

  for (const name of unique) {
    const found = rows.find((r) => r.name.trim().toLowerCase() === name.toLowerCase())
    if (found) {
      out.set(name.toLowerCase(), found.id)
      continue
    }
    await addCategory(name, nextOrder++)
    const { data } = await supabase.from('categories').select('id').eq('name', name).maybeSingle()
    if (data?.id) out.set(name.toLowerCase(), data.id as string)
  }
  return out
}

// Runs fn over the items a few at a time, keeping the results in order. Fifteen photos at once would strain a phone
// (each is shrunk in memory before it is sent), so they go three at a time. After a failure nothing new is started.
export async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  let failed = false
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++
      try {
        out[i] = await fn(items[i])
      } catch (err) {
        failed = true
        throw err
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

const UPLOADS_AT_ONCE = 3

export interface ImportOptions {
  batchId?: string | null // add to an upload that already exists (a retry of the same review session)
  label?: string // the owner's name for this upload, optional
  sourceFile?: string // the file the sheet came from, optional
}

export interface ImportOutcome {
  results: ImportResult[]
  batchId: string | null // the upload record these products belong to; null when nothing went in and it was dropped
}

// Records the upload first, so every product pushed afterwards can be tagged with it.
async function startBatch(options: ImportOptions): Promise<string> {
  const row = await unwrap<{ id: string }>(
    supabase
      .from('import_batches')
      .insert({ label: options.label?.trim() || null, source_file: options.sourceFile?.trim() || null })
      .select('id')
      .single()
  )
  return row.id
}

// Sets the upload's count to the number of its products that exist now, or drops the record when it ended up empty
// and was created by this very push (nothing to show in the history).
async function finishBatch(batchId: string, createdHere: boolean): Promise<string | null> {
  const { count, error } = await supabase
    .from('import_batch_products')
    .select('product_id', { count: 'exact', head: true })
    .eq('batch_id', batchId)
  if (error) return batchId // the record stays; its count is corrected next time
  if (!count && createdHere) {
    await supabase.from('import_batches').delete().eq('id', batchId)
    return null
  }
  await run(supabase.from('import_batches').update({ product_count: count ?? 0 }).eq('id', batchId))
  return batchId
}

export async function importProducts(
  items: ImportItem[],
  onProgress: (done: number, total: number) => void,
  options: ImportOptions = {}
): Promise<ImportOutcome> {
  // If the history can't be recorded this throws before anything is added, so no product is ever left untracked.
  const createdHere = !options.batchId
  const batchId = options.batchId ?? (await startBatch(options))

  const results: ImportResult[] = []
  let newCategoryIds = new Map<string, string>()

  try {
    newCategoryIds = await ensureCategories(items.filter((i) => !i.categoryId && i.newCategory).map((i) => i.newCategory!))
  } catch (err) {
    // Nothing was pushed yet: every product that needed a new category fails with the reason.
    const error = `Couldn't create the category: ${errorMessage(err)}`
    for (const i of items) if (!i.categoryId && i.newCategory) results.push({ id: i.id, ok: false, error })
  }
  const failedAlready = new Set(results.map((r) => r.id))
  const todo = items.filter((i) => !failedAlready.has(i.id))

  let done = results.length
  onProgress(done, items.length)

  for (const item of todo) {
    try {
      const categoryId = item.categoryId ?? newCategoryIds.get((item.newCategory ?? '').toLowerCase()) ?? null
      if (!categoryId) throw new Error('Category could not be found.')

      // Photos: web links are kept as they are, picked files are shrunk and uploaded.
      const urls = await mapLimited(item.images, UPLOADS_AT_ONCE, async (img) => img.url ?? uploadProductImage(img.file!))

      const payload: ProductPayload = {
        name: item.name.trim(),
        description: item.description.trim() || null,
        details: item.details.trim() || null,
        category_id: categoryId,
        price: item.price,
        compare_at_price: item.compareAt,
        images: urls,
        size_guide: item.sizeGuide,
        is_active: item.isActive,
      }
      // A colour's photo is one of the product's photos, so the store can show it as the swatch and jump the
      // carousel to it. A photo that wasn't used (not picked, or past the photo limit) leaves the colour without one.
      const urlFor = (ref: string | null) => {
        const at = ref ? item.images.findIndex((img) => img.ref === ref) : -1
        return at === -1 ? null : urls[at]
      }
      const variants = item.variants.map((v) => ({
        color: v.color,
        size: v.size,
        stock: v.stock,
        image: v.color ? urlFor(v.imageRef) : null,
        is_active: true,
      }))
      const productId = await createProductWithVariants(payload, variants, batchId)
      results.push({ id: item.id, ok: true, productId })
    } catch (err) {
      results.push({ id: item.id, ok: false, error: errorMessage(err) })
    }
    onProgress(++done, items.length)
  }

  return { results, batchId: await finishBatch(batchId, createdHere) }
}
