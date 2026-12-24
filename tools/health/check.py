"""Daily health check of the published v1 (RF-3, RNF-1).

Reads the ingestion summary of the last 24 h from /api/health and the free
plan usage of the whole Cloudflare account for the previous UTC day, prints a
short report and exits with status 1 if something needs attention:

- any attempt that could not be saved (our own failure);
- more than 1 % of the expected attempts missing;
- any invocation stopped by Cloudflare for using too much CPU or memory, or
  that threw an error;
- Worker requests, D1 rows read or written, or the median CPU time per
  invocation of any Worker above 80 % of the free limit;
- a published schedule without today's service day (RNF-12). The Madrid
  trains in the feed that are not in the schedule are always reported.

Renfe's own failures and the CPU peaks are reported but do not fail the check:
on 11/11/2026 the ingestion measured ~6 ms of median CPU with occasional peaks
above 10 ms, none of them stopped (Cloudflare tolerates single peaks). What
matters is whether Cloudflare starts stopping invocations.

Usage (standard library only):
    CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
    python3 tools/health/check.py --site https://mapa.maquetamadrid3d.workers.dev
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from schedule_check import madrid_trip_ids, positions_from_snapshot, schedule_problems, unmatched

# Free plan limits (Workers and D1, November 2026).
LIMITS = {
    "requests": 100_000,  # Worker requests per day, whole account
    "rows_read": 5_000_000,  # D1 rows read per day
    "rows_written": 100_000,  # D1 rows written per day
    "cpu_us": 10_000,  # CPU time per invocation, microseconds
}
WARN_SHARE = 0.8
MAX_MISSING_SHARE = 0.01

# workers.dev runs a browser check that may block default script agents.
USER_AGENT = "maqueta-madrid-3d-health/1.0"
GRAPHQL_URL = "https://api.cloudflare.com/client/v4/graphql"
TIMEOUT_S = 30

USAGE_QUERY = """
query Usage($account: string!, $start: Time!, $end: Time!, $startDate: Date!, $endDate: Date!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      workers: workersInvocationsAdaptive(
        limit: 100
        filter: { datetime_geq: $start, datetime_lt: $end }
      ) {
        dimensions { scriptName status }
        sum { requests }
        quantiles { cpuTimeP50 cpuTimeP99 }
      }
      d1: d1AnalyticsAdaptiveGroups(
        limit: 100
        filter: { date_geq: $startDate, date_lt: $endDate }
      ) {
        sum { rowsRead rowsWritten }
      }
    }
  }
}
"""


@dataclass(frozen=True)
class Usage:
    requests: int
    rows_read: int
    rows_written: int
    # Worst median and p99 CPU time of any Worker of the account, microseconds.
    cpu_p50_us: float | None
    cpu_p99_us: float | None
    # Invocations stopped by Cloudflare (CPU or memory) and invocations that threw.
    stopped: int
    crashed: int


STOPPED_STATUSES = {"exceededCpu", "exceededResources"}
CRASHED_STATUSES = {"scriptThrewException"}


def evaluate(summary: dict, usage: Usage) -> list[str]:
    """Return one line per problem; an empty list means healthy."""
    problems: list[str] = []
    expected, done = summary["expected"], summary["done"]
    if expected == 0:
        problems.append("Ingestion: no attempts at all in the last 24 h.")
    if summary["ownErrors"] > 0:
        problems.append(f"Ingestion: {summary['ownErrors']} attempts could not save to D1 (own failure){own_failures(summary)}.")
    missing = summary["missing"]
    if expected > 0 and missing / expected > MAX_MISSING_SHARE:
        problems.append(f"Ingestion: {missing} of {expected} expected attempts missing ({missing / expected:.1%}).")

    if usage.stopped > 0:
        problems.append(f"Workers: {usage.stopped} invocations stopped by Cloudflare for exceeding CPU or memory.")
    if usage.crashed > 0:
        problems.append(f"Workers: {usage.crashed} invocations threw an error.")

    checks = [
        ("Worker requests", usage.requests, LIMITS["requests"]),
        ("D1 rows read", usage.rows_read, LIMITS["rows_read"]),
        ("D1 rows written", usage.rows_written, LIMITS["rows_written"]),
    ]
    if usage.cpu_p50_us is not None:
        checks.append(("median CPU per invocation (µs)", usage.cpu_p50_us, LIMITS["cpu_us"]))
    for name, value, limit in checks:
        if value > limit * WARN_SHARE:
            problems.append(f"Free plan: {name} at {value:,.0f} of {limit:,} ({value / limit:.0%}).")
    return problems


def own_failures(summary: dict) -> str:
    """When and why each attempt failed. The log in D1 only lasts 8 days; this report lasts longer."""
    failures = summary.get("ownFailures") or []  # missing until the web Worker is deployed again
    if not failures:
        return ""
    return ": " + ", ".join(
        f"{datetime.fromtimestamp(f['atMs'] / 1000, timezone.utc):%Y-%m-%d %H:%M:%S} UTC {f['reason']}" for f in failures
    )


def usage_window(today: date) -> tuple[str, str]:
    """The previous UTC day, as [start, end) timestamps. Daily limits reset at 00:00 UTC."""
    start = today - timedelta(days=1)
    return f"{start.isoformat()}T00:00:00Z", f"{today.isoformat()}T00:00:00Z"


def parse_usage(body: dict) -> Usage:
    """Add up the whole account. Cloudflare does not always name the Worker in
    these statistics (`__unknown__`), and every Worker has the same CPU limit,
    so the worst CPU of any of them is the one checked, among the invocations
    that finished normally."""
    if body.get("errors"):
        raise RuntimeError("; ".join(error.get("message", "?") for error in body["errors"]))
    accounts = body["data"]["viewer"]["accounts"]
    if not accounts:
        raise RuntimeError("account not found or not readable with this token")
    account = accounts[0]
    requests = stopped = crashed = 0
    p50: float | None = None
    p99: float | None = None
    for group in account["workers"]:
        count = group["sum"]["requests"]
        status = group["dimensions"]["status"]
        requests += count
        if status in STOPPED_STATUSES:
            stopped += count
        elif status in CRASHED_STATUSES:
            crashed += count
        elif status == "success":
            p50 = _max(p50, group["quantiles"]["cpuTimeP50"])
            p99 = _max(p99, group["quantiles"]["cpuTimeP99"])
    rows_read = sum(group["sum"]["rowsRead"] for group in account["d1"])
    rows_written = sum(group["sum"]["rowsWritten"] for group in account["d1"])
    return Usage(
        requests=requests,
        rows_read=rows_read,
        rows_written=rows_written,
        cpu_p50_us=p50,
        cpu_p99_us=p99,
        stopped=stopped,
        crashed=crashed,
    )


def _max(current: float | None, value: float) -> float:
    return value if current is None else max(current, value)


def fetch_bytes(request: urllib.request.Request) -> bytes:
    request.add_header("User-Agent", USER_AGENT)
    with urllib.request.urlopen(request, timeout=TIMEOUT_S) as response:
        return response.read()


def fetch_json(request: urllib.request.Request) -> dict:
    return json.loads(fetch_bytes(request))


def check_schedule(site: str, today_madrid: date) -> tuple[str, list[str]]:
    """Report line and problems for the published schedule."""
    base = site.rstrip("/")
    try:
        index = fetch_json(urllib.request.Request(f"{base}/schedule/index.json"))
    except (urllib.error.URLError, json.JSONDecodeError):
        index = None
    problems = schedule_problems(index, today_madrid)
    if index is None:
        return "Schedule: not published.", problems
    dates = [day["date"] for day in index["days"]]
    wanted = [d for d in ((today_madrid - timedelta(days=1)).isoformat(), today_madrid.isoformat()) if d in dates]
    scheduled: set[str] = set()
    for day in wanted:
        scheduled.update(trip["id"] for trip in fetch_json(urllib.request.Request(f"{base}/schedule/{day}.json"))["trips"])
    positions = positions_from_snapshot(fetch_bytes(urllib.request.Request(f"{base}/api/snapshot")))
    in_feed = madrid_trip_ids(positions) if positions else []
    missing = unmatched(in_feed, scheduled)
    line = (
        f"Schedule: {len(dates)} days, {min(dates)} to {max(dates)}; "
        f"{len(missing)} of {len(in_feed)} Madrid trains in the feed are not in it."
    )
    return line, problems


def fetch_summary(site: str) -> dict:
    return fetch_json(urllib.request.Request(site.rstrip("/") + "/api/health"))


def fetch_usage(token: str, account: str, today: date) -> Usage:
    start, end = usage_window(today)
    variables = {"account": account, "start": start, "end": end, "startDate": start[:10], "endDate": end[:10]}
    request = urllib.request.Request(
        GRAPHQL_URL,
        data=json.dumps({"query": USAGE_QUERY, "variables": variables}).encode(),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
    )
    return parse_usage(fetch_json(request))


def report(summary: dict, usage: Usage, today: date) -> str:
    renfe = {feed: counts["renfe_error"] for feed, counts in summary["byFeed"].items()}

    def ms(us: float | None) -> str:
        return "unknown" if us is None else f"{us / 1000:.1f} ms"

    return "\n".join(
        [
            f"Ingestion, last 24 h: {summary['done']} of {summary['expected']} attempts "
            f"({summary['missing']} missing, {summary['ownErrors']} own failures).",
            f"Renfe failures per feed: {renfe}.",
            f"Usage on {usage_window(today)[0][:10]} (whole account): {usage.requests:,} Worker requests, "
            f"{usage.rows_read:,} D1 rows read, {usage.rows_written:,} D1 rows written, "
            f"CPU per invocation: median {ms(usage.cpu_p50_us)}, p99 {ms(usage.cpu_p99_us)}, "
            f"{usage.stopped} stopped, {usage.crashed} threw.",
        ]
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--site", required=True, help="base address of the published site")
    args = parser.parse_args(argv)
    token = os.environ.get("CLOUDFLARE_API_TOKEN")
    account = os.environ.get("CLOUDFLARE_ACCOUNT_ID")
    if not token or not account:
        print("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set.", file=sys.stderr)
        return 2

    today = datetime.now(timezone.utc).date()
    summary = fetch_summary(args.site)
    usage = fetch_usage(token, account, today)
    schedule_line, schedule_issues = check_schedule(args.site, datetime.now(ZoneInfo("Europe/Madrid")).date())
    print(report(summary, usage, today))
    print(schedule_line)
    problems = evaluate(summary, usage) + schedule_issues
    for problem in problems:
        print(f"PROBLEM: {problem}")
    if not problems:
        print("All good.")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
