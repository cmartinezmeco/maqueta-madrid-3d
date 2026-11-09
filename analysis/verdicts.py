"""Yes/no per piece, applying the thresholds of spec 001 (RF-13, 15, 17, 22, 25, 31, 35).

A missing measurement yields "pendiente": nothing is guessed (principle 3).
"""

from __future__ import annotations

CPU_MARGIN = 2  # the laptop is not the ingestion service (plan, section 3)


def _piece(ok: bool | None, value, rule: str) -> dict:
    verdict = "pendiente" if ok is None else ("sí" if ok else "no")
    return {"verdict": verdict, "value": value, "rule": rule}


def _get(metrics: dict, *keys):
    values = [metrics.get(k) for k in keys]
    return None if any(v is None for v in values) else values


def verdicts(metrics: dict) -> dict:
    out = {}

    v = _get(metrics, "visitor_download_max_bytes")
    out["tamaño"] = _piece(None if v is None else v[0] <= 200_000, v and v[0],
                           "máximo descargado por actualización ≤ 200 KB")

    v = _get(metrics, "positions_interval_median_s")
    out["frecuencia"] = _piece(None if v is None else v[0] <= 60, v and v[0],
                               "mediana del intervalo de publicación en servicio ≤ 60 s")

    v = _get(metrics, "gap_pct")
    out["huecos"] = _piece(None if v is None else v[0] <= 5, v and v[0],
                           "tiempo en hueco del feed o de Madrid ≤ 5 % del servicio")

    v = _get(metrics, "on_track_pct")
    out["posiciones"] = _piece(None if v is None else v[0] >= 95, v and v[0],
                               "≥ 95 % de las posiciones a ≤ 50 m de la vía")

    v = _get(metrics, "cpu_cold_p95_ms", "cpu_max_ms")
    out["cpu"] = _piece(
        None if v is None else (v[0] * CPU_MARGIN <= 7 and v[1] * CPU_MARGIN <= 10),
        v,
        f"p95 ≤ 7 ms y máximo ≤ 10 ms, con margen ×{CPU_MARGIN}",
    )

    v = _get(metrics, "emt_positions", "emt_fits_quota", "emt_redistribution")
    out["emt"] = _piece(None if v is None else all(v), v,
                        "posiciones, cabe en la cuota con una instantánea por minuto y se puede redistribuir")

    v = _get(metrics, "fps_mean_median", "fps_worst_min")
    out["3d"] = _piece(None if v is None else (v[0] >= 30 and v[1] >= 24), v,
                       "mediana del fps medio ≥ 30 y peor tramo de 1 s ≥ 24")
    return out
