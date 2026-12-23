<?php

declare(strict_types=1);

/**
 * Rolling data-retention job for the CallFlow CRM.
 *
 * Keeps the database to a moving window of the most recent N days (default 730, two
 * years, so the AHT Daily Billing records and the P&L built from them go back that far):
 *   1. Deletes call_records whose record_date is older than the cutoff.
 *   2. Deletes buyers/campaigns created before the cutoff that have no records
 *      left (so stale, inactive entities are cleaned up once their last record
 *      ages out — but anything created recently or still referenced is kept).
 *   3. Deletes audit_log rows (the System Logs page) written before the cutoff,
 *      login/logout events included, so the trail covers the same two years.
 *
 * Nothing else is touched: users, staff, reviews, vendors and the other standalone
 * tables are kept indefinitely.
 *
 * Run daily from cron (see MAINTENANCE.md), with no argument so the default applies:
 *   php /var/www/crm_dash/crm/server/database/cleanup.php
 *
 * Optional: override the retention window in days. A number given here wins over the
 * default, so a cron line that still says 40 keeps deleting at 40 days:
 *   php database/cleanup.php 730
 */

use App\Database;
use Dotenv\Dotenv;

require __DIR__ . '/../vendor/autoload.php';

Dotenv::createImmutable(__DIR__ . '/..')->safeLoad();

$days   = max(1, (int) ($argv[1] ?? 730));
$cutoff = (new DateTimeImmutable("today -{$days} days"))->format('Y-m-d');

$pdo = Database::connection();
$pdo->beginTransaction();

try {
    $records = $pdo->prepare('DELETE FROM call_records WHERE record_date < :cutoff');
    $records->execute([':cutoff' => $cutoff]);

    $buyers = $pdo->prepare(
        'DELETE FROM buyers b
          WHERE b.created_at < :cutoff
            AND NOT EXISTS (SELECT 1 FROM call_records r WHERE r.buyer_id = b.id)'
    );
    $buyers->execute([':cutoff' => $cutoff]);

    $campaigns = $pdo->prepare(
        'DELETE FROM campaigns c
          WHERE c.created_at < :cutoff
            AND NOT EXISTS (SELECT 1 FROM call_records r WHERE r.campaign_id = c.id)'
    );
    $campaigns->execute([':cutoff' => $cutoff]);

    $audit = $pdo->prepare('DELETE FROM audit_log WHERE created_at < :cutoff');
    $audit->execute([':cutoff' => $cutoff]);

    $pdo->commit();

    printf(
        "[%s] retention=%dd cutoff=%s  removed records=%d buyers=%d campaigns=%d audit=%d\n",
        date('c'),
        $days,
        $cutoff,
        $records->rowCount(),
        $buyers->rowCount(),
        $campaigns->rowCount(),
        $audit->rowCount()
    );
} catch (\Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    fwrite(STDERR, '[cleanup] failed: ' . $e->getMessage() . "\n");
    exit(1);
}
