import { useEffect, useMemo, useRef, useState } from 'react'
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { NavLink, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { ChevronDown, X } from 'lucide-react'
import { fetchFilterOptions, fetchSearchCandidates, fetchShopPage, SEARCH_CANDIDATE_LIMIT, SHOP_PAGE_SIZE } from '../api/shop'
import { conditionLabel, sortSizes } from '../lib/conditions'
import { formatNaira } from '../lib/format'
import { searchProducts } from '../lib/search'
import { pageTitle, useSeo } from '../lib/seo'
import { STORE_NAME } from '../config'
import ProductCard from '../components/ProductCard'
import { PRODUCT_GRID } from '../lib/layout'
import { ChipsSkeleton, ProductGridSkeleton } from '../components/Skeleton'
import { fetchCategories } from '../api/catalog'
import ErrorState from '../components/ErrorState'
import { queryKeys } from '../api/queryKeys'

const chipClass = ({ isActive }: { isActive: boolean }) =>
  `whitespace-nowrap rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
    isActive
      ? 'border-brand bg-brand text-white'
      : 'border-gray-200 text-gray-600 hover:border-brand'
  }`

type FilterKey = 'size' | 'color' | 'cond' | 'price'
const MENU_WIDTH = 288

const inputClass =
  'w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-brand'

// Handy one-tap price ranges.
const QUICK_RANGES = [
  { label: 'Under ₦2,000', min: '', max: '2000' },
  { label: '₦2,000 to ₦5,000', min: '2000', max: '5000' },
  { label: '₦5,000 to ₦10,000', min: '5000', max: '10000' },
  { label: 'Over ₦10,000', min: '10000', max: '' },
]

const csv = (value: string | null): string[] => (value ?? '').split(',').map((v) => v.trim()).filter(Boolean)

// "" -> no limit; a valid amount -> number; anything else -> null (ignored)
const toNumber = (value: string): number | null => {
  if (value.trim() === '') return null
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : null
}

export default function Shop() {
  // The category comes from the path (/shop or /shop/<categoryId>).
  // The search words (typed in the top bar) and the price range live in the address
  // (?q=...&min=...&max=...), so a search can be shared and survives the back button.
  const { categoryId } = useParams()
  const { search } = useLocation()
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const minParam = params.get('min') ?? ''
  const maxParam = params.get('max') ?? ''
  const minNum = toNumber(minParam)
  const maxNum = toNumber(maxParam)
  const hasPrice = minNum !== null || maxNum !== null
  const sizesParam = params.get('size') ?? ''
  const colorsParam = params.get('color') ?? ''
  const condParam = params.get('cond') ?? ''
  const sizes = useMemo(() => csv(sizesParam), [sizesParam])
  const colors = useMemo(() => csv(colorsParam), [colorsParam])
  const conditions = useMemo(() => csv(condParam), [condParam])
  const extraCount = sizes.length + colors.length + conditions.length
  const hasExtra = extraCount > 0

  // Adds or removes one value of a multi-choice filter (size, colour, condition) in the address.
  function toggleParam(key: 'size' | 'color' | 'cond', value: string) {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        const current = csv(next.get(key))
        const updated = current.includes(value) ? current.filter((v) => v !== value) : [...current, value]
        if (updated.length > 0) next.set(key, updated.join(','))
        else next.delete(key)
        return next
      },
      { replace: true }
    )
  }

  // A new random number every time the shop page opens. The database uses it for the shuffle, so the
  // order stays the same from one page of results to the next.
  const [shuffleSeed] = useState(() => Math.floor(Math.random() * 2_147_483_647))

  const [openFilter, setOpenFilter] = useState<FilterKey | null>(null)
  const [menuLeft, setMenuLeft] = useState(0)
  const filterBar = useRef<HTMLDivElement>(null)
  const [minInput, setMinInput] = useState(minParam)
  const [maxInput, setMaxInput] = useState(maxParam)
  const [filterError, setFilterError] = useState<string | null>(null)

  function applyPrice(min: string, max: string) {
    const a = toNumber(min)
    const b = toNumber(max)
    if ((min.trim() !== '' && a === null) || (max.trim() !== '' && b === null)) {
      setFilterError('Please enter valid amounts.')
      return
    }
    if (a !== null && b !== null && a > b) {
      setFilterError("The lowest price can't be higher than the highest price.")
      return
    }
    setFilterError(null)
    setOpenFilter(null)
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (a !== null) next.set('min', String(a))
        else next.delete('min')
        if (b !== null) next.set('max', String(b))
        else next.delete('max')
        return next
      },
      { replace: true }
    )
  }

  function clearAll() {
    setMinInput('')
    setMaxInput('')
    setFilterError(null)
    setParams({}, { replace: true })
  }

  const { data: categories } = useQuery({
    queryKey: queryKeys.categories(), // same key as Home and the footer, so it's cached and not refetched
    queryFn: fetchCategories,
  })

  // A filter menu closes when you tap outside it or press Escape.
  useEffect(() => {
    if (!openFilter) return
    const onPointer = (e: PointerEvent) => {
      if (!filterBar.current?.contains(e.target as Node)) setOpenFilter(null)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpenFilter(null)
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [openFilter])

  // The menu sits under the pill that opened it, kept inside the screen. It lives outside the
  // scrolling row, which would otherwise cut it off.
  function toggleMenu(key: FilterKey, pill: HTMLElement) {
    if (openFilter === key) return setOpenFilter(null)
    const bar = filterBar.current!.getBoundingClientRect()
    setMenuLeft(Math.max(0, Math.min(pill.getBoundingClientRect().left - bar.left, bar.width - MENU_WIDTH)))
    setMinInput(minParam)
    setMaxInput(maxParam)
    setFilterError(null)
    setOpenFilter(key)
  }

  const term = q.replace(/\s+/g, ' ').trim()
  const searching = term !== ''
  const filters = useMemo(
    () => ({ categoryId: categoryId ?? null, min: minNum, max: maxNum, sizes, colors, conditions, sort: 'newest' as const }),
    [categoryId, minNum, maxNum, sizes, colors, conditions]
  )
  const extraKey = [sizesParam, colorsParam, condParam].join('|')

  const options = useQuery({
    queryKey: queryKeys.products.filterOptions(categoryId ?? null),
    queryFn: () => fetchFilterOptions(categoryId ?? null),
    staleTime: 5 * 60_000,
  })

  // BROWSING (no search words): the database sends one page at a time, in the shop's usual shuffled order
  // (newer and discounted items nudged up). More pages load as you scroll.
  const browse = useInfiniteQuery({
    queryKey: queryKeys.products.shop(categoryId ?? null, minNum, maxNum, shuffleSeed, extraKey),
    enabled: !searching,
    initialPageParam: 0,
    placeholderData: keepPreviousData, // keep showing the last results while new ones load
    queryFn: ({ pageParam }) => fetchShopPage(shuffleSeed, filters, pageParam),
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, page) => n + page.items.length, 0)
      return last.items.length > 0 && loaded < last.total ? loaded : undefined
    },
  })

  // SEARCHING: the database finds every item that could match the words. They are then ranked on the device
  // (see lib/search.ts: name first, then category, colour and size, details, description, with typos and
  // alternative words allowed) and shown a page at a time.
  const candidates = useQuery({
    queryKey: queryKeys.products.search(term, categoryId ?? null, minNum, maxNum),
    enabled: searching,
    staleTime: 60_000,
    placeholderData: (previous) => previous,
    queryFn: () => fetchSearchCandidates(term, filters),
  })
  // Ranking 120 items is quick, and the words of each item are remembered by searchProducts() itself.
  const ranked = useMemo(() => {
    if (!candidates.data) return undefined
    let list = searchProducts(candidates.data, term).map((h) => h.item)
    const has = (values: string[], pick: (v: { size: string | null; color: string | null }) => string | null, p: (typeof list)[number]) =>
      values.length === 0 ||
      p.product_variants.some((v) => v.is_active && values.some((x) => x.toLowerCase() === (pick(v) ?? '').toLowerCase()))
    list = list.filter(
      (p) =>
        has(sizes, (v) => v.size, p) &&
        has(colors, (v) => v.color, p) &&
        (conditions.length === 0 || (!!p.condition && conditions.includes(p.condition)))
    )
    return list
  }, [candidates.data, term, sizes, colors, conditions])

  // How many ranked search results are on screen. It starts again whenever the search or filters change.
  const resetKey = [term, categoryId ?? '', minNum, maxNum, extraKey].join('|')
  const [shownState, setShownState] = useState({ key: resetKey, count: SHOP_PAGE_SIZE })
  const shown = shownState.key === resetKey ? shownState.count : SHOP_PAGE_SIZE

  const browsed = useMemo(() => {
    if (!browse.data) return undefined
    // A new item added while you scroll can move things by one place, so make sure none shows twice.
    const seen = new Map(browse.data.pages.flatMap((page) => page.items).map((p) => [p.id, p]))
    return [...seen.values()]
  }, [browse.data])

  const products = searching ? ranked?.slice(0, shown) : browsed
  const totalFound = searching ? ranked?.length : browse.data?.pages[0]?.total
  const capped = searching && (candidates.data?.length ?? 0) >= SEARCH_CANDIDATE_LIMIT
  const hasMore = searching ? (ranked?.length ?? 0) > shown : Boolean(browse.hasNextPage)
  const isLoading = searching ? candidates.isLoading : browse.isLoading
  const isPlaceholderData = searching ? candidates.isPlaceholderData : browse.isPlaceholderData
  const loadingMore = !searching && browse.isFetchingNextPage
  const error = searching ? candidates.error : browse.error

  const loadMore = () => {
    if (searching) setShownState({ key: resetKey, count: shown + SHOP_PAGE_SIZE })
    else if (!browse.isFetchingNextPage) void browse.fetchNextPage()
  }

  // Load the next page just before the bottom of the list scrolls into view.
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinel.current
    if (!el || !hasMore) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !loadingMore && !isPlaceholderData) loadMore()
      },
      { rootMargin: '600px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  })

  const filtering = term !== '' || hasPrice || hasExtra

  // Only filters that have something to choose from get a pill.
  const menus = [
    { key: 'size' as const, title: 'Size', count: sizes.length, has: options.data?.sizes.length },
    { key: 'color' as const, title: 'Colour', count: colors.length, has: options.data?.colors.length },
    { key: 'cond' as const, title: 'Condition', count: conditions.length, has: options.data?.conditions.length },
    { key: 'price' as const, title: 'Price', count: hasPrice ? 1 : 0, has: 1 },
  ].filter((m) => m.has)

  // A category page gets its own title for Google (the plain /shop page is handled in RouteSeo).
  const category = categoryId ? categories?.find((c) => c.id === categoryId) : undefined
  useSeo(
    category
      ? {
          title: pageTitle(`Shop ${category.name}`),
          description: `Shop ${category.name.toLowerCase()} at ${STORE_NAME}. Great finds at low prices, delivered to you.`,
          path: `/shop/${category.id}`,
          noindex: filtering,
        }
      : null
  )
  const priceLabel =
    minNum !== null && maxNum !== null
      ? `${formatNaira(minNum)} to ${formatNaira(maxNum)}`
      : minNum !== null
        ? `${formatNaira(minNum)} and above`
        : maxNum !== null
          ? `Up to ${formatNaira(maxNum)}`
          : ''

  return (
    <div>
      <div className="mb-5 flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">{term ? `Results for “${q.trim()}”` : (category?.name ?? 'All items')}</h1>

      </div>

      {/* Filters appear only for a search: a sideways-scrolling row of drop-down pills. */}
      {searching && (
        <div ref={filterBar} className="relative mb-4">
          <div
            onScroll={() => setOpenFilter(null)}
            className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 py-0.5 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0"
          >
            {menus.map((m) => (
              <button
                key={m.key}
                type="button"
                aria-expanded={openFilter === m.key}
                onClick={(e) => toggleMenu(m.key, e.currentTarget)}
                className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium ${
                  m.count > 0 || openFilter === m.key ? 'border-brand text-brand' : 'border-gray-200 text-gray-600 hover:border-brand'
                }`}
              >
                {m.title}
                {m.count > 1 && ` (${m.count})`}
                <ChevronDown size={14} className={openFilter === m.key ? 'rotate-180' : ''} />
              </button>
            ))}
          </div>

          {openFilter && (
            <div
              style={{ left: menuLeft, width: MENU_WIDTH }}
              className="absolute top-full z-30 mt-2 max-h-80 max-w-full overflow-y-auto rounded-xl border border-gray-200 bg-white p-4 shadow-lg"
            >
              {openFilter === 'size' && options.data && (
                <OptionGroup values={sortSizes(options.data.sizes)} selected={sizes} onToggle={(v) => toggleParam('size', v)} />
              )}
              {openFilter === 'color' && options.data && (
                <OptionGroup values={options.data.colors} selected={colors} onToggle={(v) => toggleParam('color', v)} />
              )}
              {openFilter === 'cond' && options.data && (
                <OptionGroup values={options.data.conditions} label={conditionLabel} selected={conditions} onToggle={(v) => toggleParam('cond', v)} />
              )}
              {openFilter === 'price' && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="text-xs font-medium text-gray-500">
                      Lowest (₦)
                      <input className={`mt-1 ${inputClass}`} inputMode="numeric" placeholder="0" value={minInput} onChange={(e) => setMinInput(e.target.value)} />
                    </label>
                    <label className="text-xs font-medium text-gray-500">
                      Highest (₦)
                      <input className={`mt-1 ${inputClass}`} inputMode="numeric" placeholder="No limit" value={maxInput} onChange={(e) => setMaxInput(e.target.value)} />
                    </label>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {QUICK_RANGES.map((r) => (
                      <button
                        key={r.label}
                        type="button"
                        onClick={() => {
                          setMinInput(r.min)
                          setMaxInput(r.max)
                          applyPrice(r.min, r.max)
                        }}
                        className="rounded-full border border-gray-200 px-3 py-1 text-xs font-medium text-gray-600 hover:border-brand hover:text-brand"
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                  {filterError && <p className="mt-3 text-sm text-red-600">{filterError}</p>}
                  <button
                    type="button"
                    onClick={() => applyPrice(minInput, maxInput)}
                    className="mt-3 w-full rounded-lg bg-brand py-2.5 text-sm font-semibold text-white hover:bg-brand-light"
                  >
                    Apply
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Category chips (scrollable on small screens). Hidden while searching. */}
      {!searching && (
        <div className="-mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">
          <NavLink to={`/shop${search}`} end className={chipClass}>
            All
          </NavLink>
          {categories ? (
            categories.map((c) => (
              <NavLink key={c.id} to={`/shop/${c.id}${search}`} className={chipClass}>
                {c.name}
              </NavLink>
            ))
          ) : (
            <ChipsSkeleton count={4} />
          )}
        </div>
      )}

      {/* What is being applied, with a way to remove it */}
      {filtering && (
        <div className="mb-5 flex flex-wrap items-center gap-2 text-sm">
          {hasPrice && (
            <span className="flex items-center gap-1 rounded-full bg-gray-100 py-1 pl-3 pr-2 text-gray-700">
              {priceLabel}
              <button
                type="button"
                aria-label="Remove price filter"
                onClick={() => {
                  setMinInput('')
                  setMaxInput('')
                  applyPrice('', '')
                }}
                className="rounded-full p-0.5 text-gray-400 hover:text-gray-800"
              >
                <X size={14} />
              </button>
            </span>
          )}
          {[
            ...sizes.map((v) => ['size', v, `Size ${v}`] as const),
            ...colors.map((v) => ['color', v, v] as const),
            ...conditions.map((v) => ['cond', v, conditionLabel(v)] as const),
          ].map(([key, value, label]) => (
            <span key={`${key}-${value}`} className="flex items-center gap-1 rounded-full bg-gray-100 py-1 pl-3 pr-2 text-gray-700">
              {label}
              <button type="button" aria-label={`Remove ${label}`} onClick={() => toggleParam(key, value)} className="rounded-full p-0.5 text-gray-400 hover:text-gray-800">
                <X size={14} />
              </button>
            </span>
          ))}
          <button type="button" onClick={clearAll} className="font-medium text-brand underline">
            Clear search and filters
          </button>
          {totalFound !== undefined && (
            <span className="text-gray-500">
              · {totalFound}
              {capped ? '+' : ''} {totalFound === 1 ? 'item' : 'items'} found
            </span>
          )}
        </div>
      )}

      {isLoading && <ProductGridSkeleton />}
      {error && !products?.length && (
        <ErrorState
          error={error}
          title="Couldn't load products"
          retrying={searching ? candidates.isFetching : browse.isFetching}
          onRetry={() => void (searching ? candidates.refetch() : browse.refetch())}
        />
      )}

      {products && products.length === 0 && (
        <div className="py-16 text-center">
          <p className="text-gray-500">{filtering ? 'No items match your search.' : 'Nothing here yet. New items are added often, so check back soon.'}</p>
          {filtering && (
            <button type="button" onClick={clearAll} className="mt-3 font-medium text-brand underline">
              Clear search and filters
            </button>
          )}
        </div>
      )}

      <div
        className={`${PRODUCT_GRID} transition-opacity ${
          isPlaceholderData ? 'opacity-60' : ''
        }`}
      >
        {products?.map((p) => (
          <ProductCard key={p.id} product={p} />
        ))}
      </div>

      {hasMore && (
        <div ref={sentinel} className="mt-8 flex justify-center">
          <button
            type="button"
            onClick={loadMore}
            disabled={loadingMore}
            className="rounded-full border border-gray-200 px-6 py-2.5 text-sm font-medium text-gray-600 hover:border-brand disabled:opacity-60"
          >
            {loadingMore ? 'Loading…' : 'Show more'}
          </button>
        </div>
      )}
      {capped && !hasMore && (
        <p className="mt-6 text-center text-sm text-gray-500">
          Showing the best matches. Add another word to narrow the search.
        </p>
      )}
    </div>
  )
}

// The choices inside one drop-down (size, colour or condition).
function OptionGroup({
  values,
  selected,
  onToggle,
  label = (v: string) => v,
}: {
  values: string[]
  selected: string[]
  onToggle: (value: string) => void
  label?: (value: string) => string
}) {
  return (
      <div className="flex flex-wrap gap-2">
        {values.map((v) => {
          const on = selected.includes(v)
          return (
            <button
              key={v}
              type="button"
              aria-pressed={on}
              onClick={() => onToggle(v)}
              className={`rounded-full border px-3 py-1 text-xs font-medium ${
                on ? 'border-brand bg-brand text-white' : 'border-gray-200 text-gray-600 hover:border-brand hover:text-brand'
              }`}
            >
              {label(v)}
            </button>
          )
        })}
      </div>
  )
}
