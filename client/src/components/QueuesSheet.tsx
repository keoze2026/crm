import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api/client'
import { PerformerBadge } from '../lib/performers'
import { num } from '../lib/format'
import { anchorTo, focusQuietly, type Anchor } from '../lib/popover'
import { matches } from '../lib/queues'
import type { QueueAssignment, QueueBoard, QueueCode, StaffMember } from '../types'
import QueueChips, { type Chip } from './QueueChips'
import {
  addBtnCls, addRowCls, cellCls, fieldCls, headCls, idxCell, removeBtnCls, rowCls, sheetStroke,
  tableCls, theadCls, enterRow, missingWhen,
} from './sheet'
import { Spinner, cx } from './ui'
import { useServerDraft } from '../lib/useServerDraft'

/**
 * The Queues sheet: Sr. No. · Name · Queues · Total, keyed straight into the table.
 *
 * Name is a dropdown of the shared staff roster (managed on the Staff page); Queues is a
 * dropdown that ticks as many queue codes as you like. Sr. No. is the row.s position and
 * Total is how many queues the row holds — neither is typed, and neither is stored.
 *
 * Existing rows save as soon as you change them (the queue dropdown saves once, when it
 * closes, rather than on every tick). The trailing row adds a record.
 *
 * `rows` may be a filtered view, so each row carries the Sr. No. it has in the full sheet
 * and numbering stays stable while searching.
 */
export default function QueuesSheet({
  board, rows, people, taken, codes, filtered, onChanged,
}: {
  /** Which sheet this is — new records are filed under it. */
  board: QueueBoard
  rows: { index: number; row: QueueAssignment }[]
  people: StaffMember[]
  /** person_id → the record they hold ON THIS SHEET; they may hold one on the other too. */
  taken: Map<number, number>
  codes: QueueCode[]
  /** True while a search narrows the sheet — the totals bar says so. */
  filtered: boolean
  onChanged: () => void
}) {
  const total = rows.reduce((s, r) => s + r.row.codes.length, 0)
  // Names still free to take a record on THIS sheet — everyone else already holds one here.
  const free = people.filter((p) => !taken.has(p.id))

  return (
    <div className="overflow-x-auto">
      <table className={cx(tableCls, "min-w-2xl")}>
        <colgroup>
          <col style={{ width: '6%' }} />
          <col style={{ width: '21%' }} />
          <col style={{ width: '60%' }} />
          <col style={{ width: '7%' }} />
          <col style={{ width: '6%' }} />
        </colgroup>
        <thead>
          <tr className={theadCls}>
            <th className={headCls}>Sr. No.</th>
            <th className={headCls}>Name</th>
            <th className={headCls}>Queues</th>
            <th className={headCls}>Total</th>
            <th className={headCls} aria-label="actions" />
          </tr>
        </thead>
        <tbody>
          {rows.map(({ index, row }) => (
            <Row key={row.id} index={index} row={row} people={people} taken={taken} codes={codes} onChanged={onChanged} />
          ))}
          {!filtered && <AddRow board={board} free={free} codes={codes} onChanged={onChanged} />}
        </tbody>
        <tfoot>
          <tr className="bg-[#132a52] font-bold text-white">
            <td className="px-2 py-1.5 text-center text-[11px] font-bold uppercase" colSpan={3}>
              {filtered ? 'Total (shown)' : 'Total'}
            </td>
            <td className="px-2 py-1.5 text-center text-xs tabular-nums">{num(total)}</td>
            <td className="px-2 py-1.5" />
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

const selectCls = cx(fieldCls, 'font-semibold')

/**
 * The picked ids as chips, in the order they are held. Resolved against the catalogue so a
 * code renamed elsewhere reads correctly here without a reload.
 */
function chipsOf(ids: number[], codes: QueueCode[]): Chip[] {
  const byId = new Map(codes.map((c) => [c.id, c]))
  return ids.map((id) => byId.get(id)).filter((c): c is QueueCode => c !== undefined)
}

// ── Existing record ─────────────────────────────────────────────────────────────
function Row({
  index, row, people, taken, codes, onChanged,
}: {
  index: number; row: QueueAssignment; people: StaffMember[]
  taken: Map<number, number>; codes: QueueCode[]; onChanged: () => void
}) {
  // The queue dropdown edits this draft live (so Total moves with it) and saves once,
  // when it closes — one request per edit instead of one per tick.
  // It follows the server's answer when the row changes underneath us, except while the
  // dropdown is being ticked through here (useServerDraft keeps an edit in progress).
  const [draft, setDraft] = useServerDraft<number[]>(row.codes.map((c) => c.id))
  const [busy, setBusy] = useState(false)

  const changePerson = async (personId: number) => {
    setBusy(true)
    try {
      await api.updateQueueAssignment(row.id, { person_id: personId })
      onChanged()
    } catch (err) { alert((err as Error).message) } finally { setBusy(false) }
  }

  // Order-SENSITIVE: the order of `code_ids` is the order the chips are stored in, so a
  // drag and a tick are the same write. Comparing unsorted is what makes a pure reorder
  // count as a change.
  const commitCodes = async (ids: number[]) => {
    if (ids.join(',') === row.codes.map((c) => c.id).join(',')) return
    setDraft(ids)
    setBusy(true)
    try {
      await api.updateQueueAssignment(row.id, { code_ids: ids })
      onChanged()
    } catch (err) { alert((err as Error).message) } finally { setBusy(false) }
  }

  const remove = async () => {
    if (!confirm(`Delete ${row.name}'s record (${row.codes.length} queues)?`)) return
    try {
      await api.deleteQueueAssignment(row.id)
      onChanged()
    } catch (err) { alert((err as Error).message) }
  }

  return (
    <tr onKeyDown={enterRow} className={rowCls}>
      <td className={idxCell}>{index}</td>
      <td className={cellCls}>
        <div className="flex items-center gap-1">
          <select
            value={row.person_id}
            disabled={busy}
            onChange={(e) => changePerson(Number(e.target.value))}
            className={selectCls}
          >
            {people.map((p) => (
              // A name that already holds another record can't take this one too.
              <option key={p.id} value={p.id} disabled={taken.has(p.id) && taken.get(p.id) !== row.id}>
                {p.name}
              </option>
            ))}
          </select>
          <PerformerBadge staffId={row.person_id} compact />
        </div>
      </td>
      <td className={cellCls}>
        <div className="flex items-start gap-1">
          <div className="min-w-0 flex-1">
            <QueueChips chips={chipsOf(draft, codes)} disabled={busy} onReorder={commitCodes} />
          </div>
          <QueuePicker codes={codes} value={draft} onChange={setDraft} onClose={() => commitCodes(draft)} />
        </div>
      </td>
      <td className={cx(cellCls, 'text-center text-xs font-bold tabular-nums')}>{draft.length}</td>
      <td className="p-0">
        <div className="flex items-center justify-center">
          {busy ? <Spinner className="h-4 w-4" /> : (
            <button
              onClick={remove}
              title={`Delete ${row.name}'s record`}
              aria-label={`Delete ${row.name}'s record`}
              className={removeBtnCls}
            >
              <TrashIcon />
            </button>
          )}
        </div>
      </td>
    </tr>
  )
}

// ── Trailing "add a record" row ─────────────────────────────────────────────────
function AddRow({ board, free, codes, onChanged }: {
  board: QueueBoard; free: StaffMember[]; codes: QueueCode[]; onChanged: () => void
}) {
  const [personId, setPersonId] = useState<number | ''>('')
  const [picked, setPicked] = useState<number[]>([])
  const [busy, setBusy] = useState(false)

  const add = async () => {
    if (personId === '' || busy) return
    setBusy(true)
    try {
      await api.createQueueAssignment({ board, person_id: Number(personId), code_ids: picked })
      setPersonId(''); setPicked([])
      onChanged()
      return true
    } catch (err) { alert((err as Error).message) } finally { setBusy(false) }
  }

  return (
    <tr data-new-row className={addRowCls} onKeyDown={(e) => enterRow(e, add)}>
      <td className={cx(idxCell, 'text-slate-400')}>+</td>
      <td className={cellCls} {...missingWhen(personId === '')}>
        <select
          value={personId}
          disabled={free.length === 0}
          onChange={(e) => setPersonId(e.target.value === '' ? '' : Number(e.target.value))}
          className={cx(selectCls, personId === '' && 'text-slate-400')}
        >
          <option value="">{free.length === 0 ? 'All names used' : 'Select name'}</option>
          {free.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </td>
      <td className={cellCls}>
        <div className="flex items-start gap-1">
          <div className="min-w-0 flex-1">
            <QueueChips chips={chipsOf(picked, codes)} onReorder={setPicked} />
          </div>
          <QueuePicker codes={codes} value={picked} onChange={setPicked} />
        </div>
      </td>
      <td className={cx(cellCls, 'text-center text-xs font-bold tabular-nums text-slate-400')}>{picked.length}</td>
      <td className="p-0">
        <div className="flex items-center justify-center">
          <button
            onClick={add}
            disabled={personId === '' || busy}
            title="Add record"
            aria-label="Add record"
            className={addBtnCls}
          >
            {busy ? <Spinner className="h-4 w-4 text-white" /> : <PlusIcon />}
          </button>
        </div>
      </td>
    </tr>
  )
}

// ── The queues dropdown ─────────────────────────────────────────────────────────

/**
 * Multi-select dropdown for a Queues cell: the trigger shows what is picked, the panel
 * ticks as many codes as needed. Rendered in a portal so it escapes the sheet's
 * horizontal scroll container.
 */
function QueuePicker({
  codes, value, onChange, onClose,
}: {
  codes: QueueCode[]
  value: number[]
  onChange: (ids: number[]) => void
  /** Called when the panel closes — where a row saves its edit. */
  onClose?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const triggerRef = useRef<HTMLButtonElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const [pos, setPos] = useState<Anchor>({ top: 0, left: 0, width: 320 })

  const close = () => { setOpen(false); setSearch(''); onClose?.() }

  // Measured before the panel exists, so its first paint is already in place — see
  // anchorTo(). Opening any other way drags the page to the top of the document.
  const openPanel = () => {
    setPos(anchorTo(triggerRef.current, 360, 6))
    setOpen(true)
  }

  useLayoutEffect(() => {
    if (open) focusQuietly(searchRef.current)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (wrapRef.current?.contains(t)) return
      if (document.querySelector('[data-queue-picker]')?.contains(t)) return
      close()
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  })  // no dep list on purpose: `close` closes over the current draft, which changes as you tick

  const selected = codes.filter((c) => value.includes(c.id))
  const shown = codes.filter((c) => search.trim() === '' || matches(c.code, search))
  const toggle = (id: number) =>
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id])

  return (
    <div ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? close() : openPanel())}
        title={selected.length === 0 ? 'Pick queues' : `Edit queues — ${selected.map((c) => c.code).join(', ')}`}
        aria-label="Pick queues"
        className={cx(
          // Compact on purpose: the chips themselves now live beside it, where they can be
          // dragged. This is only the add/remove affordance.
          'flex shrink-0 items-center gap-1 whitespace-nowrap rounded border bg-[#0a0e17] px-1.5 py-0.5 text-xs font-semibold transition-colors',
          open ? 'border-blue-500/60 ring-1 ring-blue-500/30' : 'border-white/15 hover:border-blue-500/60',
          selected.length === 0 ? 'text-slate-400' : 'text-slate-100',
        )}
      >
        {selected.length === 0 ? 'Select' : 'Edit'}
        <CaretIcon open={open} />
      </button>

      {open && createPortal(
        <div
          data-queue-picker
          style={{ position: 'absolute', top: pos.top, left: pos.left, width: pos.width }}
          className="z-50 rounded-xl border border-white/15 bg-[#0a0e17] p-2.5 shadow-2xl shadow-slate-900/20"
        >
          <div className="mb-2 flex items-center gap-1.5">
            <input
              ref={searchRef}
              value={search}
              placeholder="Search…"
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-lg border border-white/15 bg-[#0a0e17] px-2.5 py-1.5 text-sm text-slate-100 placeholder:text-slate-400 focus:border-blue-500/60 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
            />
            <button
              onClick={() => onChange([...new Set([...value, ...shown.map((c) => c.id)])])}
              className="shrink-0 rounded-lg border border-white/15 bg-[#0a0e17] px-2 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/[0.06]"
            >
              All
            </button>
            <button
              onClick={() => onChange([])}
              disabled={value.length === 0}
              className="shrink-0 rounded-lg border border-white/15 bg-[#0a0e17] px-2 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/[0.06] disabled:border-white/10 disabled:text-slate-400"
            >
              None
            </button>
          </div>

          {codes.length === 0 ? (
            <p className="py-6 text-center text-xs font-medium text-slate-400">No queues in the list yet.</p>
          ) : shown.length === 0 ? (
            <p className="py-6 text-center text-xs font-medium text-slate-400">No match.</p>
          ) : (
            <div className="flex max-h-60 flex-wrap content-start gap-1.5 overflow-y-auto">
              {shown.map((c) => {
                const on = value.includes(c.id)
                return (
                  <button
                    key={c.id}
                    onClick={() => toggle(c.id)}
                    aria-pressed={on}
                    className={cx(
                      'flex items-center gap-1 rounded-lg border-2 px-2 py-1 text-xs font-bold transition-all',
                      on
                        ? 'border-blue-500/60 bg-[#132a52] text-white'
                        : 'border-white/15 bg-[#0a0e17] text-slate-200 hover:border-blue-500/60 hover:bg-white/[0.06]',
                    )}
                  >
                    {on && <CheckIcon />}
                    {c.code}
                  </button>
                )
              })}
            </div>
          )}

          <div className="mt-2 flex items-center justify-between border-t border-white/10 pt-2">
            <span className="text-xs font-bold text-slate-300">{value.length} selected</span>
            <button
              onClick={close}
              className="rounded-lg bg-[#132a52] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#24466b]"
            >
              Done
            </button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}

// ── Icons ───────────────────────────────────────────────────────────────────────
// Sized larger than the shared row icons — these sit in the queue picker, not in a cell.

const PlusIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" {...sheetStroke}><path d="M12 5v14M5 12h14" /></svg>
)
const CheckIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" {...sheetStroke}><path d="m20 6-11 11-5-5" /></svg>
)
const TrashIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" {...sheetStroke}>
    <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />
  </svg>
)
const CaretIcon = ({ open }: { open: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" {...sheetStroke}
    className={cx('shrink-0 text-slate-300 transition-transform', open && 'rotate-180')}>
    <path d="m6 9 6 6 6-6" />
  </svg>
)
