// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../../lib/supabase', () => ({ supabase: {} }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'a1' } }) }))
vi.mock('../../hooks/useProfile', () => ({ useProfile: () => ({ data: { is_admin: true, staff_role: 'customer_service' } }) }))
vi.mock('../../api/support', async (orig) => ({
  ...(await orig<typeof import('../../api/support')>()),
  fetchServiceChats: vi.fn(async () => [{ id: 'c1', user_id: 'u1', status: 'escalated', summary: 'Wants a refund', escalation_reason: null, escalated_at: null, last_message_at: new Date().toISOString(), agent_id: 'a1', assigned_at: null, orders: null, profiles: { full_name: 'Cust', phone: '0801' } }]),
  fetchQueueCounts: vi.fn(async () => ({ waiting: 0, mine: 1 })),
  fetchSupportMessages: vi.fn(async () => [{ id: 'm1', role: 'user', content: 'hello', created_at: new Date().toISOString() }]),
  agentHeartbeat: vi.fn(async () => undefined),
}))

import AdminService from './AdminService'

describe('AdminService', () => {
  it('lists a chat, opens it, and unmounts without errors', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    const errors: unknown[] = []
    const spy = vi.spyOn(console, 'error').mockImplementation((...a) => void errors.push(a))
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const view = render(<QueryClientProvider client={qc}><MemoryRouter><AdminService /></MemoryRouter></QueryClientProvider>)
    fireEvent.click(await screen.findByText('Wants a refund'))
    await waitFor(() => expect(screen.getByText('hello')).toBeTruthy())
    view.unmount()
    cleanup()
    spy.mockRestore()
    expect(errors).toEqual([])
  })
})

import { CLOSING_MESSAGE, welcomeMessage } from './AdminService'

describe('suggested messages', () => {
  it('greets with the store name and the agent name', () => {
    expect(welcomeMessage('Ada')).toBe('Hello! Welcome to Looma. My name is Ada. How may I assist you today?')
    expect(welcomeMessage('')).toBe('Hello! Welcome to Looma. How may I assist you today?')
  })
  it('thanks the customer when closing', () => {
    expect(CLOSING_MESSAGE).toBe('Thank you for taking the time to chat with us today. Have a great day!')
  })
})
