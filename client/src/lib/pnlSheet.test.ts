import { describe, expect, it } from 'vitest'
import type { PnlDayRecord } from '../types'
import {
  cellChange, cellText, dayLabel, isWeekend, monthDays, monthsInRange, parseCount, parsePpm,
  halfSpan, pnlBreakdown, pnlCell, pnlRangeRows, pnlRows, pnlTotals, quarterName, quarterSpan, shiftSpan, spanLabel, spanPeriod,
  weekdayLabel, yearToDate,
} from './pnlSheet'

const auto = (case_in: number, case_out: number, ppm: number) => ({ case_in, case_out, ppm })
const typed = (case_in: number | null, case_out: number | null, ppm: number | null) => ({ case_in, case_out, ppm })

describe('monthDays, isWeekend and the labels', () => {
  it('lists every day of the month, leap years included', () => {
    expect(monthDays('2026-11')).toHaveLength(30)
    expect(monthDays('2026-11')[0]).toBe('2026-11-01')
    expect(monthDays('2026-12').at(-1)).toBe('2026-12-31')
    expect(monthDays('2026-02')).toHaveLength(28)
    expect(monthDays('2028-02')).toHaveLength(29)
  })

  it('knows Saturday and Sunday', () => {
    expect(isWeekend('2026-11-01')).toBe(true) // Sunday
    expect(isWeekend('2026-11-02')).toBe(false) // Monday
    expect(isWeekend('2026-11-06')).toBe(false) // Friday
    expect(isWeekend('2026-11-07')).toBe(true) // Saturday
  })

  it("writes a day the way the team's sheet does", () => {
    expect(dayLabel('2026-11-02')).toBe('02-Nov-26')
    expect(dayLabel('2026-07-31')).toBe('31-Jul-26')
    expect(weekdayLabel('2026-11-02')).toBe('Mon')
    expect(weekdayLabel('2026-11-28')).toBe('Sat')
  })
})

describe('pnlCell', () => {
  it('shows the automatic figure when nothing was typed', () => {
    expect(pnlCell('case_in', auto(1144, 1261, 12427.5), null)).toEqual({ value: 1144, auto: 1144, typed: false, overrides: false })
  })

  it('shows the typed figure in place of the automatic one', () => {
    expect(pnlCell('case_in', auto(1144, 1261, 12427.5), typed(1031, null, null))).toEqual({ value: 1031, auto: 1144, typed: true, overrides: true })
    // The figures not typed stay automatic.
    expect(pnlCell('case_out', auto(1144, 1261, 12427.5), typed(1031, null, null))).toEqual({ value: 1261, auto: 1261, typed: false, overrides: false })
  })

  it('does not call a typed figure a correction when it equals the automatic one, or there is none', () => {
    expect(pnlCell('ppm', auto(1, 2, 300), typed(null, null, 300)).overrides).toBe(false)
    expect(pnlCell('ppm', null, typed(null, null, 14991))).toEqual({ value: 14991, auto: null, typed: true, overrides: false })
  })

  it('keeps a typed zero and a typed loss', () => {
    expect(pnlCell('case_in', auto(5, 6, 7), typed(0, null, null)).value).toBe(0)
    expect(pnlCell('ppm', auto(5, 6, 7), typed(null, null, -476.5)).value).toBe(-476.5)
  })

  it('is empty with neither', () => {
    expect(pnlCell('ppm', null, null)).toEqual({ value: null, auto: null, typed: false, overrides: false })
  })
})

describe('pnlRows', () => {
  const records: PnlDayRecord[] = [
    { day: '2026-11-02', auto: null, manual: typed(1995, 2171, 14991) },
    { day: '2026-11-24', auto: auto(1144, 1261, 12427.5), manual: typed(1031, 1204, 14276) },
    { day: '2026-11-25', auto: auto(900, 1000, 5000), manual: null },
    { day: '2026-11-26', auto: null, manual: typed(null, 700, null) },
  ]
  const rows = pnlRows('2026-11', records)
  const row = (day: string) => rows.find((r) => r.day === day)!

  it('has a row for every day of the month', () => {
    expect(rows).toHaveLength(30)
    expect(rows.map((r) => r.day)).toEqual(monthDays('2026-11'))
  })

  it('works out the D Count as Case out − Case in', () => {
    expect(row('2026-11-02').dCount).toBe(176)
    expect(row('2026-11-24').dCount).toBe(173)
    expect(row('2026-11-25').dCount).toBe(100)
  })

  it('leaves the D Count blank until both counts are known', () => {
    expect(row('2026-11-26').dCount).toBeNull()
    expect(row('2026-11-03').dCount).toBeNull()
  })

  it('names where each day came from', () => {
    expect(row('2026-11-02').source).toBe('typed')
    expect(row('2026-11-24').source).toBe('corrected')
    expect(row('2026-11-25').source).toBe('auto')
    expect(row('2026-11-26').source).toBe('typed')
    expect(row('2026-11-03').source).toBe('empty')
  })

  it('ignores a record from another month', () => {
    const other = pnlRows('2026-12', records)
    expect(other).toHaveLength(31)
    expect(other.every((r) => r.source === 'empty')).toBe(true)
  })
})

describe('weekends', () => {
  // November 2026 has nine weekend days; the 28th (a Saturday) was worked.
  const rows = pnlRows('2026-11', [{ day: '2026-11-28', auto: null, manual: typed(10, 12, 100) }])

  it('are listed like every other day, with or without figures', () => {
    expect(rows.filter((r) => r.weekend).map((r) => r.day)).toEqual([
      '2026-11-01', '2026-11-07', '2026-11-08', '2026-11-14', '2026-11-15', '2026-11-21', '2026-11-22', '2026-11-28', '2026-11-29',
    ])
  })

  it('count towards the totals', () => {
    expect(pnlTotals(rows)).toEqual({ caseIn: 10, caseOut: 12, dCount: 2, ppm: 100, days: 1 })
  })
})

describe('monthsInRange', () => {
  it('lists every month a period touches', () => {
    expect(monthsInRange('2026-11-02', '2026-11-24')).toEqual(['2026-11'])
    expect(monthsInRange('2026-07-01', '2026-11-30')).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11'])
    expect(monthsInRange('2026-11-30', '2026-12-01')).toEqual(['2026-11', '2026-12'])
  })

  it('runs over a year end', () => {
    expect(monthsInRange('2026-11-15', '2027-02-03')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02'])
  })

  it('is one month for a single day and nothing for a period that runs backwards', () => {
    expect(monthsInRange('2026-12-28', '2026-12-28')).toEqual(['2026-12'])
    expect(monthsInRange('2026-12-28', '2026-11-01')).toEqual([])
  })
})

describe('pnlRangeRows', () => {
  const records: PnlDayRecord[] = [
    { day: '2026-10-30', auto: null, manual: typed(100, 110, 500) },
    { day: '2026-11-02', auto: null, manual: typed(1995, 2171, 14991) },
    { day: '2026-11-24', auto: auto(1144, 1261, 12427.5), manual: typed(1031, 1204, 14276) },
    { day: '2026-12-01', auto: auto(900, 1000, 5000), manual: null },
    { day: '2026-12-15', auto: auto(10, 12, 100), manual: null },
  ]

  it('lists only the days with figures, in order, across months', () => {
    expect(pnlRangeRows('2026-10-01', '2026-12-31', records).map((r) => r.day)).toEqual([
      '2026-10-30', '2026-11-02', '2026-11-24', '2026-12-01', '2026-12-15',
    ])
  })

  it('keeps to the days picked, both ends included', () => {
    expect(pnlRangeRows('2026-11-02', '2026-12-01', records).map((r) => r.day)).toEqual(['2026-11-02', '2026-11-24', '2026-12-01'])
    expect(pnlRangeRows('2026-11-03', '2026-11-23', records)).toEqual([])
    expect(pnlRangeRows('2026-11-24', '2026-11-24', records).map((r) => r.day)).toEqual(['2026-11-24'])
  })

  it('prints the figure the sheet shows, typed over the automatic one', () => {
    const [row] = pnlRangeRows('2026-11-24', '2026-11-24', records)
    expect(row.cells.case_in.value).toBe(1031)
    expect(row.dCount).toBe(173)
    expect(row.source).toBe('corrected')
  })

  it('totals the period', () => {
    expect(pnlTotals(pnlRangeRows('2026-11-01', '2026-11-30', records))).toEqual({ caseIn: 3026, caseOut: 3375, dCount: 349, ppm: 29267, days: 2 })
  })
})

describe('year to date', () => {
  const records: PnlDayRecord[] = [
    { day: '2026-02-10', auto: null, manual: { case_in: 100, case_out: 120, ppm: 900 } },
    { day: '2026-11-02', auto: { case_in: 1995, case_out: 2171, ppm: 14991 }, manual: null },
    { day: '2026-12-29', auto: { case_in: 10, case_out: 12, ppm: -40.5 }, manual: null },
    { day: '2026-12-30', auto: { case_in: 999, case_out: 999, ppm: 999 }, manual: null },
    { day: '2025-12-31', auto: { case_in: 5, case_out: 5, ppm: 5 }, manual: null },
  ]

  it('runs from 1 January of the year to today', () => {
    expect(yearToDate('2026-12-29')).toEqual({ from: '2026-01-01', to: '2026-12-29' })
    expect(yearToDate('2027-01-01')).toEqual({ from: '2027-01-01', to: '2027-01-01' })
  })

  it('combines every day of the year so far, and nothing after today or before the year', () => {
    const { from, to } = yearToDate('2026-12-29')
    expect(pnlTotals(pnlRangeRows(from, to, records))).toEqual({ caseIn: 2105, caseOut: 2303, dCount: 198, ppm: 15850.5, days: 3 })
  })

  it('is all zeros for a year with nothing on it', () => {
    const { from, to } = yearToDate('2027-03-05')
    expect(pnlTotals(pnlRangeRows(from, to, records)).days).toBe(0)
  })
})

describe('a span of months', () => {
  it('runs from the first day of its first month to the last of its last', () => {
    expect(spanPeriod({ from: '2026-01', to: '2026-03' })).toEqual({ from: '2026-01-01', to: '2026-03-31' })
    expect(spanPeriod({ from: '2028-02', to: '2028-02' })).toEqual({ from: '2028-02-01', to: '2028-02-29' })
  })

  it('knows the quarters and halves of a year', () => {
    expect(quarterSpan(2026, 1)).toEqual({ from: '2026-01', to: '2026-03' })
    expect(quarterSpan(2026, 4)).toEqual({ from: '2026-10', to: '2026-12' })
    expect(halfSpan(2026, 1)).toEqual({ from: '2026-01', to: '2026-06' })
    expect(halfSpan(2026, 2)).toEqual({ from: '2026-07', to: '2026-12' })
    expect(quarterName('2026-05')).toBe('Q2 2026')
  })

  it('is called by its quarter, half or year when it is one, otherwise by its months', () => {
    expect(spanLabel(quarterSpan(2026, 3))).toBe('Q3 2026')
    expect(spanLabel(halfSpan(2026, 2))).toBe('H2 2026')
    expect(spanLabel({ from: '2026-01', to: '2026-12' })).toBe('2026')
    expect(spanLabel({ from: '2026-02', to: '2026-05' })).toBe('February – May 2026')
    expect(spanLabel({ from: '2026-02', to: '2026-04' })).toBe('February – April 2026')
    expect(spanLabel({ from: '2026-11', to: '2027-01' })).toBe('November 2026 – January 2027')
    expect(spanLabel({ from: '2026-07', to: '2026-07' })).toBe('July 2026')
  })

  it('steps by its own length, over a year end too', () => {
    expect(shiftSpan(quarterSpan(2026, 1), 1)).toEqual(quarterSpan(2026, 2))
    expect(shiftSpan(quarterSpan(2026, 4), 1)).toEqual(quarterSpan(2027, 1))
    expect(shiftSpan(halfSpan(2026, 1), -1)).toEqual(halfSpan(2025, 2))
    expect(shiftSpan({ from: '2026-02', to: '2026-05' }, 1)).toEqual({ from: '2026-06', to: '2026-09' })
  })
})

describe('pnlBreakdown', () => {
  const day = (d: string, case_in: number, case_out: number, ppm: number): PnlDayRecord =>
    ({ day: d, auto: null, manual: { case_in, case_out, ppm } })
  const records = [
    day('2026-01-15', 100, 110, 500), day('2026-02-10', 200, 230, 900), day('2026-02-11', 50, 40, -100),
    day('2026-04-01', 300, 330, 1500), day('2026-08-20', 10, 12, 40),
  ]
  const rows = pnlRangeRows('2026-01-01', '2026-12-31', records)
  const line = (label: string, caseIn: number, caseOut: number, dCount: number, ppm: number, days: number, subtotal = false) =>
    ({ label, totals: { caseIn, caseOut, dCount, ppm, days }, subtotal })

  it('is nothing when neither is asked for: the period stays one line', () => {
    expect(pnlBreakdown(rows, { quarter: false, month: false })).toEqual([])
  })

  it('lists the months that have figures', () => {
    expect(pnlBreakdown(rows, { quarter: false, month: true })).toEqual([
      line('January 2026', 100, 110, 10, 500, 1), line('February 2026', 250, 270, 20, 800, 2),
      line('April 2026', 300, 330, 30, 1500, 1), line('August 2026', 10, 12, 2, 40, 1),
    ])
  })

  it('lists the quarters that have figures', () => {
    expect(pnlBreakdown(rows, { quarter: true, month: false })).toEqual([
      line('Q1 2026', 350, 380, 30, 1300, 3), line('Q2 2026', 300, 330, 30, 1500, 1), line('Q3 2026', 10, 12, 2, 40, 1),
    ])
  })

  it('with both, closes each quarter\'s months with the quarter as their subtotal', () => {
    expect(pnlBreakdown(rows, { quarter: true, month: true }).map((l) => [l.label, l.totals.ppm, l.subtotal])).toEqual([
      ['January 2026', 500, false], ['February 2026', 800, false], ['Q1 2026 total', 1300, true],
      ['April 2026', 1500, false], ['Q2 2026 total', 1500, true],
      ['August 2026', 40, false], ['Q3 2026 total', 40, true],
    ])
  })

  it('adds up to the period whichever way it is cut', () => {
    const whole = pnlTotals(rows)
    for (const by of [{ quarter: true, month: false }, { quarter: false, month: true }]) {
      const sum = pnlBreakdown(rows, by).reduce((a, l) => a + l.totals.ppm, 0)
      expect(sum).toBe(whole.ppm)
    }
  })
})

describe('pnlTotals', () => {
  it("adds up to the team's November sheet", () => {
    // The 17 days of the Excel sheet the page was built from: Case in, Case out, PPM.
    const sheet: [string, number, number, number][] = [
      ['02', 1995, 2171, 14991], ['03', 1838, 2146, 22090], ['04', 1593, 1822, 18248], ['05', 1875, 2136, 19866],
      ['06', 1386, 1595, 15224], ['09', 1066, 1129, 3905], ['10', 1443, 1685, 18267], ['11', 63, 68, 476],
      ['12', 1717, 1931, 16331], ['13', 1492, 1656, 14944], ['16', 1286, 1420, 12678], ['17', 1315, 1502, 15531],
      ['18', 1271, 1499, 17152], ['19', 1663, 1945, 21525], ['20', 1798, 2084, 21284], ['23', 1243, 1450, 16272],
      ['24', 1031, 1204, 14276],
    ]
    const rows = pnlRows('2026-11', sheet.map(([d, i, o, p]) => ({ day: `2026-11-${d}`, auto: null, manual: typed(i, o, p) })))
    expect(pnlTotals(rows)).toEqual({ caseIn: 24075, caseOut: 27443, dCount: 3368, ppm: 263060, days: 17 })
  })

  it('rounds the profit to the cent once, and takes losses off', () => {
    const rows = pnlRows('2026-07', [
      { day: '2026-07-01', auto: null, manual: typed(null, null, 0.1) },
      { day: '2026-07-02', auto: null, manual: typed(null, null, 0.2) },
      { day: '2026-07-03', auto: auto(10, 8, -50.25), manual: null },
    ])
    const t = pnlTotals(rows)
    expect(t.ppm).toBe(-49.95)
    expect(t.dCount).toBe(-2)
    expect(t.days).toBe(3)
  })

  it('is all zeros for an empty month', () => {
    expect(pnlTotals(pnlRows('2026-07', []))).toEqual({ caseIn: 0, caseOut: 0, dCount: 0, ppm: 0, days: 0 })
  })
})

describe('parseCount and parsePpm', () => {
  it('reads a count, with or without thousands commas', () => {
    expect(parseCount('1995')).toBe(1995)
    expect(parseCount(' 1,995 ')).toBe(1995)
    expect(parseCount('0')).toBe(0)
  })

  it('reads blank as nothing typed and refuses everything else', () => {
    expect(parseCount('')).toBeNull()
    expect(parseCount('   ')).toBeNull()
    expect(parseCount('12.5')).toBeUndefined()
    expect(parseCount('-3')).toBeUndefined()
    expect(parseCount('abc')).toBeUndefined()
    expect(parseCount('1234567890')).toBeUndefined()
  })

  it('reads an amount as the sheet writes it', () => {
    expect(parsePpm('14991')).toBe(14991)
    expect(parsePpm('$14,991.00')).toBe(14991)
    expect(parsePpm('476.5')).toBe(476.5)
    expect(parsePpm('.5')).toBe(0.5)
    expect(parsePpm('12.')).toBe(12)
    expect(parsePpm('10.006')).toBe(10.01)
  })

  it('reads a loss, typed with either minus sign', () => {
    expect(parsePpm('-476.50')).toBe(-476.5)
    expect(parsePpm('−476.50')).toBe(-476.5)
    expect(parsePpm('-$1,220.50')).toBe(-1220.5)
  })

  it('reads blank as nothing typed and refuses everything else', () => {
    expect(parsePpm('')).toBeNull()
    expect(parsePpm('$')).toBeNull()
    expect(parsePpm('-')).toBeUndefined()
    expect(parsePpm('1.2.3')).toBeUndefined()
    expect(parsePpm('12-')).toBeUndefined()
    expect(parsePpm('abc')).toBeUndefined()
  })
})

describe('cellText', () => {
  it("writes a figure the way the team's sheet does", () => {
    expect(cellText('case_in', 1995)).toBe('1,995')
    expect(cellText('case_in', 63)).toBe('63')
    expect(cellText('ppm', 14991)).toBe('$14,991.00')
    expect(cellText('ppm', -476.5)).toBe('-$476.50')
    expect(cellText('ppm', 0)).toBe('$0.00')
    expect(cellText('case_out', null)).toBe('')
  })

  it('writes nothing a cell would read back as a different figure', () => {
    for (const n of [0, 5, 1995, 1234567]) expect(parseCount(cellText('case_in', n))).toBe(n)
    for (const n of [0, 0.5, 14991, -476.5, 263060, -1220.55]) expect(parsePpm(cellText('ppm', n))).toBe(n)
  })
})

describe('cellChange', () => {
  const autoCell = pnlCell('case_in', auto(1144, 1261, 12427.5), null)
  const corrected = pnlCell('case_in', auto(1144, 1261, 12427.5), typed(1031, null, null))
  const handTyped = pnlCell('case_in', null, typed(1995, null, null))
  const empty = pnlCell('case_in', null, null)

  it('stores a figure typed into an empty or automatic cell', () => {
    expect(cellChange('case_in', empty, '1995')).toBe(1995)
    expect(cellChange('case_in', autoCell, '1,031')).toBe(1031)
    expect(cellChange('case_in', handTyped, '2000')).toBe(2000)
    expect(cellChange('case_in', empty, '0')).toBe(0)
  })

  it('changes nothing when the cell still reads what the sheet shows', () => {
    expect(cellChange('case_in', autoCell, '1144')).toBe('none')
    expect(cellChange('case_in', autoCell, '1,144')).toBe('none')
    expect(cellChange('case_in', corrected, '1031')).toBe('none')
    expect(cellChange('case_in', handTyped, '1995')).toBe('none')
    expect(cellChange('case_in', empty, '')).toBe('none')
  })

  it('never stores an automatic figure as a typed one', () => {
    // Emptying an automatic cell has nothing to clear; the figure simply comes back.
    expect(cellChange('case_in', autoCell, '')).toBe('none')
  })

  it('clears what was typed when the cell is emptied', () => {
    expect(cellChange('case_in', corrected, '')).toBe('clear')
    expect(cellChange('case_in', handTyped, '  ')).toBe('clear')
  })

  it('clears a correction when the automatic figure is typed back in', () => {
    expect(cellChange('case_in', corrected, '1144')).toBe('clear')
  })

  it('refuses what cannot be a figure', () => {
    expect(cellChange('case_in', empty, '12.5')).toBe('invalid')
    expect(cellChange('ppm', pnlCell('ppm', null, null), '1.2.3')).toBe('invalid')
  })

  it('stores a profit to the cent, losses included', () => {
    const ppm = pnlCell('ppm', auto(1144, 1261, 12427.5), null)
    expect(cellChange('ppm', ppm, '$14,276')).toBe(14276)
    expect(cellChange('ppm', ppm, '12427.50')).toBe('none')
    expect(cellChange('ppm', ppm, '-476.5')).toBe(-476.5)
  })
})
