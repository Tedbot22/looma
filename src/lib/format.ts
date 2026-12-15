// Format a number as Nigerian naira, e.g. 1500 -> ₦1,500
export function formatNaira(amount: number): string {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 0,
  }).format(amount)
}

// Percent off, calculated (never stored) so it can't drift out of sync.
// discountPercent(1500, 2000) -> 25
export function discountPercent(price: number, compareAt: number | null): number | null {
  if (!compareAt || compareAt <= price) return null
  return Math.round(((compareAt - price) / compareAt) * 100)
}

// "15 Dec 2026, 3:42 pm" in Nigerian time, whatever the viewer's device is set to.
export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Africa/Lagos',
  }).format(new Date(iso))
}

// The owner's name for an upload, or its date when it has no name.
export const batchTitle = (b: { label: string | null; created_at: string }) => b.label || `Upload on ${formatDateTime(b.created_at)}`
