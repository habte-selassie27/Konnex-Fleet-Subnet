# Security Design

> Status: COMPLETE for replay, tampering and policy-hash checks (`validator/anti_gaming/checks.py`,
> `backend/services/policy_service.py`); validator collusion remains post-MVP.

## Anti-Gaming Measures (MVP)

| Threat | Mitigation |
|---|---|
| Reward hacking via scenario exploitation | Randomized scenarios + fixed seed per evaluation |
| Fake trajectories | Validator executes policy directly; no self-reported telemetry |
| Replay attacks | One-time nonce + 15 min freshness window + envelope bound to the sealed artifact (`POST /evaluations`) |
| Sandbox escape | Container CPU/memory limits + network isolation (Phase 6) |
| Policy tampering | SHA-256 recomputed server-side on `POST /policies` and before execution |
| Validator collusion | Multiple validator requirement (post-MVP) |

## Evaluation submission checks

`POST /api/v1/evaluations` runs these when the body carries a `nonce` (the
validator client in `validator/runner.py` always sends one); any failure is a
422 and nothing is stored:

1. `nonce` is 16–128 characters of `[A-Za-z0-9_-]` and has not been used in the
   last 15 minutes (in-memory ledger; older nonces already fail freshness).
2. `timestamp` is at most 900 s old and at most 60 s in the future.
3. `policy_id`, `policy_hash`, `scenario_id`, `seed`, `env_version`,
   `sim_version`, `final_score` and `timestamp` equal the sealed artifact's.
4. `artifact_hash` equals the SHA-256 recomputed from the artifact
   (`EvaluationArtifact.compute_hash`), so an edited artifact is rejected.

Submissions without a `nonce` are accepted as before (backwards compatible).
The ledger resets on backend restart; inside 15 minutes a replay after a
restart is still possible — a persistent nonce table is the follow-up.

## Ops

- Secrets via `.env` only; `X-Fleet-API-Key` auth (JWT post-MVP).
- `bandit -r . -ll` in `make lint` and CI.
- Deterministic object-storage paths `{policy_hash}/{artifact_type}/{filename}` for dedup (AGENTS.md §5.8).
