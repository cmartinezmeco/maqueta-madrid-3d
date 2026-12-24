from datetime import date

import pytest

from check import (
    LIMITS,
    Usage,
    evaluate,
    parse_usage,
    usage_window,
)


def summary(expected=4321, done=4321, own_errors=0, renfe_errors=0):
    counts = {"ok": done - renfe_errors, "unchanged": 0, "renfe_error": renfe_errors, "own_error": 0}
    return {
        "fromMs": 0,
        "toMs": 86_400_000,
        "expected": expected,
        "done": done,
        "missing": max(0, expected - done),
        "ownErrors": own_errors,
        "byFeed": {feed: dict(counts) for feed in ("positions", "trips", "alerts")},
    }


def usage(
    requests=4_500,
    rows_read=40_000,
    rows_written=35_000,
    cpu_p50_us=6_000.0,
    cpu_p99_us=11_400.0,
    stopped=0,
    crashed=0,
):
    return Usage(
        requests=requests,
        rows_read=rows_read,
        rows_written=rows_written,
        cpu_p50_us=cpu_p50_us,
        cpu_p99_us=cpu_p99_us,
        stopped=stopped,
        crashed=crashed,
    )


class TestEvaluate:
    def test_healthy_ingestion_and_low_usage_pass(self):
        assert evaluate(summary(), usage()) == []

    def test_any_own_failure_fails(self):
        problems = evaluate(summary(own_errors=1), usage())
        assert len(problems) == 1
        assert "could not save" in problems[0]

    def test_own_failures_say_when_and_why(self):
        data = summary(own_errors=2) | {
            "ownFailures": [
                {"atMs": 1_796_498_782_000, "reason": "save_timeout"},
                {"atMs": 1_796_498_842_000, "reason": "read_failed"},
            ]
        }
        problems = evaluate(data, usage())
        assert len(problems) == 1
        assert "2026-12-05 19:26:22 UTC save_timeout, 2026-12-05 19:27:22 UTC read_failed" in problems[0]

    def test_up_to_one_percent_missing_is_tolerated(self):
        assert evaluate(summary(expected=4321, done=4278), usage()) == []  # 43 missing, 0.995 %

    def test_more_than_one_percent_missing_fails(self):
        problems = evaluate(summary(expected=4321, done=4270), usage())
        assert any("missing" in p for p in problems)

    def test_renfe_failures_alone_do_not_fail(self):
        assert evaluate(summary(renfe_errors=900), usage()) == []

    def test_no_attempts_at_all_fails(self):
        problems = evaluate(summary(expected=0, done=0), usage())
        assert any("no attempts" in p for p in problems)

    @pytest.mark.parametrize(
        "field, value, name",
        [
            ("requests", 80_001, "Worker requests"),
            ("rows_read", 4_000_001, "D1 rows read"),
            ("rows_written", 80_001, "D1 rows written"),
            ("cpu_p50_us", 8_001.0, "median CPU per invocation"),
        ],
    )
    def test_usage_above_80_percent_of_a_free_limit_fails(self, field, value, name):
        problems = evaluate(summary(), usage(**{field: value}))
        assert len(problems) == 1
        assert name in problems[0]

    def test_usage_at_exactly_80_percent_passes(self):
        at_limit = usage(
            requests=int(LIMITS["requests"] * 0.8),
            rows_read=int(LIMITS["rows_read"] * 0.8),
            rows_written=int(LIMITS["rows_written"] * 0.8),
            cpu_p50_us=LIMITS["cpu_us"] * 0.8,
        )
        assert evaluate(summary(), at_limit) == []

    def test_cpu_peaks_above_the_limit_alone_do_not_fail(self):
        # Measured on 11/11/2026: median ~6 ms, peaks up to ~13 ms, none stopped.
        assert evaluate(summary(), usage(cpu_p99_us=13_000.0)) == []

    def test_any_invocation_stopped_by_cloudflare_fails(self):
        problems = evaluate(summary(), usage(stopped=1))
        assert len(problems) == 1
        assert "stopped" in problems[0]

    def test_any_invocation_that_threw_fails(self):
        problems = evaluate(summary(), usage(crashed=2))
        assert len(problems) == 1
        assert "threw" in problems[0]

    def test_unknown_cpu_is_not_a_failure(self):
        assert evaluate(summary(), usage(cpu_p50_us=None, cpu_p99_us=None)) == []

    def test_reports_every_problem_at_once(self):
        problems = evaluate(summary(own_errors=2, done=4000), usage(requests=99_000, stopped=1))
        assert len(problems) == 4


class TestUsageWindow:
    def test_is_the_whole_previous_utc_day(self):
        assert usage_window(date(2026, 11, 12)) == ("2026-11-11T00:00:00Z", "2026-11-12T00:00:00Z")

    def test_crosses_month_and_year(self):
        assert usage_window(date(2027, 1, 1)) == ("2026-12-31T00:00:00Z", "2027-01-01T00:00:00Z")


class TestParseUsage:
    def response(self, workers, d1):
        return {"data": {"viewer": {"accounts": [{"workers": workers, "d1": d1}]}}, "errors": None}

    @staticmethod
    def group(script, status, requests, p50, p99):
        return {
            "dimensions": {"scriptName": script, "status": status},
            "sum": {"requests": requests},
            "quantiles": {"cpuTimeP50": p50, "cpuTimeP99": p99},
        }

    def test_adds_up_every_worker_and_database_of_the_account(self):
        # Cloudflare does not always name the Worker, so the worst CPU of any of them counts.
        body = self.response(
            workers=[
                self.group("__unknown__", "success", 2880, 5850.0, 11380.0),
                self.group("maqueta-ingest", "success", 1440, 5976.0, 11335.0),
                self.group("mapa", "success", 600, 900.0, 2100.0),
                self.group("mapa", "clientDisconnected", 4, 800.0, 900.0),
            ],
            d1=[
                {"sum": {"rowsRead": 30_000, "rowsWritten": 20_000}},
                {"sum": {"rowsRead": 5_000, "rowsWritten": 1_000}},
            ],
        )
        assert parse_usage(body) == Usage(
            requests=4924,
            rows_read=35_000,
            rows_written=21_000,
            cpu_p50_us=5976.0,
            cpu_p99_us=11380.0,
            stopped=0,
            crashed=0,
        )

    def test_counts_invocations_stopped_by_cloudflare_or_that_threw(self):
        body = self.response(
            workers=[
                self.group("__unknown__", "success", 4300, 6000.0, 9000.0),
                self.group("__unknown__", "exceededCpu", 3, 12000.0, 14000.0),
                self.group("maqueta-ingest", "exceededResources", 1, 9000.0, 9000.0),
                self.group("maqueta-ingest-20", "scriptThrewException", 2, 100.0, 100.0),
            ],
            d1=[],
        )
        result = parse_usage(body)
        assert (result.stopped, result.crashed) == (4, 2)

    def test_empty_day_gives_zeros_and_unknown_cpu(self):
        assert parse_usage(self.response([], [])) == Usage(0, 0, 0, None, None, 0, 0)

    def test_api_errors_raise(self):
        with pytest.raises(RuntimeError, match="not authorized"):
            parse_usage({"data": None, "errors": [{"message": "not authorized"}]})
