// Dashboard — management overview of leads, revenue, margin and the team's day.
//
// Built to the user's 17 Dec 2026 design: one dark sheet split by hairline rules, read top to
// bottom (the navigation bar above it is the app's own):
//
//   header            → title, the range written out with its length, "Updated", date pill
//   KPI strip         → Revenue · Expenses · Profit · Counted leads on a traffic-spend basis,
//                       each against the previous period of the same length
//   what changed      → one sentence, the per-lead figures side by side, then the lead mix;
//   P&L calendar      → beside it, the month day by day (revenue − traffic spend) with its own
//                       month arrows; a day opens that day on the whole page
//   revenue by buyer  → total billed and active buyers; once anything is billed, the daily
//                       revenue chart, the expense split and the top buyers
//   team today        → beside it, who clocked in by hour, on break, late and absent
//
// Palette: near-black page, one dark sheet, one blue accent, green only for profit and good
// news, red only for something bad. Figures are monospace.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import { DateRangeControl, type Range } from '../components/DateRange'
import { cx } from '../components/ui'
import { useAuth } from '../auth/AuthContext'
import { buildDayViews } from '../lib/attendanceDay'
import { bucketLabel, shareLabel, shareOf, unitEconomics, whatChanged } from '../lib/dashboard'
import { formatRangeLong, money, num, previousPeriod, rangeDays, todayRange } from '../lib/format'
import {
  addMonths, monthWeeks, pnlLabel, pnlMoney, pnlSheetDays, pnlShort, pnlStats, pnlYearMonths, pnlYearStats, rangeMonth, WEEKDAYS,
} from '../lib/pnlCalendar'
import { leaveIndex, ORG_TZ } from '../lib/staff'
import { buildTeam, clockLabel, initialsOf, lateLabel, TEAM_STATES, type TeamDepartment, type TeamPerson, type TeamState } from '../lib/teamToday'
import { clientRevenue, lastBilledDay } from '../lib/clientRevenue'
import { useAsync } from '../lib/useAsync'
import { useOrgToday } from '../lib/useOrgToday'
import type { AttendanceDay, Summary, TopBuyer } from '../types'

/** Whether a rising number is good news for this metric (expenses and cost are where it isn't). */
type Tone = 'up-good' | 'down-good'

// ─── Shared class strings ─────────────────────────────────────────────────────

/** Small caps label: KPI names, table headings, stat labels. */
const CAPS = 'font-figures text-[10px] font-medium uppercase tracking-[0.12em] text-slate-500'
const HAIRLINE = 'border-white/[0.06]'
const LINK = 'text-[13px] font-semibold text-blue-400 hover:text-blue-300 hover:underline'
/** What sits on the right of a section's title: its date, or a count. */
const ASIDE = 'text-xs text-slate-500'
/** One cell of the sheet. */
const CELL = 'min-w-0 px-5 py-6 sm:px-8 sm:py-7'

// ─── Formatting helpers ───────────────────────────────────────────────────────

/** % change with the same "no baseline → null" rule the API uses, to one decimal. */
function changePct(prev: number | null | undefined, curr: number | null | undefined): number | null {
  if (prev === undefined || prev === null || curr === undefined || curr === null) return null
  if (prev === 0) return curr === 0 ? 0 : null
  return Number((((curr - prev) / Math.abs(prev)) * 100).toFixed(1))
}

/** "previous 23 days" / "previous day" — the comparison window always matches the range. */
function previousLabel(days: number): string {
  return days <= 1 ? 'previous day' : `previous ${num(days)} days`
}

/** Money with a real minus sign, for outflows and losses. */
const signedMoney = (v: number) => `${v < 0 ? '−' : ''}${money(Math.abs(v))}`

const pctText = (v: number | null) => (v === null ? '—' : `${v.toFixed(1)}%`)

const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`

const timeLabel = (d: Date) =>
  d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })

/** "Mon, Dec 14" — the best / worst day, a tile's tooltip, a chart bar. */
const dayShort = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })

/** "December 2026". */
const monthTitle = (month: string) =>
  new Date(`${month}-01T00:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })

/** An ISO day moved by whole days, in UTC parts so it never drifts. */
function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Green for a gain, red for a loss, plain for nothing either way. */
const gainTone = (v: number) => (v > 0 ? 'text-emerald-400' : v < 0 ? 'text-red-400' : undefined)

// ─── Icons ────────────────────────────────────────────────────────────────────

const svg = (children: ReactNode, size = 14) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">
    {children}
  </svg>
)

const IconRefresh = () => svg(<><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></>)
const IconAlert = () => svg(<><circle cx="12" cy="12" r="10" /><path d="M12 8v5M12 16h.01" /></>, 16)

// ─── Small building blocks ────────────────────────────────────────────────────

function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-md bg-white/[0.06] motion-reduce:animate-none', className)} />
}

/**
 * "▼ 20.9%" — the glyph follows the raw sign, the colour follows whether that movement is
 * good for the metric. `fixed` always prints one decimal (tables); otherwise "21%" drops it.
 */
function DeltaPill({ value, tone, unit = '%', fixed }: { value: number | null | undefined; tone: Tone; unit?: string; fixed?: boolean }) {
  if (value === undefined || value === null) return <span className="font-figures text-[11px] text-slate-600">—</span>
  const good = value === 0 ? null : tone === 'up-good' ? value > 0 : value < 0
  const abs = Math.abs(value)
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 font-figures text-[10px] font-semibold tabular-nums',
        good === null ? 'bg-white/[0.06] text-slate-300' : good ? 'bg-emerald-500/15 text-emerald-400' : 'bg-red-500/15 text-red-400',
      )}
    >
      {value === 0 ? '±' : value > 0 ? '▲' : '▼'} {fixed ? abs.toFixed(1) : num(abs)}{unit}
    </span>
  )
}

/** A section's title, its definition on hover, and whatever sits on its right. */
function SectionHead({ title, info, aside }: { title: string; info?: string; aside?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <h2 className={cx('text-[15px] font-semibold text-slate-50', info && 'cursor-help')} title={info}>{title}</h2>
      {aside}
    </div>
  )
}

/** A small caps label over a figure, with an optional line under it. `dense` closes the gaps, same type. */
function Figure({ label, value, valueClass, foot, title, dense }: { label: string; value: ReactNode; valueClass?: string; foot?: string; title?: string; dense?: boolean }) {
  return (
    <div className="min-w-0">
      <div className={CAPS}>{label}</div>
      <div className={cx('truncate font-figures text-[15px] font-semibold tabular-nums', dense ? 'mt-1.5 leading-5' : 'mt-2', valueClass ?? 'text-slate-50')} title={title ?? (typeof value === 'string' ? value : undefined)}>{value}</div>
      {foot && <div className={cx('text-xs leading-snug text-slate-500', dense ? 'mt-0.5' : 'mt-1')}>{foot}</div>}
    </div>
  )
}

// ─── KPI strip ────────────────────────────────────────────────────────────────

/** Small caps label (its definition on hover), the figure in full, the change and the previous figure. */
function Kpi({ label, info, value, valueClass, delta, tone, prev, sub, loading }: {
  label: string
  info: string
  value: string
  valueClass?: string
  delta: number | null
  tone: Tone
  /** "prev. day $113,879.00". */
  prev: string
  sub?: ReactNode
  loading: boolean
}) {
  return (
    <div className="min-w-0">
      <div className={cx(CAPS, 'cursor-help text-[11px] text-slate-400')} title={info}>{label}</div>
      {loading ? (
        <>
          <Skeleton className="mt-3 h-8 w-40" />
          <Skeleton className="mt-3 h-4 w-48 max-w-full" />
        </>
      ) : (
        <>
          <div className={cx('mt-3 truncate font-figures text-[26px] font-semibold leading-none tracking-tight tabular-nums sm:text-[28px]', valueClass ?? 'text-slate-50')} title={value}>
            {value}
          </div>
          <div className="mt-3 flex min-w-0 items-center gap-2">
            <DeltaPill value={delta} tone={tone} />
            <span className="min-w-0 truncate font-figures text-[11px] text-slate-500" title={prev}>{prev}</span>
          </div>
          {sub && <div className="mt-2 truncate text-xs text-slate-500">{sub}</div>}
        </>
      )}
    </div>
  )
}

// ─── What changed + lead mix ──────────────────────────────────────────────────

interface ChangeRow {
  label: string
  curr: string
  prev: string
  delta: number | null
  tone: Tone
  unit?: string
  bad?: boolean
}

function WhatChanged({ sentence, rows, aside, prevHead, summary, loading }: {
  sentence: string
  rows: ChangeRow[]
  aside: string
  /** The previous column's heading: "Prev. day", "Prev. 7 days". */
  prevHead: string
  summary: Summary | null
  loading: boolean
}) {
  const s = summary
  const calls = s ? s.answered + s.missed : 0
  const mix: { label: string; value: string; bad?: boolean }[] = [
    { label: 'Calls', value: s ? num(calls) : '—' },
    { label: 'Answered', value: s ? num(s.answered) : '—' },
    { label: 'Missed', value: s ? num(s.missed) : '—', bad: !!s && s.missed > 0 },
    { label: 'Billable', value: s ? num(s.counted) : '—' },
    { label: 'Answer rate', value: s && calls > 0 ? `${s.answer_rate}%` : '—' },
  ]
  return (
    <>
      <SectionHead title="What changed" aside={<span className={ASIDE}>{aside}</span>} />
      {loading ? (
        <Skeleton className="mt-3 h-4 w-80 max-w-full" />
      ) : (
        <p className="mt-2 text-[13px] leading-relaxed text-slate-400">{sentence}</p>
      )}
      <div className="mt-4 overflow-x-auto">
        <table className="table-dash w-full min-w-[19rem] border-collapse text-left">
          <thead>
            <tr className={cx('border-b', HAIRLINE)}>
              <th scope="col" className={CAPS}>Metric</th>
              <th scope="col" className={cx(CAPS, 'text-right')}>This period</th>
              <th scope="col" className={cx(CAPS, 'text-right')}>{prevHead}</th>
              <th scope="col" className={cx(CAPS, 'text-right')}>Change</th>
            </tr>
          </thead>
          <tbody>
            {loading
              ? [0, 1, 2, 3].map((i) => (
                  <tr key={i}><td colSpan={4}><Skeleton className="h-5" /></td></tr>
                ))
              : rows.map((r) => (
                  <tr key={r.label} className={cx('border-b last:border-b-0', HAIRLINE)}>
                    <td className="text-[13px] text-slate-200">{r.label}</td>
                    <td className={cx('text-right font-figures text-[13px] tabular-nums', r.bad ? 'text-red-400' : 'text-slate-200')}>{r.curr}</td>
                    <td className="text-right font-figures text-[13px] tabular-nums text-slate-400">{r.prev}</td>
                    <td className="text-right"><DeltaPill value={r.delta} tone={r.tone} unit={r.unit} fixed /></td>
                  </tr>
                ))}
          </tbody>
        </table>
      </div>

      <h2 className="mt-8 text-[15px] font-semibold text-slate-50 cursor-help" title="Outcome of every call in the period. Billable is the counted leads buyers pay for.">
        Lead mix
      </h2>
      <div className="mt-4 grid grid-cols-3 gap-x-4 gap-y-5 sm:grid-cols-5">
        {mix.map((m) => (
          <div key={m.label} className="min-w-0">
            <div className={CAPS}>{m.label}</div>
            {loading ? (
              <Skeleton className="mt-2 h-5 w-12" />
            ) : (
              <div className={cx('mt-2 truncate font-figures text-[15px] font-semibold tabular-nums', m.bad ? 'text-red-400' : 'text-slate-50')}>{m.value}</div>
            )}
          </div>
        ))}
      </div>
    </>
  )
}

// ─── P&L calendar ─────────────────────────────────────────────────────────────

/**
 * P&L as a calendar, in the look of a trading P&L ledger. It opens on the year — a tile per
 * month — and a month picked there opens that month, a tile per day; green for a month or a
 * day that made money and red for one that lost it. Every figure on it is the P&L Sheet's
 * and nothing else is read: a day's P&L is the sheet's PPM and its leads the sheet's Case
 * Out — typed there, or worked out there from the billing records (which is the KPI strip's
 * basis, revenue − traffic spend) — so the calendar and the sheet agree day for day, a
 * month's total here is the sheet's TOTAL, and the year adds up those months. (The KPI
 * strip itself still reads only the billing records.)
 *
 * It works with the page's date range: it shows the month that holds most of the range (the
 * first such month on a tie) or that month's year, and every new range moves it there
 * again. The arrows page it in between. A tile prints the figure with its cents, or
 * "+12.4K" when the calendar is too narrow for that (the tooltip has the exact amounts).
 * Clicking a day sets the whole page to that day.
 */
function PnlCalendar({ range, today, picked, onPick }: {
  /** The page's date range: the calendar follows the month that holds most of it. */
  range: Range
  today: string
  /** The day the page is showing, when it shows exactly one. */
  picked: string | null
  onPick: (iso: string) => void
}) {
  // It opens on the year — twelve months at a glance — and a month picked there opens that
  // month's days. Both follow the page's range: every range chosen — even the same dates
  // again, which arrive as a new object — brings the calendar back to the range's month and
  // year after the arrows paged away, in whichever of the two views is showing.
  const [view, setView] = useState<'year' | 'month'>('year')
  const [month, setMonth] = useState(() => rangeMonth(range.from, range.to))
  const [year, setYear] = useState(() => Number(rangeMonth(range.from, range.to).slice(0, 4)))
  const [seenRange, setSeenRange] = useState(range)
  if (seenRange !== range) {
    setSeenRange(range)
    const ofRange = rangeMonth(range.from, range.to)
    setMonth(ofRange)
    setYear(Number(ofRange.slice(0, 4)))
  }

  return view === 'year' ? (
    <PnlYearView year={year} today={today} onYear={setYear} onMonth={(m) => { setMonth(m); setView('month') }} />
  ) : (
    <PnlMonthView
      month={month}
      today={today}
      picked={picked}
      onPick={onPick}
      onMonth={setMonth}
      onYear={() => { setYear(Number(month.slice(0, 4))); setView('year') }}
    />
  )
}

const CAL_NAV = 'inline-flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.08] text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent'

/** "Feb" / "February" for a "YYYY-MM". */
const monthWord = (month: string, form: 'short' | 'long') =>
  new Date(`${month}-01T00:00:00`).toLocaleDateString('en-US', { month: form })

/**
 * The year as a 4 by 3 grid, a tile per month: what the month's days on the P&L Sheet add
 * up to — the same days, so the same total, as the month's own calendar. Green for a month
 * that made money, red for one that lost it. Over the grid, the year in four figures: its
 * total, the average month, and the best and the worst month (months with nothing on them
 * do not count). The arrows step a year; clicking a month opens its days.
 */
function PnlYearView({ year, today, onYear, onMonth }: {
  year: number
  today: string
  onYear: (year: number) => void
  onMonth: (month: string) => void
}) {
  const thisMonth = today.slice(0, 7)
  const thisYear = Number(today.slice(0, 4))
  // The sheet answers a month at a time; months still to come have nothing to ask for.
  const sheets = useAsync(async () => {
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter((m) => m <= thisMonth)
    const answers = await Promise.all(months.map((m) => api.pnl(m)))
    return { year, months: answers.map((a) => ({ month: a.month, days: a.days })) }
  }, [year, thisMonth])
  // While another year loads, the answer on hand is the old year's: show none of it.
  const loaded = sheets.data?.year === year ? sheets.data.months : null
  const pending = loaded === null && !sheets.error
  const tiles = useMemo(() => pnlYearMonths(year, loaded ?? []), [year, loaded])
  const stats = useMemo(() => pnlYearStats(tiles), [tiles])

  return (
    <>
      <SectionHead
        title="P&L calendar"
        info="Each month's profit and leads, added up from the P&L Sheet. Click a month to open its days."
        aside={
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => onYear(year - 1)} className={CAL_NAV} aria-label="Previous year" title="Previous year">
              {svg(<path d="m15 18-6-6 6-6" />, 15)}
            </button>
            <span className="min-w-[4.5rem] text-center text-sm font-semibold text-slate-50" aria-live="polite">{year}</span>
            <button type="button" onClick={() => onYear(year + 1)} disabled={year >= thisYear} className={CAL_NAV} aria-label="Next year" title="Next year">
              {svg(<path d="m9 18 6-6-6-6" />, 15)}
            </button>
          </div>
        }
      />

      {/* The year in four figures. */}
      <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
        {pending ? (
          [0, 1, 2, 3].map((i) => <div key={i}><Skeleton className="h-3 w-20" /><Skeleton className="mt-2.5 h-5 w-28" /></div>)
        ) : (
          <>
            <Figure
              label="Total P&L"
              value={signedMoney(stats.total)}
              valueClass={gainTone(stats.total)}
              foot={stats.months ? `${plural(stats.months, 'month')} · ${num(stats.upMonths)} up${stats.downMonths ? ` · ${num(stats.downMonths)} down` : ''}` : 'No figures'}
            />
            <Figure label="Monthly average" value={stats.average === null ? '—' : signedMoney(stats.average)} />
            <Figure
              label="Best month"
              value={stats.best ? signedMoney(stats.best.pnl) : '—'}
              valueClass={stats.best ? gainTone(stats.best.pnl) : undefined}
              foot={stats.best ? monthWord(stats.best.month, 'long') : undefined}
            />
            <Figure
              label="Worst month"
              value={stats.worst ? signedMoney(stats.worst.pnl) : '—'}
              valueClass={stats.worst && stats.worst.pnl < 0 ? 'text-red-400' : undefined}
              foot={stats.worst ? monthWord(stats.worst.month, 'long') : undefined}
            />
          </>
        )}
      </div>

      {sheets.error && loaded === null ? (
        <p className="mt-6 text-[13px] text-slate-500">The year's figures aren't available right now.</p>
      ) : (
        <div className="@container mt-6">
          <div className="grid grid-cols-4 gap-1 @md:gap-1.5">
            {tiles.map((m) => {
              const future = m.month > thisMonth
              const current = m.month === thisMonth
              const has = !pending && m.days > 0
              const label = has
                ? `${monthTitle(m.month)}\nP&L ${pnlMoney(m.pnl)}\n${plural(m.counted, 'lead')} out · ${plural(m.days, 'day')}`
                : `${monthTitle(m.month)}${future || pending ? '' : ' · no figures'}`
              const fill = has
                ? m.pnl > 0 ? 'bg-emerald-500/15 text-emerald-400' : m.pnl < 0 ? 'bg-red-500/15 text-red-400' : 'bg-white/[0.05] text-slate-200'
                : 'bg-white/[0.025] text-slate-500'
              const border = current
                ? 'border-white'
                : has ? (m.pnl > 0 ? 'border-emerald-500/30' : m.pnl < 0 ? 'border-red-500/30' : 'border-white/[0.08]') : 'border-transparent'
              return (
                <button
                  key={m.month}
                  type="button"
                  disabled={future}
                  onClick={() => onMonth(m.month)}
                  title={future ? label : `${label}\nClick to open this month`}
                  aria-label={label.replace(/\n/g, ', ')}
                  className={cx(
                    'flex h-24 min-w-0 flex-col items-center justify-center gap-1.5 rounded-md border px-1 text-center transition-[filter] @md:h-[6.5rem]',
                    fill,
                    border,
                    future ? 'cursor-default opacity-60' : 'hover:brightness-125',
                    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500',
                  )}
                >
                  <span className="text-[11px] font-semibold leading-none text-slate-300">{monthWord(m.month, 'short')}</span>
                  {pending ? (
                    <span className="h-3 w-3/5 animate-pulse rounded bg-white/[0.06] motion-reduce:animate-none" aria-hidden />
                  ) : has ? (
                    <>
                      <span className="max-w-full truncate font-figures text-[12px] font-semibold leading-none tabular-nums @md:hidden">{pnlShort(m.pnl)}</span>
                      <span className="hidden max-w-full truncate font-figures font-semibold leading-none tabular-nums @md:inline @md:text-[12px] @xl:text-[13px]">{pnlLabel(m.pnl)}</span>
                      <span className="hidden max-w-full truncate text-[10px] leading-none text-slate-500 @md:inline">{plural(m.counted, 'lead')}</span>
                    </>
                  ) : !future ? (
                    <span className="font-figures text-[11px] leading-none text-slate-500" aria-hidden>—</span>
                  ) : null}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </>
  )
}

/**
 * One month of the calendar, a tile per day — opened from the year view, and back to it by
 * the year button beside the arrows.
 */
function PnlMonthView({ month, today, picked, onPick, onMonth, onYear }: {
  month: string
  today: string
  /** The day the page is showing, when it shows exactly one. */
  picked: string | null
  onPick: (iso: string) => void
  onMonth: (month: string) => void
  /** Back up to the year this month is in. */
  onYear: () => void
}) {
  const thisMonth = today.slice(0, 7)
  const setMonth = onMonth

  const sheet = useAsync(() => api.pnl(month), [month])
  // While another month loads, the answer on hand is the old month's: show none of it. A live
  // re-read of the same month keeps its tiles.
  const sheetDays = sheet.data?.month === month ? sheet.data.days : null
  const pending = sheetDays === null && !sheet.error
  const byDay = useMemo(() => pnlSheetDays(sheetDays ?? []), [sheetDays])
  const stats = useMemo(() => pnlStats([...byDay.values()]), [byDay])
  const weeks = useMemo(() => monthWeeks(month), [month])

  const navBtn = CAL_NAV
  const billed = stats.billedDays

  return (
    <>
      <SectionHead
        title="P&L calendar"
        info="Each day's profit and leads, straight from the P&L Sheet. Click a day to open it on the whole page."
        aside={
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onYear}
              title={`Back to ${month.slice(0, 4)}: all twelve months`}
              aria-label={`Back to the year ${month.slice(0, 4)}`}
              className="mr-1 inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.08] px-2 text-xs font-semibold text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              {svg(<><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>, 12)}
              {month.slice(0, 4)}
            </button>
            <button type="button" onClick={() => setMonth(addMonths(month, -1))} className={navBtn} aria-label="Previous month" title="Previous month">
              {svg(<path d="m15 18-6-6 6-6" />, 15)}
            </button>
            <span className="min-w-[8.5rem] text-center text-sm font-semibold text-slate-50" aria-live="polite">{monthTitle(month)}</span>
            <button type="button" onClick={() => setMonth(addMonths(month, 1))} disabled={month >= thisMonth} className={navBtn} aria-label="Next month" title="Next month">
              {svg(<path d="m9 18 6-6-6-6" />, 15)}
            </button>
          </div>
        }
      />

      {/* The month in four figures. */}
      <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
        {pending ? (
          [0, 1, 2, 3].map((i) => <div key={i}><Skeleton className="h-3 w-20" /><Skeleton className="mt-2.5 h-5 w-28" /></div>)
        ) : (
          <>
            <Figure
              label="Total P&L"
              value={signedMoney(stats.total)}
              valueClass={gainTone(stats.total)}
              foot={billed ? `${plural(billed, 'day')} · ${num(stats.upDays)} up${stats.downDays ? ` · ${num(stats.downDays)} down` : ''}` : 'No figures'}
            />
            <Figure label="Daily average" value={stats.average === null ? '—' : signedMoney(stats.average)} />
            <Figure
              label="Best day"
              value={stats.best ? signedMoney(stats.best.pnl) : '—'}
              valueClass={stats.best ? gainTone(stats.best.pnl) : undefined}
              foot={stats.best ? dayShort(stats.best.day) : undefined}
            />
            <Figure
              label="Worst day"
              value={stats.worst ? signedMoney(stats.worst.pnl) : '—'}
              valueClass={stats.worst && stats.worst.pnl < 0 ? 'text-red-400' : undefined}
              foot={stats.worst ? dayShort(stats.worst.day) : undefined}
            />
          </>
        )}
      </div>

      {sheet.error && sheetDays === null ? (
        <p className="mt-6 text-[13px] text-slate-500">The month's figures aren't available right now.</p>
      ) : (
        // A container: the tiles switch between the full figure and the short one by the
        // calendar's own width, not the window's.
        <div className="@container mt-6">
          {/* Weekdays take a full column; Saturday and Sunday, when little is billed, take half
              — once there is room for that, else all seven share the width. */}
          <div className="grid grid-cols-7 gap-1 @md:gap-1.5 @lg:grid-cols-[repeat(5,minmax(0,1fr))_repeat(2,minmax(0,0.5fr))]">
            {WEEKDAYS.map((d) => (
              <div key={d} className={cx(CAPS, 'pb-1 text-center')}>{d}</div>
            ))}
            {weeks.flat().map((iso, i) => {
              if (!iso) return <div key={`pad${i}`} aria-hidden />
              const weekend = i % 7 >= 5
              const future = iso > today
              const isToday = iso === today
              const isPicked = iso === picked
              const p = pending ? undefined : byDay.get(iso)
              // The sheet's own figures for the day: the profit, then the leads in and out.
              const hasOut = p?.caseOut != null
              const label = p
                ? [
                  dayShort(iso),
                  `P&L ${pnlMoney(p.pnl)}${p.typed ? ' · typed on the P&L Sheet' : ''}`,
                  [p.caseIn != null ? `${plural(p.caseIn, 'lead')} in` : null, hasOut ? `${plural(p.counted, 'lead')} out` : null].filter(Boolean).join(' · ') || null,
                ].filter(Boolean).join('\n')
                : `${dayShort(iso)}${future ? '' : ' · no figures'}`
              // The fill says up, down or nothing; the border says today (white) or the day
              // the page is on (blue), else it follows the fill.
              const fill = p
                ? p.pnl > 0 ? 'bg-emerald-500/15 text-emerald-400' : p.pnl < 0 ? 'bg-red-500/15 text-red-400' : 'bg-white/[0.05] text-slate-200'
                : weekend ? 'bg-slate-800/50 text-slate-500' : 'bg-white/[0.025] text-slate-500'
              const border = isToday
                ? 'border-white'
                : isPicked
                ? 'border-blue-500 ring-1 ring-blue-500'
                : p ? (p.pnl > 0 ? 'border-emerald-500/30' : p.pnl < 0 ? 'border-red-500/30' : 'border-white/[0.08]') : 'border-transparent'
              return (
                <button
                  key={iso}
                  type="button"
                  disabled={future}
                  onClick={() => onPick(iso)}
                  title={future ? label : `${label}\nClick to open this day`}
                  aria-label={label.replace(/\n/g, ', ')}
                  aria-pressed={isPicked}
                  className={cx(
                    'flex h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-md border px-0.5 text-center transition-[filter] @md:h-14',
                    fill,
                    border,
                    future ? 'cursor-default opacity-60' : 'hover:brightness-125',
                    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500',
                  )}
                >
                  <span className="font-figures text-[10px] leading-none text-slate-400">{Number(iso.slice(8))}</span>
                  {pending ? (
                    <span className="h-2.5 w-3/5 animate-pulse rounded bg-white/[0.06] motion-reduce:animate-none" aria-hidden />
                  ) : p ? (
                    weekend ? (
                      <span className="max-w-full truncate font-figures text-[10px] font-semibold leading-none tabular-nums @lg:text-[9px] @xl:text-[10px]">{pnlShort(p.pnl)}</span>
                    ) : (
                      <>
                        <span className="max-w-full truncate font-figures text-[11px] font-semibold leading-none tabular-nums @lg:hidden">{pnlShort(p.pnl)}</span>
                        <span className="hidden max-w-full truncate font-figures font-semibold leading-none tabular-nums @lg:inline @lg:text-[11px] @xl:text-[12px] @2xl:text-[13px]">{pnlLabel(p.pnl)}</span>
                        {hasOut && (
                          <span className="hidden max-w-full truncate text-[10px] leading-none text-slate-500 @md:inline">{plural(p.counted, 'lead')}</span>
                        )}
                      </>
                    )
                  ) : !weekend && !future ? (
                    <span className="font-figures text-[11px] leading-none text-slate-500" aria-hidden>—</span>
                  ) : null}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </>
  )
}

// ─── Revenue by buyer ─────────────────────────────────────────────────────────

interface RevenuePoint { period: string; revenue: number; label: string }

/**
 * Revenue per day (per week on a long range) as thin bars against the peak, rounded at the
 * top and square at the baseline. Every column is a hover target with the exact figure.
 */
function RevenueBars({ points, unit }: { points: RevenuePoint[]; unit: 'day' | 'week' }) {
  const max = Math.max(0, ...points.map((p) => p.revenue))
  const peak = points.find((p) => p.revenue === max)
  if (points.length < 2 || max <= 0) return null
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className={CAPS}>Revenue by {unit}</span>
        {peak && (
          <span className="text-[11px] text-slate-500">
            Peak <span className="font-figures text-slate-300">{money(max)}</span> · {peak.label}
          </span>
        )}
      </div>
      <div
        className="mt-3 flex h-24 items-end gap-[2px]"
        role="img"
        aria-label={`Revenue by ${unit}, ${points[0].label} to ${points[points.length - 1].label}; peak ${money(max)} on ${peak?.label}`}
      >
        {points.map((p) => (
          <div key={p.period} className="group flex h-full min-w-0 flex-1 items-end" title={`${p.label} · ${money(p.revenue)}`}>
            <div
              className={cx('w-full', p.revenue > 0 ? 'rounded-t-[3px] bg-blue-500/80 group-hover:bg-blue-400' : 'bg-white/[0.06]')}
              style={{ height: p.revenue > 0 ? `${Math.max(2, (p.revenue / max) * 100)}%` : 2 }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between gap-3 font-figures text-[10px] text-slate-500">
        <span>{points[0].label}</span>
        <span>{points[points.length - 1].label}</span>
      </div>
    </div>
  )
}

/**
 * Where the revenue went, on the traffic basis: traffic spend and the profit left over, or —
 * when spend ran past revenue — the part revenue covered and the loss.
 */
function ExpenseSplit({ revenue, cost }: { revenue: number; cost: number }) {
  const profit = revenue - cost
  const loss = profit < 0
  const whole = loss ? cost : revenue
  const parts = loss
    ? [
        { key: 'covered', label: 'Covered by revenue', value: revenue, swatch: 'bg-slate-500' },
        { key: 'loss', label: 'Spend past revenue', value: -profit, swatch: 'bg-red-500' },
      ]
    : [
        { key: 'traffic', label: 'Traffic spend', value: cost, swatch: 'bg-slate-500' },
        { key: 'profit', label: 'Profit', value: profit, swatch: 'bg-emerald-500' },
      ]
  return (
    <div>
      <span className={CAPS}>Where the revenue went</span>
      <div
        className="mt-3 flex h-2 gap-[2px] overflow-hidden rounded-full"
        role="img"
        aria-label={parts.map((p) => `${p.label} ${money(p.value)} (${shareLabel(shareOf(p.value, whole))})`).join(', ')}
      >
        {parts.filter((p) => p.value > 0).map((p) => (
          <div key={p.key} className={p.swatch} style={{ width: `${shareOf(p.value, whole)}%` }} title={`${p.label} · ${money(p.value)}`} />
        ))}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5">
        {parts.map((p) => (
          <span key={p.key} className="inline-flex items-center gap-1.5 text-xs text-slate-400">
            <span className={cx('h-2 w-2 rounded-sm', p.swatch)} aria-hidden />
            {p.label}
            <span className="font-figures text-slate-200">{money(p.value)}</span>
            <span className="font-figures text-slate-500">{shareLabel(shareOf(p.value, whole))}</span>
          </span>
        ))}
      </div>
    </div>
  )
}

function RevenueByBuyer({ summary, points, unit, buyers, rangeShort, canBuyers, loading }: {
  summary: Summary | null
  points: RevenuePoint[]
  unit: 'day' | 'week'
  buyers: TopBuyer[]
  rangeShort: string
  canBuyers: boolean
  loading: boolean
}) {
  const s = summary
  const billed = !!s && (s.revenue !== 0 || s.counted > 0)
  const top = buyers[0]
  return (
    <>
      <SectionHead title="Revenue by buyer" aside={<span className={ASIDE}>{rangeShort}</span>} />
      {loading || !s ? (
        <div className="mt-4 space-y-3">
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-10 w-1/2" />
        </div>
      ) : !billed ? (
        <>
          <p className="mt-3 text-[13px] leading-relaxed text-slate-400">
            No billing recorded for {rangeShort}. The daily revenue chart and expense split appear once leads are counted.
          </p>
          <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Figure label="Total billed" value={money(s.revenue)} />
            <Figure label="Active buyers" value={num(s.active_buyers)} />
          </div>
        </>
      ) : (
        <div className="mt-5 space-y-7">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Figure label="Total billed" value={money(s.revenue)} />
            <Figure label="Active buyers" value={num(s.active_buyers)} />
            {top && (
              <Figure label="Top buyer" value={top.code} title={top.name ?? top.code} foot={`${shareLabel(shareOf(top.revenue, s.revenue))} of billing`} />
            )}
          </div>
          <RevenueBars points={points} unit={unit} />
          <ExpenseSplit revenue={s.revenue} cost={s.cost} />
          {/* The ranking of buyers is Revenue by client, right below: every client, not five. */}
        </div>
      )}
      {canBuyers && (
        <div className="mt-6">
          <Link to="/buyers" className={LINK}>Open buyers →</Link>
        </div>
      )}
    </>
  )
}

// ─── Revenue by client ────────────────────────────────────────────────────────

/** How far back "the last billed day" is looked for when the range billed nothing. */
const CLIENT_LOOKBACK_DAYS = 31
/** Rows shown before "Show all", wherever the list isn't scrolling in its own box. */
const CLIENT_CAP = 8

/**
 * Every client's billing over the range — the AHT Daily Billing page's own records and
 * roll-up (lib/clientRevenue), so a figure here matches that page and the revenue above adds
 * up to the Dashboard's. A range that billed nothing shows the last billed day before it,
 * saying so, rather than an empty box. `fill`: Team today beside it sets the row's height,
 * and from lg up the list scrolls inside whatever room that leaves.
 */
function RevenueByClient({ range, rangeShort, fill, onPick }: {
  range: Range
  rangeShort: string
  fill: boolean
  onPick: (day: string) => void
}) {
  const recReq = useAsync(
    () => api.records({ from: range.from, to: range.to, type: 'buyer', page: 1, per_page: 9999 }),
    [range.from, range.to],
  )
  const current = useMemo(() => clientRevenue(recReq.data?.data ?? []), [recReq.data])
  const empty = !recReq.loading && !recReq.error && current.rows.length === 0
  // Nothing billed in the range: find the last day before it that was.
  const backReq = useAsync(
    () => (empty
      ? api.records({ from: addDays(range.from, -CLIENT_LOOKBACK_DAYS), to: addDays(range.from, -1), type: 'buyer', page: 1, per_page: 9999 })
      : Promise.resolve(null)),
    [empty, range.from],
  )
  const fallback = useMemo(() => {
    const recs = backReq.data?.data ?? []
    const day = lastBilledDay(recs)
    return day && day < range.from ? { day, ...clientRevenue(recs.filter((r) => r.record_date === day)) } : null
  }, [backReq.data, range.from])
  const [all, setAll] = useState(false)

  const view = empty ? fallback : current

  // Where the list scrolls in its own box (fill, from lg up), say so while more is below.
  const scroller = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)
  useEffect(() => {
    const el = scroller.current
    if (!el || !fill) return
    const check = () => setMore(getComputedStyle(el).position === 'absolute' && el.scrollHeight - el.scrollTop - el.clientHeight > 4)
    check()
    el.addEventListener('scroll', check, { passive: true })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check)
    ro?.observe(el)
    return () => { el.removeEventListener('scroll', check); ro?.disconnect() }
  }, [fill, view])
  const loading = recReq.loading || (empty && !fallback && backReq.loading)
  const day = empty ? fallback?.day ?? null : range.from === range.to ? range.from : null
  const max = view?.rows[0]?.totalBill ?? 0
  const capped = !all && (view?.rows.length ?? 0) > CLIENT_CAP
  const billingLink = <Link to={day ? `/daily-billing?day=${day}` : '/daily-billing'} className={LINK}>Open AHT Daily Billing →</Link>
  const aside = view && view.rows.length > 0
    ? `${plural(view.rows.length, 'client')} · ${empty && fallback ? dayShort(fallback.day) : rangeShort}`
    : rangeShort

  return (
    <>
      <SectionHead
        title="Revenue by client"
        info="Each client's billing, from the AHT Daily Billing sheet's records. Price is what the client was billed per lead on average (revenue ÷ leads), Leads the final count, Share its part of the revenue."
        aside={<span className={ASIDE}>{aside}</span>}
      />
      {loading ? (
        <div className="mt-4 space-y-2.5">
          <div className="grid grid-cols-3 gap-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9" />)}</div>
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-7" />)}
        </div>
      ) : recReq.error ? (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-[13px] text-slate-500">
          Client billing isn't available right now.
          <button type="button" onClick={recReq.reload} className={LINK}>Try again</button>
        </div>
      ) : !view || view.rows.length === 0 ? (
        <p className="mt-3 text-[13px] leading-relaxed text-slate-500">
          No client billing for {rangeShort}, nor in the month before it.
        </p>
      ) : (
        <>
          {empty && fallback && (
            <p className="mt-2 text-[13px] leading-relaxed text-slate-400">
              Nothing billed for {rangeShort} yet. Showing <span className="font-medium text-slate-200">{dayShort(fallback.day)}</span>, the last billed day.{' '}
              <button type="button" onClick={() => onPick(fallback.day)} className={LINK}>View that day</button>
            </p>
          )}
          <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3">
            <Figure dense label="Revenue" value={money(view.revenue)} />
            <Figure dense label="Leads billed" value={num(view.leads)} />
            <Figure dense label="Avg price" value={view.avgPrice === null ? '—' : money(view.avgPrice)} />
          </div>
          <div className={cx('mt-4', fill && 'lg:relative lg:min-h-[9rem] lg:flex-1')}>
            <div ref={scroller} className={cx('overflow-x-auto', fill && 'lg:absolute lg:inset-0 lg:overflow-y-auto')}>
              <table className="table-dash w-full min-w-[19rem] border-collapse text-left">
                <thead className={cx('bg-[#0a0e17]', fill && 'lg:sticky lg:top-0 lg:z-10')}>
                  <tr className={cx('border-b', HAIRLINE)}>
                    <th scope="col" className={cx(CAPS, 'w-7')}>#</th>
                    <th scope="col" className={CAPS}>Client</th>
                    <th scope="col" className={cx(CAPS, 'hidden text-right sm:table-cell')}>Price</th>
                    <th scope="col" className={cx(CAPS, 'text-right')}>Leads</th>
                    <th scope="col" className={cx(CAPS, 'text-right')}>Revenue</th>
                    <th scope="col" className={cx(CAPS, 'text-right')}>Share</th>
                  </tr>
                </thead>
                <tbody>
                  {view.rows.map((r, i) => (
                    <tr
                      key={r.key}
                      className={cx('border-b last:border-b-0', HAIRLINE, capped && i >= CLIENT_CAP && (fill ? 'max-lg:hidden' : 'hidden'))}
                    >
                      <td className="font-figures text-[11px] tabular-nums text-slate-500">{i + 1}</td>
                      <td className="max-w-[9rem] truncate text-[13px] font-semibold text-slate-100" title={r.code}>{r.code}</td>
                      <td className="hidden text-right font-figures text-[12px] tabular-nums text-slate-400 sm:table-cell">{money(r.rate)}</td>
                      <td className="text-right font-figures text-[12px] tabular-nums text-slate-300">{num(r.finalCount)}</td>
                      <td className="text-right font-figures text-[13px] font-semibold tabular-nums text-slate-50">{money(r.totalBill)}</td>
                      <td className="text-right">
                        <span className="inline-flex items-center justify-end gap-2">
                          <span className="hidden h-1.5 w-12 overflow-hidden rounded-full bg-white/[0.05] sm:block" aria-hidden>
                            <span className="block h-full rounded-full bg-blue-500" style={{ width: `${shareOf(r.totalBill, max)}%`, minWidth: r.totalBill > 0 ? 3 : 0 }} />
                          </span>
                          <span className="w-10 font-figures text-[11px] tabular-nums text-slate-400">{shareLabel(shareOf(r.totalBill, view.revenue))}</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-4">
            {view.rows.length > CLIENT_CAP ? (
              <button type="button" onClick={() => setAll((a) => !a)} className={cx(LINK, fill && 'lg:hidden')}>
                {all ? 'Show fewer' : `Show all ${num(view.rows.length)} clients`}
              </button>
            ) : <span className={cx(fill && 'lg:hidden')} />}
            {fill && (
              <span className={cx(ASIDE, 'hidden lg:inline', !more && 'invisible')} aria-hidden={!more}>
                Scroll the list for all {num(view.rows.length)} clients
              </span>
            )}
            {billingLink}
          </div>
        </>
      )}
      {(loading || recReq.error || !view || view.rows.length === 0) && <div className="mt-auto pt-4">{billingLink}</div>}
    </>
  )
}

// ─── Team today ───────────────────────────────────────────────────────────────

/**
 * Each state's avatar, bar and legend-dot colour, and its word. The avatars, the bar and the legend all
 * read this, so a colour means the same thing everywhere in the section.
 */
const TEAM_STYLE: Record<TeamState, { label: string; avatar: string; bar: string; dot: string }> = {
  in: { label: 'In', avatar: 'bg-emerald-500/25 text-emerald-200', bar: 'bg-emerald-500', dot: 'bg-emerald-500' },
  break: { label: 'On break', avatar: 'bg-amber-500/25 text-amber-200', bar: 'bg-amber-400', dot: 'bg-amber-400' },
  out: { label: 'Checked out', avatar: 'bg-emerald-500/[0.08] text-emerald-400/80', bar: 'bg-emerald-500/40', dot: 'bg-emerald-500/40' },
  due: { label: 'Due later', avatar: 'border border-dashed border-slate-500 text-slate-400', bar: 'bg-slate-500', dot: 'border border-dashed border-slate-400' },
  absent: { label: 'Absent', avatar: 'bg-red-500/20 text-red-200', bar: 'bg-red-500', dot: 'bg-red-500' },
  leave: { label: 'On leave', avatar: 'bg-white/[0.06] text-slate-500', bar: 'bg-slate-700', dot: 'bg-slate-600' },
}

/** The org's clock right now, in minutes since midnight. */
function orgNowMinutes(): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: ORG_TZ, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date())
  const part = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
  return (part('hour') % 24) * 60 + part('minute')
}

/** One person as a disc of initials, coloured by where they stand; a red ring for a late login. */
function TeamAvatar({ p }: { p: TeamPerson }) {
  const st = TEAM_STYLE[p.state]
  const bits = [p.name, st.label]
  if (p.login) bits.push(`in ${clockLabel(p.login)}${p.lateMin ? ` (${lateLabel(p.lateMin)} late)` : ''}`)
  if (p.logout) bits.push(`out ${clockLabel(p.logout)}`)
  if (p.state === 'due' && p.expectedLogin) bits.push(`starts ${clockLabel(p.expectedLogin)}`)
  const text = bits.join(' · ')
  return (
    <span
      role="img"
      aria-label={text}
      title={text}
      className={cx(
        'inline-flex size-[22px] shrink-0 cursor-default items-center justify-center rounded-full text-[10px] font-semibold tracking-wide',
        st.avatar,
        (p.lateMin ?? 0) > 0 && 'ring-[1.5px] ring-red-400/80',
      )}
    >
      {initialsOf(p.name)}
    </span>
  )
}

/** One department: its name and what needs a look, everybody in it, and how many are in. */
function TeamDepartmentRow({ d }: { d: TeamDepartment }) {
  const c = d.counts
  const pct = c.expected ? (c.clockedIn / c.expected) * 100 : 0
  const notes: { text: string; cls: string }[] = [
    { n: c.late, text: 'late', cls: 'text-red-400' },
    { n: c.break, text: 'on break', cls: 'text-amber-300' },
    { n: c.absent, text: 'absent', cls: 'text-red-400' },
    { n: c.due, text: 'due later', cls: 'text-slate-400' },
    { n: c.leave, text: 'on leave', cls: 'text-slate-500' },
  ].filter((x) => x.n > 0).map((x) => ({ text: `${num(x.n)} ${x.text}`, cls: x.cls }))
  const allIn = c.expected > 0 && c.clockedIn === c.expected
  return (
    <li className={cx('grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-t py-2 first:border-t-0 @md:grid-cols-[9.5rem_minmax(0,1fr)_auto]', HAIRLINE)}>
      <div className="min-w-0">
        <div className="truncate text-[13px] font-medium leading-[18px] text-slate-100" title={d.name}>{d.name}</div>
        <div className="mt-px text-[11px] leading-[14px]">
          {notes.length > 0
            ? notes.map((n, i) => (
                // The line may break at a separator, never inside "1 on break".
                <span key={n.text}>{i > 0 && <span className="text-slate-600"> · </span>}<span className={cx('whitespace-nowrap', n.cls)}>{n.text}</span></span>
              ))
            : allIn ? <span className="text-emerald-400">Everyone in</span> : <span className="text-slate-500">—</span>}
        </div>
      </div>
      <div className="col-span-2 row-start-2 flex flex-wrap gap-1 @md:col-span-1 @md:col-start-2 @md:row-start-1">
        {d.people.map((p) => <TeamAvatar key={p.id} p={p} />)}
      </div>
      <div className="col-start-2 row-start-1 flex flex-col items-end @md:col-start-3" title={`${num(c.clockedIn)} of ${num(c.expected)} expected clocked in`}>
        <span className="font-figures text-[13px] font-semibold tabular-nums text-slate-50">
          {num(c.clockedIn)}<span className="text-slate-500">/{num(c.expected)}</span>
        </span>
        <span className="mt-1 block h-1 w-11 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden>
          <span className={cx('block h-full rounded-full', allIn ? 'bg-emerald-500' : 'bg-emerald-500/70')} style={{ width: `${pct}%` }} />
        </span>
      </div>
    </li>
  )
}

/**
 * Who is in right now, overall and by department. Read off the Attendance page's own day —
 * the staff roster, the day's attendance sheet with its leave days, and the bot's roster for
 * who is on a break — so a figure here can't disagree with that page. Inactive staff aren't
 * expected; nobody is absent before their start time (they are due later).
 */
function TeamToday({ today, canStaff }: { today: string; canStaff: boolean }) {
  const staffReq = useAsync(() => api.staff(), [])
  const sheetReq = useAsync(() => api.staffAttendance({ from: today, to: today }), [today])
  const rosterReq = useAsync(() => api.attendanceRoster(today), [today])
  // The Staff page's department order; only its holders may read the catalogue, so anyone
  // else gets the bands by name.
  const deptReq = useAsync(() => (canStaff ? api.departments() : Promise.resolve(null)), [canStaff])

  // "Due later" is judged against the clock, so the clock has to move.
  const [nowMin, setNowMin] = useState(orgNowMinutes)
  useEffect(() => {
    const t = setInterval(() => setNowMin(orgNowMinutes()), 60_000)
    return () => clearInterval(t)
  }, [])

  const team = useMemo(() => {
    const people = staffReq.data ?? []
    // useAsync keeps the last answer while the next loads: use only what is for today.
    const sheet = sheetReq.data?.from === today ? sheetReq.data : null
    const leave = leaveIndex(sheet?.leave_days)
    const onLeave = new Set(people.filter((p) => leave.staff(p.id, today)).map((p) => p.id))
    const botByStaff = new Map<number, AttendanceDay>()
    for (const r of rosterReq.data?.date === today ? rosterReq.data.rows : []) {
      if (r.staff_id != null && r.bot_seen) botByStaff.set(r.staff_id, r)
    }
    const days = buildDayViews(people, sheet?.rows ?? [], botByStaff, onLeave, new Set())
    const order = [...(deptReq.data ?? [])].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id).map((d) => d.id)
    return buildTeam(days, (d) => Boolean(d.bot?.on_break), nowMin, order)
  }, [staffReq.data, sheetReq.data, rosterReq.data, deptReq.data, today, nowMin])

  const loading = staffReq.loading || sheetReq.loading
  const error = staffReq.error ?? sheetReq.error
  const c = team.counts
  const pct = c.expected > 0 ? Math.round((c.clockedIn / c.expected) * 100) : 0
  const late = team.people.filter((p) => (p.lateMin ?? 0) > 0).sort((a, b) => (b.lateMin ?? 0) - (a.lateMin ?? 0))
  const absent = team.people.filter((p) => p.state === 'absent')
  const onBreak = team.people.filter((p) => p.state === 'break')
  const names = (list: TeamPerson[], n = 3, extra?: (p: TeamPerson) => string) =>
    list.slice(0, n).map((p) => `${p.name}${extra ? ` ${extra(p)}` : ''}`).join(' · ') + (list.length > n ? ` · +${list.length - n} more` : '')
  // A footnote has one line: a lone name in full, several by first name (the full names are
  // in the avatars' tooltips and the Late list).
  const firstName = (p: TeamPerson) => p.name.trim().split(/\s+/)[0]
  const shortNames = (list: TeamPerson[], n = 2) =>
    list.length === 1 ? list[0].name : list.slice(0, n).map(firstName).join(' · ') + (list.length > n ? ` +${list.length - n}` : '')
  const bar = TEAM_STATES.map((s) => ({ s, n: c[s] })).filter((x) => x.n > 0)
  const attendanceLink = <Link to="/attendance" className={LINK}>Open attendance →</Link>
  const barTotal = bar.reduce((t, x) => t + x.n, 0)

  return (
    <>
      <SectionHead
        title="Team today"
        info={`Who is in today, read off the Attendance page's day sheet in the org's clock (${ORG_TZ}). Late is against each person's expected login on the Staff page. Inactive staff aren't expected; people on leave are excused; nobody counts absent before their start time.`}
        aside={!loading && !error && c.expected > 0 ? <span className={ASIDE}>{num(c.clockedIn)} of {num(c.expected)} clocked in · {pct}%</span> : undefined}
      />
      {loading ? (
        <div className="mt-4 space-y-2.5">
          <div className="grid grid-cols-2 gap-3 @xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-8" />)}</div>
          <Skeleton className="h-1.5" />
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}
        </div>
      ) : error ? (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-[13px] text-slate-500">
          Attendance isn't available right now.
          <button type="button" onClick={() => { staffReq.reload(); sheetReq.reload(); rosterReq.reload() }} className={LINK}>Try again</button>
        </div>
      ) : team.people.length === 0 ? (
        <p className="mt-3 text-[13px] text-slate-500">Nobody is on the staff roster yet.</p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-4 @xl:grid-cols-4">
            <Figure
              dense
              label="Clocked in"
              value={<>{num(c.clockedIn)}<span className="text-slate-500"> / {num(c.expected)}</span></>}
              title={`${num(c.clockedIn)} of ${num(c.expected)} expected`}
              valueClass={c.clockedIn > 0 ? 'text-emerald-400' : undefined}
              foot={`${num(c.in + c.break)} still in · ${num(c.out)} checked out`}
            />
            <Figure
              dense
              label="Late in"
              value={num(c.late)}
              valueClass={c.late > 0 ? 'text-red-400' : undefined}
              foot={late[0] ? `Worst ${lateLabel(late[0].lateMin ?? 0)} · ${firstName(late[0])}` : c.clockedIn > 0 ? 'Everyone on time' : 'Nobody in yet'}
            />
            <Figure
              dense
              label="On break"
              value={num(c.break)}
              valueClass={c.break > 0 ? 'text-amber-300' : undefined}
              foot={c.break > 0 ? shortNames(onBreak) : 'Nobody right now'}
            />
            <Figure
              dense
              label="Absent"
              value={num(c.absent)}
              valueClass={c.absent > 0 ? 'text-red-400' : undefined}
              foot={`${num(c.due)} due later · ${num(c.leave)} on leave`}
            />
          </div>

          {/* Everybody at once: at work, due, absent, on leave. */}
          <div
            className="mt-4 flex h-1.5 gap-0.5 overflow-hidden rounded-full"
            role="img"
            aria-label={bar.map((x) => `${x.n} ${TEAM_STYLE[x.s].label.toLowerCase()}`).join(', ')}
          >
            {bar.map((x) => (
              <div key={x.s} className={TEAM_STYLE[x.s].bar} style={{ width: `${(x.n / barTotal) * 100}%` }} title={`${num(x.n)} ${TEAM_STYLE[x.s].label.toLowerCase()}`} />
            ))}
          </div>

          <div className="mt-5 flex items-baseline justify-between gap-3">
            <span className={CAPS}>By department</span>
            <span className={CAPS}>In / expected</span>
          </div>
          <ul className="mt-0.5">
            {team.departments.map((d) => <TeamDepartmentRow key={d.id ?? 'none'} d={d} />)}
          </ul>

          {(late.length > 0 || absent.length > 0) && (
            <dl className={cx('mt-1 space-y-1 border-t pt-2 text-[12px]', HAIRLINE)}>
              {late.length > 0 && (
                <div className="flex gap-2.5">
                  <dt className="w-12 shrink-0 font-figures text-[11px] font-medium text-red-400">Late</dt>
                  <dd className="min-w-0 leading-4 text-slate-300">{names(late, 4, (p) => `+${lateLabel(p.lateMin ?? 0)}`)}</dd>
                </div>
              )}
              {absent.length > 0 && (
                <div className="flex gap-2.5">
                  <dt className="w-12 shrink-0 font-figures text-[11px] font-medium text-red-400">Absent</dt>
                  <dd className="min-w-0 leading-4 text-slate-300">{names(absent, 5)}</dd>
                </div>
              )}
            </dl>
          )}

          {/* What the colours mean, and the way to the full sheet. */}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-3">
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500">
              {TEAM_STATES.map((s) => (
                <span key={s} className="inline-flex items-center gap-1">
                  <span className={cx('size-1.5 rounded-full', TEAM_STYLE[s].dot)} aria-hidden />
                  {TEAM_STYLE[s].label}
                </span>
              ))}
              <span className="inline-flex items-center gap-1">
                <span className="size-1.5 rounded-full ring-1 ring-red-400/80" aria-hidden />
                Late in
              </span>
            </div>
            {attendanceLink}
          </div>
        </>
      )}
      {(loading || error || team.people.length === 0) && <div className="mt-auto pt-4">{attendanceLink}</div>}
    </>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function Dashboard() {
  const { canAccess } = useAuth()
  // Open on today, like every other date filter in the CRM; a wider window is an explicit choice.
  const [range, setRange] = useState<Range>(todayRange)

  const prev = useMemo(() => previousPeriod(range.from, range.to), [range.from, range.to])
  const days = rangeDays(range.from, range.to)
  const prevLabel = previousLabel(days)
  const prevShort = days <= 1 ? 'prev. day' : `prev. ${num(days)} days`
  // A long range reads better a week to a bar.
  const unit: 'day' | 'week' = days > 62 ? 'week' : 'day'

  const summary = useAsync(() => api.summary(range), [range.from, range.to])
  // The previous window's own summary gives every "prev." figure and the What-changed column.
  const prevSummary = useAsync(() => api.summary(prev), [prev.from, prev.to])
  const trends = useAsync(() => api.trends({ ...range, granularity: unit }), [range.from, range.to, unit])
  const topBuyers = useAsync(() => api.topBuyers({ ...range, limit: 5 }), [range.from, range.to])

  // Team today fetches for itself, and only for a viewer who may see the Attendance page.
  const canAttendance = canAccess('attendance')
  const today = useOrgToday()

  // "Updated" is the moment the headline figures last changed.
  const updatedAt = useMemo(() => (summary.data ? new Date() : null), [summary.data])

  const s = summary.data
  const ps = prevSummary.data

  // Every day of the range, a zero where nothing was billed; on a long range, the API's weeks.
  const revenuePoints = useMemo<RevenuePoint[]>(() => {
    const pts = trends.data ?? []
    if (unit === 'week') return pts.map((p) => ({ period: p.period, revenue: p.revenue, label: bucketLabel(p.period, 'week') }))
    const byDay = new Map(pts.map((p) => [p.period, p.revenue]))
    const out: RevenuePoint[] = []
    for (let d = range.from; d <= range.to && out.length < 62; d = addDays(d, 1)) {
      out.push({ period: d, revenue: byDay.get(d) ?? 0, label: dayShort(d) })
    }
    return out
  }, [trends.data, unit, range.from, range.to])

  const blocks = [summary, trends, topBuyers]
  const failed = blocks.filter((b) => b.error)
  const refreshAll = () => [summary, prevSummary, trends, topBuyers].forEach((b) => b.reload())
  const refreshing = blocks.some((b) => b.refreshing)

  // ── Traffic-spend basis: revenue less what the traffic cost ──
  const curr = s ? { revenue: s.revenue, cost: s.cost, counted: s.counted } : null
  const before = ps ? { revenue: ps.revenue, cost: ps.cost, counted: ps.counted } : null
  const cu = curr ? unitEconomics(curr) : null
  const pu = before ? unitEconomics(before) : null
  const hasPrev = !!before && before.revenue !== 0

  const prevLine = (v: string | null) => (v === null ? '…' : `${prevShort} ${v}`)

  // The KPI strip has the totals; the table has what they make per lead.
  const changeRows: ChangeRow[] = cu ? [
    {
      label: 'Profit margin', curr: pctText(cu.marginPct), prev: pu ? pctText(pu.marginPct) : '—',
      delta: cu.marginPct !== null && pu?.marginPct != null ? Number((cu.marginPct - pu.marginPct).toFixed(1)) : null, tone: 'up-good', unit: ' pts', bad: cu.profit < 0,
    },
    { label: 'Revenue / lead', curr: cu.revenuePerLead === null ? '—' : money(cu.revenuePerLead), prev: pu?.revenuePerLead == null ? '—' : money(pu.revenuePerLead), delta: changePct(pu?.revenuePerLead, cu.revenuePerLead), tone: 'up-good' },
    { label: 'Cost / lead', curr: cu.costPerLead === null ? '—' : money(cu.costPerLead), prev: pu?.costPerLead == null ? '—' : money(pu.costPerLead), delta: changePct(pu?.costPerLead, cu.costPerLead), tone: 'down-good' },
    { label: 'Profit / lead', curr: cu.profitPerLead === null ? '—' : signedMoney(cu.profitPerLead), prev: pu?.profitPerLead == null ? '—' : signedMoney(pu.profitPerLead), delta: hasPrev ? changePct(pu?.profitPerLead, cu.profitPerLead) : null, tone: 'up-good', bad: (cu.profitPerLead ?? 0) < 0 },
  ] : []

  const kpiLoading = summary.loading
  const kpiDim = summary.refreshing || prevSummary.refreshing
  const rangeLong = formatRangeLong(range.from, range.to)
  const rangeShort = formatRangeLong(range.from, range.to, false)
  const picked = range.from === range.to ? range.from : null

  return (
    // Full-bleed dark page: the negative margins undo the layout's padding so the dark
    // background reaches the edges of the content area, then the padding is put back.
    <div className="-mx-4 -my-6 flex flex-col bg-[#04060b] px-4 py-6 text-slate-200 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
      <div key="overview" className="animate-page-in-left flex grow flex-col gap-5">
        {/* Header. */}
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
          <div className="min-w-0">
            <h1 className="text-[28px] font-bold leading-tight tracking-tight text-white">Dashboard</h1>
            <p className="mt-1 text-sm text-slate-400">
              Leads, revenue, margin and team · {rangeLong} ({num(days)} {days === 1 ? 'day' : 'days'})
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-figures text-[11px] text-slate-500" aria-live="polite">
              {refreshing ? 'Refreshing…' : updatedAt ? `Updated ${timeLabel(updatedAt)}` : 'Loading…'}
            </span>
            {/* The app-wide date pill, sized to its dates like on every other page. */}
            <div title="Date range for every figure on this page">
              <DateRangeControl value={range} onChange={setRange} />
            </div>
          </div>
        </div>

        {/* One banner for any block that failed — the rest of the page stays usable. */}
        {failed.length > 0 && (
          <div className="flex flex-col gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2">
              <span className="mt-0.5 shrink-0 text-red-400"><IconAlert /></span>
              <p className="text-xs text-red-200">
                {failed[0].error}
                {failed.length > 1 && ` (and ${failed.length - 1} other section${failed.length > 2 ? 's' : ''})`}. The rest of the page is current.
              </p>
            </div>
            <button
              type="button"
              onClick={refreshAll}
              className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg border border-red-500/40 px-3 py-1 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10 sm:self-auto"
            >
              <IconRefresh /> Retry
            </button>
          </div>
        )}

        {/* The sheet. */}
        <div className="overflow-hidden rounded-2xl border border-white/[0.07] bg-[#0a0e17]">
          {/* KPI strip — traffic-spend basis. */}
          <section
            aria-label="Headline figures"
            aria-busy={kpiDim || undefined}
            className={cx(CELL, 'grid grid-cols-1 gap-x-8 gap-y-7 transition-opacity sm:grid-cols-2 xl:grid-cols-4', kpiDim && 'opacity-60')}
          >
            <Kpi
              label="Revenue"
              info="Total billed to buyers for leads delivered in the selected period."
              value={s ? money(s.revenue) : '—'}
              delta={changePct(ps?.revenue, s?.revenue)}
              tone="up-good"
              prev={prevLine(ps ? money(ps.revenue) : null)}
              sub={cu?.revenuePerLead != null ? `${money(cu.revenuePerLead)} per counted lead` : undefined}
              loading={kpiLoading}
            />
            <Kpi
              label="Expenses"
              info="Traffic source spend — what the campaigns cost. Falling expenses is good news."
              value={s ? money(s.cost) : '—'}
              delta={changePct(ps?.cost, s?.cost)}
              tone="down-good"
              prev={prevLine(ps ? money(ps.cost) : null)}
              sub="Traffic only"
              loading={kpiLoading}
            />
            <Kpi
              label="Profit"
              info="Revenue minus traffic source spend."
              value={cu ? signedMoney(cu.profit) : '—'}
              valueClass={cu && cu.profit < 0 ? 'text-red-400' : 'text-blue-400'}
              // A profit with nothing billed behind it is not a baseline worth a percentage.
              delta={hasPrev ? changePct(pu?.profit, cu?.profit) : null}
              tone="up-good"
              prev={prevLine(pu ? signedMoney(pu.profit) : null)}
              sub={cu && cu.marginPct !== null ? (cu.profit < 0 ? <span className="text-red-400">Loss · {pctText(cu.marginPct)} margin</span> : `${pctText(cu.marginPct)} margin`) : undefined}
              loading={kpiLoading}
            />
            <Kpi
              label="Counted leads"
              info="Billable leads in the selected period. Not the same as answered leads."
              value={s ? num(s.counted) : '—'}
              delta={changePct(ps?.counted, s?.counted)}
              tone="up-good"
              prev={prevLine(ps ? num(ps.counted) : null)}
              sub={s ? `${num(s.answered)} answered · ${num(s.missed)} missed` : undefined}
              loading={kpiLoading}
            />
          </section>

          {/* What changed beside the P&L calendar. */}
          <div className={cx('grid border-t lg:grid-cols-2', HAIRLINE)}>
            <section aria-label="What changed" className={cx(CELL, 'transition-opacity', kpiDim && 'opacity-60')}>
              <WhatChanged
                sentence={curr && before ? whatChanged(curr, before, prevLabel) : ''}
                rows={changeRows}
                aside={`${rangeShort} vs ${prevLabel}`}
                prevHead={prevShort}
                summary={s}
                loading={summary.loading || prevSummary.loading}
              />
            </section>
            <section aria-label="P&L calendar" className={cx(CELL, 'border-t lg:border-t-0 lg:border-l', HAIRLINE)}>
              <PnlCalendar range={range} today={today} picked={picked} onPick={(iso) => setRange({ from: iso, to: iso })} />
            </section>
          </div>

          {/* Revenue by buyer, then by client, beside the team's day. */}
          <div className={cx('grid border-t', HAIRLINE, canAttendance && 'lg:grid-cols-2')}>
            {/* A column of its own, so Revenue by client takes the height Team today leaves; both
                columns end on the same line (each section's footer sits on the bottom). */}
            <div className="flex min-w-0 flex-col">
              <section
                aria-label="Revenue by buyer"
                className={cx(CELL, 'transition-opacity', (summary.refreshing || trends.refreshing || topBuyers.refreshing) && 'opacity-60')}
              >
                <RevenueByBuyer
                  summary={s}
                  points={revenuePoints}
                  unit={unit}
                  buyers={topBuyers.data ?? []}
                  rangeShort={rangeShort}
                  canBuyers={canAccess('buyers')}
                  loading={summary.loading}
                />
              </section>
              <section aria-label="Revenue by client" className={cx(CELL, 'flex flex-1 flex-col border-t', HAIRLINE)}>
                <RevenueByClient range={range} rangeShort={rangeShort} fill={canAttendance} onPick={(iso) => setRange({ from: iso, to: iso })} />
              </section>
            </div>
            {canAttendance && (
              <section aria-label="Team today" className={cx(CELL, '@container flex flex-col border-t lg:border-t-0 lg:border-l', HAIRLINE)}>
                <TeamToday today={today} canStaff={canAccess('staff')} />
              </section>
            )}
          </div>
        </div>

        <footer className="flex flex-wrap justify-between gap-2 pt-2 text-[11px] text-slate-500">
          <span>Keoze CRM</span>
          <span className="font-figures">Figures for {rangeLong}</span>
        </footer>
      </div>
    </div>
  )
}
