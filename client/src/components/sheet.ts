import type { KeyboardEvent } from 'react'
import { cx } from './ui'

/**
 * The spreadsheet look the Queues, Review and Staff sheets share, in the Keoze dark theme:
 * a navy head, near-black body rows, hairline gridlines, a slightly raised Sr. No. band.
 * Kept in one place so a new sheet can't drift from the ones already printed.
 */

/** The sheet palette, named so a sheet that paints its own cells uses the same values. */
export const SHEET = {
  /** Head row and the bands between runs of rows. */
  head: '#132a52',
  /** The head's hover shade (action buttons). */
  headHover: '#1b3a6b',
  /** A saved row. */
  row: '#0a0e17',
  /** The trailing add row, a shade lighter so it reads as not-yet-saved. */
  addRow: '#0d1322',
  /** The Sr. No. column. */
  idx: '#0f1a2e',
} as const

/**
 * The table itself. `table-fixed` is the important part: with it the `<colgroup>` widths
 * are binding, so one long note or department name wraps inside its column instead of
 * stretching it and squeezing everything else. Add a `min-w-*` per sheet for the width
 * below which it should scroll rather than crush.
 */
export const tableCls =
  'w-full table-fixed border-collapse text-xs [&_td]:border [&_td]:border-white/[0.08] '
  + '[&_th]:border [&_th]:border-white/[0.08] [&_td]:break-words'

export const headCls = 'px-2 py-1.5 text-center text-[11px] font-bold uppercase tracking-wide'
export const cellCls = 'px-1.5 py-0.5'

/** The Sr. No. column — the label band down the left edge. */
export const idxCell = cx(cellCls, 'bg-[#0f1a2e] text-center text-xs font-bold text-blue-200')

/** A saved row. */
export const rowCls = 'bg-[#0a0e17] text-slate-100'
/** The trailing "add one" row, a shade lighter so it reads as not-yet-saved. */
export const addRowCls = 'bg-[#0d1322] text-slate-100'
/** A full-width band naming the run of rows beneath it. */
export const bandCls = 'bg-[#132a52] text-white'
/** The head row. */
export const theadCls = 'bg-[#132a52] text-center text-[11px] font-bold uppercase tracking-wide text-white'

/** Any editable cell control. */
export const fieldCls =
  'w-full rounded border border-white/10 bg-[#05070c] px-1.5 py-0.5 text-xs text-slate-100 '
  + 'placeholder:text-slate-500 focus:border-blue-500/70 focus:outline-none focus:ring-1 focus:ring-blue-500/30'

/**
 * A date cell. A native date field is wider than it looks — "mm/dd/yyyy" plus the calendar
 * button — and in a narrow column the browser clips the year rather than shrinking it. So
 * the padding is pulled in, the digits go a size down, and the calendar button is shrunk,
 * which is enough for the whole date to show in a ~10% column of a wide sheet.
 */
export const dateFieldCls = cx(
  fieldCls,
  'px-1 text-[11px] tabular-nums',
  '[&::-webkit-calendar-picker-indicator]:m-0 [&::-webkit-calendar-picker-indicator]:h-3',
  '[&::-webkit-calendar-picker-indicator]:w-3 [&::-webkit-calendar-picker-indicator]:p-0',
  '[&::-webkit-calendar-picker-indicator]:opacity-60',
)

/** The small square action button at the end of a row. */
export const addBtnCls =
  'flex h-5 w-5 items-center justify-center rounded bg-blue-600 text-white transition-colors '
  + 'hover:bg-blue-500 disabled:bg-white/10 disabled:text-slate-500'
export const removeBtnCls =
  'flex h-5 w-5 items-center justify-center rounded border border-white/15 bg-white/[0.04] text-slate-300 '
  + 'transition-colors hover:border-red-500 hover:bg-red-600 hover:text-white'

const stroke = {
  fill: 'none' as const, stroke: 'currentColor', strokeWidth: 2.4,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
}

export const sheetStroke = stroke

/**
 * True when this Enter should complete the row it lands in, the same as clicking its
 * plus. It leaves alone a focused button (Enter already clicks it, so this would add
 * twice), a text area (Enter is a new line there), any key a field inside has already
 * handled with preventDefault, such as a picker's own "add a name" box, and a key typed
 * in a panel that only belongs to the row in React's tree: a picker's floating list is
 * drawn outside the table, and Enter in its search box is not Enter on the row beneath.
 */
export const isEnterSubmit = (e: KeyboardEvent): boolean => {
  if (e.key !== 'Enter' || e.defaultPrevented || e.nativeEvent.isComposing) return false
  const target = e.target as HTMLElement
  if (!e.currentTarget.contains(target)) return false
  if (target.closest('button, textarea')) return false
  e.preventDefault()
  return true
}

// ── Enter on a row ──────────────────────────────────────────────────────────────
//
// One rule on every sheet: Enter finishes the row being typed in and puts the cursor at
// the start of the blank row, ready for the next entry.
//
//   `data-new-row`  on the <tr> a sheet keeps blank for the next entry (where Enter lands)
//   `data-missing`  on a <td> whose cell the row cannot be saved without, while it is empty
//
// Both are plain attributes so the rule needs nothing from a sheet but its markup.

/** What the cursor can land in. A read-only or disabled control is skipped. */
const FIELD =
  'input:not([type="hidden"]):not([readonly]):not(:disabled), select:not(:disabled), '
  + 'textarea:not(:disabled), button:not(:disabled)'

const firstField = (within: Element | null | undefined): HTMLElement | null =>
  within?.querySelector<HTMLElement>(FIELD) ?? null

/**
 * Put the cursor in the first cell of the blank row that follows `from` — its own band's
 * on a sheet with a blank row per department, the sheet's last otherwise.
 *
 * A row that has just saved may be swapped for a fresh one a moment later, when the sheet
 * re-renders (the billing sheet drops the draft it recorded; the vendor sheet remounts its
 * add row). That takes the cursor's row out from under it, so for a moment afterwards the
 * cursor follows on to the row that replaced it. It only ever follows a cursor that fell
 * off the page — one the user has put somewhere else is left where they put it.
 */
export function focusNewRow(from: Element): void {
  const table = from.closest('table')
  const row = from.closest('tr')
  if (!table) return

  const land = () => {
    const blanks = [...table.querySelectorAll<HTMLElement>('tr[data-new-row]')]
    const next = row?.isConnected
      ? blanks.find((b) => b === row || (row.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)
      : undefined
    const target = next ?? blanks[blanks.length - 1]
    const field = firstField(target)
    if (field) { field.focus(); return }
    // No blank row to go to (a searched or read-only view): leaving the cell is what
    // saves a row, so Enter still commits what was typed.
    const active = document.activeElement
    if (active instanceof HTMLElement && row?.contains(active)) active.blur()
  }

  land()
  const fellOff = () => document.activeElement === null || document.activeElement === document.body
  const watch = new MutationObserver(() => { if (fellOff()) land() })
  watch.observe(table, { childList: true, subtree: true })
  setTimeout(() => watch.disconnect(), 500)
}

/**
 * Enter in a sheet row.
 *
 * On a saved row, pass nothing: the cursor moves to the blank row, and leaving the row is
 * what saves it — the same save, with the same failure handling, as clicking away.
 *
 * On the blank row, pass its `add`. The cursor moves on only once `add` answers `true`,
 * so a row the server refused stays under the cursor with what was typed still in it.
 *
 * Either way, a row with a required cell still empty (`data-missing`) is not saved or
 * left: the cursor goes to that cell instead, which shows what the row is waiting for.
 */
export function enterRow(e: KeyboardEvent<HTMLTableRowElement>, add?: () => unknown): void {
  if (!isEnterSubmit(e)) return
  // Read now: React clears currentTarget once the handler returns.
  const row = e.currentTarget
  const missing = firstField(row.querySelector('[data-missing]'))
  if (missing) { missing.focus(); return }
  if (!add) { focusNewRow(row); return }
  void Promise.resolve(add()).then((saved) => { if (saved === true) focusNewRow(row) })
}

/** The `data-missing` marker for a required cell, present only while the cell is empty. */
export const missingWhen = (empty: boolean): { 'data-missing'?: '' } => (empty ? { 'data-missing': '' } : {})
