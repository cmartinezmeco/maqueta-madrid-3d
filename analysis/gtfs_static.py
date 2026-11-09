"""Readers for the Renfe Cercanías static GTFS (routes, trips and shapes)."""

from __future__ import annotations

from typing import IO

import polars as pl

MADRID_PREFIX = "10"  # first two digits of route_id / trip_id for the Madrid area
RAIL_ROUTE_TYPE = "2"


def read_gtfs_table(source: str | IO[bytes]) -> pl.DataFrame:
    """Read a GTFS CSV as text columns, trimming the padding Renfe adds."""
    df = pl.read_csv(source, infer_schema=False)
    df = df.rename({name: name.strip() for name in df.columns})
    return df.with_columns(pl.all().str.strip_chars())


def madrid_routes(routes: pl.DataFrame) -> pl.DataFrame:
    """Rail routes of the Madrid Cercanías area."""
    return routes.filter(
        pl.col("route_id").str.starts_with(MADRID_PREFIX)
        & (pl.col("route_type") == RAIL_ROUTE_TYPE)
    )


def shape_coverage(
    routes: pl.DataFrame, trips: pl.DataFrame, shapes: pl.DataFrame
) -> pl.DataFrame:
    """Per Madrid line: trips, which shapes they use and whether those shapes exist."""
    lines = madrid_routes(routes).select("route_id", pl.col("route_short_name").alias("line"))
    points = shapes.group_by("shape_id").agg(pl.len().alias("points"))
    known = set(points["shape_id"].to_list())

    line_trips = (
        trips.join(lines, on="route_id")
        .with_columns(
            pl.when(pl.col("shape_id") == "").then(None).otherwise(pl.col("shape_id")).alias("shape_id")
        )
    )
    per_line = line_trips.group_by("line").agg(
        pl.len().alias("trips"),
        pl.col("shape_id").is_null().sum().alias("trips_without_shape"),
        pl.col("shape_id").drop_nulls().unique().sort().alias("shape_ids"),
    )
    used = (
        line_trips.select("line", "shape_id").drop_nulls().unique()
        .join(points, on="shape_id", how="left")
        .group_by("line")
        .agg(pl.col("points").fill_null(0).sum().alias("points"))
    )
    return (
        per_line.join(used, on="line", how="left")
        .with_columns(
            pl.col("points").fill_null(0),
            pl.col("shape_ids")
            .list.eval(pl.element().filter(~pl.element().is_in(list(known))))
            .alias("missing_shape_ids"),
        )
        .sort("line")
    )
