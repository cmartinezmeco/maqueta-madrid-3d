import math

import numpy as np
import polars as pl
import pytest

from analysis.track import (
    METERS_PER_DEG_LAT,
    SegmentIndex,
    classify_positions,
    distances_to_track,
    project,
    track_share,
)

LAT0, LON0 = 40.40, -3.70
DEG_LON_M = METERS_PER_DEG_LAT * math.cos(math.radians(LAT0))


def north(meters: float) -> float:
    return LAT0 + meters / METERS_PER_DEG_LAT


def east(meters: float) -> float:
    return LON0 + meters / DEG_LON_M


# --- projection and segment distances ------------------------------------


def test_projection_keeps_local_distances_in_meters():
    x1, y1 = project(np.array([LAT0]), np.array([LON0]))
    x2, y2 = project(np.array([north(100)]), np.array([east(100)]))
    assert math.hypot(x2[0] - x1[0], y2[0] - y1[0]) == pytest.approx(math.sqrt(2) * 100, rel=1e-3)


@pytest.mark.parametrize(
    "px, py, expected",
    [
        (500, 49, 49),
        (500, 51, 51),
        (500, 0, 0),
        (1100, 0, 100),  # beyond the end of the segment: distance to the end point
        (-30, -40, 50),  # before the start
        (5000, 5000, math.hypot(4000, 5000)),  # far away: outside the grid neighbourhood
    ],
)
def test_segment_index_distance(px, py, expected):
    index = SegmentIndex(np.array([[0.0, 0.0, 1000.0, 0.0]]), cell_m=500)
    [d] = index.distance(np.array([float(px)]), np.array([float(py)]))
    assert d == pytest.approx(expected, abs=1e-6)


def test_segment_index_picks_the_closest_of_many_segments():
    segments = np.array([[0, 0, 1000, 0], [0, 300, 1000, 300], [2000, 0, 2000, 1000]], dtype=float)
    index = SegmentIndex(segments, cell_m=200)
    d = index.distance(np.array([500.0, 500.0, 1990.0]), np.array([10.0, 280.0, 500.0]))
    assert d == pytest.approx([10, 20, 10])


def test_segment_index_with_no_points():
    index = SegmentIndex(np.array([[0.0, 0.0, 1.0, 0.0]]))
    assert index.distance(np.array([]), np.array([])).shape == (0,)


# --- distances to the reference shapes -------------------------------------

# Two parallel shapes running east-west: C1 along LAT0 and C2 300 m further north.
SHAPES = pl.DataFrame(
    {
        "shape_id": ["10_C1"] * 3 + ["10_C2"] * 2,
        "shape_pt_lat": [LAT0, LAT0, LAT0, north(300), north(300)],
        "shape_pt_lon": [east(0), east(500), east(2000), east(0), east(2000)],
        "shape_pt_sequence": ["1", "2", "10"] + ["1", "2"],  # text, as read from the GTFS
    }
)
LINE_SHAPES = {"C1": ["10_C1"], "C2": ["10_C2"]}


def position(vehicle, ts, lat, lon, line="C1", stop_id="S1", status="IN_TRANSIT_TO"):
    return {"vehicle_id": vehicle, "vehicle_ts": ts, "header_ts": ts, "lat": lat, "lon": lon,
            "line": line, "stop_id": stop_id, "status": status}


def test_distance_to_any_and_to_own_line():
    positions = pl.DataFrame([
        position("A", 1, north(49), east(1000)),
        position("B", 1, north(51), east(1000)),
        position("C", 1, north(290), east(1000), line="C1"),  # on C2's track
    ])
    out = distances_to_track(positions, SHAPES, LINE_SHAPES)
    d = dict(zip(out["vehicle_id"], zip(out["dist_any_m"], out["dist_own_m"])))
    assert d["A"][0] == pytest.approx(49, abs=0.5)
    assert d["B"][0] == pytest.approx(51, abs=0.5)
    assert d["C"][0] == pytest.approx(10, abs=0.5)
    assert d["C"][1] == pytest.approx(290, abs=0.5)


def test_shape_points_are_ordered_numerically_not_as_text():
    # An elbow: east along LAT0, then north-east. Sorted as text ("1", "10", "2")
    # the shape would cut diagonally and pass about 22 m from the point.
    elbow = pl.DataFrame({
        "shape_id": ["10_C3"] * 3,
        "shape_pt_lat": [LAT0, LAT0, north(1000)],
        "shape_pt_lon": [east(0), east(500), east(2000)],
        "shape_pt_sequence": ["1", "2", "10"],
    })
    positions = pl.DataFrame([position("A", 1, north(100), east(250), line="C3")])
    out = distances_to_track(positions, elbow, {"C3": ["10_C3"]})
    assert out["dist_own_m"][0] == pytest.approx(100, abs=0.5)


def test_each_vehicle_timestamp_is_counted_once():
    positions = pl.DataFrame([
        position("A", 1, north(10), east(100)),
        position("A", 1, north(10), east(100)),  # same report seen in two snapshots
        position("A", 2, north(10), east(200)),
    ])
    assert distances_to_track(positions, SHAPES, LINE_SHAPES).height == 2


def test_positions_without_coordinates_are_dropped():
    positions = pl.DataFrame([position("A", 1, None, None), position("B", 1, north(5), east(5))])
    assert distances_to_track(positions, SHAPES, LINE_SHAPES)["vehicle_id"].to_list() == ["B"]


def test_unknown_line_has_no_own_distance():
    positions = pl.DataFrame([position("A", 1, north(5), east(5), line=None)])
    out = distances_to_track(positions, SHAPES, LINE_SHAPES)
    assert out["dist_own_m"][0] is None
    assert out["dist_any_m"][0] == pytest.approx(5, abs=0.5)


# --- classification --------------------------------------------------------

STOPS = pl.DataFrame({"stop_id": ["S1", "S2"],
                      "stop_lat": [north(150), north(-1000)],
                      "stop_lon": [east(1500), east(1500)]})


def classify(rows):
    return classify_positions(distances_to_track(pl.DataFrame(rows), SHAPES, LINE_SHAPES), STOPS)


def categories(out):
    return dict(zip(zip(out["vehicle_id"], out["vehicle_ts"]), out["category"]))


def test_categories_for_single_positions():
    out = classify([
        position("on", 1, north(20), east(1000)),
        position("other", 1, north(300), east(1000)),  # on C2 while assigned to C1
        position("station", 1, north(140), east(1500), stop_id="S1"),  # 140 m off, next to its stop
        position("gross", 1, north(-5000), east(1000), stop_id="S2"),
        position("unknown", 1, north(120), east(400), stop_id="S2"),
        position("noline", 1, north(5), east(5), line=None),
    ])
    c = categories(out)
    assert c[("on", 1)] == "on_track"
    assert c[("other", 1)] == "on_other_line"
    assert c[("station", 1)] == "station"
    assert c[("gross", 1)] == "gross_error"
    assert c[("unknown", 1)] == "unknown"
    assert c[("noline", 1)] == "no_line"
    assert dict(zip(out["vehicle_id"], out["on_track"]))["other"] is True


def test_long_stationary_run_off_track_is_a_probable_depot():
    rows = [position("D", t * 60, north(150), east(800), stop_id="S2") for t in range(12)]  # 11 min still
    rows += [position("E", t * 60, north(150), east(800), stop_id="S2") for t in range(3)]  # only 2 min
    c = categories(classify(rows))
    assert {c[("D", t * 60)] for t in range(12)} == {"probable_depot"}
    assert {c[("E", t * 60)] for t in range(3)} == {"unknown"}


def test_moving_vehicle_off_track_is_not_a_depot():
    rows = [position("M", t * 60, north(150), east(100 * t), stop_id="S2") for t in range(12)]
    assert set(categories(classify(rows)).values()) == {"unknown"}


def test_track_share_excludes_unassigned_and_reports_with_and_without_depots():
    out = pl.DataFrame({"category": ["on_track"] * 18 + ["on_other_line", "unknown", "no_line", "probable_depot"],
                        "on_track": [True] * 19 + [False, True, False]})
    share = track_share(out)
    assert share["counted"] == 21  # no_line is excluded
    assert share["on_track_pct"] == pytest.approx(100 * 19 / 21)
    assert share["on_track_pct_without_depots"] == pytest.approx(100 * 19 / 20)


# --- Renfe shapes against OpenStreetMap rails -----------------------------------

from analysis.track import densify, osm_rail_segments, shape_offsets  # noqa: E402


def overpass(ways):
    return {"elements": [
        {"type": "way", "id": i, "tags": tags, "geometry": [{"lat": a, "lon": o} for a, o in pts]}
        for i, (tags, pts) in enumerate(ways)
    ]}


def test_osm_rail_segments_main_tracks_only_by_default():
    data = overpass([
        ({"railway": "rail"}, [(LAT0, east(0)), (LAT0, east(100)), (LAT0, east(200))]),
        ({"railway": "rail", "service": "yard"}, [(north(50), east(0)), (north(50), east(100))]),
    ])
    assert osm_rail_segments(data).shape == (2, 4)
    assert osm_rail_segments(data, include_service=True).shape == (3, 4)


def test_densify_samples_every_step_including_both_ends():
    points = densify(np.array([[0.0, 0.0, 100.0, 0.0]]), step_m=10)
    assert points.shape == (11, 2)
    assert points[0].tolist() == [0.0, 0.0]
    assert points[-1].tolist() == [100.0, 0.0]


def test_shape_offsets_inside_the_box_only():
    shapes = pl.DataFrame({
        "shape_id": ["10_C1"] * 2,
        "shape_pt_lat": [LAT0, LAT0],
        "shape_pt_lon": [east(0), east(2000)],
        "shape_pt_sequence": ["1", "2"],
    })
    rails = osm_rail_segments(overpass([({"railway": "rail"}, [(north(12), east(-500)), (north(12), east(3000))])]))
    box = (LAT0 - 0.01, east(-1), LAT0 + 0.01, east(1000))  # south, west, north, east: first km only
    out = shape_offsets(shapes, {"C1": ["10_C1"]}, rails, box, step_m=10)
    assert out["line"].unique().to_list() == ["C1"]
    assert out.height == pytest.approx(101, abs=2)
    assert out["dist_m"].to_numpy() == pytest.approx(12, abs=0.2)
