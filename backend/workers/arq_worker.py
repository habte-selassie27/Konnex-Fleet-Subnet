"""ARQ worker: runs queued benchmark and evaluation jobs.

Status: COMPLETE (Phase 3/6 async path).

Start it with ``python -m arq backend.workers.arq_worker.WorkerSettings`` or
``python -m backend.workers.arq_worker`` (docker-compose ``arq-worker``).
Jobs are queued by the API (backend/services/job_service.py, POST /jobs/*).

- ``run_evaluation_job(policy, seeds)``: validates a built-in allocator on each
  seed with the in-process validator (same path as ``make verify-reproducibility``),
  and persists every result as an EvaluationRecord + sealed artifact, so the
  evaluations API and dashboard list them.
- ``run_benchmark_job(config)``: runs ``experiments/scripts/run_experiment.py``
  on one experiments/configs YAML in a subprocess (minutes of CPU work stay out
  of the worker's event loop) and returns the result.json rows it wrote.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import statistics
import sys
from pathlib import Path
from typing import Any, cast

import structlog
import yaml
from arq.connections import RedisSettings

from backend.config import Settings
from backend.db.database import Database
from backend.schemas import EvaluationSubmitRequest
from backend.services.evaluation_service import EvaluationService
from backend.services.job_service import (
    MAX_EVALUATION_SEEDS,
    SUPPORTED_EVALUATION_POLICIES,
    resolve_benchmark_config,
)
from backend.services.storage_service import build_artifact_store
from fleet.task_allocator import allocator_by_name
from validator.runner import ValidationRequest, ValidationResult, ValidatorRunner
from validator.sandbox.executor import InProcessPolicyExecutor, PolicyEntry

logger = structlog.get_logger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
RUN_EXPERIMENT = PROJECT_ROOT / "experiments" / "scripts" / "run_experiment.py"
SCENARIO_ID = "warehouse_v1_20tasks"
ENV_VERSION = "v1.0.0"
SIM_VERSION = "gazebo_harmonic"
BENCHMARK_TIMEOUT_S = 3600


def _resolve(path: Path) -> Path:
    return path if path.is_absolute() else PROJECT_ROOT / path


# ─── Evaluation job ─────────────────────────────────────────────────────────


def _validate_policy(policy: str, seed: int) -> ValidationResult:
    """Deterministic in-process validation of a built-in allocator (CPU-bound)."""
    weights = policy.encode()
    registry = {policy: PolicyEntry(weights=weights, factory=lambda: allocator_by_name(policy))}
    request = ValidationRequest(
        policy_id=policy,
        policy_hash=hashlib.sha256(weights).hexdigest(),
        scenario_id=SCENARIO_ID,
        seed=seed,
        env_version=ENV_VERSION,
        sim_version=SIM_VERSION,
    )
    return ValidatorRunner(InProcessPolicyExecutor(registry)).validate(request)


async def run_evaluation_job(ctx: dict[str, Any], policy: str, seeds: list[int]) -> dict[str, Any]:
    """Evaluate `policy` on every seed and persist each scored evaluation."""
    if policy not in SUPPORTED_EVALUATION_POLICIES:
        raise ValueError(
            f"unknown policy {policy!r}; choose one of {sorted(SUPPORTED_EVALUATION_POLICIES)}"
        )
    if not seeds or len(seeds) > MAX_EVALUATION_SEEDS or any(seed < 0 for seed in seeds):
        raise ValueError(f"seeds must be 1-{MAX_EVALUATION_SEEDS} non-negative integers")

    evaluations = cast(EvaluationService, ctx["evaluations"])
    runs: list[dict[str, Any]] = []
    for seed in seeds:
        result = await asyncio.to_thread(_validate_policy, policy, seed)
        artifact = result.evaluation_artifact
        stored = await evaluations.submit(
            EvaluationSubmitRequest(
                policy_id=policy,
                policy_hash=result.request.policy_hash,
                scenario_id=result.request.scenario_id,
                seed=seed,
                env_version=result.request.env_version,
                sim_version=result.request.sim_version,
                status=result.status,
                final_score=result.score.final,
                artifact_hash=artifact.artifact_hash,
                artifact=json.loads(artifact.to_json()),
            )
        )
        runs.append(
            {
                "evaluation_id": stored.id,
                "seed": seed,
                "status": result.status,
                "final_score": result.score.final,
                "artifact_hash": artifact.artifact_hash,
            }
        )
        logger.info("evaluation_job_seed_done", policy=policy, seed=seed, score=result.score.final)

    scores = [run["final_score"] for run in runs]
    return {
        "policy": policy,
        "seeds": list(seeds),
        "evaluations": runs,
        "mean_final_score": round(statistics.mean(scores), 2),
    }


# ─── Benchmark job ──────────────────────────────────────────────────────────


def _benchmark_rows(results_dir: Path, experiment_id: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for path in sorted((results_dir / experiment_id).rglob("result.json")):
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(payload, dict):
            rows.append(
                {
                    key: payload.get(key)
                    for key in (
                        "experiment_id",
                        "policy",
                        "robot_count",
                        "n_runs",
                        "status",
                        "mean_popw_score",
                        "std_popw_score",
                        "mean_success_rate",
                        "skip_reason",
                    )
                }
            )
    return rows


async def run_benchmark_job(ctx: dict[str, Any], config: str) -> dict[str, Any]:
    """Run one benchmark config end to end and return the rows it produced."""
    settings = cast(Settings, ctx["settings"])
    config_path = resolve_benchmark_config(_resolve(settings.benchmark_configs_dir), config)
    experiment_id = str(yaml.safe_load(config_path.read_text())["experiment"]["id"])

    process = await asyncio.create_subprocess_exec(
        sys.executable,
        str(RUN_EXPERIMENT),
        "--config",
        str(config_path),
        cwd=str(PROJECT_ROOT),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
    )
    try:
        output, _ = await asyncio.wait_for(process.communicate(), timeout=BENCHMARK_TIMEOUT_S)
    except TimeoutError:
        process.kill()
        await process.wait()
        raise RuntimeError(f"benchmark {config} exceeded {BENCHMARK_TIMEOUT_S}s") from None

    log_tail = output.decode(errors="replace")[-2000:]
    if process.returncode != 0:
        logger.warning("benchmark_job_failed", config=config, returncode=process.returncode)
        raise RuntimeError(f"benchmark {config} failed (exit {process.returncode}): {log_tail}")

    rows = _benchmark_rows(PROJECT_ROOT / "experiments" / "results", experiment_id)
    status = "COMPLETE" if rows and all(r["status"] != "FAILED" for r in rows) else "FAILED"
    logger.info("benchmark_job_done", config=config, experiment_id=experiment_id, rows=len(rows))
    return {
        "experiment_id": experiment_id,
        "config": config,
        "status": status,
        "results": rows,
        "log_tail": log_tail,
    }


# ─── Worker wiring ──────────────────────────────────────────────────────────


async def startup(ctx: dict[str, Any]) -> None:
    """Open the DB and artifact store the jobs write to (same as the API)."""
    settings = Settings()
    database = Database(settings.database_url)
    await database.create_all()
    ctx["settings"] = settings
    ctx["db"] = database
    ctx["evaluations"] = EvaluationService(database, build_artifact_store(settings))
    logger.info("arq_worker_started", redis_url=settings.redis_url)


async def shutdown(ctx: dict[str, Any]) -> None:
    database = ctx.get("db")
    if isinstance(database, Database):
        await database.dispose()
    logger.info("arq_worker_stopped")


class WorkerSettings:
    """ARQ worker configuration (AGENTS.md §5.4)."""

    functions = [run_benchmark_job, run_evaluation_job]
    redis_settings = RedisSettings.from_dsn(Settings().redis_url)
    on_startup = startup
    on_shutdown = shutdown
    max_jobs = 4
    job_timeout = BENCHMARK_TIMEOUT_S + 60
    keep_result = 86400


if __name__ == "__main__":
    from arq import run_worker

    run_worker(WorkerSettings)  # type: ignore[arg-type]
