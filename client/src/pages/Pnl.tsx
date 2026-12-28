import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import { DateRangeControl, type Range } from '../components/DateRange'
import { PageHeader } from '../components/Layout'
import { MonthSelector, currentMonth, formatMonth } from '../components/MonthSelector'
import PnlSheet from '../components/PnlSheet'
import { Badge, Button, Card, CardHeader, DownloadIcon, Modal, PageLoader } from '../components/ui'
import { fileDateRange, money2 } from '../lib/format'
import { monthDays, monthsInRange, pnlRangeRows, pnlRows, pnlTotals } from '../lib/pnlSheet'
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
 * PDF prints the sheet for any period — the month on screen unless another is picked.
 */
export default function Pnl() {
  const [month, setMonth] = useState<string>(currentMonth)
  const today = useOrgToday()
  const sheet = useAsync(() => api.pnl(month), [month])

  // Only rows of the month being shown: while the next month loads, the last one's answer
  // is still in hand and must not be laid over the new month's days.
  const records = sheet.data?.month === month ? sheet.data.days : null
  const rows = useMemo(() => (records ? pnlRows(month, records) : []), [month, records])
  const totals = pnlTotals(rows)
  const label = formatMonth(month)
  const [exporting, setExporting] = useState(false)

  return (
    <div className="min-w-0">
      <PageHeader title="P&L Sheet" subtitle="Daily leads in and out, and the profit, month by month">
        <MonthSelector value={month} onChange={setMonth} />
        <Button variant="secondary" onClick={() => setExporting(true)} title="Download the sheet as a PDF, for this month or any period">
          <DownloadIcon />PDF
        </Button>
      </PageHeader>

      {/* Mounted per opening, so it always starts on the month the page is showing. */}
      {exporting && <ExportDialog month={month} onClose={() => setExporting(false)} />}

      {records === null && !sheet.error ? (
        <PageLoader label="Loading the P&L sheet…" />
      ) : records !== null && (
        <Card>
          <CardHeader
            title={`P&L — ${label}`}
            subtitle={(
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
            <PnlSheet
              // Remount on a month change so no row keeps the previous month's draft.
              key={month}
              rows={rows}
              today={today}
              onChanged={() => sheet.reload()}
            />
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
 * Pick a period and download it as a PDF. It opens on the whole of the month on screen, and
 * the app's date pill takes it from there: a few days, or several months at once (the
 * printed copy then runs month by month). What is printed is what is saved — the figures are
 * read again for the period picked, not taken from the rows on screen.
 */
function ExportDialog({ month, onClose }: { month: string; onClose: () => void }) {
  const [range, setRange] = useState<Range>(() => {
    const all = monthDays(month)
    return { from: all[0], to: all[all.length - 1] }
  })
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
      buildPnlSheetPdf({ from: range.from, to: range.to, rows }).save(`pnl-sheet-${fileDateRange(range.from, range.to)}.pdf`)
      onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title="Download P&L sheet" size="sm">
      <p className="text-xs text-slate-400">
        Pick the period to print. Days with no figures are left off, and a period of more than one month is printed month by month.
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
