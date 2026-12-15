// Upload history: which bulk imports happened, when, and which products each one added.

import { supabase } from '../lib/supabase'
import type { AdminProduct } from './adminCatalog'
import { run, unwrap } from './db'

export interface ImportBatch {
  id: string
  created_at: string
  label: string | null
  source_file: string | null
  product_count: number // how many went in when it was uploaded
}

export interface ImportBatchSummary extends ImportBatch {
  remaining: number // how many of them are still in the store
  live: number // ... and shown to shoppers
  hidden: number // ... and hidden
  covers: string[] // up to four photos, for the list
}

type BatchRow = ImportBatch & {
  import_batch_products: { products: { is_active: boolean; images: string[] } | null }[]
}

// The most recent uploads, newest first, each with how its products are doing now.
export async function fetchImportBatches(): Promise<ImportBatchSummary[]> {
  const rows = await unwrap<BatchRow[]>(
    supabase
      .from('import_batches')
      .select('*, import_batch_products(products(is_active, images))')
      .order('created_at', { ascending: false })
      .limit(100) as unknown as PromiseLike<{ data: BatchRow[] | null; error: null }>
  )
  return rows.map(({ import_batch_products: links, ...batch }) => {
    const products = links.map((l) => l.products).filter((p): p is { is_active: boolean; images: string[] } => !!p)
    return {
      ...batch,
      remaining: products.length,
      live: products.filter((p) => p.is_active).length,
      hidden: products.filter((p) => !p.is_active).length,
      covers: products.map((p) => p.images[0]).filter(Boolean).slice(0, 4),
    }
  })
}

export interface ImportBatchDetail {
  batch: ImportBatch
  products: AdminProduct[]
}

// One upload and the products from it that are still in the store.
export async function fetchImportBatch(batchId: string): Promise<ImportBatchDetail | null> {
  const batch = await unwrap<ImportBatch | null>(supabase.from('import_batches').select('*').eq('id', batchId).maybeSingle())
  if (!batch) return null
  const links = await unwrap<{ products: AdminProduct | null }[]>(
    supabase
      .from('import_batch_products')
      .select('products(*, categories(name), product_variants(stock, is_active))')
      .eq('batch_id', batchId) as unknown as PromiseLike<{ data: { products: AdminProduct | null }[] | null; error: null }>
  )
  const products = links.map((l) => l.products).filter((p): p is AdminProduct => !!p)
  products.sort((a, b) => a.name.localeCompare(b.name))
  return { batch, products }
}

export const renameImportBatch = (batchId: string, label: string) =>
  run(supabase.from('import_batches').update({ label: label.trim() || null }).eq('id', batchId))

// Removes only the history entry. Products are never touched, so this is for uploads with nothing left in them.
export const deleteImportBatchRecord = (batchId: string) => run(supabase.from('import_batches').delete().eq('id', batchId))
