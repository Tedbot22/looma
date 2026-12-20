// Prices a delivery. The fee is worked out HERE, on the server, from the settings the owner
// entered in the admin and the real driving distance, never from anything the browser claims.
//
//   Base  = max( MinFare, Round50( (150 + D(distanceKm)) x Buffer x FuelFactor ) )
//   fee   = Base + WeightFee
//
// The model itself is in ../_shared/fare.ts. The owner sets buffer, fuel share, the two petrol prices and the
// minimum fare in Admin > Delivery. Weight is optional and counts as 1 kg when the app doesn't send one.
//
// The result is saved as a "quote". Checkout then sends only the quote's id to place_order.
//
// Deploy:  npx supabase functions deploy delivery-quote --no-verify-jwt
// Secret:  npx supabase secrets set GOOGLE_MAPS_API_KEY=your-server-key
//          (a SEPARATE key from the browser one: restrict it to the "Routes API" only. It can't be limited by
//          website address, because this runs on Supabase, not in a browser.)
// @ts-nocheck
import { admin, corsHeaders, getUserFromRequest, json } from '../_shared/paystack.ts'
import { calculateFare, DEFAULT_WEIGHT_KG } from '../_shared/fare.ts'

const QUOTE_VALID_MINUTES = 30
const MAX_QUOTES_PER_MINUTE = 20 // each quote costs a routing request, so don't let one account run up the bill

// A setting that is empty or not a number counts as "not set up yet".
const num = (v: string | undefined) => (v === undefined || v.trim() === '' ? NaN : Number(v))

// An optional setting: blank or not a number means "use the model's default" (undefined).
const opt = (v: string | undefined) => {
  const n = num(v)
  return Number.isNaN(n) ? undefined : n
}

const MAX_WEIGHT_KG = 500 // a sanity limit, so a typo can't create an absurd fee

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const user = await getUserFromRequest(req)
  if (!user) return json({ error: 'Please log in again.' }, 401)

  const body = await req.json().catch(() => ({}))
  const lat = Number(body.lat)
  const lon = Number(body.lon)
  const address = String(body.address ?? '').trim()
  const note = String(body.note ?? '').trim().slice(0, 300)
  // Weight in kg. Optional: missing, zero or not a number counts as 1 kg.
  const rawWeight = Number(body.weight_kg)
  const weightKg = Number.isFinite(rawWeight) && rawWeight > 0 ? Math.min(rawWeight, MAX_WEIGHT_KG) : DEFAULT_WEIGHT_KG

  if (!address || Number.isNaN(lat) || Number.isNaN(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return json({ error: 'Please pick your address from the suggestions.' }, 400)
  }

  // ----- the owner's pricing settings -----
  const { data: rows } = await admin
    .from('app_settings')
    .select('key, value')
    .in('key', [
      'delivery_origin_lat',
      'delivery_origin_lon',
      'delivery_buffer',
      'delivery_fuel_share',
      'delivery_petrol_now',
      'delivery_petrol_calibrated',
      'delivery_min_fare',
    ])
  const s = Object.fromEntries((rows ?? []).map((r) => [r.key as string, r.value as string]))

  const originLat = num(s.delivery_origin_lat)
  const originLon = num(s.delivery_origin_lon)

  if ([originLat, originLon].some(Number.isNaN)) {
    console.error('Delivery pricing is not fully set up in Admin > Delivery.')
    return json({ error: "Home delivery isn't available right now. Please choose another option." }, 503)
  }

  // ----- a simple brake on how often one customer can ask -----
  const since = new Date(Date.now() - 60_000).toISOString()
  const { count } = await admin
    .from('delivery_quotes')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .gte('created_at', since)
  if ((count ?? 0) >= MAX_QUOTES_PER_MINUTE) {
    return json({ error: 'Too many requests. Please wait a moment and try again.' }, 429)
  }

  // ----- the real driving distance from the store to the customer (Google Routes API) -----
  const key = Deno.env.get('GOOGLE_MAPS_API_KEY')
  if (!key) {
    console.error('GOOGLE_MAPS_API_KEY secret is missing.')
    return json({ error: 'Delivery pricing is temporarily unavailable.' }, 503)
  }

  const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': 'routes.distanceMeters', // we only need the distance (keeps the request in the cheapest tier)
    },
    body: JSON.stringify({
      origin: { location: { latLng: { latitude: originLat, longitude: originLon } } },
      destination: { location: { latLng: { latitude: lat, longitude: lon } } },
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_UNAWARE', // a steady fee, not one that changes with rush hour
    }),
  }).catch(() => null)
  if (!res || !res.ok) {
    console.error('Google routing failed:', res?.status, await res?.text().catch(() => ''))
    return json({ error: "We couldn't measure the distance right now. Please try again." }, 502)
  }

  const route = await res.json().catch(() => null)
  const meters = route?.routes?.[0]?.distanceMeters // missing when Google finds no driving route
  if (typeof meters !== 'number') {
    return json({ error: "We couldn't find a driving route to that address. Please choose another." }, 422)
  }

  // ----- the formula -----
  const { fee } = calculateFare({
    distanceKm: meters / 1000,
    weightKg,
    buffer: opt(s.delivery_buffer),
    fuelShare: opt(s.delivery_fuel_share),
    petrolNow: opt(s.delivery_petrol_now),
    petrolCalibrated: opt(s.delivery_petrol_calibrated),
    minFare: opt(s.delivery_min_fare),
  })

  const expiresAt = new Date(Date.now() + QUOTE_VALID_MINUTES * 60_000).toISOString()
  const { data: quote, error } = await admin
    .from('delivery_quotes')
    .insert({
      user_id: user.id,
      address,
      note: note || null,
      lat,
      lon,
      origin_lat: originLat,
      origin_lon: originLon,
      distance_m: Math.round(meters),
      fee,
      expires_at: expiresAt,
    })
    .select('id')
    .single()

  if (error || !quote) {
    console.error('Could not save quote:', error)
    return json({ error: 'Something went wrong. Please try again.' }, 500)
  }

  return json({
    quote_id: quote.id,
    distance_m: Math.round(meters),
    fee,
    expires_at: expiresAt,
    address,
    note: note || null,
  })
})
