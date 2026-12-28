import { useRef, type KeyboardEvent } from 'react'
import { api } from '../api/client'
import { money2, num } from '../lib/format'
import {
  PNL_FIELDS, PNL_LABELS, PNL_SOURCE_LABELS, cellChange, cellText, dayLabel, parseField, pnlTotals, weekdayLabel,
  type PnlCell, type PnlField, type PnlRow,
} from '../lib/pnlSheet'
import { useServerDraft } from '../lib/useServerDraft'
import type { PnlTyped } from '../types'
import { cellCls, fieldCls, headCls, idxCell, isEnterSubmit, removeBtnCls, rowCls, tableCls, theadCls } from './sheet'
import { RevertIcon } from './sheetIcons'
import { cx } from './ui'

/**
 * The P&L Sheet for one month — the team's own Excel sheet, column for column, under the
 * app's names for the figures (the Excel's are in each heading's tooltip):
 *
 *   DATE · TRAFFIC SOURCE LEADS · CLIENT LEADS · DIFFERENCE · PROFIT · SOURCE
 *
 * There is a line for every day, weekends too, and no add row: the days are the rows. A
 * Saturday or Sunday reads a shade quieter, as on the Dashboard's P&L calendar, and is
 * typed into and totalled like any other day. A day that has AHT
 * Daily Billing records fills itself in; any of its three figures can be typed over, and a
 * day without records is simply typed. A row saves when focus leaves it, like every other
 * sheet. Emptying a cell drops what was typed, which brings the automatic figure back.
 *
 * DIFFERENCE is worked out (Client leads − Traffic source leads) and never typed. SOURCE says where the day's
 * figures came from and carries the one row action: put the automatic figures back.
 */
export default function PnlSheet({
  rows, today, onChanged,
}: {
  /** The month's rows, one per day. */
  rows: PnlRow[]
  /** The organisation's today, YYYY-MM-DD — its row is marked. */
  today: string
  onChanged: () => void
}) {
  const totals = pnlTotals(rows)

  return (
    <div className="overflow-x-auto">
      <table className={cx(tableCls, 'min-w-2xl')}>
        <colgroup>
          <col style={{ width: '19%' }} />
          <col style={{ width: '15%' }} />
          <col style={{ width: '15%' }} />
          <col style={{ width: '13%' }} />
          <col style={{ width: '19%' }} />
          <col style={{ width: '19%' }} />
        </colgroup>
        <thead>
          <tr className={theadCls}>
            <th className={headCls}>Date</th>
            <th className={headCls} title={'Leads the traffic sources sent that day — their final count on AHT Daily Billing ("Case in" on the Excel sheet)'}>Traffic source leads</th>
            <th className={headCls} title={'Leads billed to clients that day — their final count on AHT Daily Billing ("Case out" on the Excel sheet)'}>Client leads</th>
            <th className={headCls} title={'Client leads − Traffic source leads ("D count" on the Excel sheet)'}>Difference</th>
            <th className={headCls} title={'The day\'s profit: client billing − traffic source cost ("PPM" on the Excel sheet)'}>Profit</th>
            <th className={headCls}>Source</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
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
            <td className={headCls}>{totals.days} {totals.days === 1 ? 'day' : 'days'}</td>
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
  case_in: 'Enter the traffic source leads as a whole number, e.g. 1995.',
  case_out: 'Enter the client leads as a whole number, e.g. 2171.',
  ppm: 'Enter the profit as an amount, e.g. 14991 or -476.50.',
}

/**
 * Enter in a day's row moves down the column to the next day, the way the sheet is filled
 * in from a printed one; leaving the row is what saves it. On the last row it only saves.
 */
function enterDown(e: KeyboardEvent<HTMLTableRowElement>): void {
  if (!isEnterSubmit(e)) return
  const cell = (e.target as HTMLElement).closest('td')
  const row = e.currentTarget
  const below = cell ? row.nextElementSibling?.children[cell.cellIndex]?.querySelector<HTMLInputElement>('input') : null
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

  // What the Difference would read with the cells as they stand, so it follows the typing.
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
      <td className={cellCls}>
        <div className="flex items-center justify-between gap-1.5">
          <SourceTag row={row} />
          {typedFields.length > 0 && (
            <button
              type="button"
              onClick={revert}
              title={hasAuto ? 'Put back the AHT Daily Billing figures' : 'Clear what was typed for this day'}
              aria-label={hasAuto ? `Put back the AHT Daily Billing figures for ${dayLabel(row.day)}` : `Clear what was typed for ${dayLabel(row.day)}`}
              className={cx(removeBtnCls, 'shrink-0')}
            >
              <RevertIcon />
            </button>
          )}
        </div>
      </td>
    </tr>
  )
}

/** Where the day's figures came from, in a word. */
function SourceTag({ row }: { row: PnlRow }) {
  const tags = {
    empty: { cls: 'text-slate-600', title: 'Nothing recorded for this day yet' },
    auto: { cls: 'text-blue-300', title: 'Worked out from the AHT Daily Billing records' },
    typed: { cls: 'text-slate-300', title: 'Typed in by hand' },
    corrected: { cls: 'text-amber-300', title: 'A figure was typed over the one from AHT Daily Billing' },
  } as const
  const tag = tags[row.source]
  const label = row.source === 'empty' && row.weekend ? '' : PNL_SOURCE_LABELS[row.source]
  return <span title={tag.title} className={cx('truncate text-[11px] font-medium', tag.cls)}>{label}</span>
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
