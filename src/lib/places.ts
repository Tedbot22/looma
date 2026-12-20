// Address search (autocomplete) with Google Places (the "Places API (New)"). This runs in the browser,
// so the key it uses is a PUBLIC one: in Google Cloud, restrict it to your website's address
// (HTTP referrers) AND to the "Places API (New)" only, so nobody else can use it.

export const GOOGLE_MAPS_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined

// An address the customer picked, with its exact position on the map.
export interface Place {
  formatted: string
  lat: number
  lon: number
}

// One line in the suggestion list. Google doesn't send the coordinates with it: we ask for them
// (resolvePlace) only for the suggestion the customer actually picks.
export interface Suggestion {
  placeId: string
  text: string
}

// Google bills one "session" per search-then-pick, as long as every request in it shares a token.
export const newSessionToken = (): string => crypto.randomUUID()

const headers = (extra?: Record<string, string>) => ({
  'Content-Type': 'application/json',
  'X-Goog-Api-Key': GOOGLE_MAPS_KEY ?? '',
  ...extra,
})

interface AutocompleteResponse {
  suggestions?: { placePrediction?: { placeId?: string; text?: { text?: string } } }[]
}

export async function searchAddresses(
  text: string,
  signal: AbortSignal,
  sessionToken: string,
  bias?: { lat: number; lon: number }
): Promise<Suggestion[]> {
  const body: Record<string, unknown> = {
    input: text,
    includedRegionCodes: ['ng'], // Nigeria only
    languageCode: 'en',
    sessionToken,
  }
  // Show results near the store first (a bias, not a limit). Google allows a radius of up to 50 km.
  if (bias) {
    body.locationBias = { circle: { center: { latitude: bias.lat, longitude: bias.lon }, radius: 50_000 } }
  }

  const res = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) throw new Error('Address search failed')

  const data = (await res.json()) as AutocompleteResponse
  return (data.suggestions ?? []).flatMap((s): Suggestion[] => {
    const p = s.placePrediction
    if (!p?.placeId || !p.text?.text) return []
    return [{ placeId: p.placeId, text: p.text.text }]
  })
}

// Looks up the exact coordinates of the suggestion the customer chose. This also closes the billing session.
export async function resolvePlace(suggestion: Suggestion, sessionToken: string): Promise<Place> {
  const params = new URLSearchParams({ sessionToken })
  const res = await fetch(
    `https://places.googleapis.com/v1/places/${encodeURIComponent(suggestion.placeId)}?${params}`,
    { headers: headers({ 'X-Goog-FieldMask': 'location' }) }
  )
  if (!res.ok) throw new Error("We couldn't get that address. Please try another.")

  const data = (await res.json()) as { location?: { latitude?: number; longitude?: number } }
  const { latitude, longitude } = data.location ?? {}
  if (typeof latitude !== 'number' || typeof longitude !== 'number') {
    throw new Error("We couldn't get that address. Please try another.")
  }
  return { formatted: suggestion.text, lat: latitude, lon: longitude }
}
