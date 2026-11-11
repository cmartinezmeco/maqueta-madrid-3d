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


def usage(requests=1_500, rows_read=40_000, rows_written=35_000, cpu_p99_us=3_000.0):
    return Usage(requests=requests, rows_read=rows_read, rows_written=rows_written, cpu_p99_us=cpu_p99_us)


class TestEvaluate:
    def test_healthy_ingestion_and_low_usage_pass(self):
        assert evaluate(summary(), usage()) == []

    def test_any_own_failure_fails(self):
        problems = evaluate(summary(own_errors=1), usage())
        assert len(problems) == 1
        assert "could not save" in problems[0]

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
            ("cpu_p99_us", 8_001.0, "CPU per invocation"),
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
            cpu_p99_us=LIMITS["cpu_us"] * 0.8,
        )
        assert evaluate(summary(), at_limit) == []

    def test_unknown_cpu_is_not_a_failure(self):
        assert evaluate(summary(), usage(cpu_p99_us=None)) == []

    def test_reports_every_problem_at_once(self):
        problems = evaluate(summary(own_errors=2, done=4000), usage(requests=99_000))
        assert len(problems) == 3


class TestUsageWindow:
    def test_is_the_whole_previous_utc_day(self):
        assert usage_window(date(2026, 11, 12)) == ("2026-11-11T00:00:00Z", "2026-11-12T00:00:00Z")

    def test_crosses_month_and_year(self):
        assert usage_window(date(2027, 1, 1)) == ("2026-12-31T00:00:00Z", "2027-01-01T00:00:00Z")


class TestParseUsage:
    def response(self, workers, d1):
        return {"data": {"viewer": {"accounts": [{"workers": workers, "d1": d1}]}}, "errors": None}

    def test_adds_up_every_worker_and_database_of_the_account(self):
        # Cloudflare does not always name the Worker, so the worst CPU of any of them counts.
        body = self.response(
            workers=[
                {"dimensions": {"scriptName": "__unknown__"}, "sum": {"requests": 4320}, "quantiles": {"cpuTimeP99": 6900.5}},
                {"dimensions": {"scriptName": "mapa"}, "sum": {"requests": 600}, "quantiles": {"cpuTimeP99": 1200.0}},
            ],
            d1=[
                {"sum": {"rowsRead": 30_000, "rowsWritten": 20_000}},
                {"sum": {"rowsRead": 5_000, "rowsWritten": 1_000}},
            ],
        )
        assert parse_usage(body) == Usage(requests=4920, rows_read=35_000, rows_written=21_000, cpu_p99_us=6900.5)

    def test_empty_day_gives_zeros_and_unknown_cpu(self):
        assert parse_usage(self.response([], [])) == Usage(0, 0, 0, None)

    def test_api_errors_raise(self):
        with pytest.raises(RuntimeError, match="not authorized"):
            parse_usage({"data": None, "errors": [{"message": "not authorized"}]})
