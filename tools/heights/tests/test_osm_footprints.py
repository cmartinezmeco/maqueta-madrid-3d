import io
import json

import pytest

from osm_footprints import (element_polygons, fetch_buildings, footprint_kind, osm_height, osm_id,
                            osm_min_height, overpass, parse_length, split_bbox)


def way(coords, tags=None, id_=1):
    return {"type": "way", "id": id_, "tags": tags or {"building": "yes"},
            "geometry": [{"lon": x, "lat": y} for x, y in coords]}


SQUARE = [(0, 0), (0, 1), (1, 1), (1, 0), (0, 0)]


@pytest.mark.parametrize("value, expected", [
    ("12", 12.0), ("12.5", 12.5), ("12,5", 12.5), ("12 m", 12.0), ("12m", 12.0), (" 7 ", 7.0), (30, 30.0),
    ("12;15", None), ("40'", None), ("tall", None), ("", None), (None, None),
])
def test_parse_length(value, expected):
    assert parse_length(value) == expected


def test_osm_height_prefers_height_then_levels():
    assert osm_height({"height": "20", "building:levels": "3"}) == 20.0
    assert osm_height({"height": "high", "building:levels": "3"}) == 9.0
    assert osm_height({"building:part:levels": "2"}) == 6.0
    assert osm_height({"building": "yes"}) is None


def test_osm_min_height():
    assert osm_min_height({"min_height": "6 m"}) == 6.0
    assert osm_min_height({"building:min_level": "2"}) == 6.0
    assert osm_min_height({}) == 0.0


@pytest.mark.parametrize("tags, kind", [
    ({"building": "yes"}, "building"),
    ({"building": "no"}, None),
    ({"building:part": "yes"}, "part"),
    ({"building:part": "no", "building": "yes"}, "building"),
    ({"leisure": "stadium"}, "stadium"),
    ({"building": "parking", "location": "underground"}, None),
    ({"amenity": "bench"}, None),
])
def test_footprint_kind(tags, kind):
    assert footprint_kind(tags) == kind


def test_closed_way_is_a_polygon_and_open_way_is_not():
    assert element_polygons(way(SQUARE))[0].area == 1
    assert element_polygons(way(SQUARE[:-1])) == []


def test_self_crossing_way_is_repaired():
    bow_tie = [(0, 0), (1, 1), (1, 0), (0, 1), (0, 0)]
    polygons = element_polygons(way(bow_tie))
    assert polygons and all(p.is_valid for p in polygons)
    assert sum(p.area for p in polygons) == pytest.approx(0.5)


def test_relation_with_courtyard_and_split_outer_ring():
    def member(coords, role):
        return {"type": "way", "role": role, "geometry": [{"lon": x, "lat": y} for x, y in coords]}

    relation = {"type": "relation", "id": 9, "tags": {"building": "yes", "type": "multipolygon"}, "members": [
        member([(0, 0), (0, 4), (4, 4)], "outer"),          # the outer ring comes in two ways
        member([(4, 4), (4, 0), (0, 0)], "outer"),
        member([(1, 1), (1, 2), (2, 2), (2, 1), (1, 1)], "inner"),
    ]}
    [polygon] = element_polygons(relation)
    assert polygon.area == pytest.approx(15)
    assert len(polygon.interiors) == 1
    assert osm_id(relation) == "relation/9"


def test_split_bbox_covers_the_box():
    boxes = split_bbox(40.0, -4.0, 41.0, -3.0, 2)
    assert boxes == ["40.00000,-4.00000,40.50000,-3.50000", "40.00000,-3.50000,40.50000,-3.00000",
                     "40.50000,-4.00000,41.00000,-3.50000", "40.50000,-3.50000,41.00000,-3.00000"]


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def test_overpass_retries_then_gives_up():
    calls = []

    def failing(request, timeout):
        calls.append(request)
        raise OSError("HTTP Error 502: Bad Gateway")

    with pytest.raises(RuntimeError, match="3 tries"):
        overpass("q", tries=3, wait_s=0, opener=failing)
    assert len(calls) == 3


def test_fetch_buildings_merges_pieces_and_writes_atomically(tmp_path):
    answers = iter([{"elements": [way(SQUARE, id_=2), way(SQUARE, id_=1)]},
                    {"elements": [way(SQUARE, id_=1)]}])

    def opener(request, timeout):
        return FakeResponse(json.dumps(next(answers)).encode())

    out = tmp_path / "buildings.json"
    assert fetch_buildings((40, -4, 41, -3), out, pieces=1, opener=opener, wait_s=0) == 2
    assert [e["id"] for e in json.loads(out.read_text())["elements"]] == [1, 2]
    assert not list(tmp_path.glob("*.part"))


def test_failed_fetch_leaves_no_file(tmp_path):
    def failing(request, timeout):
        raise OSError("timed out")

    out = tmp_path / "buildings.json"
    with pytest.raises(RuntimeError):
        fetch_buildings((40, -4, 41, -3), out, pieces=1, opener=failing, tries=2, wait_s=0)
    assert not out.exists() and not list(tmp_path.iterdir())


def test_incomplete_overpass_answer_is_retried():
    answers = iter([{"remark": "runtime error: Query timed out in \"query\" at line 1", "elements": [way(SQUARE)]},
                    {"elements": [way(SQUARE), way(SQUARE, id_=2)]}])

    def opener(request, timeout):
        return FakeResponse(json.dumps(next(answers)).encode())

    assert len(overpass("q", tries=2, wait_s=0, opener=opener)["elements"]) == 2


def test_incomplete_answers_every_time_fail():
    def opener(request, timeout):
        return FakeResponse(json.dumps({"remark": "runtime error: out of memory", "elements": []}).encode())

    with pytest.raises(RuntimeError, match="incomplete"):
        overpass("q", tries=2, wait_s=0, opener=opener)


def test_invalid_courtyard_does_not_break_the_relation():
    def member(coords, role):
        return {"type": "way", "role": role, "geometry": [{"lon": x, "lat": y} for x, y in coords]}

    relation = {"type": "relation", "id": 10, "tags": {"building": "yes"}, "members": [
        member([(0, 0), (0, 4), (4, 4), (4, 0), (0, 0)], "outer"),
        member([(1, 1), (2, 2), (2, 1), (1, 2), (1, 1)], "inner"),  # a self-crossing courtyard
    ]}
    [polygon] = element_polygons(relation)
    assert polygon.is_valid and polygon.area == pytest.approx(15.5)
