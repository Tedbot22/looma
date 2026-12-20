// Remembers which delivery option the customer last chose at checkout, so it is already selected
// next time. Kept in this browser, per customer, so two people sharing a device don't see each other's.
// The value is the same key checkout uses: "campus:<option id>" or "address:<saved address id>".

const storageKey = (userId: string) => `looma:last-delivery:${userId}`

export function readLastDelivery(userId: string): string | null {
  try {
    return localStorage.getItem(storageKey(userId))
  } catch {
    return null // storage blocked (private mode, etc.): just don't remember
  }
}

export function saveLastDelivery(userId: string, key: string): void {
  try {
    localStorage.setItem(storageKey(userId), key)
  } catch {
    // never let this bother the customer
  }
}

// The remembered choice, but only if it is still on the menu (the address may have been deleted
// or the option switched off since). Otherwise null, and checkout falls back to the default address.
export function usableLastDelivery(remembered: string | null, available: string[]): string | null {
  return remembered && available.includes(remembered) ? remembered : null
}
