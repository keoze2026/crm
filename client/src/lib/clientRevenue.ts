// Revenue by client, on the Dashboard: the AHT Daily Billing page's own client roll-up (one
// line per client — the buyer itself — over the range, lib/dailyBilling) ranked by what each
// billed. Built from the same billing records as that page, so the two always agree, and
// their sum is the Dashboard's revenue (the analytics summary adds up the same records).
import { aggregateClientRows, recordHasCalls, rowHasCalls, type BillingRow } from './dailyBilling'
import type { CallRecord } from '../types'

export interface ClientRevenue {
  /** One line per client that had calls, revenue high to low (ties by code). */
  rows: BillingRow[]
  revenue: number
  /** Final count: the leads the clients pay for. */
  leads: number
  /** Revenue ÷ leads — the price clients paid on average; null with no leads. */
  avgPrice: number | null
}

export function clientRevenue(records: CallRecord[]): ClientRevenue {
  const rows = aggregateClientRows(records)
    .filter(rowHasCalls)
    .sort((a, b) => b.totalBill - a.totalBill || a.code.localeCompare(b.code))
  const revenue = rows.reduce((t, r) => t + r.totalBill, 0)
  const leads = rows.reduce((t, r) => t + r.finalCount, 0)
  return { rows, revenue, leads, avgPrice: leads > 0 ? revenue / leads : null }
}

/** The latest day among these records with any calls on a client line, or null for none. */
export function lastBilledDay(records: CallRecord[]): string | null {
  let last: string | null = null
  for (const r of records) {
    if (recordHasCalls(r) && (last === null || r.record_date > last)) last = r.record_date
  }
  return last
}
