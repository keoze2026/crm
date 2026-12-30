// Pure helpers behind the P&L Calendar page — kept out of the component so they can be tested.
//
// P&L everywhere on that page is the dashboard's traffic-spend basis: revenue billed to
// buyers less what the traffic sources cost, per day. Every amount is rounded to the cent
// once, where it is made, so a revenue − cost subtraction never prints 0.30000000000000004.

import type { PnlDayRecord } from '../types'

const DAY_MS = 86_400_000

/** ISO day → whole days since the Unix epoch, in UTC (so DST never shifts a day). */
function epochDay(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS)
}

/** 0 for Monday … 6 for Sunday. 1970-01-01 was a Thursday, so (n + 3) mod 7 is 0 on a Monday. */
export function weekdayIndex(iso: string): number {
  return (((epochDay(iso) + 3) % 7) + 7) % 7
}

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

const cents = (v: number) => Math.round(v * 100) / 100

/** A "YYYY-MM" month moved by `delta` months, in UTC parts: addMonths('2026-01', -1) is '2025-12'. */
export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7)
}

/**
 * The month a date range is mostly in: the one holding the most of the range's days, the
 * earliest on a tie. 10–30 Mar is March; 20 Mar – 15 Apr is April (15 days to 12);
 * 17 Mar – 15 Apr is March (15 each); 1 Jan – 31 Mar is January (31, 28, 31).
 */
export function rangeMonth(from: string, to: string): string {
  if (!from || !to || from > to) return (to || from).slice(0, 7)
  let best = from.slice(0, 7)
  let bestDays = 0
  for (let m = best; m <= to.slice(0, 7); m = addMonths(m, 1)) {
    const b = monthBounds(m)
    const start = from > b.from ? from : b.from
    const end = to < b.to ? to : b.to
    // Both ends sit in month m, so the day numbers give the count.
    const days = Number(end.slice(8)) - Number(start.slice(8)) + 1
    if (days > bestDays) {
      best = m
      bestDays = days
    }
  }
  return best
}

/** The first and last ISO day of a "YYYY-MM" month. */
export function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` }
}

/**
 * The month as calendar weeks, Monday first: seven cells a week, each an ISO day of the
 * month or null where the week runs into the month either side. Four to six weeks.
 */
export function monthWeeks(month: string): (string | null)[][] {
  const { from, to } = monthBounds(month)
  const days = Number(to.slice(8))
  const cells: (string | null)[] = [
    ...Array<null>(weekdayIndex(from)).fill(null),
    ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`),
  ]
  while (cells.length % 7 !== 0) cells.push(null)
  const weeks: (string | null)[][] = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}

/**
 * A day's P&L as a calendar tile prints it: signed, cents kept, no "$" — "+12,427.50",
 * "−1,220.50", "0.00". The minus is a real minus sign.
 */
export function pnlLabel(v: number): string {
  const c = cents(v)
  const body = Math.abs(c).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return c > 0 ? `+${body}` : c < 0 ? `−${body}` : body
}

/** The same with the dollar sign, for figures and readouts: "+$12,427.50", "−$1,220.50", "$0.00". */
export function pnlMoney(v: number): string {
  const label = pnlLabel(v)
  return /^[+−]/.test(label) ? `${label[0]}$${label.slice(1)}` : `$${label}`
}

/**
 * The short form for a tile too narrow for the full figure or a chart axis: "+12.4K",
 * "−823", "+1.2M", and whole from 100 up ("−166K") so it stays six characters at most.
 * Whatever prints it also offers the exact amount (a tooltip or the day panel).
 */
export function pnlShort(v: number): string {
  const c = cents(v)
  const sign = c > 0 ? '+' : c < 0 ? '−' : ''
  const a = Math.abs(c)
  if (a < 999.5) return `${sign}${Math.round(a)}`
  const [div, unit] = a >= 999_500 ? [1_000_000, 'M'] : [1000, 'K']
  const n = a / div
  return `${sign}${n >= 99.95 ? Math.round(n) : n.toFixed(1).replace(/\.0$/, '')}${unit}`
}

/** One billed day: what was billed, what the traffic cost, and the calls behind it. */
export interface PnlDay {
  day: string
  revenue: number
  cost: number
  pnl: number
  counted: number
  answered: number
  missed: number
  /** The P&L is a figure typed on the P&L Sheet, not revenue − cost from the billing records. */
  typed?: boolean
  /** The P&L Sheet's Case In and Case Out for the day, where the day comes from the sheet. */
  caseIn?: number | null
  caseOut?: number | null
}

/** Trend points (one per day with records) as P&L days, keyed by ISO day. */
export function pnlDays(points: { period: string; revenue: number; cost: number; counted: number; answered?: number; missed?: number }[]): Map<string, PnlDay> {
  return new Map(points.map((p) => [p.period, {
    day: p.period,
    revenue: p.revenue,
    cost: p.cost,
    pnl: cents(p.revenue - p.cost),
    counted: p.counted,
    answered: p.answered ?? 0,
    missed: p.missed ?? 0,
  }]))
}

/** Margin as a % of revenue, null with nothing billed. */
/**
 * The calendar's days, taken whole from the P&L Sheet: a day's P&L is the sheet's PPM and
 * its leads the sheet's Case Out — each the figure typed there where there is one, else the
 * one the sheet works out from the billing records. Nothing is read from anywhere else, so
 * the calendar and the sheet agree day for day and the month's total is the sheet's TOTAL.
 *
 * A day with no PPM on the sheet has no P&L to show and gets no tile figure, even when a
 * count was typed for it. Revenue and cost are not the sheet's to give and stay zero.
 */
export function pnlSheetDays(sheet: PnlDayRecord[]): Map<string, PnlDay> {
  const out = new Map<string, PnlDay>()
  for (const { day, auto, manual } of sheet) {
    const ppm = manual?.ppm ?? auto?.ppm ?? null
    if (ppm === null) continue
    const caseIn = manual?.case_in ?? auto?.case_in ?? null
    const caseOut = manual?.case_out ?? auto?.case_out ?? null
    const typed = manual?.ppm != null && manual.ppm !== (auto?.ppm ?? null)
    out.set(day, {
      day, revenue: 0, cost: 0, pnl: cents(ppm), counted: caseOut ?? 0, answered: 0, missed: 0,
      caseIn, caseOut, ...(typed ? { typed } : {}),
    })
  }
  return out
}

// ── The year: one tile per month ──────────────────────────────────────────────

/** A month of the year view: what its days on the P&L Sheet add up to. */
export interface PnlMonthTile {
  /** "YYYY-MM". */
  month: string
  /** The month's P&L: its days' PPM added up. */
  pnl: number
  /** Its leads: the days' Case Out added up. */
  counted: number
  /** Days with a P&L on the sheet; 0 for a month with nothing on it. */
  days: number
}

/**
 * The twelve months of a year, each added up from its days on the P&L Sheet — the same
 * days, and so the same totals, as the month's own calendar. A month the sheet sent
 * nothing for is still listed, with no days.
 */
export function pnlYearMonths(year: number, sheets: { month: string; days: PnlDayRecord[] }[]): PnlMonthTile[] {
  const byMonth = new Map(sheets.map((s) => [s.month, s.days]))
  return Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, '0')}`
    const stats = pnlStats([...pnlSheetDays(byMonth.get(month) ?? []).values()])
    return { month, pnl: stats.total, counted: stats.counted, days: stats.billedDays }
  })
}

/**
 * The year in four figures: its total, the average month, and the best and the worst month.
 * Only months that have figures count — an empty month is not a month that made nothing.
 */
export function pnlYearStats(months: PnlMonthTile[]) {
  const live = months.filter((m) => m.days > 0)
  const total = cents(live.reduce((s, m) => s + m.pnl, 0))
  let best: PnlMonthTile | null = null
  let worst: PnlMonthTile | null = null
  for (const m of live) {
    if (!best || m.pnl > best.pnl) best = m
    if (!worst || m.pnl < worst.pnl) worst = m
  }
  return {
    total,
    months: live.length,
    days: live.reduce((s, m) => s + m.days, 0),
    average: live.length ? cents(total / live.length) : null,
    best,
    worst,
    upMonths: live.filter((m) => m.pnl > 0).length,
    downMonths: live.filter((m) => m.pnl < 0).length,
  }
}

export const marginPct = (pnl: number, revenue: number): number | null => (revenue !== 0 ? (pnl / revenue) * 100 : null)

/** A ratio per counted lead, null without leads. */
export const perLead = (v: number, counted: number): number | null => (counted > 0 ? v / counted : null)

/**
 * Everything the page says about a run of billed days: the money, the calls, how the days
 * split up and down, the best and worst day, profit factor and the winning / losing runs.
 * A run counts billed days only (a day with nothing billed neither breaks nor extends it);
 * a day that closed exactly flat ends a run.
 */
export function pnlStats(days: PnlDay[]) {
  const sorted = [...days].sort((a, b) => (a.day < b.day ? -1 : 1))
  const sum = (f: (d: PnlDay) => number) => sorted.reduce((s, d) => s + f(d), 0)
  const total = cents(sum((d) => d.pnl))
  const revenue = cents(sum((d) => d.revenue))
  const cost = cents(sum((d) => d.cost))
  const grossProfit = cents(sum((d) => Math.max(0, d.pnl)))
  const grossLoss = cents(sum((d) => Math.max(0, -d.pnl)))

  let best: PnlDay | null = null
  let worst: PnlDay | null = null
  let longestUp = 0
  let longestDown = 0
  let run: { dir: 'up' | 'down' | null; length: number } = { dir: null, length: 0 }
  for (const d of sorted) {
    if (!best || d.pnl > best.pnl) best = d
    if (!worst || d.pnl < worst.pnl) worst = d
    const dir = d.pnl > 0 ? 'up' : d.pnl < 0 ? 'down' : null
    run = dir && dir === run.dir ? { dir, length: run.length + 1 } : { dir, length: dir ? 1 : 0 }
    if (run.dir === 'up') longestUp = Math.max(longestUp, run.length)
    if (run.dir === 'down') longestDown = Math.max(longestDown, run.length)
  }

  const upDays = sorted.filter((d) => d.pnl > 0).length
  const downDays = sorted.filter((d) => d.pnl < 0).length
  return {
    total,
    revenue,
    cost,
    counted: sum((d) => d.counted),
    answered: sum((d) => d.answered),
    missed: sum((d) => d.missed),
    billedDays: sorted.length,
    average: sorted.length ? cents(total / sorted.length) : null,
    best,
    worst,
    upDays,
    downDays,
    flatDays: sorted.length - upDays - downDays,
    /** % of billed days that made money. */
    winRate: sorted.length ? (upDays / sorted.length) * 100 : null,
    grossProfit,
    grossLoss,
    /** What the profitable days made for every dollar the losing days lost; null without a loss. */
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : null,
    longestUp,
    longestDown,
    /** The run the last billed day belongs to. */
    current: run,
  }
}

export type PnlStats = ReturnType<typeof pnlStats>

/** A calendar week's own total: its P&L and how many of its days were billed. */
export function weekTotal(week: (string | null)[], byDay: Map<string, PnlDay>): { pnl: number; billed: number } {
  const days = week.flatMap((iso) => (iso && byDay.has(iso) ? [byDay.get(iso)!] : []))
  return { pnl: cents(days.reduce((s, d) => s + d.pnl, 0)), billed: days.length }
}

/** Monday to Sunday: how many of each weekday were billed, their total and average P&L, how many made money. */
export function weekdayStats(days: PnlDay[]): { label: string; billed: number; total: number; average: number | null; up: number }[] {
  return WEEKDAYS.map((label, i) => {
    const these = days.filter((d) => weekdayIndex(d.day) === i)
    const total = cents(these.reduce((s, d) => s + d.pnl, 0))
    return { label, billed: these.length, total, average: these.length ? cents(total / these.length) : null, up: these.filter((d) => d.pnl > 0).length }
  })
}

/**
 * The window a month is compared with. A finished month is compared with the whole month
 * before it; the month in progress only with the same days of the month before (1–17 May
 * against 1–17 June), so half a month is never set against a whole one.
 */
export function comparisonWindow(month: string, today: string): { from: string; to: string; partial: boolean } {
  const prev = addMonths(month, -1)
  const pb = monthBounds(prev)
  if (today.slice(0, 7) !== month) return { ...pb, partial: false }
  const day = Math.min(Number(today.slice(8)), Number(pb.to.slice(8)))
  return { from: pb.from, to: `${prev}-${String(day).padStart(2, '0')}`, partial: true }
}

/**
 * The month day by day up to today (the whole month once it is over; nothing for a month
 * still to come): each day's P&L, 0 where nothing was billed, and the running total.
 */
export function runningTotals(month: string, byDay: Map<string, PnlDay>, today: string): { day: number; iso: string; pnl: number; total: number; billed: boolean }[] {
  const { to } = monthBounds(month)
  const out: { day: number; iso: string; pnl: number; total: number; billed: boolean }[] = []
  let total = 0
  for (let n = 1; n <= Number(to.slice(8)); n++) {
    const iso = `${month}-${String(n).padStart(2, '0')}`
    if (iso > today) break
    const p = byDay.get(iso)
    total = cents(total + (p?.pnl ?? 0))
    out.push({ day: n, iso, pnl: p?.pnl ?? 0, total, billed: !!p })
  }
  return out
}

/**
 * The day the page opens a month on: the last billed day up to today, else today if it is
 * in the month, else the month's first day.
 */
export function defaultDay(month: string, byDay: Map<string, PnlDay>, today: string): string {
  const billed = [...byDay.keys()].filter((d) => d.startsWith(month) && d <= today).sort()
  if (billed.length) return billed[billed.length - 1]
  return today.startsWith(month) ? today : `${month}-01`
}
