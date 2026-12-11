# backend/

FastAPI backend — the central nervous system of the subnet (Phase 2).

| Path | Contents |
|---|---|
| `main.py` | FastAPI app factory (AGENTS.md §2.3) |
| `routers/` | `health`, `robots`, `missions`, `evaluations`, `policies`, `jobs`, `experiments`, `validators`, `payments` |
| `services/` | fleet, evaluation, policy registry, job queue, benchmark, payments, sim rewards |
| `workers/` | ARQ worker for queued benchmark/evaluation jobs |
| `events/` | In-process async event bus + typed event dataclasses (AGENTS.md §3.4) |
| `db/` | SQLModel engine + models |

**API (AGENTS.md §2.8):** Base URL `http://localhost:8000/api/v1`, auth `X-Fleet-API-Key`, WebSocket `/ws/fleet`. All responses carry a `request_id`.

**Rules (AGENTS.md §2.9):** no sync DB calls in async handlers; config via env only; Pydantic v2 validation; ROS 2 imports only in `backend/ros/` (skeleton defers this directory to Phase 2+ — see AGENTS.md §2.2).

**Status: COMPLETE** for the routers above. `routers/metrics.py`, `services/mission_service.py` and `events/bus.py` are still STUB placeholders.
