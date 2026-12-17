// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../lib/supabase', () => ({ supabase: {} }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
let snapshot: unknown
vi.mock('../api/support', async (orig) => ({
  ...(await orig<typeof import('../api/support')>()),
  openSupportChat: vi.fn(async () => snapshot),
}))

import SupportChat from './SupportChat'

const msg = (role: string) => ({ id: role, role, content: 'Hi', created_at: new Date().toISOString(), sender_name: 'Ada' })

describe.each([
  ['ai', 'Virtual assistant'],
  ['escalated', 'Waiting for an agent'],
  ['resolved', 'Chat closed'],
])('SupportChat in state %s', (status, label) => {
  it('opens and unmounts without errors', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    snapshot = { conversation: { id: 'c1', status, summary: null, escalated_at: null }, messages: [msg('user'), msg('assistant'), msg('agent')] }
    const errors: unknown[] = []
    const spy = vi.spyOn(console, 'error').mockImplementation((...a) => void errors.push(a))
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const view = render(<QueryClientProvider client={qc}><MemoryRouter><SupportChat /></MemoryRouter></QueryClientProvider>)
    fireEvent.click(screen.getByLabelText(/chat with customer care/i))
    await waitFor(() => expect(screen.getByText(label)).toBeTruthy())
    view.unmount()
    cleanup()
    spy.mockRestore()
    expect(errors).toEqual([])
  })
})
