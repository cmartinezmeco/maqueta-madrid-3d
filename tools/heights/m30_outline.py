"""Outline of the area inside the M-30, from the motorway's own ways in OpenStreetMap.

The ring road is cut into angular sectors around a centre; each sector keeps the
median distance of the road's points, and the radii are smoothed and joined into a
polygon. It follows the road closely without the detail of every slip road.

Usage:
    python3 tools/heights/m30_outline.py fetch data/osm/m30-ways-AAAAMMDD.json
    python3 tools/heights/m30_outline.py build data/osm/m30-ways-AAAAMMDD.json data/osm/m30-outline-AAAAMMDD.json
"""

from __future__ import annotations

import json
import math
import statistics
import sys
from pathlib import Path

from osm_footprints import overpass

CENTRE = (-3.6925, 40.4255)  # lon, lat; roughly the middle of the ring
SEARCH_BOX = "40.36,-3.75,40.49,-3.63"
SECTORS = 240


def ways_query(bbox: str = SEARCH_BOX) -> str:
    return f'[out:json][timeout:60];way["ref"="M-30"]["highway"~"motorway|trunk"]({bbox});out geom;'


def outline(points: list[tuple[float, float]], centre: tuple[float, float] = CENTRE,
            sectors: int = SECTORS) -> list[tuple[float, float]]:
    """Closed ring (lon, lat) through the median radius of the points in each sector."""
    cx, cy = centre
    k = math.cos(math.radians(cy))  # one degree of longitude is shorter than one of latitude
    radii: list[list[float]] = [[] for _ in range(sectors)]
    for x, y in points:
        dx, dy = (x - cx) * k, y - cy
        angle = math.atan2(dy, dx)
        radii[int((angle + math.pi) / (2 * math.pi) * sectors) % sectors].append(math.hypot(dx, dy))
    if not any(radii):
        raise ValueError("no points to build the outline from")
    r = [statistics.median(b) if b else None for b in radii]
    filled = [i for i in range(sectors) if r[i] is not None]
    for i in range(sectors):  # an empty sector takes the mean of the nearest filled one on each side
        if r[i] is None:
            before = max((j for j in filled if j < i), default=filled[-1])
            after = min((j for j in filled if j > i), default=filled[0])
            r[i] = (r[before] + r[after]) / 2
    smooth = [(r[i - 1] + 2 * r[i] + r[(i + 1) % sectors]) / 4 for i in range(sectors)]
    ring = []
    for i, radius in enumerate(smooth):
        angle = (i + 0.5) / sectors * 2 * math.pi - math.pi
        ring.append((round(cx + radius * math.cos(angle) / k, 6), round(cy + radius * math.sin(angle), 6)))
    ring.append(ring[0])
    return ring


def way_points(overpass_answer: dict) -> list[tuple[float, float]]:
    return [(g["lon"], g["lat"]) for e in overpass_answer["elements"] for g in e.get("geometry", [])]


def main(argv: list[str]) -> int:
    if len(argv) == 2 and argv[0] == "fetch":
        Path(argv[1]).write_text(json.dumps(overpass(ways_query())))
        return 0
    if len(argv) == 3 and argv[0] == "build":
        ring = outline(way_points(json.loads(Path(argv[1]).read_text())))
        feature = {"type": "Feature", "properties": {"source": Path(argv[1]).name},
                   "geometry": {"type": "Polygon", "coordinates": [[list(p) for p in ring]]}}
        Path(argv[2]).write_text(json.dumps(feature))
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
