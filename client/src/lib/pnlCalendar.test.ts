import { describe, expect, it } from 'vitest'
import type { PnlDayRecord } from '../types'
import {
  addMonths,
  comparisonWindow,
  defaultDay,
  marginPct,
  monthBounds,
  monthWeeks,
  perLead,
  pnlDays,
  pnlSheetDays,
  pnlYearMonths,
  pnlYearStats,
  pnlLabel,
  pnlMoney,
  pnlShort,
  pnlStats,
  rangeMonth,
  runningTotals,
  weekTotal,
  weekdayIndex,
  weekdayStats,
} from './pnlCalendar'

const day = (iso: string, revenue: number, cost: number, counted = 1) => ({ period: iso, revenue, cost, counted, answered: counted + 1, missed: 1 })

describe('months', () => {
  it('knows the last day of the month, leap years included', () => {
    expect(monthBounds('2026-04')).toEqual({ from: '2026-04-01', to: '2026-04-30' })
    expect(monthBounds('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
    expect(monthBounds('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
  })
  it('moves a month across year ends', () => {
    expect(addMonths('2026-01', -1)).toBe('2025-12')
    expect(addMonths('2026-12', 1)).toBe('2027-01')
    expect(addMonths('2026-06', 0)).toBe('2026-06')
  })
  it('finds the month a range is mostly in, the first one on a tie', () => {
    expect(rangeMonth('2026-03-10', '2026-03-30')).toBe('2026-03')
    expect(rangeMonth('2026-03-14', '2026-03-14')).toBe('2026-03')
    // 12 days of March, 15 of April.
    expect(rangeMonth('2026-03-20', '2026-04-15')).toBe('2026-04')
    // 15 days each: the first month.
    expect(rangeMonth('2026-03-17', '2026-04-15')).toBe('2026-03')
    // 31, 28 and 31 days: January ties March and comes first.
    expect(rangeMonth('2026-01-01', '2026-03-31')).toBe('2026-01')
    // 17, 28 and 31 days: March.
    expect(rangeMonth('2026-01-15', '2026-03-31')).toBe('2026-03')
    // Across a year end: 12 days of December, 31 of January.
    expect(rangeMonth('2025-12-20', '2026-01-31')).toBe('2026-01')
    // A leap February (29) ties March (29): February.
    expect(rangeMonth('2028-02-01', '2028-03-29')).toBe('2028-02')
  })
  it('falls back to the last day\'s month for a range that runs backwards', () => {
    expect(rangeMonth('2026-05-10', '2026-04-01')).toBe('2026-04')
  })
  it('numbers the weekdays from Monday', () => {
    expect(weekdayIndex('2026-06-01')).toBe(0) // Monday
    expect(weekdayIndex('2026-06-07')).toBe(6) // Sunday
    expect(weekdayIndex('1970-01-01')).toBe(3) // Thursday
  })
  it('lays a month out in Monday-first weeks', () => {
    // April 2026 starts on a Wednesday and ends on a Thursday.
    const weeks = monthWeeks('2026-04')
    expect(weeks).toHaveLength(5)
    expect(weeks[0]).toEqual([null, null, '2026-04-01', '2026-04-02', '2026-04-03', '2026-04-04', '2026-04-05'])
    expect(weeks[4]).toEqual(['2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30', null, null, null])
    expect(weeks.every((w) => w.length === 7)).toBe(true)
  })
  it('needs six weeks when the month starts late in the week, four for a February from a Monday', () => {
    const aug = monthWeeks('2026-08') // starts on a Saturday
    expect(aug).toHaveLength(6)
    expect(aug[0][5]).toBe('2026-08-01')
    expect(aug[5][0]).toBe('2026-08-31')
    expect(monthWeeks('2027-02')).toHaveLength(4)
  })
})

describe('labels', () => {
  it('prints the full signed figure with its cents', () => {
    expect(pnlLabel(12427.5)).toBe('+12,427.50')
    expect(pnlLabel(-1220.5)).toBe('−1,220.50')
    expect(pnlLabel(0)).toBe('0.00')
    expect(pnlLabel(0.1 + 0.2)).toBe('+0.30')
    expect(pnlLabel(-0.001)).toBe('0.00')
  })
  it('adds the dollar sign after the sign', () => {
    expect(pnlMoney(12427.5)).toBe('+$12,427.50')
    expect(pnlMoney(-1220.5)).toBe('−$1,220.50')
    expect(pnlMoney(0)).toBe('$0.00')
  })
  it('shortens to K and M, whole from 100 up', () => {
    expect(pnlShort(12427.5)).toBe('+12.4K')
    expect(pnlShort(-823.4)).toBe('−823')
    expect(pnlShort(999.6)).toBe('+1K')
    expect(pnlShort(-166452)).toBe('−166K')
    expect(pnlShort(99_960)).toBe('+100K')
    expect(pnlShort(999_700)).toBe('+1M')
    expect(pnlShort(1_250_000)).toBe('+1.3M')
    expect(pnlShort(0)).toBe('0')
  })
  it('works out margin and per-lead figures, null with nothing to divide by', () => {
    expect(marginPct(25, 100)).toBe(25)
    expect(marginPct(0, 0)).toBeNull()
    expect(perLead(100, 4)).toBe(25)
    expect(perLead(100, 0)).toBeNull()
  })
})

describe('pnlDays / pnlStats', () => {
  const byDay = pnlDays([
    day('2026-04-01', 1000, 320, 4),
    day('2026-04-02', 500, 723, 2),
    day('2026-04-03', 300.1, 0.2, 1),
    day('2026-04-06', 50, 50, 0),
    day('2026-04-07', 400, 100, 3),
    day('2026-04-08', 900, 100, 3),
    day('2026-04-09', 100, 300, 1),
  ])
  const s = pnlStats([...byDay.values()])

  it('takes P&L as revenue less traffic spend, to the cent', () => {
    expect([...byDay.values()].map((d) => d.pnl)).toEqual([680, -223, 299.9, 0, 300, 800, -200])
    expect(byDay.get('2026-04-01')).toMatchObject({ counted: 4, answered: 5, missed: 1 })
  })
  it('totals the money and the calls', () => {
    expect(s.total).toBe(1656.9)
    expect(s.revenue).toBe(3250.1)
    expect(s.cost).toBe(1593.2)
    expect(s.counted).toBe(14)
    expect(s.billedDays).toBe(7)
    expect(s.average).toBe(236.7)
  })
  it('finds the best and worst day and splits the days up, down and flat', () => {
    expect(s.best?.day).toBe('2026-04-08')
    expect(s.worst?.day).toBe('2026-04-02')
    expect([s.upDays, s.downDays, s.flatDays]).toEqual([4, 2, 1])
    expect(s.winRate).toBeCloseTo(57.14, 2)
  })
  it('gives profit factor as gross profit over gross loss', () => {
    expect(s.grossProfit).toBe(2079.9)
    expect(s.grossLoss).toBe(423)
    expect(s.profitFactor).toBeCloseTo(4.917, 3)
  })
  it('counts runs of billed days, a flat day ending one', () => {
    // up, down, up, flat, up, up, down
    expect(s.longestUp).toBe(2)
    expect(s.longestDown).toBe(1)
    expect(s.current).toEqual({ dir: 'down', length: 1 })
  })
  it('sorts the days itself', () => {
    expect(pnlStats([...byDay.values()].reverse()).current).toEqual({ dir: 'down', length: 1 })
  })
  it('has nothing to say about an empty month', () => {
    expect(pnlStats([])).toMatchObject({
      total: 0, billedDays: 0, average: null, best: null, worst: null, winRate: null, profitFactor: null,
      longestUp: 0, longestDown: 0, current: { dir: null, length: 0 },
    })
  })
  it('has no profit factor without a losing day', () => {
    expect(pnlStats([...pnlDays([day('2026-04-01', 10, 5)]).values()]).profitFactor).toBeNull()
  })
})

describe('pnlSheetDays', () => {
  const auto = (case_in: number, case_out: number, ppm: number) => ({ case_in, case_out, ppm })
  const day = (pnl: number, caseIn: number | null, caseOut: number | null, d: string, typed?: boolean) =>
    ({ day: d, revenue: 0, cost: 0, pnl, counted: caseOut ?? 0, answered: 0, missed: 0, caseIn, caseOut, ...(typed ? { typed } : {}) })

  it("takes a day's P&L and leads from the sheet's automatic figures", () => {
    const out = pnlSheetDays([{ day: '2026-12-01', auto: auto(4000, 5026, 171299), manual: null }])
    expect(out.get('2026-12-01')).toEqual(day(171299, 4000, 5026, '2026-12-01'))
  })

  it('takes a typed figure in place of the automatic one, cell by cell', () => {
    const out = pnlSheetDays([{ day: '2026-12-15', auto: auto(3612, 4873, 73658), manual: { case_in: null, case_out: null, ppm: 75100 } }])
    expect(out.get('2026-12-15')).toEqual(day(75100, 3612, 4873, '2026-12-15', true))
  })

  it('shows a day that was only ever typed, a loss included', () => {
    const out = pnlSheetDays([{ day: '2026-02-11', auto: null, manual: { case_in: 1307, case_out: 1430, ppm: -1220.5 } }])
    expect(out.get('2026-02-11')).toEqual(day(-1220.5, 1307, 1430, '2026-02-11', true))
  })

  it('does not call a profit typed when it is the automatic figure typed again', () => {
    const out = pnlSheetDays([{ day: '2026-12-15', auto: auto(18, 20, 600), manual: { case_in: null, case_out: 25, ppm: 600 } }])
    expect(out.get('2026-12-15')).toEqual(day(600, 18, 25, '2026-12-15'))
  })

  it('keeps a profit typed without its counts', () => {
    const out = pnlSheetDays([{ day: '2026-07-01', auto: null, manual: { case_in: null, case_out: null, ppm: 900 } }])
    expect(out.get('2026-07-01')).toEqual(day(900, null, null, '2026-07-01', true))
  })

  it('has no tile for a day without a profit on the sheet', () => {
    expect(pnlSheetDays([{ day: '2026-02-27', auto: null, manual: { case_in: 1530, case_out: null, ppm: null } }]).size).toBe(0)
  })

  it('makes the month add up to the sheet', () => {
    const stats = pnlStats([...pnlSheetDays([
      { day: '2026-12-01', auto: auto(4000, 5026, 171299), manual: null },
      { day: '2026-12-15', auto: auto(3612, 4873, 73658), manual: { case_in: null, case_out: null, ppm: 75100 } },
      { day: '2026-12-23', auto: null, manual: { case_in: 1480, case_out: 1712, ppm: 16840 } },
      { day: '2026-12-27', auto: null, manual: { case_in: 10, case_out: null, ppm: null } },
    ]).values()])
    expect(stats.total).toBe(263239)
    expect(stats.billedDays).toBe(3)
    expect(stats.counted).toBe(11611)
    expect(stats.best?.day).toBe('2026-12-01')
  })
})

describe('the year view', () => {
  const typedDay = (day: string, case_out: number | null, ppm: number | null): PnlDayRecord =>
    ({ day, auto: null, manual: { case_in: null, case_out, ppm } })
  const sheets = [
    { month: '2026-02', days: [typedDay('2026-02-02', 1640, 9960.5), typedDay('2026-02-11', 1430, -1220.5), typedDay('2026-02-27', 99, null)] },
    { month: '2026-06', days: [typedDay('2026-06-01', 500, -700), typedDay('2026-06-02', 400, -300.25)] },
    { month: '2026-11', days: [{ day: '2026-11-02', auto: { case_in: 1995, case_out: 2171, ppm: 14991 }, manual: null }] },
    { month: '2026-12', days: [] },
  ]
  const months = pnlYearMonths(2026, sheets)

  it('has a tile for each of the twelve months, in order', () => {
    expect(months.map((m) => m.month)).toEqual(Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`))
  })

  it("adds a month up from its days on the sheet, like the month's own calendar", () => {
    expect(months[1]).toEqual({ month: '2026-02', pnl: 8740, counted: 3070, days: 2 })
    expect(months[5]).toEqual({ month: '2026-06', pnl: -1000.25, counted: 900, days: 2 })
    expect(months[10]).toEqual({ month: '2026-11', pnl: 14991, counted: 2171, days: 1 })
    expect(months[1].pnl).toBe(pnlStats([...pnlSheetDays(sheets[0].days).values()]).total)
  })

  it('lists a month with nothing on it as empty', () => {
    expect(months[0]).toEqual({ month: '2026-01', pnl: 0, counted: 0, days: 0 })
    expect(months[11]).toEqual({ month: '2026-12', pnl: 0, counted: 0, days: 0 })
  })

  it('gives the year its total, its average month, and its best and worst month', () => {
    const stats = pnlYearStats(months)
    expect(stats.total).toBe(22730.75)
    expect(stats.months).toBe(3)
    expect(stats.days).toBe(5)
    expect(stats.average).toBe(7576.92)
    expect(stats.best?.month).toBe('2026-11')
    expect(stats.worst?.month).toBe('2026-06')
    expect([stats.upMonths, stats.downMonths]).toEqual([2, 1])
  })

  it('leaves empty months out of the average and out of best and worst', () => {
    const stats = pnlYearStats(pnlYearMonths(2026, [sheets[0]]))
    expect(stats.average).toBe(8740)
    expect(stats.best?.month).toBe('2026-02')
    expect(stats.worst?.month).toBe('2026-02')
  })

  it('has nothing to say about a year with no figures', () => {
    const stats = pnlYearStats(pnlYearMonths(2025, sheets))
    expect(stats).toMatchObject({ total: 0, months: 0, average: null, best: null, worst: null })
  })
})

describe('weeks and weekdays', () => {
  const byDay = pnlDays([day('2026-04-01', 100, 50), day('2026-04-02', 10, 30), day('2026-04-06', 70, 0), day('2026-04-08', 5, 0)])
  it('totals a calendar week', () => {
    const weeks = monthWeeks('2026-04')
    expect(weekTotal(weeks[0], byDay)).toEqual({ pnl: 30, billed: 2 })
    expect(weekTotal(weeks[1], byDay)).toEqual({ pnl: 75, billed: 2 })
    expect(weekTotal(weeks[4], byDay)).toEqual({ pnl: 0, billed: 0 })
  })
  it('averages each weekday over the days it was billed', () => {
    const w = weekdayStats([...byDay.values()])
    expect(w.map((x) => x.label)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
    expect(w[2]).toEqual({ label: 'Wed', billed: 2, total: 55, average: 27.5, up: 2 }) // 1st and 8th
    expect(w[3]).toEqual({ label: 'Thu', billed: 1, total: -20, average: -20, up: 0 })
    expect(w[6]).toEqual({ label: 'Sun', billed: 0, total: 0, average: null, up: 0 })
  })
})

describe('comparisonWindow', () => {
  it('sets a finished month against the whole month before', () => {
    expect(comparisonWindow('2026-05', '2026-06-17')).toEqual({ from: '2026-04-01', to: '2026-04-30', partial: false })
  })
  it('sets the month in progress against the same days of the month before', () => {
    expect(comparisonWindow('2026-06', '2026-06-17')).toEqual({ from: '2026-05-01', to: '2026-05-17', partial: true })
  })
  it('stops at the end of a shorter month before', () => {
    expect(comparisonWindow('2026-03', '2026-03-31')).toEqual({ from: '2026-02-01', to: '2026-02-28', partial: true })
  })
  it('crosses the year end', () => {
    expect(comparisonWindow('2027-01', '2027-02-02').from).toBe('2026-12-01')
  })
})

describe('runningTotals / defaultDay', () => {
  const byDay = pnlDays([day('2026-06-01', 100, 50), day('2026-06-03', 10, 30)])
  it('runs the month day by day up to today', () => {
    const r = runningTotals('2026-06', byDay, '2026-06-04')
    expect(r.map((x) => x.total)).toEqual([50, 50, 30, 30])
    expect(r.map((x) => x.billed)).toEqual([true, false, true, false])
    expect(r[2]).toMatchObject({ day: 3, iso: '2026-06-03', pnl: -20 })
  })
  it('runs a finished month to its end, and a month to come not at all', () => {
    expect(runningTotals('2026-06', byDay, '2026-07-10')).toHaveLength(30)
    expect(runningTotals('2026-08', byDay, '2026-07-10')).toHaveLength(0)
  })
  it('opens on the last billed day, else today, else the first', () => {
    expect(defaultDay('2026-06', byDay, '2026-06-20')).toBe('2026-06-03')
    expect(defaultDay('2026-06', byDay, '2026-06-02')).toBe('2026-06-01')
    expect(defaultDay('2026-07', byDay, '2026-07-05')).toBe('2026-07-05')
    expect(defaultDay('2026-05', byDay, '2026-07-05')).toBe('2026-05-01')
  })
})
