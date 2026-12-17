// Who may open which admin page. The page lists below only decide what the menu shows and where people land;
// the database enforces the sensitive parts (reports, campaigns, cost prices, staff roles) on its own, so a
// hidden page is never the only protection.

export type StaffRole = 'owner' | 'manager' | 'packer' | 'customer_service' | 'returns_staff'

export const ROLE_LABEL: Record<StaffRole, string> = {
  owner: 'Owner (everything)',
  manager: 'Manager (everything except staff and store settings)',
  packer: 'Packer (orders and stock)',
  customer_service: 'Customer service (live chats, customers, orders)',
  returns_staff: 'Returns and refunds (the returns assigned to them)',
}

const ACCESS: Record<StaffRole, string[] | 'all'> = {
  owner: 'all',
  manager: ['/admin', '/admin/orders', '/admin/payments', '/admin/vouchers', '/admin/products', '/admin/categories', '/admin/banners', '/admin/customers', '/admin/reviews', '/admin/support', '/admin/notifications', '/admin/delivery', '/admin/health', '/admin/returns', '/admin/reports', '/admin/inventory', '/admin/growth', '/admin/service', '/admin/team'],
  packer: ['/admin/orders', '/admin/inventory'],
  customer_service: ['/admin/service', '/admin/orders', '/admin/customers', '/admin/returns', '/admin/reviews'],
  returns_staff: ['/admin/returns', '/admin/orders', '/admin/customers'],
}

export function canAccess(role: StaffRole | null | undefined, pathname: string): boolean {
  if (!role) return false
  const allowed = ACCESS[role]
  if (allowed === 'all') return true
  const path = pathname.replace(/\/+$/, '') || '/'
  return allowed.some((p) => (p === '/admin' ? path === '/admin' : path === p || path.startsWith(p + '/')))
}

export function homeFor(role: StaffRole | null | undefined): string {
  if (!role) return '/'
  const allowed = ACCESS[role]
  return allowed === 'all' || allowed.includes('/admin') ? '/admin' : allowed[0]
}

// A profile that is staff but has no role written yet is an owner (that is what the database treats it as too).
export const roleOf = (profile: { is_admin: boolean; staff_role: StaffRole | null } | null | undefined): StaffRole | null =>
  profile?.is_admin ? (profile.staff_role ?? 'owner') : null
