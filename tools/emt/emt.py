"""Small client and pure helpers for the EMT Madrid MobilityLabs API (spec 001, RF-27 to RF-31).

Only the standard library. Credentials come from the local .env file and are never
printed: the login response repeats the user name and token in its description.
"""

from __future__ import annotations

import json
import math
import urllib.error
import urllib.request
from pathlib import Path

BASE_URL = "https://openapi.emtmadrid.es"
USER_AGENT = "maqueta-madrid-3d/0.1"
FAR_AWAY = 999999  # the API's "more than 45 min" (90 for night lines)
OK_CODES = {"00", "01"}
ARRIVALS_BODY = {
    "cultureInfo": "ES",
    "Text_StopRequired_YN": "N",
    "Text_EstimationsRequired_YN": "Y",
    "Text_IncidencesRequired_YN": "N",
}


class EmtError(RuntimeError):
    def __init__(self, message: str, code: str | None = None):
        super().__init__(message)
        self.code = code


def load_env(path: Path) -> dict[str, str]:
    env = {}
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            env[key.strip()] = value.strip()
    return env


def check_response(body: dict) -> None:
    """The API answers HTTP 200 even on errors: the outcome is the JSON `code`."""
    code = str(body.get("code"))
    if code not in OK_CODES:
        raise EmtError(f"EMT API error code {code}: {body.get('description', '')[:120]}", code=code)


def parse_json_body(raw: bytes) -> dict:
    """Error pages from a proxy may not be JSON; report them as an API error, not a crash."""
    try:
        return json.loads(raw or b"{}")
    except json.JSONDecodeError as exc:
        raise EmtError(f"EMT API answered with a non-JSON body: {raw[:80]!r}") from exc


def parse_arrivals(body: dict) -> list[dict]:
    """Flatten an arrivals response into one row per (stop, line, bus)."""
    rows = []
    for block in body.get("data") or []:
        for item in (block or {}).get("Arrive") or []:
            coords = ((item.get("geometry") or {}).get("coordinates")) or [None, None]
            eta, distance = item.get("estimateArrive"), item.get("DistanceBus")
            rows.append(
                {
                    "line": str(item.get("line")),
                    "stop": str(item.get("stop")),
                    "bus": item.get("bus"),
                    "destination": item.get("destination"),
                    "lon": coords[0],  # GeoJSON order is [longitude, latitude]
                    "lat": coords[1],
                    "eta_s": None if eta in (None, FAR_AWAY) else eta,
                    "distance_m": None if distance in (None, FAR_AWAY) else distance,
                }
            )
    return rows


def buses_by_stop(responses: dict[str, dict]) -> dict[str, set[tuple[str, int]]]:
    return {stop: {(r["line"], r["bus"]) for r in parse_arrivals(body)} for stop, body in responses.items()}


def greedy_cover(seen: dict[str, set]) -> list[str]:
    """A small set of stops that together see every bus (greedy set cover)."""
    remaining = set().union(*seen.values()) if seen else set()
    chosen = []
    while remaining:
        stop = max(seen, key=lambda s: len(seen[s] & remaining))
        gain = seen[stop] & remaining
        if not gain:
            break
        chosen.append(stop)
        remaining -= gain
    return chosen


def lines_within_quota(daily_quota: int, calls_per_line: int, interval_s: float) -> int:
    """How many lines fit in the daily quota at one snapshot every `interval_s` seconds."""
    if calls_per_line <= 0:
        return 0
    return math.floor(daily_quota / (calls_per_line * 86_400 / interval_s))


class EmtClient:
    def __init__(self, env: dict[str, str]):
        self.env = env
        self.token: str | None = None
        self.api_counter: dict = {}
        self.app_login_code: str | None = None  # set when the app credentials are rejected

    def _request(self, method: str, path: str, headers: dict, body: dict | None = None) -> dict:
        data = json.dumps(body).encode() if body is not None else None
        all_headers = {**headers, "User-Agent": USER_AGENT}
        if data is not None:
            all_headers["Content-Type"] = "application/json"
        request = urllib.request.Request(BASE_URL + path, data=data, headers=all_headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                payload = json.load(response)
        except urllib.error.HTTPError as exc:
            payload = parse_json_body(exc.read())
        check_response(payload)
        return payload

    def login(self) -> None:
        if self.env.get("EMT_CLIENT_ID") and self.env.get("EMT_PASS_KEY"):
            headers = {"X-ClientId": self.env["EMT_CLIENT_ID"], "passKey": self.env["EMT_PASS_KEY"]}
            try:
                self._store_login(self._request("GET", "/v3/mobilitylabs/user/login/", headers))
                return
            except EmtError as exc:
                # The API answers code 84 when it does not accept the app: fall back to the account.
                self.app_login_code = exc.code or "unknown"
        headers = {"email": self.env.get("EMT_EMAIL", ""), "password": self.env.get("EMT_PASSWORD", "")}
        self._store_login(self._request("GET", "/v3/mobilitylabs/user/login/", headers))

    def _store_login(self, payload: dict) -> None:
        data = payload["data"][0]
        self.token = data["accessToken"]
        self.api_counter = {k: data.get("apiCounter", {}).get(k) for k in ("current", "dailyUse")}

    def line_stops(self, line: str, direction: int) -> list[dict]:
        payload = self._request("GET", f"/v1/transport/busemtmad/lines/{line}/stops/{direction}/",
                                {"accessToken": self.token})
        return payload["data"][0]["stops"]

    def arrivals(self, stop: str, line: str = "all") -> dict:
        return self._request("POST", f"/v2/transport/busemtmad/stops/{stop}/arrives/{line}/",
                             {"accessToken": self.token}, ARRIVALS_BODY)
