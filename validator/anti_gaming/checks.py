"""Anti-gaming checks for evaluation submissions (AGENTS.md "Anti-Gaming Measures").

Status: COMPLETE (Phase 6).

Covers the MVP threats:
- Replay attacks: `check_submission` enforces a well-formed nonce, a bounded
  timestamp window (not stale, not from the future) and, when given a nonce
  store, rejects a nonce it has already seen.
- Tampered results: `verify_artifact` recomputes the canonical SHA-256 of the
  evaluation artifact (same algorithm as `EvaluationArtifact.compute_hash`).
- "Captured artifact, fresh envelope": `verify_envelope_against_artifact` ties
  every identifying field of the submission envelope — including its
  timestamp — to the sealed artifact, so an old artifact cannot be resubmitted
  under a new timestamp/nonce.
"""

from __future__ import annotations

import math
import re
import time
from collections.abc import Mapping, MutableSet
from typing import Any

from validator.reproducibility.artifact import EvaluationArtifact

MAX_SUBMISSION_AGE_S = 900.0
MAX_CLOCK_SKEW_S = 60.0
MIN_NONCE_LENGTH = 16
MAX_NONCE_LENGTH = 128
_NONCE_RE = re.compile(r"^[A-Za-z0-9_-]+$")

REQUIRED_ARTIFACT_FIELDS: tuple[str, ...] = (
    "policy_id",
    "policy_hash",
    "scenario_id",
    "seed",
    "env_version",
    "sim_version",
    "score_components",
    "final_score",
    "completion_time_s",
    "collision_count",
    "tasks_completed",
    "tasks_total",
    "energy_consumed",
    "timestamp",
)

# Envelope fields that must match the sealed artifact exactly.
_BOUND_FIELDS: tuple[str, ...] = (
    "policy_id",
    "policy_hash",
    "scenario_id",
    "seed",
    "env_version",
    "sim_version",
)


class AntiGamingError(ValueError):
    """A submission failed an anti-gaming check and must be rejected."""


class ArtifactIntegrityError(AntiGamingError):
    """The evaluation artifact is missing, malformed, or does not match its hash."""


def check_submission(
    nonce: str,
    timestamp: float,
    *,
    now: float | None = None,
    seen_nonces: MutableSet[str] | None = None,
) -> None:
    """Reject malformed nonces, stale or future timestamps, and replayed nonces.

    `seen_nonces`, when given, is updated with the accepted nonce so the same
    nonce cannot be used twice.
    """
    if (
        not isinstance(nonce, str)
        or not MIN_NONCE_LENGTH <= len(nonce) <= MAX_NONCE_LENGTH
        or not _NONCE_RE.match(nonce)
    ):
        raise AntiGamingError(
            f"nonce must be {MIN_NONCE_LENGTH}-{MAX_NONCE_LENGTH} characters of "
            "letters, digits, '-' or '_'"
        )
    if not isinstance(timestamp, int | float) or not math.isfinite(timestamp):
        raise AntiGamingError("timestamp must be a finite number of seconds")

    current = time.time() if now is None else now
    age = current - float(timestamp)
    if age > MAX_SUBMISSION_AGE_S:
        raise AntiGamingError(
            f"submission is {age:.0f}s old; maximum age is {MAX_SUBMISSION_AGE_S:.0f}s"
        )
    if age < -MAX_CLOCK_SKEW_S:
        raise AntiGamingError(
            f"submission timestamp is {-age:.0f}s in the future "
            f"(allowed clock skew {MAX_CLOCK_SKEW_S:.0f}s)"
        )

    if seen_nonces is not None:
        if nonce in seen_nonces:
            raise AntiGamingError("nonce has already been used (replay)")
        seen_nonces.add(nonce)


def _require_fields(artifact: Mapping[str, Any]) -> None:
    if not artifact:
        raise ArtifactIntegrityError("artifact payload is empty")
    for name in REQUIRED_ARTIFACT_FIELDS:
        if name not in artifact:
            raise ArtifactIntegrityError(f"artifact is missing required field: {name}")


def _to_artifact(artifact: Mapping[str, Any]) -> EvaluationArtifact:
    _require_fields(artifact)
    components = artifact["score_components"]
    if not isinstance(components, Mapping):
        raise ArtifactIntegrityError("artifact score_components must be an object")
    try:
        return EvaluationArtifact(
            policy_id=str(artifact["policy_id"]),
            policy_hash=str(artifact["policy_hash"]),
            scenario_id=str(artifact["scenario_id"]),
            seed=int(artifact["seed"]),
            env_version=str(artifact["env_version"]),
            sim_version=str(artifact["sim_version"]),
            score_components={str(k): float(v) for k, v in components.items()},
            final_score=float(artifact["final_score"]),
            completion_time_s=float(artifact["completion_time_s"]),
            collision_count=int(artifact["collision_count"]),
            tasks_completed=int(artifact["tasks_completed"]),
            tasks_total=int(artifact["tasks_total"]),
            energy_consumed=float(artifact["energy_consumed"]),
            timestamp=float(artifact["timestamp"]),
        )
    except (TypeError, ValueError) as error:
        raise ArtifactIntegrityError(f"artifact field has the wrong type: {error}") from error


def canonical_artifact_hash(artifact: Mapping[str, Any]) -> str:
    """SHA-256 of the artifact's canonical form (EvaluationArtifact.compute_hash)."""
    return _to_artifact(artifact).compute_hash()


def verify_artifact(artifact: Mapping[str, Any], expected_hash: str) -> None:
    """Raise ArtifactIntegrityError unless the artifact hashes to `expected_hash`."""
    actual = canonical_artifact_hash(artifact)
    expected = expected_hash.removeprefix("sha256:")
    if actual != expected:
        raise ArtifactIntegrityError(
            f"artifact hash mismatch: expected {expected[:12]}…, computed {actual[:12]}…"
        )


def verify_envelope_against_artifact(
    artifact: Mapping[str, Any], envelope: Mapping[str, Any]
) -> None:
    """Bind a submission envelope to the sealed artifact it claims to carry."""
    _require_fields(artifact)
    for name in _BOUND_FIELDS:
        if envelope.get(name) != artifact[name]:
            raise ArtifactIntegrityError(f"submission {name} does not match the sealed artifact")

    envelope_score = envelope.get("final_score")
    if not isinstance(envelope_score, int | float) or round(float(envelope_score), 6) != round(
        float(artifact["final_score"]), 6
    ):
        raise ArtifactIntegrityError("submission final_score does not match the sealed artifact")

    envelope_ts = envelope.get("timestamp")
    if not isinstance(envelope_ts, int | float) or round(float(envelope_ts), 6) != round(
        float(artifact["timestamp"]), 6
    ):
        raise ArtifactIntegrityError(
            "submission timestamp must equal the sealed artifact timestamp"
        )

    claimed = envelope.get("artifact_hash")
    if not isinstance(claimed, str) or not claimed:
        raise ArtifactIntegrityError("submission has no artifact_hash")
    verify_artifact(artifact, claimed)
