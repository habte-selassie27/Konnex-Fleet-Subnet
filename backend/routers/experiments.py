"""Experiments router — GET /experiments/benchmarks.

Serves the measured benchmark rows produced by ``make benchmark`` so the
dashboard can render real numbers instead of a placeholder (AGENTS.md Law 1).

Status: COMPLETE (Phase 3 artifacts, Phase 9 dashboard surface).
"""

from typing import cast

from fastapi import APIRouter, BackgroundTasks, Request, status

from backend.schemas import BenchmarkResult, BenchmarkSummary, SimRunCaptureRequest
from backend.security import require_api_key
from backend.services.benchmark_service import BenchmarkService
from backend.services.benchmark_summary import summarize_results_dir
from backend.services.sim_reward_service import SimRewardService

router = APIRouter(prefix="/experiments", tags=["experiments"])


def _benchmarks(request: Request) -> BenchmarkService:
    """Resolve the benchmark service from request context."""
    return cast(BenchmarkService, request.app.state.benchmarks)


@router.get("/", response_model=list[BenchmarkResult])
async def list_benchmarks(request: Request) -> list[BenchmarkResult]:
    """List measured benchmark rows, highest PoPW score first."""
    return _benchmarks(request).list_benchmarks()


@router.get("/benchmarks", response_model=list[BenchmarkResult])
async def list_benchmark_rows(request: Request) -> list[BenchmarkResult]:
    """Alias used by the dashboard client."""
    return _benchmarks(request).list_benchmarks()


@router.get("/summary", response_model=BenchmarkSummary)
async def benchmark_summary(request: Request) -> BenchmarkSummary:
    """One row per policy from the unified FleetEnv benchmark, with paired
    significance tests against the nearest baseline (NOT_RUN if absent)."""
    return summarize_results_dir(_benchmarks(request).results_dir)


@router.post(
    "/sim-runs",
    response_model=BenchmarkResult,
    status_code=status.HTTP_201_CREATED,
)
async def record_sim_run(
    body: SimRunCaptureRequest, request: Request, background: BackgroundTasks
) -> BenchmarkResult:
    """Record a finished SIM mission as a real benchmark row.

    The dashboard's mission runs client-side, so this is the only way the run it
    just showed can appear in the benchmark table. Only the metrics the run
    reported are stored; the PoPW score is recomputed here. If the local
    validators accept the run, each cart is then paid its crate rewards once
    (SimRewardService), after the response is sent.
    """
    require_api_key(request)
    row = _benchmarks(request).record_sim_run(body)
    rewards = cast(SimRewardService | None, getattr(request.app.state, "sim_rewards", None))
    if rewards is not None and rewards.enabled:
        background.add_task(rewards.pay_mission, row.experiment_id, body)
    return row
