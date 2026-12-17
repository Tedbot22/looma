import { describe, expect, it } from 'vitest'
import { conditionLabel, parseMeasurements, sortSizes } from './conditions'
import { toCsv } from './csv'
import { canAccess, homeFor, roleOf } from './roles'
import { formatCountdown } from './countdown'

describe('conditions and measurements', () => {
  it('reads measurement lines into label and value', () => {
    expect(parseMeasurements('Chest: 52 cm\n\n Length : 68 cm \nOversized')).toEqual([
      ['Chest', '52 cm'],
      ['Length', '68 cm'],
      ['', 'Oversized'],
    ])
    expect(parseMeasurements(null)).toEqual([])
  })
  it('names conditions', () => {
    expect(conditionLabel('like_new')).toBe('Like new')
    expect(conditionLabel(null)).toBe('')
  })
  it('sorts sizes the way people expect', () => {
    expect(sortSizes(['XL', '40', 'S', 'M', '38', 'Free size', 'L'])).toEqual(['S', 'M', 'L', 'XL', '38', '40', 'Free size'])
  })
})

describe('csv', () => {
  it('quotes commas and quotes, and defuses formulas', () => {
    const csv = toCsv([{ a: 'x,y', b: '=1+1', c: 5 }], [
      { header: 'A', value: (r) => r.a },
      { header: 'B', value: (r) => r.b },
      { header: 'C', value: (r) => r.c },
    ])
    expect(csv).toBe('A,B,C\r\n"x,y",\'=1+1,5')
  })
})

describe('staff roles', () => {
  it('lets each role into its own pages only', () => {
    expect(canAccess('owner', '/admin/staff')).toBe(true)
    expect(canAccess('manager', '/admin/staff')).toBe(false)
    expect(canAccess('manager', '/admin/products/new')).toBe(true)
    expect(canAccess('packer', '/admin/orders')).toBe(true)
    expect(canAccess('packer', '/admin/reports')).toBe(false)
    expect(canAccess('packer', '/admin')).toBe(false)
    expect(canAccess('customer_service', '/admin/returns')).toBe(true)
    expect(canAccess('customer_service', '/admin/service')).toBe(true)
    expect(canAccess('customer_service', '/admin/reports')).toBe(false)
    expect(canAccess('returns_staff', '/admin/returns')).toBe(true)
    expect(canAccess('returns_staff', '/admin/service')).toBe(false)
    expect(canAccess('manager', '/admin/team')).toBe(true)
    expect(canAccess('packer', '/admin/team')).toBe(false)
    expect(canAccess(null, '/admin/orders')).toBe(false)
  })
  it('sends people to a page they may open', () => {
    expect(homeFor('owner')).toBe('/admin')
    expect(homeFor('packer')).toBe('/admin/orders')
    expect(homeFor('customer_service')).toBe('/admin/service')
    expect(homeFor('returns_staff')).toBe('/admin/returns')
    expect(homeFor(null)).toBe('/')
  })
  it('treats staff with no role written yet as owners, and customers as nothing', () => {
    expect(roleOf({ is_admin: true, staff_role: null })).toBe('owner')
    expect(roleOf({ is_admin: false, staff_role: 'owner' })).toBeNull()
  })
})

describe('countdown', () => {
  it('shows hours, minutes and seconds', () => {
    expect(formatCountdown(3_725_000)).toBe('01:02:05')
    expect(formatCountdown(0)).toBe('00:00:00')
  })
})

import { specialLabel } from './special'

describe('special item labels', () => {
  const item = (price: number, compare: number | null) => ({ id: 'p1', price, compare_at_price: compare })
  it('marks flash-sale items first', () => {
    expect(specialLabel(item(1000, null), ['p1'])).toBe('flash')
    expect(specialLabel(item(1000, 2000), new Set(['p1']))).toBe('flash')
  })
  it('marks markdowns of 20% or more as deals', () => {
    expect(specialLabel(item(800, 1000), [])).toBe('deal')
    expect(specialLabel(item(850, 1000), [])).toBeNull()
    expect(specialLabel(item(1000, null), undefined)).toBeNull()
  })
})
