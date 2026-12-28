<?php

declare(strict_types=1);

use App\Audit;
use App\Auth\Auth;
use App\Auth\AuthMiddleware;
use App\Auth\Config;
use App\Changes;
use App\Controllers\AccessPresetController;
use App\Controllers\AnalyticsController;
use App\Controllers\AnnualReviewController;
use App\Controllers\AttendanceController;
use App\Controllers\AuditController;
use App\Controllers\AuthController;
use App\Controllers\BuyerController;
use App\Controllers\CampaignController;
use App\Controllers\DestinationController;
use App\Controllers\IncentiveController;
use App\Controllers\PnlController;
use App\Controllers\PortalExpenseController;
use App\Controllers\QueueController;
use App\Controllers\RecordController;
use App\Controllers\ReviewController;
use App\Controllers\StaffController;
use App\Controllers\TopPerformerController;
use App\Controllers\UserController;
use App\Controllers\VendorController;
use App\Database;
use App\Http;
use App\Router;
use Dotenv\Dotenv;

require __DIR__ . '/../vendor/autoload.php';

Dotenv::createImmutable(__DIR__ . '/..')->safeLoad();

// Master toggle: when off, the app behaves exactly as it did before auth existed.
$authEnabled = Config::enabled();

// CORS. Cookies require a concrete origin + credentials, so the header set depends on the
// toggle: locked-down when auth is on, wide-open (as before) when it is off.
if ($authEnabled) {
    header('Access-Control-Allow-Origin: ' . ($_ENV['CORS_ORIGIN'] ?? 'http://localhost:5173'));
    header('Access-Control-Allow-Credentials: true');
    header('Vary: Origin');
} else {
    header('Access-Control-Allow-Origin: ' . ($_ENV['CORS_ORIGIN'] ?? '*'));
}
header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Authorization');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

// Normalise path: drop query string and the /api prefix.
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?? '/';
$path = preg_replace('#^/api#', '', $path);
$path = rtrim($path, '/') ?: '/';
$method = $_SERVER['REQUEST_METHOD'];

$router = new Router();

// Health
$router->get('/health', fn () => Http::json([
    'status'   => 'ok',
    'database' => Database::isHealthy() ? 'connected' : 'unavailable',
]));

// Live updates: the change counters every open page polls, so it re-reads only what moved.
$router->get('/changes', fn () => Http::json(Changes::snapshot()));

// Analytics
$analytics = new AnalyticsController();
$router->get('/analytics/summary',         fn () => $analytics->summary());
$router->get('/analytics/trends',          fn () => $analytics->trends());
$router->get('/analytics/top-buyers',      fn () => $analytics->topBuyers());
$router->get('/analytics/top-campaigns',   fn () => $analytics->topCampaigns());
$router->get('/analytics/top-sources',     fn () => $analytics->topSources());
$router->get('/analytics/report',          fn () => $analytics->report());
$router->get('/analytics/complete-report', fn () => $analytics->completeReport());

// Buyers
$buyers = new BuyerController();
$router->get('/buyers',         fn () => $buyers->index());
$router->post('/buyers',        fn () => $buyers->store());
$router->put('/buyers/{id}',    fn ($p) => $buyers->update($p));
$router->delete('/buyers/{id}', fn ($p) => $buyers->destroy($p));

// Campaigns
$campaigns = new CampaignController();
$router->get('/campaigns',              fn () => $campaigns->index());
$router->get('/campaigns/{id}/sources', fn ($p) => $campaigns->sources($p));
$router->post('/campaigns',             fn () => $campaigns->store());
$router->put('/campaigns/{id}',    fn ($p) => $campaigns->update($p));
$router->delete('/campaigns/{id}', fn ($p) => $campaigns->destroy($p));

// Destinations
$destinations = new DestinationController();
$router->get('/destinations',         fn () => $destinations->index());
$router->post('/destinations',        fn () => $destinations->store());
$router->put('/destinations/{id}',    fn ($p) => $destinations->update($p));
$router->delete('/destinations/{id}', fn ($p) => $destinations->destroy($p));

// Portal expenses (monthly provider expenses)
$portalExpenses = new PortalExpenseController();
$router->get('/portal-expenses',         fn () => $portalExpenses->index());
$router->post('/portal-expenses',        fn () => $portalExpenses->store());
$router->put('/portal-expenses/{id}',    fn ($p) => $portalExpenses->update($p));
$router->delete('/portal-expenses/{id}', fn ($p) => $portalExpenses->destroy($p));

// P&L Sheet — the month day by day: figures worked out from the call records, and what
// was typed for a day that has none (or typed over the automatic figure).
$pnl = new PnlController();
$router->get('/pnl',       fn () => $pnl->index());
$router->put('/pnl/{day}', fn ($p) => $pnl->update($p));

// Queues — the per-person records plus the two catalogues the page picks from
$queues = new QueueController();
$router->get('/queues',                fn () => $queues->index());
$router->post('/queues',               fn () => $queues->store());
$router->put('/queues/{id}',           fn ($p) => $queues->update($p));
$router->delete('/queues/{id}',        fn ($p) => $queues->destroy($p));
$router->get('/queue-codes',           fn () => $queues->codes());
$router->post('/queue-codes',          fn () => $queues->storeCodes());
$router->put('/queue-codes/{id}',      fn ($p) => $queues->updateCode($p));
$router->delete('/queue-codes/{id}',   fn ($p) => $queues->destroyCode($p));

// Staff management — the roster the Queues and Review sheets pick their names from, plus
// the department catalogue, the hand-keyed attendance, the leaves sheet and the salaries.
$staff = new StaffController();
$router->get('/staff',                       fn () => $staff->index());
$router->post('/staff',                      fn () => $staff->store());
$router->put('/staff/{id}',                  fn ($p) => $staff->update($p));
$router->delete('/staff/{id}',               fn ($p) => $staff->destroy($p));
$router->get('/departments',                 fn () => $staff->departments());
$router->post('/departments',                fn () => $staff->storeDepartment());
$router->put('/departments/{id}',            fn ($p) => $staff->updateDepartment($p));
$router->delete('/departments/{id}',         fn ($p) => $staff->destroyDepartment($p));
$router->get('/staff-attendance',            fn () => $staff->attendance());
$router->post('/staff-attendance',           fn () => $staff->storeAttendance());
$router->put('/staff-attendance/{id}',       fn ($p) => $staff->updateAttendance($p));
$router->delete('/staff-attendance/{id}',    fn ($p) => $staff->destroyAttendance($p));
$router->get('/staff-leaves',                fn () => $staff->leaves());
$router->post('/staff-leaves',               fn () => $staff->storeLeave());
$router->put('/staff-leaves/{id}',           fn ($p) => $staff->updateLeave($p));
$router->delete('/staff-leaves/{id}',        fn ($p) => $staff->destroyLeave($p));
$router->get('/staff-salaries',              fn () => $staff->salaries());
$router->post('/staff-salaries',             fn () => $staff->storeSalary());
$router->put('/staff-salaries/{id}',         fn ($p) => $staff->updateSalary($p));
$router->delete('/staff-salaries/{id}',      fn ($p) => $staff->destroySalary($p));
$router->get('/staff-salary-holds',          fn () => $staff->salaryHolds());
$router->post('/staff-salary-holds',         fn () => $staff->storeSalaryHold());
$router->put('/staff-salary-holds/{id}',     fn ($p) => $staff->updateSalaryHold($p));
$router->delete('/staff-salary-holds/{id}',  fn ($p) => $staff->destroySalaryHold($p));

// Reviews — the Department scorecard plus the Performance / Behaviour entries
$reviews = new ReviewController();
$router->get('/review-departments',         fn () => $reviews->departments());
$router->post('/review-departments',        fn () => $reviews->storeDepartment());
$router->put('/review-departments/{id}',    fn ($p) => $reviews->updateDepartment($p));
$router->delete('/review-departments/{id}', fn ($p) => $reviews->destroyDepartment($p));
$router->get('/review-entries',             fn () => $reviews->entries());
$router->post('/review-entries',            fn () => $reviews->storeEntry());
$router->put('/review-entries/{id}',        fn ($p) => $reviews->updateEntry($p));
$router->delete('/review-entries/{id}',     fn ($p) => $reviews->destroyEntry($p));

// Top Performer — the Review page's fourth tab: the month's switches and the manager's
// confirmations, shared so every browser sees the same ticks. /range answers a whole window
// at once, which is what the Annual Reviews tab scores six or twelve months from.
$topPerformer = new TopPerformerController();
$router->get('/top-performer', fn () => $topPerformer->show());
$router->put('/top-performer', fn () => $topPerformer->save());
$router->get('/top-performer/range', fn () => $topPerformer->range());

// Annual Reviews — the Review page's fifth tab: the half-yearly and yearly roll-ups. The
// figures are accumulated on the client from the monthly sheets; what is stored here is the
// layout, the cells a manager typed over them, and the version history behind Reset.
$annualReviews = new AnnualReviewController();
$router->get('/annual-reviews',        fn () => $annualReviews->show());
$router->put('/annual-reviews',        fn () => $annualReviews->save());
$router->post('/annual-reviews/reset', fn () => $annualReviews->reset());

// Incentives — each month's incentive amounts and the staff picked for each.
$incentives = new IncentiveController();
$router->get('/incentives',         fn () => $incentives->index());
$router->post('/incentives/copy',   fn () => $incentives->copy());
$router->post('/incentives',        fn () => $incentives->store());
$router->put('/incentives/{id}',    fn ($p) => $incentives->update($p));
$router->delete('/incentives/{id}', fn ($p) => $incentives->destroy($p));

// Vendors (traffic-source payment sheets)
$vendors = new VendorController();
$router->get('/vendors',                 fn () => $vendors->index());
$router->post('/vendors',                fn () => $vendors->store());
$router->put('/vendors',                 fn () => $vendors->upsertMeta());
$router->delete('/vendors/{id}',         fn ($p) => $vendors->destroy($p));
$router->get('/vendor-payments',         fn () => $vendors->payments());
$router->post('/vendor-payments',        fn () => $vendors->storePayment());
$router->put('/vendor-payments/{id}',    fn ($p) => $vendors->updatePayment($p));
$router->delete('/vendor-payments/{id}', fn ($p) => $vendors->destroyPayment($p));

// Call records
$records = new RecordController();
$router->get('/records/export',   fn () => $records->export());
$router->get('/records',          fn () => $records->index());
$router->post('/records',         fn () => $records->store());
$router->put('/records/{id}',     fn ($p) => $records->update($p));
$router->delete('/records/{id}',  fn ($p) => $records->destroy($p));

// Attendance
$attendance = new AttendanceController();
$router->get('/attendance/staff',      fn () => $attendance->staff());
$router->get('/attendance/roster',     fn () => $attendance->roster());
$router->get('/attendance/live',       fn () => $attendance->live());
$router->get('/attendance/on-break',   fn () => $attendance->onBreak());
$router->get('/attendance/days',       fn () => $attendance->days());
$router->get('/attendance/summary',    fn () => $attendance->summary());
$router->get('/attendance/breaks',     fn () => $attendance->breaks());
$router->get('/attendance/exceptions', fn () => $attendance->exceptions());

// Auth status is always available so the frontend can discover whether auth is enforced.
$auth = new AuthController();
$router->get('/auth/status', fn () => $auth->status());

// The rest of the auth/audit/admin surface only exists when auth is enabled; otherwise these
// routes 404 exactly as they did before the feature was added.
if ($authEnabled) {
    $router->post('/auth/login',          fn () => $auth->login());
    $router->post('/auth/verify-totp',    fn () => $auth->verifyTotp());
    $router->post('/auth/enroll/start',   fn () => $auth->enrollStart());
    $router->post('/auth/enroll/confirm', fn () => $auth->enrollConfirm());
    $router->post('/auth/logout',         fn () => $auth->logout());
    $router->get('/auth/me',              fn () => $auth->me());

    $auditCtrl = new AuditController();
    $router->get('/audit-logs/actions', fn () => $auditCtrl->actions());
    $router->get('/audit-logs/export',  fn () => $auditCtrl->export());
    $router->get('/audit-logs',         fn () => $auditCtrl->index());
    $router->delete('/audit-logs/{id}', fn ($p) => $auditCtrl->destroy($p));
    $router->delete('/audit-logs',      fn () => $auditCtrl->clear());

    // Named page-access presets the Add-user form picks from.
    $presets = new AccessPresetController();
    $router->get('/admin/access-presets',         fn () => $presets->index());
    $router->post('/admin/access-presets',        fn () => $presets->store());
    $router->put('/admin/access-presets/{id}',    fn ($p) => $presets->update($p));
    $router->delete('/admin/access-presets/{id}', fn ($p) => $presets->destroy($p));

    $users = new UserController();
    $router->get('/admin/users',                  fn () => $users->index());
    $router->post('/admin/users',                 fn () => $users->store());
    $router->patch('/admin/users/{id}',           fn ($p) => $users->update($p));
    $router->post('/admin/users/{id}/reset-totp', fn ($p) => $users->resetTotp($p));
    $router->post('/admin/users/{id}/enroll-link', fn ($p) => $users->refreshEnrollLink($p));
    $router->post('/admin/users/enroll-links',    fn () => $users->refreshPendingEnrollLinks());
    $router->delete('/admin/users/{id}',          fn ($p) => $users->destroy($p));

    // Authenticate the request and enforce access before dispatch. The audit trail is
    // written from a shutdown hook so it captures the final HTTP status even though the
    // response helpers call exit().
    Auth::attempt();
    AuthMiddleware::guard($method, $path);
    Audit::begin($method, $path, Http::body());
    register_shutdown_function([Audit::class, 'flush']);
}

// Bump the written area's change counter once the response is decided — after the guard, so
// a refused write moves nothing, and from a shutdown hook for the same reason as the audit.
Changes::begin($method, $path);
register_shutdown_function([Changes::class, 'flush']);

try {
    $router->dispatch($method, $path);
} catch (\Throwable $e) {
    $debug = ($_ENV['APP_ENV'] ?? 'production') === 'development';
    Http::error(
        $debug ? $e->getMessage() : 'Internal server error',
        500,
        $debug ? ['trace' => explode("\n", $e->getTraceAsString())] : []
    );
}