// A price quote for delivering to one exact address. The server made it, and checkout
// sends only quote_id to place_order, which reads the fee from the saved quote.
export interface Quote {
  quote_id: string
  distance_m: number
  fee: number
  expires_at: string
  address: string
  note: string | null
}

export const formatKm = (meters: number) => `${(meters / 1000).toFixed(1)} km`

// The fare model. This is the very same code the server prices orders with, so the admin page can show
// examples before saving. The server is the one that actually prices orders.
export { calculateFare, DEFAULT_BUFFER, DEFAULT_FUEL_SHARE, DEFAULT_WEIGHT_KG } from '../../supabase/functions/_shared/fare'
export type { Fare, FareInputs } from '../../supabase/functions/_shared/fare'

// Opens Google Maps with the route from the store to the customer (no Google key needed).
export function routeUrl(origin: { lat: number; lon: number }, destination: { lat: number; lon: number }) {
  return (
    'https://www.google.com/maps/dir/?api=1' +
    `&origin=${origin.lat},${origin.lon}` +
    `&destination=${destination.lat},${destination.lon}` +
    '&travelmode=driving'
  )
}
