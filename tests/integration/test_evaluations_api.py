"""Evaluations API integration tests — Phase 6 gate (POST /api/v1/evaluations).

Covers: submission stores the evaluation + artifact, retrieval by id, artifact
download, API-key enforcement, and 404 handling.

Status: COMPLETE (Phase 6).
"""

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app

API_KEY = "dev-only-key"
HEADERS = {"X-Fleet-API-Key": API_KEY}


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    """A TestClient wired to a throwaway SQLite DB + local artifact store."""
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path}/eval.db",
        artifact_dir=tmp_path / "artifacts",
    )
    app = create_app(settings)
    with TestClient(app) as test_client:
        yield test_client


def make_payload(**overrides: object) -> dict[str, object]:
    """A valid evaluation submission payload."""
    payload: dict[str, object] = {
        "policy_id": "nearest",
        "policy_hash": "policy-hash-abc",
        "scenario_id": "warehouse_v1_20tasks",
        "seed": 42,
        "env_version": "v1.0.0",
        "sim_version": "gazebo_harmonic",
        "status": "COMPLETE",
        "final_score": 92.4,
        "artifact_hash": "artifact-hash-xyz",
        "artifact": {
            "policy_id": "nearest",
            "policy_hash": "policy-hash-abc",
            "final_score": 92.4,
            "score_components": {"mission_success": 1.0, "safety": 0.9},
        },
    }
    payload.update(overrides)
    return payload


class TestEvaluationsAPI:
    def test_submit_evaluation(self, client: TestClient) -> None:
        response = client.post("/api/v1/evaluations", json=make_payload(), headers=HEADERS)
        assert response.status_code == 201
        body = response.json()
        assert body["id"]
        assert body["policy_id"] == "nearest"
        assert body["status"] == "COMPLETE"
        assert body["final_score"] == 92.4
        assert body["artifact_hash"] == "artifact-hash-xyz"
        assert body["artifact_url"].startswith("/api/v1/evaluations/")

    def test_get_evaluation(self, client: TestClient) -> None:
        created = client.post("/api/v1/evaluations", json=make_payload(), headers=HEADERS).json()
        response = client.get(f"/api/v1/evaluations/{created['id']}")
        assert response.status_code == 200
        assert response.json()["id"] == created["id"]
        assert response.json()["final_score"] == 92.4

    def test_artifact_roundtrip(self, client: TestClient) -> None:
        created = client.post("/api/v1/evaluations", json=make_payload(), headers=HEADERS).json()
        response = client.get(created["artifact_url"])
        assert response.status_code == 200
        artifact = response.json()
        assert artifact["policy_id"] == "nearest"
        assert artifact["final_score"] == 92.4
        assert artifact["score_components"]["mission_success"] == 1.0

    def test_submit_requires_api_key(self, client: TestClient) -> None:
        response = client.post("/api/v1/evaluations", json=make_payload())
        assert response.status_code == 401

    def test_get_missing_evaluation_404(self, client: TestClient) -> None:
        response = client.get("/api/v1/evaluations/does-not-exist")
        assert response.status_code == 404

    def test_missing_artifact_404(self, client: TestClient) -> None:
        response = client.get("/api/v1/evaluations/does-not-exist/artifact")
        assert response.status_code == 404


def _sealed_submission(nonce: str = "nonce-0123456789abcdef") -> dict[str, object]:
    """A submission whose envelope is bound to a genuinely sealed artifact."""
    import json as _json
    import time as _time

    from validator.reproducibility.artifact import EvaluationArtifact

    artifact = EvaluationArtifact(
        policy_id="nearest",
        policy_hash="policy-hash-abc",
        scenario_id="warehouse_v1_20tasks",
        seed=42,
        env_version="v1.0.0",
        sim_version="gazebo_harmonic",
        score_components={"mission_success": 1.0, "safety": 1.0},
        final_score=92.4,
        completion_time_s=120.0,
        collision_count=0,
        tasks_completed=20,
        tasks_total=20,
        energy_consumed=40.0,
        timestamp=_time.time(),
    ).seal()
    return make_payload(
        artifact_hash=artifact.artifact_hash,
        artifact=_json.loads(artifact.to_json()),
        nonce=nonce,
        timestamp=artifact.timestamp,
    )


class TestEvaluationAntiGaming:
    def test_sealed_envelope_is_accepted(self, client: TestClient) -> None:
        response = client.post("/api/v1/evaluations", json=_sealed_submission(), headers=HEADERS)
        assert response.status_code == 201

    def test_replayed_nonce_is_rejected(self, client: TestClient) -> None:
        body = _sealed_submission()
        assert client.post("/api/v1/evaluations", json=body, headers=HEADERS).status_code == 201
        replay = client.post("/api/v1/evaluations", json=body, headers=HEADERS)
        assert replay.status_code == 422
        assert "replay" in replay.json()["detail"]

    def test_tampered_artifact_is_rejected_and_not_stored(self, client: TestClient) -> None:
        body = _sealed_submission()
        artifact = dict(body["artifact"])  # type: ignore[call-overload]
        artifact["tasks_completed"] = 19
        body["artifact"] = artifact
        response = client.post("/api/v1/evaluations", json=body, headers=HEADERS)
        assert response.status_code == 422
        assert "hash mismatch" in response.json()["detail"]
        assert client.get("/api/v1/evaluations").json() == []

    def test_envelope_score_must_match_artifact(self, client: TestClient) -> None:
        body = _sealed_submission()
        body["final_score"] = 99.9
        response = client.post("/api/v1/evaluations", json=body, headers=HEADERS)
        assert response.status_code == 422
