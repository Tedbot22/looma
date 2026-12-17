// "Tell me when it's back": one row per customer and product. When the item has stock again, the server queues a
// push message and an email (see plan_stock_alerts in the database).

import { supabase } from '../lib/supabase'
import { run, unwrap } from './db'

export const hasStockAlert = async (productId: string): Promise<boolean> => {
  const rows = await unwrap<{ product_id: string }[]>(
    supabase.from('stock_alerts').select('product_id').eq('product_id', productId).is('notified_at', null)
  )
  return rows.length > 0
}

export const addStockAlert = (productId: string) =>
  run(supabase.from('stock_alerts').upsert({ product_id: productId, notified_at: null, created_at: new Date().toISOString() }, { onConflict: 'user_id,product_id' }))

export const removeStockAlert = (productId: string) => run(supabase.from('stock_alerts').delete().eq('product_id', productId))
