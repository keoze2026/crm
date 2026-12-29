import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import { DateRangeControl, type Range } from '../components/DateRange'
import { PageHeader } from '../components/Layout'
import { MonthSelector, currentMonth, formatMonth } from '../components/MonthSelector'
import PnlSheet, { PnlCombinedSheet } from '../components/PnlSheet'
import { Badge, Button, Card, CardHeader, DownloadIcon, Modal, PageLoader } from '../components/ui'
import { fileDateRange, money2 } from '../lib/format'
import { monthDays, monthsInRange, pnlRangeRows, pnlRows, pnlTotals, yearToDate } from '../lib/pnlSheet'
import { buildPnlSheetPdf } from '../lib/pnlSheetPdf'
import { useAsync } from '../lib/useAsync'
import { useOrgToday } from '../lib/useOrgToday'

/**
 * P&L Sheet — the month's profit and loss, a line per day, as the team keeps it in Excel:
 * the leads the traffic sources sent, the leads billed to clients, the difference and the
 * day's profit, with the month's totals.
 *
 * Laid out like the other monthly sheets: the month pill, one card, one sheet. A day that
 * has AHT Daily Billing records fills itself in and follows that sheet live; the months
 * from before the records were kept are typed in by hand, and any figure can be typed over.
 *
 * YTD switches to the year to date — 1 January to today — as one combined sheet: each
 * figure added up over the whole period on a single line, no months or days listed, as on
 * the Complete Report. Stepping or picking a month goes back to that month's days.
 *
 * PDF prints what is on screen, for any period: a month day by day, or the year to date
 * as its one combined line.
 */
export default function Pnl() {
  const [month, setMonth] = useState<string>(currentMonth)
  const [ytd, setYtd] = useState(false)
  const today = useOrgToday()

  // The period on screen: the year to date, or the whole of the month picked.
  const period = useMemo<Range>(() => {
    if (ytd) return yearToDate(today)
    const all = monthDays(month)
    return { from: all[0], to: all[all.length - 1] }
  }, [ytd, today, month])
  const view = ytd ? `ytd:${period.from}:${period.to}` : month

  // The server answers a month at a time, so the year to date is one request per month.
  const sheet = useAsync(async () => {
    const answers = await Promise.all(monthsInRange(period.from, period.to).map((m) => api.pnl(m)))
    return { view, days: answers.flatMap((a) => a.days) }
  }, [view])

  // Only rows of the period being shown: while the next one loads, the last one's answer
  // is still in hand and must not be laid over the new period's days.
  const records = sheet.data?.view === view ? sheet.data.days : null
  // The year to date adds up the days that have figures; a month lists every day it has.
  const rows = useMemo(() => {
    if (!records) return []
    return ytd ? pnlRangeRows(period.from, period.to, records) : pnlRows(month, records)
  }, [ytd, period, month, records])
  const totals = pnlTotals(rows)
  const label = ytd ? `Year to date ${today.slice(0, 4)}` : formatMonth(month)
  const [exporting, setExporting] = useState(false)

  return (
    <div className="min-w-0">
      <PageHeader title="P&L Sheet" subtitle="Daily leads in and out, and the profit, month by month">
        <Button
          variant={ytd ? 'primary' : 'secondary'}
          aria-pressed={ytd}
          onClick={() => setYtd((on) => !on)}
          title={ytd ? 'Showing the year to date — click to go back to the month' : 'Year to date: the figures from 1 January to today, combined'}
        >
          YTD
        </Button>
        <MonthSelector
          value={month}
          onChange={(m) => { setMonth(m); setYtd(false) }}
          label={ytd ? `${period.from} ~ ${period.to}` : undefined}
        />
        <Button variant="secondary" onClick={() => setExporting(true)} title={ytd ? 'Download the combined figures as a PDF, for the year to date or any period' : 'Download the sheet as a PDF, for this month or any period'}>
          <DownloadIcon />PDF
        </Button>
      </PageHeader>

      {/* Mounted per opening, so it always starts on the period the page is showing. */}
      {exporting && <ExportDialog period={period} combined={ytd} onClose={() => setExporting(false)} />}

      {records === null && !sheet.error ? (
        <PageLoader label="Loading the P&L sheet…" />
      ) : records !== null && (
        <Card>
          <CardHeader
            title={`P&L — ${label}`}
            subtitle={ytd ? (
              'Every day from 1 January to today, combined. Pick a month to see its days or change a figure.'
            ) : (
              <>
                Days with <Link to="/daily-billing" className="font-medium text-blue-400 hover:text-blue-300 hover:underline">AHT Daily Billing</Link> records
                fill in by themselves. Type a figure to enter a day by hand or to correct one; empty the cell to put the automatic figure back. Rows save when you leave them.
              </>
            )}
            action={totals.days > 0 ? (
              <Badge color={totals.ppm < 0 ? 'red' : 'green'}>{`${totals.days} ${totals.days === 1 ? 'day' : 'days'} · ${money2(totals.ppm)}`}</Badge>
            ) : undefined}
          />
          <div className="p-4">
            {ytd ? (
              totals.days === 0
                ? <p className="py-6 text-center text-sm text-slate-400">No figures yet this year.</p>
                : <PnlCombinedSheet from={period.from} to={period.to} totals={totals} />
            ) : (
              <PnlSheet
                // Remount on a month change so no row keeps the previous month's draft.
                key={month}
                rows={rows}
                today={today}
                onChanged={() => sheet.reload()}
              />
            )}
          </div>
        </Card>
      )}

      {sheet.error && <p className="mt-4 text-sm text-red-400">{sheet.error}</p>}
    </div>
  )
}

/** The longest period one PDF may cover — each month is one request. */
const MAX_EXPORT_MONTHS = 36

/**
 * Pick a period and download it as a PDF. It opens on the period on screen — the month, or
 * the year to date — and the app's date pill takes it from there: a few days, or several
 * months at once. From a month the copy is day by day (month by month over a longer
 * period); from the year to date (`combined`) it is the one combined line the page shows. What is printed is what is saved — the figures are
 * read again for the period picked, not taken from the rows on screen.
 */
function ExportDialog({ period, combined, onClose }: { period: Range; combined: boolean; onClose: () => void }) {
  const [range, setRange] = useState<Range>(period)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const download = async () => {
    const months = monthsInRange(range.from, range.to)
    if (months.length > MAX_EXPORT_MONTHS) {
      setError(`Pick a period of ${MAX_EXPORT_MONTHS} months or less.`)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const answers = await Promise.all(months.map((m) => api.pnl(m)))
      const rows = pnlRangeRows(range.from, range.to, answers.flatMap((a) => a.days))
      if (rows.length === 0) {
        setError('There are no figures in this period.')
        return
      }
      buildPnlSheetPdf({ from: range.from, to: range.to, rows, combined })
        .save(`pnl-sheet-${combined ? 'combined-' : ''}${fileDateRange(range.from, range.to)}.pdf`)
      onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={combined ? 'Download combined P&L' : 'Download P&L sheet'} size="sm">
      <p className="text-xs text-slate-400">
        {combined
          ? 'Pick the period to print. Its figures are combined on one line, with no months or days listed.'
          : 'Pick the period to print. Days with no figures are left off, and a period of more than one month is printed month by month.'}
      </p>
      <div className="mt-3">
        <span className="mb-1 block text-xs font-medium text-slate-300">Period</span>
        <DateRangeControl value={range} onChange={(r) => { setRange(r); setError(null) }} />
      </div>
      {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="dark" onClick={download} disabled={busy}>
          <DownloadIcon />{busy ? 'Preparing…' : 'Download PDF'}
        </Button>
      </div>
    </Modal>
  )
}
