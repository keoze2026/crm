import { describe, expect, it } from 'vitest'
import type { CallRecord } from '../types'
import {
  aggregateClientRows, aggregateTrafficRows, campCount, campsInCode, carryForward, sameLine,
  balanceCounts, callsOf, clientCount, clientFinalCount, clientRows, finalProfit, marginPct,
  billingSummary, rateLabel, recordHasCalls, rowHasCalls, sortByPrice, sourceCount, totalBill, totalsOf,
  trafficFinalCount, trafficRows, typeCount, wholeCount, withUnsaved,
  type CountCells, type CountLead,
} from './dailyBilling'

let nextId = 1
const rec = (over: Partial<CallRecord>): CallRecord => {
  const counted = over.counted ?? 0
  const rate = over.rate ?? 0
  return {
    id: nextId++, record_date: '2026-11-24', record_type: 'buyer',
    buyer_id: null, buyer_code: null, campaign_id: null, campaign_code: null, source: null,
    answered: 0, missed: 0, replacement: 0, counted, rate, total_bill: counted * rate,
    ...over,
  }
}
const client = (buyer_id: number, buyer_code: string, answered: number, missed: number, counted: number, rate: number, replacement = 0) =>
  rec({ record_type: 'buyer', buyer_id, buyer_code, answered, missed, replacement, counted, rate })
const traffic = (campaign_code: string, source: string, answered: number, missed: number, counted: number, rate: number, replacement = 0) =>
  rec({ record_type: 'campaign', campaign_id: 1, campaign_code, source, answered, missed, replacement, counted, rate })

describe('formulas', () => {
  it('client Final Count = Answered + Missed − Replaced, never below zero', () => {
    expect(clientFinalCount(292, 9, 0)).toBe(301)
    expect(clientFinalCount(24, 6, 2)).toBe(28)
    expect(clientFinalCount('3', '', '9')).toBe(0)
  })

  it('traffic Final Count = Answered − Replaced, never below zero', () => {
    expect(trafficFinalCount(339, 0)).toBe(339)
    expect(trafficFinalCount(16, 3)).toBe(13)
    expect(trafficFinalCount(2, 5)).toBe(0)
  })

  it('Total Bill = Final Count × Rate, to the cent and never rounded', () => {
    expect(totalBill(301, 55)).toBe(16555)
    expect(totalBill(153, 49)).toBe(7497)
    expect(totalBill('52', '48.5')).toBe(2522)
    expect(totalBill(3, 33.333)).toBeCloseTo(99.999, 6)
  })

  it('Final Profit = Client Billing − Traffic Source Cost, with its margin', () => {
    expect(finalProfit(64315.5, 51888)).toBeCloseTo(12427.5, 6)
    expect(marginPct(64315.5, 51888)).toBe(19.3)
    expect(marginPct(0, 10)).toBeNull()
    expect(marginPct(100, 150)).toBe(-50)
  })

  it('reads a cell as a whole count, never negative', () => {
    expect(wholeCount('12')).toBe(12)
    expect(wholeCount('12.9')).toBe(12)
    expect(wholeCount('-4')).toBe(0)
    expect(wholeCount('')).toBe(0)
    expect(wholeCount('abc')).toBe(0)
  })
})

describe('Final Count and Replaced fill each other', () => {
  const blank: CountCells = { answered: '', missed: '', replaced: '', final: '' }
  /** Types each [cell, value] in turn into a row, as the sheet does, and gives back its cells. */
  const typeAll = (side: 'client' | 'traffic', steps: [keyof CountCells, string][], start = blank, lead: CountLead = 'replaced') =>
    steps.reduce((row, [field, value]) => typeCount(side, row.cells, row.lead, field, value), { cells: start, lead })

  it('counts a client line on Answered + Missed and a traffic line on Answered', () => {
    expect(callsOf('client', 100, 8)).toBe(108)
    expect(callsOf('traffic', 100, 8)).toBe(100)
    expect(callsOf('client', '', '3')).toBe(3)
  })

  it('fills in Replaced when the Final Count is typed', () => {
    // RTG 15: 100 answered + 8 missed, billed as 100 — so 8 were replaced.
    const { cells, lead } = typeAll('client', [['answered', '100'], ['missed', '8'], ['final', '100']])
    expect(cells).toEqual({ answered: '100', missed: '8', replaced: '8', final: '100' })
    expect(lead).toBe('final')
    // Traffic: L-10 answered 128, missed 6 (not billed), Final 120 → 8 replaced.
    expect(typeAll('traffic', [['answered', '128'], ['missed', '6'], ['final', '120']]).cells.replaced).toBe('8')
  })

  it('fills in the Final Count when Replaced is typed', () => {
    expect(typeAll('client', [['answered', '24'], ['missed', '6'], ['replaced', '2']]).cells.final).toBe('28')
    expect(typeAll('traffic', [['answered', '16'], ['missed', '3'], ['replaced', '3']]).cells.final).toBe('13')
  })

  it('keeps Final + Replaced = the calls whichever of the two is typed, either way round', () => {
    const row = typeAll('client', [['answered', '50'], ['missed', '4'], ['final', '51'], ['replaced', '10'], ['final', '40']])
    expect(row.cells).toEqual({ answered: '50', missed: '4', replaced: '14', final: '40' })
  })

  it('moves the one not typed last when Answered or Missed changes', () => {
    // Final typed last: it stands, and Replaced takes up the change.
    const finalLed = typeAll('client', [['answered', '100'], ['final', '95'], ['missed', '8']])
    expect(finalLed.cells).toMatchObject({ final: '95', replaced: '13' })
    // Replaced typed last (and every row before anything is typed): the Final Count moves.
    const replacedLed = typeAll('client', [['answered', '100'], ['replaced', '5'], ['missed', '8']])
    expect(replacedLed.cells).toMatchObject({ replaced: '5', final: '103' })
  })

  it('fills the Final Count from the calls on a new line before either is typed', () => {
    expect(typeAll('client', [['answered', '292'], ['missed', '9']]).cells).toMatchObject({ replaced: '', final: '301' })
    expect(typeAll('traffic', [['answered', '339'], ['missed', '15']]).cells).toMatchObject({ replaced: '', final: '339' })
  })

  it('lets a Final Count typed before the calls stand, and fills Replaced once they come', () => {
    const early = typeAll('client', [['final', '8']])
    expect(early.cells).toMatchObject({ final: '8', replaced: '' })
    expect(typeAll('client', [['answered', '10']], early.cells, early.lead).cells).toMatchObject({ final: '8', replaced: '2' })
  })

  it('never goes below zero, and reads a cleared Final Count as 0', () => {
    expect(typeAll('client', [['answered', '10'], ['final', '12']]).cells).toMatchObject({ final: '12', replaced: '0' })
    expect(typeAll('client', [['answered', '10'], ['replaced', '15']]).cells).toMatchObject({ replaced: '15', final: '0' })
    expect(typeAll('client', [['answered', '10'], ['final', '7'], ['final', '']]).cells).toMatchObject({ final: '', replaced: '10' })
  })

  it('puts right a row saved with Replaced ignored once its Replaced is typed again', () => {
    // Saved before 8 Dec: 12 + 12 calls, 12 replaced, yet Final 24.
    const saved: CountCells = { answered: '12', missed: '12', replaced: '12', final: '24' }
    expect(typeAll('client', [['replaced', '12']], saved).cells.final).toBe('12')
    // Or its Final Count: Replaced follows.
    expect(typeAll('client', [['final', '20']], saved).cells.replaced).toBe('4')
  })

  it('balances from whichever cell leads', () => {
    const row: CountCells = { answered: '40', missed: '2', replaced: '5', final: '30' }
    expect(balanceCounts('client', row, 'replaced')).toEqual({ replaced: '5', final: '37' })
    expect(balanceCounts('client', row, 'final')).toEqual({ final: '30', replaced: '12' })
    expect(balanceCounts('traffic', row, 'final')).toEqual({ final: '30', replaced: '10' })
  })
})

describe('totals while a row is being typed', () => {
  const saved = totalsOf([
    { key: 'a', code: 'A', source: '', rate: 50, answered: 10, missed: 2, replaced: 0, finalCount: 12, totalBill: 600, records: 1 },
    { key: 'b', code: 'B', source: '', rate: 40, answered: 5, missed: 0, replaced: 0, finalCount: 5, totalBill: 200, records: 1 },
  ])

  it('is the saved totals when nothing is unsaved', () => {
    expect(withUnsaved(saved, [])).toEqual(saved)
  })

  it('adds an edited row’s change and a new row’s figures, and re-works the average rate', () => {
    const t = withUnsaved(saved, [
      { answered: 0, missed: 0, replaced: 3, finalCount: -3, totalBill: -150 },   // A: three replaced
      { answered: 20, missed: 0, replaced: 0, finalCount: 20, totalBill: 200 },   // a new line at $10
    ])
    expect(t).toMatchObject({ answered: 35, missed: 2, replaced: 3, finalCount: 34, totalBill: 850 })
    expect(t.avgRate).toBeCloseTo(850 / 34, 10)
  })
})

describe('rows and totals', () => {
  const day = [
    client(3, 'RTG 15', 100, 8, 100, 50),
    client(1, 'RTG 04', 292, 9, 301, 55),
    client(2, 'RTG 50', 47, 4, 51, 52),
  ]

  it('lists a day price high to low', () => {
    const rows = clientRows(day)
    expect(rows.map((r) => r.code)).toEqual(['RTG 04', 'RTG 50', 'RTG 15'])
    expect(rows[0]).toMatchObject({ answered: 292, missed: 9, replaced: 0, finalCount: 301, totalBill: 16555, records: 1 })
  })

  it('totals the columns and gives the average rate as bill ÷ count', () => {
    const t = totalsOf(clientRows(day))
    expect(t).toMatchObject({ answered: 439, missed: 21, replaced: 0, finalCount: 452, totalBill: 24207 })
    expect(t.avgRate).toBeCloseTo(24207 / 452, 10)
    expect(totalsOf([]).avgRate).toBe(0)
  })

  it('rolls a range up to one line per client at the weighted rate', () => {
    const range = [
      ...day,
      rec({ record_date: '2026-11-25', buyer_id: 1, buyer_code: 'RTG 04', answered: 10, missed: 0, counted: 10, rate: 50 }),
    ]
    const rows = aggregateClientRows(range)
    expect(rows).toHaveLength(3)
    const rtg04 = rows.find((r) => r.code === 'RTG 04')!
    expect(rtg04).toMatchObject({ answered: 302, missed: 9, finalCount: 311, totalBill: 17055, records: 2 })
    expect(rtg04.rate).toBeCloseTo(17055 / 311, 10)
  })

  it('shows traffic lines with the Replaced as stored and rolls them up by camp + source', () => {
    const recs = [
      traffic('L-11', 'TB-00', 294, 4, 294, 48),
      traffic('H-08 & 09', 'YY-01 & 02', 16, 3, 13, 46, 3),
      traffic('PD', 'PDSO', 20, 0, 18, 10, 5),            // count typed over: Replaced stays as typed
      traffic('L-11', 'tb 00', 6, 0, 4, 48, 2),            // same camp + source, keyed differently
      traffic('C-01', 'OLD', 12, 0, 9, 5),                 // count stored, Replaced never keyed
    ]
    const dayRows = trafficRows(recs)
    expect(dayRows.map((r) => r.code)).toEqual(['L-11', 'L-11', 'H-08 & 09', 'PD', 'C-01'])
    expect(dayRows.find((r) => r.source === 'YY-01 & 02')!.replaced).toBe(3)
    expect(dayRows.find((r) => r.source === 'PDSO')!.replaced).toBe(5)
    expect(dayRows.find((r) => r.source === 'OLD')!).toMatchObject({ replaced: 0, finalCount: 9 })

    const rolled = aggregateTrafficRows(recs)
    expect(rolled).toHaveLength(4)
    expect(rolled[0]).toMatchObject({ code: 'L-11', source: 'TB-00', answered: 300, replaced: 2, finalCount: 298, totalBill: 14304, records: 2 })
    expect(totalsOf(rolled).replaced).toBe(10)
  })

  it('sorts by rate, then bill, then code', () => {
    const rows = sortByPrice([
      { rate: 50, totalBill: 100, code: 'B' },
      { rate: 50, totalBill: 100, code: 'A' },
      { rate: 50, totalBill: 900, code: 'Z' },
      { rate: 55, totalBill: 1, code: 'Y' },
    ])
    expect(rows.map((r) => r.code)).toEqual(['Y', 'Z', 'A', 'B'])
  })
})

describe('heading counts', () => {
  it('counts distinct clients', () => {
    expect(clientCount([client(1, 'A', 1, 0, 1, 1), client(1, 'A', 1, 0, 1, 1), client(2, 'B', 1, 0, 1, 1)])).toBe(2)
  })

  it('counts every camp a code names', () => {
    expect(campsInCode('L-10')).toBe(1)
    expect(campsInCode('H-02 & 03')).toBe(2)
    expect(campsInCode('H-04, 05, 06 & 07')).toBe(4)
    expect(campsInCode('GOOGLE')).toBe(1)
    expect(campsInCode('')).toBe(1)
  })

  it('adds the camps of each distinct code, and the distinct sources, as the printed sheet does', () => {
    const recs = [
      traffic('L-10', 'MT-00', 1, 0, 1, 1), traffic('L-13', 'GG-00', 1, 0, 1, 1), traffic('L-11', 'TB-00', 1, 0, 1, 1),
      traffic('H-02 & 03', 'PD-02 & AA', 1, 0, 1, 1), traffic('M-01', 'MK-00', 1, 0, 1, 1),
      traffic('H-04, 05, 06 & 07', 'DS-01, 02, 03 & 04', 1, 0, 1, 1), traffic('H-08 & 09', 'YY-01 & 02', 1, 0, 1, 1),
      traffic('Z-00', 'DD-00', 1, 0, 1, 1),
      traffic('l 10', 'mt00', 1, 0, 1, 1),   // the same camp and source, keyed sloppily
    ]
    expect(campCount(recs)).toBe(13)
    expect(sourceCount(recs)).toBe(8)
  })
})

describe('carryForward', () => {
  const d = (date: string, over: Partial<CallRecord>) => rec({ record_date: date, ...over })

  it('offers nothing when there is no earlier day', () => {
    expect(carryForward('client', [], [])).toEqual({ from: null, rows: [] })
  })

  it('carries the most recent earlier day, one line per client, at that day’s rate, price high to low', () => {
    const previous = [
      d('2026-11-21', { buyer_id: 1, buyer_code: 'RTG 04', counted: 10, rate: 50 }),   // older day — ignored
      d('2026-11-24', { buyer_id: 1, buyer_code: 'RTG 04', counted: 301, rate: 55 }),
      d('2026-11-24', { buyer_id: 2, buyer_code: 'CDM', counted: 52, rate: 48.5 }),
      d('2026-11-24', { buyer_id: 3, buyer_code: 'A49', counted: 153, rate: 49 }),
    ]
    const c = carryForward('client', previous, [])
    expect(c.from).toBe('2026-11-24')
    expect(c.rows.map((r) => [r.code, r.rate])).toEqual([['RTG 04', 55], ['A49', 49], ['CDM', 48.5]])
    expect(c.rows[0].source).toBe('')
  })

  it('leaves out what today already has, matching codes loosely', () => {
    const previous = [
      d('2026-11-24', { buyer_id: 1, buyer_code: 'RTG 04', counted: 1, rate: 55 }),
      d('2026-11-24', { buyer_id: 2, buyer_code: 'CDM', counted: 1, rate: 48.5 }),
    ]
    const today = [d('2026-11-25', { buyer_id: 9, buyer_code: 'rtg04', counted: 5, rate: 55 })]
    expect(carryForward('client', previous, today).rows.map((r) => r.code)).toEqual(['CDM'])
  })

  it('carries camp + source pairs on the traffic side, once each', () => {
    const previous = [
      d('2026-11-24', { record_type: 'campaign', campaign_id: 1, campaign_code: 'L-11', source: 'TB-00', counted: 294, rate: 48 }),
      d('2026-11-24', { record_type: 'campaign', campaign_id: 1, campaign_code: 'L-11', source: 'tb 00', counted: 6, rate: 48 }),
      d('2026-11-24', { record_type: 'campaign', campaign_id: 2, campaign_code: 'Z-00', source: 'DD-00', counted: 82, rate: 14 }),
      d('2026-11-24', { record_type: 'campaign', campaign_id: 3, campaign_code: 'L-10', source: 'MT-00', counted: 128, rate: 49 }),
    ]
    const c = carryForward('traffic', previous, [])
    expect(c.rows.map((r) => `${r.code}/${r.source}/${r.rate}`)).toEqual(['L-10/MT-00/49', 'L-11/TB-00/48', 'Z-00/DD-00/14'])
  })
})

describe('sameLine', () => {
  it('matches a client by code, ignoring case, spaces and punctuation', () => {
    expect(sameLine('client', { code: 'RTG 04' }, { code: 'rtg04' })).toBe(true)
    expect(sameLine('client', { code: 'RTG 04' }, { code: 'RTG 05' })).toBe(false)
    expect(sameLine('client', { code: '' }, { code: '' })).toBe(false)
  })

  it('matches a traffic line by camp and source, and a source keyed short one day and in full the next', () => {
    expect(sameLine('traffic', { code: 'H-02 & 03', source: 'PD' }, { code: 'H-02 & 03', source: 'PD-02 & AA' })).toBe(true)
    expect(sameLine('traffic', { code: 'H-04, 05, 06, & 07', source: 'DS' }, { code: 'H-04, 05, 06 & 07', source: 'DS-01, 02, 03 & 04' })).toBe(true)
    expect(sameLine('traffic', { code: 'L-11', source: 'TB-00' }, { code: 'L-11', source: 'tb 00' })).toBe(true)
    expect(sameLine('traffic', { code: 'C-03', source: 'Priority Y' }, { code: 'C-03', source: 'PDSO' })).toBe(false)
    expect(sameLine('traffic', { code: 'L-11', source: 'TB-00' }, { code: 'L-12', source: 'TB-00' })).toBe(false)
  })
})

describe('carryForward clears lines today already covers', () => {
  it('drops a carried traffic line whose camp was filled today under the fuller source name', () => {
    const d = (date: string, over: Partial<CallRecord>) => rec({ record_date: date, record_type: 'campaign', campaign_id: 1, ...over })
    const previous = [
      d('2026-11-19', { campaign_code: 'H-02 & 03', source: 'PD', counted: 1, rate: 48 }),
      d('2026-11-19', { campaign_code: 'L-12', source: 'CG-00', counted: 1, rate: 50 }),
    ]
    const today = [d('2026-11-24', { campaign_code: 'H-02 & 03', source: 'PD-02 & AA', counted: 228, rate: 48 })]
    expect(carryForward('traffic', previous, today).rows.map((r) => `${r.code}/${r.source}`)).toEqual(['L-12/CG-00'])
  })
})

describe('lines with no calls', () => {
  it('a record is active once anything was answered, missed or counted', () => {
    expect(recordHasCalls(client(1, 'RTG 04', 0, 0, 0, 55))).toBe(false)
    expect(recordHasCalls(client(1, 'RTG 04', 4, 0, 4, 55))).toBe(true)
    expect(recordHasCalls(client(1, 'RTG 04', 0, 2, 0, 55))).toBe(true)
    // A count typed over with nothing answered still bills, so the line is not hidden.
    expect(recordHasCalls(client(1, 'RTG 04', 0, 0, 3, 55))).toBe(true)
  })

  it('a rate alone does not make a line active', () => {
    expect(recordHasCalls(traffic('L-10', 'MT-00', 0, 0, 0, 49))).toBe(false)
  })

  it('a printed line follows the same rule, and a hidden one bills nothing', () => {
    const rows = clientRows([client(1, 'RTG 04', 261, 6, 267, 55), client(2, 'M_US', 0, 0, 0, 52)])
    expect(rows.map(rowHasCalls)).toEqual([true, false])
    expect(totalsOf(rows.filter(rowHasCalls))).toEqual(totalsOf(rows))
  })
})

describe('rateLabel', () => {
  it('prints a rate as keyed, without padding zeros', () => {
    expect(rateLabel(55)).toBe('$55')
    expect(rateLabel(48.5)).toBe('$48.5')
    expect(rateLabel('49.50')).toBe('$49.5')
    expect(rateLabel('')).toBe('$0')
  })

  it('holds a roll-up average to four decimals', () => {
    expect(rateLabel(145 / 3)).toBe('$48.3333')
  })
})

describe('billingSummary', () => {
  const clientRecords = [client(1, 'RTG 04', 261, 6, 267, 55), client(2, 'M_US', 47, 5, 52, 52)]
  const trafficRecords = [traffic('L-10', 'MT-00', 166, 5, 156, 49, 10), traffic('H-2-3', 'PD-1-A', 587, 33, 568, 48, 19)]
  const clientTotals = totalsOf(clientRows(clientRecords))
  const trafficTotals = totalsOf(trafficRows(trafficRecords))

  it('reads as the three figures, each with what it is made of', () => {
    const text = billingSummary({
      dateLabel: '1 Dec 2026', clients: clientCount(clientRecords), clientTotals,
      traffic: { camps: campCount(trafficRecords), sources: sourceCount(trafficRecords), totals: trafficTotals },
    })
    const lines = text.split('\n')
    expect(lines[0]).toBe('AHT Daily Billing — 1 Dec 2026')
    expect(lines[1]).toBe('Client billing: $17,389.00 (2 clients · 319 final count · 0 replaced)')
    expect(lines[2]).toBe(`Traffic source cost: $34,908.00 (3 camps · 2 sources · 724 final count · ${trafficTotals.replaced} replaced)`)
    expect(lines[3]).toBe('Final profit: -$17,519.00 (-100.7% margin)')
    expect(lines).toHaveLength(4)
  })

  it('is the client billing alone for a viewer without the cost side', () => {
    const text = billingSummary({ dateLabel: '1 Dec 2026', clients: 2, clientTotals, traffic: null })
    expect(text.split('\n')).toEqual([
      'AHT Daily Billing — 1 Dec 2026',
      'Client billing: $17,389.00 (2 clients · 319 final count · 0 replaced)',
    ])
  })
})
