import numpy as np
import pytest
from shapely.geometry import box

from lidar_grids import Grids
from measure import footprint_height, lidar_height, select_footprints

X0, Y1 = 440000.0, 4475000.0


def grids(roof_boxes=(), ground=600.0, size=200):
    """Flat ground and NaN roofs, except the given (x0, y0, x1, y1, z) boxes (local metres)."""
    roof = np.full((size, size), np.nan, dtype=np.float32)
    for x0, y0, x1, y1, z in roof_boxes:
        roof[size - y1:size - y0, x0:x1] = z  # rows go from north to south
    return Grids(roof, np.full((size // 2, size // 2), ground, dtype=np.float32), X0, Y1)


def at(x0, y0, x1, y1):
    """A footprint in local metres placed on the grid."""
    return box(X0 + x0, Y1 - 200 + y0, X0 + x1, Y1 - 200 + y1)


def test_a_20_m_box_on_flat_ground_measures_20_m():
    g = grids([(50, 50, 70, 70, 620.0)])
    measured = lidar_height(at(50, 50, 70, 70), g)
    assert measured.h == pytest.approx(20.0)
    assert measured.h_max == pytest.approx(20.0)
    assert measured.cells == 400


def test_p90_ignores_an_antenna_but_h_max_keeps_it():
    g = grids([(50, 50, 70, 70, 620.0), (60, 60, 61, 61, 660.0)])
    measured = lidar_height(at(50, 50, 70, 70), g)
    assert measured.h == pytest.approx(20.0)
    assert measured.h_max == pytest.approx(60.0)


def test_too_few_cells_or_no_ground_or_outside_gives_nothing():
    g = grids([(50, 50, 52, 52, 620.0)])
    assert lidar_height(at(50, 50, 52, 52), g) is None          # 4 cells
    no_ground = grids([(50, 50, 70, 70, 620.0)], ground=np.nan)
    assert lidar_height(at(50, 50, 70, 70), no_ground) is None
    assert lidar_height(at(190, 190, 230, 230), g) is None     # beyond the tiles


def test_footprint_falls_back_to_osm_and_marks_it():
    g = grids()
    assert footprint_height(at(50, 50, 70, 70), {"building:levels": "4"}, "building", g) == {
        "h": 12.0, "h_max": None, "min_h": 0.0, "source": "osm"}
    assert footprint_height(at(50, 50, 70, 70), {"building": "yes"}, "building", g) is None


def test_low_lidar_height_falls_back_to_osm():
    g = grids([(50, 50, 70, 70, 601.0)])  # 1 m: a wall or a car park roof, not a building height
    assert footprint_height(at(50, 50, 70, 70), {"height": "4"}, "building", g)["source"] == "osm"


def test_parts_keep_their_underside_and_impossible_parts_are_dropped():
    g = grids([(50, 50, 70, 70, 620.0)])
    part = footprint_height(at(50, 50, 70, 70), {"building:part": "yes", "min_height": "8"}, "part", g)
    assert part == {"h": 20.0, "h_max": 20.0, "min_h": 8.0, "source": "lidar"}
    assert footprint_height(at(50, 50, 70, 70), {"building:part": "yes", "min_height": "25"}, "part", g) is None
    building = footprint_height(at(50, 50, 70, 70), {"building": "yes", "min_height": "8"}, "building", g)
    assert building["min_h"] == 0.0


def test_parts_replace_their_building_and_the_rest_is_measured():
    building = ("b", at(0, 0, 100, 40))
    covering = [("p1", at(0, 0, 60, 40))]               # 60 % covered: rest of 40 x 40 m kept
    chosen, counts = select_footprints([building], covering, [])
    kinds = sorted((item, kind) for item, _, kind in chosen)
    assert kinds == [("b", "rest"), ("p1", "part")]
    rest = next(poly for item, poly, kind in chosen if kind == "rest")
    assert rest.area == pytest.approx(40 * 40 - 0.5 * 40, rel=0.01)
    assert counts["replaced_by_parts"] == 1 and counts["rest_pieces"] == 1


def test_parts_covering_under_half_leave_the_building_whole():
    chosen, counts = select_footprints([("b", at(0, 0, 100, 40))], [("p1", at(0, 0, 40, 40))], [])
    assert sorted(kind for _, _, kind in chosen) == ["building", "part"]
    assert counts["replaced_by_parts"] == 0


def test_tiny_rest_pieces_are_dropped():
    chosen, _ = select_footprints([("b", at(0, 0, 100, 40))], [("p1", at(0, 0, 99.5, 40))], [])
    assert [kind for _, _, kind in chosen] == ["part"]


def test_stadium_only_when_nothing_is_built_inside():
    empty = ("s1", at(0, 0, 100, 100))
    built = ("s2", at(100, 0, 200, 100))
    stands = [("b", at(100, 0, 200, 40))]                # 40 % of the second stadium
    chosen, counts = select_footprints(stands, [], [empty, built])
    assert sorted(item for item, _, kind in chosen if kind == "stadium") == ["s1"]
    assert counts["stadiums_used"] == 1


def test_podium_is_measured_around_the_tower_drawn_inside_it():
    from measure import visible_areas

    # A 60 x 60 m podium at 10 m with a 20 x 20 m tower at 80 m inside it (11 % of the podium).
    g = grids([(20, 20, 80, 80, 610.0), (40, 40, 60, 60, 680.0)])
    podium, tower = at(20, 20, 80, 80), at(40, 40, 60, 60)
    assert lidar_height(podium, g).h == pytest.approx(80.0)          # the whole outline sees the tower
    areas, trimmed = visible_areas([podium, tower])
    assert trimmed == 1 and areas[1] is tower
    tags = {"building:part": "yes"}
    assert footprint_height(podium, tags, "part", g, areas[0])["h"] == pytest.approx(10.0)
    assert footprint_height(tower, tags, "part", g, areas[1])["h"] == pytest.approx(80.0)


def test_neighbours_sharing_an_edge_are_not_on_top_of_each_other():
    from measure import visible_areas

    left, right = at(0, 0, 50, 20), at(50, 0, 60, 20)
    areas, trimmed = visible_areas([left, right])
    assert trimmed == 0 and areas == [left, right]


def test_little_left_around_the_shapes_on_top_falls_back_to_osm():
    from measure import visible_areas

    g = grids([(20, 20, 40, 40, 650.0)])
    outer, inner = at(20, 20, 40, 40), at(20.5, 20.5, 39.5, 39.5)
    areas, _ = visible_areas([outer, inner])
    props = footprint_height(outer, {"building": "yes", "height": "12"}, "building", g, areas[0])
    assert props["source"] == "osm" and props["h"] == 12.0


def test_rest_without_lidar_is_dropped_not_given_the_building_height():
    assert footprint_height(at(50, 50, 70, 70), {"building": "yes", "height": "90"}, "rest", grids()) is None


def test_outline_not_aligned_to_the_grid():
    g = grids([(50, 50, 70, 70, 620.0)])
    measured = lidar_height(at(50.6, 50.3, 69.4, 69.6), g)
    assert measured.h == pytest.approx(20.0)
    assert measured.cells == 18 * 20  # cell centres inside: x 51.5-68.5, y 50.5-69.5


def test_ground_window_is_clipped_at_the_north_west_corner():
    g = grids([(0, 190, 10, 200, 615.0)])  # a block in the very north-west corner of the grid
    assert lidar_height(at(0, 190, 10, 200), g).h == pytest.approx(15.0)


def test_several_rest_pieces():
    building = ("b", at(0, 0, 100, 40))
    # A cross of parts over the building leaves a rest in each corner.
    cross = [("p1", at(30, 0, 70, 40)), ("p2", at(0, 10, 100, 30))]
    chosen, counts = select_footprints([building], cross, [])
    rests = [poly for item, poly, kind in chosen if kind == "rest"]
    assert counts["rest_pieces"] == len(rests) == 4


def test_fully_covered_shape_falls_back_to_osm():
    from measure import visible_areas

    g = grids([(20, 20, 40, 40, 650.0)])
    outer = at(20, 20, 40, 40)
    halves = [at(20, 20, 30, 40), at(30, 20, 40, 40)]   # two parts on top cover all of it
    areas, _ = visible_areas([outer, *halves])
    assert areas[0].is_empty
    assert footprint_height(outer, {"building": "yes", "height": "30"}, "building", g, areas[0])["source"] == "osm"


def test_floors_drawn_one_above_another_are_not_measured_with_the_roof():
    from measure import visible_areas

    # Two floors with almost the same outline: ground floor to 4 m, upper floor from 4 m to 30 m.
    g = grids([(20, 20, 40, 40, 630.0)])
    low, high = at(20, 20, 40, 40), at(19.5, 19.5, 40.5, 40.5)   # the upper one is even a bit wider
    areas, _ = visible_areas([low, high], bases=[0.0, 4.0], tops=[4.0, 30.0])
    floor = footprint_height(low, {"building:part": "yes", "height": "4"}, "part", g, areas[0])
    assert floor == {"h": 4.0, "h_max": None, "min_h": 0.0, "source": "osm"}
    top = footprint_height(high, {"building:part": "yes", "height": "30", "min_height": "4"}, "part", g, areas[1])
    assert top["source"] == "lidar" and top["h"] == pytest.approx(30.0)


def test_a_lower_neighbour_is_not_on_top():
    from measure import visible_areas

    podium, annex = at(0, 0, 40, 40), at(30, 0, 70, 40)   # overlap of a quarter of each
    areas, trimmed = visible_areas([podium, annex], bases=[0.0, 0.0], tops=[10.0, 20.0])
    assert trimmed == 0


def test_slab_over_a_lower_small_part_is_not_trimmed_but_the_part_is():
    from measure import visible_areas

    slab, kiosk = at(0, 0, 40, 40), at(10, 10, 20, 20)   # slab from 10 to 20 m, kiosk up to 5 m under it
    areas, trimmed = visible_areas([slab, kiosk], bases=[10.0, 0.0], tops=[20.0, 5.0])
    assert areas[0] is slab                               # the kiosk is under the slab, not on top of it
    assert areas[1].is_empty                              # the slab hides the kiosk from the LiDAR
    assert trimmed == 1


def test_impossible_lidar_height_falls_back_to_osm_when_osm_has_one():
    # A floor of a leaning tower (Torres KIO): from above only a thin strip of it
    # shows, and LiDAR sees lower floors there (30 m), below its own underside
    # (38.2 m). OSM's own height is used instead of dropping the floor.
    g = grids([(50, 50, 70, 70, 630.0)])
    tags = {"building:part": "yes", "min_height": "38.2", "height": "42.5"}
    assert footprint_height(at(50, 50, 70, 70), tags, "part", g) == {"h": 42.5, "h_max": None, "min_h": 38.2, "source": "osm"}
    # Without a usable OSM height there is nothing to fall back to.
    assert footprint_height(at(50, 50, 70, 70), {"building:part": "yes", "min_height": "38.2", "height": "30"}, "part", g) is None
