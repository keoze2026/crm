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
import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import { DateRangeControl, type Range } from '../components/DateRange'
import { cx } from '../components/ui'
import { useAuth } from '../auth/AuthContext'
import { isLateLogin, labelOf } from '../lib/attendanceReports'
import { bucketLabel, shareLabel, shareOf, unitEconomics, whatChanged } from '../lib/dashboard'
import { formatRangeLong, money, num, previousPeriod, rangeDays, todayRange } from '../lib/format'
import { addMonths, monthBounds, monthWeeks, pnlDays, pnlLabel, pnlMoney, pnlShort, pnlStats, rangeMonth, WEEKDAYS } from '../lib/pnlCalendar'
import { ORG_TZ } from '../lib/staff'
import { useAsync } from '../lib/useAsync'
import { useOrgToday } from '../lib/useOrgToday'
import type { AttendanceDay, LeaveDay, Summary, TopBuyer } from '../types'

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

/** Hour of a UTC timestamp in the org's clock, as "9 AM" and as a sortable 0–23 key. */
function orgHour(iso: string): { key: number; label: string } {
  const d = new Date(iso)
  const key = Number(new Intl.DateTimeFormat('en-US', { timeZone: ORG_TZ, hour: '2-digit', hour12: false }).format(d)) % 24
  const label = new Intl.DateTimeFormat('en-US', { timeZone: ORG_TZ, hour: 'numeric', hour12: true }).format(d)
  return { key, label }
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

/** A small caps label over a figure, with an optional line under it. */
function Figure({ label, value, valueClass, foot, title }: { label: string; value: string; valueClass?: string; foot?: string; title?: string }) {
  return (
    <div className="min-w-0">
      <div className={CAPS}>{label}</div>
      <div className={cx('mt-2 truncate font-figures text-[15px] font-semibold tabular-nums', valueClass ?? 'text-slate-50')} title={title ?? value}>{value}</div>
      {foot && <div className="mt-1 text-xs leading-snug text-slate-500">{foot}</div>}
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
 * P&L by month as a calendar, in the look of a trading P&L ledger: one tile per day, green
 * for a day that made money and red for one that lost it, on the KPI strip's basis (revenue −
 * traffic spend). It works with the page's date range: it shows the month that holds most of
 * the range (the first such month on a tie), and every new range moves it there again. The
 * arrows page it in between. A tile prints the figure with its cents, or "+12.4K" when the
 * calendar is too narrow for that (the tooltip has the exact amounts). Clicking a day sets
 * the whole page to that day.
 */
function PnlCalendar({ range, today, picked, onPick }: {
  /** The page's date range: the calendar opens on the month that holds most of it. */
  range: Range
  today: string
  /** The day the page is showing, when it shows exactly one. */
  picked: string | null
  onPick: (iso: string) => void
}) {
  const thisMonth = today.slice(0, 7)
  const [month, setMonth] = useState(() => rangeMonth(range.from, range.to))
  // Follow the page's range: every range chosen — even the same dates again, which arrive as
  // a new object — moves the calendar back to the range's month after the arrows paged away.
  const [seenRange, setSeenRange] = useState(range)
  if (seenRange !== range) {
    setSeenRange(range)
    setMonth(rangeMonth(range.from, range.to))
  }

  const bounds = useMemo(() => monthBounds(month), [month])
  const trends = useAsync(() => api.trends({ ...bounds, granularity: 'day' }), [bounds.from, bounds.to])
  // While another month loads, the answer on hand is the old month's: show none of it. A live
  // re-read of the same month keeps its tiles.
  const first = trends.data?.[0]?.period
  const stale = !!first && first.slice(0, 7) !== month
  const pending = trends.loading || (trends.refreshing && stale)
  const byDay = useMemo(
    () => pnlDays((trends.data ?? []).filter((p) => p.period >= bounds.from && p.period <= bounds.to)),
    [trends.data, bounds.from, bounds.to],
  )
  const stats = useMemo(() => pnlStats([...byDay.values()]), [byDay])
  const weeks = useMemo(() => monthWeeks(month), [month])

  const navBtn = 'inline-flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.08] text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent'
  const billed = stats.billedDays

  return (
    <>
      <SectionHead
        title="P&L calendar"
        info="Revenue billed less traffic spend, day by day — the basis of the figures above. Click a day to open it on the whole page."
        aside={
          <div className="flex items-center gap-1">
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
              foot={billed ? `${plural(billed, 'billed day')} · ${num(stats.upDays)} up${stats.downDays ? ` · ${num(stats.downDays)} down` : ''}` : 'Nothing billed'}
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

      {trends.error && !pending ? (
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
              const label = p
                ? `${dayShort(iso)}\nP&L ${pnlMoney(p.pnl)}\nBilled ${money(p.revenue)} · traffic ${money(p.cost)}\n${plural(p.counted, 'counted lead')}`
                : `${dayShort(iso)}${future ? '' : ' · nothing billed'}`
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
                        <span className="hidden max-w-full truncate text-[10px] leading-none text-slate-500 @md:inline">{plural(p.counted, 'lead')}</span>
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

/** The top buyers by revenue, each with a bar against the first and its share of billing. */
function TopBuyers({ rows, total }: { rows: TopBuyer[]; total: number }) {
  const max = rows[0]?.revenue ?? 0
  if (rows.length === 0) return null
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className={CAPS}>Top buyers</span>
        <span className={CAPS}>Share</span>
      </div>
      <ol className="mt-1.5">
        {rows.map((b, i) => (
          <li
            key={b.id}
            className={cx('grid grid-cols-[1rem_minmax(0,5.5rem)_minmax(0,1fr)_auto_3.25rem] items-center gap-3 border-b py-2 last:border-b-0', HAIRLINE)}
          >
            <span className="font-figures text-[11px] tabular-nums text-slate-500">{i + 1}</span>
            <span className="truncate text-[13px] font-semibold text-slate-100" title={b.name ?? b.code}>{b.code}</span>
            <span className="block h-1.5 overflow-hidden rounded-full bg-white/[0.05]" aria-hidden>
              <span className="block h-full rounded-full bg-blue-500" style={{ width: `${shareOf(b.revenue, max)}%`, minWidth: b.revenue > 0 ? 4 : 0 }} />
            </span>
            <span className="text-right font-figures text-[13px] font-semibold tabular-nums text-slate-50">{money(b.revenue)}</span>
            <span className="text-right font-figures text-[11px] tabular-nums text-slate-400">{shareLabel(shareOf(b.revenue, total))}</span>
          </li>
        ))}
      </ol>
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
            No billing recorded for {rangeShort}. The daily revenue chart, expense split and buyer ranking appear once leads are counted.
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
          <TopBuyers rows={buyers} total={s.revenue} />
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

// ─── Team today ───────────────────────────────────────────────────────────────

interface TeamLine { key: string; label: string; labelClass: string; names: string[]; count: number; countClass?: string; countTitle?: string }

function TeamToday({ roster, leaveDays, staff, loading, error }: {
  roster: AttendanceDay[]
  /** Who is on leave today — never counted absent. */
  leaveDays: LeaveDay[]
  staff: { user_id: string; staff_name: string | null; username: string | null }[]
  loading: boolean
  error: string | null
}) {
  const stats = useMemo(() => {
    const presentIds = new Set(roster.map((r) => r.user_id))
    const leaveIds = new Set(leaveDays.map((d) => d.user_id))
    // Somebody on leave isn't missing: they are listed on their own rather than as absent.
    const absent = staff.filter((m) => !presentIds.has(m.user_id) && !leaveIds.has(m.user_id))
    const onLeave = staff.filter((m) => !presentIds.has(m.user_id) && leaveIds.has(m.user_id))
    const present = roster.filter((r) => r.present).length
    return {
      present,
      onBreak: roster.filter((r) => r.on_break),
      late: roster.filter(isLateLogin),
      absent,
      onLeave,
      // Expected = everyone on the roster who isn't on leave.
      expected: present + absent.length,
    }
  }, [roster, leaveDays, staff])

  // Break first, then clock-ins by the hour they happened (org clock), then absent and leave.
  const lines = useMemo<TeamLine[]>(() => {
    const hours = new Map<number, { label: string; rows: AttendanceDay[] }>()
    for (const r of roster) {
      if (!r.login_at) continue
      const { key, label } = orgHour(r.login_at)
      const g = hours.get(key) ?? { label, rows: [] }
      g.rows.push(r)
      hours.set(key, g)
    }
    const out: TeamLine[] = []
    if (stats.onBreak.length) out.push({ key: 'break', label: 'Break', labelClass: 'text-amber-400', names: stats.onBreak.map(labelOf), count: stats.onBreak.length })
    for (const [key, g] of [...hours.entries()].sort((a, b) => a[0] - b[0])) {
      const late = g.rows.filter(isLateLogin).length
      out.push({
        key: `h${key}`, label: g.label, labelClass: 'text-slate-500', names: g.rows.map(labelOf), count: g.rows.length,
        countClass: late ? 'text-red-400' : undefined, countTitle: late ? `${late} late` : undefined,
      })
    }
    if (stats.absent.length) out.push({ key: 'absent', label: 'Absent', labelClass: 'text-red-400', names: stats.absent.map(labelOf), count: stats.absent.length, countClass: 'text-red-400' })
    if (stats.onLeave.length) out.push({ key: 'leave', label: 'Leave', labelClass: 'text-slate-500', names: stats.onLeave.map(labelOf), count: stats.onLeave.length })
    return out
  }, [roster, stats])

  const pct = stats.expected > 0 ? Math.round((stats.present / stats.expected) * 100) : 0
  const counts: { label: string; value: number; bad?: boolean }[] = [
    { label: 'in', value: stats.present },
    { label: 'break', value: stats.onBreak.length },
    { label: 'late', value: stats.late.length, bad: true },
    { label: 'absent', value: stats.absent.length, bad: true },
  ]

  return (
    <>
      <SectionHead
        title="Team today"
        info={`Who clocked in today, by hour, in the org's clock (${ORG_TZ}). Late is judged against each person's expected login on the Staff page, or 9:00 AM where none is set. People on leave are never counted absent.`}
        aside={!loading && !error && stats.expected > 0 ? <span className={ASIDE}>{num(stats.present)} of {num(stats.expected)} clocked in · {pct}%</span> : undefined}
      />
      {loading ? (
        <div className="mt-4 space-y-2.5">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-6" />)}</div>
      ) : error ? (
        <p className="mt-3 text-[13px] text-slate-500">Attendance data isn't available right now.</p>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
            {counts.map((c) => (
              <span key={c.label} className="text-[13px] text-slate-400">
                <span className={cx('mr-1.5 font-figures text-[15px] font-semibold tabular-nums', c.bad && c.value > 0 ? 'text-red-400' : 'text-slate-50')}>{num(c.value)}</span>
                {c.label}
              </span>
            ))}
          </div>
          {lines.length === 0 ? (
            <p className="mt-4 text-[13px] text-slate-500">Nobody has clocked in yet today.</p>
          ) : (
            <ul className="mt-3 grid gap-x-8 sm:grid-cols-2">
              {lines.map((l) => {
                const text = l.names.slice(0, 2).join(', ') + (l.names.length > 2 ? ` +${l.names.length - 2}` : '')
                return (
                  <li key={l.key} className={cx('flex items-start gap-3 border-t py-2.5 first:border-t-0 sm:[&:nth-child(2)]:border-t-0', HAIRLINE)}>
                    <span className={cx('w-14 shrink-0 pt-0.5 font-figures text-[11px] font-medium', l.labelClass)}>{l.label}</span>
                    <span className="line-clamp-2 min-w-0 flex-1 text-[13px] text-slate-200" title={l.names.join(', ')}>{text}</span>
                    <span className={cx('shrink-0 font-figures text-[13px] font-semibold tabular-nums', l.countClass ?? 'text-slate-50')} title={l.countTitle}>{l.count}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
      <div className="mt-5">
        <Link to="/attendance" className={LINK}>Open attendance →</Link>
      </div>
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

  // Team today reads the attendance roster in the org's clock. Hooks can't be conditional,
  // so a viewer without the Attendance page gets a resolved null and no team section.
  const canAttendance = canAccess('attendance')
  const today = useOrgToday()
  const roster = useAsync(() => (canAttendance ? api.attendanceRoster(today) : Promise.resolve(null)), [today, canAttendance])
  const staff = useAsync(() => (canAttendance ? api.attendanceStaff() : Promise.resolve(null)), [canAttendance])
  const rosterRows = useMemo(() => roster.data?.rows ?? [], [roster.data])
  const rosterLeave = useMemo(() => roster.data?.leave_days ?? [], [roster.data])
  const staffRows = useMemo(() => staff.data ?? [], [staff.data])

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
  const refreshAll = () => [summary, prevSummary, trends, topBuyers, roster, staff].forEach((b) => b.reload())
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

          {/* Revenue by buyer beside the team's day. */}
          <div className={cx('grid border-t', HAIRLINE, canAttendance && 'lg:grid-cols-2')}>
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
            {canAttendance && (
              <section aria-label="Team today" className={cx(CELL, 'border-t lg:border-t-0 lg:border-l', HAIRLINE)}>
                <TeamToday
                  roster={rosterRows}
                  leaveDays={rosterLeave}
                  staff={staffRows}
                  loading={roster.loading}
                  error={roster.error}
                />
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
