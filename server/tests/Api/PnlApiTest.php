<?php

declare(strict_types=1);

namespace Tests\Api;

use Tests\ApiTestCase;

final class PnlApiTest extends ApiTestCase
{
    use SeedsCallData;

    protected function setUp(): void
    {
        parent::setUp();
        self::resetTables('pnl_days', 'call_records', 'buyers', 'campaigns');
    }

    /** The month's days, keyed by day. */
    private function month(string $month): array
    {
        $r = $this->get("/pnl?month={$month}");
        $this->assertStatus(200, $r);
        $this->assertSame($month, $r['json']['month']);
        return array_column($r['json']['days'], null, 'day');
    }

    public function testIndexRequiresAValidMonth(): void
    {
        $this->assertStatus(422, $this->get('/pnl'));
        $this->assertStatus(422, $this->get('/pnl?month=2026-13'));
        $this->assertStatus(422, $this->get('/pnl?month=November'));

        $r = $this->get('/pnl?month=2026-11');
        $this->assertStatus(200, $r);
        $this->assertSame(['month' => '2026-11', 'days' => []], $r['json']);
    }

    public function testADayWithBillingRecordsIsWorkedOutFromThem(): void
    {
        $buyerA = self::seedBuyer('RTG 04');
        $buyerB = self::seedBuyer('RTG 50');
        $camp   = self::seedCampaign('L-10');

        // 2 Dec: clients 301 @ 55 + 51 @ 52 = 19,207; traffic 128 @ 49 + 200 @ 48 = 15,872.
        self::seedBuyerRecord($buyerA, '2026-12-02', 301, 55.0, 292, 9);
        self::seedBuyerRecord($buyerB, '2026-12-02', 51, 52.0, 47, 4);
        self::seedCampaignRecord($camp, 'MT-00', '2026-12-02', 128, 49.0, 128, 6);
        self::seedCampaignRecord($camp, 'TB-00', '2026-12-02', 200, 48.0, 200);
        // 3 Dec: a client day with no traffic recorded yet.
        self::seedBuyerRecord($buyerA, '2026-12-03', 10, 55.5, 10);
        // Another month, and it must stay there.
        self::seedBuyerRecord($buyerA, '2026-11-30', 99, 50.0, 99);

        $days = $this->month('2026-12');
        $this->assertSame(['2026-12-02', '2026-12-03'], array_keys($days));

        $this->assertSame(['case_in' => 328, 'case_out' => 352, 'ppm' => 3335], $days['2026-12-02']['auto']);
        $this->assertNull($days['2026-12-02']['manual']);
        $this->assertSame(['case_in' => 0, 'case_out' => 10, 'ppm' => 555], $days['2026-12-03']['auto']);

        $this->assertSame(['2026-11-30'], array_keys($this->month('2026-11')));
    }

    public function testADayThatLostMoneyHasANegativePpm(): void
    {
        $buyer = self::seedBuyer('RTG 04');
        $camp  = self::seedCampaign('L-10');
        self::seedBuyerRecord($buyer, '2026-12-04', 10, 40.0, 10);
        self::seedCampaignRecord($camp, 'MT-00', '2026-12-04', 12, 49.5, 12);

        $this->assertSame(['case_in' => 12, 'case_out' => 10, 'ppm' => -194], $this->month('2026-12')['2026-12-04']['auto']);
    }

    public function testADayWhoseRecordsAreAllBlankHasNoAutomaticFigure(): void
    {
        $buyer = self::seedBuyer('RTG 04');
        self::seedBuyerRecord($buyer, '2026-12-05', 0, 55.0);

        $this->assertSame([], $this->month('2026-12'));
    }

    public function testTypingADayThatHasNoRecords(): void
    {
        $r = $this->put('/pnl/2026-11-02', ['case_in' => 1995, 'case_out' => '2171', 'ppm' => '14991.00']);
        $this->assertStatus(200, $r);
        $this->assertSame('2026-11-02', $r['json']['day']);
        $this->assertNull($r['json']['auto']);
        $this->assertSame(['case_in' => 1995, 'case_out' => 2171, 'ppm' => 14991], $r['json']['manual']);

        $days = $this->month('2026-11');
        $this->assertSame(['2026-11-02'], array_keys($days));
        $this->assertNull($days['2026-11-02']['auto']);
        $this->assertSame(['case_in' => 1995, 'case_out' => 2171, 'ppm' => 14991], $days['2026-11-02']['manual']);
    }

    public function testOnlyTheFiguresSentChange(): void
    {
        $this->put('/pnl/2026-07-01', ['case_in' => 100]);
        $this->assertSame(['case_in' => 100, 'case_out' => null, 'ppm' => null], $this->month('2026-07')['2026-07-01']['manual']);

        $this->put('/pnl/2026-07-01', ['ppm' => 250.5]);
        $this->assertSame(['case_in' => 100, 'case_out' => null, 'ppm' => 250.5], $this->month('2026-07')['2026-07-01']['manual']);

        $this->put('/pnl/2026-07-01', ['case_in' => 120, 'case_out' => 140]);
        $this->assertSame(['case_in' => 120, 'case_out' => 140, 'ppm' => 250.5], $this->month('2026-07')['2026-07-01']['manual']);
    }

    public function testATypedFigureIsKeptBesideTheAutomaticOne(): void
    {
        $buyer = self::seedBuyer('RTG 04');
        $camp  = self::seedCampaign('L-10');
        self::seedBuyerRecord($buyer, '2026-11-24', 1261, 51.0, 1261);
        self::seedCampaignRecord($camp, 'MT-00', '2026-11-24', 1144, 45.0, 1144);

        $r = $this->put('/pnl/2026-11-24', ['case_in' => 1031, 'ppm' => 14276]);
        $this->assertStatus(200, $r);
        $this->assertSame(['case_in' => 1144, 'case_out' => 1261, 'ppm' => 12831], $r['json']['auto']);
        $this->assertSame(['case_in' => 1031, 'case_out' => null, 'ppm' => 14276], $r['json']['manual']);

        // The billing records are untouched by anything typed here.
        $this->assertSame(2, (int) self::dbValue("SELECT count(*) FROM call_records WHERE record_date = '2026-11-24'"));
        $this->assertEquals(1144, self::dbValue("SELECT counted FROM call_records WHERE record_type = 'campaign'"));
    }

    public function testNullClearsAFigureAndADayWithNothingTypedIsDropped(): void
    {
        $this->put('/pnl/2026-08-03', ['case_in' => 10, 'case_out' => 12, 'ppm' => 99.99]);

        $r = $this->put('/pnl/2026-08-03', ['case_in' => null, 'ppm' => '']);
        $this->assertStatus(200, $r);
        $this->assertSame(['case_in' => null, 'case_out' => 12, 'ppm' => null], $r['json']['manual']);

        $r = $this->put('/pnl/2026-08-03', ['case_out' => null]);
        $this->assertStatus(200, $r);
        $this->assertNull($r['json']['manual']);
        $this->assertSame([], $this->month('2026-08'));
        $this->assertSame(0, (int) self::dbValue('SELECT count(*) FROM pnl_days'));

        // Clearing a day nothing was typed for is fine, and leaves nothing behind.
        $this->assertStatus(200, $this->put('/pnl/2026-08-04', ['ppm' => null]));
        $this->assertSame(0, (int) self::dbValue('SELECT count(*) FROM pnl_days'));
    }

    public function testATypedZeroAndATypedLossAreKept(): void
    {
        $r = $this->put('/pnl/2026-09-01', ['case_in' => 0, 'case_out' => 0, 'ppm' => -476.5]);
        $this->assertStatus(200, $r);
        $this->assertSame(['case_in' => 0, 'case_out' => 0, 'ppm' => -476.5], $r['json']['manual']);

        // A typed 0.00 is a figure too, not "nothing typed".
        $this->put('/pnl/2026-09-02', ['ppm' => 0]);
        $this->assertSame(['case_in' => null, 'case_out' => null, 'ppm' => 0], $this->month('2026-09')['2026-09-02']['manual']);
    }

    public function testPpmIsStoredToTheCent(): void
    {
        $this->put('/pnl/2026-09-03', ['ppm' => '10.006']);
        $this->assertSame(10.01, $this->month('2026-09')['2026-09-03']['manual']['ppm']);
    }

    public function testUpdateRefusesWhatIsNotAFigureOrADay(): void
    {
        $bad = [
            ['/pnl/2026-11-02', []],
            ['/pnl/2026-11-02', ['note' => 'x']],
            ['/pnl/2026-11-02', ['case_in' => -1]],
            ['/pnl/2026-11-02', ['case_in' => 12.5]],
            ['/pnl/2026-11-02', ['case_out' => 'abc']],
            ['/pnl/2026-11-02', ['case_out' => '9999999999']],
            ['/pnl/2026-11-02', ['ppm' => 'lots']],
            ['/pnl/2026-11-02', ['ppm' => true]],
            ['/pnl/2026-11-02', ['ppm' => 1e15]],
            // One bad figure refuses the whole save, the good ones with it.
            ['/pnl/2026-11-02', ['case_in' => 10, 'ppm' => 'lots']],
            ['/pnl/2026-11-31', ['case_in' => 1]],
            ['/pnl/2026-02-30', ['case_in' => 1]],
            ['/pnl/2026-11', ['case_in' => 1]],
            ['/pnl/tomorrow', ['case_in' => 1]],
        ];
        foreach ($bad as [$path, $body]) {
            $r = $this->put($path, $body);
            $this->assertStatus(422, $r);
        }
        $this->assertSame(0, (int) self::dbValue('SELECT count(*) FROM pnl_days'));
    }

    public function testDaysComeBackInOrderWithTypedAndAutomaticMixed(): void
    {
        $buyer = self::seedBuyer('RTG 04');
        self::seedBuyerRecord($buyer, '2026-12-10', 5, 50.0, 5);
        $this->put('/pnl/2026-12-22', ['case_in' => 1]);
        $this->put('/pnl/2026-12-01', ['case_in' => 2]);
        $this->put('/pnl/2026-12-31', ['ppm' => 3]);

        $this->assertSame(['2026-12-01', '2026-12-10', '2026-12-22', '2026-12-31'], array_keys($this->month('2026-12')));
    }
}
