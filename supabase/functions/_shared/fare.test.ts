import { describe, expect, it } from 'vitest'
import { calculateFare, distanceCost, fuelFactor, round50, weightFee } from './fare'

describe('distanceCost', () => {
  it('charges ₦40/km to 5 km, ₦35/km from 5 to 20 km and ₦30/km beyond', () => {
    expect(distanceCost(2)).toBe(80)
    expect(distanceCost(5)).toBe(200)
    expect(distanceCost(10)).toBe(375)
    expect(distanceCost(20)).toBe(725)
    expect(distanceCost(25)).toBe(875)
  })

  it('has no jump where one tier ends and the next begins', () => {
    expect(distanceCost(5.0001)).toBeCloseTo(200, 2)
    expect(distanceCost(20.0001)).toBeCloseTo(725, 2)
  })

  it('treats a zero, negative or broken distance as free', () => {
    expect(distanceCost(0)).toBe(0)
    expect(distanceCost(-3)).toBe(0)
    expect(distanceCost(NaN)).toBe(0)
  })
})

describe('fuelFactor', () => {
  it('is 1 when petrol costs what it did at calibration', () => {
    expect(fuelFactor(0.5, 1000, 1000)).toBe(1)
  })

  it('moves by the fuel share of the price change', () => {
    expect(fuelFactor(0.5, 1200, 1000)).toBeCloseTo(1.1)
    expect(fuelFactor(0.5, 800, 1000)).toBeCloseTo(0.9)
  })

  it('never drops below 0.5', () => {
    expect(fuelFactor(1, 100, 1000)).toBe(0.5)
  })

  it('does nothing when a petrol price is missing', () => {
    expect(fuelFactor(0.5, 0, 1000)).toBe(1)
    expect(fuelFactor(0.5, 1000, 0)).toBe(1)
    expect(fuelFactor(0.5, NaN, NaN)).toBe(1)
  })
})

describe('weightFee', () => {
  it('is free up to 5 kg, then ₦100 for each extra 5 kg, rounded up', () => {
    expect(weightFee(1)).toBe(0)
    expect(weightFee(5)).toBe(0)
    expect(weightFee(5.1)).toBe(100)
    expect(weightFee(10)).toBe(100)
    expect(weightFee(10.1)).toBe(200)
    expect(weightFee(12)).toBe(200)
  })

  it('counts a missing or invalid weight as 1 kg', () => {
    expect(weightFee(0)).toBe(0)
    expect(weightFee(-4)).toBe(0)
    expect(weightFee(NaN)).toBe(0)
  })
})

describe('round50', () => {
  it('rounds to the nearest ₦50', () => {
    expect(round50(241.5)).toBe(250)
    expect(round50(224)).toBe(200)
    expect(round50(225)).toBe(250)
    expect(round50(551.25)).toBe(550)
  })
})

describe('calculateFare', () => {
  it('uses the defaults: 1.05 buffer, 1 kg, no fuel adjustment, no minimum', () => {
    expect(calculateFare({ distanceKm: 2 })).toEqual({ base: 250, weightFee: 0, fee: 250 })
    expect(calculateFare({ distanceKm: 10 })).toEqual({ base: 550, weightFee: 0, fee: 550 })
    expect(calculateFare({ distanceKm: 25 })).toEqual({ base: 1100, weightFee: 0, fee: 1100 })
  })

  it('adds the weight fee after rounding', () => {
    expect(calculateFare({ distanceKm: 10, weightKg: 12 })).toEqual({ base: 550, weightFee: 200, fee: 750 })
  })

  it('applies the fuel factor before rounding', () => {
    // 525 × 1.05 × 1.1 = 606.375 -> 600
    expect(calculateFare({ distanceKm: 10, petrolNow: 1200, petrolCalibrated: 1000 }).fee).toBe(600)
  })

  it('applies the minimum fare to the base, not the weight fee', () => {
    // 0.5 km: (150 + 20) × 1.05 = 178.5 -> 200, lifted to the minimum
    expect(calculateFare({ distanceKm: 0.5, minFare: 500 })).toEqual({ base: 500, weightFee: 0, fee: 500 })
    expect(calculateFare({ distanceKm: 0.5, minFare: 500, weightKg: 12 })).toEqual({ base: 500, weightFee: 200, fee: 700 })
  })

  it('leaves a minimum that is already beaten alone', () => {
    expect(calculateFare({ distanceKm: 10, minFare: 300 }).fee).toBe(550)
  })

  it('takes the buffer and fuel share from the settings when given', () => {
    // 525 × 1.2 = 630 -> 650
    expect(calculateFare({ distanceKm: 10, buffer: 1.2 }).fee).toBe(650)
    // 525 × 1.05 × (1 + 1 × 0.2) = 661.5 -> 650
    expect(calculateFare({ distanceKm: 10, fuelShare: 1, petrolNow: 1200, petrolCalibrated: 1000 }).fee).toBe(650)
  })

  it('falls back to the defaults for settings that are not numbers', () => {
    expect(calculateFare({ distanceKm: 10, buffer: NaN, fuelShare: NaN, minFare: NaN, weightKg: NaN }).fee).toBe(550)
  })
})
