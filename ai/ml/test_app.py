"""Tests of the model service. Run: cd ai/ml && python3 -m pytest"""

import time

from fastapi.testclient import TestClient

from app import FEATURES, app

client = TestClient(app)


def row(**overrides):
    values = {
        "maxElevation": 60,
        "durationMinutes": 6,
        "magnitude": -2,
        "sunElevation": -16,
        "moonIllumination": 0,
        "moonSeparation": 120,
        "cloudCover": 0.05,
        "bortleClass": 4,
        "elementSetAgeHours": 12,
    }
    values.update(overrides)
    return [values[name] for name in FEATURES]


def ask(rows):
    return client.post("/v1/pass-success", json={"features": FEATURES, "rows": rows})


def test_health_names_the_model():
    body = client.get("/v1/health").json()
    assert body["status"] == "ok"
    assert body["features"] == FEATURES


def test_answers_a_probability_per_pass_with_its_version_and_status():
    body = ask([row(), row(cloudCover=0.95)]).json()
    assert len(body["probabilities"]) == 2
    assert all(0 <= p <= 1 for p in body["probabilities"])
    assert body["modelVersion"].startswith("pass-success-")
    assert body["experimental"] is True
    assert isinstance(body["realLogCount"], int)


def test_a_clear_bright_pass_beats_an_overcast_faint_one():
    clear, overcast = ask([row(), row(cloudCover=0.95, magnitude=5, maxElevation=12)]).json()["probabilities"]
    assert clear > overcast


def test_missing_values_are_allowed():
    body = ask([row(magnitude=None, cloudCover=None)]).json()
    assert 0 <= body["probabilities"][0] <= 1


def test_refuses_other_features_or_short_rows():
    assert client.post("/v1/pass-success", json={"features": FEATURES[::-1], "rows": [row()]}).status_code == 422
    assert ask([[1, 2]]).status_code == 422


def test_an_empty_batch_gives_no_probabilities():
    assert ask([]).json()["probabilities"] == []


def test_answers_100_passes_in_under_200_ms():
    rows = [row(maxElevation=10 + i % 70, cloudCover=(i % 10) / 10) for i in range(100)]
    ask(rows)  # warm up
    started = time.perf_counter()
    assert ask(rows).status_code == 200
    assert time.perf_counter() - started < 0.2
