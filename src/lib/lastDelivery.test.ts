// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { readLastDelivery, saveLastDelivery, usableLastDelivery } from './lastDelivery'

describe('last delivery choice', () => {
  beforeEach(() => localStorage.clear())

  it('remembers the choice per customer', () => {
    saveLastDelivery('u1', 'campus:abc')
    expect(readLastDelivery('u1')).toBe('campus:abc')
    expect(readLastDelivery('u2')).toBeNull()
  })

  it('keeps only the latest choice', () => {
    saveLastDelivery('u1', 'campus:abc')
    saveLastDelivery('u1', 'address:xyz')
    expect(readLastDelivery('u1')).toBe('address:xyz')
  })

  it('ignores a choice that is no longer available', () => {
    expect(usableLastDelivery('address:gone', ['campus:abc', 'address:xyz'])).toBeNull()
    expect(usableLastDelivery('address:xyz', ['campus:abc', 'address:xyz'])).toBe('address:xyz')
    expect(usableLastDelivery(null, ['campus:abc'])).toBeNull()
  })
})
