"""Per-policy benchmark summary with significance tests (dashboard Benchmarks panel).

Reads the unified FleetEnv benchmark (``experiments/results/fleet_env_unified/
result.json``), where every policy ran the same scenario on the same seeds, and
reduces it to one row per policy: mean ± std of success, PoPW score, completion
time, energy and collisions, plus a p-value against the baseline policy for each
metric that can differ.

Statistics:
  * Test: two-sided paired Wilcoxon signed-rank test, paired by seed. Pairing
    removes scenario difficulty from the comparison; Wilcoxon does not assume
    normally distributed differences.
  * Multiple comparisons: Holm–Bonferroni across the non-baseline policies,
    separately for each metric.
  * Every number is computed from the per-seed ``runs`` in the artifact. If the
    artifact is missing or has no per-seed runs, the summary is NOT_RUN — never
    estimated (AGENTS.md Law 1).

Status: COMPLETE
"""

from __future__ import annotations

import json
import statistics
from pathlib import Path
from typing import Any

import structlog
from scipy.stats import wilcoxon

from backend.schemas import BenchmarkSummary, MetricStat, PolicyComparisonRow

logger = structlog.get_logger(__name__)

UNIFIED_RESULT = Path("fleet_env_unified") / "result.json"
BASELINE_POLICY = "nearest"
TEST_NAME = "two-sided paired Wilcoxon signed-rank (paired by seed), Holm-adjusted vs baseline"

# Run field -> (summary field, tested against the baseline?)
_METRICS: dict[str, tuple[str, bool]] = {
    "success_rate": ("success_rate", False),  # 100% everywhere in practice; reported, not tested
    "popw_score": ("popw_score", True),
    "elapsed_s": ("completion_time_s", True),
    "energy_consumed": ("energy_consumed", True),
    "collision_count": ("collision_count", True),
}


def summarize_results_dir(results_dir: Path, baseline: str = BASELINE_POLICY) -> BenchmarkSummary:
    """Load the unified benchmark under ``results_dir`` and summarize it."""
    path = results_dir / UNIFIED_RESULT
    source = str(UNIFIED_RESULT)
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return BenchmarkSummary(status="NOT_RUN", source=source)
    except (OSError, json.JSONDecodeError) as error:
        logger.warning("benchmark_summary_unreadable", path=str(path), error=str(error))
        return BenchmarkSummary(status="NOT_RUN", source=source)
    if not isinstance(payload, dict):
        return BenchmarkSummary(status="NOT_RUN", source=source)
    return summarize_unified(payload, source=source, baseline=baseline)


def summarize_unified(
    payload: dict[str, Any], *, source: str, baseline: str = BASELINE_POLICY
) -> BenchmarkSummary:
    """Summarize one unified-harness payload (pure; no file access)."""
    runs_by_policy = _runs_by_policy(payload)
    if not runs_by_policy:
        return BenchmarkSummary(status="NOT_RUN", source=source)

    baseline_runs = runs_by_policy.get(baseline)
    rows: list[PolicyComparisonRow] = []
    raw_p: dict[str, dict[str, float]] = {}

    for policy, runs in runs_by_policy.items():
        stats = {
            summary_field: _stat([run[run_field] for run in runs.values()])
            for run_field, (summary_field, _) in _METRICS.items()
        }
        rows.append(
            PolicyComparisonRow(
                policy=policy,
                n_runs=len(runs),
                is_baseline=policy == baseline,
                success_rate=stats["success_rate"],
                popw_score=stats["popw_score"],
                completion_time_s=stats["completion_time_s"],
                energy_consumed=stats["energy_consumed"],
                collision_count=stats["collision_count"],
            )
        )
        if baseline_runs is not None and policy != baseline:
            raw_p[policy] = {
                summary_field: _paired_p(runs, baseline_runs, run_field)
                for run_field, (summary_field, tested) in _METRICS.items()
                if tested
            }

    # Holm-adjust each metric across the compared policies, then attach.
    for _, (summary_field, tested) in _METRICS.items():
        if not tested or not raw_p:
            continue
        adjusted = holm_adjust({policy: values[summary_field] for policy, values in raw_p.items()})
        for row in rows:
            if row.policy in adjusted:
                setattr(row, f"p_{summary_field}", adjusted[row.policy])

    rows.sort(key=lambda row: (not row.is_baseline, -row.popw_score.mean))
    seed_range = payload.get("seed_range")
    return BenchmarkSummary(
        status="COMPLETE",
        source=source,
        harness=str(payload.get("harness") or ""),
        scenario=str(payload.get("scenario") or ""),
        robot_count=int(payload.get("robot_count") or 0),
        task_count=int(payload.get("task_count") or 0),
        seed_range=[int(v) for v in seed_range] if isinstance(seed_range, list) else [],
        baseline=baseline if baseline_runs is not None else "",
        test=TEST_NAME if baseline_runs is not None else "",
        git_commit=str(payload.get("git_commit") or ""),
        ran_at=str(payload.get("ran_at") or ""),
        rows=rows,
    )


def holm_adjust(p_values: dict[str, float]) -> dict[str, float]:
    """Holm–Bonferroni step-down adjustment (monotone, capped at 1.0)."""
    ordered = sorted(p_values.items(), key=lambda item: item[1])
    m = len(ordered)
    adjusted: dict[str, float] = {}
    running_max = 0.0
    for rank, (key, p) in enumerate(ordered):
        running_max = max(running_max, min(1.0, (m - rank) * p))
        adjusted[key] = running_max
    return adjusted


def _runs_by_policy(payload: dict[str, Any]) -> dict[str, dict[int, dict[str, float]]]:
    """policy -> seed -> run metrics, keeping only complete per-seed records."""
    out: dict[str, dict[int, dict[str, float]]] = {}
    policies = payload.get("policies")
    if not isinstance(policies, list):
        return out
    for entry in policies:
        if not isinstance(entry, dict) or not isinstance(entry.get("policy"), str):
            continue
        runs = entry.get("runs")
        if not isinstance(runs, list):
            continue
        by_seed: dict[int, dict[str, float]] = {}
        for run in runs:
            if not isinstance(run, dict) or not isinstance(run.get("seed"), int):
                continue
            values = {field: run.get(field) for field in _METRICS}
            if all(
                isinstance(v, (int, float)) and not isinstance(v, bool) for v in values.values()
            ):
                by_seed[run["seed"]] = {k: float(v) for k, v in values.items()}  # type: ignore[arg-type]
        if by_seed:
            out[entry["policy"]] = by_seed
    return out


def _stat(values: list[float]) -> MetricStat:
    std = statistics.stdev(values) if len(values) > 1 else 0.0
    return MetricStat(mean=statistics.fmean(values), std=std)


def _paired_p(
    runs: dict[int, dict[str, float]],
    baseline_runs: dict[int, dict[str, float]],
    field: str,
) -> float:
    """Two-sided paired Wilcoxon p-value over the seeds both policies ran."""
    seeds = sorted(set(runs) & set(baseline_runs))
    differences = [runs[s][field] - baseline_runs[s][field] for s in seeds]
    if len(differences) < 2 or all(d == 0 for d in differences):
        # Identical on every paired seed (or too few pairs): no evidence of a difference.
        return 1.0
    return float(wilcoxon(differences).pvalue)
