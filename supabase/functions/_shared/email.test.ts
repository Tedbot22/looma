import { describe, expect, it } from 'vitest'
import { escapeHtml, renderEmail, sendViaResend, type FetchLike } from './email'

describe('customer email', () => {
  it('escapes anything that could be read as HTML', () => {
    expect(escapeHtml('<b>"Tom" & \'Co\'</b>')).toBe('&lt;b&gt;&quot;Tom&quot; &amp; &#39;Co&#39;&lt;/b&gt;')
    const mail = renderEmail({ storeName: 'Looma', siteUrl: 'https://x.test', title: '<script>', body: 'a & b', url: '/cart' })
    expect(mail.html).not.toContain('<script>')
    expect(mail.html).toContain('a &amp; b')
  })

  it('builds the button link from the site address and a path inside the store', () => {
    const mail = renderEmail({ storeName: 'Looma', siteUrl: 'https://x.test/', title: 'Hi', body: 'B', url: '/product/1', button: 'See it' })
    expect(mail.html).toContain('href="https://x.test/product/1"')
    expect(mail.text).toContain('See it: https://x.test/product/1')
  })

  it('leaves the button out when the site address is unknown', () => {
    expect(renderEmail({ storeName: 'Looma', siteUrl: '', title: 'Hi', body: 'B', url: '/' }).html).not.toContain('<a ')
  })

  it('does nothing until the key and sender are set', async () => {
    let called = false
    const f: FetchLike = async () => ((called = true), { ok: true, status: 200, text: async () => '{}' })
    expect(await sendViaResend({ apiKey: undefined, from: 'a@b.c' }, 'x@y.z', { subject: 's', html: 'h', text: 't' }, f)).toBe(false)
    expect(await sendViaResend({ apiKey: 'k', from: undefined }, 'x@y.z', { subject: 's', html: 'h', text: 't' }, f)).toBe(false)
    expect(called).toBe(false)
  })

  it('reports a failed send instead of throwing', async () => {
    const logs: string[] = []
    const bad: FetchLike = async () => ({ ok: false, status: 422, text: async () => 'nope' })
    expect(await sendViaResend({ apiKey: 'k', from: 'Looma <a@b.c>' }, 'x@y.z', { subject: 's', html: 'h', text: 't' }, bad, (m) => logs.push(m))).toBe(false)
    expect(logs[0]).toContain('422')
    const boom: FetchLike = async () => { throw new Error('offline') }
    expect(await sendViaResend({ apiKey: 'k', from: 'a@b.c' }, 'x@y.z', { subject: 's', html: 'h', text: 't' }, boom)).toBe(false)
  })
})
