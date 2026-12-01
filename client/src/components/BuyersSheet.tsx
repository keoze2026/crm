import { useRef } from 'react'
import { saveBuyer } from '../lib/buyers'
import { money, money2, num } from '../lib/format'
import type { Buyer } from '../types'
import { isEnterSubmit } from './sheet'
import { Input, cx } from './ui'
import { useServerDraft } from '../lib/useServerDraft'

/**
 * "Monthly Sheet" of buyers (revenue side), matching the client layout:
 * Sr. No. · Buyers · Total Leads Bought · Average Leads a Day · Rates · Amount Received.
 *
 * "Total Leads Bought" always auto-populates from the Daily Sheet (the SUM of counted
 * Leads in the selected date range), so it changes as the date range changes — it's
 * read-only here. The buyer code and Rates stay editable. Average Leads a Day (= total ÷
 * the buyer's working days with records, N/A when none) and Amount Received (= rate × total)
 * are auto-calculated. Weekends (Sat/Sun) are excluded from every total on this sheet — the
 * server only aggregates weekday (Mon–Fri) records. New buyers show up here once they're
 * used on the Daily Sheet page, so there is no add row. Rows auto-save on blur, or on Enter.
 * Colors match the Daily Sheet.
 *
 * The caller passes only buyers with Leads in the selected range (counted > 0) — see
 * Buyers.tsx. So every total below is over that filtered set, and `buyers.length` in the
 * footer is a count of *active* buyers for the range, not of every buyer on file.
 */
export default function BuyersSheet({ buyers, onChanged }: { buyers: Buyer[]; onChanged: () => void }) {
  const totals = buyers.reduce(
    (a, b) => ({ counted: a.counted + Number(b.counted), revenue: a.revenue + Number(b.revenue) }),
    { counted: 0, revenue: 0 },
  )
  const avgRate = totals.counted > 0 ? totals.revenue / totals.counted : 0
  // Divisor for the grand "Leads a day" = the most active buyer's day count, i.e. the
  // number of business days present in the range.
  const maxDays = buyers.reduce((m, b) => Math.max(m, b.record_days), 0)
  const totalAvgPerDay = maxDays > 0 ? Math.round(totals.counted / maxDays) : 0

  const headCls = 'px-3 py-2.5 text-center text-xs font-bold uppercase tracking-wide bg-[#132a52] text-white'

  return (
    <div className="overflow-x-auto rounded-t-2xl">
      <table className="mx-auto w-[69.06%] min-w-138 table-fixed border-collapse text-sm [&_td]:border [&_td]:border-white/[0.08] [&_th]:border [&_th]:border-white/[0.08]">
        {/* No redistribution — reduced columns just shrink the table. Widths are
            the equal-share ratio (Sr No 0.6, Buyers/Rates 0.75, others 1.0),
            normalised to 100%. */}
        <colgroup>
          <col style={{ width: '11.76%' }} />{/* Sr. No. — −40% */}
          <col style={{ width: '14.71%' }} />{/* Buyers — −25% */}
          <col style={{ width: '19.61%' }} />{/* Total Leads Bought */}
          <col style={{ width: '19.61%' }} />{/* Average Leads a Day */}
          <col style={{ width: '14.71%' }} />{/* Rates — −25% */}
          <col style={{ width: '19.60%' }} />{/* Amount Received */}
        </colgroup>
        <thead>
          <tr>
            <th className={headCls}>Sr. No.</th>
            <th className={headCls}>Buyers</th>
            <th className={headCls}>Total Leads Bought</th>
            <th className={headCls}>Average Leads a Day</th>
            <th className={headCls}>Rates</th>
            <th className={headCls}>Amount Received</th>
          </tr>
        </thead>
        <tbody>
          {buyers.map((b, i) => <BuyerRow key={b.id} index={i + 1} buyer={b} onChanged={onChanged} />)}
        </tbody>
        <tfoot>
          <tr className="bg-[#132a52] font-bold text-white">
            <td className="px-3 py-2.5 text-center text-xs font-bold uppercase">Total</td>
            <td className="px-3 py-2.5 text-center tabular-nums">{num(buyers.length)}</td>
            <td className="px-3 py-2.5 text-center tabular-nums">{num(totals.counted)}</td>
            <td className="px-3 py-2.5 text-center text-white/70">—</td>
            <td className="px-3 py-2.5 text-center tabular-nums" title="Average rate = Amount Received ÷ Total Leads Bought">{money2(avgRate)}</td>
            <td className="px-3 py-2.5 text-center tabular-nums">{money(totals.revenue)}</td>
          </tr>
        </tfoot>
      </table>
      <div className="mt-2 inline-block rounded bg-[#132a52] px-3 py-1.5 text-sm font-semibold text-white">
        Total Average Leads a Day - {num(totalAvgPerDay)}
      </div>
    </div>
  )
}

const td = 'px-2 py-1'
const roCell = cx(td, 'text-center tabular-nums text-slate-100')

// ── Existing buyer row ──────────────────────────────────────────────────────────
function BuyerRow({ index, buyer, onChanged }: { index: number; buyer: Buyer; onChanged: () => void }) {
  const [code, setCode] = useServerDraft(buyer.code)
  const [rate, setRate] = useServerDraft(String(buyer.rate))
  const rowRef = useRef<HTMLTableRowElement>(null)
  const saving = useRef(false)

  const rateNum   = Number(rate) || 0
  const amount    = rateNum * buyer.counted
  const avgPerDay = buyer.record_days > 0 ? Math.round(buyer.counted / buyer.record_days) : null
  const dirty = code.trim() !== buyer.code || rateNum !== buyer.rate

  const save = async () => {
    if (saving.current || !dirty || code.trim() === '') return
    saving.current = true
    try {
      // Name doubles as the code, so keep them in sync. Total Leads Bought is never sent
      // — it always auto-derives from the AHT Daily Billing records for the selected range.
      // Renaming onto an existing buyer's code offers to merge them (see lib/buyers).
      if (await saveBuyer(buyer.id, buyer.code, { code: code.trim(), name: code.trim(), rate: rateNum })) onChanged()
      else setCode(buyer.code)
    } catch (e) { alert((e as Error).message) } finally { saving.current = false }
  }
  const onRowBlur = () => setTimeout(() => {
    if (rowRef.current && !rowRef.current.contains(document.activeElement)) save()
  }, 0)

  return (
    // This sheet has no blank row to move on to (buyers arrive from the billing sheet), so
    // Enter saves the row where it is.
    <tr ref={rowRef} onBlur={onRowBlur} onKeyDown={(e) => { if (isEnterSubmit(e)) save() }} className="bg-[#0a0e17] text-slate-100">
      <td className={roCell}>{num(index)}</td>
      <td className={td}><Input value={code} onChange={(e) => setCode(e.target.value)} /></td>
      <td className={roCell}>{num(buyer.counted)}</td>
      <td className={roCell}>{avgPerDay === null ? 'N/A' : num(avgPerDay)}</td>
      <td className={td}><Input type="number" min="0" step="0.01" value={rate} onChange={(e) => setRate(e.target.value)} className="text-right" /></td>
      <td className={cx(roCell, 'font-bold')}>{money(amount)}</td>
    </tr>
  )
}
