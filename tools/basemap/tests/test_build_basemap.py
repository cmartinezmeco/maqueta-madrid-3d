import json

import pytest
from shapely.geometry import LineString, Point, Polygon, box, shape, mapping

from build_basemap import (
    LANDMARKS,
    roof_ids,
    building_features,
    by_distance,
    far_building,
    classify,
    clip,
    display_name,
    label_features,
    osm_places,
    tone,
    track_features,
    forget_command,
)

AREA = box(-3.72, 40.40, -3.66, 40.45)  # stands in for the M-30 outline


def way(geometry: list[tuple[float, float]], **tags: str) -> dict:
    return {"type": "way", "id": 1, "tags": tags, "geometry": [{"lon": x, "lat": y} for x, y in geometry]}


SQUARE = [(-3.70, 40.42), (-3.69, 40.42), (-3.69, 40.43), (-3.70, 40.43), (-3.70, 40.42)]


class TestClassify:
    @pytest.mark.parametrize(
        "tags, expected",
        [
            ({"natural": "water"}, ("water", None)),
            ({"waterway": "river"}, ("water", None)),
            ({"leisure": "park"}, ("green", "park")),
            ({"landuse": "grass"}, ("green", "park")),
            ({"natural": "wood"}, ("green", "wood")),
            ({"landuse": "forest"}, ("green", "wood")),
            ({"highway": "primary"}, ("roads", "major")),
            ({"highway": "motorway_link"}, ("roads", "major")),
            ({"highway": "residential"}, ("roads", "minor")),
            ({"highway": "pedestrian"}, ("roads", "minor")),
            ({"highway": "footway"}, None),
            ({"building": "yes"}, None),
        ],
    )
    def test_layers_and_classes(self, tags, expected):
        assert classify(tags) == expected


class TestClip:
    def test_keeps_only_the_part_inside_the_area(self):
        line = LineString([(-3.75, 40.42), (-3.70, 40.42)])
        clipped = clip(line, AREA)
        assert clipped.bounds[0] == pytest.approx(-3.72)

    def test_drops_what_is_outside(self):
        assert clip(Point(-3.80, 40.42), AREA) is None


class TestBuildings:
    def heights(self):
        return {
            "type": "FeatureCollection",
            "features": [
                {"type": "Feature", "properties": {"osm_id": "way/2", "kind": "building", "h": 33.24, "h_max": 36.2, "min_h": 0.0, "source": "lidar"},
                 "geometry": {"type": "Polygon", "coordinates": [SQUARE]}},
                {"type": "Feature", "properties": {"osm_id": "way/3", "kind": "part", "h": 12.0, "h_max": 12.0, "min_h": 4.5, "source": "osm"},
                 "geometry": {"type": "Polygon", "coordinates": [[(-3.80, 40.42), (-3.79, 40.42), (-3.79, 40.43), (-3.80, 40.42)]]}},
            ],
        }

    def test_keeps_height_base_tone_and_drops_the_rest(self):
        features = building_features(self.heights(), AREA, landmark_shapes=[])
        assert len(features) == 1  # the second one is outside the area
        props = features[0]["properties"]
        assert props == {"h": 33.2, "b": 0.0, "t": tone(shape(features[0]["geometry"]).representative_point())}

    def test_marks_the_pieces_of_a_landmark(self):
        landmark = Polygon(SQUARE).buffer(0.001)
        features = building_features(self.heights(), AREA, landmark_shapes=[landmark])
        assert features[0]["properties"]["lm"] == 1

    def test_marks_loose_roofs(self):
        # building=roof in OSM: platform canopies, bus shelters, petrol stations.
        features = building_features(self.heights(), AREA, landmark_shapes=[], roof_ids={"way/2"})
        assert features[0]["properties"]["roof"] == 1
        assert "roof" not in building_features(self.heights(), AREA, landmark_shapes=[])[0]["properties"]

    def test_tone_depends_only_on_position(self):
        p = Point(-3.6950, 40.4250)
        assert tone(p) == tone(Point(-3.6950, 40.4250))
        assert 0 <= tone(p) < 6
        assert len({tone(Point(-3.70 + i * 0.0003, 40.42)) for i in range(40)}) == 6

    def test_landmarks_are_the_nine_approved_monuments(self):
        assert len(LANDMARKS) == 9


def building(width_m: float, depth_m: float, **properties) -> dict:
    east, north = width_m / (111_320 * 0.7615), depth_m / 111_320
    ring = [(-3.70, 40.41), (-3.70 + east, 40.41), (-3.70 + east, 40.41 + north), (-3.70, 40.41 + north), (-3.70, 40.41)]
    return {"type": "Feature", "properties": {"h": 12.0, "b": 0.0, "t": 3, **properties}, "geometry": mapping(Polygon(ring))}


class TestFarBuildings:
    def test_keep_their_height_and_tone_and_lose_the_details_under_6_m(self):
        plain = building(30, 20)
        ring = list(plain["geometry"]["coordinates"][0])
        notch = (ring[0][0] + 0.00001, (ring[0][1] + ring[3][1]) / 2)  # under 1 m deep
        detailed = {**plain, "geometry": mapping(Polygon([*ring[:4], notch, ring[4]]))}
        far = far_building(detailed)
        assert far["properties"] == {"h": 12.0, "b": 0.0, "t": 3, "far": 1}
        assert len(far["geometry"]["coordinates"][0]) == 5
        assert shape(far["geometry"]).area == pytest.approx(shape(plain["geometry"]).area, rel=0.05)

    def test_the_ones_smaller_than_a_pixel_are_left_out(self):
        assert far_building(building(7, 8)) is None
        assert far_building(building(8, 8)) is not None

    def test_landmarks_stay_as_they_are(self):
        landmark = building(5, 5, lm=1)
        assert far_building(landmark)["geometry"] == landmark["geometry"]

    def test_from_close_up_nothing_changes(self):
        buildings = [building(30, 20), building(3, 3)]
        both = by_distance(buildings)
        assert [feature for feature in both if "far" not in feature["properties"]] == buildings
        assert len(both) == 3


class TestLabels:
    @pytest.mark.parametrize(
        "raw, expected",
        [
            ("Madrid-Atocha Cercanías", "Atocha"),
            ("Madrid-Chamartín-Clara Campoamor", "Chamartín"),
            ("Madrid-Nuevos Ministerios", "Nuevos Ministerios"),
            ("Madrid-Recoletos", "Recoletos"),
            ("Méndez Álvaro P.V.", "Méndez Álvaro"),
            ("Madrid-Príncipe Pío", "Príncipe Pío"),
        ],
    )
    def test_station_names_are_shortened(self, raw, expected):
        assert display_name(raw) == expected

    def test_kinds_follow_the_approved_hierarchy(self):
        stops = {
            "18000": {"name": "Madrid-Atocha Cercanías", "lat": 40.4066, "lon": -3.6893},
            "18001": {"name": "Madrid-Recoletos", "lat": 40.4232, "lon": -3.6911},
            "99999": {"name": "Far away", "lat": 41.0, "lon": -1.0},
        }
        places = [{"name": "Sol", "kind": "anchor", "lon": -3.7035, "lat": 40.4169}]
        features = label_features(stops, places, AREA)
        by_name = {f["properties"]["name"]: f["properties"]["kind"] for f in features}
        assert by_name == {"Atocha": "node", "Recoletos": "station", "Sol": "anchor"}

    def test_a_station_named_like_a_place_is_labelled_once_as_the_place(self):
        stops = {"18101": {"name": "Sol", "lat": 40.4169, "lon": -3.7035}}
        places = [{"name": "Sol", "kind": "anchor", "lon": -3.7035, "lat": 40.4169}]
        assert [f["properties"]["name"] for f in label_features(stops, places, AREA)] == ["Sol"]


class TestPlaces:
    def element(self, kind, name, geometry):
        if kind == "node":
            return {"type": "node", "id": 9, "lon": geometry[0], "lat": geometry[1], "tags": {"name": name}}
        return way(geometry, name=name)

    def everything(self, **overrides):
        base = {
            "Puerta del Sol": [("way", [(-3.704, 40.416), (-3.703, 40.416), (-3.703, 40.417), (-3.704, 40.416)])],
            "Parque del Retiro": [("way", SQUARE)],
            "Madrid Río": [("way", [(-3.72, 40.40), (-3.71, 40.41)])],
            "Bernabéu": [("node", (-3.6906, 40.4523)), ("way", [(-3.689, 40.452), (-3.687, 40.452), (-3.687, 40.454), (-3.689, 40.452)])],
            "Palacio Real": [("way", [(-3.715, 40.417), (-3.713, 40.417), (-3.713, 40.419), (-3.715, 40.417)])],
            "Puerta de Alcalá": [("node", (-3.6886, 40.4199))],
            "Puerta de Europa Este": [("way", [(-3.6885, 40.4665), (-3.6880, 40.4665), (-3.6880, 40.4670), (-3.6885, 40.4665)])],
            "Puerta de Europa Oeste": [("way", [(-3.6902, 40.4668), (-3.6897, 40.4668), (-3.6897, 40.4673), (-3.6902, 40.4668)])],
        }
        base.update(overrides)
        return [self.element(kind, name, g) for name, items in base.items() for kind, g in items]

    def test_prefers_polygons_to_nodes_with_the_same_name(self):
        places = {p["name"]: p for p in osm_places(self.everything())}
        assert places["Bernabéu"]["lat"] > 40.452  # the stadium, not the stop node at 40.4523
        assert places["Bernabéu"]["lon"] > -3.689

    def test_joins_the_two_kio_towers(self):
        kio = next(p for p in osm_places(self.everything()) if p["name"] == "Torres KIO")
        assert -3.690 < kio["lon"] < -3.688

    def test_every_approved_place_must_exist(self):
        with pytest.raises(SystemExit, match="Bernabéu"):
            osm_places(self.everything(**{"Bernabéu": []}))


class TestTracks:
    def test_tracks_are_cut_at_the_edge_of_the_table(self):
        tracks = {"segments": [
            {"lines": ["C7"], "tunnel": False, "coords": [[-3.80, 40.42], [-3.70, 40.42]]},
            {"lines": ["C3", "C4"], "tunnel": True, "coords": [[-3.69, 40.41], [-3.69, 40.43]]},
            {"lines": ["C9"], "tunnel": False, "coords": [[-3.90, 40.60], [-3.89, 40.61]]},
        ]}
        features = track_features(tracks, AREA)
        assert [f["properties"] for f in features] == [
            {"label": "C7", "tunnel": 0},
            {"label": "C3 · C4", "tunnel": 1},
        ]
        assert shape(features[0]["geometry"]).bounds[0] == pytest.approx(-3.72)


class TestTrackLabels:
    def test_branches_with_the_same_colour_are_named_once_and_in_order(self):
        tracks = {"segments": [{"lines": ["C8b", "C4a", "C10", "C4", "C8a", "C4b", "C2"], "tunnel": False,
                                "coords": [[-3.70, 40.42], [-3.69, 40.42]]}]}
        assert track_features(tracks, AREA)[0]["properties"]["label"] == "C2 · C4 · C8 · C10"


class TestRoofIds:
    def test_finds_roofs_and_roof_parts(self):
        elements = [
            {"type": "way", "id": 1, "tags": {"building": "roof"}},
            {"type": "way", "id": 2, "tags": {"building:part": "roof"}},
            {"type": "way", "id": 3, "tags": {"building": "yes", "roof:shape": "flat"}},
            {"type": "relation", "id": 4, "tags": {"building": "roof"}},
        ]
        assert roof_ids(elements) == {"way/1", "way/2", "relation/4"}


def test_the_tiles_do_not_say_which_folders_they_were_made_in(tmp_path):
    metadata = tmp_path / "metadata.json"
    metadata.write_text('{"name": "Maqueta", "attribution": "© OSM", "generator_options": "tippecanoe /home/someone"}')
    forget_command(metadata)
    assert json.loads(metadata.read_text()) == {"name": "Maqueta", "attribution": "© OSM"}
