import json
from pathlib import Path

import pytest
from shapely.geometry import LineString, Polygon

from build_tracks import (
    PROJECTOR,
    RailGraph,
    RouteError,
    build_route,
    clip_stations,
    shared_segments,
    stations_on_shape,
)

ROOT = Path(__file__).resolve().parents[3]

# A small synthetic network around a point of Madrid, built in metres.
#
#   B: y=800  b0 ── b1 ── … ── b10        (second corridor, 800 m north)
#             │                  │
#   A: y=0    a0 ── a1 ── … ── a10        (first corridor; a4–a6 in a tunnel)
#             │                  │
#   A': y=4   p0 ── … ── p10              (parallel track, linked by crossovers)


def lonlat(x: float, y: float) -> list[float]:
    return list(PROJECTOR.to_lonlat(x, y))


class Net:
    def __init__(self):
        self.elements = []
        self.nodes = {}
        self.next_way = 1

    def node(self, name: str, x: float, y: float):
        self.nodes[name] = (len(self.nodes) + 1, lonlat(x, y))

    def way(self, names: list[str], **tags: str):
        ids = [self.nodes[n][0] for n in names]
        geometry = [{"lon": self.nodes[n][1][0], "lat": self.nodes[n][1][1]} for n in names]
        self.elements.append(
            {"type": "way", "id": self.next_way, "nodes": ids, "geometry": geometry, "tags": {"railway": "rail", **tags}}
        )
        self.next_way += 1


def network(*, link_b=True, tunnel=True):
    net = Net()
    for i in range(11):
        net.node(f"a{i}", i * 100, 0)
        net.node(f"b{i}", i * 100, 800)
        net.node(f"p{i}", i * 100, 4)
    net.way(["a0", "a1", "a2", "a3", "a4"])
    net.way(["a4", "a5", "a6"], **({"tunnel": "yes"} if tunnel else {}))
    net.way(["a6", "a7", "a8", "a9", "a10"])
    net.way([f"b{i}" for i in range(11)])
    if link_b:
        net.way(["a0", "b0"])
        net.way(["a10", "b10"])
    net.way([f"p{i}" for i in range(11)])
    net.way(["a2", "p3"], service="crossover")
    net.way(["p7", "a8"], service="crossover")
    net.way(["a5", "a5"], service="yard")  # degenerate, must be ignored safely
    return RailGraph.from_overpass(net.elements)


def shape(*points: tuple[float, float]) -> LineString:
    return LineString(points)


STATIONS = [("S0", (0, 0)), ("S5", (500, 0)), ("S10", (1000, 0))]


class TestRoute:
    def test_follows_the_corridor_closest_to_renfe_shape(self):
        graph = network()
        near_a = build_route(graph, shape((0, 30), (1000, 30)), STATIONS[::2])
        assert max(y for _, y in near_a.xy) < 10
        near_b = build_route(graph, shape((0, 0), (0, 780), (1000, 780), (1000, 0)), STATIONS[::2])
        assert max(y for _, y in near_b.xy) == pytest.approx(800, abs=1)

    def test_does_not_zigzag_onto_a_parallel_track(self):
        route = build_route(network(), shape((0, 2), (1000, 2)), STATIONS[::2])
        assert all(abs(y) < 1 for _, y in route.xy)  # stays on A, never crosses to A' at y=4

    def test_measures_stations_in_order_along_the_route(self):
        route = build_route(network(), shape((0, 0), (1000, 0)), STATIONS)
        assert [stop for stop, _ in route.stations] == ["S0", "S5", "S10"]
        assert [m for _, m in route.stations] == pytest.approx([0, 500, 1000], abs=1)
        assert route.length == pytest.approx(1000, abs=1)

    def test_marks_the_tunnel_stretch(self):
        route = build_route(network(), shape((0, 0), (1000, 0)), STATIONS[::2])
        assert route.tunnels == [pytest.approx((400, 600), abs=1)]
        assert build_route(network(tunnel=False), shape((0, 0), (1000, 0)), STATIONS[::2]).tunnels == []

    def test_chooses_each_station_platform_looking_at_the_whole_route(self):
        # Station M has two platforms 30 m apart, on two tracks that split at S0:
        # a dead end (the cheapest to reach) and the track that goes on to S2.
        # Going back to S0 to switch tracks falls outside the corridor of the
        # next leg, as at Nuevos Ministerios with the Sol and Recoletos tunnels.
        net = Net()
        net.node("s0", 0, 0)
        net.node("dead1", 2500, 0)
        net.node("m_dead", 5000, 0)
        net.node("through1", 2500, 30)
        net.node("m_through", 5000, 30)
        net.node("s2", 10000, 30)
        net.way(["s0", "dead1", "m_dead"])
        net.way(["s0", "through1", "m_through", "s2"])
        graph = RailGraph.from_overpass(net.elements)
        renfe = shape((0, 0), (5000, 0), (10000, 30))
        route = build_route(graph, renfe, [("S0", (0, 0)), ("M", (5000, 0)), ("S2", (10000, 30))])
        assert [stop for stop, _ in route.stations] == ["S0", "M", "S2"]
        assert route.xy[-1] == pytest.approx((10000, 30))
        assert route.length == pytest.approx(10000, abs=5)  # straight on, no going back

    def test_refuses_to_invent_a_route_when_the_tracks_are_cut(self):
        graph = network(link_b=False)
        with pytest.raises(RouteError, match="S0"):
            build_route(graph, shape((0, 800), (1000, 800)), [("S0", (0, 800)), ("Sx", (500, 0))], max_snap_m=150)

    def test_refuses_a_station_far_from_every_track(self):
        with pytest.raises(RouteError, match="far"):
            build_route(network(), shape((0, 0), (1000, 0)), [("S0", (0, 0)), ("Far", (500, 400))], max_snap_m=150)


class TestStations:
    def test_orders_stops_along_the_shape_and_measures_them(self):
        line = shape((0, 0), (1000, 0))
        stops = {"late": (900, 20), "early": (100, -10), "mid": (500, 5)}
        assert stations_on_shape(line, stops) == [("early", pytest.approx(100)), ("mid", pytest.approx(500)), ("late", pytest.approx(900))]

    def test_keeps_the_stretch_that_touches_the_area_plus_one_station_each_side(self):
        line = shape((0, 0), (1000, 0))
        ordered = [(f"S{i}", i * 100.0) for i in range(11)]
        area = Polygon([(350, -50), (650, -50), (650, 50), (350, 50)])
        assert [s for s, _ in clip_stations(line, ordered, area)] == ["S3", "S4", "S5", "S6", "S7"]

    def test_keeps_a_stretch_that_crosses_the_area_without_stopping(self):
        line = shape((0, 0), (1000, 0))
        ordered = [("S0", 0.0), ("S10", 1000.0)]
        area = Polygon([(400, -50), (600, -50), (600, 50), (400, 50)])
        assert [s for s, _ in clip_stations(line, ordered, area)] == ["S0", "S10"]

    def test_line_far_from_the_area_is_dropped(self):
        line = shape((0, 0), (1000, 0))
        area = Polygon([(0, 500), (100, 500), (100, 600), (0, 600)])
        assert clip_stations(line, [("S0", 0.0), ("S10", 1000.0)], area) == []


class TestSharedSegments:
    def test_tells_which_lines_run_on_each_stretch(self):
        graph = network()
        c1 = build_route(graph, shape((0, 0), (1000, 0)), STATIONS[::2])
        c2 = build_route(graph, shape((0, 0), (500, 0)), STATIONS[:2])
        segments = shared_segments(graph, {"C1": [c1], "C2": [c2]})
        by_lines = {}
        for segment in segments:
            by_lines.setdefault((tuple(segment["lines"]), segment["tunnel"]), 0.0)
            by_lines[(tuple(segment["lines"]), segment["tunnel"])] += LineString(segment["xy"]).length
        assert by_lines == {
            (("C1", "C2"), False): pytest.approx(400, abs=1),
            (("C1", "C2"), True): pytest.approx(100, abs=1),
            (("C1",), True): pytest.approx(100, abs=1),
            (("C1",), False): pytest.approx(400, abs=1),
        }


TRACKS = ROOT / "workers/web/static/tracks.json"


@pytest.fixture(scope="module")
def tracks():
    return json.loads(TRACKS.read_text())


@pytest.mark.skipif(not TRACKS.exists(), reason="tracks.json not built yet")
class TestRealTracks:
    """Checks on the committed tracks.json, built from the real GTFS and OSM."""

    def test_every_line_through_the_m30_has_both_directions(self, tracks):
        lines = {route["line"] for route in tracks["routes"].values()}
        assert lines >= {"C1", "C2", "C3", "C4a", "C4b", "C5", "C7", "C8a", "C8b", "C10"}
        assert "C9" not in lines
        for shape_id in tracks["routes"]:
            assert (shape_id[:-4] if shape_id.endswith("_INV") else shape_id + "_INV") in tracks["routes"]

    def test_routes_pass_their_stations_in_order_and_stay_close_to_renfe(self, tracks):
        for shape_id, route in tracks["routes"].items():
            real, renfe = route["real"], route["renfe"]
            assert [s["stop"] for s in real["stations"]] == [s["stop"] for s in renfe["stations"]], shape_id
            measures = [s["m"] for s in real["stations"]]
            assert measures == sorted(measures), shape_id
            assert 0.85 < real["m"][-1] / renfe["m"][-1] < 1.15, shape_id
            # Renfe's shapes cut corners where there is no track (C5 south of
            # Atocha, up to ~380 m); the route follows the track.
            assert route["check"]["p95FromRenfeM"] < 300, shape_id
            assert route["check"]["maxFromRenfeM"] < 400, shape_id

    def test_lines_through_the_two_tunnels_take_their_own(self, tracks):
        # Sol tunnel (C3, C4) and Recoletos tunnel (C2, C7, C10) between Atocha and Nuevos Ministerios.
        sol = [s["stop"] for s in tracks["routes"]["10_C3"]["real"]["stations"]]
        recoletos = [s["stop"] for s in tracks["routes"]["10_C2_INV"]["real"]["stations"]]
        assert "18101" in sol and "18001" not in sol  # Sol
        assert "18001" in recoletos and "18101" not in recoletos  # Recoletos

    def test_c1_only_reaches_chamartin(self, tracks):
        # On 11/11/2026 Renfe's C1 shape covers Chamartín–Airport T4 only; the
        # few C1 trips from Atocha (1 %) run beyond it and cannot be placed.
        stops = [s["stop"] for s in tracks["routes"]["10_C1"]["real"]["stations"]]
        assert stops[0] == "17000"
