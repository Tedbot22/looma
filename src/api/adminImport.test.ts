import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as supabaseModule from '../lib/supabase'
import type { Answer, FakeSupabase, RecordedCall } from '../test/fakeSupabase'
import { describe as steps } from '../test/fakeSupabase'
import { createProductWithVariants, type ProductPayload } from './adminCatalog'
import { importProducts, mapLimited, type ImportItem } from './adminImport'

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
  variants: [{ color: null, size: 'S', stock: 2, imageRef: null }],
})

const method = (call: RecordedCall) => call.steps[0]?.[0]
const countAnswer = (count: number) => ({ count }) as unknown as Answer

// A database that accepts everything: new products get ids p1, p2, ... and the upload record gets id b1.
function acceptAll(options: { failProduct?: number; memberCount?: number } = {}) {
  let products = 0
  fake.respondWith((call) => {
    if (call.target === 'products') {
      products++
      return options.failProduct === products ? { error: { message: 'name too long' } } : { data: { id: `p${products}` } }
    }
    if (call.target === 'import_batches' && method(call) === 'insert') return { data: { id: 'b1' } }
    if (call.target === 'import_batch_products' && method(call) === 'select') return countAnswer(options.memberCount ?? products)
    return {}
  })
}

describe('createProductWithVariants', () => {
  it('adds the product, then all its options in one insert', async () => {
    fake.respondWith((call) => (call.target === 'products' ? { data: { id: 'p1' } } : {}))
    await expect(createProductWithVariants(payload, [variant, { ...variant, size: 'M' }])).resolves.toBe('p1')
    const inserts = fake.calls.filter((c) => c.target === 'product_variants')
    expect(inserts).toHaveLength(1)
    expect(JSON.stringify(inserts[0].steps)).toContain('"product_id":"p1"')
    expect(fake.calls.some((c) => c.target === 'import_batch_products')).toBe(false)
  })

  it('records which upload the product came from', async () => {
    fake.respondWith((call) => (call.target === 'products' ? { data: { id: 'p1' } } : {}))
    await createProductWithVariants(payload, [variant], 'b1')
    const link = fake.calls.find((c) => c.target === 'import_batch_products')!
    expect(steps(link)).toBe('insert({"product_id":"p1","batch_id":"b1"})')
  })

  it('removes the half-made product when the options fail', async () => {
    fake.respondWith((call) =>
      call.target === 'products' ? { data: { id: 'p1' } } : call.target === 'product_variants' ? { error: { message: 'bad option' } } : {}
    )
    await expect(createProductWithVariants(payload, [variant])).rejects.toMatchObject({ message: 'bad option' })
    expect(fake.calls.some((c) => c.kind === 'rpc' && c.target === 'admin_delete_product')).toBe(true)
  })

  it('removes the product too when it cannot be recorded in the history', async () => {
    fake.respondWith((call) =>
      call.target === 'products' ? { data: { id: 'p1' } } : call.target === 'import_batch_products' ? { error: { message: 'no access' } } : {}
    )
    await expect(createProductWithVariants(payload, [variant], 'b1')).rejects.toMatchObject({ message: 'no access' })
    expect(fake.calls.some((c) => c.kind === 'rpc' && c.target === 'admin_delete_product')).toBe(true)
  })
})

describe('mapLimited', () => {
  it('keeps results in order and never runs more than the limit at once', async () => {
    let running = 0
    let peak = 0
    const out = await mapLimited([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      running++
      peak = Math.max(peak, running)
      await new Promise((r) => setTimeout(r, 5))
      running--
      return n * 10
    })
    expect(out).toEqual([10, 20, 30, 40, 50, 60, 70])
    expect(peak).toBe(3)
  })

  it('starts nothing new after a failure and reports it', async () => {
    const started: number[] = []
    await expect(
      mapLimited([1, 2, 3, 4, 5, 6], 2, async (n) => {
        started.push(n)
        await new Promise((r) => setTimeout(r, 5))
        if (n === 2) throw new Error('upload failed')
        return n
      })
    ).rejects.toThrow('upload failed')
    expect(started.length).toBeLessThan(6)
  })

  it('handles an empty list', async () => {
    await expect(mapLimited([], 3, async (n: number) => n)).resolves.toEqual([])
  })
})

describe('importProducts', () => {
  it('keeps going when one product fails and reports each result', async () => {
    acceptAll({ failProduct: 1 })
    const seen: number[] = []
    const { results } = await importProducts([item('a', 'One'), item('b', 'Two')], (done) => seen.push(done))
    expect(results).toEqual([
      { id: 'a', ok: false, error: 'name too long' },
      { id: 'b', ok: true, productId: 'p2' },
    ])
    expect(seen.at(-1)).toBe(2)
  })

  it('records the upload with its name and file, tags every product, and stores the final count', async () => {
    acceptAll()
    const { batchId } = await importProducts([item('a', 'One'), item('b', 'Two')], () => {}, {
      label: '  December haul ',
      sourceFile: 'dec.csv',
    })
    expect(batchId).toBe('b1')
    const created = fake.calls.find((c) => c.target === 'import_batches' && method(c) === 'insert')!
    expect(steps(created)).toContain('{"label":"December haul","source_file":"dec.csv"}')
    const links = fake.calls.filter((c) => c.target === 'import_batch_products' && method(c) === 'insert')
    expect(links.map(steps)).toEqual([
      'insert({"product_id":"p1","batch_id":"b1"})',
      'insert({"product_id":"p2","batch_id":"b1"})',
    ])
    const update = fake.calls.find((c) => c.target === 'import_batches' && method(c) === 'update')!
    expect(steps(update)).toBe('update({"product_count":2}) > eq(id, b1)')
  })

  it('saves each colour\'s own photo with its options', async () => {
    acceptAll()
    const coloured: ImportItem = {
      ...item('a', 'Dress'),
      images: [
        { ref: 'https://x/white.jpg', url: 'https://x/white.jpg', file: null },
        { ref: 'https://x/black.jpg', url: 'https://x/black.jpg', file: null },
      ],
      variants: [
        { color: 'White', size: 'S', stock: 1, imageRef: 'https://x/white.jpg' },
        { color: 'White', size: 'M', stock: 1, imageRef: 'https://x/white.jpg' },
        { color: 'Black', size: 'S', stock: 1, imageRef: 'https://x/black.jpg' },
        { color: 'Green', size: 'S', stock: 1, imageRef: null },
        { color: null, size: 'L', stock: 1, imageRef: 'https://x/black.jpg' },
      ],
    }
    await importProducts([coloured], () => {})
    const rows = JSON.parse(steps(fake.calls.find((c) => c.target === 'product_variants')!).replace(/^insert\(/, '').replace(/\)$/, ''))
    expect(rows.map((r: { color: string | null; image: string | null }) => [r.color, r.image])).toEqual([
      ['White', 'https://x/white.jpg'],
      ['White', 'https://x/white.jpg'],
      ['Black', 'https://x/black.jpg'],
      ['Green', null],
      [null, null],
    ])
  })

  it('stores no name when none was typed', async () => {
    acceptAll()
    await importProducts([item('a', 'One')], () => {})
    const created = fake.calls.find((c) => c.target === 'import_batches' && method(c) === 'insert')!
    expect(steps(created)).toContain('{"label":null,"source_file":null}')
  })

  it('drops the upload record when nothing went in', async () => {
    acceptAll({ failProduct: 1, memberCount: 0 })
    const { results, batchId } = await importProducts([item('a', 'One')], () => {})
    expect(results[0].ok).toBe(false)
    expect(batchId).toBeNull()
    expect(fake.calls.some((c) => c.target === 'import_batches' && method(c) === 'delete')).toBe(true)
  })

  it('adds a retry to the same upload instead of creating another', async () => {
    acceptAll({ memberCount: 3 })
    const { batchId } = await importProducts([item('a', 'One')], () => {}, { batchId: 'b1' })
    expect(batchId).toBe('b1')
    expect(fake.calls.some((c) => c.target === 'import_batches' && method(c) === 'insert')).toBe(false)
    const update = fake.calls.find((c) => c.target === 'import_batches' && method(c) === 'update')!
    expect(steps(update)).toBe('update({"product_count":3}) > eq(id, b1)')
  })

  it('adds nothing when the upload cannot be recorded', async () => {
    fake.respondWith((call) => (call.target === 'import_batches' ? { error: { message: 'permission denied' } } : {}))
    await expect(importProducts([item('a', 'One')], () => {})).rejects.toMatchObject({ message: 'permission denied' })
    expect(fake.calls.some((c) => c.target === 'products')).toBe(false)
  })
})
