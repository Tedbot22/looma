import { describe, expect, it } from 'vitest'
import {
  buildPhotoLookup,
  checkDraft,
  parseCsv,
  parsePrice,
  parseProductSheet,
  parseSizes,
  templateCsv,
  type CheckContext,
} from './productImport'

const categories = [
  { id: 'c1', name: 'Dresses' },
  { id: 'c2', name: 'Bags' },
]
const ctx = (over: Partial<CheckContext> = {}): CheckContext => ({
  categories,
  createMissingCategories: false,
  existingNames: new Set(),
  photos: new Map(),
  ...over,
})

describe('parseCsv', () => {
  it('reads quotes, escaped quotes and line breaks inside cells', () => {
    const rows = parseCsv('a,b\r\n"x, y","say ""hi"""\r\n"two\nlines",z')
    expect(rows).toEqual([['a', 'b'], ['x, y', 'say "hi"'], ['two\nlines', 'z']])
  })
  it('detects semicolons and tabs, ignores BOM and blank lines', () => {
    expect(parseCsv('\uFEFFa;b\n\n1;2\n')).toEqual([['a', 'b'], ['1', '2']])
    expect(parseCsv('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']])
  })
})

describe('parsePrice / parseSizes', () => {
  it('reads naira formats', () => {
    expect(parsePrice('₦12,500')).toBe(12500)
    expect(parsePrice('N8,500.50')).toBe(8500.5)
    expect(parsePrice('abc')).toBeNaN()
  })
  it('reads sizes with and without stock', () => {
    expect(parseSizes('S:2|M|L:0', 1)).toEqual({ sizes: [{ size: 'S', stock: 2 }, { size: 'M', stock: 1 }, { size: 'L', stock: 0 }], bad: [] })
    expect(parseSizes('S, M, L', 4).sizes.map((s) => s.stock)).toEqual([4, 4, 4])
    expect(parseSizes('S:x|M:2', 1).bad).toEqual(['S:x'])
  })
})

describe('parseProductSheet', () => {
  const sheet = [
    'Name,Category,Price,Original Price,Images,Colour,Sizes,Stock,Colour Code',
    'Midi dress,Dresses,"₦12,500",18000,a.jpg|b.jpg,Blue,S:2|M:3,,x',
    'Midi dress,Dresses,,,c.jpg,Red,M:1,,',
    'Tote,Bags,8500,,https://x.com/t.jpg,,,4,',
  ].join('\n')

  it('groups colour rows into one product and reads options', () => {
    const r = parseProductSheet(sheet)
    expect(r.fatal).toBeNull()
    expect(r.drafts).toHaveLength(2)
    const dress = r.drafts[0]
    expect(dress.variants).toEqual([
      { color: 'Blue', size: 'S', stock: 2 },
      { color: 'Blue', size: 'M', stock: 3 },
      { color: 'Red', size: 'M', stock: 1 },
    ])
    expect(dress.imageRefs).toEqual(['a.jpg', 'b.jpg', 'c.jpg'])
    expect(dress.price).toBe('₦12,500')
    expect(r.drafts[1].variants).toEqual([{ color: null, size: null, stock: 4 }])
    expect(r.unknownColumns).toEqual(['Colour Code'])
  })

  it('fails clearly when required columns are missing', () => {
    expect(parseProductSheet('name,price\nx,1').fatal).toMatch(/category/)
    expect(parseProductSheet('').fatal).toBeTruthy()
  })
})

describe('checkDraft', () => {
  const draftFrom = (row: string) => parseProductSheet(`name,category,price,compare_at_price,sizes,images,visible\n${row}`).drafts[0]

  it('accepts a good product and matches the category ignoring case', () => {
    const c = checkDraft(draftFrom('Dress,dresses,5000,7000,S:1,https://x/y.jpg,'), ctx())
    expect(c.errors).toEqual([])
    expect(c.categoryId).toBe('c1')
    expect(c.compareAt).toBe(7000)
    expect(c.isActive).toBe(true)
  })

  it('blocks bad prices, unknown categories and duplicate options', () => {
    expect(checkDraft(draftFrom('Dress,Hats,5000,,S:1,,'), ctx()).errors.join()).toMatch(/Hats/)
    expect(checkDraft(draftFrom('Dress,Dresses,5000,4000,S:1,,'), ctx()).errors.join()).toMatch(/higher/)
    expect(checkDraft(draftFrom('Dress,Dresses,0,,S:1,,'), ctx()).errors.join()).toMatch(/price/)
    expect(checkDraft(draftFrom('Dress,Dresses,5000,,S:1|s:2,,'), ctx()).errors.join()).toMatch(/same/)
  })

  it('creates missing categories only when asked', () => {
    const c = checkDraft(draftFrom('Cap,Hats,2000,,,,'), ctx({ createMissingCategories: true }))
    expect(c.errors).toEqual([])
    expect(c.newCategory).toBe('Hats')
  })

  it('warns about unpicked photos, matches picked ones by name, and flags duplicates', () => {
    const file = new File(['x'], 'Front.JPG', { type: 'image/jpeg' })
    const d = draftFrom('Dress,Dresses,5000,,S:1,front|back.jpg,no')
    const c = checkDraft(d, ctx({ photos: buildPhotoLookup([file]), existingNames: new Set(['dress']) }))
    expect(c.images).toHaveLength(1)
    expect(c.warnings.join()).toMatch(/back\.jpg/)
    expect(c.alreadyInStore).toBe(true)
    expect(c.isActive).toBe(false)
  })
})

it('the template reads back without problems', () => {
  const r = parseProductSheet(templateCsv(['Dresses', 'Bags']))
  expect(r.fatal).toBeNull()
  expect(r.unknownColumns).toEqual([])
  expect(r.drafts).toHaveLength(2)
  for (const d of r.drafts) {
    const errs = checkDraft(d, ctx()).errors
    expect(errs).toEqual([])
  }
})
