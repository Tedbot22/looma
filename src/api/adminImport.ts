// Pushes reviewed products from the bulk import into the store: photos first, then the product and its options.
// One product failing never stops the rest. Each result says what happened, so the screen can keep the failed
// ones for another try.

import { supabase } from '../lib/supabase'
import { addCategory, createProductWithVariants, type ProductPayload } from './adminCatalog'
import { errorMessage } from './db'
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
  variants: { color: string | null; size: string | null; stock: number }[]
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

export async function importProducts(
  items: ImportItem[],
  onProgress: (done: number, total: number) => void
): Promise<ImportResult[]> {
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
      const urls = await Promise.all(item.images.map((img) => (img.url ? Promise.resolve(img.url) : uploadProductImage(img.file!))))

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
      const variants = item.variants.map((v) => ({
        color: v.color,
        size: v.size,
        stock: v.stock,
        image: null,
        is_active: true,
      }))
      const productId = await createProductWithVariants(payload, variants)
      results.push({ id: item.id, ok: true, productId })
    } catch (err) {
      results.push({ id: item.id, ok: false, error: errorMessage(err) })
    }
    onProgress(++done, items.length)
  }
  return results
}
