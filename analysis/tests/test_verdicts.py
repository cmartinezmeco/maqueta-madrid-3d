import pytest

from analysis.verdicts import verdicts


def base():
    return {
        "visitor_download_max_bytes": 17_000,
        "positions_interval_median_s": 20,
        "gap_pct": 1.2,
        "on_track_pct": 100.0,
        "cpu_cold_p95_ms": 0.9,
        "cpu_max_ms": 2.9,
        "emt_positions": True,
        "emt_fits_quota": False,
        "emt_redistribution": True,
        "fps_mean_median": 41.7,
        "fps_worst_min": 29,
    }


def test_each_piece_against_its_threshold():
    v = verdicts(base())
    assert v["tamaño"]["verdict"] == "sí"
    assert v["frecuencia"]["verdict"] == "sí"
    assert v["huecos"]["verdict"] == "sí"
    assert v["posiciones"]["verdict"] == "sí"
    assert v["cpu"]["verdict"] == "sí"
    assert v["emt"]["verdict"] == "no"
    assert v["3d"]["verdict"] == "sí"


@pytest.mark.parametrize(
    "key, value, piece",
    [
        ("visitor_download_max_bytes", 200_001, "tamaño"),
        ("positions_interval_median_s", 61, "frecuencia"),
        ("gap_pct", 5.01, "huecos"),
        ("on_track_pct", 94.9, "posiciones"),
        ("cpu_cold_p95_ms", 3.6, "cpu"),  # x2 margin: 7.2 > 7
        ("cpu_max_ms", 5.1, "cpu"),  # x2 margin: 10.2 > 10
        ("fps_mean_median", 29.9, "3d"),
        ("fps_worst_min", 23, "3d"),
    ],
)
def test_crossing_a_threshold_turns_the_verdict(key, value, piece):
    metrics = base()
    metrics[key] = value
    assert verdicts(metrics)[piece]["verdict"] == "no"


def test_limits_are_inclusive():
    metrics = base()
    metrics.update(visitor_download_max_bytes=200_000, positions_interval_median_s=60, gap_pct=5.0,
                   on_track_pct=95.0, cpu_cold_p95_ms=3.5, cpu_max_ms=5.0, fps_mean_median=30, fps_worst_min=24)
    assert {p: v["verdict"] for p, v in verdicts(metrics).items() if p != "emt"} == dict.fromkeys(
        ["tamaño", "frecuencia", "huecos", "posiciones", "cpu", "3d"], "sí")


def test_emt_needs_all_three_conditions():
    metrics = base()
    metrics.update(emt_positions=True, emt_fits_quota=True, emt_redistribution=True)
    assert verdicts(metrics)["emt"]["verdict"] == "sí"


def test_missing_measurement_is_pending_not_a_guess():
    metrics = base()
    del metrics["gap_pct"]
    assert verdicts(metrics)["huecos"]["verdict"] == "pendiente"
