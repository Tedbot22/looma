// Emails to customers. Plain TypeScript (no Deno-only calls) so the wording and the HTML are covered by tests.
//
// Sending uses Resend (https://resend.com). Set these secrets for the functions:
//   RESEND_API_KEY   your Resend key
//   EMAIL_FROM       a sender on a domain you verified in Resend, e.g.  Looma <hello@yourdomain.com>
//   SITE_URL         the store's address, e.g. https://looma.example.com (used for the buttons)
//   STORE_NAME       optional, defaults to "Looma"
// Until EMAIL_FROM and RESEND_API_KEY are both set, customer emails are quietly skipped (push still works).

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

export interface EmailContent {
  storeName: string
  siteUrl: string // no trailing slash; may be '' when unknown
  title: string
  body: string
  url: string // a path inside the store, like /cart
  button?: string
  footer?: string
}

const BRAND = '#1f3a2e'

export function renderEmail(c: EmailContent): { subject: string; html: string; text: string } {
  const link = c.siteUrl ? `${c.siteUrl.replace(/\/+$/, '')}${c.url.startsWith('/') ? c.url : '/'}` : ''
  const button = c.button ?? 'Open the store'
  const footer = c.footer ?? `You are receiving this because you have an account at ${c.storeName}.`
  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#111827">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:${BRAND};padding:18px 24px;color:#ffffff;font-size:18px;font-weight:bold">${escapeHtml(c.storeName)}</td></tr>
<tr><td style="padding:28px 24px">
<h1 style="margin:0 0 12px;font-size:20px">${escapeHtml(c.title)}</h1>
<p style="margin:0 0 24px;font-size:15px;line-height:1.55;color:#374151">${escapeHtml(c.body)}</p>
${link ? `<a href="${escapeHtml(link)}" style="display:inline-block;background:${BRAND};color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:8px">${escapeHtml(button)}</a>` : ''}
</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280">${escapeHtml(footer)}</td></tr>
</table></td></tr></table></body></html>`
  const text = `${c.title}\n\n${c.body}${link ? `\n\n${button}: ${link}` : ''}\n\n${footer}`
  return { subject: c.title, html, text }
}

// Just the part of fetch we use, so tests can pass a stand-in.
export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string }
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>

export interface ResendConfig {
  apiKey: string | undefined
  from: string | undefined
}

// Sends one email through Resend. Returns false when it is not set up or the send failed (never throws).
export async function sendViaResend(
  cfg: ResendConfig,
  to: string,
  message: { subject: string; html: string; text: string },
  fetchFn: FetchLike = (url, init) => (globalThis as unknown as { fetch: FetchLike }).fetch(url, init),
  log: (m: string) => void = () => {}
): Promise<boolean> {
  if (!cfg.apiKey || !cfg.from || !to) return false
  try {
    const res = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: cfg.from, to: [to], subject: message.subject, html: message.html, text: message.text }),
    })
    if (!res.ok) log(`Customer email failed: ${res.status} ${(await res.text()).slice(0, 200)}`)
    return res.ok
  } catch (err) {
    log(`Customer email failed: ${err instanceof Error ? err.message : String(err)}`)
    return false
  }
}

// Which push kinds also get an email. Campaigns only when the owner ticked "also send as an email".
export const EMAIL_KINDS: readonly string[] = ['cart_1', 'cart_2', 'stock_back', 'return_update', 'campaign']
