"""Measured heights against official ones, on the real M-30 result (skipped without it)."""

import json
from pathlib import Path

import pytest
import shapely
from shapely.geometry import shape

from osm_footprints import element_polygons, osm_id

REPO = Path(__file__).resolve().parents[3]
RESULT = REPO / "data" / "heights" / "heights-m30.geojson"
SUMMARY = RESULT.with_suffix(".summary.json")

# OSM element: (name, official height in metres, tolerance on h in metres)
KNOWN = {
    "way/11089668": ("Torre Picasso", 157, 5),
    "way/11103227": ("Puerta de Europa Este (KIO)", 114, 5),
    "way/192107181": ("Edificio Telefónica", 89, 5),
    # Towers with a crown or spire: p90 falls short of the official top.
    "way/49031978": ("Edificio España", 117, 10),
    "relation/4085065": ("Torre de Madrid", 142, 16),
    # Drawn floor by floor in OSM: only the crown on top can be measured.
    "way/98280735": ("Torre Emperador Castellana", 230, 8),
}


@pytest.fixture(scope="module")
def result():
    if not RESULT.exists():
        pytest.skip("no data/heights/heights-m30.geojson; see tools/heights/README.md")
    osm_file = REPO / "data" / "osm" / json.loads(SUMMARY.read_text())["inputs"]["osm"]["file"]
    elements = {osm_id(e): e for e in json.loads(osm_file.read_text())["elements"] if osm_id(e) in KNOWN}
    features = json.loads(RESULT.read_text())["features"]
    points = [shape(f["geometry"]).representative_point() for f in features]
    return elements, features, points, shapely.STRtree(points)


@pytest.mark.parametrize("ref", KNOWN)
def test_known_tower(result, ref):
    elements, features, points, tree = result
    name, official, tolerance = KNOWN[ref]
    outline = shapely.union_all(element_polygons(elements[ref]))
    # The building itself, its rest or any part drawn inside it: the tallest is the tower.
    inside = [features[i]["properties"] for i in tree.query(outline, predicate="contains")]
    assert inside, f"{name}: nothing measured inside its outline"
    tallest = max(inside, key=lambda p: p["h"])
    assert tallest["source"] == "lidar", tallest
    assert abs(tallest["h"] - official) <= tolerance, (name, tallest)
    assert tallest["h_max"] >= tallest["h"]
