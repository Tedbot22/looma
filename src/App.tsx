import { Suspense } from 'react'
import { lazyPage } from './lib/lazyPage'
import { useAfterDelay } from './hooks/useAfterDelay'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import Home from './pages/Home'
const Shop = lazyPage(() => import('./pages/Shop'))
const ProductPage = lazyPage(() => import('./pages/ProductPage'))
const Cart = lazyPage(() => import('./pages/Cart'))
const Wishlist = lazyPage(() => import('./pages/Wishlist'))
const AccountLayout = lazyPage(() => import('./pages/account/AccountLayout'))
const AccountHome = lazyPage(() => import('./pages/account/AccountHome'))
const AccountOrders = lazyPage(() => import('./pages/account/AccountOrders'))
const Vouchers = lazyPage(() => import('./pages/account/Vouchers'))
const RecentlyViewed = lazyPage(() => import('./pages/account/RecentlyViewed'))
const EditProfile = lazyPage(() => import('./pages/account/EditProfile'))
const Invite = lazyPage(() => import('./pages/account/Invite'))
const Auth = lazyPage(() => import('./pages/Auth'))
const AuthCallback = lazyPage(() => import('./pages/AuthCallback'))
const CompleteProfile = lazyPage(() => import('./pages/CompleteProfile'))
const ForgotPassword = lazyPage(() => import('./pages/ForgotPassword'))
const ResetPassword = lazyPage(() => import('./pages/ResetPassword'))
const Checkout = lazyPage(() => import('./pages/Checkout'))
const OrderConfirmation = lazyPage(() => import('./pages/OrderConfirmation'))
const ContentPage = lazyPage(() => import('./pages/ContentPage'))
const Contact = lazyPage(() => import('./pages/Contact'))
const TodaysDeals = lazyPage(() => import('./pages/TodaysDeals'))
const FlashSale = lazyPage(() => import('./pages/FlashSale'))
const Recommended = lazyPage(() => import('./pages/Recommended'))
const Reviews = lazyPage(() => import('./pages/Reviews'))
const SubmitReview = lazyPage(() => import('./pages/SubmitReview'))
import RequireAuth from './components/RequireAuth'
import RequireAdmin from './components/RequireAdmin'
const AdminLayout = lazyPage(() => import('./pages/admin/AdminLayout'))
const AdminDashboard = lazyPage(() => import('./pages/admin/AdminDashboard'))
const AdminCustomers = lazyPage(() => import('./pages/admin/AdminCustomers'))
const AdminOrders = lazyPage(() => import('./pages/admin/AdminOrders'))
const AdminProducts = lazyPage(() => import('./pages/admin/AdminProducts'))
const AdminCategories = lazyPage(() => import('./pages/admin/AdminCategories'))
const AdminProductEdit = lazyPage(() => import('./pages/admin/AdminProductEdit'))
const ProductForm = lazyPage(() => import('./pages/admin/ProductForm'))
const AdminProductImport = lazyPage(() => import('./pages/admin/AdminProductImport'))
const AdminImportHistory = lazyPage(() => import('./pages/admin/AdminImportHistory'))
const AdminImportBatch = lazyPage(() => import('./pages/admin/AdminImportBatch'))
const AdminCoupons = lazyPage(() => import('./pages/admin/AdminCoupons'))
const AdminDelivery = lazyPage(() => import('./pages/admin/AdminDelivery'))
const AdminBanners = lazyPage(() => import('./pages/admin/AdminBanners'))
const AdminStore = lazyPage(() => import('./pages/admin/AdminStore'))
const AdminReviews = lazyPage(() => import('./pages/admin/AdminReviews'))
const AdminPaymentIssues = lazyPage(() => import('./pages/admin/AdminPaymentIssues'))
const AdminSupport = lazyPage(() => import('./pages/admin/AdminSupport'))
const AdminNotifications = lazyPage(() => import('./pages/admin/AdminNotifications'))
const AdminJobs = lazyPage(() => import('./pages/admin/AdminJobs'))
const AdminReturns = lazyPage(() => import('./pages/admin/AdminReturns'))
const AdminReports = lazyPage(() => import('./pages/admin/AdminReports'))
const AdminInventory = lazyPage(() => import('./pages/admin/AdminInventory'))
const AdminGrowth = lazyPage(() => import('./pages/admin/AdminGrowth'))
const AdminStaff = lazyPage(() => import('./pages/admin/AdminStaff'))
const AdminService = lazyPage(() => import('./pages/admin/AdminService'))
const AdminTeam = lazyPage(() => import('./pages/admin/AdminTeam'))
const ComingSoon = lazyPage(() => import('./pages/ComingSoon'))
const RiderDelivery = lazyPage(() => import('./pages/RiderDelivery'))
const Help = lazyPage(() => import('./pages/Help'))
import ScrollToTop from './components/ScrollToTop'
import ErrorBoundary from './components/ErrorBoundary'
import RouteSeo from './components/RouteSeo'
import Analytics from './components/Analytics'

function PageFallback() {
  const slow = useAfterDelay(8_000)
  const stuck = useAfterDelay(25_000)
  return (
    <div role="status" aria-busy="true" className="flex min-h-[40vh] flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="sr-only">Loading…</span>
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-200 border-t-brand" />
      {slow && <p className="text-sm text-gray-500">Taking longer than usual. Your connection may be slow.</p>}
      {stuck && (
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-full border border-gray-200 px-5 py-2 text-sm font-medium text-gray-700"
        >
          Reload page
        </button>
      )}
    </div>
  )
}

export default function App() {
  return (
    <BrowserRouter>
    <ScrollToTop />
    <RouteSeo />
    <Analytics />
      {/* Each page is its own chunk, downloaded the first time it is visited. */}
      <ErrorBoundary variant="app">
      <Suspense fallback={<PageFallback />}>
      <Routes>
        {/* Admin area: its own layout, only for the owner */}
        <Route
          path="/admin"
          element={
            <RequireAdmin>
              <AdminLayout />
            </RequireAdmin>
          }
        >
          <Route index element={<AdminDashboard />} />
          <Route path="orders" element={<AdminOrders />} />
          <Route path="customers" element={<AdminCustomers />} />
          <Route path="products" element={<AdminProducts />} />
          <Route path="categories" element={<AdminCategories />} />
          <Route path="products/new" element={<ProductForm />} />
          <Route path="products/import" element={<AdminProductImport />} />
          <Route path="products/imports" element={<AdminImportHistory />} />
          <Route path="products/imports/:batchId" element={<AdminImportBatch />} />
          <Route path="products/:productId" element={<AdminProductEdit />} />
          <Route path="delivery" element={<AdminDelivery />} />
          <Route path="banners" element={<AdminBanners />} />
          <Route path="store" element={<AdminStore />} />
          <Route path="vouchers" element={<AdminCoupons />} />
          <Route path="reviews" element={<AdminReviews />} />
          <Route path="payments" element={<AdminPaymentIssues />} />
          <Route path="support" element={<AdminSupport />} />
          <Route path="notifications" element={<AdminNotifications />} />
          <Route path="health" element={<AdminJobs />} />
          <Route path="returns" element={<AdminReturns />} />
          <Route path="reports" element={<AdminReports />} />
          <Route path="inventory" element={<AdminInventory />} />
          <Route path="growth" element={<AdminGrowth />} />
          <Route path="staff" element={<AdminStaff />} />
          <Route path="service" element={<AdminService />} />
          <Route path="team" element={<AdminTeam />} />
        </Route>

        {/* Rider delivery page: no login, no store header/footer. The secret link is the credential. */}
        <Route path="/rider/:token" element={<RiderDelivery />} />

        {/* Customer care as a full-screen page (phones use this instead of the floating window) */}
        <Route
          path="/help"
          element={
            <RequireAuth>
              <Help />
            </RequireAuth>
          }
        />

        {/* Everything inside Layout gets the shared header and footer */}
        <Route element={<Layout />}>
          <Route path="/" element={<Home />} />
          <Route path="/shop" element={<Shop />} />
          <Route path="/shop/:categoryId" element={<Shop />} />
          <Route path="/product/:productId" element={<ProductPage />} />
          <Route path="/cart" element={<Cart />} />
          {/* Help and company pages (the owner edits their text in Admin, then Store) */}
          <Route path="/about" element={<ContentPage slug="about" />} />
          <Route path="/faq" element={<ContentPage slug="faq" accordion />} />
          <Route path="/privacy" element={<ContentPage slug="privacy" />} />
          <Route path="/refund-policy" element={<ContentPage slug="refund-policy" />} />
          <Route path="/terms" element={<ContentPage slug="terms" />} />
          <Route path="/contact" element={<Contact />} />

          {/* The full lists behind the home page's "View all" buttons (open to everyone) */}
          <Route path="/todays-deals" element={<TodaysDeals />} />
          <Route path="/flash-sale" element={<FlashSale />} />
          <Route path="/recommended" element={<Recommended />} />
          <Route path="/recently-viewed" element={<RecentlyViewed />} />

          {/* The wishlist now lives inside the account area; old links still work */}
          <Route path="/wishlist" element={<Navigate to="/account/wishlist" replace />} />
          <Route
            path="/account"
            element={
              <RequireAuth>
                <AccountLayout />
              </RequireAuth>
            }
          >
            <Route index element={<AccountHome />} />
            <Route path="orders" element={<AccountOrders />} />
            <Route path="vouchers" element={<Vouchers />} />
            <Route path="wishlist" element={<Wishlist />} />
            <Route path="recently-viewed" element={<RecentlyViewed />} />
            <Route path="invite" element={<Invite />} />
            <Route path="profile" element={<EditProfile />} />
          </Route>
          <Route path="/login" element={<Auth mode="login" />} />
          <Route path="/signup" element={<Auth mode="signup" />} />
          <Route path="/auth/callback" element={<AuthCallback />} />
          <Route path="/complete-profile" element={<CompleteProfile />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route
            path="/checkout"
            element={
              <RequireAuth>
                <Checkout />
              </RequireAuth>
            }
          />
          <Route
            path="/order/:orderId"
            element={
              <RequireAuth>
                <OrderConfirmation />
              </RequireAuth>
            }
          />
          <Route path="/reviews" element={<Reviews />} />
          <Route
            path="/review/:orderId"
            element={
              <RequireAuth>
                <SubmitReview />
              </RequireAuth>
            }
          />
          <Route path="*" element={<ComingSoon title="Page not found" />} />
        </Route>
      </Routes>
      </Suspense>
      </ErrorBoundary>
    </BrowserRouter>
  )
}
