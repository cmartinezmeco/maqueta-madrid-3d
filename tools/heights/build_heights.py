"""Heights of every OSM building inside an outline, from the LiDAR grids.

Writes a GeoJSON (lon/lat) with one feature per measured shape and, next to it, a
summary with the inputs (and their SHA-256), the library versions, the rules and the
counts. Same inputs and versions, same output byte for byte: features are sorted and
coordinates rounded.

Usage:
    python3 tools/heights/build_heights.py \\
        --osm data/osm/buildings-m30-AAAAMMDD.json \\
        --outline data/osm/m30-outline-AAAAMMDD.json \\
        --grid data/heights/grid \\
        --out data/heights/heights-m30.geojson
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

import shapely
from shapely.geometry import mapping, shape

import measure
from lidar_grids import load
from osm_footprints import element_polygons, footprint_kind, osm_height, osm_id, osm_min_height

PRECISION = 1e-7  # degrees, about 1 cm
KIND_ORDER = {"building": 0, "rest": 1, "part": 2, "stadium": 3}


def footprints_inside(elements: list[dict], outline) -> dict[str, list]:
    """Footprints (element, polygon in metres) by kind, keeping those whose inner point is inside."""
    groups = {"building": [], "part": [], "stadium": []}
    for element in elements:
        kind = footprint_kind(element.get("tags", {}))
        if kind is None:
            continue
        for poly in element_polygons(element):
            if outline.contains(poly.representative_point()):
                groups[kind].append((element, measure.to_utm(poly)))
    return groups


def build(elements: list[dict], outline, grids) -> tuple[list[dict], dict]:
    groups = footprints_inside(elements, outline)
    chosen, counts = measure.select_footprints(groups["building"], groups["part"], groups["stadium"])
    counts.update({f"{k}_footprints": len(v) for k, v in groups.items()})
    tags = [element.get("tags", {}) for element, _, _ in chosen]
    bases = [osm_min_height(t) if kind == "part" else 0.0 for t, (_, _, kind) in zip(tags, chosen)]
    tops = [osm_height(t) if kind == "part" else None for t, (_, _, kind) in zip(tags, chosen)]
    visible, counts["measured_around_shapes_on_top"] = measure.visible_areas(
        [poly for _, poly, _ in chosen], bases, tops)
    counts.update(lidar=0, osm=0, dropped=0)
    keyed = []
    for (element, poly, kind), area in zip(chosen, visible):
        props = measure.footprint_height(poly, element.get("tags", {}), kind, grids, area)
        geometry = shapely.set_precision(measure.to_lonlat(poly), PRECISION)
        if props is None or geometry.is_empty:
            counts["dropped"] += 1
            continue
        counts[props["source"]] += 1
        key = (osm_id(element), KIND_ORDER[kind], geometry.bounds, geometry.wkb)
        keyed.append((key, {"type": "Feature", "properties": {"osm_id": osm_id(element), "kind": kind, **props},
                            "geometry": mapping(geometry)}))
    keyed.sort(key=lambda pair: pair[0])
    features = [feature for _, feature in keyed]
    counts["features"] = len(features)
    return features, counts


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def versions() -> dict:
    """Library versions: the same inputs give the same bytes only with the same ones."""
    import numpy
    import pyproj

    return {"python": sys.version.split()[0], "numpy": numpy.__version__, "shapely": shapely.__version__,
            "pyproj": pyproj.__version__, "proj": pyproj.proj_version_str}


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--osm", type=Path, required=True)
    parser.add_argument("--outline", type=Path, required=True)
    parser.add_argument("--grid", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)

    started = time.monotonic()
    elements = json.loads(args.osm.read_text())["elements"]
    outline = shape(json.loads(args.outline.read_text())["geometry"])
    grid_meta = json.loads((args.grid / "grid.json").read_text())
    grid_files = {p.name: sha256(p) for p in sorted(args.grid.glob("*.npy"))}
    features, counts = build(elements, outline, load(args.grid))

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")))
    summary = {
        "inputs": {"osm": {"file": args.osm.name, "sha256": sha256(args.osm)},
                   "outline": {"file": args.outline.name, "sha256": sha256(args.outline)},
                   "lidar_tiles": grid_meta["tiles"], "grids": grid_files},
        "software": versions(),
        "rules": {"roof_percentile": measure.ROOF_PERCENTILE, "ground_window_m": measure.GROUND_WINDOW_M,
                  "min_cells": measure.MIN_CELLS, "min_height_m": measure.MIN_HEIGHT_M,
                  "parts_cover": measure.PARTS_COVER, "rest_min_area_m2": measure.REST_MIN_AREA_M2,
                  "stadium_max_built": measure.STADIUM_MAX_BUILT},
        "counts": counts,
    }
    args.out.with_suffix(".summary.json").write_text(json.dumps(summary, indent=1))
    print(json.dumps(counts), f"in {time.monotonic() - started:.0f} s")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
