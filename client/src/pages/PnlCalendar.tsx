// P&L Calendar — the month's profit and loss, day by day, in the look of a trading P&L ledger.
//
// P&L is the dashboard's traffic-spend basis: revenue billed to buyers less what the traffic
// sources cost, from the same daily records AHT Daily Billing keeps. The page reads top to
// bottom:
//
//   header        → the month (the app's month pill) and what the changes are measured against
//   eight figures → net P&L, revenue, traffic spend, margin, win rate, average day, best and
//                   worst day, each against the same stretch of the month before
//   calendar      → a tile per day (green made money, red lost it) with the week's total at
//                   the end of each row, beside the picked day: its money, calls, per-lead
//                   figures, and the buyers and campaigns behind it
//   analysis      → the running total day by day, the average by weekday, and the year by
//                   month (a month tile opens that month)
//
// The first screen — figures, calendar and the day — fills the window on a wide screen; the
// analysis sits below it.
import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../api/client'
import { PageHeader } from '../components/Layout'
import { MonthSelector, formatMonth } from '../components/MonthSelector'
import { Card, cx } from '../components/ui'
import { money, num } from '../lib/format'
import {
  WEEKDAYS,
  comparisonWindow,
  defaultDay,
  marginPct,
  monthBounds,
  monthWeeks,
  perLead,
  pnlDays,
  pnlLabel,
  pnlMoney,
  pnlShort,
  pnlStats,
  runningTotals,
  weekTotal,
  weekdayStats,
  type PnlDay,
  type PnlStats,
} from '../lib/pnlCalendar'
import { useAsync } from '../lib/useAsync'
import { useOrgToday } from '../lib/useOrgToday'
import type { TrendPoint } from '../types'

// ─── Shared bits ──────────────────────────────────────────────────────────────

/** Small caps label: figure names, column heads. */
const CAPS = 'font-figures text-[10px] font-medium uppercase tracking-[0.12em] text-slate-500'
const TITLE = 'text-[15px] font-semibold text-slate-50'
const SUBTITLE = 'mt-0.5 text-xs text-slate-400'
const LINK = 'font-semibold text-blue-400 hover:text-blue-300 hover:underline'
const HAIRLINE = 'border-white/[0.06]'

/** The dashboard's own green and red (emerald-500 / red-500) for chart marks. */
const UP = '#10b981'
const DOWN = '#ef4444'
const RUN = '#3b82f6'

const tone = (v: number) => (v > 0 ? 'text-emerald-400' : v < 0 ? 'text-red-400' : 'text-slate-50')
const tileTone = (v: number) => (v > 0 ? 'pnl-up' : v < 0 ? 'pnl-down' : 'pnl-flat')
const pct1 = (v: number | null) => (v === null ? '—' : `${v.toFixed(1)}%`)
/** An axis tick: "100K", "0", "−200K" — no plus sign on an axis. */
const tick = (v: number) => pnlShort(v).replace(/^\+/, '')
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`

/** "Tuesday, 9 June 2026" / "Tue, 9 Jun". */
const dayLong = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const dayShort = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthShort = (month: string) => MONTHS_SHORT[Number(month.slice(5, 7)) - 1]

/** "1–17 May", "1 May". */
function spanLabel(from: string, to: string): string {
  const a = Number(from.slice(8))
  const b = Number(to.slice(8))
  return `${a === b ? a : `${a}–${b}`} ${monthShort(from.slice(0, 7))}`
}

/** ISO day ± n days. */
function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-md bg-white/[0.06] motion-reduce:animate-none', className)} />
}

/**
 * "▲ 12.4%" — the glyph follows the raw sign, the colour whether that movement is good news
 * for the figure (rising traffic spend is not).
 */
function Change({ delta, text, downGood, title }: { delta: number | null; text: string; downGood?: boolean; title?: string }) {
  if (delta === null || !Number.isFinite(delta)) return <span className="font-figures text-[10px] text-slate-600" title={title}>—</span>
  const good = delta === 0 ? null : (delta > 0) !== !!downGood
  return (
    <span
      title={title}
      className={cx(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 font-figures text-[10px] font-semibold tabular-nums',
        good === null ? 'bg-white/[0.06] text-slate-300' : good ? 'bg-emerald-500/15 text-emerald-400' : 'bg-red-500/15 text-red-400',
      )}
    >
      {delta === 0 ? '±' : delta > 0 ? '▲' : '▼'} {text}
    </span>
  )
}

function Kpi({ label, info, value, valueClass, sub, change, loading }: {
  label: string
  info: string
  value: string
  valueClass?: string
  sub: ReactNode
  change?: ReactNode
  loading: boolean
}) {
  return (
    <Card className="flex min-w-0 flex-col px-4 py-3">
      <div className="flex items-start justify-between gap-2">
        <span className={cx(CAPS, 'cursor-help')} title={info}>{label}</span>
        {!loading && change}
      </div>
      {loading ? (
        <>
          <Skeleton className="mt-2.5 h-6 w-36" />
          <Skeleton className="mt-2 h-3 w-28" />
        </>
      ) : (
        <>
          <div className={cx('mt-1.5 truncate font-figures text-lg font-semibold leading-tight tracking-tight tabular-nums', valueClass ?? 'text-slate-50')} title={value}>{value}</div>
          <div className="mt-0.5 truncate text-[11px] text-slate-400">{sub}</div>
        </>
      )}
    </Card>
  )
}

// ─── Calendar ─────────────────────────────────────────────────────────────────

function LegendKey({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cx('h-3 w-3 rounded-[4px]', className)} aria-hidden />
      {label}
    </span>
  )
}

function runText(s: PnlStats): string {
  if (s.billedDays === 0) return 'Nothing billed yet this month'
  const now = s.current.dir
    ? `On a run of ${plural(s.current.length, s.current.dir === 'up' ? 'winning day' : 'losing day')}`
    : 'Last billed day closed flat'
  return `${now} · longest ${num(s.longestUp)} up, ${num(s.longestDown)} down`
}

function CalendarCard({ month, byDay, stats, today, selected, onSelect, pending }: {
  month: string
  byDay: Map<string, PnlDay>
  stats: PnlStats
  today: string
  selected: string
  onSelect: (iso: string) => void
  pending: boolean
}) {
  const weeks = useMemo(() => monthWeeks(month), [month])
  return (
    <Card className="flex h-full min-h-0 flex-col p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className={TITLE}>{formatMonth(month)}</h2>
          <p className={SUBTITLE}>{pending ? 'Loading the month…' : runText(stats)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
          <LegendKey className="pnl-day pnl-up" label="Made money" />
          <LegendKey className="pnl-day pnl-down" label="Lost money" />
          <LegendKey className="pnl-day" label="Nothing billed" />
          <LegendKey className="pnl-day pnl-today" label="Today" />
          <LegendKey className="pnl-day pnl-selected" label="Picked" />
        </div>
      </div>

      {/* A container: the tiles switch between the full figure and the short one, and show
          more or fewer lines, by the calendar's own width. The full figure needs about 90px
          of tile, so it waits for @4xl; on a phone the week column goes, to give the days room. */}
      <div className="@container mt-4 flex min-h-0 flex-1 flex-col">
        <div
          className="grid min-h-0 flex-1 grid-cols-7 gap-1 @sm:gap-1.5 @md:grid-cols-[repeat(7,minmax(0,1fr))_minmax(0,1.15fr)]"
          style={{ gridTemplateRows: `auto repeat(${weeks.length}, minmax(4.25rem, 1fr))` }}
        >
          {WEEKDAYS.map((d) => <div key={d} className={cx(CAPS, 'pb-0.5 text-center')}>{d}</div>)}
          <div className={cx(CAPS, 'hidden pb-0.5 text-center @md:block')}>Week</div>

          {weeks.map((week, w) => {
            const wt = weekTotal(week, byDay)
            return [
              ...week.map((iso, i) => {
                if (!iso) return <div key={`pad${w}-${i}`} aria-hidden />
                const p = pending ? undefined : byDay.get(iso)
                const future = iso > today
                const weekend = i >= 5
                const m = p ? marginPct(p.pnl, p.revenue) : null
                const label = p
                  ? `${dayLong(iso)}\nP&L ${pnlMoney(p.pnl)}${m === null ? '' : ` (${m.toFixed(1)}% margin)`}\nBilled ${money(p.revenue)} · traffic ${money(p.cost)}\n${plural(p.counted, 'counted lead')}`
                  : `${dayLong(iso)}${future ? ' · still to come' : ' · nothing billed'}`
                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => onSelect(iso)}
                    aria-pressed={iso === selected}
                    aria-label={label.replace(/\n/g, ', ')}
                    title={label}
                    className={cx(
                      'pnl-day flex min-w-0 flex-col justify-between rounded-[10px] p-1 text-left @sm:p-1.5 @2xl:p-2',
                      p ? tileTone(p.pnl) : weekend ? 'pnl-off' : '',
                      future && 'pnl-future',
                      iso === today && 'pnl-today',
                      iso === selected && 'pnl-selected',
                    )}
                  >
                    <span className="flex items-baseline justify-between gap-1">
                      <span className="text-[11px] font-semibold @2xl:text-xs">{Number(iso.slice(8))}</span>
                      {p && <span className="pnl-sub hidden truncate text-[10px] @4xl:inline">{plural(p.counted, 'lead')}</span>}
                    </span>
                    {pending ? (
                      <Skeleton className="h-3 w-3/4" />
                    ) : p ? (
                      <>
                        <span className="truncate font-figures text-[9px] font-semibold tabular-nums @sm:text-[10px] @md:text-[11px] @2xl:text-[13px] @4xl:hidden">{pnlShort(p.pnl)}</span>
                        <span className="hidden truncate font-figures text-[13px] font-semibold tabular-nums @4xl:inline @5xl:text-[14px]">{pnlLabel(p.pnl)}</span>
                        <span className="pnl-sub hidden truncate text-[10px] @xl:inline">
                          {m === null ? 'no revenue' : <>{m.toFixed(1)}%<span className="hidden @4xl:inline"> margin</span></>}
                        </span>
                      </>
                    ) : (
                      <span className="font-figures text-[11px] opacity-60" aria-hidden>{future || weekend ? '' : '—'}</span>
                    )}
                  </button>
                )
              }),
              // The week's own total, at the end of its row.
              <div
                key={`week${w}`}
                className={cx('hidden min-w-0 flex-col justify-between rounded-[10px] border bg-white/[0.02] p-1.5 @md:flex @2xl:p-2', HAIRLINE)}
                title={`Week ${w + 1}: ${wt.billed ? `${pnlMoney(wt.pnl)} over ${plural(wt.billed, 'billed day')}` : 'nothing billed'}`}
              >
                <span className="truncate text-[10px] font-medium uppercase tracking-wider text-slate-500">
                  <span className="@xl:hidden">Wk </span><span className="hidden @xl:inline">Week </span>{w + 1}
                </span>
                {pending ? (
                  <Skeleton className="h-3 w-3/4" />
                ) : (
                  <>
                    <span className={cx('truncate font-figures text-[11px] font-semibold tabular-nums @2xl:text-[13px] @4xl:hidden', wt.billed ? tone(wt.pnl) : 'text-slate-600')}>{wt.billed ? pnlShort(wt.pnl) : '—'}</span>
                    <span className={cx('hidden truncate font-figures text-[13px] font-semibold tabular-nums @4xl:inline @5xl:text-[14px]', wt.billed ? tone(wt.pnl) : 'text-slate-600')}>{wt.billed ? pnlLabel(wt.pnl) : '—'}</span>
                  </>
                )}
                <span className="hidden truncate text-[10px] text-slate-500 @xl:inline">{plural(wt.billed, 'billed day')}</span>
              </div>,
            ]
          })}
        </div>
      </div>
    </Card>
  )
}

// ─── The picked day ───────────────────────────────────────────────────────────

function DayStat({ label, value, valueClass, foot }: { label: string; value: string; valueClass?: string; foot?: string }) {
  return (
    <div className="min-w-0 bg-[#0a0e17] px-3 py-2.5">
      <div className="truncate text-[11px] text-slate-500">{label}</div>
      <div className={cx('mt-0.5 truncate font-figures text-sm font-semibold tabular-nums', valueClass ?? 'text-slate-50')} title={value}>{value}</div>
      {foot && <div className="truncate text-[11px] text-slate-500">{foot}</div>}
    </div>
  )
}

interface Ranked { key: string; label: string; name: string | null; value: number; counted: number }

/** One of the day's rankings: who brought the money in, or where the traffic spend went. */
function TopList({ title, rows, total, loading, error, empty }: {
  title: string
  rows: Ranked[]
  total: number
  loading: boolean
  error: string | null
  empty: string
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <h3 className={CAPS}>{title}</h3>
        <span className="font-figures text-[10px] text-slate-500">share of day</span>
      </div>
      {loading ? (
        <div className="space-y-1.5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-6" />)}</div>
      ) : error ? (
        <p className="text-xs text-slate-500">Not available right now.</p>
      ) : rows.length === 0 ? (
        <p className="text-xs text-slate-500">{empty}</p>
      ) : (
        <ul>
          {rows.map((r) => {
            const share = total > 0 ? (r.value / total) * 100 : 0
            return (
              <li key={r.key} className={cx('grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-b py-1.5 last:border-b-0', HAIRLINE)}>
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium text-slate-100" title={r.name ?? undefined}>{r.label}</span>
                  <span className="mt-1 block h-1 overflow-hidden rounded-full bg-white/[0.05]" aria-hidden>
                    <span className="block h-full rounded-full bg-blue-500" style={{ width: `${Math.min(100, share)}%` }} />
                  </span>
                </span>
                <span className="text-right">
                  <span className="block font-figures text-[13px] font-semibold tabular-nums text-slate-50">{money(r.value)}</span>
                  <span className="block font-figures text-[10px] tabular-nums text-slate-500">{share.toFixed(1)}% · {plural(r.counted, 'lead')}</span>
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function DayPanel({ iso, day, month, today, onSelect }: {
  iso: string
  day: PnlDay | undefined
  month: string
  today: string
  onSelect: (iso: string) => void
}) {
  const { from, to } = monthBounds(month)
  const billed = !!day
  const buyers = useAsync(() => (billed ? api.topBuyers({ from: iso, to: iso, limit: 5 }) : Promise.resolve([])), [iso, billed])
  const campaigns = useAsync(() => (billed ? api.topCampaigns({ from: iso, to: iso, limit: 5 }) : Promise.resolve([])), [iso, billed])

  const navBtn = 'inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-slate-300 transition-colors hover:border-white/20 hover:text-white disabled:cursor-not-allowed disabled:opacity-30'
  const chevron = (d: string) => (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
  )

  const m = day ? marginPct(day.pnl, day.revenue) : null
  const calls = day ? day.answered + day.missed : 0
  // The day's revenue split into what the traffic cost and what was left (or, on a losing
  // day, how far the spend ran past the revenue).
  const whole = day ? Math.max(day.revenue, day.cost) : 0
  const share = (v: number) => (whole > 0 ? (v / whole) * 100 : 0)

  return (
    <Card className="flex flex-col gap-4 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className={CAPS}>Picked day</div>
          <h2 className={cx(TITLE, 'mt-1')}>{dayLong(iso)}</h2>
        </div>
        <div className="flex shrink-0 gap-1.5">
          <button type="button" className={navBtn} onClick={() => onSelect(addDays(iso, -1))} disabled={iso <= from} aria-label="Previous day" title="Previous day">{chevron('m15 18-6-6 6-6')}</button>
          <button type="button" className={navBtn} onClick={() => onSelect(addDays(iso, 1))} disabled={iso >= to} aria-label="Next day" title="Next day">{chevron('m9 18 6-6-6-6')}</button>
        </div>
      </div>

      {day ? (
        <>
          <div>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className={cx('font-figures text-3xl font-semibold tracking-tight tabular-nums', tone(day.pnl))}>{pnlMoney(day.pnl)}</span>
              <span className="text-xs text-slate-400">{m === null ? 'nothing billed against the spend' : `${m.toFixed(1)}% margin`}</span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Billed {money(day.revenue)} less {money(day.cost)} of traffic spend
            </p>
            {whole > 0 && (
              <>
                <div className="relative mt-3 flex h-2 gap-px overflow-hidden rounded-full bg-white/[0.05]" role="img" aria-label={`Traffic spend ${pct1(share(day.cost))} of the day, ${day.pnl >= 0 ? 'profit' : 'loss'} ${pct1(share(Math.abs(day.pnl)))}`}>
                  {day.pnl >= 0 ? (
                    <>
                      <div className="bg-slate-500" style={{ width: `${share(day.cost)}%` }} />
                      <div style={{ width: `${share(day.pnl)}%`, background: UP }} />
                    </>
                  ) : (
                    <>
                      <div className="bg-slate-500" style={{ width: `${share(day.revenue)}%` }} />
                      <div style={{ width: `${share(-day.pnl)}%`, background: DOWN }} />
                    </>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-[2px] bg-slate-500" aria-hidden />{day.pnl >= 0 ? 'Traffic spend' : 'Covered by revenue'}</span>
                  <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-[2px]" style={{ background: day.pnl >= 0 ? UP : DOWN }} aria-hidden />{day.pnl >= 0 ? 'Profit' : 'Spend past revenue (the loss)'}</span>
                </div>
              </>
            )}
          </div>

          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-white/[0.06] bg-white/[0.06]">
            <DayStat label="Counted leads" value={num(day.counted)} foot="billable" />
            <DayStat label="Calls" value={num(calls)} foot={`${num(day.missed)} missed`} />
            <DayStat label="Revenue / lead" value={perLead(day.revenue, day.counted) === null ? '—' : money(perLead(day.revenue, day.counted)!)} />
            <DayStat label="Cost / lead" value={perLead(day.cost, day.counted) === null ? '—' : money(perLead(day.cost, day.counted)!)} />
            <DayStat
              label="P&L / lead"
              value={perLead(day.pnl, day.counted) === null ? '—' : pnlMoney(perLead(day.pnl, day.counted)!)}
              valueClass={perLead(day.pnl, day.counted) === null ? undefined : tone(day.pnl)}
            />
            <DayStat label="Answer rate" value={calls > 0 ? pct1((day.answered / calls) * 100) : '—'} foot={`${num(day.answered)} answered`} />
          </div>

          <TopList
            title="Top buyers"
            rows={(buyers.data ?? []).map((b) => ({ key: `b${b.id}`, label: b.code, name: b.name, value: b.revenue, counted: b.counted }))}
            total={day.revenue}
            loading={buyers.loading}
            error={buyers.error}
            empty="No buyer was billed."
          />
          <TopList
            title="Top campaigns by spend"
            rows={(campaigns.data ?? []).map((c) => ({ key: `c${c.id}`, label: c.code, name: c.name, value: c.cost, counted: c.counted }))}
            total={day.cost}
            loading={campaigns.loading}
            error={campaigns.error}
            empty="No traffic was paid for."
          />
        </>
      ) : (
        <div className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed border-white/10 px-4 py-10 text-center">
          <p className="text-sm text-slate-300">{iso > today ? 'This day is still to come.' : 'Nothing was billed on this day.'}</p>
          <p className="max-w-[34ch] text-xs text-slate-500">A day shows here once its client billing or traffic cost is entered on AHT Daily Billing.</p>
        </div>
      )}

      <Link to={`/daily-billing?day=${iso}`} className={cx('mt-auto text-xs', LINK)}>
        Open {dayShort(iso)} on AHT Daily Billing →
      </Link>
    </Card>
  )
}

// ─── Running total ────────────────────────────────────────────────────────────

type RunRow = ReturnType<typeof runningTotals>[number]

/** A bar's shape: rounded at its data end, square on the zero line, whichever way it points. */
function DataEndBar(props: { x?: number; y?: number; width?: number; height?: number; payload?: RunRow }) {
  const { x = 0, y = 0, width = 0, height = 0, payload } = props
  if (!payload || payload.pnl === 0 || width <= 0) return null
  const top = Math.min(y, y + height)
  const h = Math.max(1, Math.abs(height))
  const r = Math.min(3, h / 2, width / 2)
  const up = payload.pnl > 0
  const right = x + width
  const bottom = top + h
  const d = up
    ? `M${x},${bottom} V${top + r} Q${x},${top} ${x + r},${top} H${right - r} Q${right},${top} ${right},${top + r} V${bottom} Z`
    : `M${x},${top} H${right} V${bottom - r} Q${right},${bottom} ${right - r},${bottom} H${x + r} Q${x},${bottom} ${x},${bottom - r} Z`
  return <path d={d} fill={up ? UP : DOWN} />
}

function RunTooltip({ active, payload }: { active?: boolean; payload?: { payload: RunRow }[] }) {
  if (!active || !payload?.length) return null
  const r = payload[0].payload
  return (
    <div className="rounded-lg border border-white/10 bg-[#0a0e17] px-3 py-2 text-xs shadow-lg">
      <div className="mb-1.5 text-slate-400">{dayLong(r.iso)}</div>
      <div className="flex items-center gap-2">
        <span className="h-2.5 w-2.5 rounded-[2px]" style={{ background: r.pnl >= 0 ? UP : DOWN }} aria-hidden />
        <span className="font-figures font-semibold tabular-nums text-slate-50">{r.billed ? pnlMoney(r.pnl) : 'Nothing billed'}</span>
        <span className="text-slate-400">that day</span>
      </div>
      <div className="mt-1 flex items-center gap-2">
        <span className="h-0.5 w-2.5 rounded-full" style={{ background: RUN }} aria-hidden />
        <span className="font-figures font-semibold tabular-nums text-slate-50">{pnlMoney(r.total)}</span>
        <span className="text-slate-400">month so far</span>
      </div>
    </div>
  )
}

function RunningCard({ month, byDay, today, pending }: { month: string; byDay: Map<string, PnlDay>; today: string; pending: boolean }) {
  const rows = useMemo(() => runningTotals(month, byDay, today), [month, byDay, today])
  const last = rows[rows.length - 1]
  const low = rows.reduce<RunRow | null>((m, r) => (!m || r.total < m.total ? r : m), null)
  const high = rows.reduce<RunRow | null>((m, r) => (!m || r.total > m.total ? r : m), null)
  return (
    <Card className="flex h-full min-w-0 flex-col p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className={TITLE}>Running P&amp;L</h2>
          <p className={SUBTITLE}>Each day&apos;s P&amp;L, and where the month stood after it</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[2px]" style={{ background: UP }} aria-hidden />Day made money</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[2px]" style={{ background: DOWN }} aria-hidden />Day lost money</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-3 rounded-full" style={{ background: RUN }} aria-hidden />Month so far</span>
        </div>
      </div>
      <div className="mt-3 min-h-64 flex-1">
        {pending ? (
          <Skeleton className="h-full" />
        ) : rows.length === 0 || !rows.some((r) => r.billed) ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-500">Nothing billed in {formatMonth(month)} yet.</div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={rows} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
              <XAxis dataKey="day" tick={{ fontSize: 10, fill: '#94a3b8' }} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={6} />
              <YAxis tickFormatter={tick} tick={{ fontSize: 10, fill: '#94a3b8' }} tickLine={false} axisLine={false} width={46} />
              <ReferenceLine y={0} stroke="rgba(148,163,184,0.5)" />
              <Tooltip content={<RunTooltip />} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
              <Bar dataKey="pnl" maxBarSize={20} shape={(p: unknown) => <DataEndBar {...(p as object)} />} isAnimationActive={false} />
              <Line type="linear" dataKey="total" stroke={RUN} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, className: 'pnl-run-dot' }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
      {!pending && last && high && low && rows.some((r) => r.billed) && (
        <p className="mt-2 text-[11px] text-slate-500">
          {last.iso === today ? 'Today' : `On ${dayShort(last.iso)}`} the month stands at <span className={cx('font-figures font-semibold', tone(last.total))}>{pnlMoney(last.total)}</span>
          {' · '}high {pnlMoney(high.total)} on {dayShort(high.iso)} · low {pnlMoney(low.total)} on {dayShort(low.iso)}
        </p>
      )}
    </Card>
  )
}

// ─── By weekday ───────────────────────────────────────────────────────────────

function WeekdayCard({ days, pending }: { days: PnlDay[]; pending: boolean }) {
  const rows = useMemo(() => weekdayStats(days), [days])
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.average ?? 0)))
  const ranked = rows.filter((r) => r.average !== null).sort((a, b) => b.average! - a.average!)
  const best = ranked[0]
  const worst = ranked.length > 1 ? ranked[ranked.length - 1] : undefined
  return (
    <Card className="flex min-w-0 flex-col p-4 sm:p-5">
      <h2 className={TITLE}>By weekday</h2>
      <p className={SUBTITLE}>Average P&amp;L per billed day, and how many made money</p>
      {pending ? (
        <div className="mt-3 space-y-2">{WEEKDAYS.map((d) => <Skeleton key={d} className="h-6" />)}</div>
      ) : (
        <ul className="mt-3 flex-1">
          {rows.map((r) => {
            const w = r.average === null ? 0 : (Math.abs(r.average) / max) * 50
            const up = (r.average ?? 0) >= 0
            return (
              <li key={r.label} className={cx('grid grid-cols-[2.25rem_minmax(0,1fr)_minmax(0,6.5rem)_2.75rem] items-center gap-x-2 border-b py-2 last:border-b-0', HAIRLINE)}>
                <span className="font-figures text-[11px] font-medium text-slate-400">{r.label}</span>
                {/* Diverging from the middle: right for a positive average, left for a negative one. */}
                <span className="relative h-2 rounded-full bg-white/[0.04]" aria-hidden>
                  <span className="absolute inset-y-[-3px] left-1/2 w-px bg-white/20" />
                  {r.average !== null && r.average !== 0 && (
                    <span
                      className={cx('absolute inset-y-0', up ? 'rounded-r-[3px]' : 'rounded-l-[3px]')}
                      style={{ background: up ? UP : DOWN, width: `${w}%`, ...(up ? { left: '50%' } : { right: '50%' }) }}
                    />
                  )}
                </span>
                <span className={cx('truncate text-right font-figures text-[12px] font-semibold tabular-nums', r.average === null ? 'text-slate-600' : tone(r.average))} title={r.average === null ? undefined : `${r.label}: ${pnlMoney(r.total)} over ${plural(r.billed, 'day')}`}>
                  {r.average === null ? '—' : pnlMoney(r.average)}
                </span>
                <span className="text-right font-figures text-[10px] tabular-nums text-slate-500" title={`${r.up} of ${r.billed} made money`}>
                  {r.billed ? `${r.up}/${r.billed} up` : 'none'}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {!pending && best && (
        <p className="mt-2 text-[11px] text-slate-500">
          Best {best.label} ({pnlShort(best.average!)} a day){worst ? ` · weakest ${worst.label} (${pnlShort(worst.average!)})` : ''}
        </p>
      )}
    </Card>
  )
}

// ─── The year by month ────────────────────────────────────────────────────────

function YearCard({ year, month, thisMonth, points, loading, error, onPick }: {
  year: string
  month: string
  thisMonth: string
  points: TrendPoint[]
  loading: boolean
  error: string | null
  onPick: (month: string) => void
}) {
  const byMonth = new Map(points.map((p) => [p.period, p]))
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
  const billed = months.filter((m) => byMonth.has(m))
  const total = billed.reduce((s, m) => s + (byMonth.get(m)!.revenue - byMonth.get(m)!.cost), 0)
  const up = billed.filter((m) => byMonth.get(m)!.revenue - byMonth.get(m)!.cost > 0).length
  return (
    <Card className="flex min-w-0 flex-col p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className={TITLE}>{year} by month</h2>
          <p className={SUBTITLE}>{billed.length ? `${up} of ${plural(billed.length, 'month')} made money · pick one to open it` : 'Nothing billed this year'}</p>
        </div>
        {!loading && billed.length > 0 && (
          <div className="shrink-0 text-right">
            <div className={CAPS}>Year</div>
            <div className={cx('font-figures text-sm font-semibold tabular-nums', tone(total))}>{pnlMoney(total)}</div>
          </div>
        )}
      </div>
      {error ? (
        <p className="mt-3 text-xs text-slate-500">The year&apos;s figures aren&apos;t available right now.</p>
      ) : (
        <div className="@container mt-3 flex-1">
          <div className="grid h-full grid-cols-3 gap-1.5 @md:grid-cols-4">
            {months.map((m) => {
              const p = byMonth.get(m)
              const pnl = p ? p.revenue - p.cost : 0
              const future = m > thisMonth
              const label = p
                ? `${formatMonth(m)}\nP&L ${pnlMoney(pnl)}\nBilled ${money(p.revenue)} · traffic ${money(p.cost)}${p.portal_expenses ? `\nPortal expenses ${money(p.portal_expenses)}` : ''}`
                : `${formatMonth(m)} · ${future ? 'still to come' : 'nothing billed'}`
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => onPick(m)}
                  disabled={future}
                  aria-pressed={m === month}
                  title={label}
                  aria-label={label.replace(/\n/g, ', ')}
                  className={cx(
                    'pnl-day flex min-h-[3.25rem] min-w-0 flex-col justify-between rounded-[10px] p-2 text-left disabled:cursor-not-allowed',
                    p ? tileTone(pnl) : '',
                    future && 'pnl-future',
                    m === thisMonth && 'pnl-today',
                    m === month && 'pnl-selected',
                  )}
                >
                  <span className="text-[11px] font-semibold">{monthShort(m)}</span>
                  {loading ? (
                    <Skeleton className="h-3 w-3/4" />
                  ) : (
                    <span className="truncate font-figures text-[11px] font-semibold tabular-nums">{p ? pnlShort(pnl) : future ? '' : '—'}</span>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </Card>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function PnlCalendar() {
  const today = useOrgToday()
  const thisMonth = today.slice(0, 7)
  const [month, setMonth] = useState(thisMonth)
  // The day the right-hand panel describes; until one is picked, the month's own default.
  const [picked, setPicked] = useState<string | null>(null)
  const [seenMonth, setSeenMonth] = useState(month)
  if (seenMonth !== month) {
    setSeenMonth(month)
    setPicked(null)
  }

  const bounds = useMemo(() => monthBounds(month), [month])
  const trends = useAsync(() => api.trends({ ...bounds, granularity: 'day' }), [bounds.from, bounds.to])
  const cmp = useMemo(() => comparisonWindow(month, today), [month, today])
  const prev = useAsync(() => api.summary({ from: cmp.from, to: cmp.to }), [cmp.from, cmp.to])
  const year = month.slice(0, 4)
  const yearTrend = useAsync(() => api.trends({ from: `${year}-01-01`, to: `${year}-12-31`, granularity: 'month' }), [year])

  // While another month loads, the last answer is a different month's: show nothing of it.
  const pending = trends.loading || trends.refreshing
  const byDay = useMemo(
    () => pnlDays((trends.data ?? []).filter((p) => p.period >= bounds.from && p.period <= bounds.to)),
    [trends.data, bounds.from, bounds.to],
  )
  const days = useMemo(() => [...byDay.values()], [byDay])
  const s = useMemo(() => pnlStats(days), [days])
  const selected = picked && picked.startsWith(month) ? picked : defaultDay(month, byDay, today)

  // ── Against the same stretch of the month before ──
  const ps = prev.data
  const cmpLabel = cmp.partial ? `${spanLabel(cmp.from, cmp.to)} (the same days last month)` : formatMonth(cmp.from.slice(0, 7))
  const cmpShort = cmp.partial ? spanLabel(cmp.from, cmp.to) : formatMonth(cmp.from.slice(0, 7))
  const hasPrev = !!ps && ps.revenue !== 0 && s.billedDays > 0
  const prevPnl = ps ? ps.revenue - ps.cost : 0
  const pctVs = (before: number, now: number) => (before === 0 ? null : ((now - before) / Math.abs(before)) * 100)
  const prevNote = (v: string) => (ps ? `${cmpShort}: ${v}` : '')
  const marginNow = marginPct(s.total, s.revenue)
  const marginBefore = ps ? marginPct(prevPnl, ps.revenue) : null
  const portal = yearTrend.data?.find((p) => p.period === month)?.portal_expenses ?? 0
  const loading = pending

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* The first screen: the month's figures, the calendar and the picked day fill the window. */}
      <section className="flex flex-col gap-4 xl:min-h-[calc(100vh-3rem-var(--app-header-h,0px))]">
        <div className="-mb-2">
          <PageHeader
            title="P&L Calendar"
            subtitle={`Revenue billed less traffic spend, day by day · changes are against ${cmpLabel}`}
          >
            {month !== thisMonth && (
              <button type="button" onClick={() => setMonth(thisMonth)} className={cx('mr-1 text-xs', LINK)}>This month</button>
            )}
            <MonthSelector value={month} onChange={setMonth} />
          </PageHeader>
        </div>

        {trends.error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
            {trends.error}. The month&apos;s figures couldn&apos;t be loaded.{' '}
            <button type="button" onClick={trends.reload} className="font-semibold underline">Try again</button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 min-[1700px]:grid-cols-8">
          <Kpi
            label="Net P&L"
            info="Revenue billed less traffic source spend for the month (to date). Salary, portal and other expenses are not taken off."
            value={pnlMoney(s.total)}
            valueClass={tone(s.total)}
            sub={perLead(s.total, s.counted) === null ? 'No counted leads' : `${pnlMoney(perLead(s.total, s.counted)!)} per counted lead`}
            change={<Change delta={hasPrev ? s.total - prevPnl : null} text={`$${tick(Math.abs(s.total - prevPnl))}`} title={prevNote(pnlMoney(prevPnl))} />}
            loading={loading}
          />
          <Kpi
            label="Revenue billed"
            info="What the buyers were billed for the month's counted leads."
            value={money(s.revenue)}
            sub={`${plural(s.counted, 'counted lead')}`}
            change={<Change delta={hasPrev ? pctVs(ps!.revenue, s.revenue) : null} text={`${Math.abs(pctVs(ps?.revenue ?? 0, s.revenue) ?? 0).toFixed(1)}%`} title={prevNote(money(ps?.revenue ?? 0))} />}
            loading={loading}
          />
          <Kpi
            label="Traffic spend"
            info="What the traffic sources cost for the month. Falling spend is good news."
            value={money(s.cost)}
            sub={perLead(s.cost, s.counted) === null ? 'No counted leads' : `${money(perLead(s.cost, s.counted)!)} per counted lead`}
            change={<Change delta={hasPrev ? pctVs(ps!.cost, s.cost) : null} text={`${Math.abs(pctVs(ps?.cost ?? 0, s.cost) ?? 0).toFixed(1)}%`} downGood title={prevNote(money(ps?.cost ?? 0))} />}
            loading={loading}
          />
          <Kpi
            label="Margin"
            info="Net P&L as a share of revenue billed. Portal expenses are entered per month on the Portal Expenses page; the line under the figure takes them off too."
            value={pct1(marginNow)}
            valueClass={marginNow !== null && marginNow < 0 ? 'text-red-400' : undefined}
            sub={portal > 0 ? `${pnlMoney(s.total - portal)} after ${money(portal)} portal` : 'of revenue billed'}
            change={<Change delta={hasPrev && marginNow !== null && marginBefore !== null ? marginNow - marginBefore : null} text={`${Math.abs((marginNow ?? 0) - (marginBefore ?? 0)).toFixed(1)} pts`} title={prevNote(pct1(marginBefore))} />}
            loading={loading}
          />
          <Kpi
            label="Win rate"
            info="The share of billed days that made money."
            value={s.winRate === null ? '—' : `${s.winRate.toFixed(0)}%`}
            valueClass={s.winRate === null ? undefined : s.winRate >= 50 ? 'text-emerald-400' : 'text-red-400'}
            sub={`${num(s.upDays)} up · ${num(s.downDays)} down of ${plural(s.billedDays, 'billed day')}`}
            loading={loading}
          />
          <Kpi
            label="Average day"
            info="Net P&L per billed day. Profit factor is what the winning days made for every dollar the losing days lost — above 1 the month is ahead."
            value={s.average === null ? '—' : pnlMoney(s.average)}
            valueClass={s.average === null ? undefined : tone(s.average)}
            sub={s.profitFactor !== null ? `Profit factor ${s.profitFactor.toFixed(2)}` : s.billedDays ? 'No losing day' : 'No billed day'}
            loading={loading}
          />
          <Kpi
            label="Best day"
            info="The billed day with the highest P&L."
            value={s.best ? pnlMoney(s.best.pnl) : '—'}
            valueClass={s.best ? tone(s.best.pnl) : undefined}
            sub={s.best ? `${dayShort(s.best.day)} · ${money(s.best.revenue)} billed` : 'No billed day'}
            loading={loading}
          />
          <Kpi
            label="Worst day"
            info="The billed day with the lowest P&L."
            value={s.worst ? pnlMoney(s.worst.pnl) : '—'}
            valueClass={s.worst ? tone(s.worst.pnl) : undefined}
            sub={s.worst ? `${dayShort(s.worst.day)} · ${money(s.worst.cost)} spent` : 'No billed day'}
            loading={loading}
          />
        </div>

        {/* The calendar takes what is left of the window; the day panel scrolls beside it
            ([contain:size] keeps a long panel from stretching the row). */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_24rem] 2xl:grid-cols-[minmax(0,1fr)_27rem]">
          <CalendarCard month={month} byDay={byDay} stats={s} today={today} selected={selected} onSelect={setPicked} pending={pending} />
          <div className="min-w-0 xl:overflow-y-auto xl:[contain:size]">
            <DayPanel iso={selected} day={pending ? undefined : byDay.get(selected)} month={month} today={today} onSelect={setPicked} />
          </div>
        </div>
      </section>

      {/* The month in shape: how it ran, which weekdays carry it, and the year around it. */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0 lg:col-span-2 xl:col-span-1">
          <RunningCard month={month} byDay={byDay} today={today} pending={pending} />
        </div>
        <WeekdayCard days={days} pending={pending} />
        <YearCard
          year={year}
          month={month}
          thisMonth={thisMonth}
          points={yearTrend.data ?? []}
          loading={yearTrend.loading}
          error={yearTrend.error}
          onPick={setMonth}
        />
      </section>
    </div>
  )
}
