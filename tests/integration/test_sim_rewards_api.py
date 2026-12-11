"""POST /experiments/sim-runs -> validator-gated crate rewards (mock provider)."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app

API_KEY = "test-key"
HEADERS = {"X-Fleet-API-Key": API_KEY}

RUN = {
    "mission_id": "sim-run-1",
    "policy": "hungarian",
    "robot_count": 2,
    "seed": 11,
    "task_count": 3,
    "tasks_completed": 3,
    "collision_count": 0,
    "elapsed_seconds": 90.0,
    "time_limit_s": 600.0,
    "energy_consumed": 40.0,
    "energy_budget": 200.0,
    "per_robot": [
        {"robot_id": "robot_0", "tasks_completed": 2, "tasks_assigned": 2},
        {"robot_id": "robot_1", "tasks_completed": 1, "tasks_assigned": 1},
    ],
}


def _client(tmp_path: Path, **overrides: object) -> TestClient:
    values: dict[str, object] = {
        "database_url": f"sqlite+aiosqlite:///{tmp_path}/sim.db",
        "artifact_dir": tmp_path / "artifacts",
        "benchmark_results_dir": tmp_path / "results",
        "fleet_api_key": API_KEY,
        "payment_provider": "mock",
        "payment_live_bridge": False,
    }
    values.update(overrides)
    return TestClient(create_app(Settings(**values)))  # type: ignore[arg-type]


def _task_rewards(client: TestClient) -> list[dict[str, object]]:
    response = client.get("/api/v1/payments/transactions", headers=HEADERS)
    assert response.status_code == 200
    body = response.json()
    rows = body["data"] if isinstance(body, dict) and "data" in body else body
    return [row for row in rows if row["service"] == "task_reward"]


def test_accepted_sim_run_pays_each_cart_once(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        assert (
            client.post("/api/v1/experiments/sim-runs", json=RUN, headers=HEADERS).status_code
            == 201
        )
        paid = sorted((row["vehicle_id"], row["amount_usdc"]) for row in _task_rewards(client))
        assert paid == [("robot_0", 10.0), ("robot_1", 5.0)]

        # The browser re-posting the same run must not pay again.
        assert (
            client.post("/api/v1/experiments/sim-runs", json=RUN, headers=HEADERS).status_code
            == 201
        )
        assert len(_task_rewards(client)) == 2


def test_collision_run_is_recorded_but_not_paid(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        body = {**RUN, "mission_id": "sim-run-2", "collision_count": 2}
        assert (
            client.post("/api/v1/experiments/sim-runs", json=body, headers=HEADERS).status_code
            == 201
        )
        assert _task_rewards(client) == []


def test_sim_rewards_can_be_turned_off(tmp_path: Path) -> None:
    with _client(tmp_path, payment_sim_rewards=False) as client:
        assert (
            client.post("/api/v1/experiments/sim-runs", json=RUN, headers=HEADERS).status_code
            == 201
        )
        assert _task_rewards(client) == []


def test_contact_rule_run_with_near_misses_is_paid_and_labelled(tmp_path: Path) -> None:
    """Braking near another cart is a near miss, not a collision — it still pays."""
    with _client(tmp_path) as client:
        body = {
            **RUN,
            "mission_id": "sim-run-3",
            "collision_count": 0,
            "near_miss_count": 6,
            "collision_rule": "contact",
        }
        response = client.post("/api/v1/experiments/sim-runs", json=body, headers=HEADERS)
        assert response.status_code == 201
        assert response.json()["collision_rule"] == "contact"
        assert len(_task_rewards(client)) == 2


def test_runs_without_a_rule_are_labelled_with_the_old_proximity_rule(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        body = {**RUN, "mission_id": "sim-run-4"}
        response = client.post("/api/v1/experiments/sim-runs", json=body, headers=HEADERS)
        assert response.json()["collision_rule"] == "proximity_1.4m"
