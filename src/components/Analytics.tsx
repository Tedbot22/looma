import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { startAnalytics, trackPageView } from '../lib/analytics'

// Sends a page view on every screen change (the store is a single-page app, so the browser alone would only see the first).
export default function Analytics() {
  const { pathname } = useLocation()
  useEffect(() => {
    if (pathname.startsWith('/admin') || pathname.startsWith('/rider')) return
    startAnalytics()
    trackPageView(pathname)
  }, [pathname])
  return null
}
