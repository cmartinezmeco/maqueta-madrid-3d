"""Building footprints from OpenStreetMap: Overpass download and polygon parsing.

The download keeps Overpass's raw answer (elements with their geometry) so the
heights can be rebuilt later from exactly the same input.
"""

from __future__ import annotations

import json
import os
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

import shapely
import shapely.ops
from shapely.geometry import Polygon

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
USER_AGENT = "maqueta-madrid-3d/0.1"
LEVEL_HEIGHT_M = 3.0
_NUMBER = re.compile(r"^\s*(\d+(?:[.,]\d+)?)\s*(m)?\s*$")


def parse_length(value) -> float | None:
    """Metres from an OSM length tag ("12", "12.5", "12,5", "12 m"); None if unclear.

    Values in other units or with several numbers ("40'", "12;15") are left out
    rather than guessed.
    """
    if value is None:
        return None
    match = _NUMBER.match(str(value))
    if not match:
        return None
    return float(match.group(1).replace(",", "."))


def osm_height(tags: dict) -> float | None:
    """Height from the `height` tag, or levels x 3 m; None if the footprint has neither."""
    height = parse_length(tags.get("height"))
    if height is not None:
        return height
    for key in ("building:levels", "building:part:levels"):
        levels = parse_length(tags.get(key))
        if levels is not None:
            return levels * LEVEL_HEIGHT_M
    return None


def osm_min_height(tags: dict) -> float:
    """Height of the underside of a part (`min_height`, or `building:min_level` x 3 m); 0 by default."""
    height = parse_length(tags.get("min_height"))
    if height is not None:
        return height
    level = parse_length(tags.get("building:min_level"))
    return level * LEVEL_HEIGHT_M if level is not None else 0.0


def footprint_kind(tags: dict) -> str | None:
    """'part', 'building' or 'stadium' for the footprints the heights use; None for the rest.

    Footprints mapped as underground are left out: LiDAR cannot see them and drawing
    them above ground would invent a volume.
    """
    if tags.get("location") == "underground":
        return None
    if tags.get("building:part", "no") != "no":
        return "part"
    if tags.get("building", "no") != "no":
        return "building"
    if tags.get("leisure") == "stadium":
        return "stadium"
    return None


def element_polygons(element: dict) -> list[Polygon]:
    """Polygons (lon, lat) of an Overpass way or multipolygon relation, courtyards removed."""
    if element["type"] == "way":
        points = [(g["lon"], g["lat"]) for g in element.get("geometry", [])]
        if len(points) < 4 or points[0] != points[-1]:
            return []
        return _valid_parts(Polygon(points))
    if element["type"] != "relation":
        return []
    outer, inner = _rings(element, "outer"), _rings(element, "inner")
    # Only polygons go into the set operations: make_valid may also return stray lines.
    holes = shapely.union_all([p for ring in inner for p in _valid_parts(ring)]) if inner else None
    polygons = []
    for ring in outer:
        for shape in _valid_parts(ring):
            polygons.extend(_valid_parts(shape.difference(holes)) if holes is not None else [shape])
    return sorted(polygons, key=lambda p: p.bounds)


def _rings(element: dict, role: str) -> list[Polygon]:
    lines = [
        shapely.LineString([(g["lon"], g["lat"]) for g in member["geometry"]])
        for member in element.get("members", [])
        if member.get("role") == role and member["type"] == "way" and len(member.get("geometry", [])) > 1
    ]
    if not lines:
        return []
    merged = shapely.ops.linemerge(lines)
    parts = merged.geoms if hasattr(merged, "geoms") else [merged]
    # Closed is enough: self-crossing rings are repaired later by make_valid.
    return [Polygon(line.coords) for line in parts if line.is_closed and len(line.coords) >= 4]


def _valid_parts(shape) -> list[Polygon]:
    if not shape.is_valid:
        shape = shapely.make_valid(shape)  # keeps every lobe of a self-crossing ring, unlike buffer(0)
    polygons, pending = [], [shape]
    while pending:  # make_valid may nest polygons inside collections; lines and points are dropped
        geom = pending.pop()
        if geom.geom_type == "Polygon":
            if not geom.is_empty:
                polygons.append(geom)
        elif hasattr(geom, "geoms"):
            pending.extend(geom.geoms)
    return sorted(polygons, key=lambda p: p.bounds)


def osm_id(element: dict) -> str:
    """OSM's own reference, such as 'way/123' or 'relation/45'."""
    return f"{element['type']}/{element['id']}"


def buildings_query(bbox: str) -> str:
    """Overpass query for buildings, building parts and stadium areas in a 'south,west,north,east' box."""
    return (
        "[out:json][timeout:180];("
        f'way["building"]({bbox});way["building:part"]({bbox});'
        f'relation["building"]["type"="multipolygon"]({bbox});'
        f'relation["building:part"]["type"="multipolygon"]({bbox});'
        f'way["leisure"="stadium"]({bbox});'
        ");out geom;"
    )


def split_bbox(south: float, west: float, north: float, east: float, n: int) -> list[str]:
    """The box cut into n x n pieces, as Overpass bbox strings."""
    boxes = []
    for i in range(n):
        for j in range(n):
            s, nn = south + (north - south) * i / n, south + (north - south) * (i + 1) / n
            w, e = west + (east - west) * j / n, west + (east - west) * (j + 1) / n
            boxes.append(f"{s:.5f},{w:.5f},{nn:.5f},{e:.5f}")
    return boxes


def check_answer(answer: dict) -> dict:
    """Overpass reports timeouts and memory errors inside a 200 answer, with the elements cut short."""
    remark = str(answer.get("remark", ""))
    if "error" in remark.lower():
        raise ValueError(f"incomplete answer: {remark}")
    if "elements" not in answer:
        raise ValueError("answer without elements")
    return answer


def overpass(query: str, tries: int = 6, wait_s: float = 20.0, opener=urllib.request.urlopen) -> dict:
    """Run a query, retrying with a growing wait; Overpass often answers 502/504 under load."""
    data = urllib.parse.urlencode({"data": query}).encode()
    last = None
    for attempt in range(1, tries + 1):
        try:
            request = urllib.request.Request(OVERPASS_URL, data=data, headers={"User-Agent": USER_AGENT})
            with opener(request, timeout=240) as response:
                return check_answer(json.load(response))
        except (OSError, ValueError) as exc:
            last = exc
            if attempt < tries:
                print(f"Overpass failed ({exc}); retry {attempt} of {tries - 1}", flush=True)
                time.sleep(wait_s * attempt)
    raise RuntimeError(f"Overpass did not answer after {tries} tries: {last}")


def fetch_buildings(bbox: tuple[float, float, float, float], out: Path, pieces: int = 3, **kwargs) -> int:
    """Download every footprint in the box (in pieces) into one file, written atomically."""
    elements = {}
    for box in split_bbox(*bbox, pieces):
        for element in overpass(buildings_query(box), **kwargs)["elements"]:
            elements[(element["type"], element["id"])] = element
        print(f"{box}: {len(elements)} elements so far", flush=True)
    ordered = [elements[k] for k in sorted(elements)]
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(out.suffix + ".part")
    tmp.write_text(json.dumps({"elements": ordered}))
    os.replace(tmp, out)
    return len(ordered)


def outline_bbox(outline_geojson: dict) -> tuple[float, float, float, float]:
    """(south, west, north, east) around an outline feature."""
    ring = outline_geojson["geometry"]["coordinates"][0]
    lons, lats = [p[0] for p in ring], [p[1] for p in ring]
    return min(lats), min(lons), max(lats), max(lons)


def main(argv: list[str]) -> int:
    if len(argv) == 3 and argv[0] == "fetch":
        bbox = outline_bbox(json.loads(Path(argv[1]).read_text()))
        print(f"{fetch_buildings(bbox, Path(argv[2]))} elements written to {argv[2]}")
        return 0
    print("Usage: python3 tools/heights/osm_footprints.py fetch <outline.json> <out.json>")
    return 2


if __name__ == "__main__":
    import sys

    sys.exit(main(sys.argv[1:]))
