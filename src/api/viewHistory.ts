import { supabase } from '../lib/supabase'
import type { ViewStat } from '../lib/recentlyViewed'

export interface ViewHistory {
  ids: string[] // newest first
  stats: Record<string, ViewStat>
}

export async function fetchViewHistory(userId: string): Promise<ViewHistory> {
  const { data, error } = await supabase
    .from('product_views')
    .select('product_id, views, last_viewed_at')
    .eq('user_id', userId)
    .order('last_viewed_at', { ascending: false })
    .limit(100)
  if (error) throw error
  return {
    ids: data.map((r) => r.product_id as string),
    stats: Object.fromEntries(data.map((r) => [r.product_id, { views: r.views, last: Date.parse(r.last_viewed_at) }])),
  }
}

export async function recordProductView(productId: string) {
  const { error } = await supabase.rpc('record_product_view', { p_product_id: productId })
  if (error) throw error
}

export async function clearViewHistory(userId: string) {
  const { error } = await supabase.from('product_views').delete().eq('user_id', userId)
  if (error) throw error
}
