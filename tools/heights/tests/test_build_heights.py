import json

import numpy as np
from shapely.geometry import box, mapping

import build_heights
import measure
from lidar_grids import Grids, save


def lonlat_square(x0, y0, x1, y1):
    return measure.to_lonlat(box(x0, y0, x1, y1))


def way(id_, poly, tags):
    return {"type": "way", "id": id_, "tags": tags,
            "geometry": [{"lon": x, "lat": y} for x, y in poly.exterior.coords]}


def scene(tmp_path):
    x0, y1 = 440000.0, 4475000.0
    roof = np.full((200, 200), np.nan, dtype=np.float32)
    roof[130:150, 50:70] = 625.0                           # a 25 m block at local x 50-70, y 50-70
    save(Grids(roof, np.full((100, 100), 600.0, dtype=np.float32), x0, y1), tmp_path / "grid", ["440-4475"])
    local = lambda a, b, c, d: lonlat_square(x0 + a, y1 - 200 + b, x0 + c, y1 - 200 + d)
    elements = [
        way(3, local(50, 50, 70, 70), {"building": "yes"}),
        way(1, local(100, 100, 120, 120), {"building": "house", "building:levels": "2"}),
        way(2, local(150, 10, 160, 20), {"building": "shed"}),             # no LiDAR, no tags: dropped
        way(4, local(5000, 5000, 5020, 5020), {"building": "yes"}),        # outside the outline
        way(5, local(10, 150, 30, 170), {"highway": "pedestrian"}),        # not a footprint
    ]
    outline = local(0, 0, 200, 200)
    (tmp_path / "osm.json").write_text(json.dumps({"elements": elements}))
    (tmp_path / "outline.json").write_text(json.dumps({"type": "Feature", "properties": {},
                                                       "geometry": mapping(outline)}))
    return ["--osm", str(tmp_path / "osm.json"), "--outline", str(tmp_path / "outline.json"),
            "--grid", str(tmp_path / "grid"), "--out", str(tmp_path / "out" / "heights.geojson")]


def test_build_writes_features_and_summary(tmp_path):
    assert build_heights.main(scene(tmp_path)) == 0
    features = json.loads((tmp_path / "out" / "heights.geojson").read_text())["features"]
    props = [f["properties"] for f in features]
    assert props == [
        {"osm_id": "way/1", "kind": "building", "h": 6.0, "h_max": None, "min_h": 0.0, "source": "osm"},
        {"osm_id": "way/3", "kind": "building", "h": 25.0, "h_max": 25.0, "min_h": 0.0, "source": "lidar"},
    ]
    summary = json.loads((tmp_path / "out" / "heights.summary.json").read_text())
    assert summary["counts"]["dropped"] == 1
    assert summary["counts"]["building_footprints"] == 3
    assert summary["inputs"]["lidar_tiles"] == ["440-4475"]
    assert len(summary["inputs"]["osm"]["sha256"]) == 64
    assert set(summary["inputs"]["grids"]) == {"ground_2m.npy", "roof_1m.npy"}
    assert {"numpy", "shapely", "pyproj", "proj"} <= set(summary["software"])


def test_same_inputs_give_the_same_bytes(tmp_path):
    args = scene(tmp_path)
    build_heights.main(args)
    first = (tmp_path / "out" / "heights.geojson").read_bytes()
    build_heights.main(args)
    assert (tmp_path / "out" / "heights.geojson").read_bytes() == first
