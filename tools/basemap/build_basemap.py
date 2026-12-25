"""Prepare the map of the model (RF-5 to RF-9): layers cut to the M-30 and vector tiles.

Layers (GeoJSON in data/basemap/, then tiles with tippecanoe):
- `table`: the outline of the area inside the M-30, the edge of the model.
- `water`, `green` (class park or wood), `roads` (class major or minor): from
  OpenStreetMap, downloaded once with Overpass and cut to the outline.
- `buildings`: footprints with measured heights from tools/heights, with a
  tone picked by position and the nine approved landmarks marked (docs/design.md).
  The far zooms get lighter ones, or a phone cannot keep up (docs/performance.md).
- `tracks`: the stretches of track from tracks.json, with their lines and tunnels.
- `labels`: Cercanías stations and the approved places, with their kind.

The tiles are written as a z/x/y folder to workers/web/static/tiles/ and kept
in the repository, like tracks.json (ODbL, derived from OpenStreetMap).

It needs the outline, the footprints and the heights (tools/heights), tracks.json
(tools/tracks) and stops.json (tools/schedule), in that order: see README.md.

Usage:
    python3 tools/basemap/build_basemap.py --area data/osm/m30-outline-AAAAMMDD.json \
        --buildings-osm data/osm/buildings-m30-AAAAMMDD.json --osm data/osm/basemap-AAAAMMDD.json
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import subprocess
import sys
from datetime import date
from pathlib import Path

from shapely.affinity import scale
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, mapping, shape
from shapely.geometry.base import BaseGeometry
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "heights"))
from osm_footprints import element_polygons, osm_id, overpass  # noqa: E402  (shared OSM helpers)

MIN_ZOOM = 11  # the whole model fits a phone screen in portrait around zoom 11.5
MAX_ZOOM = 16  # beyond this MapLibre stretches the z16 tiles
COORD_DECIMALS = 6

# Up to this zoom a pixel of a phone is 5 m or more, and the whole city is in view.
FAR_MAX_ZOOM = 12
FAR_MIN_AREA_M2 = 60  # smaller than a pixel in the overview: sheds, lift shafts
FAR_MIN_YARD_M2 = 100
FAR_DETAIL_M = 6
BY_ZOOM = {"buildings": ["any",
    ["all", ["<=", "$zoom", FAR_MAX_ZOOM], ["has", "far"]],
    ["all", [">", "$zoom", FAR_MAX_ZOOM], ["!has", "far"]],
]}

# The nine historic stone monuments in white (docs/design.md), by their main OSM building.
LANDMARKS = {
    "Palacio Real": "relation/30399",
    "Catedral de la Almudena": "relation/75658",
    "Palacio de Cibeles": "way/16322055",
    "Edificio Metrópolis": "relation/4655046",
    "Antigua estación de Atocha": "way/255246387",
    "Museo del Prado": "relation/13046997",
    "Real Casa de Correos": "relation/4098953",
    "Banco de España": "relation/2614014",
    "San Francisco el Grande": "way/28702618",
}

# Label hierarchy approved in docs/design.md.
NODES = {"18000", "17000", "10000", "18002", "18003"}  # Atocha, Chamartín, Príncipe Pío, Nuevos Ministerios, Méndez Álvaro
PLACES = {
    # name shown: (kind, OSM names of its elements; the label goes in the middle of all of them)
    "Sol": ("anchor", ["Puerta del Sol"]),
    "Retiro": ("anchor", ["Parque del Retiro"]),
    "Madrid Río": ("anchor", ["Madrid Río"]),
    "Bernabéu": ("place", ["Bernabéu"]),
    "Palacio Real": ("place", ["Palacio Real"]),
    "Puerta de Alcalá": ("place", ["Puerta de Alcalá"]),
    "Torres KIO": ("place", ["Puerta de Europa Este", "Puerta de Europa Oeste"]),
}

MAJOR_ROADS = {"motorway", "trunk", "primary", "secondary"}
MINOR_ROADS = {"tertiary", "residential", "unclassified", "living_street", "pedestrian"}
PARK = {("leisure", "park"), ("leisure", "garden"), ("landuse", "grass"), ("landuse", "recreation_ground"),
        ("landuse", "village_green"), ("landuse", "cemetery")}
WOOD = {("natural", "wood"), ("landuse", "forest")}
TONES = 6


def classify(tags: dict) -> tuple[str, str | None] | None:
    """Layer and class of an OSM feature, or None if the model does not draw it."""
    if tags.get("natural") == "water" or tags.get("waterway") in {"river", "canal", "riverbank"}:
        return ("water", None)
    pairs = set(tags.items())
    if pairs & WOOD:
        return ("green", "wood")
    if pairs & PARK:
        return ("green", "park")
    highway = tags.get("highway", "")
    base = highway.removesuffix("_link")
    if base in MAJOR_ROADS:
        return ("roads", "major")
    if highway in MINOR_ROADS:
        return ("roads", "minor")
    return None


def clip(geometry: BaseGeometry, area: BaseGeometry) -> BaseGeometry | None:
    if not geometry.intersects(area):
        return None
    clipped = geometry.intersection(area)
    return None if clipped.is_empty else clipped


def tone(point: Point) -> int:
    """One of the facade tones, fixed by the building's position so it never changes between visits."""
    x, y = round(point.x * 1e5), round(point.y * 1e5)
    mixed = (x * 73856093) ^ (y * 19349663)
    return ((mixed * 2654435761) >> 16) % TONES


def building_features(
    heights: dict, area: BaseGeometry, landmark_shapes: list[BaseGeometry], roof_ids: set[str] = frozenset()
) -> list[dict]:
    features = []
    for feature in heights["features"]:
        geometry = clip(shape(feature["geometry"]), area)
        if geometry is None:
            continue
        props = feature["properties"]
        inside = geometry.representative_point()
        out = {"h": round(props["h"], 1), "b": round(props.get("min_h") or 0.0, 1), "t": tone(inside)}
        if any(landmark.contains(inside) for landmark in landmark_shapes):
            out["lm"] = 1
        if props.get("osm_id") in roof_ids:
            out["roof"] = 1  # a loose roof: canopy, platform roof, petrol station (design.md)
        features.append(_feature(geometry, out))
    return features


def far_building(feature: dict) -> dict | None:
    """The same building with fewer walls, for the views of the whole city; None if it would not be seen.

    Its height and its tone do not change. The landmarks stay as they are.
    """
    properties = {**feature["properties"], "far": 1}
    if properties.get("lm"):
        return {**feature, "properties": properties}
    geometry = shape(feature["geometry"])
    lat = geometry.centroid.y
    metres = (111_320 * math.cos(math.radians(lat)), 111_320)
    flat = scale(geometry, *metres, origin=(0, 0))
    parts = []
    for part in getattr(flat, "geoms", [flat]):
        if part.area >= FAR_MIN_AREA_M2:
            yards = [ring for ring in part.interiors if Polygon(ring).area >= FAR_MIN_YARD_M2]
            parts.append(Polygon(part.exterior, yards).simplify(FAR_DETAIL_M))
    if not parts:
        return None
    lighter = parts[0] if len(parts) == 1 else MultiPolygon(parts)
    back = scale(lighter, 1 / metres[0], 1 / metres[1], origin=(0, 0))
    return _feature(back, properties)


def by_distance(buildings: list[dict]) -> list[dict]:
    """The buildings as they are, and the lighter ones marked `far`: each zoom takes only one kind (BY_ZOOM)."""
    return buildings + [far for far in map(far_building, buildings) if far]


def display_name(stop_name: str) -> str:
    """Short station names for the model: 'Madrid-Atocha Cercanías' → 'Atocha'."""
    name = stop_name.removeprefix("Madrid-")
    for tail in (" Cercanías", "-Clara Campoamor", " P.V."):
        name = name.split(tail)[0]
    return name.strip()


def label_features(stops: dict, places: list[dict], area: BaseGeometry) -> list[dict]:
    features = []
    place_names = {place["name"] for place in places}
    for stop_id, stop in sorted(stops.items()):
        point = Point(stop["lon"], stop["lat"])
        if area.contains(point) and display_name(stop["name"]) not in place_names:
            kind = "node" if stop_id in NODES else "station"
            features.append(_feature(point, {"name": display_name(stop["name"]), "kind": kind}))
    for place in places:
        point = Point(place["lon"], place["lat"])
        if area.contains(point):
            features.append(_feature(point, {"name": place["name"], "kind": place["kind"]}))
    return features


def _feature(geometry: BaseGeometry, properties: dict) -> dict:
    return {"type": "Feature", "properties": properties, "geometry": _round(mapping(geometry))}


def _round(value):
    if isinstance(value, float):
        return round(value, COORD_DECIMALS)
    if isinstance(value, (list, tuple)):
        return [_round(v) for v in value]
    if isinstance(value, dict):
        return {k: _round(v) for k, v in value.items()}
    return value


# ---------------------------------------------------------------- real data


def osm_query(bbox: str) -> str:
    return f"""[out:json][timeout:240];
(
  nwr["natural"~"^(water|wood)$"]({bbox});
  way["waterway"~"^(river|canal|riverbank)$"]({bbox});
  nwr["leisure"~"^(park|garden)$"]({bbox});
  nwr["landuse"~"^(grass|recreation_ground|village_green|cemetery|forest)$"]({bbox});
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|pedestrian)(_link)?$"]({bbox});
  nwr["name"~"^({'|'.join(name for _, names in PLACES.values() for name in names)})$"]({bbox});
);
out geom;"""


def osm_layers(elements: list[dict], area: BaseGeometry) -> dict[str, list[dict]]:
    layers: dict[str, list[dict]] = {"water": [], "green": [], "roads": []}
    for element in elements:
        kind = classify(element.get("tags", {}))
        if kind is None:
            continue
        layer, cls = kind
        if layer == "roads" or element.get("tags", {}).get("waterway") in {"river", "canal"}:
            if element["type"] != "way":
                continue
            geometry = LineString([(p["lon"], p["lat"]) for p in element["geometry"]])
            parts = [geometry]
        else:
            parts = element_polygons(element)
        for part in parts:
            clipped = clip(part, area)
            if clipped is not None:
                layers[layer].append(_feature(clipped, {"class": cls} if cls else {}))
    return layers


def osm_places(elements: list[dict]) -> list[dict]:
    """A point for each approved place: the middle of its polygons, else of its lines, else its node."""
    shown_by_osm = {osm_name: shown for shown, (_, names) in PLACES.items() for osm_name in names}
    found: dict[str, dict[str, list]] = {}
    for element in elements:
        shown = shown_by_osm.get(element.get("tags", {}).get("name"))
        if shown is None:
            continue
        kinds = found.setdefault(shown, {"polygons": [], "lines": [], "nodes": []})
        if element["type"] == "node":
            kinds["nodes"].append(Point(element["lon"], element["lat"]))
        elif polygons := element_polygons(element):
            kinds["polygons"].extend(polygons)
        elif element.get("geometry"):
            kinds["lines"].append(LineString([(p["lon"], p["lat"]) for p in element["geometry"]]))
    missing = set(PLACES) - set(found)
    if missing:
        raise SystemExit(f"places not found in OpenStreetMap: {', '.join(sorted(missing))}")
    places = []
    for shown, (kind, _) in PLACES.items():
        geometries = next(g for g in (found[shown]["polygons"], found[shown]["lines"], found[shown]["nodes"]) if g)
        point = unary_union(geometries).centroid
        places.append({"name": shown, "kind": kind, "lon": point.x, "lat": point.y})
    return places


def roof_ids(elements: list[dict]) -> set[str]:
    """OSM ids of loose roofs: building=roof or building:part=roof."""
    return {
        osm_id(e) for e in elements
        if e.get("tags", {}).get("building") == "roof" or e.get("tags", {}).get("building:part") == "roof"
    }


def landmark_shapes(buildings_osm: Path) -> list[BaseGeometry]:
    wanted = set(LANDMARKS.values())
    shapes = []
    for element in json.loads(buildings_osm.read_text())["elements"]:
        if osm_id(element) in wanted:
            shapes.extend(element_polygons(element))
            wanted.discard(osm_id(element))
    if wanted:
        raise SystemExit(f"landmarks not found: {', '.join(sorted(wanted))}")
    return shapes


# Branches drawn as one line, as on Renfe's maps (same colour, same trains through Madrid).
LINE_GROUP = {"C4a": "C4", "C4b": "C4", "C8a": "C8", "C8b": "C8"}


def track_label(lines: list[str]) -> str:
    """'C3 · C4' for the lines on a stretch, branches merged, in line order."""
    names = {LINE_GROUP.get(line, line) for line in lines}
    return " · ".join(sorted(names, key=lambda name: int(name[1:])))


def track_features(tracks: dict, area: BaseGeometry) -> list[dict]:
    """Stretches of track cut at the edge of the table (RF-8), with the lines named on them."""
    features = []
    for segment in tracks["segments"]:
        clipped = clip(LineString(segment["coords"]), area)
        if clipped is not None:
            features.append(_feature(clipped, {"label": track_label(segment["lines"]), "tunnel": int(segment["tunnel"])}))
    return features


def write_layer(folder: Path, name: str, features: list[dict]) -> Path:
    path = folder / f"{name}.geojson"
    path.write_text(json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")))
    return path


def make_tiles(layers: dict[str, Path], out: Path) -> None:
    if out.exists():
        shutil.rmtree(out)
    command = [
        "tippecanoe", "--output-to-directory", str(out), "--force",
        "--minimum-zoom", str(MIN_ZOOM), "--maximum-zoom", str(MAX_ZOOM),
        "--no-tile-compression",  # Cloudflare compresses when serving
        "--no-feature-limit", "--no-tile-size-limit",  # what goes in each zoom is decided here
        "--feature-filter", json.dumps(BY_ZOOM),
        "--drop-rate=1",  # keep every label point at every zoom
        "--attribution", "© OpenStreetMap contributors (ODbL); heights: Obra derivada de PNOA 2024 CC-BY scne.es",
        "--name", "Maqueta Madrid 3D",
        "--quiet",
    ]
    for name, path in layers.items():
        command += ["--named-layer", f"{name}:{path}"]
    subprocess.run(command, check=True)
    forget_command(out / "metadata.json")


def forget_command(metadata: Path) -> None:
    """tippecanoe writes down its whole command, with the folders of this computer. The site does not need it."""
    content = json.loads(metadata.read_text())
    content.pop("generator_options", None)
    metadata.write_text(json.dumps(content, ensure_ascii=False, indent=1) + "\n")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build the map layers and tiles of the model.")
    parser.add_argument("--area", type=Path, default=ROOT / "data/osm/m30-outline-20261109.json")
    parser.add_argument("--osm", type=Path, default=ROOT / f"data/osm/basemap-{date.today():%Y%m%d}.json",
                        help="cached Overpass answer; downloaded if missing")
    parser.add_argument("--buildings-osm", type=Path, default=ROOT / "data/osm/buildings-m30-20261109.json")
    parser.add_argument("--heights", type=Path, default=ROOT / "data/heights/heights-m30.geojson")
    parser.add_argument("--tracks", type=Path, default=ROOT / "workers/web/static/tracks.json")
    parser.add_argument("--stops", type=Path, default=ROOT / "workers/web/dist/schedule/stops.json")
    parser.add_argument("--layers", type=Path, default=ROOT / "data/basemap")
    parser.add_argument("--out", type=Path, default=ROOT / "workers/web/static/tiles")
    args = parser.parse_args(argv)

    outline = json.loads(args.area.read_text())
    area = shape(outline["geometry"])
    if not args.osm.exists():
        west, south, east, north = area.bounds
        args.osm.write_text(json.dumps(overpass(osm_query(f"{south},{west},{north},{east}"))))
    elements = json.loads(args.osm.read_text())["elements"]

    args.layers.mkdir(parents=True, exist_ok=True)
    layers = {"table": write_layer(args.layers, "table", [_feature(area, {})])}
    for name, features in osm_layers(elements, area).items():
        layers[name] = write_layer(args.layers, name, features)
    layers["buildings"] = write_layer(
        args.layers, "buildings",
        by_distance(building_features(
            json.loads(args.heights.read_text()), area, landmark_shapes(args.buildings_osm),
            roof_ids(json.loads(args.buildings_osm.read_text())["elements"]),
        )),
    )
    layers["tracks"] = write_layer(args.layers, "tracks", track_features(json.loads(args.tracks.read_text()), area))
    stops = json.loads(args.stops.read_text())["stops"]
    layers["labels"] = write_layer(args.layers, "labels", label_features(stops, osm_places(elements), area))

    make_tiles(layers, args.out)
    # The browser needs the outline to keep the camera over the model (RF-36).
    (args.out.parent / "outline.json").write_text(json.dumps(_feature(area, {}), separators=(",", ":")))
    files = [p for p in args.out.rglob("*") if p.is_file()]
    size = sum(p.stat().st_size for p in files)
    print(f"{len(files)} files, {size / 1e6:.1f} MB in {args.out}")
    for zoom in range(MIN_ZOOM, MAX_ZOOM + 1):
        tiles = list((args.out / str(zoom)).rglob("*.pbf"))
        print(f"  z{zoom}: {len(tiles)} tiles, {sum(t.stat().st_size for t in tiles) / 1e6:.2f} MB, "
              f"largest {max((t.stat().st_size for t in tiles), default=0) / 1e3:.0f} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
