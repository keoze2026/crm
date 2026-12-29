import { useEffect, useRef, useState } from 'react'
import { CalendarGlyph, DATE_PILL, PillChevron } from './DateRange'
import { cx } from './ui'

const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December']
const MONTHS_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

/** Current month as "YYYY-MM" (local). */
// eslint-disable-next-line react-refresh/only-export-components
export function currentMonth(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** Shift a "YYYY-MM" value by n months. */
// eslint-disable-next-line react-refresh/only-export-components
export function shiftMonth(value: string, n: number): string {
  const [y, m] = value.split('-').map(Number)
  const d = new Date(y, m - 1 + n, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** "2026-03" -> "March 2026". */
// eslint-disable-next-line react-refresh/only-export-components
export function formatMonth(value: string): string {
  const [y, m] = value.split('-').map(Number)
  return `${MONTHS[m - 1]} ${y}`
}

const chevron = (dir: 'left' | 'right') => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points={dir === 'left' ? '15 18 9 12 15 6' : '9 18 15 12 9 6'} />
  </svg>
)

/** "2026-03" -> "2026-03-01 ~ 2026-03-31": the month as the app-wide date pill writes a range. */
// eslint-disable-next-line react-refresh/only-export-components
export function formatMonthRange(value: string): string {
  const [y, m] = value.split('-').map(Number)
  const last = new Date(y, m, 0).getDate()
  const mm = String(m).padStart(2, '0')
  return `${y}-${mm}-01 ~ ${y}-${mm}-${String(last).padStart(2, '0')}`
}

const stepBtn = 'flex h-10 w-10 items-center justify-center rounded-lg border border-white/10 bg-[#0a0e17] text-slate-300 transition-colors hover:border-white/20 hover:text-slate-100'

/** A run of whole months, both ends "YYYY-MM" — what the Range tab picks. */
export interface MonthRange { from: string; to: string }

const ym = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`

/** The Range tab's one-click spans, as first and last month numbers. */
const SPANS: { label: string; title: string; from: number; to: number }[] = [
  { label: 'Q1', title: 'January – March', from: 1, to: 3 },
  { label: 'Q2', title: 'April – June', from: 4, to: 6 },
  { label: 'Q3', title: 'July – September', from: 7, to: 9 },
  { label: 'Q4', title: 'October – December', from: 10, to: 12 },
  { label: 'H1', title: 'January – June', from: 1, to: 6 },
  { label: 'H2', title: 'July – December', from: 7, to: 12 },
]

/**
 * Month picker: prev/next chevrons around a label that opens a year-stepper +
 * 12-month grid popover. Value/onChange use the "YYYY-MM" format.
 *
 * `label` replaces the pill's text while the page is showing something wider than the
 * month (the P&L Sheet's year to date, or a range of months); no month is marked as picked
 * then, and stepping or picking one still calls onChange as usual.
 *
 * `onRange` turns on range picking, for a page that can show several months as one (the
 * P&L Sheet): the popover gains a Month / Range switch. Month is the picker as it always
 * was. Range offers the quarters and halves of the year shown in one click, and any other
 * run of months by clicking its first month and then its last. `range` is the run on
 * screen, if any, and `onStep` takes over the chevrons while it is (the next quarter after
 * a quarter, rather than the next month).
 */
export function MonthSelector({ value, onChange, label, range, onRange, onStep }: {
  value: string
  onChange: (v: string) => void
  label?: string
  range?: MonthRange | null
  onRange?: (from: string, to: string) => void
  onStep?: (direction: -1 | 1) => void
}) {
  const [open, setOpen] = useState(false)
  // Year shown in the popover. null = follow the selected value's year, so the grid
  // opens on the current selection; the stepper below sets an explicit override.
  const [yearOverride, setYearOverride] = useState<number | null>(null)
  // Which tab is showing; null = the one that matches what is on screen.
  const [tabOverride, setTabOverride] = useState<'month' | 'range' | null>(null)
  // The first month clicked of a range still waiting for its last.
  const [anchor, setAnchor] = useState<string | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  const selYear = Number(value.split('-')[0])
  const selMonth = Number(value.split('-')[1])
  const tab = onRange ? tabOverride ?? (range ? 'range' : 'month') : 'month'
  const pickYear = yearOverride ?? (tab === 'range' && range ? Number(range.from.slice(0, 4)) : selYear)

  // Closing drops the overrides so the next open starts from the selection again.
  const close = () => { setOpen(false); setYearOverride(null); setTabOverride(null); setAnchor(null) }

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  const pickRange = (from: string, to: string) => {
    onRange?.(from <= to ? from : to, from <= to ? to : from)
    close()
  }

  /** A click on the Range grid: the first sets the start, the second closes the range. */
  const clickRangeMonth = (month: string) => {
    if (anchor === null) setAnchor(month)
    else pickRange(anchor, month)
  }

  const step = (direction: -1 | 1) => (onStep ? onStep(direction) : onChange(shiftMonth(value, direction)))

  return (
    <div ref={wrapRef} className="relative flex flex-wrap items-center gap-1.5">
      <button onClick={() => step(-1)} aria-label={onStep ? 'Previous period' : 'Previous month'} className={stepBtn}>
        {chevron('left')}
      </button>

      <button
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={label ?? formatMonth(value)}
        className={cx(DATE_PILL, 'min-w-0 flex-1 sm:flex-none')}
      >
        <CalendarGlyph />
        <span className="whitespace-nowrap">{label ?? formatMonthRange(value)}</span>
        <PillChevron open={open} />
      </button>

      <button onClick={() => step(1)} aria-label={onStep ? 'Next period' : 'Next month'} className={stepBtn}>
        {chevron('right')}
      </button>

      {open && (
        <div className="glass-strong absolute right-0 top-full z-50 mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-2xl border border-white/10 p-3 shadow-2xl shadow-slate-900/20">
          {/* Month / Range switch — only where the page can show a range */}
          {onRange && (
            <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg border border-white/10 p-0.5" role="tablist">
              {(['month', 'range'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  onClick={() => { setTabOverride(t); setAnchor(null) }}
                  className={cx(
                    'rounded-md py-1 text-xs font-semibold transition-colors',
                    tab === t ? 'bg-brand text-white' : 'text-slate-300 hover:bg-white/[0.05]',
                  )}
                >
                  {t === 'month' ? 'Month' : 'Range'}
                </button>
              ))}
            </div>
          )}

          {/* Year stepper */}
          <div className="mb-3 flex items-center justify-between">
            <button onClick={() => { setYearOverride(pickYear - 1); setAnchor(null) }} aria-label="Previous year"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.05] hover:text-slate-100">
              {chevron('left')}
            </button>
            <span className="text-sm font-semibold text-slate-100">{pickYear}</span>
            <button onClick={() => { setYearOverride(pickYear + 1); setAnchor(null) }} aria-label="Next year"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.05] hover:text-slate-100">
              {chevron('right')}
            </button>
          </div>

          {/* Quarters and halves of the year shown, one click each */}
          {tab === 'range' && (
            <div className="mb-2 grid grid-cols-6 gap-1">
              {SPANS.map((span) => {
                const active = anchor === null && range?.from === ym(pickYear, span.from) && range?.to === ym(pickYear, span.to)
                return (
                  <button
                    key={span.label}
                    type="button"
                    title={`${span.title} ${pickYear}`}
                    onClick={() => pickRange(ym(pickYear, span.from), ym(pickYear, span.to))}
                    className={cx(
                      'rounded-md border py-1 text-xs font-semibold transition-colors',
                      active ? 'border-brand bg-brand text-white' : 'border-white/10 text-slate-200 hover:bg-white/[0.05]',
                    )}
                  >
                    {span.label}
                  </button>
                )
              })}
            </div>
          )}

          {/* Month grid */}
          <div className="grid grid-cols-3 gap-1.5">
            {MONTHS_SHORT.map((name, i) => {
              const month = ym(pickYear, i + 1)
              const active = tab === 'range'
                ? (anchor !== null ? month === anchor : !!range && month >= range.from && month <= range.to)
                : label === undefined && pickYear === selYear && i + 1 === selMonth
              return (
                <button
                  key={name}
                  onClick={() => {
                    if (tab === 'range') { clickRangeMonth(month); return }
                    onChange(month)
                    close()
                  }}
                  className={cx(
                    'rounded-lg py-2 text-sm font-medium transition-colors',
                    active
                      ? 'bg-brand text-white shadow-lg shadow-slate-900/25'
                      : 'text-slate-200 hover:bg-white/[0.05]',
                  )}
                >
                  {name}
                </button>
              )
            })}
          </div>

          {tab === 'range' && (
            <p className="mt-2 text-[11px] text-slate-400">
              {anchor === null
                ? 'Pick a quarter or half, or click the first month of a range.'
                : `From ${formatMonth(anchor)} — now click the last month.`}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
