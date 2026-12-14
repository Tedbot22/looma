import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as supabaseModule from '../lib/supabase'
import type { FakeSupabase } from '../test/fakeSupabase'
import { createProductWithVariants, type ProductPayload } from './adminCatalog'
import { importProducts, type ImportItem } from './adminImport'

vi.mock('../lib/supabase', async () => {
  const { fakeSupabase } = await import('../test/fakeSupabase')
  const fake = fakeSupabase()
  return { supabase: fake.client, fake }
})
const fake = (supabaseModule as unknown as { fake: FakeSupabase }).fake

beforeEach(() => fake.reset())

const payload: ProductPayload = {
  name: 'Dress',
  description: null,
  details: null,
  category_id: 'c1',
  price: 5000,
  compare_at_price: null,
  images: [],
  size_guide: null,
  is_active: true,
}
const variant = { color: null, size: 'S', stock: 2, image: null, is_active: true }

const item = (id: string, name: string): ImportItem => ({
  id,
  name,
  categoryId: 'c1',
  newCategory: null,
  price: 5000,
  compareAt: null,
  description: '',
  details: '',
  images: [{ ref: 'https://x/y.jpg', url: 'https://x/y.jpg', file: null }],
  sizeGuide: null,
  isActive: true,
  variants: [{ color: null, size: 'S', stock: 2 }],
})

describe('createProductWithVariants', () => {
  it('adds the product then all its options in one insert', async () => {
    fake.respondWith((call) => (call.target === 'products' ? { data: { id: 'p1' } } : {}))
    await expect(createProductWithVariants(payload, [variant, { ...variant, size: 'M' }])).resolves.toBe('p1')
    const inserts = fake.calls.filter((c) => c.target === 'product_variants')
    expect(inserts).toHaveLength(1)
    expect(JSON.stringify(inserts[0].steps)).toContain('"product_id":"p1"')
  })

  it('removes the half-made product when the options fail', async () => {
    fake.respondWith((call) =>
      call.target === 'products' ? { data: { id: 'p1' } } : call.target === 'product_variants' ? { error: { message: 'bad option' } } : {}
    )
    await expect(createProductWithVariants(payload, [variant])).rejects.toMatchObject({ message: 'bad option' })
    expect(fake.calls.some((c) => c.kind === 'rpc' && c.target === 'admin_delete_product')).toBe(true)
  })
})

describe('importProducts', () => {
  it('keeps going when one product fails and reports each result', async () => {
    let productInserts = 0
    fake.respondWith((call) => {
      if (call.target !== 'products') return {}
      productInserts++
      return productInserts === 1 ? { error: { message: 'name too long' } } : { data: { id: `p${productInserts}` } }
    })
    const seen: number[] = []
    const results = await importProducts([item('a', 'One'), item('b', 'Two')], (done) => seen.push(done))
    expect(results).toEqual([
      { id: 'a', ok: false, error: 'name too long' },
      { id: 'b', ok: true, productId: 'p2' },
    ])
    expect(seen.at(-1)).toBe(2)
  })
})
