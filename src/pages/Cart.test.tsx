// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const state = vi.hoisted(() => ({
  removed: [] as string[],
  wishlisted: [] as unknown[],
  inWishlist: false,
}))

vi.mock('../context/CartContext', () => ({
  useCart: () => ({ setQuantity: vi.fn(), removeItem: (id: string) => state.removed.push(id), loading: false }),
}))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../context/WishlistContext', () => ({
  useWishlist: () => ({ has: () => state.inWishlist, add: (i: unknown) => state.wishlisted.push(i) }),
}))
vi.mock('../hooks/useCartLines', () => ({
  useCartLines: () => {
    const line = {
      variantId: 'v1',
      productId: 'p1',
      name: 'Denim jacket',
      variantLabel: 'M',
      price: 12000,
      image: null,
      status: 'available',
      liveStock: 3,
      effectiveQty: 1,
    }
    return { lines: [line], orderable: [line], total: 12000 }
  },
}))

import Cart from './Cart'
import { DialogProvider } from '../context/DialogContext'

function mount() {
  render(
    <MemoryRouter>
      <DialogProvider>
        <Cart />
      </DialogProvider>
    </MemoryRouter>
  )
}

afterEach(() => {
  cleanup()
  Object.assign(state, { removed: [], wishlisted: [], inWishlist: false })
})

describe('removing an item from the cart', () => {
  it('asks first and removes nothing yet', async () => {
    mount()
    fireEvent.click(screen.getByLabelText('Remove Denim jacket'))
    expect(await screen.findByText('Remove this item?')).toBeTruthy()
    expect(state.removed).toEqual([])
  })

  it('"Keep in cart" leaves the item alone', async () => {
    mount()
    fireEvent.click(screen.getByLabelText('Remove Denim jacket'))
    fireEvent.click(await screen.findByRole('button', { name: 'Keep in cart' }))
    await waitFor(() => expect(screen.queryByText('Remove this item?')).toBeNull())
    expect(state.removed).toEqual([])
    expect(state.wishlisted).toEqual([])
  })

  it('"Move to wishlist" saves it, then takes it out of the cart', async () => {
    mount()
    fireEvent.click(screen.getByLabelText('Remove Denim jacket'))
    fireEvent.click(await screen.findByRole('button', { name: 'Move to wishlist' }))
    await waitFor(() => expect(state.removed).toEqual(['v1']))
    expect(state.wishlisted).toHaveLength(1)
  })

  it('"Remove from cart" removes it without touching the wishlist', async () => {
    mount()
    fireEvent.click(screen.getByLabelText('Remove Denim jacket'))
    fireEvent.click(await screen.findByRole('button', { name: 'Remove from cart' }))
    await waitFor(() => expect(state.removed).toEqual(['v1']))
    expect(state.wishlisted).toEqual([])
  })

  it('does not offer the wishlist when the item is already in it', async () => {
    state.inWishlist = true
    mount()
    fireEvent.click(screen.getByLabelText('Remove Denim jacket'))
    await screen.findByText('Remove this item?')
    expect(screen.queryByRole('button', { name: 'Move to wishlist' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Remove from cart' })).toBeTruthy()
  })
})
