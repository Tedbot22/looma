import { describe, expect, it } from 'vitest'
import { safeNext } from './safeNext'

describe('safeNext', () => {
  it('keeps paths inside the site', () => {
    expect(safeNext('/checkout')).toBe('/checkout')
    expect(safeNext('/order/1?reference=abc')).toBe('/order/1?reference=abc')
  })

  it('falls back to home for anything else', () => {
    expect(safeNext(null)).toBe('/')
    expect(safeNext('')).toBe('/')
    expect(safeNext('https://evil.com')).toBe('/')
    expect(safeNext('//evil.com')).toBe('/')
  })
})
