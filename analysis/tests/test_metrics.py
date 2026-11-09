import json
from datetime import datetime, timezone

import polars as pl
import pytest

from analysis.metrics import (
    capture_gaps,
    feed_gaps,
    load_log,
    odd_timestamps,
    publication_intervals,
    time_band,
    vehicle_absences,
    vehicle_staleness,
    with_band,
)


def utc(*args) -> datetime:
    return datetime(*args, tzinfo=timezone.utc)


def ts(*args) -> int:
    return int(utc(*args).timestamp())


# --- load_log -------------------------------------------------------------


def test_load_log_splits_attempts_and_events_and_skips_corrupt_lines(tmp_path):
    path = tmp_path / "log.jsonl"
    lines = [
        json.dumps({"event": "start", "at": "2026-11-09T08:00:00Z", "interval_s": 15}),
        json.dumps({"feed": "alerts", "started_at": "2026-11-09T08:00:00Z", "result": "ok",
                    "status": 200, "bytes": 10, "header_ts": 1, "changed": True,
                    "path": "a.pb", "duration_ms": 50.0, "sha256": "x", "error": None}),
        '{"feed": "alerts", "started_at": "2026-11-09T08:00:15Z", "resu',
        json.dumps({"feed": "alerts", "started_at": "2026-11-09T08:00:30Z", "result": "network_error",
                    "status": None, "bytes": 0, "header_ts": None, "changed": None,
                    "path": None, "duration_ms": 10000.0, "sha256": None, "error": "timed out"}),
        json.dumps({"event": "stop", "at": "2026-11-09T08:01:00Z", "reason": "SIGINT"}),
    ]
    path.write_text("\n".join(lines) + "\n")

    attempts, events = load_log(path)
    assert attempts.height == 2
    assert attempts["result"].to_list() == ["ok", "network_error"]
    assert attempts["started_at"].dtype == pl.Datetime("us", "UTC")
    assert events["event"].to_list() == ["start", "stop"]


# --- time bands -------------------------------------------------------------


@pytest.mark.parametrize(
    "when, band",
    [
        (utc(2026, 11, 9, 6, 30), "peak"),  # Monday 07:30 Madrid (CET)
        (utc(2026, 11, 9, 8, 29), "peak"),  # 09:29
        (utc(2026, 11, 9, 8, 30), "offpeak"),  # 09:30
        (utc(2026, 11, 9, 16, 0), "peak"),  # 17:00
        (utc(2026, 11, 9, 19, 0), "offpeak"),  # 20:00
        (utc(2026, 11, 9, 23, 30), "night"),  # Tuesday 00:30
        (utc(2026, 11, 10, 4, 29), "night"),  # 05:29
        (utc(2026, 11, 10, 4, 30), "offpeak"),  # 05:30
        (utc(2026, 11, 8, 7, 30), "offpeak"),  # Sunday 08:30: no peak at weekends
        (utc(2026, 7, 6, 5, 30), "peak"),  # Monday 07:30 Madrid in summer time (CEST)
    ],
)
def test_time_band(when, band):
    assert time_band(when) == band


def test_with_band_matches_scalar_version():
    times = [utc(2026, 11, 9, 6, 30), utc(2026, 11, 9, 23, 30), utc(2026, 7, 6, 5, 30)]
    df = with_band(pl.DataFrame({"t": times}), "t")
    assert df["band"].to_list() == [time_band(t) for t in times]


def test_with_band_accepts_unix_seconds():
    df = with_band(pl.DataFrame({"t": [ts(2026, 11, 9, 6, 30)]}), "t")
    assert df["band"].to_list() == ["peak"]


# --- capture gaps ---------------------------------------------------------


def attempts_frame(rows):
    return pl.DataFrame(
        rows, schema={"feed": pl.Utf8, "started_at": pl.Datetime("us", "UTC"),
                      "result": pl.Utf8, "header_ts": pl.Int64},
        orient="row",
    )


def test_capture_gaps_finds_periods_without_attempts():
    rows = [("vehicle_positions", utc(2026, 11, 9, 8, 0, s), "ok", 0) for s in (0, 15, 30)]
    rows += [("vehicle_positions", utc(2026, 11, 9, 9, 0, 0), "ok", 0)]  # laptop asleep for ~1 h
    rows += [("alerts", utc(2026, 11, 9, 8, 30, 0), "ok", 0)]  # other feeds are ignored
    gaps = capture_gaps(attempts_frame(rows), interval_s=15)
    assert gaps.height == 1
    assert gaps["gap_start"][0] == utc(2026, 11, 9, 8, 0, 30)
    assert gaps["gap_end"][0] == utc(2026, 11, 9, 9, 0, 0)
    assert gaps["duration_s"][0] == 3570


def test_failed_attempts_are_not_capture_gaps():
    rows = [("vehicle_positions", utc(2026, 11, 9, 8, 0, s), r, None)
            for s, r in ((0, "ok"), (15, "network_error"), (30, "network_error"), (45, "ok"))]
    assert capture_gaps(attempts_frame(rows), interval_s=15).height == 0


# --- publication intervals and feed gaps ---------------------------------


def test_publication_intervals_use_source_timestamps_and_drop_repeats():
    base = ts(2026, 11, 9, 8, 0)
    rows = [
        ("vehicle_positions", utc(2026, 11, 9, 8, 0, 0), "ok", base),
        ("vehicle_positions", utc(2026, 11, 9, 8, 0, 15), "ok", base),  # not republished yet
        ("vehicle_positions", utc(2026, 11, 9, 8, 0, 30), "ok", base + 20),
        ("vehicle_positions", utc(2026, 11, 9, 8, 0, 45), "network_error", None),
        ("vehicle_positions", utc(2026, 11, 9, 8, 1, 0), "ok", base + 60),
    ]
    attempts = attempts_frame(rows)
    intervals = publication_intervals(attempts, capture_gaps(attempts, 15))
    assert intervals["interval_s"].to_list() == [20, 40]
    assert intervals["observed"].to_list() == [True, True]
    assert intervals["backwards"].to_list() == [False, False]


def test_intervals_spanning_a_capture_gap_are_not_observed():
    base = ts(2026, 11, 9, 8, 0)
    rows = [
        ("vehicle_positions", utc(2026, 11, 9, 8, 0, 0), "ok", base),
        ("vehicle_positions", utc(2026, 11, 9, 9, 0, 0), "ok", base + 3600),
    ]
    attempts = attempts_frame(rows)
    intervals = publication_intervals(attempts, capture_gaps(attempts, 15))
    assert intervals["observed"].to_list() == [False]


def test_timestamp_going_backwards_is_flagged():
    base = ts(2026, 11, 9, 8, 0)
    rows = [
        ("vehicle_positions", utc(2026, 11, 9, 8, 0, 0), "ok", base + 20),
        ("vehicle_positions", utc(2026, 11, 9, 8, 0, 15), "ok", base),
        ("vehicle_positions", utc(2026, 11, 9, 8, 0, 30), "ok", base + 40),
    ]
    attempts = attempts_frame(rows)
    intervals = publication_intervals(attempts, capture_gaps(attempts, 15))
    assert intervals["backwards"].to_list() == [True, False]


def intervals_frame(values, start, band="offpeak", in_service=True, observed=True):
    rows, t = [], start
    for v in values:
        rows.append({"feed": "vehicle_positions", "start_ts": t, "end_ts": t + v,
                     "interval_s": v, "observed": observed, "backwards": False,
                     "band": band, "in_service": in_service})
        t += v
    return pl.DataFrame(rows)


def test_feed_gap_is_more_than_twice_the_band_median():
    start = ts(2026, 11, 9, 11, 0)
    intervals = intervals_frame([20] * 20 + [41, 40], start)
    gaps = feed_gaps(intervals)
    assert gaps["interval_s"].to_list() == [41]


def test_frozen_feed_is_a_gap():
    start = ts(2026, 11, 9, 11, 0)
    intervals = intervals_frame([20] * 30 + [900], start)
    assert feed_gaps(intervals)["interval_s"].to_list() == [900]


def test_no_gaps_outside_service_or_when_not_observed():
    start = ts(2026, 11, 9, 1, 0)
    night = intervals_frame([20] * 10 + [600], start, band="night", in_service=False)
    unobserved = intervals_frame([20] * 10 + [600], start + 10_000, observed=False)
    assert feed_gaps(pl.concat([night, unobserved])).height == 0


def test_feed_gap_median_is_per_band():
    start = ts(2026, 11, 9, 6, 0)
    peak = intervals_frame([20] * 10 + [45], start, band="peak")
    offpeak = intervals_frame([30] * 10 + [45], start + 1000, band="offpeak")
    gaps = feed_gaps(pl.concat([peak, offpeak]))
    assert gaps["band"].to_list() == ["peak"]


# --- per-vehicle freshness -----------------------------------------------


def positions_frame(rows):
    return pl.DataFrame(
        rows, schema={"header_ts": pl.Int64, "vehicle_id": pl.Utf8, "vehicle_ts": pl.Int64},
        orient="row",
    )


def test_vehicle_staleness_episodes():
    base = ts(2026, 11, 9, 8, 0)
    rows = [(base + 20 * i, "A", base + 20 * i - 5) for i in range(5)]  # fresh
    # Vehicle B stops updating: same vehicle_ts while the header keeps moving.
    rows += [(base + 20 * i, "B", base) for i in range(0, 40)]
    rows += [(base + 20 * 40, "B", base + 20 * 40 - 3)]  # updates again
    episodes = vehicle_staleness(positions_frame(rows))
    assert episodes.height == 1
    row = episodes.row(0, named=True)
    assert row["vehicle_id"] == "B"
    assert row["max_age_s"] == 20 * 39
    assert row["level"] == "gone"  # more than 10 min


def test_staleness_between_three_and_ten_minutes_is_doubtful():
    base = ts(2026, 11, 9, 8, 0)
    rows = [(base + 20 * i, "C", base) for i in range(12)]  # up to 220 s old
    episodes = vehicle_staleness(positions_frame(rows))
    assert episodes["level"].to_list() == ["doubtful"]
    assert episodes["max_age_s"].to_list() == [220]


def test_vehicle_absences_ignore_end_of_service_and_capture_gaps():
    base = ts(2026, 11, 9, 8, 0)
    rows = [(base, "A", base), (base + 20, "A", base + 20)]
    rows += [(base + 20 + 400, "A", base + 420)]  # missing ~6.5 min, comes back
    rows += [(base + 20 + 400 + 3600, "A", base + 4020)]  # gone 1 h: end of service
    rows += [(base, "B", base), (base + 1500, "B", base + 1500)]  # absence overlaps a capture gap
    capture = pl.DataFrame({
        # Overlaps B's absence (base..base+1500) but not A's (base+20..base+420).
        "gap_start": [datetime.fromtimestamp(base + 600, timezone.utc)],
        "gap_end": [datetime.fromtimestamp(base + 1400, timezone.utc)],
        "duration_s": [800],
    })
    absences = vehicle_absences(positions_frame(rows), capture)
    assert absences["vehicle_id"].to_list() == ["A"]
    assert absences["duration_s"].to_list() == [400]
    assert absences["level"].to_list() == ["doubtful"]


# --- odd timestamps ----------------------------------------------------------


def test_odd_timestamps_future_and_too_old():
    base = ts(2026, 11, 9, 8, 0)
    rows = [
        (base, "ok", base - 5),
        (base, "future", base + 30),
        (base, "old", base - 601),
        (base, "limit", base - 600),
        (base, "missing", None),
    ]
    odd = odd_timestamps(positions_frame(rows))
    assert dict(zip(odd["vehicle_id"], odd["reason"])) == {
        "future": "future",
        "old": "too_old",
        "missing": "missing",
    }


# --- service hours and Madrid dropouts ---------------------------------------

from analysis.metrics import madrid_dropouts, union_seconds, with_in_service  # noqa: E402


@pytest.mark.parametrize(
    "when, expected",
    [
        (utc(2026, 11, 9, 4, 29), False),  # 05:29 Madrid
        (utc(2026, 11, 9, 4, 30), True),  # 05:30
        (utc(2026, 11, 9, 22, 0), True),  # 23:00
        (utc(2026, 11, 9, 23, 29), True),  # 00:29 next day: still the same service day
        (utc(2026, 11, 9, 23, 30), False),  # 00:30
        (utc(2026, 7, 6, 3, 30), True),  # 05:30 in summer time
    ],
)
def test_service_hours_are_fixed_by_the_clock(when, expected):
    df = with_in_service(pl.DataFrame({"t": [int(when.timestamp())]}), "t")
    assert df["in_service"].to_list() == [expected]


def snapshots_frame(start, counts, step=20):
    return pl.DataFrame({"header_ts": [start + step * i for i in range(len(counts))],
                         "madrid_count": counts})


NO_GAPS = pl.DataFrame(schema={"gap_start": pl.Datetime("us", "UTC"),
                               "gap_end": pl.Datetime("us", "UTC"), "duration_s": pl.Int64})


def test_madrid_dropout_like_the_one_seen_on_9_november():
    start = ts(2026, 11, 9, 8, 32, 30)  # 09:32:30 Madrid
    drops = madrid_dropouts(snapshots_frame(start, [70, 72, 0, 0, 71, 70]), NO_GAPS)
    assert drops.height == 1
    row = drops.row(0, named=True)
    assert row["start_ts"] == start + 40
    assert row["end_ts"] == start + 80
    assert row["duration_s"] == 40
    assert row["snapshots"] == 2
    assert row["closed"] is True
    assert row["observed"] is True


def test_empty_madrid_at_night_is_not_a_dropout():
    start = ts(2026, 11, 10, 1, 0)  # 02:00 Madrid
    assert madrid_dropouts(snapshots_frame(start, [0, 0, 0]), NO_GAPS).height == 0


def test_dropout_still_open_at_end_of_capture():
    start = ts(2026, 11, 9, 10, 0)
    drops = madrid_dropouts(snapshots_frame(start, [70, 0, 0]), NO_GAPS)
    assert drops["closed"].to_list() == [False]
    assert drops["duration_s"].to_list() == [20]


def test_dropout_spanning_a_capture_gap_is_not_observed():
    start = ts(2026, 11, 9, 10, 0)
    gaps = pl.DataFrame({
        "gap_start": [datetime.fromtimestamp(start + 25, timezone.utc)],
        "gap_end": [datetime.fromtimestamp(start + 35, timezone.utc)],
        "duration_s": [10],
    })
    drops = madrid_dropouts(snapshots_frame(start, [70, 0, 70]), gaps)
    assert drops["observed"].to_list() == [False]


def test_union_seconds_does_not_count_overlaps_twice():
    assert union_seconds([0, 5, 30], [10, 20, 40]) == 30
    assert union_seconds([], []) == 0


# --- real coordinate freshness -------------------------------------------------

from analysis.metrics import coordinate_change_intervals, position_change_staleness  # noqa: E402


def moving_frame(rows):
    return pl.DataFrame(rows, schema={"header_ts": pl.Int64, "vehicle_id": pl.Utf8, "vehicle_ts": pl.Int64,
                                      "lat": pl.Float64, "lon": pl.Float64, "status": pl.Utf8}, orient="row")


def test_train_whose_coordinates_keep_changing_is_fresh():
    base = ts(2026, 11, 9, 8, 0)
    rows = [(base + 20 * i, "A", base + 20 * i, 40.0 + i * 1e-4, -3.7, "IN_TRANSIT_TO") for i in range(30)]
    assert position_change_staleness(moving_frame(rows)).height == 0


def test_frozen_coordinates_while_moving_are_stale_even_if_vehicle_ts_is_fresh():
    base = ts(2026, 11, 9, 8, 0)
    rows = [(base + 20 * i, "A", base + 20 * i, 40.0, -3.7, "IN_TRANSIT_TO") for i in range(16)]  # 300 s
    rows += [(base + 20 * 16, "A", base + 20 * 16, 40.001, -3.7, "IN_TRANSIT_TO")]
    episodes = position_change_staleness(moving_frame(rows))
    assert episodes["max_age_s"].to_list() == [300]
    assert episodes["level"].to_list() == ["doubtful"]


def test_long_frozen_coordinates_are_gone_level():
    base = ts(2026, 11, 9, 8, 0)
    rows = [(base + 20 * i, "A", base + 20 * i, 40.0, -3.7, "INCOMING_AT") for i in range(37)]  # 720 s
    assert position_change_staleness(moving_frame(rows))["level"].to_list() == ["gone"]


def test_dwell_at_a_station_does_not_count():
    base = ts(2026, 11, 9, 8, 0)
    rows = [(base + 20 * i, "A", base + 20 * i, 40.0, -3.7, "STOPPED_AT") for i in range(30)]  # 10 min
    rows += [(base + 20 * (30 + i), "A", base + 20 * (30 + i), 40.0, -3.7, "IN_TRANSIT_TO") for i in range(3)]
    assert position_change_staleness(moving_frame(rows)).height == 0


def test_coordinate_change_intervals_for_moving_trains():
    base = ts(2026, 11, 9, 8, 0)
    coords = [40.0, 40.0, 40.1, 40.1, 40.1, 40.2]
    rows = [(base + 20 * i, "A", base + 20 * i, c, -3.7, "IN_TRANSIT_TO") for i, c in enumerate(coords)]
    assert coordinate_change_intervals(moving_frame(rows))["interval_s"].to_list() == [40, 60]
