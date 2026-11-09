import io

import polars as pl

from analysis.gtfs_static import madrid_routes, read_gtfs_table, shape_coverage

# Padded like the real Renfe files.
ROUTES = b"""route_id,route_short_name,route_long_name,route_type,route_color,route_text_color
10T0001C1  ,C1  ,Principe Pio  -Aeropuerto-T4  ,2,75B6E0,FFFFFF
10T0002C1  ,C1  ,Aeropuerto-T4  -Principe Pio  ,2,75B6E0,FFFFFF
10T0005C2  ,C2  ,Guadalajara  -Chamartin  ,2,00943D,FFFFFF
10B0001C2  ,C2  ,Bus replacement ,3,00943D,FFFFFF
40T0013C6  ,C6  ,Valencia  -Castello  ,2,000000,FFFFFF
"""
TRIPS = b"""route_id,service_id,trip_id,trip_headsign,wheelchair_accessible,block_id,shape_id
10T0001C1,1011D,1011D19799C1,       ,1,1011D19799,10_C1
10T0002C1,1011D,1011D19800C1,       ,1,1011D19800,10_C1_INV
10T0005C2,1011D,1011D20001C2,       ,1,1011D20001,10_C2
10T0005C2,1011D,1011D20002C2,       ,1,1011D20002,
40T0013C6,4011D,4011D30001C6,       ,1,4011D30001,40_C6
"""
SHAPES = b"""shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence
10_C1,40.41,-3.72,1
10_C1,40.42,-3.71,2
10_C1_INV,40.42,-3.71,1
10_C1_INV,40.41,-3.72,2
40_C6,39.98,-0.05,1
"""


def table(raw: bytes) -> pl.DataFrame:
    return read_gtfs_table(io.BytesIO(raw))


def test_read_strips_padding_in_names_and_values():
    routes = table(ROUTES)
    assert "route_text_color" in routes.columns
    assert routes["route_id"][0] == "10T0001C1"
    assert routes["route_short_name"][0] == "C1"


def test_madrid_routes_keeps_rail_routes_of_the_madrid_area_only():
    routes = madrid_routes(table(ROUTES))
    assert routes["route_id"].to_list() == ["10T0001C1", "10T0002C1", "10T0005C2"]


def test_shape_coverage_per_line():
    coverage = shape_coverage(table(ROUTES), table(TRIPS), table(SHAPES))
    rows = {row["line"]: row for row in coverage.iter_rows(named=True)}

    assert set(rows) == {"C1", "C2"}
    assert rows["C1"]["trips"] == 2
    assert rows["C1"]["trips_without_shape"] == 0
    assert rows["C1"]["shape_ids"] == ["10_C1", "10_C1_INV"]
    assert rows["C1"]["missing_shape_ids"] == []
    assert rows["C1"]["points"] == 4

    # C2: one trip has no shape_id and the other points to a shape that does not exist.
    assert rows["C2"]["trips_without_shape"] == 1
    assert rows["C2"]["missing_shape_ids"] == ["10_C2"]
    assert rows["C2"]["points"] == 0
