import { jsPDF } from 'jspdf'
import autoTable, { type CellDef, type RowInput, type Styles } from 'jspdf-autotable'
import { money2, num } from './format'
import { dayLabel, monthName, pnlBreakdown, pnlTotals, type PnlRow, type PnlTotals } from './pnlSheet'

/**
 * The P&L Sheet as a printed page, for any period: the four totals as tiles, then the days
 * that have figures — Date · Case In · Case Out · D Count · PPM — and the navy TOTAL band. A period that runs over more than one month is printed
 * month by month, each under its own band with its own subtotal, so five months of history
 * read as five sheets on one document.
 *
 * `combined` prints the period on one line instead — the year to date as the page shows it:
 * the same tiles and columns, the figures added up over every day, no months or days listed.
 * `breakdown` then lists the period's quarters, its months, or both above the TOTAL.
 *
 * In the same light report theme as the app's other PDFs (navy head, cyan body, white
 * gridlines). Days with nothing on them are left off; they add nothing to a total.
 */

export interface PnlSheetPdfInput {
  /** The period asked for, ISO days. */
  from: string
  to: string
  /** The days to print, in order — see pnlRangeRows. */
  rows: PnlRow[]
  /** Print the period as one combined line, not day by day. */
  combined?: boolean
  /** With `combined`: also list the period by quarter and/or by month. */
  breakdown?: { quarter: boolean; month: boolean }
}

const NAVY: [number, number, number] = [26, 54, 84]
const CYAN: [number, number, number] = [212, 233, 242]
const BAND: [number, number, number] = [191, 222, 235]
const INK: [number, number, number] = [15, 23, 42]
const WHITE: [number, number, number] = [255, 255, 255]
const MUTED: [number, number, number] = [100, 116, 139]
const BLUE_TILE: [number, number, number] = [232, 240, 254]
const BLUE: [number, number, number] = [30, 64, 175]
const ROSE_TILE: [number, number, number] = [254, 236, 234]
const RED: [number, number, number] = [185, 28, 28]
const GREEN_TILE: [number, number, number] = [231, 247, 239]
const GREEN: [number, number, number] = [4, 120, 87]
const AMBER: [number, number, number] = [180, 83, 9]
const M = 36

const baseStyles: Partial<Styles> = {
  fontSize: 8, cellPadding: 3.5, lineColor: WHITE, lineWidth: 0.8, textColor: INK, valign: 'middle',
}
const navyHead: Partial<Styles> = {
  fillColor: NAVY, textColor: WHITE, fontStyle: 'bold', halign: 'center', lineColor: NAVY, lineWidth: 0.8, fontSize: 7,
}
const right = { halign: 'right' as const }

const days = (n: number) => `${num(n)} ${n === 1 ? 'day' : 'days'}`

/** The period as the page's title line writes it: "02-Nov-26 to 24-Nov-26", or a single day. */
export function pnlPeriodLabel(from: string, to: string): string {
  return from === to ? dayLabel(from) : `${dayLabel(from)} to ${dayLabel(to)}`
}

function tile(doc: jsPDF, x: number, y: number, w: number, fill: [number, number, number], ink: [number, number, number], label: string, value: string, sub: string) {
  doc.setFillColor(...fill)
  doc.roundedRect(x, y, w, 50, 4, 4, 'F')
  doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.setTextColor(...MUTED)
  doc.text(label.toUpperCase(), x + 9, y + 13)
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(...ink)
  doc.text(value, x + 9, y + 30)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.setTextColor(...MUTED)
  doc.text(sub, x + 9, y + 41)
}

/** A day as one printed line. A loss prints red, a figure typed over the automatic one amber. */
function dayRow(r: PnlRow): RowInput {
  const figure = (value: number | null, text: (n: number) => string, overrides: boolean, extra: Partial<Styles> = {}): CellDef => ({
    content: value === null ? '—' : text(value),
    styles: { ...right, ...extra, ...(overrides ? { textColor: AMBER } : {}), ...(value !== null && value < 0 ? { textColor: RED } : {}) },
  })
  const { case_in, case_out, ppm } = r.cells
  return [
    { content: dayLabel(r.day), styles: { fontStyle: 'bold' } },
    figure(case_in.value, num, case_in.overrides),
    figure(case_out.value, num, case_out.overrides),
    figure(r.dCount, num, false),
    figure(ppm.value, money2, ppm.overrides, { fontStyle: 'bold' }),
  ]
}

/** A totals line: the month's subtotal (pale band) or the period's TOTAL (navy). */
function totalsRow(label: string, t: PnlTotals, grand: boolean): RowInput {
  const styles: Partial<Styles> = grand
    ? { fillColor: NAVY, textColor: WHITE, fontStyle: 'bold' }
    : { fillColor: BAND, textColor: INK, fontStyle: 'bold' }
  return [
    { content: label, styles },
    { content: num(t.caseIn), styles: { ...styles, ...right } },
    { content: num(t.caseOut), styles: { ...styles, ...right } },
    { content: num(t.dCount), styles: { ...styles, ...right } },
    { content: money2(t.ppm), styles: { ...styles, ...right } },
  ]
}

/** A month or a quarter of a combined period as one printed line; a loss prints red. */
function plainRow(label: string, t: PnlTotals): RowInput {
  const figure = (value: number, text: (n: number) => string, extra: Partial<Styles> = {}): CellDef => ({
    content: text(value), styles: { ...right, ...extra, ...(value < 0 ? { textColor: RED } : {}) },
  })
  return [
    { content: label, styles: { fontStyle: 'bold' } },
    figure(t.caseIn, num), figure(t.caseOut, num), figure(t.dCount, num), figure(t.ppm, money2, { fontStyle: 'bold' }),
  ]
}

export function buildPnlSheetPdf(input: PnlSheetPdfInput): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' })
  const pageW = doc.internal.pageSize.getWidth()
  const totals = pnlTotals(input.rows)

  // Title line
  doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(...NAVY)
  doc.text('P&L Sheet', M, 44)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED)
  const by = input.combined && input.breakdown ? input.breakdown : { quarter: false, month: false }
  const byText = by.quarter && by.month ? 'by quarter and month' : by.quarter ? 'by quarter' : by.month ? 'by month' : 'combined for the period'
  doc.text(input.combined ? `Leads in and out, and the profit, ${byText}` : 'Daily leads in and out, and the profit', M, 58)
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...INK)
  doc.text(pnlPeriodLabel(input.from, input.to), pageW - M, 44, { align: 'right' })
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED)
  doc.text(`${days(totals.days)} with figures · generated ${new Date().toLocaleString()}`, pageW - M, 58, { align: 'right' })
  doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.6)
  doc.line(M, 66, pageW - M, 66)

  // The four totals
  const gap = 8
  const w = (pageW - 2 * M - gap * 3) / 4
  const gain = totals.ppm >= 0
  const perDay = (n: number) => (totals.days > 0 ? `${num(Math.round(n / totals.days))} a day on average` : 'no figures')
  tile(doc, M, 78, w, BLUE_TILE, BLUE, 'Case In', num(totals.caseIn), perDay(totals.caseIn))
  tile(doc, M + (w + gap), 78, w, BLUE_TILE, BLUE, 'Case Out', num(totals.caseOut), perDay(totals.caseOut))
  tile(doc, M + 2 * (w + gap), 78, w, CYAN, NAVY, 'D Count', num(totals.dCount), 'case out minus case in')
  tile(doc, M + 3 * (w + gap), 78, w, gain ? GREEN_TILE : ROSE_TILE, gain ? GREEN : RED, 'PPM', money2(totals.ppm),
    totals.days > 0 ? `${money2(totals.ppm / totals.days)} a day on average` : 'no figures')

  // The days, month by month when the period runs over more than one — or, combined, the
  // whole period on a single line.
  const months = input.combined ? [] : [...new Set(input.rows.map((r) => r.day.slice(0, 7)))]
  const body: RowInput[] = []
  for (const month of months) {
    const rows = input.rows.filter((r) => r.day.startsWith(month))
    if (months.length > 1) {
      body.push([{ content: monthName(month), colSpan: 5, styles: { fillColor: NAVY, textColor: WHITE, fontStyle: 'bold', halign: 'left' } }])
    }
    body.push(...rows.map(dayRow))
    if (months.length > 1) body.push(totalsRow(`${monthName(month)} total`, pnlTotals(rows), false))
  }
  if (input.rows.length === 0) {
    body.push([{ content: 'No figures in this period.', colSpan: 5, styles: { halign: 'center', textColor: MUTED } }])
  }
  if (input.combined) {
    // One combined line — or, broken down, a line per quarter and/or month above the TOTAL.
    const lines = pnlBreakdown(input.rows, by)
    for (const line of lines) {
      body.push(line.subtotal ? totalsRow(line.label, line.totals, false) : plainRow(line.label, line.totals))
    }
    if (lines.length > 0) body.push(totalsRow('TOTAL', totals, true))
    else if (input.rows.length > 0) body.push(totalsRow(pnlPeriodLabel(input.from, input.to), totals, false))
  } else {
    body.push(totalsRow('TOTAL', totals, true))
  }

  autoTable(doc, {
    startY: 78 + 50 + 16,
    theme: 'grid',
    head: [['Date', 'Case In', 'Case Out', 'D Count', 'PPM']],
    body,
    styles: baseStyles,
    headStyles: navyHead,
    bodyStyles: { fillColor: CYAN },
    columnStyles: { 0: { cellWidth: 120 } },
    margin: { left: M, right: M, top: 40, bottom: 40 },
    // A month's band is never left alone at the foot of a page.
    rowPageBreak: 'avoid',
  })

  // Footnote, and the page number on a document that runs over one page.
  const pages = doc.getNumberOfPages()
  const endY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 160
  const pageH = doc.internal.pageSize.getHeight()
  doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.setTextColor(...MUTED)
  doc.text(
    'D Count = Case Out minus Case In  ·  PPM = client billing minus traffic source cost'
      + (input.combined ? '' : '  ·  Amber: typed over the AHT Daily Billing figure'),
    M, Math.min(endY + 14, pageH - 24),
  )
  if (pages > 1) {
    for (let p = 1; p <= pages; p++) {
      doc.setPage(p)
      doc.text(`Page ${p} of ${pages}`, pageW - M, pageH - 16, { align: 'right' })
    }
  }
  return doc
}
