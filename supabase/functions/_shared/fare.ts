// The delivery fare model. Pure maths, no database or network, so it is easy to test.
//
//   D(d)   = 40·d                  if d ≤ 5
//            200 + 35·(d − 5)      if 5 < d ≤ 20
//            725 + 30·(d − 20)     if d > 20
//
//   FuelFactor = max(0.5, 1 + FuelShare × (PetrolNow ÷ PetrolCalibrated − 1))
//   Base       = max(MinFare, Round50( (150 + D(d)) × Buffer × FuelFactor ))
//   Price      = Base + WeightFee
//
// One copy only: the delivery-quote function prices orders with it, and src/lib/delivery.ts re-exports it so
// the admin page shows examples from the very same maths. The server is the one that actually prices orders.

export const BOARDING_FEE = 150 // ₦, fixed
export const ROUND_TO = 50 // ₦, fixed
export const DEFAULT_BUFFER = 1.05 // rush hour, evening and rain, in one multiplier
export const DEFAULT_FUEL_SHARE = 0.5 // share of the fare that is fuel cost
export const MIN_FUEL_FACTOR = 0.5
export const DEFAULT_WEIGHT_KG = 1
export const FREE_WEIGHT_KG = 5 // up to this, no weight fee
export const WEIGHT_STEP_KG = 5 // then one step of fee for each extra 5 kg (rounded up)
export const WEIGHT_STEP_FEE = 100 // ₦ per step

// Tiered distance cost in naira: ₦40/km to 5 km, ₦35/km from 5 to 20 km, ₦30/km beyond.
export function distanceCost(km: number): number {
  const d = Number.isFinite(km) && km > 0 ? km : 0
  if (d <= 5) return 40 * d
  if (d <= 20) return 200 + 35 * (d - 5)
  return 725 + 30 * (d - 20)
}

// How much the fare moves when petrol is dearer or cheaper than when fares were last checked against real
// quotes. A missing or zero petrol price means "no adjustment" (1), never a crash or a free ride.
export function fuelFactor(fuelShare: number, petrolNow: number, petrolCalibrated: number): number {
  if (!(petrolNow > 0) || !(petrolCalibrated > 0)) return 1
  return Math.max(MIN_FUEL_FACTOR, 1 + fuelShare * (petrolNow / petrolCalibrated - 1))
}

// ₦0 up to 5 kg, then ₦100 for each extra 5 kg (rounded up). A missing or invalid weight counts as 1 kg.
export function weightFee(weightKg: number): number {
  const kg = Number.isFinite(weightKg) && weightKg > 0 ? weightKg : DEFAULT_WEIGHT_KG
  if (kg <= FREE_WEIGHT_KG) return 0
  return Math.ceil((kg - FREE_WEIGHT_KG) / WEIGHT_STEP_KG) * WEIGHT_STEP_FEE
}

export const round50 = (value: number): number => Math.round(value / ROUND_TO) * ROUND_TO

export interface FareInputs {
  distanceKm: number // road distance
  weightKg?: number // default 1
  buffer?: number // default 1.05
  fuelShare?: number // default 0.5
  petrolNow?: number // ₦ per litre; blank = no fuel adjustment
  petrolCalibrated?: number // ₦ per litre when fares were last checked; blank = no fuel adjustment
  minFare?: number // ₦; blank = no minimum
}

export interface Fare {
  base: number // distance part, after rounding and the minimum
  weightFee: number
  fee: number // base + weightFee: what the customer pays
}

const orDefault = (v: number | undefined, fallback: number) => (v !== undefined && Number.isFinite(v) ? v : fallback)

export function calculateFare(i: FareInputs): Fare {
  const buffer = orDefault(i.buffer, DEFAULT_BUFFER)
  const share = orDefault(i.fuelShare, DEFAULT_FUEL_SHARE)
  const fuel = fuelFactor(share, orDefault(i.petrolNow, 0), orDefault(i.petrolCalibrated, 0))
  const minFare = Math.max(0, orDefault(i.minFare, 0))

  const base = Math.max(minFare, round50((BOARDING_FEE + distanceCost(i.distanceKm)) * buffer * fuel))
  const extra = weightFee(orDefault(i.weightKg, DEFAULT_WEIGHT_KG))
  return { base, weightFee: extra, fee: base + extra }
}
