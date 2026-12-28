<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Database;
use App\Http;
use PDO;

/**
 * P&L Sheet — the month's profit and loss, one line per day:
 *
 *   GET /pnl?month=YYYY-MM   every day of the month that has a figure, automatic or typed
 *   PUT /pnl/{YYYY-MM-DD}    {case_in?, case_out?, ppm?}: type a figure for that day, or
 *                            send null to clear what was typed and go back to the automatic
 *
 * A day carries two sets of the same three figures and the page shows the typed one where
 * there is one:
 *
 *   auto    worked out from the AHT Daily Billing records (call_records), never stored:
 *             case_in  = the traffic sources' final count  (SUM counted, campaign records)
 *             case_out = the clients' final count          (SUM counted, buyer records)
 *             ppm      = client billing − traffic source cost, the sheet's Final Profit
 *           null on a day with no calls recorded.
 *   manual  what somebody typed (pnl_days), figure by figure — a null figure was not typed.
 *           null when nothing was typed for the day.
 *
 * The field names are the team's own shorthand from their Excel sheet (Case in, Case out,
 * PPM). The page heads the columns Traffic source leads, Client leads and Profit, and works
 * out a fourth, Difference (case_out − case_in), which is never stored.
 */
final class PnlController
{
    /** The figures a day may be typed, in sheet order. */
    private const FIELDS = ['case_in', 'case_out', 'ppm'];

    /** What the page calls each figure, for the messages it shows. */
    private const LABELS = ['case_in' => 'Traffic source leads', 'case_out' => 'Client leads', 'ppm' => 'Profit'];

    /** A count far above any real day, and well inside INTEGER. */
    private const MAX_COUNT = 100000000;

    /** The largest amount NUMERIC(14,2) holds. */
    private const MAX_PPM = 999999999999.99;

    public function index(): void
    {
        $month = $this->month(Http::query('month'));
        if ($month === null) {
            Http::error('month must be YYYY-MM', 422);
        }
        $from = $month . '-01';
        $to   = (new \DateTimeImmutable($from))->modify('last day of this month')->format('Y-m-d');

        $pdo  = Database::connection();
        $days = [];
        foreach ($this->autoDays($pdo, $from, $to) as $day => $auto) {
            $days[$day] = ['day' => $day, 'auto' => $auto, 'manual' => null];
        }
        foreach ($this->manualDays($pdo, $from, $to) as $day => $manual) {
            $days[$day] ??= ['day' => $day, 'auto' => null, 'manual' => null];
            $days[$day]['manual'] = $manual;
        }
        ksort($days);

        Http::json(['month' => $month, 'days' => array_values($days)]);
    }

    public function update(array $params): void
    {
        $day = $this->day($params['day'] ?? null);
        if ($day === null) {
            Http::error('day must be a date, YYYY-MM-DD', 422);
        }

        // Only the figures named in the body change; one sent as null (or blank) is cleared.
        $body   = Http::body();
        $values = [];
        foreach (self::FIELDS as $field) {
            if (\array_key_exists($field, $body)) {
                $values[$field] = $field === 'ppm' ? $this->ppm($body[$field]) : $this->count($body[$field], $field);
            }
        }
        if ($values === []) {
            Http::error('Send at least one of case_in, case_out or ppm', 422);
        }

        $pdo  = Database::connection();
        $cols = array_keys($values);
        $pdo->beginTransaction();
        try {
            // Column by column, so two people typing different figures of the same day at
            // once both keep theirs.
            $stmt = $pdo->prepare(sprintf(
                'INSERT INTO pnl_days (day, %s) VALUES (:day, %s)
                 ON CONFLICT (day) DO UPDATE SET %s, updated_at = now()',
                implode(', ', $cols),
                implode(', ', array_map(static fn (string $c) => ':' . $c, $cols)),
                implode(', ', array_map(static fn (string $c) => "{$c} = EXCLUDED.{$c}", $cols))
            ));
            $stmt->bindValue(':day', $day);
            foreach ($values as $col => $value) {
                $stmt->bindValue(':' . $col, $value, match (true) {
                    $value === null => PDO::PARAM_NULL,
                    \is_int($value) => PDO::PARAM_INT,
                    default         => PDO::PARAM_STR,
                });
            }
            $stmt->execute();

            // A day with nothing typed left is not kept: it is an automatic day again.
            $pdo->prepare(
                'DELETE FROM pnl_days
                  WHERE day = :day AND case_in IS NULL AND case_out IS NULL AND ppm IS NULL'
            )->execute([':day' => $day]);
            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        Http::json([
            'day'    => $day,
            'auto'   => $this->autoDays($pdo, $day, $day)[$day] ?? null,
            'manual' => $this->manualDays($pdo, $day, $day)[$day] ?? null,
        ]);
    }

    // ─── Internals ─────────────────────────────────────────────────────────────

    /**
     * The automatic figures, by day, for the days in the range that had calls. A day whose
     * records are all still blank (lines added and never filled in) has no figure to show,
     * the same way AHT Daily Billing keeps a line with no calls out of sight.
     *
     * @return array<string, array{case_in:int, case_out:int, ppm:float}>
     */
    private function autoDays(PDO $pdo, string $from, string $to): array
    {
        $stmt = $pdo->prepare(
            "SELECT to_char(record_date, 'YYYY-MM-DD') AS day,
                    COALESCE(SUM(counted)    FILTER (WHERE record_type = 'campaign'), 0) AS case_in,
                    COALESCE(SUM(counted)    FILTER (WHERE record_type = 'buyer'), 0)    AS case_out,
                    COALESCE(SUM(total_bill) FILTER (WHERE record_type = 'buyer'), 0)
                      - COALESCE(SUM(total_bill) FILTER (WHERE record_type = 'campaign'), 0) AS ppm
               FROM call_records
              WHERE record_date BETWEEN :from AND :to
              GROUP BY record_date
             HAVING COALESCE(SUM(answered), 0) + COALESCE(SUM(missed), 0) + COALESCE(SUM(counted), 0) > 0"
        );
        $stmt->execute([':from' => $from, ':to' => $to]);

        $days = [];
        foreach ($stmt->fetchAll() as $r) {
            $days[$r['day']] = [
                'case_in'  => (int) $r['case_in'],
                'case_out' => (int) $r['case_out'],
                'ppm'      => round((float) $r['ppm'], 2),
            ];
        }
        return $days;
    }

    /**
     * What was typed, by day.
     *
     * @return array<string, array{case_in:?int, case_out:?int, ppm:?float}>
     */
    private function manualDays(PDO $pdo, string $from, string $to): array
    {
        $stmt = $pdo->prepare(
            "SELECT to_char(day, 'YYYY-MM-DD') AS day, case_in, case_out, ppm
               FROM pnl_days
              WHERE day BETWEEN :from AND :to"
        );
        $stmt->execute([':from' => $from, ':to' => $to]);

        $days = [];
        foreach ($stmt->fetchAll() as $r) {
            $days[$r['day']] = [
                'case_in'  => $r['case_in'] === null ? null : (int) $r['case_in'],
                'case_out' => $r['case_out'] === null ? null : (int) $r['case_out'],
                'ppm'      => $r['ppm'] === null ? null : (float) $r['ppm'],
            ];
        }
        return $days;
    }

    /** "YYYY-MM" (a full date is accepted too) → "YYYY-MM"; null for anything else. */
    private function month(mixed $value): ?string
    {
        if (!\is_string($value) || !preg_match('/^(\d{4})-(\d{2})(?:-\d{2})?$/', $value, $m)) {
            return null;
        }
        $year  = (int) $m[1];
        $month = (int) $m[2];
        return $month >= 1 && $month <= 12 && $year >= 1970 ? sprintf('%04d-%02d', $year, $month) : null;
    }

    /** A real calendar day as "YYYY-MM-DD"; null for anything else (31 February included). */
    private function day(mixed $value): ?string
    {
        if (!\is_string($value) || !preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $value, $m)) {
            return null;
        }
        return (int) $m[1] >= 1970 && checkdate((int) $m[2], (int) $m[3], (int) $m[1]) ? $value : null;
    }

    /**
     * A typed count: a whole number from 0 up, or null (blank) to clear it. Anything else
     * is refused rather than saved as 0, so the sheet never shows a figure nobody typed.
     */
    private function count(mixed $value, string $field): ?int
    {
        if ($value === null || $value === '') {
            return null;
        }
        $text = \is_string($value) ? trim($value) : $value;
        if ((!\is_int($text) && !\is_string($text)) || !preg_match('/^\d{1,9}$/', (string) $text) || (int) $text > self::MAX_COUNT) {
            Http::error(self::LABELS[$field] . ' must be a whole number', 422);
        }
        return (int) $text;
    }

    /** A typed profit in dollars, cents kept, negative allowed; null (blank) clears it. */
    private function ppm(mixed $value): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }
        if (\is_bool($value) || !is_numeric($value) || !is_finite((float) $value) || abs((float) $value) > self::MAX_PPM) {
            Http::error(self::LABELS['ppm'] . ' must be an amount', 422);
        }
        return number_format(round((float) $value, 2), 2, '.', '');
    }
}
