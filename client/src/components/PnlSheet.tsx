import { Fragment, useRef, type KeyboardEvent } from 'react'
import { api } from '../api/client'
import { money2, num } from '../lib/format'
import {
  PNL_FIELDS, PNL_LABELS, cellChange, cellText, dayLabel, parseField, pnlTotals, weekdayLabel,
  type PnlCell, type PnlField, type PnlMonthGroup, type PnlRow,
} from '../lib/pnlSheet'
import { useServerDraft } from '../lib/useServerDraft'
import type { PnlTyped } from '../types'
import { bandCls, cellCls, fieldCls, headCls, idxCell, isEnterSubmit, removeBtnCls, rowCls, tableCls, theadCls } from './sheet'
import { RevertIcon } from './sheetIcons'
import { formatMonth } from './MonthSelector'
import { cx } from './ui'

/**
 * The P&L Sheet for one month — the team's own Excel sheet, column for column and under
 * its own headings (what each one means is in the heading's tooltip):
 *
 *   DATE · CASE IN · CASE OUT · D COUNT · PPM
 *
 * There is a line for every day, weekends too, and no add row: the days are the rows. A
 * Saturday or Sunday reads a shade quieter, as on the Dashboard's P&L calendar, and is
 * typed into and totalled like any other day. A day that has AHT
 * Daily Billing records fills itself in; any of its three figures can be typed over, and a
 * day without records is simply typed. A row saves when focus leaves it, like every other
 * sheet. Emptying a cell drops what was typed, which brings the automatic figure back.
 *
 * D COUNT is worked out (Case out − Case in) and never typed. Where a figure came from is
 * in its cell's tooltip, and one typed over the automatic figure is tinted. The slim last
 * column carries the one row action, as on the other sheets: put the automatic figures back.
 *
 * A period of several months (the year to date) is passed as `months` as well: each month
 * then sits under its own band, which carries the month's name and what it adds up to.
 */
export default function PnlSheet({
  rows, months, today, onChanged,
}: {
  /** The rows on the sheet, one per day. */
  rows: PnlRow[]
  /** The same rows month by month, when the sheet shows more than one month. */
  months?: PnlMonthGroup[]
  /** The organisation's today, YYYY-MM-DD — its row is marked. */
  today: string
  onChanged: () => void
}) {
  const totals = pnlTotals(rows)

  return (
    <div className="overflow-x-auto">
      <table className={cx(tableCls, 'min-w-2xl')}>
        <colgroup>
          <col style={{ width: '20%' }} />
          <col style={{ width: '19%' }} />
          <col style={{ width: '19%' }} />
          <col style={{ width: '15%' }} />
          <col style={{ width: '21%' }} />
          <col style={{ width: '6%' }} />
        </colgroup>
        <thead>
          <tr className={theadCls}>
            <th className={headCls}>Date</th>
            <th className={headCls} title="Leads the traffic sources sent that day — their final count on AHT Daily Billing">Case In</th>
            <th className={headCls} title="Leads billed to clients that day — their final count on AHT Daily Billing">Case Out</th>
            <th className={headCls} title="The difference: Case out − Case in">D Count</th>
            <th className={headCls} title="The day's profit: client billing − traffic source cost">PPM</th>
            <th className={headCls} aria-label="actions" />
          </tr>
        </thead>
        <tbody>
          {months ? months.map((group) => (
            <Fragment key={group.month}>
              <tr className={bandCls}>
                <td className="px-2 py-1 text-[11px] font-bold uppercase tracking-wide">{formatMonth(group.month)}</td>
                <td className="px-2 py-1 text-[11px] font-bold tabular-nums">{num(group.totals.caseIn)}</td>
                <td className="px-2 py-1 text-[11px] font-bold tabular-nums">{num(group.totals.caseOut)}</td>
                <td className="px-2 py-1 text-[11px] font-bold tabular-nums">{num(group.totals.dCount)}</td>
                <td className="px-2 py-1 text-[11px] font-bold tabular-nums">{money2(group.totals.ppm)}</td>
                <td />
              </tr>
              {group.rows.map((row) => (
                <Row key={row.day} row={row} isToday={row.day === today} onChanged={onChanged} />
              ))}
            </Fragment>
          )) : rows.map((row) => (
            <Row key={row.day} row={row} isToday={row.day === today} onChanged={onChanged} />
          ))}
        </tbody>
        <tfoot>
          <tr className={theadCls}>
            <td className={cx(headCls, 'text-left')}>Total</td>
            <td className={cx(headCls, 'tabular-nums')}>{num(totals.caseIn)}</td>
            <td className={cx(headCls, 'tabular-nums')}>{num(totals.caseOut)}</td>
            <td className={cx(headCls, 'tabular-nums')}>{num(totals.dCount)}</td>
            <td className={cx(headCls, 'tabular-nums')}>{money2(totals.ppm)}</td>
            <td className={headCls} />
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

type Draft = Record<PnlField, string>

const draftOf = (row: PnlRow): Draft =>
  Object.fromEntries(PNL_FIELDS.map((f) => [f, cellText(f, row.cells[f].value)])) as Draft

const INVALID: Record<PnlField, string> = {
  case_in: 'Enter Case In as a whole number, e.g. 1995.',
  case_out: 'Enter Case Out as a whole number, e.g. 2171.',
  ppm: 'Enter the PPM as an amount, e.g. 14991 or -476.50.',
}

/**
 * Enter in a day's row moves down the column to the next day, the way the sheet is filled
 * in from a printed one; leaving the row is what saves it. On the last row it only saves.
 */
function enterDown(e: KeyboardEvent<HTMLTableRowElement>): void {
  if (!isEnterSubmit(e)) return
  const cell = (e.target as HTMLElement).closest('td')
  // The next line down that can be typed into: a month's band is stepped over.
  let below: HTMLInputElement | null = null
  for (let next = e.currentTarget.nextElementSibling; cell && next && !below; next = next.nextElementSibling) {
    below = next.children[cell.cellIndex]?.querySelector<HTMLInputElement>('input') ?? null
  }
  if (below) { below.focus(); below.select() } else (e.target as HTMLElement).blur()
}

function Row({ row, isToday, onChanged }: { row: PnlRow; isToday: boolean; onChanged: () => void }) {
  const [draft, setDraft] = useServerDraft<Draft>(draftOf(row))
  const rowRef = useRef<HTMLTableRowElement>(null)
  const saving = useRef(false)

  const send = async (changes: Partial<PnlTyped>) => {
    if (saving.current) return
    saving.current = true
    try {
      await api.savePnlDay(row.day, changes)
      onChanged()
    } catch (err) { alert((err as Error).message) } finally { saving.current = false }
  }

  const save = () => {
    const changes: Partial<PnlTyped> = {}
    const next = { ...draft }
    let refused: PnlField | null = null
    for (const field of PNL_FIELDS) {
      const cell = row.cells[field]
      const change = cellChange(field, cell, draft[field])
      if (change === 'invalid') {
        refused ??= field
        next[field] = cellText(field, cell.value)
      } else if (change === 'clear') {
        changes[field] = null
        next[field] = cellText(field, cell.auto)
      } else if (change === 'none') {
        // "1,995" for 1995, or an automatic figure blanked: show the figure as the sheet writes it.
        next[field] = cellText(field, cell.value)
      } else {
        changes[field] = change
        next[field] = cellText(field, change)
      }
    }
    if (PNL_FIELDS.some((f) => next[f] !== draft[f])) setDraft(next)
    if (refused) alert(INVALID[refused])
    if (Object.keys(changes).length > 0) void send(changes)
  }

  // Save once focus has left the row entirely, not on every cell-to-cell hop.
  const onRowBlur = () => setTimeout(() => {
    if (rowRef.current && !rowRef.current.contains(document.activeElement)) save()
  }, 0)

  const typedFields = PNL_FIELDS.filter((f) => row.cells[f].typed)
  const hasAuto = PNL_FIELDS.some((f) => row.cells[f].auto !== null)

  const revert = async () => {
    const label = dayLabel(row.day)
    const question = hasAuto
      ? `Put back the AHT Daily Billing figures for ${label}? What was typed for this day is removed.`
      : `Clear the figures typed for ${label}?`
    if (!confirm(question)) return
    await send(Object.fromEntries(typedFields.map((f) => [f, null])))
  }

  // What the D Count would read with the cells as they stand, so it follows the typing.
  const typedIn = parseField('case_in', draft.case_in)
  const typedOut = parseField('case_out', draft.case_out)
  const dCount = typeof typedIn === 'number' && typeof typedOut === 'number' ? typedOut - typedIn : null
  const ppmNow = parseField('ppm', draft.ppm)

  // A figure typed over the automatic one is tinted, the way a corrected cell is marked on
  // a spreadsheet. (Alignment, borders and fills of the fields themselves are the app-wide
  // table rules in index.css — editable cells read like any other cell.)
  // A weekend with nothing on it is left blank rather than dashed: a dash says a figure is
  // missing, and on a day nobody worked none is.
  const quiet = row.weekend && row.source === 'empty'

  const figure = (field: PnlField) => (
    <td className={cx(cellCls, row.cells[field].overrides && 'bg-amber-500/15')}>
      <FigureField
        field={field}
        day={row.day}
        cell={row.cells[field]}
        value={draft[field]}
        negative={field === 'ppm' && typeof ppmNow === 'number' && ppmNow < 0}
        quiet={quiet}
        onChange={(v) => setDraft({ ...draft, [field]: v })}
      />
    </td>
  )

  return (
    <tr
      ref={rowRef}
      onBlur={onRowBlur}
      onKeyDown={enterDown}
      // A weekend is a shade apart from the working days around it. The wash is the theme's
      // own ink at a few percent, so it reads on the dark sheet and the light one alike.
      className={cx(rowCls, row.weekend && '[&>td:not(:first-child)]:bg-white/[0.045]')}
    >
      {/* The date alone, so the column lines up; the weekday is in the tooltip. */}
      <td
        className={cx(idxCell, 'whitespace-nowrap tabular-nums', isToday && 'shadow-[inset_3px_0_0_#3b82f6]')}
        title={`${weekdayLabel(row.day)}${isToday ? ' · today' : ''}`}
      >
        <span className={cx(quiet && 'text-slate-500')}>{dayLabel(row.day)}</span>
      </td>
      {figure('case_in')}
      {figure('case_out')}
      <td className={cx(cellCls, 'tabular-nums', dCount !== null && dCount < 0 && 'text-red-400')}>
        {dCount !== null ? num(dCount) : quiet ? null : <span className="text-slate-600">—</span>}
      </td>
      {figure('ppm')}
      <td className="p-0">
        <div className="flex items-center justify-center">
          {typedFields.length > 0 && (
            <button
              type="button"
              onClick={revert}
              title={hasAuto ? 'Put back the AHT Daily Billing figures' : 'Clear what was typed for this day'}
              aria-label={hasAuto ? `Put back the AHT Daily Billing figures for ${dayLabel(row.day)}` : `Clear what was typed for ${dayLabel(row.day)}`}
              className={removeBtnCls}
            >
              <RevertIcon />
            </button>
          )}
        </div>
      </td>
    </tr>
  )
}

/**
 * One editable figure. It only ever holds what could be a figure — digits, a decimal point,
 * thousands commas, a dollar sign and a leading minus — so a stray letter never lands in a
 * cell. A loss reads red; a figure typed over the automatic one names that figure in its
 * tooltip.
 */
function FigureField({
  field, day, cell, value, negative, quiet, onChange,
}: {
  field: PnlField
  day: string
  cell: PnlCell
  value: string
  negative: boolean
  /** An empty weekend day: no dash in the cell. */
  quiet: boolean
  onChange: (v: string) => void
}) {
  const money = field === 'ppm'
  const allowed = money ? /^[-−]?[$\d,.\s]*$/ : /^[\d,\s]*$/
  const autoText = cellText(field, cell.auto)
  const title = cell.overrides
    ? `Typed over ${autoText} from AHT Daily Billing — empty the cell to put it back`
    : cell.typed ? 'Typed in by hand'
    : cell.auto !== null ? 'From AHT Daily Billing — type over it to correct it'
    : undefined
  return (
    <input
      type="text"
      inputMode={money ? 'decimal' : 'numeric'}
      value={value}
      placeholder={quiet ? '' : '—'}
      title={title}
      aria-label={`${PNL_LABELS[field]}, ${dayLabel(day)}`}
      onChange={(e) => { if (allowed.test(e.target.value)) onChange(e.target.value) }}
      onFocus={(e) => e.target.select()}
      // `!`: fieldCls sets the text colour too, and a loss must win over it; and the light
      // theme paints every sheet field white, which would box out a tinted cell (a weekend,
      // a figure typed over) — the cell's own fill has to show through.
      className={cx(fieldCls, 'bg-transparent! tabular-nums', money && 'font-semibold', negative && 'text-red-400!')}
    />
  )
}
