import { useEffect, useState } from 'react'

// Becomes true once the component has been on screen for `ms`. Used for "this is taking a while" hints:
// the component only exists while something is loading, so the delay measures the wait.
export function useAfterDelay(ms: number): boolean {
  const [elapsed, setElapsed] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setElapsed(true), ms)
    return () => clearTimeout(timer)
  }, [ms])
  return elapsed
}
