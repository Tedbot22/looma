import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, MapPin } from 'lucide-react'
import { toast } from 'sonner'
import { errorMessage } from '../../api/db'
import { queryKeys } from '../../api/queryKeys'
import { saveAppSettings } from '../../api/settings'
import { formatNaira } from '../../lib/format'
import { calculateFare, DEFAULT_BUFFER, DEFAULT_FUEL_SHARE } from '../../lib/delivery'
import { useAppSettings } from '../../hooks/useAppSettings'
import AddressAutocomplete from '../../components/AddressAutocomplete'
import type { Place } from '../../lib/places'

const inputClass =
  'w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm outline-none focus:border-brand'
const labelClass = 'mb-1 block text-xs font-medium text-gray-500'

// A blank box is allowed (it means "use the default" or "off"); anything typed must be a number of at least `min`.
const parsed = (text: string, min = 0) => {
  if (text.trim() === '') return { blank: true as const, ok: true, value: undefined }
  const n = Number(text)
  return { blank: false as const, ok: Number.isFinite(n) && n >= min, value: n }
}

// The owner's inputs for the delivery fare. The distance part of the model is fixed in code:
//   Base = max( minimum fare, round to ₦50( (₦150 + distance cost) × buffer × fuel factor ) )
//   Fee  = Base + weight fee (₦0 up to 5 kg, then ₦100 for each extra 5 kg)
export default function DistancePricingPanel() {
  const { data: settings } = useAppSettings()
  const queryClient = useQueryClient()

  // null = "not edited yet", so the saved value is shown.
  const [bufferInput, setBufferInput] = useState<string | null>(null)
  const [shareInput, setShareInput] = useState<string | null>(null)
  const [petrolNowInput, setPetrolNowInput] = useState<string | null>(null)
  const [petrolCalInput, setPetrolCalInput] = useState<string | null>(null)
  const [minFareInput, setMinFareInput] = useState<string | null>(null)
  const [originText, setOriginText] = useState<string | null>(null)
  const [origin, setOrigin] = useState<Place | null>(null) // set once a new store address is picked
  const [saving, setSaving] = useState(false)

  const buffer = bufferInput ?? settings?.delivery_buffer ?? ''
  const share = shareInput ?? settings?.delivery_fuel_share ?? ''
  const petrolNow = petrolNowInput ?? settings?.delivery_petrol_now ?? ''
  const petrolCal = petrolCalInput ?? settings?.delivery_petrol_calibrated ?? ''
  const minFare = minFareInput ?? settings?.delivery_min_fare ?? ''
  const savedLabel = settings?.delivery_origin_label ?? ''
  const originBox = originText ?? savedLabel
  const originSet = !!settings?.delivery_origin_lat && !!settings?.delivery_origin_lon

  const changed =
    [bufferInput, shareInput, petrolNowInput, petrolCalInput, minFareInput].some((v) => v !== null) || origin !== null

  const pBuffer = parsed(buffer, 0.01)
  const pShare = parsed(share)
  const pNow = parsed(petrolNow, 1)
  const pCal = parsed(petrolCal, 1)
  const pMin = parsed(minFare)
  const allValid = pBuffer.ok && pShare.ok && pNow.ok && pCal.ok && pMin.ok

  // The fuel adjustment only works when BOTH petrol prices are filled in.
  const fuelOff = pNow.blank || pCal.blank
  const calibratedMissing = pCal.blank

  async function save() {
    if (!pBuffer.ok) return toast.error('Enter a valid buffer (for example 1.05), or leave it empty for the default.')
    if (!pShare.ok) return toast.error('Enter a valid fuel share (for example 0.5), or leave it empty for the default.')
    if (!pNow.ok) return toast.error('Enter a valid current petrol price per litre, or leave it empty.')
    if (!pCal.ok) return toast.error('Enter a valid calibration petrol price per litre, or leave it empty.')
    if (!pMin.ok) return toast.error('Enter a valid minimum fare, or leave it empty for none.')
    if (!originSet && !origin) return toast.error('Choose your store location first.')

    // An empty box is saved as empty text, which the server reads as "use the default".
    const rows = [
      { key: 'delivery_buffer', value: buffer.trim() },
      { key: 'delivery_fuel_share', value: share.trim() },
      { key: 'delivery_petrol_now', value: petrolNow.trim() },
      { key: 'delivery_petrol_calibrated', value: petrolCal.trim() },
      { key: 'delivery_min_fare', value: minFare.trim() },
      ...(origin
        ? [
            { key: 'delivery_origin_label', value: origin.formatted },
            { key: 'delivery_origin_lat', value: String(origin.lat) },
            { key: 'delivery_origin_lon', value: String(origin.lon) },
          ]
        : []),
    ]

    setSaving(true)
    try {
      await saveAppSettings(rows)
    } catch (err) {
      setSaving(false)
      return toast.error(errorMessage(err))
    }
    setSaving(false)

    toast.success('Delivery pricing saved')
    setBufferInput(null)
    setShareInput(null)
    setPetrolNowInput(null)
    setPetrolCalInput(null)
    setMinFareInput(null)
    setOriginText(null)
    setOrigin(null)
    queryClient.invalidateQueries({ queryKey: queryKeys.appSettings() })
  }

  const example = (km: number, weightKg = 1) =>
    calculateFare({
      distanceKm: km,
      weightKg,
      buffer: pBuffer.value,
      fuelShare: pShare.value,
      petrolNow: pNow.value,
      petrolCalibrated: pCal.value,
      minFare: pMin.value,
    }).fee

  return (
    <section className="mb-8 rounded-xl border border-gray-200 bg-white p-4">
      <h2 className="font-semibold">Home delivery pricing</h2>
      <p className="mb-4 mt-1 text-sm text-gray-500">
        The fee is worked out from the driving distance between your store and the customer's address. The
        distance rates are fixed: ₦150 boarding fee, then ₦40/km up to 5 km, ₦35/km from 5 to 20 km and ₦30/km
        beyond. Parcels over 5 kg add ₦100 for each extra 5 kg.
        <br />
        <span className="font-mono text-xs">
          fee = max(min fare, round to ₦50((150 + distance cost) × buffer × fuel factor)) + weight fee
        </span>
      </p>

      {!originSet && !origin && (
        <p className="mb-4 flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          Set your store location below. Until you do, customers can't choose home delivery.
        </p>
      )}

      {calibratedMissing && (
        <p className="mb-4 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          Fuel adjustment is off. Enter the petrol price from when you last checked fares against real quotes, and
          today's petrol price, to switch it on.
        </p>
      )}

      <div className="space-y-4">
        <div>
          <label className={labelClass}>Store location (where deliveries start)</label>
          <AddressAutocomplete
            value={originBox}
            onTextChange={(text) => {
              setOriginText(text)
              if (origin && text !== origin.formatted) setOrigin(null)
            }}
            onPick={(picked) => {
              setOriginText(picked.formatted)
              setOrigin(picked)
            }}
            placeholder="Search for your store's address…"
          />
          {origin ? (
            <p className="mt-1 flex items-center gap-1 text-xs text-green-700">
              <MapPin size={12} /> New location chosen. Press Save to use it.
            </p>
          ) : originSet ? (
            <p className="mt-1 text-xs text-gray-400">
              Saved location: {settings?.delivery_origin_lat}, {settings?.delivery_origin_lon}. Search to change it.
            </p>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div>
            <label className={labelClass}>Buffer (rush hour, evening, rain)</label>
            <input className={inputClass} inputMode="decimal" placeholder={String(DEFAULT_BUFFER)} value={buffer} onChange={(e) => setBufferInput(e.target.value)} />
          </div>
          <div>
            <label className={labelClass}>Minimum fare (₦)</label>
            <input className={inputClass} inputMode="decimal" placeholder="none" value={minFare} onChange={(e) => setMinFareInput(e.target.value)} />
          </div>
          <div>
            <label className={labelClass}>Fuel share of the fare</label>
            <input className={inputClass} inputMode="decimal" placeholder={String(DEFAULT_FUEL_SHARE)} value={share} onChange={(e) => setShareInput(e.target.value)} />
          </div>
          <div>
            <label className={labelClass}>Petrol price today (₦/litre)</label>
            <input className={inputClass} inputMode="decimal" placeholder="e.g. 1000" value={petrolNow} onChange={(e) => setPetrolNowInput(e.target.value)} />
          </div>
          <div>
            <label className={labelClass}>Petrol price when fares were checked (₦/litre)</label>
            <input className={inputClass} inputMode="decimal" placeholder="e.g. 1000" value={petrolCal} onChange={(e) => setPetrolCalInput(e.target.value)} />
          </div>
        </div>
        <p className="text-xs text-gray-400">
          Empty buffer or fuel share uses the default. Empty petrol prices switch the fuel adjustment off. Empty
          minimum fare means no minimum.
        </p>

        {/* A live example, so the owner can sanity-check the numbers */}
        {allValid && (
          <div className="rounded-lg bg-gray-50 px-3 py-2 text-sm">
            <p className="mb-1 text-xs font-medium text-gray-500">
              Example fees with these numbers (1 kg parcel{fuelOff ? ', no fuel adjustment' : ''})
            </p>
            <ul className="grid grid-cols-4 gap-2 text-center">
              {[2, 5, 10, 20].map((km) => (
                <li key={km} className="rounded-md bg-white px-2 py-1.5">
                  <p className="text-xs text-gray-400">{km} km</p>
                  <p className="font-semibold">{formatNaira(example(km))}</p>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-gray-400">A 12 kg parcel at 10 km: {formatNaira(example(10, 12))}</p>
          </div>
        )}
      </div>

      <button
        onClick={save}
        disabled={saving || !changed || !allValid}
        className="mt-4 rounded-lg bg-brand px-5 py-2 text-sm font-semibold text-white hover:bg-brand-light disabled:opacity-40"
      >
        {saving ? 'Saving…' : 'Save pricing'}
      </button>
    </section>
  )
}
