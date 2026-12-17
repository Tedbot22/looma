// How worn an item is, and its measurements. Shown on the product page ("Product details") and in the shop filter.

export type Condition = 'new_with_tags' | 'like_new' | 'good' | 'fair'

export const CONDITIONS: { value: Condition; label: string; hint: string }[] = [
  { value: 'new_with_tags', label: 'New with tags', hint: 'Never worn, tags still on' },
  { value: 'like_new', label: 'Like new', hint: 'Worn once or twice, no flaws' },
  { value: 'good', label: 'Good', hint: 'Gently used, may have tiny signs of wear' },
  { value: 'fair', label: 'Fair', hint: 'Visible wear, priced to match' },
]

export const conditionLabel = (value: string | null | undefined): string =>
  CONDITIONS.find((c) => c.value === value)?.label ?? ''

export const conditionHint = (value: string | null | undefined): string =>
  CONDITIONS.find((c) => c.value === value)?.hint ?? ''

// "Chest: 52 cm" lines -> [label, value] pairs. A line without a colon is shown as a value on its own.
export function parseMeasurements(text: string | null | undefined): [string, string][] {
  return (text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const i = line.indexOf(':')
      return i > 0 ? ([line.slice(0, i).trim(), line.slice(i + 1).trim()] as [string, string]) : (['', line] as [string, string])
    })
}

const SIZE_ORDER = ['xxs', 'xs', 's', 'm', 'l', 'xl', 'xxl', '2xl', 'xxxl', '3xl', '4xl']

// Sizes in a human order: S, M, L, XL, then numbers (36, 38...), then anything else.
export function sortSizes(sizes: string[]): string[] {
  const rank = (s: string) => {
    const k = s.trim().toLowerCase()
    const letter = SIZE_ORDER.indexOf(k)
    if (letter >= 0) return [0, letter, s] as const
    const n = parseFloat(k)
    if (!Number.isNaN(n)) return [1, n, s] as const
    return [2, 0, s] as const
  }
  return [...sizes].sort((a, b) => {
    const [ga, na, sa] = rank(a)
    const [gb, nb, sb] = rank(b)
    return ga - gb || na - nb || sa.localeCompare(sb)
  })
}
