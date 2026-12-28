import type {
  AccessPreset,
  Buyer,
  Destination,
  CallRecord,
  Campaign,
  CampaignSource,
  CompleteReport,
  Paginated,
  RecordFilters,
  Summary,
  TopBuyer,
  TopCampaign,
  TopSource,
  TrendPoint,
  AttendanceStaff,
  AttendanceRoster,
  AttendanceDay,
  LeaveDay,
  AttendanceBreaks,
  AttendanceOnBreak,
  AttendanceExceptions,
  AuthUser,
  EnrollInfo,
  EnrollLink,
  ManagedUser,
  AuditPage,
  AuditFilters,
  PortalExpense,
  CatalogueResult,
  StaffStatus,
  Department,
  StaffMember,
  StaffAttendancePage,
  StaffAttendanceRow,
  StaffLeave,
  StaffSalary,
  StaffSalaryHold,
  Incentive,
  IncentiveStatus,
  PnlDayRecord,
  PnlMonth,
  PnlTyped,
  QueueAssignment,
  QueueBoard,
  QueueCode,
  ReviewDepartment,
  ReviewEntry,
  ReviewKind,
  TopPerformerState,
  AnnualReviewSheet,
  Vendor,
  VendorLedger,
  VendorPayment,
  Role,
} from '../types'

const BASE = '/api'

function qs(params: object): string {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') sp.append(k, String(v))
  }
  const s = sp.toString()
  return s ? `?${s}` : ''
}

// When a request unexpectedly returns 401 (session expired mid-use), the AuthProvider
// registers a handler here to clear its state so the route guards redirect to /login.
// Auth-flow endpoints opt out via the `silent401` flag so they can surface 401s themselves.
let onUnauthorized: (() => void) | null = null
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn
}

// Live updates (lib/live.ts) hook in here without this module importing them.
//  - captureReads() runs a loader and is told every GET it starts, synchronously — which is
//    how useAsync learns what a query reads, and so which change counters to watch.
//  - The write listener hears when a write starts and settles, so a page doesn't re-read
//    underneath a save that is still on its way, and polls the moment one lands.
let readListener: ((path: string) => void) | null = null
export function captureReads<T>(fn: () => T, onRead: (path: string) => void): T {
  const outer = readListener
  readListener = onRead
  try { return fn() } finally { readListener = outer }
}

let writeListener: ((phase: 'start' | 'end', ok: boolean) => void) | null = null
export function setWriteListener(fn: typeof writeListener) {
  writeListener = fn
}

async function request<T>(path: string, options?: RequestInit & { silent401?: boolean }): Promise<T> {
  const { silent401, ...init } = options ?? {}
  const write = (init.method ?? 'GET') !== 'GET'
  if (write) writeListener?.('start', false)
  else readListener?.(path)
  let res: Response
  try {
    res = await fetch(`${BASE}${path}`, {
      credentials: 'include', // send the httpOnly session cookie
      headers: { 'Content-Type': 'application/json' },
      ...init,
    })
  } catch (err) {
    if (write) writeListener?.('end', false)
    throw err
  }
  if (write) writeListener?.('end', res.ok)
  if (!res.ok) {
    if (res.status === 401 && !silent401) onUnauthorized?.()
    let message = `Request failed (${res.status})`
    try {
      const body = await res.json()
      if (body?.error) message = body.error
    } catch {
      /* ignore */
    }
    // The status rides along for the callers that must tell "gone" from "not allowed".
    throw Object.assign(new Error(message), { status: res.status })
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

export interface DateRange {
  from?: string
  to?: string
}

/** GET /changes — see ChangeSnapshot. */
export interface ChangeSnapshot {
  /** False when the server can't count changes yet (migration 033): re-read on a timer. */
  tracking: boolean
  /** Area → how many writes it has seen. Only compared, never interpreted. */
  versions: Record<string, number>
  /** A fingerprint of the check-in bot's recent rows; null when its tables are missing. */
  bot: string | null
}

export const api = {
  // Live updates. Silent on a 401: an expired session must not throw somebody out of a
  // half-typed sheet from a background poll — their next real request will say so.
  changes: () =>
    request<ChangeSnapshot>('/changes', { silent401: true }),

  // Analytics
  summary: (range: DateRange) =>
    request<Summary>(`/analytics/summary${qs(range)}`),
  trends: (range: DateRange & { granularity: 'day' | '4day' | 'week' | 'month' | 'year' }) =>
    request<TrendPoint[]>(`/analytics/trends${qs(range)}`),
  topBuyers: (params: DateRange & { limit?: number; metric?: string }) =>
    request<TopBuyer[]>(`/analytics/top-buyers${qs(params)}`),
  topCampaigns: (params: DateRange & { limit?: number }) =>
    request<TopCampaign[]>(`/analytics/top-campaigns${qs(params)}`),
  topSources: (params: DateRange & { limit?: number }) =>
    request<TopSource[]>(`/analytics/top-sources${qs(params)}`),
  completeReport: (range?: DateRange) =>
    request<CompleteReport>(`/analytics/complete-report${qs(range ?? {})}`),

  // Buyers
  buyers: (search?: string, range?: DateRange) =>
    request<Buyer[]>(`/buyers${qs({ search, ...range })}`),
  createBuyer: (data: Partial<Buyer>) =>
    request<Buyer>('/buyers', { method: 'POST', body: JSON.stringify(data) }),
  /** `merge` folds a buyer already holding the new code into this one (see lib/buyers). */
  updateBuyer: (id: number, data: Partial<Buyer> & { merge?: boolean }) =>
    request<Buyer>(`/buyers/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteBuyer: (id: number) =>
    request<{ deleted: boolean }>(`/buyers/${id}`, { method: 'DELETE' }),

  // Campaigns
  campaigns: (search?: string, range?: DateRange) =>
    request<Campaign[]>(`/campaigns${qs({ search, ...range })}`),
  campaignSources: (id: number) =>
    request<CampaignSource[]>(`/campaigns/${id}/sources`),
  createCampaign: (data: Partial<Campaign>) =>
    request<Campaign>('/campaigns', { method: 'POST', body: JSON.stringify(data) }),
  updateCampaign: (id: number, data: Partial<Campaign>) =>
    request<Campaign>(`/campaigns/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCampaign: (id: number) =>
    request<{ deleted: boolean }>(`/campaigns/${id}`, { method: 'DELETE' }),

  // Destinations
  destinations: (search?: string) => request<Destination[]>(`/destinations${qs({ search })}`),
  createDestination: (data: Partial<Destination>) =>
    request<Destination>('/destinations', { method: 'POST', body: JSON.stringify(data) }),
  updateDestination: (id: number, data: Partial<Destination>) =>
    request<Destination>(`/destinations/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteDestination: (id: number) =>
    request<{ deleted: boolean }>(`/destinations/${id}`, { method: 'DELETE' }),

  // Records
  records: (filters: RecordFilters) =>
    request<Paginated<CallRecord>>(`/records${qs(filters as Record<string, unknown>)}`),
  createRecord: (data: Record<string, unknown>) =>
    request<CallRecord>('/records', { method: 'POST', body: JSON.stringify(data) }),
  updateRecord: (id: number, data: Record<string, unknown>) =>
    request<CallRecord>(`/records/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteRecord: (id: number) =>
    request<{ deleted: boolean }>(`/records/${id}`, { method: 'DELETE' }),

  // Download URLs
  recordsExportUrl: (filters: RecordFilters) =>
    `${BASE}/records/export${qs(filters as Record<string, unknown>)}`,
  reportUrl: (range: DateRange) => `${BASE}/analytics/report${qs(range)}`,

  // Attendance
  attendanceStaff: () =>
    request<AttendanceStaff[]>('/attendance/staff'),
  attendanceRoster: (date?: string) =>
    request<AttendanceRoster>(`/attendance/roster${qs({ date })}`),
  attendanceLive: () =>
    request<AttendanceDay[]>('/attendance/live'),
  attendanceOnBreak: () =>
    request<AttendanceOnBreak[]>('/attendance/on-break'),
  attendanceDays: (params: { from?: string; to?: string; user_id?: string }) =>
    request<{ timezone: string; breakAllowanceMin: number; rows: AttendanceDay[]; leave_days: LeaveDay[] }>(`/attendance/days${qs(params)}`),
  attendanceSummary: (params: { from?: string; to?: string }) =>
    request<{ user_id: string; staff_name: string | null; days_present: number; days_complete: number; total_hours: number; first_day: string; last_day: string }[]>(`/attendance/summary${qs(params)}`),
  attendanceBreaks: (userId: string, date: string) =>
    request<AttendanceBreaks>(`/attendance/breaks${qs({ user_id: userId, date })}`),
  attendanceExceptions: (type: 'missing_logout' | 'over_break' | 'late' | 'late_return', from?: string, to?: string) =>
    request<AttendanceExceptions>(`/attendance/exceptions${qs({ type, from, to })}`),

  // Auth
  authStatus: () =>
    request<{ auth_enabled: boolean }>('/auth/status', { silent401: true }),
  me: () =>
    request<{ user: AuthUser }>('/auth/me', { silent401: true }),
  login: (identifier: string) =>
    request<{ mfa_required: boolean }>('/auth/login', {
      method: 'POST', body: JSON.stringify({ identifier }), silent401: true,
    }),
  verifyTotp: (code: string) =>
    request<{ user: AuthUser }>('/auth/verify-totp', {
      method: 'POST', body: JSON.stringify({ code }), silent401: true,
    }),
  enrollStart: (token: string) =>
    request<EnrollInfo>('/auth/enroll/start', {
      method: 'POST', body: JSON.stringify({ token }), silent401: true,
    }),
  enrollConfirm: (token: string, code: string) =>
    request<{ user: AuthUser }>('/auth/enroll/confirm', {
      method: 'POST', body: JSON.stringify({ token, code }), silent401: true,
    }),
  logout: () =>
    request<void>('/auth/logout', { method: 'POST', silent401: true }),

  // Audit (admin)
  auditLogs: (filters: AuditFilters) =>
    request<AuditPage>(`/audit-logs${qs(filters as Record<string, unknown>)}`),
  auditActions: () =>
    request<string[]>('/audit-logs/actions'),
  auditExportUrl: (filters: AuditFilters) =>
    `${BASE}/audit-logs/export${qs(filters as Record<string, unknown>)}`,
  deleteAuditLog: (id: number) =>
    request<{ deleted: boolean }>(`/audit-logs/${id}`, { method: 'DELETE' }),
  clearAuditLogs: (filters: AuditFilters) =>
    request<{ deleted: number }>(`/audit-logs${qs(filters as Record<string, unknown>)}`, { method: 'DELETE' }),

  // Users (admin)
  users: () =>
    request<ManagedUser[]>('/admin/users'),
  // An account needs at least one of `email` / `username`. Passing `staff_id` picks someone
  // off the Staff roster: their name comes across and a username is derived from it unless
  // one is given. Either way the response carries the one-time enrolment link.
  // `preset_id` attaches the account to a named access preset, which then supplies its pages
  // live. An explicit `permissions` list instead gives the account its own; admins ignore both.
  createUser: (data: {
    email?: string
    name?: string
    username?: string
    staff_id?: number
    preset_id?: number
    role: Role
    permissions?: string[]
  }) =>
    request<ManagedUser & { enroll: EnrollLink }>('/admin/users', {
      method: 'POST', body: JSON.stringify(data),
    }),
  // `email: ''` clears the address (allowed as long as a username remains). `preset_id`
  // attaches to a preset, `preset_id: null` detaches; sending `permissions` also detaches.
  updateUser: (id: number, data: { name?: string; email?: string; username?: string; role?: Role; permissions?: string[]; preset_id?: number | null; is_active?: boolean }) =>
    request<ManagedUser>(`/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  resetUserTotp: (id: number) =>
    request<{ reset: boolean; enroll: EnrollLink }>(`/admin/users/${id}/reset-totp`, { method: 'POST' }),
  // A new link for an account still pending setup. Refused (409) once they have enrolled, so
  // it can't wipe a working authenticator the way resetUserTotp does.
  refreshEnrollLink: (id: number) =>
    request<{ enroll: EnrollLink }>(`/admin/users/${id}/enroll-link`, { method: 'POST' }),
  // New links for every active account still pending setup; the links sent before stop working.
  refreshPendingEnrollLinks: () =>
    request<{ links: (Pick<ManagedUser, 'id' | 'email' | 'name' | 'username'> & { enroll: EnrollLink })[] }>(
      '/admin/users/enroll-links', { method: 'POST' },
    ),
  deleteUser: (id: number) =>
    request<{ deleted: boolean }>(`/admin/users/${id}`, { method: 'DELETE' }),

  // Access presets (admin) — named page bundles the Add-user form applies.
  accessPresets: () =>
    request<AccessPreset[]>('/admin/access-presets'),
  createAccessPreset: (data: { name: string; pages: string[] }) =>
    request<AccessPreset>('/admin/access-presets', { method: 'POST', body: JSON.stringify(data) }),
  updateAccessPreset: (id: number, data: { name?: string; pages?: string[] }) =>
    request<AccessPreset>(`/admin/access-presets/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteAccessPreset: (id: number) =>
    request<{ deleted: boolean }>(`/admin/access-presets/${id}`, { method: 'DELETE' }),

  // Portal expenses (monthly provider expenses)
  portalExpenses: (month: string) =>
    request<PortalExpense[]>(`/portal-expenses${qs({ month })}`),
  createPortalExpense: (data: Partial<PortalExpense>) =>
    request<PortalExpense>('/portal-expenses', { method: 'POST', body: JSON.stringify(data) }),
  updatePortalExpense: (id: number, data: Partial<PortalExpense>) =>
    request<PortalExpense>(`/portal-expenses/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deletePortalExpense: (id: number) =>
    request<{ deleted: boolean }>(`/portal-expenses/${id}`, { method: 'DELETE' }),

  // Staff — the one roster the Queues, Review and Staff pages all pick names from.
  staff: () =>
    request<StaffMember[]>('/staff'),
  // Create takes a list, so a roster can be seeded from a pasted "Anna, Ben, Camp Team" in
  // one call; `departmentIds` files everyone it touches under those departments.
  createStaff: (names: string[], departmentIds?: number[]) =>
    request<CatalogueResult<StaffMember>>('/staff', {
      method: 'POST', body: JSON.stringify({ names, department_ids: departmentIds ?? [] }),
    }),
  // `department_ids` is the complete set the person should end up in, not an addition.
  // The expected hours are "HH:MM"; send null to clear a schedule, omit to leave it alone.
  updateStaff: (id: number, data: {
    name?: string
    department_ids?: number[]
    status?: StaffStatus
    expected_login?: string | null
    expected_logout?: string | null
    sort_order?: number
  }) =>
    request<StaffMember>(`/staff/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  // Cascades: their Queues record, departments, attendance, leaves and salary rows go too.
  // Reviews keep the name they were written with.
  deleteStaff: (id: number) =>
    request<{ deleted: boolean }>(`/staff/${id}`, { method: 'DELETE' }),

  // Departments — the catalogue shared by the Staff bands and the Review bands.
  departments: () =>
    request<Department[]>('/departments'),
  createDepartment: (name: string) =>
    request<Department>('/departments', { method: 'POST', body: JSON.stringify({ name }) }),
  renameDepartment: (id: number, name: string) =>
    request<Department>(`/departments/${id}`, { method: 'PUT', body: JSON.stringify({ name }) }),
  deleteDepartment: (id: number) =>
    request<{ deleted: boolean }>(`/departments/${id}`, { method: 'DELETE' }),

  // Staff attendance — fetched and hand-keyed days merged. Only rows with an id (the
  // hand-keyed ones) can be written; a fetched day has none and is read-only by design.
  staffAttendance: (params: { from: string; to: string; staff_id?: number }) =>
    request<StaffAttendancePage>(`/staff-attendance${qs(params)}`),
  createStaffAttendance: (data: {
    staff_id: number
    work_date: string
    login_at?: string | null
    logout_at?: string | null
    /** null = no break of its own: a bot-recorded day then shows the bot's total. */
    break_min?: number | null
    status?: string
    note?: string
  }) =>
    request<StaffAttendanceRow>('/staff-attendance', { method: 'POST', body: JSON.stringify(data) }),
  updateStaffAttendance: (id: number, data: Partial<{
    login_at: string | null
    logout_at: string | null
    /** null clears the break back to the bot's total; leaving it out keeps what is stored. */
    break_min: number | null
    status: string
    note: string
  }>) =>
    request<StaffAttendanceRow>(`/staff-attendance/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteStaffAttendance: (id: number) =>
    request<{ deleted: boolean }>(`/staff-attendance/${id}`, { method: 'DELETE' }),

  // Leaves sheet.
  staffLeaves: (range: { from: string; to: string }) =>
    request<StaffLeave[]>(`/staff-leaves${qs(range)}`),
  createStaffLeave: (data: Partial<StaffLeave>) =>
    request<StaffLeave>('/staff-leaves', { method: 'POST', body: JSON.stringify(data) }),
  updateStaffLeave: (id: number, data: Partial<StaffLeave>) =>
    request<StaffLeave>(`/staff-leaves/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteStaffLeave: (id: number) =>
    request<{ deleted: boolean }>(`/staff-leaves/${id}`, { method: 'DELETE' }),

  // Salary sheet — one row per person per month, so creating twice updates.
  staffSalaries: (month: string) =>
    request<StaffSalary[]>(`/staff-salaries${qs({ month })}`),
  createStaffSalary: (data: Partial<StaffSalary> & { month: string }) =>
    request<StaffSalary>('/staff-salaries', { method: 'POST', body: JSON.stringify(data) }),
  updateStaffSalary: (id: number, data: Partial<StaffSalary>) =>
    request<StaffSalary>(`/staff-salaries/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteStaffSalary: (id: number) =>
    request<{ deleted: boolean }>(`/staff-salaries/${id}`, { method: 'DELETE' }),

  // Salary Hold — a running log, not month-scoped: every row is returned, newest month
  // first, so a hold stays visible across months until it's resolved.
  staffSalaryHolds: () =>
    request<StaffSalaryHold[]>('/staff-salary-holds'),
  createStaffSalaryHold: (data: Partial<StaffSalaryHold> & { staff_id: number; month: string }) =>
    request<StaffSalaryHold>('/staff-salary-holds', { method: 'POST', body: JSON.stringify(data) }),
  updateStaffSalaryHold: (id: number, data: Partial<StaffSalaryHold>) =>
    request<StaffSalaryHold>(`/staff-salary-holds/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteStaffSalaryHold: (id: number) =>
    request<{ deleted: boolean }>(`/staff-salary-holds/${id}`, { method: 'DELETE' }),

  // Monthly Incentives — one row per person per incentive.
  incentives: (month: string) =>
    request<Incentive[]>(`/incentives${qs({ month })}`),
  /** One row for each person in staff_ids, all with the same amount — answers the rows made. */
  createIncentives: (data: { month: string; staff_ids: number[]; amount: number; status?: IncentiveStatus }) =>
    request<Incentive[]>('/incentives', { method: 'POST', body: JSON.stringify(data) }),
  updateIncentive: (id: number, data: { staff_id?: number; amount?: number; status?: IncentiveStatus }) =>
    request<Incentive>(`/incentives/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteIncentive: (id: number) =>
    request<{ deleted: boolean }>(`/incentives/${id}`, { method: 'DELETE' }),
  /** Give `to` the people and amounts `from` has, every one Pending. Answers `to`'s rows. */
  copyIncentives: (from: string, to: string) =>
    request<Incentive[]>('/incentives/copy', { method: 'POST', body: JSON.stringify({ from, to }) }),

  // P&L Sheet — the month day by day. Only the figures sent change; null clears what was
  // typed, so the day goes back to the figure worked out from AHT Daily Billing.
  pnl: (month: string) =>
    request<PnlMonth>(`/pnl${qs({ month })}`),
  savePnlDay: (day: string, data: Partial<PnlTyped>) =>
    request<PnlDayRecord>(`/pnl/${day}`, { method: 'PUT', body: JSON.stringify(data) }),

  // Queues — the per-person records. `day` (YYYY-MM-DD) narrows to the records keyed in
  // on one day; omit it for the whole sheet.
  queues: (board: QueueBoard, day?: string) =>
    request<QueueAssignment[]>(`/queues${qs({ board, day })}`),
  // Creating for a person who already has a record ON THIS BOARD updates that record
  // instead, so a sheet can never hold two rows for one name. The same person may still
  // hold a row on the other sheet.
  createQueueAssignment: (data: { board: QueueBoard; person_id: number; code_ids: number[] }) =>
    request<QueueAssignment>('/queues', { method: 'POST', body: JSON.stringify(data) }),
  // `code_ids` is ORDER-SENSITIVE — it is the order the chips end up in, so dragging one
  // and ticking one are the same call.
  updateQueueAssignment: (id: number, data: { person_id?: number; code_ids?: number[] }) =>
    request<QueueAssignment>(`/queues/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteQueueAssignment: (id: number) =>
    request<{ deleted: boolean }>(`/queues/${id}`, { method: 'DELETE' }),

  // Queues — the Queues catalogue, same list-on-create ("BHS, BOP, Q04").
  queueCodes: () =>
    request<QueueCode[]>('/queue-codes'),
  createQueueCodes: (codes: string[]) =>
    request<CatalogueResult<QueueCode>>('/queue-codes', { method: 'POST', body: JSON.stringify({ codes }) }),
  updateQueueCode: (id: number, code: string) =>
    request<QueueCode>(`/queue-codes/${id}`, { method: 'PUT', body: JSON.stringify({ code }) }),
  // Cascades: deleting a queue removes it from every record that included it.
  deleteQueueCode: (id: number) =>
    request<{ deleted: boolean }>(`/queue-codes/${id}`, { method: 'DELETE' }),

  // Reviews — the department scorecard for ONE month. `month` is the month being
  // reviewed (a September review judges August), and it is required on every call.
  reviewDepartments: (month: string) =>
    request<ReviewDepartment[]>(`/review-departments${qs({ month })}`),
  createReviewDepartment: (data: Partial<ReviewDepartment> & { month: string }) =>
    request<ReviewDepartment>('/review-departments', { method: 'POST', body: JSON.stringify(data) }),
  updateReviewDepartment: (id: number, data: Partial<ReviewDepartment> & { month: string }) =>
    request<ReviewDepartment>(`/review-departments/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  // Entries keep their rows and resurface under "No department".
  deleteReviewDepartment: (id: number) =>
    request<{ deleted: boolean }>(`/review-departments/${id}`, { method: 'DELETE' }),

  // Reviews — the Performance / Behaviour rows, both scoped to the month reviewed.
  reviewEntries: (kind: ReviewKind, month: string) =>
    request<ReviewEntry[]>(`/review-entries${qs({ kind, month })}`),
  /**
   * Every month's rows of one kind, in one request — for the Annual Reviews tab, which
   * scores six or twelve months at once and would otherwise ask month by month. The rows
   * carry their own `month`, so the caller groups them.
   */
  reviewEntriesAllMonths: (kind: ReviewKind) =>
    request<ReviewEntry[]>(`/review-entries${qs({ kind })}`),
  createReviewEntry: (data: Partial<ReviewEntry> & { month: string }) =>
    request<ReviewEntry>('/review-entries', { method: 'POST', body: JSON.stringify(data) }),
  updateReviewEntry: (id: number, data: Partial<ReviewEntry>) =>
    request<ReviewEntry>(`/review-entries/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteReviewEntry: (id: number) =>
    request<{ deleted: boolean }>(`/review-entries/${id}`, { method: 'DELETE' }),

  // Top Performer — the Review page's incentive tab. One state per month; saving sends the
  // whole month (settings + every tick), so every browser reads the same thing back.
  topPerformer: (month: string) =>
    request<TopPerformerState>(`/top-performer${qs({ month })}`),
  // `base` is the month as this browser last read it: the server then applies only what
  // changed since, on top of whatever other managers saved meanwhile, and answers the merge.
  saveTopPerformer: (
    month: string,
    state: Pick<TopPerformerState, 'settings' | 'ticks'>,
    base?: Pick<TopPerformerState, 'settings' | 'ticks'>,
  ) =>
    request<TopPerformerState>(`/top-performer${qs({ month })}`, { method: 'PUT', body: JSON.stringify({ ...state, base }) }),
  /**
   * Every month from `from` to `to` inclusive, oldest first — one entry per month whether
   * anybody has touched it or not. The Annual Reviews tab scores a whole window against
   * the ticks each of its months was given, and asking one month at a time would be twelve
   * round-trips before the first figure appeared.
   */
  topPerformerRange: (from: string, to: string) =>
    request<TopPerformerState[]>(`/top-performer/range${qs({ from, to })}`),

  // Annual Reviews — the Review page's roll-up tab. The figures are accumulated in the
  // browser from the monthly sheets; these three carry only the cells typed over them,
  // plus the version history Reset reads.
  annualReview: (span: string, month: string) =>
    request<AnnualReviewSheet>(`/annual-reviews${qs({ span, month })}`),
  // `base`: as saveTopPerformer — the sheet as last read, so the server merges, not replaces.
  saveAnnualReview: (
    span: string,
    month: string,
    sheet: Pick<AnnualReviewSheet, 'overrides' | 'extra_rows'> & { settings: { min_months?: number } },
    base?: Pick<AnnualReviewSheet, 'overrides' | 'extra_rows'> & { settings: { min_months?: number } },
  ) =>
    request<AnnualReviewSheet>(`/annual-reviews${qs({ span, month })}`, { method: 'PUT', body: JSON.stringify({ ...sheet, base }) }),
  /** Back to the most recent version more than 24 hours old; 409 when there is none. */
  resetAnnualReview: (span: string, month: string) =>
    request<AnnualReviewSheet>(`/annual-reviews/reset${qs({ span, month })}`, { method: 'POST' }),

  // Vendors (traffic-source payment sheets)
  vendors: () =>
    request<Vendor[]>('/vendors'),
  createVendor: (name: string) =>
    request<Vendor>('/vendors', { method: 'POST', body: JSON.stringify({ name }) }),
  // Upsert the vendor's opening advance by name (works for discovered vendors too).
  saveVendorMeta: (data: { name: string; opening_advance?: number }) =>
    request<Vendor>('/vendors', { method: 'PUT', body: JSON.stringify(data) }),
  deleteVendor: (id: number) =>
    request<{ deleted: boolean }>(`/vendors/${id}`, { method: 'DELETE' }),

  // The ledger endpoint returns an envelope (rows + the balance carried into the range).
  // An older deployed API answers with a bare array — treat that as a zero carry-forward
  // rather than crashing the page.
  vendorPayments: async (vendor: string, range: DateRange): Promise<VendorLedger> => {
    const res = await request<VendorLedger | VendorPayment[]>(`/vendor-payments${qs({ vendor, ...range })}`)
    return Array.isArray(res)
      ? { rows: res, opening_advance: 0, prior_net: 0, initial_advance: 0 }
      : res
  },
  // Only the amount is writable — Converted Lead and Price come from the campaign records.
  // Posting twice for the same vendor and day SETS the amount rather than adding a row.
  createVendorPayment: (data: { vendor: string; entry_date: string; amount_paid: number }) =>
    request<{ id: number; vendor: string; entry_date: string; amount_paid: number }>(
      '/vendor-payments', { method: 'POST', body: JSON.stringify(data) },
    ),
  updateVendorPayment: (id: number, data: { entry_date?: string; amount_paid?: number }) =>
    request<{ id: number; vendor: string; entry_date: string; amount_paid: number }>(
      `/vendor-payments/${id}`, { method: 'PUT', body: JSON.stringify(data) },
    ),
  deleteVendorPayment: (id: number) =>
    request<{ deleted: boolean }>(`/vendor-payments/${id}`, { method: 'DELETE' }),
}

// Format a UTC timestamp to org timezone display
export function fmtAttendanceTime(isoStr: string | null): string {
  if (!isoStr) return '—'
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(isoStr))
}