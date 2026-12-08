import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { api } from '../api/client'
import { standardizeCampaignCode } from '../lib/bundle'
import { saveBuyer } from '../lib/buyers'
import {
  countBasis, defaultBasis, finalCountFrom, rateLabel, recordHasCalls, rowHasCalls, sameLine, totalBill,
  typedBasis, wholeCount,
  type BillingRow, type BillingTotals, type CarriedRow, type CountBasis, type Figures, type LineIdentity,
} from '../lib/dailyBilling'
import { money2, num } from '../lib/format'
import { useServerDraft } from '../lib/useServerDraft'
import type { CallRecord, Campaign, Destination } from '../types'
import { CampaignRatesPopover } from './CampaignRatesPopover'
import { enterRow, missingWhen } from './sheet'
import { Spinner, cx } from './ui'

/**
 * The two tables of the AHT Daily Billing sheet — Client Billing (buyers, revenue) and
 * Traffic Source Cost (campaigns, cost) — to the Keoze design: a white sheet with a navy
 * head and TOTAL band, figures only, in the printed sheet's column order:
 *
 *   Destination · Rate · Answered · Missed · Replaced · Final · Total bill
 *   Camp · Source · Rate · Answered · Missed · Replaced · Final · Total bill
 *
 * The look lives in index.css (`.bill-card`, `table.table-billing`), where it can outrank
 * the app's global table rules; this file only names the cells.
 *
 * On a single day every cell is typed into directly — it reads as plain text and outlines
 * while the cursor is in it — and the row saves when focus leaves it. A trailing grey row
 * takes a new record. Enter finishes the row being typed in and moves to that row (sheet.ts
 * enterRow). A day also opens with the last day's clients and sources carried forward at
 * their rates with blank counts (lib/dailyBilling carryForward), in the same grey: each
 * saves once its count is typed, and one left blank is simply not recorded. A carried line
 * clears by itself the moment the same destination is typed on another row, and it can be
 * dismissed for the day with its bin. A row's own actions (delete, save, a camp's source
 * rates) show when the row is pointed at or typed in. Over a date range the tables show
 * the roll-up read-only.
 *
 * The arithmetic of a row: Replaced is typed, and Final count = what the row counts from −
 * Replaced, always (lib/dailyBilling CountBasis) — so a Replaced moves the count and the bill
 * on every row, a typed-over count included. Each row also tells the page what it holds that
 * is not saved yet, so the TOTAL band and the page's figures add up while it is being typed.
 */

export type Side = 'client' | 'traffic'

interface Entity { id: number; code: string; rate: number }

export interface SheetProps {
  side: Side
  /** The day being edited (YYYY-MM-DD); only meaningful while `editable`. */
  date: string
  editable: boolean
  /** The raw records of the day (editable mode) — each becomes one row. */
  records: CallRecord[]
  /** The lines to print (read-only mode), already rolled up and sorted. */
  rows: BillingRow[]
  totals: BillingTotals
  /** Last day's clients / camp + source lines not yet recorded today (editable mode). */
  carried: CarriedRow[]
  entities: Entity[]
  destinations: Destination[]
  campaigns: Campaign[]
  onChanged: () => void
  /**
   * What a row holds that is not saved yet (editable mode): for a saved record how far it
   * stands from it, for a new line its whole figures; null once there is nothing unsaved.
   * `totals` already has these added in — the page does that, as its figures need them too.
   */
  onUnsaved: (rowKey: string, figures: Figures | null) => void
}

export default function DailyBillingSheet(p: SheetProps) {
  const client = p.side === 'client'
  const [draftKeys, setDraftKeys] = useState<number[]>([0])
  const nextKey = useRef(1)
  const requestNewRow = (key: number) =>
    setDraftKeys((k) => (k[k.length - 1] === key ? [...k, nextKey.current++] : k))
  const dropDraft = (key: number) =>
    setDraftKeys((k) => { const r = k.filter((x) => x !== key); return r.length ? r : [nextKey.current++] })

  // What each unsaved row currently names, so a carried line clears as soon as the same
  // destination is typed elsewhere — and the lines dismissed with their bin for this day.
  const [typed, setTyped] = useState<Record<string, LineIdentity>>({})
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set())
  const onTyped = (id: string, identity: LineIdentity) => setTyped((t) => ({ ...t, [id]: identity }))
  const forgetTyped = (id: string) => setTyped((t) => { const rest = { ...t }; delete rest[id]; return rest })
  const dismiss = (key: string) => setDismissed((d) => new Set(d).add(key))
  const carried = p.carried.filter((c) =>
    !dismissed.has(c.key)
    && !Object.entries(typed).some(([id, t]) => id !== `carried-${c.key}` && sameLine(p.side, t, c)))

  const sorted = [...p.records].sort((a, b) => b.rate - a.rate || b.total_bill - a.total_bill)
  const columns = client ? 8 : 9

  // A line with no calls — nothing answered, missed or counted — is inactive, and is kept
  // out of sight until asked for: the day's sheet reads as the clients and sources that
  // ran. That covers a saved record left at zero and every carried line not filled in yet.
  // A line recorded just now with no counts stays in view for the rest of the visit, so a
  // new camp does not vanish between typing its code and typing its figures.
  const [showIdle, setShowIdle] = useState(false)
  const [keep, setKeep] = useState<Set<number>>(() => new Set())
  const isIdle = (r: CallRecord) => !recordHasCalls(r) && !keep.has(r.id)
  const recorded = (r: CallRecord | undefined) => {
    if (r && typeof r.id === 'number' && !recordHasCalls(r)) setKeep((k) => new Set(k).add(r.id))
  }
  const idleCount = p.editable
    ? sorted.filter(isIdle).length + carried.length
    : p.rows.filter((r) => !rowHasCalls(r)).length
  const shownRows = showIdle ? p.rows : p.rows.filter(rowHasCalls)
  const lines = p.rows.filter(rowHasCalls).length

  return (
    <>
    <div className="bill-card">
      <div className="overflow-x-auto">
        <table className={cx('table-billing', client ? 'min-w-[640px]' : 'min-w-[680px]')}>
          {/* The design's column widths, as shares of its 712px sheet. */}
          <colgroup>
            {client ? (
              <col className="w-[23.9%]" />
            ) : (
              <>
                <col className="w-[10%]" />{/* Camp */}
                <col className="w-[13.8%]" />{/* Source */}
              </>
            )}
            <col className={client ? 'w-[10.7%]' : 'w-[10.6%]'} />{/* Rate */}
            <col className={client ? 'w-[11.8%]' : 'w-[11.6%]'} />{/* Answered */}
            <col className={client ? 'w-[9.9%]' : 'w-[9.8%]'} />{/* Missed */}
            <col className="w-[9.9%]" />{/* Replaced */}
            <col className="w-[10.4%]" />{/* Final */}
            <col className={client ? 'w-[16.9%]' : 'w-[16.6%]'} />{/* Total bill */}
            <col className={client ? 'w-[6.5%]' : 'w-[7.3%]'} />{/* actions */}
          </colgroup>
          <thead>
            <tr>
              <th className="bill-left">{client ? 'Destination' : 'Camp'}</th>
              {!client && <th className="bill-left">Source</th>}
              <th className="bill-left">Rate</th>
              <th>Answered</th>
              <th>Missed</th>
              <th>Replaced</th>
              <th title="Final count">Final</th>
              <th className="bill-money">Total bill</th>
              <th className="bill-act" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {p.editable
              ? sorted.filter((r) => showIdle || !isIdle(r)).map((r) => (
                <ExistingRow
                  key={r.id}
                  side={p.side}
                  record={r}
                  idle={isIdle(r)}
                  campaign={client ? undefined : (p.campaigns.find((c) => c.id === r.campaign_id) ?? fallbackCampaign(r))}
                  onChanged={p.onChanged}
                  onUnsaved={(f) => p.onUnsaved(`record-${r.id}`, f)}
                />
              ))
              : shownRows.map((r) => <PrintedRow key={r.key} side={p.side} row={r} />)}
            {/* Carried lines stay mounted while out of sight, so showing and hiding them
                never drops what has been typed into one. */}
            {p.editable && carried.map((c) => (
              <DraftRow
                key={`carried-${c.key}`}
                side={p.side}
                date={p.date}
                entities={p.entities}
                destinations={p.destinations}
                initial={c}
                concealed={!showIdle}
                onActivate={() => {}}
                onTyped={(identity) => onTyped(`carried-${c.key}`, identity)}
                onDismiss={() => { dismiss(c.key); forgetTyped(`carried-${c.key}`) }}
                onSaved={() => { forgetTyped(`carried-${c.key}`); p.onChanged() }}
                onUnsaved={(f) => p.onUnsaved(`carried-${c.key}`, f)}
              />
            ))}
            {p.editable && draftKeys.map((key) => (
              <DraftRow
                key={`draft-${key}`}
                side={p.side}
                date={p.date}
                entities={p.entities}
                destinations={p.destinations}
                onActivate={() => requestNewRow(key)}
                onTyped={(identity) => onTyped(`draft-${key}`, identity)}
                onSaved={(created) => { recorded(created); forgetTyped(`draft-${key}`); dropDraft(key); p.onChanged() }}
                onUnsaved={(f) => p.onUnsaved(`draft-${key}`, f)}
              />
            ))}
            {!p.editable && shownRows.length === 0 && (
              <tr>
                <td colSpan={columns} className="bill-empty">
                  {client ? 'No client billing in this date range.' : 'No traffic source cost in this date range.'}
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <td className="bill-left bill-total-label">Total</td>
              {!client && <td className="bill-left">{num(lines)} {lines === 1 ? 'line' : 'lines'}</td>}
              <td className="bill-left" title="Average rate = Total bill ÷ Final count">{money2(p.totals.avgRate)}</td>
              <td>{num(p.totals.answered)}</td>
              <td>{num(p.totals.missed)}</td>
              <td>{num(p.totals.replaced)}</td>
              <td>{num(p.totals.finalCount)}</td>
              <td className="bill-money">{money2(p.totals.totalBill)}</td>
              <td className="bill-act" />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
    {idleCount > 0 && (
      <button
        type="button"
        onClick={() => setShowIdle((s) => !s)}
        aria-expanded={showIdle}
        title="Rows with nothing answered, missed or counted — and carried lines not filled in yet"
        className="mt-2 block rounded-sm text-[11.5px] text-slate-400 underline decoration-white/20 underline-offset-2 hover:text-slate-200 hover:decoration-white/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
      >
        {showIdle ? 'Hide' : 'Show'} {num(idleCount)} {idleCount === 1 ? 'row' : 'rows'} with no calls
      </button>
    )}
    </>
  )
}

// ── Icons ─────────────────────────────────────────────────────────────────────

const PlusIcon = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
const TrashIcon = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /></svg>
const CheckIcon = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M20 6 9 17l-5-5" /></svg>

// A campaign record always has a campaign_id, so its rates control shows the moment the
// row exists, even before the campaigns list has (re)loaded. Edits send only the changed
// field, so this stub never writes the campaign's stored totals.
function fallbackCampaign(r: CallRecord): Campaign | undefined {
  if (r.campaign_id == null) return undefined
  return {
    id: r.campaign_id, code: r.campaign_code ?? '', name: null, status: 'active',
    notes: null, created_at: '', cost: 0, counted: 0, answered: 0, missed: 0,
    records: 0, sources: 0, last_activity: null,
  }
}

// ── Cells ─────────────────────────────────────────────────────────────────────

/** A cell typed into directly. It is styled by the table: the control is the cell's text. */
function Field({ value, onChange, label, placeholder, type = 'text', step, bold, title, onBlur }: {
  value: string; onChange: (v: string) => void
  /** What the cell is, for a screen reader — the column heading. */
  label: string
  placeholder?: string; type?: 'text' | 'number'; step?: string; bold?: boolean; title?: string
  onBlur?: () => void
}) {
  return (
    <input
      type={type}
      min={type === 'number' ? '0' : undefined}
      step={step}
      value={value}
      placeholder={placeholder}
      aria-label={label}
      title={title}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      className={bold ? 'bill-bold' : undefined}
    />
  )
}

/** The Rate cell: a dollar sign, then the number as keyed ("$48.5"). Blank reads "$ Rate". */
function RateField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <span className="bill-rate" {...(value === '' ? { 'data-empty': '' } : {})}>
      <span aria-hidden>$</span>
      <Field type="number" step="0.01" label="Rate" placeholder="Rate" value={value} onChange={onChange} />
    </span>
  )
}

/** What the Final Count cell says about itself when pointed at: how this row's count is made. */
function finalCountTitle(side: Side, basis: CountBasis): string {
  const typeOver = side === 'client'
    ? 'type over it for a client whose missed calls are not billed'
    : 'type over it for a source billed on a different count'
  if (basis.kind === 'fixed') return `Typed count (${num(basis.count)} before Replaced) − Replaced`
  if (basis.kind === defaultBasis(side).kind) {
    return `${side === 'client' ? 'Answered + Missed − Replaced' : 'Answered − Replaced'} — ${typeOver}`
  }
  return basis.kind === 'answered'
    ? 'Answered − Replaced — missed calls are not billed on this line'
    : 'Answered + Missed − Replaced — missed calls are billed on this line'
}

/**
 * Tell the page how far this row stands from what is saved, and take it back when the row
 * goes. A layout effect, so the TOTAL band never paints a frame out of step with the rows.
 */
function useUnsaved(report: (figures: Figures | null) => void, figures: Figures | null) {
  const latest = useRef(report)
  useLayoutEffect(() => { latest.current = report })
  const on = figures !== null
  const { answered = 0, missed = 0, replaced = 0, finalCount = 0, totalBill: bill = 0 } = figures ?? {}
  useLayoutEffect(() => {
    latest.current(on ? { answered, missed, replaced, finalCount, totalBill: bill } : null)
  }, [on, answered, missed, replaced, finalCount, bill])
  useLayoutEffect(() => () => latest.current(null), [])
}

// ── Printed (read-only) row — a date range's roll-up ─────────────────────────

function PrintedRow({ side, row }: { side: Side; row: BillingRow }) {
  return (
    <tr className={rowHasCalls(row) ? undefined : 'bill-idle'}>
      <td className="bill-left">{row.code}</td>
      {side === 'traffic' && <td className="bill-left">{row.source}</td>}
      <td className="bill-left">{rateLabel(row.rate)}</td>
      <td>{num(row.answered)}</td>
      <td>{num(row.missed)}</td>
      <td>{num(row.replaced)}</td>
      <td className="bill-bold">{num(row.finalCount)}</td>
      <td className="bill-money">{money2(row.totalBill)}</td>
      <td className="bill-act text-[11px] text-[#94a3b8]">
        {row.records > 1 && <span title={`${row.records} records rolled into this line`}>{row.records}×</span>}
      </td>
    </tr>
  )
}

// ── Existing record row (edited in place) ────────────────────────────────────

function ExistingRow({ side, record, idle, campaign, onChanged, onUnsaved }: {
  side: Side; record: CallRecord
  /** A record with no calls, shown because hidden rows were asked for: it reads muted. */
  idle?: boolean
  campaign?: Campaign; onChanged: () => void
  /** How far the row stands from its saved record while it is being typed; null once it matches. */
  onUnsaved: (delta: Figures | null) => void
}) {
  const client = side === 'client'
  const [answered, setAnswered] = useServerDraft(String(record.answered))
  const [missed, setMissed] = useServerDraft(String(record.missed))
  const [replacement, setReplacement] = useServerDraft(String(record.replacement))
  const [rate, setRate] = useServerDraft(String(record.rate))
  const [source, setSource] = useServerDraft(record.source ?? '')
  const [code, setCode] = useServerDraft(campaign?.code ?? record.campaign_code ?? '')
  const [buyerCode, setBuyerCode] = useServerDraft(record.buyer_code ?? '')
  const [busy, setBusy] = useState(false)
  const rowRef = useRef<HTMLTableRowElement>(null)
  const saving = useRef(false)
  // A Final Count typed into the cell, with the Replaced that was on the row at that moment.
  // It stands for as long as the record it was typed against does: once the row has saved,
  // the record itself says how its count is arrived at.
  const recordKey = `${record.answered}|${record.missed}|${record.replacement}|${record.counted}`
  const [typedCount, setTypedCount] = useState<{ raw: string; replaced: number; against: string } | null>(null)
  const typed = typedCount && typedCount.against === recordKey ? typedCount : null

  // Final Count = what the row counts from − Replaced (lib/dailyBilling CountBasis). What it
  // counts from is read back from the saved record — Answered + Missed, Answered alone (a
  // client whose missed calls aren't billed), or a count somebody keyed in — until the cell
  // is typed into, which sets it afresh. Either way a Replaced typed here comes off it.
  const effRep = wholeCount(replacement)
  const basis = typed && typed.raw.trim() !== '' ? typedBasis(typed.raw, typed.replaced) : countBasis(side, record)
  const effCounted = finalCountFrom(basis, answered, missed, effRep)
  // The cell shows what was typed, as typed, until a later Replaced has moved the count.
  const countedText = typed && (typed.raw.trim() === '' || typed.replaced === effRep) ? typed.raw : String(effCounted)
  const total = totalBill(effCounted, rate)

  const dirty =
    wholeCount(answered) !== record.answered ||
    wholeCount(missed) !== record.missed ||
    effRep !== record.replacement ||
    effCounted !== record.counted ||
    (Number(rate) || 0) !== record.rate ||
    (!client && (source ?? '') !== (record.source ?? ''))

  useUnsaved(onUnsaved, dirty ? {
    answered: wholeCount(answered) - record.answered,
    missed: wholeCount(missed) - record.missed,
    replaced: effRep - record.replacement,
    finalCount: effCounted - record.counted,
    totalBill: total - record.total_bill,
  } : null)

  const save = async () => {
    if (saving.current || !dirty) return
    saving.current = true; setBusy(true)
    try {
      const payload: Record<string, unknown> = {
        answered: wholeCount(answered), missed: wholeCount(missed),
        replacement: effRep, counted: effCounted, rate: Number(rate) || 0,
      }
      if (!client) payload.source = source
      await api.updateRecord(record.id, payload)
      onChanged()
    } finally { saving.current = false; setBusy(false) }
  }

  // The Destination is the buyer itself, so editing it renames the buyer and every record
  // of that buyer, on every date, follows. Name doubles as the code, as on the Buyers
  // page. A rename onto a code another buyer holds offers to merge them (lib/buyers);
  // declining puts the old code back.
  const saveBuyerCode = async () => {
    if (record.buyer_id == null) return
    const stored = record.buyer_code ?? ''
    const raw = buyerCode.trim()
    if (raw === stored) return
    if (raw === '') { setBuyerCode(stored); return }
    try {
      if (await saveBuyer(record.buyer_id, stored, { code: raw, name: raw })) onChanged()
      else setBuyerCode(stored)
    } catch (e) { alert((e as Error).message) }
  }

  // Camp code edits the campaign itself (a rename), standardized to the "C-03" house
  // format; a cosmetic reformat of the same code just snaps the field back.
  const saveCampaignCode = async () => {
    if (!campaign) return
    const raw = code.trim()
    if (raw === '' || raw === campaign.code) return
    const standardized = standardizeCampaignCode(raw)
    if (standardized === campaign.code) { setCode(campaign.code); return }
    try {
      await api.updateCampaign(campaign.id, { code: standardized, name: campaign.name, notes: campaign.notes })
      onChanged()
    } catch (e) { alert((e as Error).message) }
  }

  const onRowBlur = () => setTimeout(() => {
    if (rowRef.current && !rowRef.current.contains(document.activeElement)) {
      save()
      if (client) saveBuyerCode(); else saveCampaignCode()
    }
  }, 0)

  const del = async () => {
    if (!confirm('Delete this record?')) return
    await api.deleteRecord(record.id); onChanged()
  }

  return (
    <tr ref={rowRef} onBlur={onRowBlur} onKeyDown={enterRow} className={idle ? 'bill-idle' : undefined}>
      {client ? (
        <td className="bill-left">
          {record.buyer_id != null
            ? <Field label="Destination" value={buyerCode} onChange={setBuyerCode} />
            : (record.buyer_code ?? '—')}
        </td>
      ) : (
        <>
          <td className="bill-left">
            {campaign
              ? <Field label="Camp" value={code} onChange={setCode} />
              : (record.campaign_code ?? '—')}
          </td>
          <td className="bill-left"><Field label="Source" value={source} onChange={setSource} placeholder="Source" /></td>
        </>
      )}
      <td className="bill-left"><RateField value={rate} onChange={setRate} /></td>
      <td><Field type="number" label="Answered" value={answered} onChange={setAnswered} /></td>
      <td><Field type="number" label="Missed" value={missed} onChange={setMissed} /></td>
      <td><Field type="number" label="Replaced" value={replacement} onChange={setReplacement} /></td>
      <td>
        <Field
          type="number" bold label="Final count" placeholder="auto"
          value={countedText}
          onChange={(v) => setTypedCount({ raw: v, replaced: effRep, against: recordKey })}
          title={finalCountTitle(side, basis)}
        />
      </td>
      <td className="bill-money">{money2(total)}</td>
      <td className="bill-act">
        <div className="bill-actions" {...(busy || dirty ? { 'data-show': '' } : {})}>
          {!client && campaign && <CampaignRatesPopover campaign={campaign} onSaved={onChanged} />}
          {busy ? <Spinner className="h-4 w-4" /> : dirty
            ? <button type="button" onClick={save} title="Save changes" aria-label="Save changes" className="bill-btn bill-btn-ok"><CheckIcon /></button>
            : <button type="button" onClick={del} title="Delete" aria-label="Delete this record" className="bill-btn bill-btn-danger"><TrashIcon /></button>}
        </div>
      </td>
    </tr>
  )
}

// ── New (draft) row ───────────────────────────────────────────────────────────

function DraftRow({ side, date, entities, destinations, initial, concealed, onActivate, onTyped, onDismiss, onSaved, onUnsaved }: {
  side: Side; date: string; entities: Entity[]; destinations: Destination[]
  /** A line carried from the last day: code, source and rate come filled, the counts blank. */
  initial?: CarriedRow
  /** Carried lines only: kept out of sight (still mounted) until rows with no calls are shown. */
  concealed?: boolean
  onActivate: () => void
  /** Called with what the row names whenever its code or source changes. */
  onTyped: (identity: LineIdentity) => void
  /** Carried lines only: hide this line for the day without recording anything. */
  onDismiss?: () => void
  /** Called with the record the server made of the row. */
  onSaved: (created: CallRecord | undefined) => void
  /** The row's figures once it is a line that will be recorded; null until then. */
  onUnsaved: (figures: Figures | null) => void
}) {
  const client = side === 'client'
  const carried = initial !== undefined
  const [code, setCode] = useState(initial?.code ?? '')          // destination (client) or camp (traffic)
  const [source, setSource] = useState(initial?.source ?? '')    // traffic source
  const [answered, setAnswered] = useState('')
  const [missed, setMissed] = useState('')
  const [replacement, setReplacement] = useState('')
  const [rate, setRate] = useState(initial ? String(initial.rate) : '')
  const [busy, setBusy] = useState(false)
  const rowRef = useRef<HTMLTableRowElement>(null)
  const saving = useRef(false)
  const recorded = useRef(false)
  // A Final Count typed into the cell, with the Replaced that was on the row at that moment.
  const [typed, setTyped] = useState<{ raw: string; replaced: number } | null>(null)
  // A carried rate stands until typed over — it is not re-looked-up when the code is edited.
  const rateTouched = useRef(carried)

  // Final Count = what the row counts from − Replaced: the side's own formula until the cell
  // is typed into, then the typed count — and a Replaced entered after that still comes off.
  const typedCode = code.trim()
  const effRep = wholeCount(replacement)
  const basis = typed && typed.raw.trim() !== '' ? typedBasis(typed.raw, typed.replaced) : defaultBasis(side)
  const effCounted = finalCountFrom(basis, answered, missed, effRep)
  const total = totalBill(effCounted, rate)

  const onCodeType = (v: string) => {
    setCode(v)
    onTyped({ code: v, source })
    if (v.trim()) onActivate()
    if (client && !rateTouched.current) {
      const match = entities.find((e) => e.code.toLowerCase() === v.trim().toLowerCase())
      setRate(match ? String(match.rate) : '')
    }
  }
  const onSourceType = (v: string) => {
    setSource(v)
    onTyped({ code, source: v })
    if (v.trim()) onActivate()
    if (!rateTouched.current) {
      const match = destinations.find((d) => d.name.toLowerCase() === v.trim().toLowerCase())
      setRate(match ? String(match.rate) : '')
    }
  }

  // A client needs a volume to bill; a camp only needs its code — typing a new one
  // registers the campaign, and the source, count and rate can follow on the row. A
  // carried line is already known, so it only saves once a count is typed — one left
  // blank is not a record.
  const complete = typedCode !== '' && (client || carried ? effCounted > 0 : true)

  useUnsaved(onUnsaved, complete ? {
    answered: wholeCount(answered), missed: wholeCount(missed), replaced: effRep, finalCount: effCounted, totalBill: total,
  } : null)

  const save = async () => {
    // Once recorded, this row is finished: it stays on screen only until the sheet re-reads
    // (a carried line waits for the reload to clear it), and Enter has by then moved the
    // cursor off it — which must not record the same line a second time.
    if (saving.current || recorded.current || !complete) return
    saving.current = true; setBusy(true)
    try {
      const payload: Record<string, unknown> = {
        record_type: client ? 'buyer' : 'campaign',
        record_date: date,
        answered: wholeCount(answered), missed: wholeCount(missed),
        replacement: effRep, counted: effCounted, rate: Number(rate) || 0,
      }
      payload[client ? 'buyer_code' : 'campaign_code'] = client ? typedCode : standardizeCampaignCode(typedCode)
      if (!client && source.trim()) payload.source = source.trim()
      let created = await api.createRecord(payload)
      recorded.current = true
      // The server makes a client's record at that client's own rate, whatever the row says.
      // The row has been showing its bill at the rate on it — typed, or carried from the last
      // day — so that rate is then put on the record: what was on screen is what is billed.
      const rowRate = Number(rate) || 0
      if (client && created && rowRate > 0 && Number(created.rate) !== rowRate) {
        try {
          created = await api.updateRecord(created.id, { rate: rowRate })
        } catch (e) {
          alert(`The row was recorded at the client's own rate ($${created.rate}); the rate on the row could not be set: ${(e as Error).message}`)
        }
      }
      onSaved(created)
      return true
    } catch (e) { alert((e as Error).message) } finally { saving.current = false; setBusy(false) }
  }
  const onRowBlur = () => setTimeout(() => {
    if (rowRef.current && !rowRef.current.contains(document.activeElement)) save()
  }, 0)

  // The row's plus records it. On a row that is not ready yet it shows what the row is
  // waiting for instead: the cursor goes to the cell still missing.
  const add = () => {
    if (complete) { void save(); return }
    const row = rowRef.current
    const cell = row?.querySelector('[data-missing] input') ?? row?.querySelector('input')
    if (cell instanceof HTMLElement) cell.focus()
  }

  // A carried line with no count yet can only be taken off the day's sheet; once it has a
  // count it is a row to add, like any other.
  const dismissable = carried && !complete && onDismiss !== undefined

  // With no count typed yet the Final Count cell stays on its "auto" placeholder. A typed
  // count shows as typed until a later Replaced has moved it.
  const untouched = answered === '' && missed === ''
  const countedText = typed
    ? (typed.raw.trim() === '' || typed.replaced === effRep ? typed.raw : String(effCounted))
    : (untouched ? '' : String(effCounted))

  // Enter lands on the empty row, never on a carried line: a carried line is last day's
  // entry waiting for today's count, not somewhere to start a new one.
  return (
    <tr ref={rowRef} onBlur={onRowBlur} onKeyDown={(e) => enterRow(e, save)} className="bill-add" hidden={concealed}
      {...(carried ? {} : { 'data-new-row': '' })}
      title={carried ? 'Carried from the last day — type today\'s counts to record it' : undefined}>
      <td className="bill-left" {...missingWhen(typedCode === '')}>
        <Field label={client ? 'Destination' : 'Camp'} value={code} onChange={onCodeType}
          placeholder={client ? 'Add destination' : 'New'}
          onBlur={() => { if (!client && code.trim()) setCode(standardizeCampaignCode(code)) }} />
      </td>
      {!client && <td className="bill-left"><Field label="Source" value={source} onChange={onSourceType} placeholder="Source" /></td>}
      <td className="bill-left"><RateField value={rate} onChange={(v) => { rateTouched.current = true; setRate(v) }} /></td>
      {/* The code is there but the row still has no count to bill: Answered is what it needs. */}
      <td {...missingWhen(typedCode !== '' && !complete)}><Field type="number" label="Answered" placeholder="0" value={answered} onChange={setAnswered} /></td>
      <td><Field type="number" label="Missed" placeholder="0" value={missed} onChange={setMissed} /></td>
      <td><Field type="number" label="Replaced" placeholder="0" value={replacement} onChange={setReplacement} /></td>
      <td>
        <Field
          type="number" bold label="Final count" placeholder="auto"
          value={countedText}
          onChange={(v) => setTyped({ raw: v, replaced: effRep })}
          title={finalCountTitle(side, basis)}
        />
      </td>
      <td className="bill-money">{money2(total)}</td>
      <td className="bill-act">
        {/* The blank row's plus is always there. A carried line's bin keeps out of sight, as a
            saved row's does, until the row is pointed at or typed in. */}
        <div className="bill-actions" {...(busy || !dismissable ? { 'data-show': '' } : {})}>
          {busy ? <Spinner className="h-4 w-4" /> : dismissable ? (
            <button type="button" onClick={onDismiss} title="Not today — remove this carried line" aria-label="Remove this carried line" className="bill-btn bill-btn-danger">
              <TrashIcon />
            </button>
          ) : (
            <button type="button" onClick={add} title={complete ? 'Add this row' : 'Fill in the row to add it'} aria-label="Add this row" className="bill-btn bill-btn-add">
              <PlusIcon />
            </button>
          )}
        </div>
      </td>
    </tr>
  )
}

/**
 * The heading over each table: a dot in the table's tone, its name, and on the right the
 * counts the printed sheet carries, then whatever else the page has to say about the table.
 */
export function SheetHeading({ tone, title, note, children }: {
  tone: 'blue' | 'red'; title: string; note: ReactNode; children?: ReactNode
}) {
  return (
    <div className={cx('mb-2.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1', tone === 'blue' ? 'bill-blue' : 'bill-red')}>
      <h2 className="flex items-center gap-2.5 text-[15px] font-semibold text-slate-100">
        <span className="bill-dot" />
        {title}
      </h2>
      <p className="text-[11.5px] text-slate-400">{note}{children}</p>
    </div>
  )
}
