// @vitest-environment jsdom
import { StrictMode } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SizeGuideDialog from './SizeGuideDialog'

const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms))

// jsdom drops a pending history.back() when a pushState follows it, which real browsers don't: they carry out the
// back later, and fire popstate. This stand-in behaves like a browser so the tests catch the problem.
function installBrowserLikeHistory() {
  const stack: unknown[] = [null]
  let index = 0
  vi.spyOn(window.history, 'pushState').mockImplementation((state) => {
    stack.splice(index + 1)
    stack.push(state)
    index++
  })
  vi.spyOn(window.history, 'back').mockImplementation(() => {
    setTimeout(() => {
      if (index === 0) return
      index--
      window.dispatchEvent(new PopStateEvent('popstate', { state: stack[index] }))
    }, 0)
  })
  Object.defineProperty(window.history, 'state', { get: () => stack[index], configurable: true })
  return { depth: () => index }
}

let browser: ReturnType<typeof installBrowserLikeHistory>
beforeEach(() => {
  browser = installBrowserLikeHistory()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete (window.history as { state?: unknown }).state
})

describe('SizeGuideDialog', () => {
  // React StrictMode (used while developing) mounts, unmounts and mounts again. The dialog used to push a history
  // entry, step it back, and then take its own step back for the Back button, so it closed right after opening.
  it('stays open under StrictMode', async () => {
    const onClose = vi.fn()
    render(
      <StrictMode>
        <SizeGuideDialog kind="clothing" productName="Dress" onClose={onClose} />
      </StrictMode>
    )
    await wait()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Size guide' })).toBeTruthy()
    expect(browser.depth()).toBe(1) // exactly one entry, for the Back button to remove
  })

  it('closes when the Back button is pressed, without stepping back twice', async () => {
    const onClose = vi.fn()
    const { unmount } = render(<SizeGuideDialog kind="shoes" productName="Sneaker" onClose={onClose} />)
    await wait()
    window.history.back()
    await wait()
    expect(onClose).toHaveBeenCalledTimes(1)
    unmount()
    await wait()
    expect(browser.depth()).toBe(0)
  })

  it('closes with X and leaves no extra history entry behind', async () => {
    const onClose = vi.fn()
    const { unmount } = render(<SizeGuideDialog kind="clothing" productName="Dress" onClose={onClose} />)
    await wait()
    expect(browser.depth()).toBe(1)
    fireEvent.click(screen.getByLabelText('Close'))
    expect(onClose).toHaveBeenCalledTimes(1)
    unmount() // the parent removes the dialog once it is closed
    await wait()
    expect(browser.depth()).toBe(0)
  })

  it('closes with Escape', async () => {
    const onClose = vi.fn()
    render(<SizeGuideDialog kind="clothing" productName="Dress" onClose={onClose} />)
    await wait()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('adds nothing to the history when closed straight away', async () => {
    const { unmount } = render(<SizeGuideDialog kind="clothing" productName="Dress" onClose={() => {}} />)
    unmount()
    await wait()
    expect(browser.depth()).toBe(0)
  })
})
