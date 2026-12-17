import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from '../api/client'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import DailyBillingSheet, { SheetHeading } from '../components/DailyBillingSheet'
import { DATE_PILL, DateRangeControl, type Range } from '../components/DateRange'
import { PageLoader, cx } from '../components/ui'
import {
  aggregateClientRows, aggregateTrafficRows, billingSummary, campCount, carryForward, clientCount,
  clientRows, finalProfit, marginPct, recordHasCalls, rowHasCalls, sourceCount, totalsOf, trafficRows, withUnsaved,
  type Figures,
} from '../lib/dailyBilling'
import { buildDailyBillingPdf } from '../lib/dailyBillingPdf'
import { daysBeforeIso, fileDateRange, formatDate, formatRangeLong, money2, num, todayRange } from '../lib/format'
import { useAsync } from '../lib/useAsync'
import type { Buyer, CallRecord, Campaign, Destination } from '../types'

/**
 * AHT Daily Billing — the Daily Sheet (client billing) and the Campaigns sheet (traffic
 * source cost) on one page, to the Keoze design (Keoze-AHT-Daily-Billing.pdf): one narrow
 * column down the middle of the page — three tinted figures, the two tables as white
 * sheets, the Final Profit band and the formulas in a footnote.
 *
 * A single day is edited in place and opens with the last day's clients and sources
 * carried forward at their rates, counts blank, so the team only types the day's figures.
 * A date range reads as a roll-up. The cost side and the profit need the Campaigns
 * permission, as the Campaigns sheet did — without it the page is the client billing alone.
 */

/** How far back a day looks for the last one with records to carry forward. */
const CARRY_LOOKBACK_DAYS = 14

/** The design is set in Inter, as the Dashboard is; the rest of the app stays on Poppins. */
const INTER = "'Inter', 'Poppins', ui-sans-serif, system-ui, sans-serif"

/**
 * Put text on the clipboard. The async clipboard only exists on a secure page (https or
 * localhost), so anywhere else this falls back to selecting the text and copying that.
 */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch { /* refused — try the selection route */ }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    area.remove()
  }
}

interface Loaded {
  clientRecords: CallRecord[]
  trafficRecords: CallRecord[]
  /** Records of the days before this one (single-day view only), for the carry-forward. */
  previousClient: CallRecord[]
  previousTraffic: CallRecord[]
  buyers: Buyer[]
  campaigns: Campaign[]
  destinations: Destination[]
}

export default function DailyBillingPage() {
  const { canAccess } = useAuth()
  const showCost = canAccess('campaigns')
  // Opens on today — or on the day a link names (?day=2026-06-09, from the P&L Calendar).
  const [params] = useSearchParams()
  const [range, setRange] = useState<Range>(() => {
    const day = params.get('day')
    return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? { from: day, to: day } : todayRange()
  })
  const single = range.from === range.to

  // Every GET starts before the first await, so a change anyone makes to records, buyers,
  // campaigns or sources re-runs this quietly (lib/live).
  const data = useAsync<Loaded>(async () => {
    const filters = { from: range.from, to: range.to, page: 1, per_page: 9999 }
    const before = { from: daysBeforeIso(range.from, CARRY_LOOKBACK_DAYS), to: daysBeforeIso(range.from, 1), page: 1, per_page: 9999 }
    const none = Promise.resolve(null)
    const [clientPage, trafficPage, prevClient, prevTraffic, buyers, campaigns, destinations] = await Promise.all([
      api.records({ ...filters, type: 'buyer' }),
      showCost ? api.records({ ...filters, type: 'campaign' }) : none,
      single ? api.records({ ...before, type: 'buyer' }) : none,
      single && showCost ? api.records({ ...before, type: 'campaign' }) : none,
      api.buyers(),
      showCost ? api.campaigns() : Promise.resolve([] as Campaign[]),
      showCost ? api.destinations() : Promise.resolve([] as Destination[]),
    ])
    return {
      clientRecords: clientPage.data,
      trafficRecords: trafficPage?.data ?? [],
      previousClient: prevClient?.data ?? [],
      previousTraffic: prevTraffic?.data ?? [],
      buyers, campaigns, destinations,
    }
  }, [range.from, range.to, showCost, single])

  const view = useMemo(() => {
    if (!data.data) return null
    const { clientRecords, trafficRecords, previousClient, previousTraffic } = data.data
    const client = single ? clientRows(clientRecords) : aggregateClientRows(clientRecords)
    const traffic = single ? trafficRows(trafficRecords) : aggregateTrafficRows(trafficRecords)
    const clientTotals = totalsOf(client)
    const trafficTotals = totalsOf(traffic)
    return {
      client, traffic, clientTotals, trafficTotals,
      carriedClient: single ? carryForward('client', previousClient, clientRecords) : { from: null, rows: [] },
      carriedTraffic: single ? carryForward('traffic', previousTraffic, trafficRecords) : { from: null, rows: [] },
      // The headings count what ran: a line with no calls is out of sight on the sheet
      // (lib/dailyBilling recordHasCalls), so it is not one of "33 clients" either.
      clients: clientCount(clientRecords.filter(recordHasCalls)),
      camps: campCount(trafficRecords.filter(recordHasCalls)),
      sources: sourceCount(trafficRecords.filter(recordHasCalls)),
      profit: finalProfit(clientTotals.totalBill, trafficTotals.totalBill),
      margin: marginPct(clientTotals.totalBill, trafficTotals.totalBill),
    }
  }, [data.data, single])

  // What the rows on screen hold that is not saved yet, by table and row. The TOTAL bands,
  // the three figures and the profit are shown with it added in, so the page adds up at
  // every moment of typing a row — not only once the row has saved. Each row takes its own
  // entry back when it saves, is dropped, or leaves the screen.
  const [unsaved, setUnsaved] = useState<Record<string, Figures>>({})
  const reportUnsaved = useCallback((key: string, figures: Figures | null) => setUnsaved((u) => {
    if (figures === null) {
      if (!(key in u)) return u
      const rest = { ...u }
      delete rest[key]
      return rest
    }
    return { ...u, [key]: figures }
  }), [])
  const unsavedOf = (side: 'client' | 'traffic') =>
    Object.entries(unsaved).filter(([key]) => key.startsWith(`${side}:`)).map(([, figures]) => figures)
  const live = view && (() => {
    const clientTotals = withUnsaved(view.clientTotals, unsavedOf('client'))
    const trafficTotals = withUnsaved(view.trafficTotals, unsavedOf('traffic'))
    return {
      clientTotals, trafficTotals,
      profit: finalProfit(clientTotals.totalBill, trafficTotals.totalBill),
      margin: marginPct(clientTotals.totalBill, trafficTotals.totalBill),
    }
  })()

  const dateLabel = single ? formatRangeLong(range.from, range.from) : formatRangeLong(range.from, range.to)

  const downloadPdf = () => {
    if (!view) return
    // The printed copy is of what is saved, and lists the lines that had calls; the totals
    // are the same either way.
    const doc = buildDailyBillingPdf({
      dateLabel,
      client: view.client.filter(rowHasCalls), clientTotals: view.clientTotals, clients: view.clients,
      traffic: showCost ? view.traffic.filter(rowHasCalls) : null, trafficTotals: view.trafficTotals,
      camps: view.camps, sources: view.sources,
      profit: view.profit, margin: view.margin,
    })
    doc.save(`aht-daily-billing-${fileDateRange(range.from, range.to)}.pdf`)
  }

  // Copy summary: the three figures as text, for pasting into a chat. The button says what
  // happened for a moment, then goes back to its label.
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle')
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(copiedTimer.current), [])
  const copySummary = async () => {
    if (!view || !live) return
    const ok = await copyText(billingSummary({
      dateLabel,
      clients: view.clients,
      clientTotals: live.clientTotals,
      traffic: showCost ? { camps: view.camps, sources: view.sources, totals: live.trafficTotals } : null,
    }))
    setCopied(ok ? 'done' : 'failed')
    clearTimeout(copiedTimer.current)
    copiedTimer.current = setTimeout(() => setCopied('idle'), 2000)
  }

  const entities = (data.data?.buyers ?? []).map((b) => ({ id: b.id, code: b.code, rate: b.rate }))
  const gain = (live?.profit ?? 0) >= 0

  return (
    <div style={{ fontFamily: INTER }}>
      {/* The design's one column: 712px, centred under the bar. */}
      <div className="mx-auto w-full max-w-[712px]">
        {/* The heading and its controls share one line at the design's width: the subtitle is
            set a touch small and the button's text matched to it so all three fit in 712px. */}
        <div className="mb-6 flex flex-col gap-x-2 gap-y-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-50">AHT Daily Billing</h1>
            <p className="mt-1.5 text-[12.5px] text-slate-400">Client billing vs traffic source cost — final profit report</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <DateRangeControl value={range} onChange={setRange} />
            <button type="button" onClick={copySummary} disabled={!view} aria-live="polite"
              className={cx(DATE_PILL, 'min-w-[118px] justify-center whitespace-nowrap text-[13px]! disabled:cursor-not-allowed disabled:opacity-50')}>
              {copied === 'done' ? 'Copied' : copied === 'failed' ? 'Copy failed' : 'Copy summary'}
            </button>
          </div>
        </div>

        {data.error && <p className="mb-4 text-sm text-red-400">{data.error}</p>}

        {data.loading || !view || !live ? (
          <PageLoader label="Loading billing…" />
        ) : (
          <div className="space-y-8">
            {/* The three figures */}
            <div className={cx('grid gap-3', showCost ? 'sm:grid-cols-3' : 'sm:max-w-[229px]')}>
              <Figure tone="blue" label="Client billing" value={money2(live.clientTotals.totalBill)}
                hint={`${num(live.clientTotals.finalCount)} final count · ${num(live.clientTotals.replaced)} replaced`} />
              {showCost && (
                <>
                  <Figure tone="red" label="Traffic source cost" value={money2(live.trafficTotals.totalBill)}
                    hint={`${num(live.trafficTotals.finalCount)} final count · ${num(live.trafficTotals.replaced)} replaced`} />
                  <Figure tone={gain ? 'green' : 'red'} strong label="Final profit" value={money2(live.profit)}
                    hint={live.margin === null ? 'no client billing yet' : `${live.margin}% margin`} />
                </>
              )}
            </div>

            {/* Client billing */}
            <section>
              <SheetHeading
                tone="blue"
                title="Client billing"
                note={<>{num(view.clients)} {view.clients === 1 ? 'client' : 'clients'} · price high to low</>}
              >
                {!single && <> · pick one day to edit</>}
                <Carried carry={view.carriedClient} />
              </SheetHeading>
              <DailyBillingSheet
                side="client"
                date={range.from}
                editable={single}
                records={data.data!.clientRecords}
                rows={view.client}
                totals={live.clientTotals}
                carried={view.carriedClient.rows}
                entities={entities}
                destinations={[]}
                campaigns={[]}
                onChanged={data.reload}
                onUnsaved={(row, figures) => reportUnsaved('client:' + row, figures)}
              />
            </section>

            {/* Traffic source cost */}
            {showCost && (
              <section>
                <SheetHeading
                  tone="red"
                  title="Traffic source cost"
                  note={<>{num(view.camps)} {view.camps === 1 ? 'camp' : 'camps'} · {num(view.sources)} {view.sources === 1 ? 'source' : 'sources'} · price high to low</>}
                >
                  {!single && <> · pick one day to edit</>}
                  <Carried carry={view.carriedTraffic} />
                </SheetHeading>
                <DailyBillingSheet
                  side="traffic"
                  date={range.from}
                  editable={single}
                  records={data.data!.trafficRecords}
                  rows={view.traffic}
                  totals={live.trafficTotals}
                  carried={view.carriedTraffic.rows}
                  entities={[]}
                  destinations={data.data!.destinations}
                  campaigns={data.data!.campaigns}
                  onChanged={data.reload}
                  onUnsaved={(row, figures) => reportUnsaved('traffic:' + row, figures)}
                />
              </section>
            )}

            <div className="space-y-3.5">
              {/* Final profit */}
              {showCost && (
                <div className={cx(
                  'bill-panel flex flex-col gap-1 rounded-xl px-5 py-3 sm:flex-row sm:items-center sm:justify-between',
                  gain ? 'bill-green' : 'bill-red',
                )}>
                  <span className="bill-ink flex items-center gap-2.5 text-[11px] font-semibold uppercase tracking-[0.1em]">
                    <span className="bill-dot" />
                    Final profit
                  </span>
                  <span className="flex flex-wrap items-baseline gap-x-2.5 tabular-nums">
                    <span className="bill-ink text-[13px] opacity-70">{money2(live.clientTotals.totalBill)} − {money2(live.trafficTotals.totalBill)} =</span>
                    <span className="bill-strong text-xl font-bold leading-7 tracking-tight">{money2(live.profit)}</span>
                  </span>
                </div>
              )}

              {/* The formulas, and the printed copy */}
              <p className="text-xs leading-[1.7] text-slate-400">
                <Term>Final count:</Term> Client = Answered + Missed − Replaced.
                {showCost && <> Traffic = Answered − Replaced.</>}
                {' '}Type the Final count and Replaced fills in; type Replaced and the Final count fills in.
                {' '}<Term>Total bill</Term> = Final count × Rate.
                {showCost && <> <Term>Final profit</Term> = Client billing − Traffic source cost.</>}
                {' '}· {dateLabel} ·{' '}
                <button type="button" onClick={downloadPdf}
                  className="rounded-sm font-medium text-slate-300 underline decoration-white/25 underline-offset-2 hover:text-white hover:decoration-white/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40">
                  Download PDF
                </button>
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/** The note beside a table's heading saying what was carried forward and from when. */
function Carried({ carry }: { carry: { from: string | null; rows: unknown[] } }) {
  if (!carry.from || carry.rows.length === 0) return null
  return (
    <>
      {' · '}
      <span className="bill-ink">
        {num(carry.rows.length)} {carry.rows.length === 1 ? 'line' : 'lines'} carried from {formatDate(carry.from)} — type today's counts
      </span>
    </>
  )
}

/** A term the footnote defines. */
function Term({ children }: { children: ReactNode }) {
  return <span className="font-semibold text-slate-300">{children}</span>
}

/**
 * One of the three figures across the top — a dot and the label in the panel's tone, the
 * money, and what it is made of beneath. `strong` paints the money in the tone too (the
 * profit: green when there is one, red when there is not).
 */
function Figure({ tone, label, value, hint, strong }: {
  tone: 'blue' | 'red' | 'green'; label: string; value: ReactNode; hint: ReactNode; strong?: boolean
}) {
  return (
    <div className={cx('bill-panel rounded-[14px] px-5 py-4', `bill-${tone}`)}>
      <p className="bill-ink flex items-center gap-2.5 text-[11px] font-semibold uppercase leading-4 tracking-[0.1em]">
        <span className="bill-dot" />
        {label}
      </p>
      <p className={cx('mt-2.5 text-2xl font-semibold leading-[30px] tracking-tight tabular-nums', strong ? 'bill-strong' : 'text-slate-50')}>{value}</p>
      <p className="mt-1.5 text-xs leading-4 text-slate-400">{hint}</p>
    </div>
  )
}
