"""Distance from reported train positions to the reference track (GTFS shapes).

Coordinates are projected to a local plane in meters (equirectangular, centred
on Madrid). For the area of the Madrid Cercanías network (about ±1° around the
centre) the scale error is well under 1 %, i.e. under half a meter at the
50 m threshold that matters here.
"""

from __future__ import annotations

import math

import numpy as np
import polars as pl

EARTH_RADIUS_M = 6_371_008.8
METERS_PER_DEG_LAT = math.pi * EARTH_RADIUS_M / 180
MADRID_LAT, MADRID_LON = 40.4168, -3.7038

ON_TRACK_M = 50
STATION_RADIUS_M = 300
GROSS_ERROR_M = 2000
DEPOT_MIN_S = 600
DEPOT_SPREAD_M = 50


def project(lat, lon, lat0: float = MADRID_LAT, lon0: float = MADRID_LON):
    """Latitude/longitude in degrees to (x, y) meters on a plane centred at (lat0, lon0)."""
    lat = np.asarray(lat, dtype=float)
    lon = np.asarray(lon, dtype=float)
    x = (lon - lon0) * METERS_PER_DEG_LAT * math.cos(math.radians(lat0))
    y = (lat - lat0) * METERS_PER_DEG_LAT
    return x, y


def _point_segment_distance(px, py, segments):
    """Distances from each point (column vectors) to each segment (rows of x1, y1, x2, y2)."""
    x1, y1, x2, y2 = (segments[:, i][None, :] for i in range(4))
    dx, dy = x2 - x1, y2 - y1
    length2 = dx * dx + dy * dy
    with np.errstate(invalid="ignore", divide="ignore"):
        t = ((px - x1) * dx + (py - y1) * dy) / length2
    t = np.where(length2 > 0, np.clip(t, 0.0, 1.0), 0.0)
    return np.hypot(px - (x1 + t * dx), py - (y1 + t * dy))


class SegmentIndex:
    """Grid of segments for fast nearest-segment distance queries.

    A segment is registered in every cell its bounding box touches. For a point,
    the segments in its cell and the 8 around it contain every segment closer
    than one cell size, so any result up to `cell_m` is exact; beyond that the
    point is checked against all segments.
    """

    def __init__(self, segments: np.ndarray, cell_m: float = 500.0):
        self.segments = np.asarray(segments, dtype=float).reshape(-1, 4)
        self.cell = float(cell_m)
        self.grid: dict[tuple[int, int], list[int]] = {}
        for i, (x1, y1, x2, y2) in enumerate(self.segments):
            cx0, cx1 = sorted((math.floor(x1 / self.cell), math.floor(x2 / self.cell)))
            cy0, cy1 = sorted((math.floor(y1 / self.cell), math.floor(y2 / self.cell)))
            for cx in range(cx0, cx1 + 1):
                for cy in range(cy0, cy1 + 1):
                    self.grid.setdefault((cx, cy), []).append(i)

    def _brute_force(self, px, py, chunk: int = 256):
        out = np.empty(len(px))
        for start in range(0, len(px), chunk):
            sl = slice(start, start + chunk)
            d = _point_segment_distance(px[sl, None], py[sl, None], self.segments)
            out[sl] = d.min(axis=1)
        return out

    def distance(self, px: np.ndarray, py: np.ndarray) -> np.ndarray:
        px = np.asarray(px, dtype=float)
        py = np.asarray(py, dtype=float)
        result = np.full(len(px), np.inf)
        if len(px) == 0 or len(self.segments) == 0:
            return result
        cells = np.stack([np.floor(px / self.cell), np.floor(py / self.cell)], axis=1).astype(np.int64)
        unique_cells, inverse = np.unique(cells, axis=0, return_inverse=True)
        inverse = inverse.reshape(-1)
        for k, (cx, cy) in enumerate(unique_cells):
            candidates = {
                i
                for dx in (-1, 0, 1)
                for dy in (-1, 0, 1)
                for i in self.grid.get((int(cx) + dx, int(cy) + dy), ())
            }
            if not candidates:
                continue
            members = np.nonzero(inverse == k)[0]
            segs = self.segments[sorted(candidates)]
            d = _point_segment_distance(px[members, None], py[members, None], segs)
            result[members] = d.min(axis=1)
        far = result > self.cell
        if far.any():
            result[far] = self._brute_force(px[far], py[far])
        return result


def _shape_segments(shapes: pl.DataFrame) -> dict[str, np.ndarray]:
    ordered = (
        shapes.select(
            "shape_id",
            pl.col("shape_pt_lat").cast(pl.Float64),
            pl.col("shape_pt_lon").cast(pl.Float64),
            pl.col("shape_pt_sequence").cast(pl.Int64),
        )
        .sort("shape_id", "shape_pt_sequence")
    )
    segments = {}
    for (shape_id,), group in ordered.group_by("shape_id", maintain_order=True):
        x, y = project(group["shape_pt_lat"].to_numpy(), group["shape_pt_lon"].to_numpy())
        if len(x) >= 2:
            segments[shape_id] = np.column_stack([x[:-1], y[:-1], x[1:], y[1:]])
    return segments


def distances_to_track(
    positions: pl.DataFrame, shapes: pl.DataFrame, line_shapes: dict[str, list[str]]
) -> pl.DataFrame:
    """One row per (vehicle, vehicle timestamp) with distances to any shape and to its own line.

    `shapes` are the reference shapes (all of the network); `line_shapes` maps each
    line to its shape ids. `dist_own_m` is null when the line has no shape.
    """
    unique = (
        positions.drop_nulls(["lat", "lon"])
        .unique(["vehicle_id", "vehicle_ts"], keep="first", maintain_order=True)
    )
    segments = _shape_segments(shapes)
    x, y = project(unique["lat"].to_numpy(), unique["lon"].to_numpy())
    all_segments = np.vstack(list(segments.values())) if segments else np.empty((0, 4))
    dist_any = SegmentIndex(all_segments).distance(x, y)

    dist_own = np.full(len(x), np.nan)
    lines = unique["line"].to_numpy()
    for line, ids in line_shapes.items():
        own = [segments[s] for s in ids if s in segments]
        mask = lines == line
        if own and mask.any():
            dist_own[mask] = SegmentIndex(np.vstack(own)).distance(x[mask], y[mask])

    return unique.with_columns(
        pl.Series("dist_any_m", dist_any),
        pl.Series("dist_own_m", dist_own).fill_nan(None),
        pl.Series("x_m", x),
        pl.Series("y_m", y),
    )


def _depot_runs(df: pl.DataFrame) -> pl.Series:
    """True for off-track positions in a run of at least 10 min that barely moves."""
    runs = (
        df.with_row_index("_row")
        .sort("vehicle_id", "vehicle_ts")
        .with_columns(
            (pl.col("_off") != pl.col("_off").shift(1).over("vehicle_id"))
            .fill_null(True)
            .cum_sum()
            .over("vehicle_id")
            .alias("_run")
        )
    )
    stats = (
        runs.filter(pl.col("_off"))
        .group_by("vehicle_id", "_run")
        .agg(
            (pl.col("vehicle_ts").max() - pl.col("vehicle_ts").min()).alias("_duration"),
            (
                ((pl.col("x_m") - pl.col("x_m").mean()) ** 2 + (pl.col("y_m") - pl.col("y_m").mean()) ** 2)
                .sqrt()
                .max()
            ).alias("_spread"),
        )
        .with_columns(
            ((pl.col("_duration") >= DEPOT_MIN_S) & (pl.col("_spread") <= DEPOT_SPREAD_M)).alias("_depot")
        )
    )
    flagged = runs.join(stats.select("vehicle_id", "_run", "_depot"), on=["vehicle_id", "_run"], how="left")
    return flagged.sort("_row")["_depot"].fill_null(False)


def classify_positions(df: pl.DataFrame, stops: pl.DataFrame) -> pl.DataFrame:
    """Add `on_track` and a `category` explaining each position (see spec 001, RF-21 to RF-23)."""
    stops = stops.select(
        "stop_id",
        pl.col("stop_lat").cast(pl.Float64),
        pl.col("stop_lon").cast(pl.Float64),
    )
    with_stop = df.join(stops, on="stop_id", how="left", maintain_order="left")
    sx, sy = project(
        with_stop["stop_lat"].fill_null(np.nan).to_numpy(),
        with_stop["stop_lon"].fill_null(np.nan).to_numpy(),
    )
    dist_stop = np.hypot(with_stop["x_m"].to_numpy() - sx, with_stop["y_m"].to_numpy() - sy)

    out = with_stop.with_columns(
        pl.Series("dist_stop_m", dist_stop).fill_nan(None),
        (pl.col("dist_any_m") <= ON_TRACK_M).alias("on_track"),
    ).with_columns((~pl.col("on_track")).alias("_off"))
    out = out.with_columns(_depot_runs(out).alias("_depot"))

    category = (
        pl.when(pl.col("dist_own_m").is_null()).then(pl.lit("no_line"))
        .when(pl.col("on_track") & (pl.col("dist_own_m") <= ON_TRACK_M)).then(pl.lit("on_track"))
        .when(pl.col("on_track")).then(pl.lit("on_other_line"))
        .when(pl.col("dist_any_m") > GROSS_ERROR_M).then(pl.lit("gross_error"))
        .when(pl.col("_depot")).then(pl.lit("probable_depot"))
        .when(pl.col("dist_stop_m") <= STATION_RADIUS_M).then(pl.lit("station"))
        .otherwise(pl.lit("unknown"))
    )
    return out.with_columns(category.alias("category")).drop("_off", "_depot", "stop_lat", "stop_lon")


def track_share(classified: pl.DataFrame) -> dict:
    """Share of positions on the track, excluding those without a line (and, separately, depots)."""
    counted = classified.filter(pl.col("category") != "no_line")
    without_depots = counted.filter(pl.col("category") != "probable_depot")

    def pct(frame: pl.DataFrame) -> float | None:
        return 100 * frame["on_track"].sum() / frame.height if frame.height else None

    return {
        "counted": counted.height,
        "on_track_pct": pct(counted),
        "on_track_pct_without_depots": pct(without_depots),
        "by_category": dict(classified.group_by("category").len().iter_rows()),
    }


# --- Renfe shapes against OpenStreetMap rails -----------------------------------


def osm_rail_segments(overpass: dict, include_service: bool = False) -> np.ndarray:
    """Projected segments of `railway=rail` ways from an Overpass `out geom` response.

    By default only running lines are kept (ways without a `service` tag); yards,
    sidings, spurs and crossovers are added with `include_service=True`.
    """
    parts = []
    for way in overpass.get("elements", []):
        tags = way.get("tags", {})
        if tags.get("railway") != "rail" or (tags.get("service") and not include_service):
            continue
        geometry = way.get("geometry") or []
        if len(geometry) < 2:
            continue
        x, y = project([p["lat"] for p in geometry], [p["lon"] for p in geometry])
        parts.append(np.column_stack([x[:-1], y[:-1], x[1:], y[1:]]))
    return np.vstack(parts) if parts else np.empty((0, 4))


def densify(segments: np.ndarray, step_m: float = 10.0) -> np.ndarray:
    """Points every `step_m` along consecutive segments, including both ends."""
    points = []
    for x1, y1, x2, y2 in segments:
        n = max(1, math.ceil(math.hypot(x2 - x1, y2 - y1) / step_m))
        t = np.arange(n) / n
        points.append(np.column_stack([x1 + t * (x2 - x1), y1 + t * (y2 - y1)]))
    if not points:
        return np.empty((0, 2))
    points.append(segments[-1:, 2:4])
    return np.vstack(points)


def shape_offsets(
    shapes: pl.DataFrame,
    line_shapes: dict[str, list[str]],
    rail_segments: np.ndarray,
    box: tuple[float, float, float, float],
    step_m: float = 10.0,
) -> pl.DataFrame:
    """Distance from points every `step_m` along each line's shapes to the nearest OSM rail.

    `box` is (south, west, north, east) in degrees; only shape points inside it are kept.
    """
    south, west, north, east = box
    (x_min, x_max), (y_min, y_max) = project([south, north], [west, east])
    segments = _shape_segments(shapes)
    index = SegmentIndex(rail_segments)
    frames = []
    for line, ids in line_shapes.items():
        for shape_id in ids:
            if shape_id not in segments:
                continue
            pts = densify(segments[shape_id], step_m)
            inside = (pts[:, 0] >= x_min) & (pts[:, 0] <= x_max) & (pts[:, 1] >= y_min) & (pts[:, 1] <= y_max)
            pts = pts[inside]
            if len(pts) == 0:
                continue
            frames.append(pl.DataFrame({
                "line": line,
                "shape_id": shape_id,
                "x_m": pts[:, 0],
                "y_m": pts[:, 1],
                "dist_m": index.distance(pts[:, 0], pts[:, 1]),
            }))
    if not frames:
        return pl.DataFrame(schema={"line": pl.Utf8, "shape_id": pl.Utf8, "x_m": pl.Float64,
                                    "y_m": pl.Float64, "dist_m": pl.Float64})
    return pl.concat(frames)
