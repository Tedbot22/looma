import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as supabaseModule from '../lib/supabase'
import type { FakeSupabase } from '../test/fakeSupabase'
import { describe as steps } from '../test/fakeSupabase'
import { deleteImportBatchRecord, fetchImportBatch, fetchImportBatches, renameImportBatch } from './adminImportHistory'

vi.mock('../lib/supabase', async () => {
  const { fakeSupabase } = await import('../test/fakeSupabase')
  const fake = fakeSupabase()
  return { supabase: fake.client, fake }
})
const fake = (supabaseModule as unknown as { fake: FakeSupabase }).fake

beforeEach(() => fake.reset())

const batch = { id: 'b1', created_at: '2026-12-15T14:42:00Z', label: 'Haul', source_file: 'a.csv', product_count: 4 }

describe('fetchImportBatches', () => {
  it('counts what is still live, hidden and removed from each upload', async () => {
    fake.respondWith(() => ({
      data: [
        {
          ...batch,
          import_batch_products: [
            { products: { is_active: true, images: ['a.jpg'] } },
            { products: { is_active: true, images: [] } },
            { products: { is_active: false, images: ['c.jpg'] } },
            { products: null }, // a product that was deleted
          ],
        },
      ],
    }))
    const [b] = await fetchImportBatches()
    expect(b).toMatchObject({ id: 'b1', product_count: 4, remaining: 3, live: 2, hidden: 1 })
    expect(b.covers).toEqual(['a.jpg', 'c.jpg'])
    expect(steps(fake.calls[0])).toContain('order(created_at, {"ascending":false})')
  })
})

describe('fetchImportBatch', () => {
  it('returns the upload with its products, sorted by name', async () => {
    fake.respondWith((call) =>
      call.target === 'import_batches'
        ? { data: batch }
        : { data: [{ products: { id: 'p2', name: 'Zip top' } }, { products: { id: 'p1', name: 'Apron' } }, { products: null }] }
    )
    const result = await fetchImportBatch('b1')
    expect(result?.batch.id).toBe('b1')
    expect(result?.products.map((p) => p.name)).toEqual(['Apron', 'Zip top'])
  })

  it('returns null for an upload that is not there', async () => {
    fake.respondWith(() => ({ data: null }))
    await expect(fetchImportBatch('nope')).resolves.toBeNull()
    expect(fake.calls).toHaveLength(1)
  })
})

describe('managing the record', () => {
  it('renames, and clears the name when it is empty', async () => {
    await renameImportBatch('b1', '  New name ')
    await renameImportBatch('b1', '   ')
    expect(fake.calls.map(steps)).toEqual(['update({"label":"New name"}) > eq(id, b1)', 'update({"label":null}) > eq(id, b1)'])
  })

  it('deletes only the history entry', async () => {
    await deleteImportBatchRecord('b1')
    expect(fake.calls.map((c) => `${c.target}: ${steps(c)}`)).toEqual(['import_batches: delete() > eq(id, b1)'])
  })
})
