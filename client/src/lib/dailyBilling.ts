import { bundleCampaignRecords, normalizeCode } from './bundle'
import type { CallRecord } from '../types'

/**
 * The AHT Daily Billing page: the client (buyer, revenue) side and the traffic-source
 * (campaign, cost) side of one day — or one date range — on a single sheet, with the
 * client's own formulas:
 *
 *   Client  Final Count = Answered + Missed − Replaced   (auto-filled; typed over for a
 *                                                          client whose missed calls don't count)
 *   Traffic Final Count = Answered − Replaced              (auto-filled the same way)
 *   Total Bill          = Final Count × Rate               (the stored total_bill)
 *   Final Profit        = Client Billing − Traffic Source Cost
 *
 * Replaced is typed on both sides and ALWAYS comes off the Final Count — also on a line
 * whose count was typed over (see {@link CountBasis}).
 *
 * Everything here is a pure function of the records the API already returns, so the
 * numbers on this page are the same ones the Complete Report and the Dashboard show.
 */

// ── Formulas ──────────────────────────────────────────────────────────────────

/** A whole count, never negative, out of whatever a cell holds — what the server stores. */
export const wholeCount = (v: number | string) => Math.max(0, Math.trunc(Number(v) || 0))
const int = wholeCount

/**
 * What a line's Final Count is counted from, before Replaced comes off it:
 *
 *   answered+missed  every call counts — the client side's own formula;
 *   answered         missed calls are not billed — the traffic side's own formula, and a
 *                    client whose missed calls don't count;
 *   fixed            a count somebody keyed in that is neither of those.
 *
 * Whichever it is, Final Count = that − Replaced, never below 0. So typing a Replaced
 * always moves the count and the bill, which a typed-over count used to ignore.
 */
export type CountBasis =
  | { kind: 'answered+missed' }
  | { kind: 'answered' }
  | { kind: 'fixed'; count: number }

/** The side's own formula: what a new line counts from until its Final Count is typed over. */
export function defaultBasis(side: 'client' | 'traffic'): CountBasis {
  return { kind: side === 'client' ? 'answered+missed' : 'answered' }
}

/** Final Count = the basis − Replaced, never below 0. */
export function finalCountFrom(
  basis: CountBasis, answered: number | string, missed: number | string, replaced: number | string,
): number {
  const before = basis.kind === 'fixed' ? basis.count
    : basis.kind === 'answered' ? int(answered)
    : int(answered) + int(missed)
  return Math.max(0, before - int(replaced))
}

/** A client row's Final Count by formula: Answered + Missed − Replaced, never below 0. */
export function clientFinalCount(answered: number | string, missed: number | string, replaced: number | string): number {
  return finalCountFrom({ kind: 'answered+missed' }, answered, missed, replaced)
}

/** A traffic row's Final Count by formula: Answered − Replaced, never below 0. */
export function trafficFinalCount(answered: number | string, replaced: number | string): number {
  return finalCountFrom({ kind: 'answered' }, answered, 0, replaced)
}

/**
 * How a stored record's Final Count was arrived at, read back from its own figures, so the
 * sheet goes on deriving it the same way as the row is edited. The side's own formula is
 * tried first, then the other one (a client billed on answered calls only; a source billed
 * on missed calls too). A count that is neither was keyed in: what it stood at before
 * Replaced — Final Count + Replaced — is kept, and Replaced still comes off it.
 */
export function countBasis(
  side: 'client' | 'traffic', r: Pick<CallRecord, 'answered' | 'missed' | 'replacement' | 'counted'>,
): CountBasis {
  const own = defaultBasis(side)
  const other: CountBasis = { kind: own.kind === 'answered' ? 'answered+missed' : 'answered' }
  const counted = int(r.counted)
  for (const basis of [own, other]) {
    if (counted === finalCountFrom(basis, r.answered, r.missed, r.replacement)) return basis
  }
  return { kind: 'fixed', count: counted + int(r.replacement) }
}

/**
 * The basis a Final Count typed into the cell sets: the count as typed, with the Replaced
 * that was on the row at that moment put back, so a Replaced entered afterwards comes off
 * the typed count instead of being ignored.
 */
export function typedBasis(typedCount: number | string, replacedThen: number | string): CountBasis {
  return { kind: 'fixed', count: int(typedCount) + int(replacedThen) }
}

/** Total Bill = Final Count × Rate. Money never rounds here; the formatter shows 2 decimals. */
export function totalBill(finalCount: number | string, rate: number | string): number {
  return int(finalCount) * (Number(rate) || 0)
}

export function finalProfit(clientBilling: number, trafficCost: number): number {
  return clientBilling - trafficCost
}

/** Profit as a share of client billing, one decimal; null when nothing was billed. */
export function marginPct(clientBilling: number, trafficCost: number): number | null {
  if (clientBilling <= 0) return null
  return Math.round((finalProfit(clientBilling, trafficCost) / clientBilling) * 1000) / 10
}

// ── Rows ──────────────────────────────────────────────────────────────────────

/**
 * True when a line had calls: something answered, missed or counted. A client or a traffic
 * source with none that day is inactive, and the sheet keeps it out of sight until asked —
 * as it does the lines carried from the last day that nobody has filled in yet. Hiding one
 * never changes a total: a line with no calls bills nothing.
 */
export function recordHasCalls(r: Pick<CallRecord, 'answered' | 'missed' | 'counted'>): boolean {
  return (Number(r.answered) || 0) > 0 || (Number(r.missed) || 0) > 0 || (Number(r.counted) || 0) > 0
}

/** The same test on a printed line (a day's record, or a range's roll-up). */
export function rowHasCalls(r: Pick<BillingRow, 'answered' | 'missed' | 'finalCount'>): boolean {
  return r.answered > 0 || r.missed > 0 || r.finalCount > 0
}

/** One printed line of either table — a single record on a day, or a roll-up over a range. */
export interface BillingRow {
  key: string
  /** Destination (client — the buyer itself) or Camp (traffic). */
  code: string
  /** Traffic source (traffic side only). */
  source: string
  rate: number
  answered: number
  missed: number
  replaced: number
  finalCount: number
  totalBill: number
  /** How many records the line stands for (1 on a single day). */
  records: number
}

export interface BillingTotals {
  answered: number
  missed: number
  replaced: number
  finalCount: number
  totalBill: number
  /** Average rate = Total Bill ÷ Final Count; 0 when nothing was counted. */
  avgRate: number
}

/** Price high to low, as every billing sheet in the app is read; ties by bill, then code. */
export function sortByPrice<T extends { rate: number; totalBill: number; code: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => b.rate - a.rate || b.totalBill - a.totalBill || a.code.localeCompare(b.code))
}

/** A client record as one line, exactly as stored. */
export function clientRecordRow(r: CallRecord): BillingRow {
  return {
    key: String(r.id),
    code: r.buyer_code ?? '—',
    source: '',
    rate: Number(r.rate) || 0,
    answered: Number(r.answered) || 0,
    missed: Number(r.missed) || 0,
    replaced: Number(r.replacement) || 0,
    finalCount: Number(r.counted) || 0,
    totalBill: Number(r.total_bill) || 0,
    records: 1,
  }
}

/** A traffic record as one line, exactly as stored. */
export function trafficRecordRow(r: CallRecord): BillingRow {
  return {
    key: String(r.id),
    code: r.campaign_code ?? '—',
    source: r.source ?? '—',
    rate: Number(r.rate) || 0,
    answered: Number(r.answered) || 0,
    missed: Number(r.missed) || 0,
    replaced: Number(r.replacement) || 0,
    finalCount: Number(r.counted) || 0,
    totalBill: Number(r.total_bill) || 0,
    records: 1,
  }
}

/** Single-day client lines, price high to low. */
export function clientRows(records: CallRecord[]): BillingRow[] {
  return sortByPrice(records.map(clientRecordRow))
}

/** Single-day traffic lines, price high to low. */
export function trafficRows(records: CallRecord[]): BillingRow[] {
  return sortByPrice(records.map(trafficRecordRow))
}

/**
 * A date range rolled up to one line per client (buyer). Volumes and bills are summed;
 * the rate shown is the weighted average (Total Bill ÷ Final Count), which is the rate the
 * client was actually billed at across the days.
 */
export function aggregateClientRows(records: CallRecord[]): BillingRow[] {
  const groups = new Map<string, BillingRow>()
  for (const r of records) {
    const key = r.buyer_id != null ? `b${r.buyer_id}` : `c${normalizeCode(r.buyer_code)}`
    const line = clientRecordRow(r)
    const g = groups.get(key)
    if (!g) { groups.set(key, { ...line, key }); continue }
    g.answered += line.answered
    g.missed += line.missed
    g.replaced += line.replaced
    g.finalCount += line.finalCount
    g.totalBill += line.totalBill
    g.records += 1
  }
  const rows = [...groups.values()].map((g) => ({ ...g, rate: g.finalCount > 0 ? g.totalBill / g.finalCount : 0 }))
  return sortByPrice(rows)
}

/** A date range rolled up to one line per camp + source (lib/bundle does the matching). */
export function aggregateTrafficRows(records: CallRecord[]): BillingRow[] {
  return sortByPrice(bundleCampaignRecords(records).map((b) => ({
    key: b.key,
    code: b.camp,
    source: b.source,
    rate: b.rate,
    answered: b.answered,
    missed: b.missed,
    replaced: b.replacement,
    finalCount: b.counted,
    totalBill: b.total_bill,
    records: b.count,
  })))
}

export function totalsOf(rows: BillingRow[]): BillingTotals {
  const t = rows.reduce(
    (a, r) => ({
      answered: a.answered + r.answered,
      missed: a.missed + r.missed,
      replaced: a.replaced + r.replaced,
      finalCount: a.finalCount + r.finalCount,
      totalBill: a.totalBill + r.totalBill,
    }),
    { answered: 0, missed: 0, replaced: 0, finalCount: 0, totalBill: 0 },
  )
  return { ...t, avgRate: t.finalCount > 0 ? t.totalBill / t.finalCount : 0 }
}

/** The five figures a line adds to its table's TOTAL band. */
export type Figures = Pick<BillingTotals, 'answered' | 'missed' | 'replaced' | 'finalCount' | 'totalBill'>

/**
 * The totals with what is typed but not saved yet added in: each entry is how far a row on
 * screen stands from its saved record (a new row's whole figures). The TOTAL band, the
 * three figures and the profit are shown from this, so the sheet adds up while a row is
 * being typed, not only once it has saved.
 */
export function withUnsaved(totals: BillingTotals, unsaved: Figures[]): BillingTotals {
  const t = unsaved.reduce<Figures>(
    (a, d) => ({
      answered: a.answered + d.answered,
      missed: a.missed + d.missed,
      replaced: a.replaced + d.replaced,
      finalCount: a.finalCount + d.finalCount,
      totalBill: a.totalBill + d.totalBill,
    }),
    totals,
  )
  return {
    answered: t.answered, missed: t.missed, replaced: t.replaced, finalCount: t.finalCount, totalBill: t.totalBill,
    avgRate: t.finalCount > 0 ? t.totalBill / t.finalCount : 0,
  }
}

// ── Carry-forward: a new day starts from the last one ─────────────────────────

/** A client or camp + source carried from the last day that had records, at its rate. */
export interface CarriedRow {
  key: string
  code: string
  source: string
  rate: number
}

export interface CarryForward {
  /** The day the rows were carried from; null when there is nothing to carry. */
  from: string | null
  rows: CarriedRow[]
}

const carryKey = (side: 'client' | 'traffic', r: CallRecord) =>
  side === 'client' ? normalizeCode(r.buyer_code) : `${normalizeCode(r.campaign_code)} ${normalizeCode(r.source)}`

/** What identifies a line: the destination on the client side, camp + source on the traffic side. */
export interface LineIdentity { code: string | null | undefined; source?: string | null | undefined }

export const recordIdentity = (side: 'client' | 'traffic', r: CallRecord): LineIdentity =>
  side === 'client' ? { code: r.buyer_code } : { code: r.campaign_code, source: r.source }

/**
 * Whether two lines name the same destination, loosely enough to catch how the team
 * actually types: case, spaces and punctuation are ignored (lib/bundle normalizeCode), and
 * on the traffic side a source that was keyed short one day and in full the next ("PD",
 * then "PD-02 & AA") still counts as the same line under the same camp — one is a prefix of
 * the other. A blank code never matches anything.
 */
export function sameLine(side: 'client' | 'traffic', a: LineIdentity, b: LineIdentity): boolean {
  const ca = normalizeCode(a.code)
  if (ca === '' || ca !== normalizeCode(b.code)) return false
  if (side === 'client') return true
  const sa = normalizeCode(a.source)
  const sb = normalizeCode(b.source)
  return sa === sb || sa.startsWith(sb) || sb.startsWith(sa)
}

/**
 * The rows a new day opens with: every client (or camp + source) of the most recent
 * earlier day that has records, at the rate it was billed that day, with blank counts —
 * so the team types the day's figures instead of retyping forty codes. Anything already
 * recorded today is left out (matched with {@link sameLine}), so a half-filled day only
 * offers what is still missing.
 */
export function carryForward(side: 'client' | 'traffic', previous: CallRecord[], today: CallRecord[]): CarryForward {
  if (previous.length === 0) return { from: null, rows: [] }
  const from = previous.reduce((m, r) => (r.record_date > m ? r.record_date : m), previous[0].record_date)
  const done = today.map((r) => recordIdentity(side, r))
  const seen = new Map<string, CarriedRow>()
  for (const r of previous) {
    if (r.record_date !== from) continue
    const key = carryKey(side, r)
    if (key.trim() === '' || seen.has(key)) continue
    const id = recordIdentity(side, r)
    if (done.some((t) => sameLine(side, t, id))) continue
    seen.set(key, {
      key,
      code: side === 'client' ? (r.buyer_code ?? '') : (r.campaign_code ?? ''),
      source: side === 'client' ? '' : (r.source ?? ''),
      rate: Number(r.rate) || 0,
    })
  }
  const rows = [...seen.values()].sort((a, b) => b.rate - a.rate || a.code.localeCompare(b.code) || a.source.localeCompare(b.source))
  return { from, rows }
}

// ── Counts for the section headings ───────────────────────────────────────────

/** Distinct clients (buyers) on the sheet. */
export function clientCount(records: CallRecord[]): number {
  return new Set(records.map((r) => (r.buyer_id != null ? `b${r.buyer_id}` : `c${normalizeCode(r.buyer_code)}`))).size
}

/**
 * How many camps a campaign code names. The team keys a run of camps on one line —
 * "H-02 & 03" is two camps, "H-04, 05, 06 & 07" four — so each number in the code is a
 * camp. A code with no number ("GOOGLE") is one camp.
 */
export function campsInCode(code: string | null | undefined): number {
  const numbers = (code ?? '').match(/\d+/g)
  return numbers && numbers.length > 0 ? numbers.length : 1
}

/** Camps on the sheet: the camps named by each distinct campaign code, added up. */
export function campCount(records: CallRecord[]): number {
  const codes = new Map<string, string>()
  for (const r of records) {
    const k = normalizeCode(r.campaign_code)
    if (k !== '' && !codes.has(k)) codes.set(k, r.campaign_code ?? '')
  }
  let n = 0
  for (const code of codes.values()) n += campsInCode(code)
  return n
}

/** Distinct traffic sources on the sheet (case, spaces and punctuation ignored). */
export function sourceCount(records: CallRecord[]): number {
  return new Set(records.map((r) => normalizeCode(r.source)).filter((s) => s !== '')).size
}

// ── What the sheet prints ─────────────────────────────────────────────────────

/**
 * A rate as the sheet prints it: the dollar sign and the number as it was keyed, with no
 * padding zeros — "$55", "$48.5". A roll-up's average rate is held to four decimals so a
 * recurring fraction does not run across the column.
 */
export function rateLabel(rate: number | string): string {
  const n = Number(rate) || 0
  return `$${Math.round(n * 10000) / 10000}`
}

export interface BillingSummaryInput {
  dateLabel: string
  clients: number
  clientTotals: BillingTotals
  /** Null when the viewer may not see the cost side; the summary is then billing only. */
  traffic: { camps: number; sources: number; totals: BillingTotals } | null
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const count = new Intl.NumberFormat('en-US')
const plural = (n: number, one: string, many: string) => `${count.format(n)} ${n === 1 ? one : many}`

/**
 * The page's three figures as plain text, for pasting into a chat or an email: one line per
 * figure with what it is made of, the way the tiles read.
 */
export function billingSummary(input: BillingSummaryInput): string {
  const ct = input.clientTotals
  const lines = [
    `AHT Daily Billing — ${input.dateLabel}`,
    `Client billing: ${usd.format(ct.totalBill)} (${plural(input.clients, 'client', 'clients')} · ${count.format(ct.finalCount)} final count · ${count.format(ct.replaced)} replaced)`,
  ]
  if (input.traffic) {
    const tt = input.traffic.totals
    const margin = marginPct(ct.totalBill, tt.totalBill)
    lines.push(
      `Traffic source cost: ${usd.format(tt.totalBill)} (${plural(input.traffic.camps, 'camp', 'camps')} · ${plural(input.traffic.sources, 'source', 'sources')} · ${count.format(tt.finalCount)} final count · ${count.format(tt.replaced)} replaced)`,
      `Final profit: ${usd.format(finalProfit(ct.totalBill, tt.totalBill))}${margin === null ? '' : ` (${margin}% margin)`}`,
    )
  }
  return lines.join('\n')
}
