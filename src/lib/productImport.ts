// Bulk product import: turns a spreadsheet (saved as CSV) into products ready to review and push.
// Everything here is plain logic with no database or screen, so it is easy to test.
//
// The sheet has one row per product, OR several rows with the same name and category (one per colour).
// Each row can list its sizes in one cell, e.g. "S:2|M:3|L:1" (size:stock) or just "S|M|L".
// A colour's own photo is the FIRST photo on its row. The store shows it as that colour's swatch and jumps the
// picture carousel to it when the shopper picks the colour.

import { MAX_PRODUCT_IMAGES } from './productLimits'

export const MAX_IMPORT_PRODUCTS = 300

/* --------------------------------- reading a CSV --------------------------------- */

// Splits CSV text into rows of cells. Handles quoted cells, "" for a quote inside a cell, and line breaks
// inside quotes. The separator (comma, semicolon or tab) is worked out from the first line, because Excel in
// some regions saves with semicolons, and pasting from Google Sheets gives tabs.
export function parseCsv(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, '')
  const delimiter = detectDelimiter(input)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"'
          i++
        } else inQuotes = false
      } else cell += ch
    } else if (ch === '"' && cell === '') {
      inQuotes = true
    } else if (ch === delimiter) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  // Rows where every cell is empty (blank lines, trailing commas) are dropped.
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

function detectDelimiter(text: string): string {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 }
  let inQuotes = false
  for (const ch of text) {
    if (ch === '"') inQuotes = !inQuotes
    else if (!inQuotes && ch === '\n') break
    else if (!inQuotes && ch in counts) counts[ch]++
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
  return best[1] > 0 ? best[0] : ','
}

/* --------------------------------- column names --------------------------------- */

type Field =
  | 'name'
  | 'category'
  | 'price'
  | 'compare_at_price'
  | 'description'
  | 'details'
  | 'images'
  | 'color'
  | 'sizes'
  | 'stock'
  | 'size_guide'
  | 'visible'

// Different ways people title a column. Matching ignores capitals, spaces, underscores and dashes.
const ALIASES: Record<Field, string[]> = {
  name: ['name', 'title', 'product', 'productname', 'item', 'itemname'],
  category: ['category', 'categories', 'collection', 'type'],
  price: ['price', 'sellingprice', 'currentprice', 'saleprice', 'amount'],
  compare_at_price: ['compareatprice', 'compareprice', 'originalprice', 'oldprice', 'was', 'regularprice'],
  description: ['description', 'desc', 'about'],
  details: ['details', 'productdetails', 'specs', 'features'],
  images: ['images', 'image', 'photos', 'photo', 'pictures', 'picture', 'imageurls', 'imageurl', 'imagefiles'],
  color: ['color', 'colour'],
  sizes: ['sizes', 'size'],
  stock: ['stock', 'quantity', 'qty', 'inventory', 'unitsinstock'],
  size_guide: ['sizeguide', 'sizechart'],
  visible: ['visible', 'active', 'isactive', 'published', 'live', 'show'],
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

export interface HeaderMap {
  columns: Partial<Record<Field, number>>
  unknown: string[] // titles we did not understand (they are ignored, and the screen says so)
}

export function mapHeaders(headers: string[]): HeaderMap {
  const columns: Partial<Record<Field, number>> = {}
  const unknown: string[] = []
  headers.forEach((h, index) => {
    const key = squash(h)
    if (!key) return
    const field = (Object.keys(ALIASES) as Field[]).find((f) => ALIASES[f].includes(key))
    if (field && columns[field] === undefined) columns[field] = index
    else unknown.push(h.trim())
  })
  return { columns, unknown }
}

/* ------------------------------- values in one cell ------------------------------- */

// "₦12,500", "N12,500.50", "12500" -> 12500 (NaN when there is nothing usable).
export function parsePrice(raw: string): number {
  const cleaned = raw.replace(/[^0-9.,]/g, '').replace(/,/g, '')
  if (!cleaned) return NaN
  const n = Number(cleaned)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN
}

const YES = new Set(['yes', 'y', 'true', '1', 'visible', 'active', 'live', 'show', 'published'])
const NO = new Set(['no', 'n', 'false', '0', 'hidden', 'inactive', 'hide', 'draft'])

// Empty means visible. Returns null for something we can't read.
export function parseVisible(raw: string): boolean | null {
  const v = raw.trim().toLowerCase()
  if (!v) return true
  if (YES.has(v)) return true
  if (NO.has(v)) return false
  return null
}

export type SizeGuide = 'clothing' | 'shoes' | 'none' | null

export function parseSizeGuide(raw: string): SizeGuide | undefined {
  const v = raw.trim().toLowerCase()
  if (!v || v === 'auto' || v === 'automatic') return null
  if (v === 'clothing' || v === 'shoes' || v === 'none') return v
  return undefined // not recognised
}

const splitList = (raw: string) =>
  raw
    .split(/[|;\n]/)
    .map((s) => s.trim())
    .filter(Boolean)

export interface DraftVariant {
  color: string | null
  size: string | null
  stock: number
  imageRef: string | null // this colour's photo (a web link or file name): the first one listed on its row
}

// "S:2|M:3|L" with a default stock of 1 for "L". Also accepts commas when there is no colon-list conflict.
export function parseSizes(raw: string, defaultStock: number): { sizes: { size: string; stock: number }[]; bad: string[] } {
  const parts = raw.includes('|') || raw.includes(';') || raw.includes('\n') ? splitList(raw) : raw.split(',').map((s) => s.trim()).filter(Boolean)
  const sizes: { size: string; stock: number }[] = []
  const bad: string[] = []
  for (const part of parts) {
    const i = part.lastIndexOf(':')
    if (i === -1) {
      sizes.push({ size: part, stock: defaultStock })
      continue
    }
    const size = part.slice(0, i).trim()
    const qtyText = part.slice(i + 1).trim()
    const qty = Number(qtyText)
    if (!size || qtyText === '' || !Number.isInteger(qty) || qty < 0) bad.push(part)
    else sizes.push({ size, stock: qty })
  }
  return { sizes, bad }
}

/* ---------------------------------- the drafts ---------------------------------- */

// One product as read from the sheet. Prices are kept as text so the review screen can edit them freely.
export interface ProductDraft {
  id: string
  line: number // the first sheet line this product came from (line 1 is the titles)
  name: string
  category: string
  price: string
  compareAt: string
  description: string
  details: string
  imageRefs: string[] // web links, or the names of photo files to pick on the next screen
  sizeGuide: string
  visible: string
  variants: DraftVariant[]
  problems: string[] // things found while reading the sheet (bad stock, unknown size guide, ...)
}

export interface ParseResult {
  drafts: ProductDraft[]
  unknownColumns: string[]
  fatal: string | null // when set, nothing can be imported from this file
}

export function parseProductSheet(text: string): ParseResult {
  const rows = parseCsv(text)
  if (rows.length === 0) return { drafts: [], unknownColumns: [], fatal: 'That file is empty.' }

  const { columns: col, unknown } = mapHeaders(rows[0])
  const missing = (['name', 'category', 'price'] as Field[]).filter((f) => col[f] === undefined)
  if (missing.length > 0) {
    return {
      drafts: [],
      unknownColumns: unknown,
      fatal: `The first row must have column titles. Missing: ${missing.join(', ')}. Download the template to see the layout.`,
    }
  }
  if (rows.length === 1) return { drafts: [], unknownColumns: unknown, fatal: 'The sheet has titles but no products.' }

  const cell = (row: string[], f: Field) => (col[f] === undefined ? '' : (row[col[f]!] ?? '').trim())
  const byKey = new Map<string, ProductDraft>()
  const drafts: ProductDraft[] = []

  rows.slice(1).forEach((row, i) => {
    const line = i + 2
    const name = cell(row, 'name')
    const category = cell(row, 'category')
    const key = `${name.toLowerCase()}|${category.toLowerCase()}`

    let draft = name ? byKey.get(key) : undefined
    if (!draft) {
      draft = {
        id: crypto.randomUUID(),
        line,
        name,
        category,
        price: '',
        compareAt: '',
        description: '',
        details: '',
        imageRefs: [],
        sizeGuide: '',
        visible: '',
        variants: [],
        problems: [],
      }
      if (name) byKey.set(key, draft)
      drafts.push(draft)
    }

    // Product-level cells: the first row that has a value wins.
    draft.price ||= cell(row, 'price')
    draft.compareAt ||= cell(row, 'compare_at_price')
    draft.description ||= cell(row, 'description')
    draft.details ||= cell(row, 'details').split('|').map((s) => s.trim()).filter(Boolean).join('\n')
    draft.sizeGuide ||= cell(row, 'size_guide')
    draft.visible ||= cell(row, 'visible')
    const rowImages = splitList(cell(row, 'images'))
    for (const ref of rowImages) if (!draft.imageRefs.includes(ref)) draft.imageRefs.push(ref)
    const imageRef = rowImages[0] ?? null

    // Options: one per size, or a single option when there are no sizes.
    const color = cell(row, 'color') || null
    const stockText = cell(row, 'stock')
    const defaultStock = stockText === '' ? 1 : Number(stockText)
    if (stockText !== '' && (!Number.isInteger(defaultStock) || defaultStock < 0)) {
      draft.problems.push(`Line ${line}: stock "${stockText}" must be a whole number, 0 or more.`)
    }
    const stock = Number.isInteger(defaultStock) && defaultStock >= 0 ? defaultStock : 0

    const sizesText = cell(row, 'sizes')
    if (sizesText) {
      const { sizes, bad } = parseSizes(sizesText, stock)
      for (const b of bad) draft.problems.push(`Line ${line}: couldn't read the size "${b}". Use SIZE:STOCK, e.g. M:3.`)
      for (const s of sizes) draft.variants.push({ color, size: s.size, stock: s.stock, imageRef })
    } else {
      draft.variants.push({ color, size: null, stock, imageRef })
    }
  })

  // One photo per colour: the first one given on any of that colour's rows, shared by all its sizes.
  for (const d of drafts) {
    const byColor = new Map<string, string>()
    for (const v of d.variants) {
      if (v.color && v.imageRef && !byColor.has(v.color.toLowerCase())) byColor.set(v.color.toLowerCase(), v.imageRef)
    }
    for (const v of d.variants) v.imageRef = v.color ? (byColor.get(v.color.toLowerCase()) ?? null) : null
  }

  return { drafts, unknownColumns: unknown, fatal: null }
}

/* ---------------------------------- photo files ---------------------------------- */

export type PhotoLookup = Map<string, File>

// Photos picked on the review screen are found by file name, with or without the extension, in any case.
export function buildPhotoLookup(files: File[]): PhotoLookup {
  const map: PhotoLookup = new Map()
  for (const f of files) {
    const lower = f.name.toLowerCase()
    map.set(lower, f)
    map.set(lower.replace(/\.[a-z0-9]+$/, ''), f)
  }
  return map
}

export interface ResolvedImage {
  ref: string
  url: string | null // a web link
  file: File | null // a picked photo that still has to be uploaded
}

export function resolveImages(refs: string[], lookup: PhotoLookup): { images: ResolvedImage[]; missing: string[] } {
  const images: ResolvedImage[] = []
  const missing: string[] = []
  for (const ref of refs) {
    if (/^https?:\/\//i.test(ref)) {
      images.push({ ref, url: ref, file: null })
      continue
    }
    const file = lookup.get(ref.toLowerCase()) ?? lookup.get(ref.toLowerCase().replace(/\.[a-z0-9]+$/, ''))
    if (file) images.push({ ref, url: null, file })
    else missing.push(ref)
  }
  return { images, missing }
}

/* ---------------------------------- checking a draft ---------------------------------- */

export interface CheckContext {
  categories: { id: string; name: string }[]
  createMissingCategories: boolean
  existingNames: Set<string> // lower-case names already in the store
  photos: PhotoLookup
}

export interface CheckedDraft {
  errors: string[] // the product can't be pushed until these are fixed
  warnings: string[] // it can be pushed, but you may want to look
  alreadyInStore: boolean
  categoryId: string | null // null when the category doesn't exist yet
  newCategory: string | null // the name to create, when "create missing categories" is on
  price: number
  compareAt: number | null
  isActive: boolean
  sizeGuide: SizeGuide
  images: ResolvedImage[]
}

export function checkDraft(d: ProductDraft, ctx: CheckContext): CheckedDraft {
  const errors: string[] = []
  const warnings: string[] = []

  if (!d.name.trim()) errors.push('Name is missing.')

  const category = ctx.categories.find((c) => c.name.trim().toLowerCase() === d.category.trim().toLowerCase())
  let newCategory: string | null = null
  if (!d.category.trim()) errors.push('Category is missing.')
  else if (!category) {
    if (ctx.createMissingCategories) newCategory = d.category.trim()
    else errors.push(`Category "${d.category.trim()}" doesn't exist. Pick one below, or tick "Create missing categories".`)
  }

  const price = parsePrice(d.price)
  if (!(price > 0)) errors.push('Enter a valid price.')

  let compareAt: number | null = null
  if (d.compareAt.trim()) {
    const c = parsePrice(d.compareAt)
    if (Number.isNaN(c)) errors.push('The original price is not a number.')
    else if (price > 0 && c <= price) errors.push('The original price must be higher than the current price.')
    else compareAt = c
  }

  const visible = parseVisible(d.visible)
  if (visible === null) warnings.push(`Couldn't read "${d.visible}" in the visible column, so it will be shown.`)

  const sizeGuide = parseSizeGuide(d.sizeGuide)
  if (sizeGuide === undefined) warnings.push(`Size guide "${d.sizeGuide}" isn't clothing, shoes or none, so it will be automatic.`)

  // Two options with the same colour and size can't both exist.
  const seen = new Set<string>()
  for (const v of d.variants) {
    const combo = `${(v.color ?? '').toLowerCase()}|${(v.size ?? '').toLowerCase()}`
    if (seen.has(combo)) {
      errors.push(`Two options have the same colour and size (${[v.color, v.size].filter(Boolean).join(' / ') || 'no colour or size'}).`)
      break
    }
    seen.add(combo)
  }
  if (d.variants.length === 0) errors.push('This product has no options.')

  for (const p of d.problems) errors.push(p)

  const { images, missing } = resolveImages(d.imageRefs, ctx.photos)
  if (images.length > MAX_PRODUCT_IMAGES) {
    warnings.push(`Only the first ${MAX_PRODUCT_IMAGES} photos are used.`)
    images.length = MAX_PRODUCT_IMAGES
  }
  if (missing.length > 0) warnings.push(`Photo not picked yet: ${missing.join(', ')}.`)
  if (d.imageRefs.length === 0) warnings.push('No photos.')

  // With several colours, each needs its own photo, or choosing it in the store won't change the picture.
  const colours = [...new Set(d.variants.map((v) => v.color).filter((c): c is string => !!c))]
  if (colours.length > 1) {
    const noPhoto = colours.filter((c) => !d.variants.some((v) => v.color === c && v.imageRef))
    if (noPhoto.length > 0) {
      warnings.push(`No photo for ${noPhoto.join(', ')}. Put a photo on that colour's row, or choosing it won't change the picture.`)
    }
  }
  if (d.variants.every((v) => v.stock === 0)) warnings.push('Everything is out of stock.')

  const alreadyInStore = !!d.name.trim() && ctx.existingNames.has(d.name.trim().toLowerCase())
  if (alreadyInStore) warnings.push('A product with this name is already in your store.')

  return {
    errors,
    warnings,
    alreadyInStore,
    categoryId: category?.id ?? null,
    newCategory,
    price,
    compareAt,
    isActive: visible !== false,
    sizeGuide: sizeGuide ?? null,
    images,
  }
}

/* ---------------------------------- the template ---------------------------------- */

const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

export function templateCsv(categoryNames: string[]): string {
  const clothing = categoryNames[0] ?? 'Dresses'
  const other = categoryNames[1] ?? clothing
  const header = ['name', 'category', 'price', 'compare_at_price', 'description', 'details', 'images', 'color', 'sizes', 'stock', 'size_guide', 'visible']
  const rows = [
    ['Floral midi dress', clothing, '12500', '18000', 'Soft cotton midi dress.', '100% cotton|Machine washable', 'floral-front.jpg|floral-back.jpg', 'Blue', 'S:2|M:3|L:1', '', 'clothing', 'yes'],
    ['Floral midi dress', clothing, '', '', '', '', 'floral-red.jpg', 'Red', 'M:2|L:2', '', '', ''],
    ['Leather crossbody bag', other, '8500', '', 'Pre-loved, great condition.', '', 'https://example.com/bag.jpg', '', '', '4', 'none', 'yes'],
  ]
  return [header, ...rows].map((r) => r.map(q).join(',')).join('\r\n') + '\r\n'
}
