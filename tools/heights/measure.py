"""Height of each footprint from the LiDAR grids, and which footprints to keep.

All geometry here is in metres (EPSG:25830). Rules, as validated on the M-30 test:
- height = p90 of the roof cells inside the footprint - median ground within 40 m;
  h_max uses the highest roof cell instead, for spires and antennas.
- With fewer than 8 roof cells, or a height under 1.5 m, the OSM `height` tag (or
  levels x 3 m) is used and marked as "osm"; without it the footprint is dropped.
- Building parts replace their building when they cover at least half of it; the
  uncovered rest (often a tower nobody drew as a part) is measured on its own.
- A stadium area is used only when less than 30 % of it holds mapped buildings.
- LiDAR only sees the highest roof, so each shape is measured on the area that no smaller
  shape drawn on top of it covers (a podium around its tower, a building around its
  parts). If too little of it is left, the OSM height is used, as above.
- A rest piece that cannot be measured is dropped: the OSM height of its building is
  usually the tower's, and would invent a block.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import shapely
from pyproj import Transformer

from lidar_grids import Grids
from osm_footprints import osm_height, osm_min_height

MIN_CELLS = 8
MIN_HEIGHT_M = 1.5
GROUND_WINDOW_M = 40.0
ROOF_PERCENTILE = 90
PARTS_COVER = 0.5
REST_MIN_AREA_M2 = 30.0
REST_GAP_M = 0.5  # tolerance between a building and its parts, so slivers along shared edges go away
STADIUM_MAX_BUILT = 0.3
ON_TOP_INSIDE = 0.5  # a shape is on top of another when at least half of it lies inside it

_FWD = Transformer.from_crs(4326, 25830, always_xy=True)
_BACK = Transformer.from_crs(25830, 4326, always_xy=True)


def to_utm(geom):
    return shapely.transform(geom, lambda c: np.column_stack(_FWD.transform(c[:, 0], c[:, 1])))


def to_lonlat(geom):
    return shapely.transform(geom, lambda c: np.column_stack(_BACK.transform(c[:, 0], c[:, 1])))


@dataclass
class Lidar:
    h: float      # p90 of the roof above the ground
    h_max: float  # highest roof cell above the ground
    cells: int


def lidar_height(poly, grids: Grids, min_cells: int = MIN_CELLS, window_m: float = GROUND_WINDOW_M) -> Lidar | None:
    """Roof cells whose centre falls inside the footprint, against the ground around it."""
    if poly.is_empty:
        return None  # nothing left to measure once the shapes on top are removed
    minx, miny, maxx, maxy = poly.bounds
    res = grids.roof_res
    r0, r1 = int(np.floor((grids.y1 - maxy) / res)), int(np.floor((grids.y1 - miny) / res)) + 1
    c0, c1 = int(np.floor((minx - grids.x0) / res)), int(np.floor((maxx - grids.x0) / res)) + 1
    if r0 < 0 or c0 < 0 or r1 > grids.roof.shape[0] or c1 > grids.roof.shape[1]:
        return None  # outside the area the tiles cover
    roof = np.asarray(grids.roof[r0:r1, c0:c1])
    cy = grids.y1 - (np.arange(r0, r1) + 0.5) * res
    cx = grids.x0 + (np.arange(c0, c1) + 0.5) * res
    gx, gy = np.meshgrid(cx, cy)
    inside = shapely.contains_xy(poly, gx, gy) & ~np.isnan(roof)
    cells = int(inside.sum())
    if cells < min_cells:
        return None
    g = grids.ground_res
    g0 = max(int(np.floor((grids.y1 - maxy - window_m) / g)), 0)
    g1 = int(np.floor((grids.y1 - miny + window_m) / g)) + 1
    h0 = max(int(np.floor((minx - window_m - grids.x0) / g)), 0)
    h1 = int(np.floor((maxx + window_m - grids.x0) / g)) + 1
    ground = np.asarray(grids.ground[g0:g1, h0:h1])
    if ground.size == 0 or np.isnan(ground).all():
        return None
    base = float(np.nanmedian(ground))
    values = roof[inside]
    return Lidar(float(np.percentile(values, ROOF_PERCENTILE)) - base, float(values.max()) - base, cells)


def footprint_height(poly, tags: dict, kind: str, grids: Grids, visible=None) -> dict | None:
    """Properties of one footprint, or None when it has no usable height.

    `visible` is the part of the footprint to measure (see `visible_areas`); the whole
    footprint by default.
    """
    measured = lidar_height(poly if visible is None else visible, grids)
    min_h = osm_min_height(tags) if kind == "part" else 0.0
    # A measurement at or below the part's own underside is not of this part: in
    # a leaning tower drawn floor by floor, LiDAR sees lower floors through the
    # thin visible strip of each one. OSM's height is used then (RF-6).
    if measured is not None and measured.h >= MIN_HEIGHT_M and measured.h > min_h:
        h, h_max, source = measured.h, measured.h_max, "lidar"
    else:
        h, h_max, source = (None if kind == "rest" else osm_height(tags)), None, "osm"
        if h is None:
            return None
    if h <= min_h:
        return None  # a part whose top would be below its own underside
    return {"h": round(h, 1), "h_max": None if h_max is None else round(h_max, 1),
            "min_h": round(min_h, 1), "source": source}


def select_footprints(buildings: list, parts: list, stadiums: list) -> tuple[list, dict]:
    """Which shapes to measure, as (item, polygon, kind); each list holds (item, polygon) in metres.

    Returns the selection and how many buildings were replaced by parts, rest pieces
    kept and stadium areas used.
    """
    counts = {"replaced_by_parts": 0, "rest_pieces": 0, "stadiums_used": 0}
    chosen = []
    part_tree = shapely.STRtree([p for _, p in parts])
    for item, poly in buildings:
        hits = part_tree.query(poly, predicate="intersects")
        if len(hits):
            union = shapely.union_all([parts[i][1] for i in hits])
            if union.intersection(poly).area >= PARTS_COVER * poly.area:
                counts["replaced_by_parts"] += 1
                rest = poly.difference(union.buffer(REST_GAP_M))
                for piece in getattr(rest, "geoms", [rest]):
                    if piece.geom_type == "Polygon" and piece.area > REST_MIN_AREA_M2:
                        counts["rest_pieces"] += 1
                        chosen.append((item, piece, "rest"))
                continue
        chosen.append((item, poly, "building"))
    chosen.extend((item, poly, "part") for item, poly in parts)
    building_tree = shapely.STRtree([p for _, p in buildings])
    for item, poly in stadiums:
        hits = building_tree.query(poly, predicate="intersects")
        built = shapely.union_all([buildings[i][1] for i in hits]).intersection(poly).area if len(hits) else 0.0
        if built < STADIUM_MAX_BUILT * poly.area:
            counts["stadiums_used"] += 1
            chosen.append((item, poly, "stadium"))
    return chosen, counts


def visible_areas(shapes: list, bases: list | None = None, tops: list | None = None) -> tuple[list, int]:
    """For each polygon, its area minus the polygons drawn on top of it.

    B is on top of A when they overlap (at least half of the smaller one) and either
    - B is smaller and at least half of B lies inside A, such as a tower inside its podium
      (unless OSM puts B under A), or
    - OSM puts B above A: B's underside (`bases`) is at or over A's top (`tops`), as in
      towers drawn floor by floor.
    Neighbours that only share an edge do not count. Returns the areas (the polygon
    itself when nothing is on top) and how many had something removed.
    """
    bases = bases or [0.0] * len(shapes)
    tops = tops or [None] * len(shapes)
    tree = shapely.STRtree(shapes)
    areas, trimmed = [], 0
    for i, poly in enumerate(shapes):
        on_top = []
        for j in tree.query(poly, predicate="intersects"):
            if j == i:
                continue
            other = shapes[j]
            shared = other.intersection(poly).area
            below = tops[j] is not None and tops[j] <= bases[i]  # OSM puts the other one under this
            inside = other.area < poly.area and shared >= ON_TOP_INSIDE * other.area and not below
            stacked = (tops[i] is not None and bases[j] >= tops[i]
                       and shared >= ON_TOP_INSIDE * min(other.area, poly.area))
            if inside or stacked:
                on_top.append(other)
        if on_top:
            trimmed += 1
            areas.append(poly.difference(shapely.union_all(on_top).buffer(REST_GAP_M)))
        else:
            areas.append(poly)
    return areas, trimmed
