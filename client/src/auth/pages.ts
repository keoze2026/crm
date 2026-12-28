import type { AuthUser } from '../types'

/** A gateable page: its permission key, sidebar/route label, and route path. */
export interface PageDef {
  key: string
  label: string
  path: string
}

/**
 * Access-controlled pages, in the order the admin ticks them in the Users editor
 * (dashboard, buyers, campaigns, vendors, portal expenses, P&L sheet, queues, review, staff,
 * attendance, incentives, users, logs, complete report).
 */
export const PAGES: PageDef[] = [
  { key: 'dashboard', label: 'Dashboard', path: '/' },
  { key: 'buyers', label: 'Buyers', path: '/buyers' },
  // The cost side of AHT Daily Billing (the former Campaigns sheet). The page itself is
  // always reachable; this key shows its Traffic Source Cost table and the profit.
  { key: 'campaigns', label: 'Traffic Source Cost (AHT Daily Billing)', path: '/daily-billing' },
  { key: 'vendors', label: 'Traffic Source', path: '/vendors' },
  { key: 'portal-expenses', label: 'Portal Expenses', path: '/portal-expenses' },
  // Shows every day's profit, so it is not in DEFAULT_USER_PAGES: an admin grants it.
  { key: 'pnl', label: 'P&L Sheet', path: '/pnl' },
  { key: 'queues', label: 'Queues', path: '/queues' },
  { key: 'reviews', label: 'Review', path: '/review' },
  { key: 'staff', label: 'Staff Management', path: '/staff' },
  { key: 'attendance', label: 'Attendance', path: '/attendance' },
  { key: 'incentives', label: 'Monthly Incentives', path: '/incentives' },
  { key: 'users', label: 'Users', path: '/users' },
  { key: 'logs', label: 'System Logs', path: '/system-logs' },
  { key: 'complete-report', label: 'Complete Report', path: '/complete-report' },
]

/** Pages a non-admin user sees when their permissions have never been customised. */
export const DEFAULT_USER_PAGES = ['dashboard', 'buyers', 'campaigns', 'vendors', 'portal-expenses', 'queues', 'reviews', 'staff', 'attendance', 'incentives', 'complete-report']

/** Pages that only make sense while auth is enabled — hidden entirely when AUTH_ENABLED=false. */
export const AUTH_ONLY_PAGES = ['users', 'logs']

/** Whether a user may see a given page. Admins (and the auth-off mode) see everything. */
export function userCanAccess(user: AuthUser | null, key: string): boolean {
  if (!user) return false
  if (user.role === 'admin') return true
  const perms = user.permissions ?? DEFAULT_USER_PAGES
  return perms.includes(key)
}
