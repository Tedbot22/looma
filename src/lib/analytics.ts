// Visitor analytics: Google Analytics 4 and the Meta (Facebook / Instagram) Pixel.
// Both are OFF until their ID is set in the environment (VITE_GA_MEASUREMENT_ID, VITE_META_PIXEL_ID), so nothing
// is loaded or sent by default. Admin pages are never tracked. Only anonymous product and cart facts are sent:
// no names, phone numbers or emails.

const GA_ID = import.meta.env.VITE_GA_MEASUREMENT_ID as string | undefined
const PIXEL_ID = import.meta.env.VITE_META_PIXEL_ID as string | undefined

type Win = Window & { dataLayer?: unknown[]; gtag?: (...a: unknown[]) => void; fbq?: (...a: unknown[]) => void; _fbq?: unknown }

let started = false

export const analyticsEnabled = (): boolean => !!(GA_ID || PIXEL_ID)

function loadScript(src: string) {
  const s = document.createElement('script')
  s.async = true
  s.src = src
  document.head.appendChild(s)
}

export function startAnalytics(): void {
  if (started || !analyticsEnabled() || typeof window === 'undefined') return
  started = true
  const w = window as Win

  if (GA_ID && /^G-[A-Z0-9]+$/.test(GA_ID)) {
    w.dataLayer = w.dataLayer || []
    w.gtag = function () {
      // eslint-disable-next-line prefer-rest-params
      w.dataLayer!.push(arguments)
    }
    w.gtag('js', new Date())
    w.gtag('config', GA_ID, { send_page_view: false })
    loadScript(`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`)
  }

  if (PIXEL_ID && /^\d+$/.test(PIXEL_ID)) {
    const queue: unknown[][] = []
    const fbq = ((...args: unknown[]) => queue.push(args)) as unknown as Win['fbq'] & { queue: unknown[][]; loaded: boolean; version: string }
    fbq.queue = queue
    fbq.loaded = true
    fbq.version = '2.0'
    w.fbq = fbq
    w._fbq = fbq
    loadScript('https://connect.facebook.net/en_US/fbevents.js')
    w.fbq!('init', PIXEL_ID)
  }
}

interface Item {
  id: string
  name: string
  price: number
  quantity?: number
}

const w = () => window as Win

export function trackPageView(path: string): void {
  if (!started) return
  w().gtag?.('event', 'page_view', { page_path: path, page_location: window.location.href })
  w().fbq?.('track', 'PageView')
}

export function trackViewItem(item: Item): void {
  if (!started) return
  w().gtag?.('event', 'view_item', { currency: 'NGN', value: item.price, items: [{ item_id: item.id, item_name: item.name, price: item.price }] })
  w().fbq?.('track', 'ViewContent', { content_ids: [item.id], content_name: item.name, value: item.price, currency: 'NGN', content_type: 'product' })
}

export function trackAddToCart(item: Item): void {
  if (!started) return
  const qty = item.quantity ?? 1
  w().gtag?.('event', 'add_to_cart', { currency: 'NGN', value: item.price * qty, items: [{ item_id: item.id, item_name: item.name, price: item.price, quantity: qty }] })
  w().fbq?.('track', 'AddToCart', { content_ids: [item.id], content_name: item.name, value: item.price * qty, currency: 'NGN', content_type: 'product' })
}

export function trackBeginCheckout(value: number, count: number): void {
  if (!started) return
  w().gtag?.('event', 'begin_checkout', { currency: 'NGN', value })
  w().fbq?.('track', 'InitiateCheckout', { value, currency: 'NGN', num_items: count })
}

export function trackPurchase(orderId: string, value: number): void {
  if (!started) return
  w().gtag?.('event', 'purchase', { transaction_id: orderId, currency: 'NGN', value })
  w().fbq?.('track', 'Purchase', { value, currency: 'NGN' })
}
