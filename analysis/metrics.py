"""Feed quality metrics over the capture: gaps, publication intervals, freshness.

All timestamps are UTC. Times are converted to Europe/Madrid only to assign
time bands (spec 001, "Definiciones").
"""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import polars as pl

MADRID_TZ = "Europe/Madrid"
NIGHT_END = 5 * 60 + 30  # 05:30
PEAKS = ((7 * 60, 9 * 60 + 30), (17 * 60, 20 * 60))  # weekdays only
DOUBTFUL_S = 3 * 60
GONE_S = 10 * 60
END_OF_SERVICE_S = 30 * 60

ATTEMPT_SCHEMA = {
    "feed": pl.Utf8,
    "started_at": pl.Utf8,
    "duration_ms": pl.Float64,
    "result": pl.Utf8,
    "status": pl.Int64,
    "bytes": pl.Int64,
    "header_ts": pl.Int64,
    "sha256": pl.Utf8,
    "changed": pl.Boolean,
    "path": pl.Utf8,
    "error": pl.Utf8,
}
EVENT_SCHEMA = {"event": pl.Utf8, "at": pl.Utf8, "reason": pl.Utf8, "interval_s": pl.Float64}


def _parse_utc(column: str) -> pl.Expr:
    return (
        pl.col(column)
        .str.to_datetime("%Y-%m-%dT%H:%M:%SZ", time_unit="us")
        .dt.replace_time_zone("UTC")
    )


def load_log(path: Path) -> tuple[pl.DataFrame, pl.DataFrame]:
    """Read the capture log into (attempts, events), skipping unparseable lines."""
    attempts, events = [], []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            try:
                record = json.loads(line)
            except json.JSONDecodeError:
                continue
            if "feed" in record:
                attempts.append({k: record.get(k) for k in ATTEMPT_SCHEMA})
            elif "event" in record:
                events.append({k: record.get(k) for k in EVENT_SCHEMA})
    attempts_df = pl.DataFrame(attempts, schema=ATTEMPT_SCHEMA).with_columns(_parse_utc("started_at"))
    events_df = pl.DataFrame(events, schema=EVENT_SCHEMA).with_columns(_parse_utc("at"))
    return attempts_df, events_df


# --- time bands -------------------------------------------------------------


def time_band(when: datetime) -> str:
    """'night', 'peak' or 'offpeak' for an aware datetime, using Madrid local time."""
    local = when.astimezone(ZoneInfo(MADRID_TZ))
    minutes = local.hour * 60 + local.minute
    if minutes < NIGHT_END:
        return "night"
    if local.weekday() < 5 and any(start <= minutes < end for start, end in PEAKS):
        return "peak"
    return "offpeak"


def with_band(df: pl.DataFrame, column: str, out: str = "band") -> pl.DataFrame:
    """Add a time band column from a UTC datetime column or Unix seconds."""
    col = pl.col(column)
    dtype = df.schema[column]
    if dtype.is_integer():
        col = pl.from_epoch(col, time_unit="s").dt.replace_time_zone("UTC")
    elif getattr(dtype, "time_zone", None) is None:
        col = col.dt.replace_time_zone("UTC")
    local = col.dt.convert_time_zone(MADRID_TZ)
    minutes = local.dt.hour().cast(pl.Int32) * 60 + local.dt.minute().cast(pl.Int32)
    in_peak = pl.lit(False)
    for start, end in PEAKS:
        in_peak = in_peak | ((minutes >= start) & (minutes < end))
    band = (
        pl.when(minutes < NIGHT_END)
        .then(pl.lit("night"))
        .when((local.dt.weekday() <= 5) & in_peak)
        .then(pl.lit("peak"))
        .otherwise(pl.lit("offpeak"))
    )
    return df.with_columns(band.alias(out))


# --- capture gaps ---------------------------------------------------------


def capture_gaps(
    attempts: pl.DataFrame, interval_s: float, feed: str = "vehicle_positions"
) -> pl.DataFrame:
    """Periods with no download attempts at all (laptop off, asleep, script stopped)."""
    return (
        attempts.filter(pl.col("feed") == feed)
        .sort("started_at")
        .select(
            pl.col("started_at").alias("gap_start"),
            pl.col("started_at").shift(-1).alias("gap_end"),
        )
        .with_columns(
            (pl.col("gap_end") - pl.col("gap_start")).dt.total_seconds().alias("duration_s")
        )
        .filter(pl.col("duration_s") > 2 * interval_s)
    )


def _overlaps_any(starts: np.ndarray, ends: np.ndarray, gaps: pl.DataFrame) -> np.ndarray:
    if gaps.height == 0 or len(starts) == 0:
        return np.zeros(len(starts), dtype=bool)
    g_start = gaps["gap_start"].dt.epoch("s").to_numpy()
    g_end = gaps["gap_end"].dt.epoch("s").to_numpy()
    lo = np.minimum(starts, ends)[:, None]
    hi = np.maximum(starts, ends)[:, None]
    return ((g_start[None, :] < hi) & (g_end[None, :] > lo)).any(axis=1)


# --- publication intervals and feed gaps ---------------------------------


def publication_intervals(attempts: pl.DataFrame, gaps: pl.DataFrame) -> pl.DataFrame:
    """Time between consecutive source timestamps of each feed.

    Uses the order in which timestamps were first seen, so a timestamp going
    backwards shows up as a negative interval flagged as `backwards`.
    Intervals that overlap a capture gap are marked `observed = False`.
    """
    frames = []
    for feed in attempts["feed"].unique(maintain_order=True).to_list():
        seen = (
            attempts.filter((pl.col("feed") == feed) & (pl.col("result") == "ok"))
            .filter(pl.col("header_ts").is_not_null())
            .sort("started_at")
            .select("header_ts")
            .unique(maintain_order=True)
        )
        frame = (
            seen.select(
                pl.lit(feed).alias("feed"),
                pl.col("header_ts").alias("start_ts"),
                pl.col("header_ts").shift(-1).alias("end_ts"),
            )
            .drop_nulls("end_ts")
            .with_columns((pl.col("end_ts") - pl.col("start_ts")).alias("interval_s"))
        )
        overlap = _overlaps_any(frame["start_ts"].to_numpy(), frame["end_ts"].to_numpy(), gaps)
        frames.append(
            frame.with_columns(
                pl.Series("observed", ~overlap),
                (pl.col("interval_s") < 0).alias("backwards"),
            )
        )
    if not frames:
        return pl.DataFrame(
            schema={"feed": pl.Utf8, "start_ts": pl.Int64, "end_ts": pl.Int64,
                    "interval_s": pl.Int64, "observed": pl.Boolean, "backwards": pl.Boolean}
        )
    return pl.concat(frames)


def feed_gaps(intervals: pl.DataFrame) -> pl.DataFrame:
    """Intervals longer than twice the median of their feed and band, in service only.

    Expects the columns of `publication_intervals` plus `band` and `in_service`.
    """
    valid = intervals.filter(pl.col("observed") & ~pl.col("backwards") & pl.col("in_service"))
    medians = valid.group_by("feed", "band").agg(pl.col("interval_s").median().alias("band_median_s"))
    return (
        valid.join(medians, on=["feed", "band"])
        .filter(pl.col("interval_s") > 2 * pl.col("band_median_s"))
        .sort("feed", "start_ts")
    )


# --- per-vehicle freshness -----------------------------------------------


def _level(column: str) -> pl.Expr:
    return pl.when(pl.col(column) > GONE_S).then(pl.lit("gone")).otherwise(pl.lit("doubtful"))


def vehicle_staleness(positions: pl.DataFrame) -> pl.DataFrame:
    """Runs of snapshots in which a vehicle's own timestamp is more than 3 min old."""
    aged = (
        positions.drop_nulls(["vehicle_ts", "header_ts", "vehicle_id"])
        .unique(["vehicle_id", "header_ts"], keep="first")
        .sort("vehicle_id", "header_ts")
        .with_columns((pl.col("header_ts") - pl.col("vehicle_ts")).alias("age_s"))
        .with_columns((pl.col("age_s") > DOUBTFUL_S).alias("stale"))
        .with_columns(
            (pl.col("stale") != pl.col("stale").shift(1).over("vehicle_id"))
            .fill_null(True)
            .cum_sum()
            .over("vehicle_id")
            .alias("run")
        )
    )
    return (
        aged.filter(pl.col("stale"))
        .group_by("vehicle_id", "run")
        .agg(
            pl.col("header_ts").min().alias("start_ts"),
            pl.col("header_ts").max().alias("end_ts"),
            pl.col("age_s").max().alias("max_age_s"),
        )
        .with_columns(_level("max_age_s").alias("level"))
        .drop("run")
        .sort("vehicle_id", "start_ts")
    )


def vehicle_absences(positions: pl.DataFrame, gaps: pl.DataFrame) -> pl.DataFrame:
    """Times a vehicle vanished from the feed for 3 to 30 min and came back.

    Longer absences are treated as the end of its service; absences that overlap
    a capture gap say nothing about the feed and are dropped.
    """
    seen = (
        positions.drop_nulls(["vehicle_id", "header_ts"])
        .select("vehicle_id", "header_ts")
        .unique()
        .sort("vehicle_id", "header_ts")
        .with_columns(pl.col("header_ts").shift(-1).over("vehicle_id").alias("back_ts"))
        .drop_nulls("back_ts")
        .with_columns((pl.col("back_ts") - pl.col("header_ts")).alias("duration_s"))
        .filter((pl.col("duration_s") > DOUBTFUL_S) & (pl.col("duration_s") <= END_OF_SERVICE_S))
        .rename({"header_ts": "last_seen_ts"})
    )
    overlap = _overlaps_any(seen["last_seen_ts"].to_numpy(), seen["back_ts"].to_numpy(), gaps)
    return (
        seen.filter(pl.Series(~overlap))
        .with_columns(_level("duration_s").alias("level"))
    )


# --- odd timestamps ----------------------------------------------------------


def odd_timestamps(positions: pl.DataFrame, max_age_s: int = GONE_S) -> pl.DataFrame:
    """Positions whose own timestamp is missing, in the future or older than 10 min."""
    age = pl.col("header_ts") - pl.col("vehicle_ts")
    reason = (
        pl.when(pl.col("vehicle_ts").is_null()).then(pl.lit("missing"))
        .when(pl.col("vehicle_ts") > pl.col("header_ts")).then(pl.lit("future"))
        .when(age > max_age_s).then(pl.lit("too_old"))
        .otherwise(None)
    )
    return positions.with_columns(reason.alias("reason")).filter(pl.col("reason").is_not_null())


# --- service hours and Madrid dropouts ---------------------------------------

SERVICE_START = 5 * 60 + 30  # 05:30
SERVICE_END = 30  # 00:30 of the next calendar day


def with_in_service(df: pl.DataFrame, column: str, out: str = "in_service") -> pl.DataFrame:
    """Flag rows inside the fixed service hours (05:30 to 00:30, Madrid time)."""
    col = pl.col(column)
    dtype = df.schema[column]
    if dtype.is_integer():
        col = pl.from_epoch(col, time_unit="s").dt.replace_time_zone("UTC")
    elif getattr(dtype, "time_zone", None) is None:
        col = col.dt.replace_time_zone("UTC")
    local = col.dt.convert_time_zone(MADRID_TZ)
    minutes = local.dt.hour().cast(pl.Int32) * 60 + local.dt.minute().cast(pl.Int32)
    return df.with_columns(((minutes >= SERVICE_START) | (minutes < SERVICE_END)).alias(out))


def madrid_dropouts(snapshots: pl.DataFrame, gaps: pl.DataFrame) -> pl.DataFrame:
    """Runs of position snapshots with no Madrid vehicle during service hours.

    `snapshots` has one row per distinct snapshot: `header_ts` and `madrid_count`.
    A dropout lasts from its first empty snapshot to the next snapshot after it;
    `closed` is False if the capture ended while it was still empty.
    """
    flagged = (
        with_in_service(snapshots.sort("header_ts"), "header_ts")
        .with_columns(
            ((pl.col("madrid_count") == 0) & pl.col("in_service")).alias("empty"),
            pl.col("header_ts").shift(-1).alias("next_ts"),
        )
        .with_columns((pl.col("empty") != pl.col("empty").shift(1)).fill_null(True).cum_sum().alias("run"))
    )
    runs = (
        flagged.filter(pl.col("empty"))
        .group_by("run")
        .agg(
            pl.col("header_ts").min().alias("start_ts"),
            pl.col("header_ts").max().alias("last_empty_ts"),
            pl.col("next_ts").last().alias("next_ts"),
            pl.len().alias("snapshots"),
        )
        .with_columns(
            pl.col("next_ts").is_not_null().alias("closed"),
            pl.coalesce("next_ts", "last_empty_ts").alias("end_ts"),
        )
        .with_columns((pl.col("end_ts") - pl.col("start_ts")).alias("duration_s"))
        .sort("start_ts")
    )
    overlap = _overlaps_any(runs["start_ts"].to_numpy(), runs["end_ts"].to_numpy(), gaps)
    return runs.with_columns(pl.Series("observed", ~overlap)).select(
        "start_ts", "end_ts", "duration_s", "snapshots", "closed", "observed"
    )


def union_seconds(starts, ends) -> int:
    """Total length covered by a set of intervals, counting overlaps once."""
    total, current_start, current_end = 0, None, None
    for start, end in sorted(zip(starts, ends)):
        if current_end is None or start > current_end:
            if current_end is not None:
                total += current_end - current_start
            current_start, current_end = start, end
        else:
            current_end = max(current_end, end)
    if current_end is not None:
        total += current_end - current_start
    return int(total)


# --- real coordinate freshness -------------------------------------------------

STOPPED = "STOPPED_AT"


def _coordinate_changes(positions: pl.DataFrame) -> pl.DataFrame:
    return (
        positions.drop_nulls(["vehicle_id", "header_ts", "lat", "lon"])
        .unique(["vehicle_id", "header_ts"], keep="first")
        .sort("vehicle_id", "header_ts")
        .with_columns(
            (
                (pl.col("lat") != pl.col("lat").shift(1).over("vehicle_id"))
                | (pl.col("lon") != pl.col("lon").shift(1).over("vehicle_id"))
            )
            .fill_null(True)
            .alias("moved")
        )
    )


def coordinate_change_intervals(positions: pl.DataFrame) -> pl.DataFrame:
    """Seconds between real coordinate changes of trains that are not stopped at a station."""
    changes = _coordinate_changes(positions).filter(pl.col("moved"))
    return (
        changes.with_columns(
            (pl.col("header_ts") - pl.col("header_ts").shift(1).over("vehicle_id")).alias("interval_s")
        )
        .drop_nulls("interval_s")
        .filter(pl.col("status") != STOPPED)
        .select("vehicle_id", "header_ts", "status", "interval_s")
    )


def position_change_staleness(positions: pl.DataFrame) -> pl.DataFrame:
    """Runs where a moving train keeps the same coordinates for more than 3 min.

    The vehicle timestamp is renewed on every publication even when the position
    is not, so this measures how old the coordinates really are. Time stopped
    at a station resets the clock.
    """
    aged = (
        _coordinate_changes(positions)
        .with_columns(
            pl.when(pl.col("moved") | (pl.col("status") == STOPPED))
            .then(pl.col("header_ts"))
            .otherwise(None)
            .forward_fill()
            .over("vehicle_id")
            .alias("ref_ts")
        )
        .with_columns((pl.col("header_ts") - pl.col("ref_ts")).alias("age_s"))
        .with_columns(((pl.col("status") != STOPPED) & (pl.col("age_s") > DOUBTFUL_S)).alias("stale"))
        .with_columns(
            (pl.col("stale") != pl.col("stale").shift(1).over("vehicle_id"))
            .fill_null(True)
            .cum_sum()
            .over("vehicle_id")
            .alias("run")
        )
    )
    return (
        aged.filter(pl.col("stale"))
        .group_by("vehicle_id", "run")
        .agg(
            pl.col("header_ts").min().alias("start_ts"),
            pl.col("header_ts").max().alias("end_ts"),
            pl.col("age_s").max().alias("max_age_s"),
        )
        .with_columns(_level("max_age_s").alias("level"))
        .drop("run")
        .sort("vehicle_id", "start_ts")
    )
