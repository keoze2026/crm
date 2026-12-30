import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { daysAgo, thisYearRange, today } from '../lib/format'
import { Button, cx, Input } from './ui'

export interface Range {
  from: string
  to: string
}
// The default value for a Range is `todayRange()` in lib/format — it lives there rather
// than here because this module may only export components (react-refresh).

// ─── Helpers ──────────────────────────────────────────────────────────────────

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}
function isBetween(d: Date, from: Date, to: Date) { return d > from && d < to }
function daysInMonth(y: number, m: number) { return new Date(y, m + 1, 0).getDate() }
function firstDayOfMonth(y: number, m: number) { return (new Date(y, m, 1).getDay() + 6) % 7 }
function toDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December']
const DAYS   = ['MON','TUE','WED','THU','FRI','SAT','SUN']

/**
 * Whole-calendar-month bounds, `delta` months from the current one. Local parts, matching
 * `today()` — a UTC-derived month would roll over a day early for US users each evening.
 */
function monthBounds(delta: number): Range {
  const now = new Date()
  const first = new Date(now.getFullYear(), now.getMonth() + delta, 1)
  const last = new Date(now.getFullYear(), now.getMonth() + delta + 1, 0)
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return { from: iso(first), to: iso(last) }
}

const PRESETS = [
  { label: 'Today',        range: (): Range => ({ from: today(), to: today() }) },
  { label: 'Yesterday',    range: (): Range => { const d = daysAgo(1); return { from: d, to: d } } },
  { label: 'Last 7 days',  range: (): Range => ({ from: daysAgo(6),  to: today() }) },
  { label: 'Last 30 days', range: (): Range => ({ from: daysAgo(29), to: today() }) },
  { label: 'Last 90 days', range: (): Range => ({ from: daysAgo(89), to: today() }) },
  { label: 'This month',   range: (): Range => ({ from: `${today().slice(0,7)}-01`, to: today() }) },
  // The whole of last month, end included — "This month" stops at today, but a finished
  // month has no reason to.
  { label: 'Last month',   range: (): Range => monthBounds(-1) },
  // The year to date, like "This month": it stops at today.
  { label: 'This year',    range: (): Range => thisYearRange() },
]

/**
 * The last entry of the list: dates of the user's own choosing, typed into (or picked in) a
 * From and a To box. It is also what the list reads whenever the dates match none of the
 * presets — a range clicked out on the calendar is a custom date too.
 */
const CUSTOM = 'Custom date'

// ─── Calendar ─────────────────────────────────────────────────────────────────

function Calendar({ year, month, selecting, from, to, hover, onDayClick, onDayHover, onPrev, onNext }: {
  year: number; month: number; selecting: 'from' | 'to'
  from: string; to: string; hover: string
  onDayClick: (iso: string) => void; onDayHover: (iso: string) => void
  onPrev: () => void; onNext: () => void
}) {
  const fromD  = from  ? toDate(from)  : null
  const toD    = to    ? toDate(to)    : null
  const hoverD = hover ? toDate(hover) : null
  const todayD = toDate(today())
  const first   = firstDayOfMonth(year, month)
  const numDays = daysInMonth(year, month)
  const cells: (number | null)[] = [...Array(first).fill(null), ...Array.from({ length: numDays }, (_, i) => i + 1)]
  while (cells.length % 7 !== 0) cells.push(null)

  return (
    <div className="select-none">
      {/* Month nav */}
      <div className="mb-3 flex items-center justify-between">
        <button onClick={onPrev} className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-white/[0.06] hover:text-slate-200">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <span className="text-sm font-semibold text-slate-100">{MONTHS[month]} {year}</span>
        <button onClick={onNext} className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-white/[0.06] hover:text-slate-200">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 18 15 12 9 6"/></svg>
        </button>
      </div>

      {/* Day headers */}
      <div className="mb-1 grid grid-cols-7 text-center">
        {DAYS.map((d) => <div key={d} className="py-1 text-[10px] font-semibold tracking-wide text-slate-400">{d}</div>)}
      </div>

      {/* Day cells */}
      <div className="grid grid-cols-7">
        {cells.map((day, idx) => {
          if (!day) return <div key={idx} />
          const iso = `${year}-${String(month + 1).padStart(2,'0')}-${String(day).padStart(2,'0')}`
          const d   = new Date(year, month, day)
          const isFrom  = fromD && sameDay(d, fromD)
          const isTo    = toD   && sameDay(d, toD)
          const isToday = sameDay(d, todayD)
          let inRange = false
          if (fromD && toD) inRange = isBetween(d, fromD, toD)
          else if (fromD && hoverD && selecting === 'to') inRange = isBetween(d, fromD, hoverD)
          return (
            <button key={idx} onClick={() => onDayClick(iso)} onMouseEnter={() => onDayHover(iso)}
              className={cx(
                'flex h-9 w-full items-center justify-center text-sm transition-colors',
                inRange  && 'bg-white/[0.06] text-brand',
                isFrom   && 'rounded-l-full bg-brand text-white hover:bg-brand-dark',
                isTo     && 'rounded-r-full bg-brand text-white hover:bg-brand-dark',
                isFrom && isTo && 'rounded-full',
                !isFrom && !isTo && !inRange && 'rounded-full text-slate-200 hover:bg-white/[0.06]',
                isToday && !isFrom && !isTo && 'font-bold text-brand underline underline-offset-2',
              )}>
              {day}
            </button>
          )
        })}
      </div>
    </div>
  )
}

// ─── DateRangeControl ─────────────────────────────────────────────────────────

/**
 * The app-wide date pill: calendar glyph, "YYYY-MM-DD ~ YYYY-MM-DD", chevron. Every page's
 * date filter is one of these (the month and day pickers borrow the same classes), so a
 * range reads the same wherever it sits. Exported for the sibling pickers.
 */
// eslint-disable-next-line react-refresh/only-export-components
export const DATE_PILL =
  'flex h-10 items-center gap-2 rounded-lg border border-white/10 bg-[#0a0e17] px-3 text-sm font-medium '
  + 'text-slate-100 transition-colors hover:border-white/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40'

/** The calendar glyph on a date pill. */
export function CalendarGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="shrink-0 text-slate-300" aria-hidden>
      <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>
    </svg>
  )
}

/** The chevron on a date pill; it turns when the picker is open. */
export function PillChevron({ open, className }: { open: boolean; className?: string }) {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      className={cx('shrink-0 text-slate-400 transition-transform', open && 'rotate-180', className)} aria-hidden>
      <polyline points="6 9 12 15 18 9"/>
    </svg>
  )
}

export function DateRangeControl({ value, onChange, tone = 'light' }: {
  value: Range
  onChange: (r: Range) => void
  /**
   * Every tone is the same pill now (the design shows one date control app-wide). 'field'
   * and 'night' only stretch it to fill its column, for the Dashboard's filter rail; the
   * others size to their text.
   */
  tone?: 'light' | 'dark' | 'field' | 'night'
}) {
  const [open,        setOpen]        = useState(false)
  const [draft,       setDraft]       = useState<Range>(value)
  const [selecting,   setSelecting]   = useState<'from' | 'to'>('from')
  const [hover,       setHover]       = useState('')
  const [dropPos,     setDropPos]     = useState({ top: 0, left: 0, width: 320 })
  const [presetOpen,  setPresetOpen]  = useState(false)
  // "Custom date" was picked from the list: keep its boxes up even while the dates still
  // happen to match a preset.
  const [custom,      setCustom]      = useState(false)

  const wrapRef    = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const now = new Date()
  const [year,  setYear]  = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth())

  useEffect(() => { setDraft(value) }, [value.from, value.to])

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return
    const r = triggerRef.current.getBoundingClientRect()
    const margin = 8
    // Shrink to fit narrow screens so the calendar never overflows the viewport.
    const width = Math.min(320, window.innerWidth - margin * 2)
    const estHeight = 530 // presets + custom date boxes + calendar + footer
    // Align under the trigger, then clamp inside the viewport horizontally.
    let left = r.left
    if (left + width > window.innerWidth - margin) left = window.innerWidth - margin - width
    if (left < margin) left = margin
    // Open below; flip above when there isn't room and the space above is larger.
    let top = r.bottom + 6
    if (top + estHeight > window.innerHeight && r.top - estHeight - 6 > 0) top = r.top - estHeight - 6
    setDropPos({ top: top + window.scrollY, left: left + window.scrollX, width })
  }, [open])

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      const target = e.target as Node
      if (wrapRef.current?.contains(target)) return
      const portal = document.querySelector('[data-datepicker]')
      if (portal?.contains(target)) return
      setOpen(false)
      setPresetOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  const handleDayClick = (iso: string) => {
    if (selecting === 'from') {
      setDraft({ from: iso, to: '' })
      setSelecting('to')
    } else {
      // Clicking the same day twice → apply as a single-day range immediately
      if (iso === draft.from) {
        onChange({ from: iso, to: iso })
        setOpen(false)
        setPresetOpen(false)
        setSelecting('from')
        return
      }
      if (draft.from && iso < draft.from) setDraft({ from: iso, to: draft.from })
      else setDraft((d) => ({ ...d, to: iso }))
      setSelecting('from')
    }
  }

  const handlePreset = (range: Range) => {
    setDraft(range)
    setSelecting('from')
    setPresetOpen(false)
    setCustom(false)
  }

  /** "Custom date" picked from the list: the dates stay as they are, ready to be typed over. */
  const handleCustom = () => {
    setCustom(true)
    setSelecting('from')
    setPresetOpen(false)
  }

  /**
   * A date typed into (or picked in) one of the Custom date boxes. The other end is pulled
   * along rather than left before the start or after the end, and the calendar turns to the
   * month typed so the range can be seen.
   */
  const handleTyped = (end: 'from' | 'to', iso: string) => {
    setSelecting('from')
    setDraft((d) => {
      if (end === 'from') return { from: iso, to: iso && d.to && d.to < iso ? iso : d.to }
      return { from: iso && d.from && d.from > iso ? iso : d.from, to: iso }
    })
    if (iso) {
      const shown = toDate(iso)
      setYear(shown.getFullYear())
      setMonth(shown.getMonth())
    }
  }

  const handleApply = () => {
    onChange({ from: draft.from || today(), to: draft.to || draft.from || today() })
    setOpen(false)
    setPresetOpen(false)
  }

  const handleCancel = () => {
    setDraft(value)
    setSelecting('from')
    setOpen(false)
    setPresetOpen(false)
    setCustom(false)
  }

  // Determine active preset label for the dropdown button
  const activePreset = PRESETS.find((p) => {
    const r = p.range()
    return r.from === draft.from && r.to === draft.to
  })
  // Custom date shows when it was picked from the list, and whenever no preset fits the dates.
  const showCustom = custom || !activePreset

  // Always both ends, even for a single day ("2026-11-24 ~ 2026-11-24"), as the design shows.
  const triggerLabel = value.from ? `${value.from} ~ ${value.to || value.from}` : 'Select date range'
  const fill = tone === 'field' || tone === 'night'

  const dropdown = (
    <div
      data-datepicker
      className="overflow-y-auto rounded-2xl border border-white/10 bg-[#0a0e17] shadow-2xl"
      style={{ position: 'absolute', top: dropPos.top, left: dropPos.left, width: dropPos.width, maxHeight: 'calc(100vh - 16px)', zIndex: 9999 }}
    >
      <div className="p-4">
        {/* Presets dropdown */}
        <div className="relative mb-4">
          <button
            onClick={() => setPresetOpen((o) => !o)}
            className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm font-medium text-slate-200 hover:bg-white/[0.06]"
          >
            <span>{showCustom ? CUSTOM : activePreset?.label}</span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              className={cx('transition-transform', presetOpen && 'rotate-180')}>
              <polyline points="6 9 12 15 18 9"/>
            </svg>
          </button>
          {presetOpen && (
            <div className="absolute left-0 right-0 top-full z-10 mt-1 overflow-hidden rounded-xl border border-white/10 bg-[#0a0e17] shadow-lg">
              {PRESETS.map((p) => {
                const r = p.range()
                const active = !showCustom && r.from === draft.from && r.to === draft.to
                return (
                  <button key={p.label} onClick={() => handlePreset(r)}
                    className={cx(
                      'w-full px-3 py-2 text-left text-sm transition-colors',
                      active ? 'bg-brand text-white' : 'text-slate-200 hover:bg-white/[0.03]',
                    )}>
                    {p.label}
                  </button>
                )
              })}
              <button onClick={handleCustom}
                className={cx(
                  'w-full border-t border-white/[0.06] px-3 py-2 text-left text-sm transition-colors',
                  showCustom ? 'bg-brand text-white' : 'text-slate-200 hover:bg-white/[0.03]',
                )}>
                {CUSTOM}
              </button>
            </div>
          )}
        </div>

        {/* Custom date: the two ends, typed or picked */}
        {showCustom && (
          <div className="mb-4 grid grid-cols-2 gap-2">
            <Input type="date" label="From" value={draft.from} max={draft.to || undefined}
              onChange={(e) => handleTyped('from', e.target.value)} className="px-2 tabular-nums" />
            <Input type="date" label="To" value={draft.to} min={draft.from || undefined}
              onChange={(e) => handleTyped('to', e.target.value)} className="px-2 tabular-nums" />
          </div>
        )}

        {/* Calendar */}
        <Calendar
          year={year} month={month} selecting={selecting}
          from={draft.from} to={draft.to} hover={hover}
          onDayClick={handleDayClick} onDayHover={setHover}
          onPrev={() => { if (month === 0) { setMonth(11); setYear(y => y - 1) } else setMonth(m => m - 1) }}
          onNext={() => { if (month === 11) { setMonth(0);  setYear(y => y + 1) } else setMonth(m => m + 1) }}
        />

        {/* Hint */}
        <p className="mt-2 text-center text-[11px] text-slate-400">
          {selecting === 'from'
            ? 'Click a day to start. Click the same day twice for a single day.'
            : draft.from
              ? <>Click end date — or <button className="font-medium text-brand underline" onClick={() => { onChange({ from: draft.from, to: draft.from }); setOpen(false); setPresetOpen(false); setSelecting('from') }}>use {draft.from} only</button></>
              : 'Click a day to start.'}
        </p>

        {/* Footer */}
        <div className="mt-3 flex items-center justify-end gap-2 border-t border-white/[0.06] pt-3">
          <Button variant="secondary" onClick={handleCancel}>Cancel</Button>
          <Button variant="dark" onClick={handleApply} disabled={!draft.from}>Apply</Button>
        </div>
      </div>
    </div>
  )

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => { setDraft(value); setCustom(false); setOpen((o) => !o) }}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cx(DATE_PILL, fill && 'w-full')}
      >
        <CalendarGlyph />
        <span className={cx('whitespace-nowrap', fill && 'truncate')}>{triggerLabel}</span>
        <PillChevron open={open} className={cx(fill && 'ml-auto')} />
      </button>

      {open && createPortal(dropdown, document.body)}
    </div>
  )
}

// ─── Standalone filter pair ───────────────────────────────────────────────────

export function DateRangeFilter({ from, to, onFromChange, onToChange }: {
  from: string; to: string; onFromChange: (iso: string) => void; onToChange: (iso: string) => void
}) {
  return (
    <DateRangeControl
      value={{ from, to }}
      onChange={(r) => { onFromChange(r.from); onToChange(r.to) }}
    />
  )
}

// ─── Download button ──────────────────────────────────────────────────────────

export function DownloadButton({ href, filename, children }: { href: string; filename?: string; children: React.ReactNode }) {
  return (
    <a href={href} download={filename ?? ''}>
      <Button variant="secondary">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
        </svg>
        {children}
      </Button>
    </a>
  )
}