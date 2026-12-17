import { describe, expect, it } from 'vitest'
import { clientRevenue, lastBilledDay } from './clientRevenue'
import type { CallRecord } from '../types'

let nextId = 1
const rec = (over: Partial<CallRecord>): CallRecord => ({
  id: nextId++,
  record_date: '2026-12-08',
  record_type: 'buyer',
  buyer_id: 1,
  buyer_code: 'RTG 04',
  campaign_id: null,
  campaign_code: null,
  source: null,
  answered: 0,
  missed: 0,
  replacement: 0,
  counted: 0,
  rate: 0,
  total_bill: 0,
  ...over,
})

describe('clientRevenue', () => {
  it('rolls a client up across days and ranks clients by revenue', () => {
    const r = clientRevenue([
      rec({ buyer_id: 1, buyer_code: 'RTG 04', answered: 10, counted: 10, rate: 20, total_bill: 200 }),
      rec({ buyer_id: 1, buyer_code: 'RTG 04', record_date: '2026-12-09', answered: 5, counted: 5, rate: 24, total_bill: 120 }),
      rec({ buyer_id: 2, buyer_code: 'NEO', answered: 30, counted: 25, rate: 18, total_bill: 450 }),
    ])
    expect(r.rows.map((x) => [x.code, x.totalBill, x.finalCount])).toEqual([
      ['NEO', 450, 25],
      ['RTG 04', 320, 15],
    ])
    // A range's price is what the client was billed on average: 320 ÷ 15.
    expect(r.rows[1].rate).toBeCloseTo(21.333, 3)
    expect(r.revenue).toBe(770)
    expect(r.leads).toBe(40)
    expect(r.avgPrice).toBeCloseTo(19.25, 5)
  })

  it('leaves out lines with no calls, as the billing sheet does', () => {
    const r = clientRevenue([
      rec({ buyer_id: 1, buyer_code: 'RTG 04', answered: 4, counted: 4, rate: 10, total_bill: 40 }),
      rec({ buyer_id: 3, buyer_code: 'EKU', rate: 15 }), // carried forward, never filled in
    ])
    expect(r.rows.map((x) => x.code)).toEqual(['RTG 04'])
  })

  it('keeps a client with calls but nothing billed, and has no price with no leads', () => {
    const r = clientRevenue([rec({ buyer_id: 4, buyer_code: 'DEE', missed: 6 })])
    expect(r.rows).toHaveLength(1)
    expect(r.revenue).toBe(0)
    expect(r.avgPrice).toBeNull()
  })

  it('ranks equal revenue by code', () => {
    const r = clientRevenue([
      rec({ buyer_id: 5, buyer_code: 'ZZY', counted: 1, total_bill: 10 }),
      rec({ buyer_id: 6, buyer_code: 'AAT', counted: 1, total_bill: 10 }),
    ])
    expect(r.rows.map((x) => x.code)).toEqual(['AAT', 'ZZY'])
  })

  it('is empty for no records', () => {
    expect(clientRevenue([])).toEqual({ rows: [], revenue: 0, leads: 0, avgPrice: null })
  })
})

describe('lastBilledDay', () => {
  it('is the latest day with calls', () => {
    expect(lastBilledDay([
      rec({ record_date: '2026-12-03', counted: 2 }),
      rec({ record_date: '2026-12-08', answered: 1 }),
      rec({ record_date: '2026-12-10' }), // no calls: not billed
    ])).toBe('2026-12-08')
  })
  it('is null when nothing had calls', () => {
    expect(lastBilledDay([rec({})])).toBeNull()
    expect(lastBilledDay([])).toBeNull()
  })
})
