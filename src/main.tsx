import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import './index.css'
import './lib/install' // starts listening for the browser's install event right away
import App from './App'
import { installGlobalErrorHandlers } from './lib/errorReporting'
import { createQueryClient } from './lib/queryClient'
import ConnectionBanner from './components/ConnectionBanner'
import { CartProvider } from './context/CartContext'
import { WishlistProvider } from './context/WishlistContext'
import { AuthProvider } from './context/AuthContext'
import { DialogProvider } from './context/DialogContext'

const queryClient = createQueryClient()

installGlobalErrorHandlers()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <CartProvider>
          <WishlistProvider>
            <DialogProvider>
              <App />
            </DialogProvider>
          </WishlistProvider>
        </CartProvider>
      </AuthProvider>
      <ConnectionBanner />
      <Toaster position="top-center" richColors />
    </QueryClientProvider>
  </StrictMode>
)

// Register the service worker (it only handles push notifications; it doesn't cache anything).
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* push just won't be available */
    })
  })
}
