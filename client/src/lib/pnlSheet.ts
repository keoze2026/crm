/**
 * The P&L Sheet: the month's profit and loss, a line per day —
 *
 *   DATE · CASE IN · CASE OUT · D COUNT · PPM
 *
 * The columns and the stored field names carry the team's own headings, from the Excel
 * sheet this replaces:
 *
 *   Case In   case_in   leads the traffic sources sent — their final count for the day
 *   Case Out  case_out  leads billed to clients — their final count for the day
 *   D Count   —         the difference, Case out − Case in
 *                       (worked out here, never typed or stored)
 *   PPM       ppm       the day's profit: client billing − traffic source cost
 *
 * Every figure has two possible origins. The server works one out from the AHT Daily
 * Billing records wherever a day has any (`auto`), and holds whatever somebody typed
 * (`manual`) — for a day from before the records were kept, or over an automatic figure
 * that needed correcting. A typed figure always shows in place of the automatic one, and
 * clearing it brings the automatic one back.
 *
 * Pure data; no React.
 */
import type { PnlDayRecord, PnlFigures, PnlTyped } from '../types'

export type PnlField = keyof PnlFigures

/** The three figures a day may be typed, in sheet order. */
export const PNL_FIELDS: PnlField[] = ['case_in', 'case_out', 'ppm']

/** What the sheet calls each figure. */
export const PNL_LABELS: Record<PnlField, string> = { case_in: 'Case In', case_out: 'Case Out', ppm: 'PPM' }

const cents = (n: number) => Math.round(n * 100) / 100

/** One figure of one day as the sheet shows it. */
export interface PnlCell {
  /** What the sheet shows: the typed figure, else the automatic one, else nothing. */
  value: number | null
  /** The figure worked out from AHT Daily Billing; null on a day with no calls recorded. */
  auto: number | null
  /** True when the figure shown was typed. */
  typed: boolean
  /** True when it was typed over an automatic figure it differs from. */
  overrides: boolean
}

/** Where a day's figures come from. */
export type PnlSource = 'empty' | 'auto' | 'typed' | 'corrected'

export interface PnlRow {
  /** YYYY-MM-DD. */
  day: string
  /** Saturday or Sunday. */
  weekend: boolean
  cells: Record<PnlField, PnlCell>
  /** D Count: Case out − Case in; null until both are known. */
  dCount: number | null
  source: PnlSource
}

/** One figure, from the day's automatic and typed sets. */
export function pnlCell(field: PnlField, auto: PnlFigures | null, manual: PnlTyped | null): PnlCell {
  const a = auto ? auto[field] : null
  const m = manual ? manual[field] : null
  return { value: m ?? a, auto: a, typed: m !== null, overrides: m !== null && a !== null && m !== a }
}

/** Saturday or Sunday, read in UTC so a viewer's timezone never moves the day. */
export function isWeekend(day: string): boolean {
  const [y, m, d] = day.split('-').map(Number)
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return weekday === 0 || weekday === 6
}

/** Every ISO day of a "YYYY-MM" month, in order. */
export function monthDays(month: string): string[] {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return Array.from({ length: last }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
}

/**
 * The month as sheet rows: one for every calendar day, weekends included, with whatever the
 * server holds for it. A day the server sent nothing for is an empty row, ready to be typed
 * into. Saturday and Sunday are listed and counted like any other day — the Dashboard's P&L
 * calendar does the same — and the sheet only prints them in a quieter tone.
 */
export function pnlRows(month: string, records: PnlDayRecord[]): PnlRow[] {
  const byDay = new Map(records.map((r) => [r.day, r]))
  return monthDays(month).map((day) => {
    const record = byDay.get(day)
    const auto = record?.auto ?? null
    const manual = record?.manual ?? null
    const cells = Object.fromEntries(PNL_FIELDS.map((f) => [f, pnlCell(f, auto, manual)])) as Record<PnlField, PnlCell>
    const inn = cells.case_in.value
    const out = cells.case_out.value
    const all = PNL_FIELDS.map((f) => cells[f])
    const source: PnlSource = all.every((c) => c.value === null) ? 'empty'
      : all.some((c) => c.overrides) ? 'corrected'
      : all.some((c) => c.typed) ? 'typed'
      : 'auto'
    return { day, weekend: isWeekend(day), cells, dCount: inn !== null && out !== null ? out - inn : null, source }
  })
}

// ── A printed period ──────────────────────────────────────────────────────────

/** Every "YYYY-MM" month a from–to range of ISO days touches, in order; none if it runs backwards. */
export function monthsInRange(from: string, to: string): string[] {
  const out: string[] = []
  if (from > to) return out
  let [y, m] = from.split('-').map(Number)
  const last = to.slice(0, 7)
  for (;;) {
    const month = `${y}-${String(m).padStart(2, '0')}`
    out.push(month)
    if (month >= last) return out
    m += 1
    if (m > 12) { m = 1; y += 1 }
  }
}

/**
 * The rows a printed copy of a period lists: the days from `from` to `to` that have a
 * figure, in order, out of whatever the server holds for the months the period touches.
 * A day with nothing on it is left off the page — it adds nothing to a total.
 */
export function pnlRangeRows(from: string, to: string, records: PnlDayRecord[]): PnlRow[] {
  return monthsInRange(from, to)
    .flatMap((month) => pnlRows(month, records))
    .filter((r) => r.day >= from && r.day <= to && r.source !== 'empty')
}

export interface PnlTotals {
  caseIn: number
  caseOut: number
  /** The rows' D Counts added up: Case out − Case in over the days that have both. */
  dCount: number
  ppm: number
  /** Days with any figure. */
  days: number
}

/** The TOTAL band. PPM is rounded back to whole cents once, after adding. */
export function pnlTotals(rows: PnlRow[]): PnlTotals {
  const t = rows.reduce(
    (a, r) => ({
      caseIn: a.caseIn + (r.cells.case_in.value ?? 0),
      caseOut: a.caseOut + (r.cells.case_out.value ?? 0),
      dCount: a.dCount + (r.dCount ?? 0),
      ppm: a.ppm + (r.cells.ppm.value ?? 0),
      days: a.days + (r.source === 'empty' ? 0 : 1),
    }),
    { caseIn: 0, caseOut: 0, dCount: 0, ppm: 0, days: 0 },
  )
  return { ...t, ppm: cents(t.ppm) }
}

// ── Year to date ──────────────────────────────────────────────────────────────

/** Year to date: 1 January of `today`'s year through `today`, both ISO days. */
export function yearToDate(today: string): { from: string; to: string } {
  return { from: `${today.slice(0, 4)}-01-01`, to: today }
}

/** One month of a longer period on the sheet: its days and what they add up to. */
export interface PnlMonthGroup {
  /** "YYYY-MM". */
  month: string
  rows: PnlRow[]
  totals: PnlTotals
}

/**
 * A period as the sheet lists it, month by month. A month that has any figure is listed in
 * full — every day of it inside the period, empty ones too, so a missing day can be typed
 * in. A month with nothing on it at all is left out: a year to date that starts before the
 * records do would otherwise open on months of empty lines.
 */
export function pnlPeriodMonths(from: string, to: string, records: PnlDayRecord[]): PnlMonthGroup[] {
  return monthsInRange(from, to)
    .map((month) => {
      const rows = pnlRows(month, records).filter((r) => r.day >= from && r.day <= to)
      return { month, rows, totals: pnlTotals(rows) }
    })
    .filter((group) => group.totals.days > 0)
}

// ── What is typed into a cell ─────────────────────────────────────────────────

const countFmt = new Intl.NumberFormat('en-US')
const moneyFmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/**
 * A figure as its cell holds it, written the way the team's sheet writes it: "1,995",
 * "$14,991.00", "-$476.50", and "" for none. Whatever this writes, {@link parseField} reads
 * back as the same number, so a cell that was only clicked into never counts as changed.
 */
export function cellText(field: PnlField, value: number | null): string {
  if (value === null) return ''
  if (field !== 'ppm') return countFmt.format(value)
  const amount = cents(value)
  return `${amount < 0 ? '-' : ''}$${moneyFmt.format(Math.abs(amount))}`
}

/**
 * What a typed count means: "1995", "1,995", " 63 " → the number; blank → null (nothing
 * typed); anything else → undefined, so the cell can refuse it rather than save 0.
 */
export function parseCount(text: string): number | null | undefined {
  const clean = text.replace(/[,\s]/g, '')
  if (clean === '') return null
  if (!/^\d{1,9}$/.test(clean)) return undefined
  return Number(clean)
}

/**
 * What a typed profit means: "14991", "$14,991.00", "-476.5", "−476.50" → dollars, rounded to
 * the cent, negative for a day that lost money; blank → null; anything else → undefined.
 */
export function parsePpm(text: string): number | null | undefined {
  const clean = text.replace(/[$,\s]/g, '').replace(/^−/, '-')
  if (clean === '') return null
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(clean)) return undefined
  const n = Number(clean)
  return Number.isFinite(n) ? cents(n) : undefined
}

export const parseField = (field: PnlField, text: string) => (field === 'ppm' ? parsePpm(text) : parseCount(text))

/**
 * What typing `text` into a cell asks of the server:
 *
 *   'invalid'  it cannot be read as a figure — nothing is saved
 *   'none'     it is what the sheet already shows
 *   'clear'    drop what was typed, so the automatic figure (or nothing) shows again —
 *              the cell was emptied, or the automatic figure itself was typed back in
 *   a number   store it as the day's typed figure
 */
export function cellChange(field: PnlField, cell: PnlCell, text: string): 'invalid' | 'none' | 'clear' | number {
  const typed = parseField(field, text)
  if (typed === undefined) return 'invalid'
  if (typed === null) return cell.typed ? 'clear' : 'none'
  if (typed === cell.auto) return cell.typed ? 'clear' : 'none'
  return typed === cell.value ? 'none' : typed
}

// ── What the sheet prints ─────────────────────────────────────────────────────

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** A day as the team's sheet writes it: "02-Nov-26". */
export function dayLabel(day: string): string {
  const [y, m, d] = day.split('-')
  return `${d}-${MONTHS[Number(m) - 1]}-${y.slice(2)}`
}

/** "Mon" … "Sun". */
export function weekdayLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
}
