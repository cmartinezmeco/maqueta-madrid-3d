import json
import math
from pathlib import Path

import pytest

from emt import (
    EmtClient,
    EmtError,
    buses_by_stop,
    check_response,
    greedy_cover,
    lines_within_quota,
    load_env,
    parse_arrivals,
    parse_json_body,
)

FIXTURE = Path(__file__).resolve().parents[3] / "test" / "fixtures" / "emt" / "arrives-stop85-all-20261109T094002Z.json"


def arrival(line, stop, bus, lon=-3.7, lat=40.4, eta=120, distance=500, destination="X"):
    return {"line": line, "stop": stop, "bus": bus, "destination": destination,
            "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "estimateArrive": eta, "DistanceBus": distance}


def response(arrivals, code="00"):
    return {"code": code, "data": [{"Arrive": arrivals}]}


def test_load_env_ignores_comments_and_blank_lines(tmp_path):
    path = tmp_path / ".env"
    path.write_text("# comment\n\nEMT_EMAIL = me@example.org \nEMPTY=\n")
    assert load_env(path) == {"EMT_EMAIL": "me@example.org", "EMPTY": ""}


def test_parse_real_all_lines_response():
    rows = parse_arrivals(json.loads(FIXTURE.read_text()))
    assert len(rows) == 14
    assert {r["line"] for r in rows} == {"119", "27", "34", "36", "41", "C03", "C2"}
    for r in rows:
        assert 40.3 < r["lat"] < 40.6  # GeoJSON is [lon, lat]: not swapped
        assert -3.9 < r["lon"] < -3.5
        assert isinstance(r["bus"], int)


def test_far_estimates_become_unknown():
    [row] = parse_arrivals(response([arrival("27", "86", 1, eta=999999, distance=999999)]))
    assert row["eta_s"] is None
    assert row["distance_m"] is None


def test_arrival_without_geometry_is_kept_without_position():
    item = arrival("27", "86", 1)
    item["geometry"] = None
    [row] = parse_arrivals(response([item]))
    assert row["lat"] is None and row["lon"] is None


def test_errors_are_detected_from_the_json_code_not_http():
    check_response({"code": "00"})
    check_response({"code": "01"})
    with pytest.raises(EmtError, match="80"):
        check_response({"code": "80", "description": "token expired"})
    with pytest.raises(EmtError, match="97"):
        check_response({"code": "97", "description": "Body parameters may not be null"})


def test_buses_by_stop_and_greedy_cover():
    sweep = {
        "86": response([arrival("27", "86", 542), arrival("27", "86", 576)]),
        "87": response([arrival("27", "87", 576), arrival("27", "87", 585)]),
        "66": response([arrival("27", "66", 536), arrival("27", "66", 585)]),
        "50": response([arrival("27", "50", 536), arrival("27", "50", 579)]),
        "5602": response([arrival("27", "5602", 579), arrival("27", "5602", 581)]),
    }
    seen = buses_by_stop(sweep)
    assert seen["86"] == {("27", 542), ("27", 576)}
    cover = greedy_cover(seen)
    assert set().union(*(seen[s] for s in cover)) == set().union(*seen.values())
    assert len(cover) == 3


def test_greedy_cover_of_nothing():
    assert greedy_cover({}) == []
    assert greedy_cover({"1": set()}) == []


def test_lines_within_quota():
    # 20 000 calls a day, 12 calls per line and snapshot, one snapshot a minute.
    assert lines_within_quota(20_000, 12, 60) == math.floor(20_000 / (12 * 1440))
    assert lines_within_quota(20_000, 12, 120) == math.floor(20_000 / (12 * 720))
    assert lines_within_quota(20_000, 0, 60) == 0


def test_error_keeps_the_json_code():
    with pytest.raises(EmtError) as caught:
        check_response({"code": "84"})
    assert caught.value.code == "84"


def login_payload(daily_use):
    return {"code": "00", "data": [{"accessToken": "t", "apiCounter": {"current": 1, "dailyUse": daily_use}}]}


def test_rejected_app_login_is_recorded_and_falls_back_to_the_account():
    calls = []

    def fake_request(method, path, headers, body=None):
        calls.append(sorted(headers))
        if "X-ClientId" in headers:
            raise EmtError("EMT API error code 84: ", code="84")
        return login_payload(20000)

    client = EmtClient({"EMT_CLIENT_ID": "id", "EMT_PASS_KEY": "key", "EMT_EMAIL": "a", "EMT_PASSWORD": "b"})
    client._request = fake_request
    client.login()
    assert client.app_login_code == "84"
    assert client.api_counter == {"current": 1, "dailyUse": 20000}
    assert len(calls) == 2


def test_app_login_sends_the_hyphenated_client_id_header():
    sent = []

    def fake_request(method, path, headers, body=None):
        sent.append(headers)
        return login_payload(250000)

    client = EmtClient({"EMT_CLIENT_ID": "id", "EMT_PASS_KEY": "key"})
    client._request = fake_request
    client.login()
    assert sent == [{"X-ClientId": "id", "passKey": "key"}]


def test_accepted_app_login_records_nothing():
    client = EmtClient({"EMT_CLIENT_ID": "id", "EMT_PASS_KEY": "key"})
    client._request = lambda *args, **kwargs: login_payload(250000)
    client.login()
    assert client.app_login_code is None
    assert client.api_counter["dailyUse"] == 250000


def test_non_json_error_body_becomes_an_emt_error():
    with pytest.raises(EmtError):
        parse_json_body(b"<html>Bad gateway</html>")
