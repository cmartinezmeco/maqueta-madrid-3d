"""Build the Cercanías routes on the real tracks (spec 002, plan D6 and D7).

Renfe's GTFS shapes stray up to ~260 m from the tracks and some have very few
points, and the OpenStreetMap route relations are incomplete. So each Renfe
shape (one per line and direction) is fitted onto the OSM rail network: for
every pair of consecutive stations, the cheapest path in the rail graph, where
a track costs more the further it runs from Renfe's shape. That picks the
right corridor where several run close (Sol and Recoletos tunnels) without
inventing anything: if there is no path, the build fails.

Output, `tracks.json` (ODbL, derived from OpenStreetMap):
- `routes`: per shape id, the real route (coordinates, distance along it,
  tunnel stretches and the position of each station) and Renfe's own shape cut
  to the same stretch (with its stations), which the browser uses for linear
  referencing: position on Renfe's shape → fraction between stations → the
  same fraction on the real route.
- `segments`: the stretches of track in use, with the lines on each one and
  whether it is a tunnel, for drawing (RF-8).

Only the stretches between stations that touch the M-30 area are kept, plus
one station beyond each end, so a train leaving the model can be placed.

The zip is Renfe's timetable, from https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip,
and the area comes from tools/heights/m30_outline.py.

Usage:
    python3 tools/tracks/build_tracks.py --gtfs data/gtfs/download/fomento_transit.zip \
        --area data/osm/m30-outline-20261109.json --rails data/osm/rails-tracks.json \
        --out workers/web/static/tracks.json --preview data/design-mockups/tracks-preview.png
"""

from __future__ import annotations

import argparse
import heapq
import json
import math
import sys
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

import numpy as np
from pyproj import Transformer
from shapely import STRtree
from shapely.geometry import LineString, Point, Polygon, shape
from shapely.ops import linemerge, substring

ROOT = Path(__file__).resolve().parents[2]

# Cost of a track: length × service factor × (1 + metres beyond TOLERANCE_M from Renfe's shape / SCALE_M).
TOLERANCE_M = 20.0
SCALE_M = 25.0
SERVICE_FACTOR = {None: 1.0, "crossover": 3.0, "siding": 3.0, "spur": 3.0, "yard": 6.0}
CORRIDOR_M = 600.0  # only tracks this close to Renfe's shape are considered
STATION_SNAP_M = 300.0  # a station must have a track node this close
# Stops further than this from a Renfe shape belong to variant trips that run
# beyond it (1–8 % of the trips of some lines); the shape cannot place them.
ON_SHAPE_M = 150.0
SNAP_COST_PER_M = 2.0  # cost of each metre between a station and the node chosen for it
DECIMALS = 6  # about 0.1 m in longitude and latitude


class Projector:
    """Longitude/latitude ↔ metres (ETRS89 / UTM 30N, the projection used in Spain)."""

    def __init__(self):
        self._forward = Transformer.from_crs("EPSG:4326", "EPSG:25830", always_xy=True)
        self._back = Transformer.from_crs("EPSG:25830", "EPSG:4326", always_xy=True)
        # Synthetic tests build networks in metres around this point of Madrid.
        self.origin = self._forward.transform(-3.6893, 40.4066)

    def to_xy(self, lon: float, lat: float) -> tuple[float, float]:
        x, y = self._forward.transform(lon, lat)
        return x - self.origin[0], y - self.origin[1]

    def to_lonlat(self, x: float, y: float) -> tuple[float, float]:
        return self._back.transform(x + self.origin[0], y + self.origin[1])


PROJECTOR = Projector()


class RouteError(Exception):
    """A route cannot be built from the tracks; nothing is invented."""


@dataclass
class Edge:
    u: int
    v: int
    length: float
    tunnel: bool
    factor: float
    line: LineString


class RailGraph:
    """Undirected graph of `railway=rail` ways; nodes are OSM node ids."""

    def __init__(self, nodes: dict[int, tuple[float, float]], edges: list[Edge]):
        self.nodes = nodes
        self.edges = edges
        self.adjacent: dict[int, list[int]] = {}
        self.by_pair: dict[tuple[int, int], int] = {}
        for i, edge in enumerate(edges):
            self.adjacent.setdefault(edge.u, []).append(i)
            self.adjacent.setdefault(edge.v, []).append(i)
            key = (min(edge.u, edge.v), max(edge.u, edge.v))
            if key not in self.by_pair or edge.length * edge.factor < edges[self.by_pair[key]].length * edges[self.by_pair[key]].factor:
                self.by_pair[key] = i
        self.tree = STRtree([edge.line for edge in edges])
        self._node_ids = np.array(list(nodes))
        self._node_xy = np.array([nodes[n] for n in self._node_ids]) if nodes else np.zeros((0, 2))

    @classmethod
    def from_overpass(cls, elements: list[dict], projector: Projector = PROJECTOR) -> "RailGraph":
        nodes: dict[int, tuple[float, float]] = {}
        edges: list[Edge] = []
        for element in elements:
            tags = element.get("tags", {})
            if element.get("type") != "way" or tags.get("railway") != "rail":
                continue
            factor = SERVICE_FACTOR.get(tags.get("service"), 3.0)
            tunnel = tags.get("tunnel") not in (None, "no")
            ids = element["nodes"]
            points = [projector.to_xy(p["lon"], p["lat"]) for p in element["geometry"]]
            for node_id, xy in zip(ids, points):
                nodes[node_id] = xy
            for (a, pa), (b, pb) in zip(zip(ids, points), zip(ids[1:], points[1:])):
                if a == b:
                    continue
                line = LineString([pa, pb])
                edges.append(Edge(a, b, line.length, tunnel, factor, line))
        return cls(nodes, edges)

    def edge_between(self, a: int, b: int) -> Edge:
        return self.edges[self.by_pair[(min(a, b), max(a, b))]]

    def nodes_near(self, xy: tuple[float, float], radius: float) -> list[tuple[int, float]]:
        if len(self._node_ids) == 0:
            return []
        d = np.hypot(self._node_xy[:, 0] - xy[0], self._node_xy[:, 1] - xy[1])
        close = np.nonzero(d <= radius)[0]
        return [(int(self._node_ids[i]), float(d[i])) for i in close]


@dataclass
class Route:
    xy: list[tuple[float, float]]
    m: list[float]
    stations: list[tuple[str, float]]
    tunnels: list[tuple[float, float]]
    edges: list[tuple[int, int]] = field(default_factory=list)

    @property
    def length(self) -> float:
        return self.m[-1] if self.m else 0.0


def build_route(
    graph: RailGraph,
    renfe: LineString,
    stations: list[tuple[str, tuple[float, float]]],
    max_snap_m: float = STATION_SNAP_M,
) -> Route:
    """Fit a Renfe shape onto the tracks, station by station."""
    if len(stations) < 2:
        raise RouteError("a route needs at least two stations")
    candidates = []
    for stop, xy in stations:
        near = graph.nodes_near(xy, max_snap_m)
        if not near:
            raise RouteError(f"station {stop} is far from every track (> {max_snap_m:.0f} m)")
        candidates.append(near)

    # Each leg runs Dijkstra from every platform node of its first station,
    # starting from the cost of the best way to reach it; the platform of every
    # station is decided at the end, looking at the whole route. Choosing leg
    # by leg can end on a platform with no track onwards (Nuevos Ministerios).
    reach = {node: offset * SNAP_COST_PER_M for node, offset in candidates[0]}
    legs: list[dict[int, int]] = []
    for i in range(len(stations) - 1):
        leg_shape = _shape_between(renfe, stations[i][1], stations[i + 1][1])
        cost, previous = _dijkstra(graph, _corridor(graph, leg_shape), reach)
        reach = {node: cost[node] + offset * SNAP_COST_PER_M for node, offset in candidates[i + 1] if node in cost}
        if not reach:
            raise RouteError(f"no track between {stations[i][0]} and {stations[i + 1][0]}")
        legs.append(previous)

    node = min(reach, key=reach.get)
    pieces: list[list[int]] = []
    for previous in reversed(legs):
        piece = [node]
        while node in previous:
            node = previous[node]
            piece.append(node)
        pieces.append(piece[::-1])
    path: list[int] = []
    anchors: list[int] = [0]
    for piece in reversed(pieces):
        path.extend(piece if not path else piece[1:])
        anchors.append(len(path) - 1)

    xy = [graph.nodes[n] for n in path]
    m = [0.0]
    for a, b in zip(xy, xy[1:]):
        m.append(m[-1] + math.dist(a, b))
    edges = [(min(a, b), max(a, b)) for a, b in zip(path, path[1:])]
    tunnels = _ranges(m, [graph.edge_between(a, b).tunnel for a, b in zip(path, path[1:])])
    return Route(
        xy=xy,
        m=m,
        stations=[(stop, m[index]) for (stop, _), index in zip(stations, anchors)],
        tunnels=tunnels,
        edges=edges,
    )


def _shape_between(renfe: LineString, a: tuple[float, float], b: tuple[float, float]) -> LineString:
    start, end = sorted((renfe.project(Point(a)), renfe.project(Point(b))))
    part = substring(renfe, start, end)
    if part.geom_type != "LineString" or part.length < 1:
        return LineString([a, b])
    return part


def _corridor(graph: RailGraph, leg_shape: LineString) -> dict[int, float]:
    """Edges close to the Renfe shape of a leg, with their cost."""
    allowed = {}
    for i in graph.tree.query(leg_shape.buffer(CORRIDOR_M)):
        edge = graph.edges[int(i)]
        off = leg_shape.distance(edge.line.interpolate(0.5, normalized=True))
        allowed[int(i)] = edge.length * edge.factor * (1 + max(0.0, off - TOLERANCE_M) / SCALE_M)
    return allowed


def _dijkstra(
    graph: RailGraph, allowed: dict[int, float], sources: dict[int, float]
) -> tuple[dict[int, float], dict[int, int]]:
    """Cheapest cost from any source (each with its starting cost) over the allowed edges."""
    cost = dict(sources)
    previous: dict[int, int] = {}
    heap = [(c, node) for node, c in cost.items()]
    heapq.heapify(heap)
    done = set()
    while heap:
        c, node = heapq.heappop(heap)
        if node in done:
            continue
        done.add(node)
        for i in graph.adjacent.get(node, []):
            if i not in allowed:
                continue
            edge = graph.edges[i]
            other = edge.v if edge.u == node else edge.u
            new = c + allowed[i]
            if new < cost.get(other, math.inf):
                cost[other] = new
                previous[other] = node
                heapq.heappush(heap, (new, other))
    return cost, previous


def _ranges(m: list[float], flags: list[bool]) -> list[tuple[float, float]]:
    ranges: list[tuple[float, float]] = []
    for i, flag in enumerate(flags):
        if not flag:
            continue
        if ranges and ranges[-1][1] == m[i]:
            ranges[-1] = (ranges[-1][0], m[i + 1])
        else:
            ranges.append((m[i], m[i + 1]))
    return ranges


def stations_on_shape(renfe: LineString, stops: dict[str, tuple[float, float]]) -> list[tuple[str, float]]:
    """Stops in the order Renfe's shape passes them, with their distance along it."""
    return sorted(((stop, renfe.project(Point(xy))) for stop, xy in stops.items()), key=lambda item: item[1])


def clip_stations(renfe: LineString, ordered: list[tuple[str, float]], area: Polygon) -> list[tuple[str, float]]:
    """The stations between which the shape touches the area, plus one beyond each end."""
    touching = [
        i
        for i in range(len(ordered) - 1)
        if substring(renfe, ordered[i][1], ordered[i + 1][1]).intersects(area)
    ]
    if not touching:
        return []
    return ordered[min(touching) : max(touching) + 2]


def shared_segments(graph: RailGraph, routes: dict[str, list[Route]]) -> list[dict]:
    """Stretches of track in use, with the lines on each one and whether they are in a tunnel."""
    lines_on: dict[tuple[int, int], set[str]] = {}
    for line, line_routes in routes.items():
        for route in line_routes:
            for key in route.edges:
                lines_on.setdefault(key, set()).add(line)
    groups: dict[tuple[tuple[str, ...], bool], list[LineString]] = {}
    for key, lines in lines_on.items():
        edge = graph.edge_between(*key)
        groups.setdefault((tuple(sorted(lines)), edge.tunnel), []).append(edge.line)
    segments = []
    for (lines, tunnel), parts in sorted(groups.items()):
        merged = linemerge(parts)
        for piece in getattr(merged, "geoms", [merged]):
            segments.append({"lines": list(lines), "tunnel": tunnel, "xy": list(piece.coords)})
    return segments


# ---------------------------------------------------------------- real data


def overpass_rails(bbox: tuple[float, float, float, float]) -> dict:
    sys.path.insert(0, str(ROOT / "tools" / "heights"))
    from osm_footprints import overpass  # Overpass client with retries, from the heights pipeline

    south, west, north, east = bbox
    query = f'[out:json][timeout:180];way["railway"="rail"]({south},{west},{north},{east});out geom;'
    return overpass(query)


def load_madrid(gtfs_path: Path):
    """Shapes, stops per shape and line names of the Madrid Cercanías, from the GTFS."""
    sys.path.insert(0, str(ROOT / "tools" / "schedule"))
    import polars as pl
    from build import load_gtfs  # GTFS reader of the schedule builder

    gtfs = load_gtfs(gtfs_path)
    zip_tables = _read_shapes(gtfs_path)
    routes = gtfs["routes"].filter(pl.col("route_id").str.starts_with("10") & (pl.col("route_type") == "2"))
    trips = gtfs["trips"].join(routes.select("route_id", "route_short_name"), on="route_id")
    stop_ids = gtfs["stop_times"].join(trips.select("trip_id", "shape_id"), on="trip_id").select("shape_id", "stop_id").unique()
    stops = {r["stop_id"]: (float(r["stop_lon"]), float(r["stop_lat"])) for r in gtfs["stops"].iter_rows(named=True)}
    lines = dict(trips.select("shape_id", "route_short_name").unique().iter_rows())
    per_shape: dict[str, dict[str, tuple[float, float]]] = {}
    for shape_id, stop_id in stop_ids.iter_rows():
        per_shape.setdefault(shape_id, {})[stop_id] = stops[stop_id]
    shapes = {}
    for shape_id in lines:
        rows = zip_tables.filter(pl.col("shape_id") == shape_id).sort("seq")
        shapes[shape_id] = [(float(lon), float(lat)) for lat, lon in rows.select("shape_pt_lat", "shape_pt_lon").iter_rows()]
    return shapes, per_shape, lines


def _read_shapes(gtfs_path: Path):
    import io
    import zipfile

    import polars as pl

    with zipfile.ZipFile(gtfs_path) as archive:
        df = pl.read_csv(io.BytesIO(archive.read("shapes.txt")), infer_schema=False)
    df = df.rename({c: c.strip() for c in df.columns}).with_columns(pl.all().str.strip_chars())
    return df.with_columns(pl.col("shape_pt_sequence").cast(pl.Int64).alias("seq"))


def build_all(gtfs_path: Path, area_path: Path, rails_path: Path) -> tuple[dict, RailGraph, dict]:
    shapes, per_shape, lines = load_madrid(gtfs_path)
    area_geo = shape(json.loads(area_path.read_text())["geometry"])
    area = Polygon([PROJECTOR.to_xy(lon, lat) for lon, lat in area_geo.exterior.coords])

    plans = {}
    for shape_id, points in sorted(shapes.items()):
        renfe = LineString([PROJECTOR.to_xy(lon, lat) for lon, lat in points])
        stops_xy = {stop: PROJECTOR.to_xy(*lonlat) for stop, lonlat in per_shape.get(shape_id, {}).items()}
        stops_xy = {stop: xy for stop, xy in stops_xy.items() if renfe.distance(Point(xy)) <= ON_SHAPE_M}
        kept = clip_stations(renfe, stations_on_shape(renfe, stops_xy), area)
        if kept:
            plans[shape_id] = (renfe, kept, stops_xy)

    if not rails_path.exists():
        boxes = [substring(r, kept[0][1], kept[-1][1]).buffer(1000).bounds for r, kept, _ in plans.values()]
        x0, y0 = min(b[0] for b in boxes), min(b[1] for b in boxes)
        x1, y1 = max(b[2] for b in boxes), max(b[3] for b in boxes)
        (west, south), (east, north) = PROJECTOR.to_lonlat(x0, y0), PROJECTOR.to_lonlat(x1, y1)
        rails_path.parent.mkdir(parents=True, exist_ok=True)
        rails_path.write_text(json.dumps(overpass_rails((south, west, north, east))))
    graph = RailGraph.from_overpass(json.loads(rails_path.read_text())["elements"])

    built: dict[str, tuple[Route, LineString, list]] = {}
    for shape_id, (renfe, kept, stops_xy) in plans.items():
        route = build_route(graph, renfe, [(stop, stops_xy[stop]) for stop, _ in kept])
        clipped = substring(renfe, kept[0][1], kept[-1][1])
        renfe_stations = [(stop, m - kept[0][1]) for stop, m in kept]
        built[shape_id] = (route, clipped, renfe_stations)
    return built, graph, lines


def to_json(built: dict, graph: RailGraph, lines: dict, sources: dict) -> dict:
    def coords(xy):
        return [[round(c, DECIMALS) for c in PROJECTOR.to_lonlat(x, y)] for x, y in xy]

    def line_m(xy):
        m = [0.0]
        for a, b in zip(xy, xy[1:]):
            m.append(m[-1] + math.dist(a, b))
        return [round(v, 1) for v in m]

    routes = {}
    for shape_id, (route, clipped, renfe_stations) in sorted(built.items()):
        samples = [route_point for route_point in _samples(LineString(route.xy), 10.0)]
        offsets = sorted(clipped.distance(Point(p)) for p in samples)
        routes[shape_id] = {
            "line": lines[shape_id],
            "real": {
                "coords": coords(route.xy),
                "m": [round(v, 1) for v in route.m],
                "tunnels": [[round(a, 1), round(b, 1)] for a, b in route.tunnels],
                "stations": [{"stop": stop, "m": round(m, 1)} for stop, m in route.stations],
            },
            "renfe": {
                "coords": coords(list(clipped.coords)),
                "m": line_m(list(clipped.coords)),
                "stations": [{"stop": stop, "m": round(m, 1)} for stop, m in renfe_stations],
            },
            "check": {
                "maxFromRenfeM": round(offsets[-1], 1),
                "p95FromRenfeM": round(offsets[int(0.95 * (len(offsets) - 1))], 1),
            },
        }
    by_line: dict[str, list[Route]] = {}
    for shape_id, (route, _, _) in built.items():
        by_line.setdefault(lines[shape_id], []).append(route)
    segments = [
        {"lines": s["lines"], "tunnel": s["tunnel"], "coords": coords(s["xy"])} for s in shared_segments(graph, by_line)
    ]
    return {"v": 1, "license": "ODbL-1.0, © OpenStreetMap contributors", "sources": sources, "routes": routes, "segments": segments}


def _samples(line: LineString, step: float):
    n = max(1, int(line.length // step))
    return [line.interpolate(i * line.length / n).coords[0] for i in range(n + 1)]


def preview(data: dict, rails: dict, out: Path) -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    fig, ax = plt.subplots(figsize=(14, 14), dpi=110)
    for element in rails["elements"]:
        if element.get("type") == "way":
            ax.plot([p["lon"] for p in element["geometry"]], [p["lat"] for p in element["geometry"]], color="#cccccc", lw=0.6)
    colors = plt.get_cmap("tab20")
    for i, (shape_id, route) in enumerate(sorted(data["routes"].items())):
        renfe = np.array(route["renfe"]["coords"])
        real = np.array(route["real"]["coords"])
        ax.plot(renfe[:, 0], renfe[:, 1], color=colors(i % 20), lw=0.8, ls="--")
        ax.plot(real[:, 0], real[:, 1], color=colors(i % 20), lw=1.8, label=f"{shape_id} (max {route['check']['maxFromRenfeM']:.0f} m)")
    ax.set_aspect(1 / math.cos(math.radians(40.42)))
    ax.legend(fontsize=7, loc="upper left")
    ax.set_title("Routes on OSM tracks (solid) and Renfe shapes (dashed)")
    out.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out, bbox_inches="tight")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Fit Renfe's shapes onto the OSM tracks.")
    parser.add_argument("--gtfs", type=Path, default=ROOT / "data/gtfs/download/fomento_transit.zip")
    parser.add_argument("--area", type=Path, default=ROOT / "data/osm/m30-outline-20261109.json")
    parser.add_argument("--rails", type=Path, required=True, help="cached Overpass answer; downloaded if missing")
    parser.add_argument("--out", type=Path, default=ROOT / "workers/web/static/tracks.json")
    parser.add_argument("--preview", type=Path)
    args = parser.parse_args(argv)
    try:
        built, graph, lines = build_all(args.gtfs, args.area, args.rails)
    except RouteError as error:
        print(f"Tracks not built: {error}", file=sys.stderr)
        return 1
    sources = {"osmRails": args.rails.name, "builtOn": date.today().isoformat()}
    data = to_json(built, graph, lines, sources)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(data, separators=(",", ":")))
    for shape_id, route in data["routes"].items():
        print(
            f"{shape_id:12} {len(route['real']['stations']):3} stations  {route['real']['m'][-1] / 1000:6.1f} km  "
            f"from Renfe p95 {route['check']['p95FromRenfeM']:5.1f} m, max {route['check']['maxFromRenfeM']:5.1f} m"
        )
    print(f"{len(data['segments'])} segments; {args.out.stat().st_size / 1024:.0f} KB written to {args.out}")
    if args.preview:
        preview(data, json.loads(args.rails.read_text()), args.preview)
    return 0


if __name__ == "__main__":
    sys.exit(main())
