import { describe, expect, it } from 'vitest'
import type { PnlDayRecord } from '../types'
import { monthDays, pnlRangeRows } from './pnlSheet'
import { buildPnlSheetPdf, pnlPeriodLabel } from './pnlSheetPdf'

const typed = (day: string, case_in: number | null, case_out: number | null, ppm: number | null): PnlDayRecord =>
  ({ day, auto: null, manual: { case_in, case_out, ppm } })

/** The text a PDF draws, as jsPDF writes it into the page streams (uncompressed here). */
const textOf = (doc: ReturnType<typeof buildPnlSheetPdf>) => doc.output()

describe('pnlPeriodLabel', () => {
  it("writes the period in the sheet's own date form", () => {
    expect(pnlPeriodLabel('2026-11-02', '2026-11-24')).toBe('02-Nov-26 to 24-Nov-26')
    expect(pnlPeriodLabel('2026-11-24', '2026-11-24')).toBe('24-Nov-26')
  })
})

describe('buildPnlSheetPdf', () => {
  const november: PnlDayRecord[] = [
    typed('2026-11-02', 1995, 2171, 14991),
    typed('2026-11-03', 1838, 2146, 22090),
    { day: '2026-11-24', auto: { case_in: 1144, case_out: 1261, ppm: 12427.5 }, manual: { case_in: 1031, case_out: 1204, ppm: 14276 } },
  ]

  it('prints a month on one page, with its days, columns and totals', () => {
    const doc = buildPnlSheetPdf({ from: '2026-11-01', to: '2026-11-30', rows: pnlRangeRows('2026-11-01', '2026-11-30', november) })
    expect(doc.getNumberOfPages()).toBe(1)
    const text = textOf(doc)
    for (const piece of ['P&L Sheet', '01-Nov-26 to 30-Nov-26', 'Case In', 'Case Out', 'D Count', 'PPM',
      '02-Nov-26', '24-Nov-26', '1,995', '$14,991.00', 'TOTAL', '4,864', '5,521', '$51,357.00', '3 days']) {
      expect(text).toContain(piece)
    }
    // One month: no month bands or subtotals.
    expect(text).not.toContain('November 2026 total')
  })

  it('prints a longer period month by month, each with its subtotal', () => {
    const records = [typed('2026-10-30', 100, 110, 500), ...november, typed('2026-12-01', 900, 1000, -250.5)]
    const doc = buildPnlSheetPdf({ from: '2026-10-01', to: '2026-12-31', rows: pnlRangeRows('2026-10-01', '2026-12-31', records) })
    const text = textOf(doc)
    for (const piece of ['October 2026', 'October 2026 total', 'November 2026 total', 'December 2026 total', '-$250.50', 'TOTAL', '5 days']) {
      expect(text).toContain(piece)
    }
  })

  it('spills a long period onto more pages rather than clipping it, and numbers them', () => {
    const records = ['2026-07', '2026-08', '2026-09', '2026-10'].flatMap((m) => monthDays(m).map((d) => typed(d, 1000, 1100, 5000)))
    const doc = buildPnlSheetPdf({ from: '2026-07-01', to: '2026-10-31', rows: pnlRangeRows('2026-07-01', '2026-10-31', records) })
    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(2)
    expect(textOf(doc)).toContain(`Page 1 of ${doc.getNumberOfPages()}`)
  })

  it('prints a combined period on one line: no days, no months, one page', () => {
    const records = ['2026-07', '2026-08', '2026-09', '2026-10'].flatMap((m) => monthDays(m).map((d) => typed(d, 1000, 1100, 5000)))
    const rows = pnlRangeRows('2026-01-01', '2026-10-31', records)
    const doc = buildPnlSheetPdf({ from: '2026-01-01', to: '2026-10-31', rows, combined: true })
    expect(doc.getNumberOfPages()).toBe(1)
    const text = textOf(doc)
    for (const piece of ['01-Jan-26 to 31-Oct-26', '123 days with figures', 'Case In', 'PPM', '123,000', '135,300', '12,300', '$615,000.00']) {
      expect(text).toContain(piece)
    }
    for (const piece of ['01-Jul-26', 'July 2026', 'TOTAL', 'Page 1 of']) expect(text).not.toContain(piece)
  })

  it('lists a combined period by quarter and by month when asked, above the TOTAL', () => {
    const records = ['2026-02', '2026-04', '2026-05'].flatMap((m) => monthDays(m).map((d) => typed(d, 1000, 1100, 5000)))
    const rows = pnlRangeRows('2026-01-01', '2026-06-30', records)
    const print = (quarter: boolean, month: boolean) =>
      textOf(buildPnlSheetPdf({ from: '2026-01-01', to: '2026-06-30', rows, combined: true, breakdown: { quarter, month } }))

    const byQuarter = print(true, false)
    for (const piece of ['Q1 2026', 'Q2 2026', 'TOTAL', 'by quarter', '$140,000.00', '$305,000.00', '$445,000.00']) expect(byQuarter).toContain(piece)
    for (const piece of ['February 2026', 'Q1 2026 total', '01-Feb-26']) expect(byQuarter).not.toContain(piece)

    const byMonth = print(false, true)
    for (const piece of ['February 2026', 'April 2026', 'May 2026', 'TOTAL', 'by month']) expect(byMonth).toContain(piece)
    for (const piece of ['Q1 2026', 'January 2026', 'March 2026']) expect(byMonth).not.toContain(piece)

    const both = print(true, true)
    for (const piece of ['February 2026', 'Q1 2026 total', 'April 2026', 'May 2026', 'Q2 2026 total', 'TOTAL', 'by quarter and month']) expect(both).toContain(piece)
  })

  it('says so when the period has no figures', () => {
    const doc = buildPnlSheetPdf({ from: '2026-01-01', to: '2026-01-31', rows: [] })
    expect(doc.getNumberOfPages()).toBe(1)
    expect(textOf(doc)).toContain('No figures in this period.')
  })
})
