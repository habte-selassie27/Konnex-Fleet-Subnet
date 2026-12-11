"""Benchmark summary tests — per-policy stats and paired tests from real per-seed runs.

Status: COMPLETE
"""

import json
from pathlib import Path

import pytest
from scipy.stats import wilcoxon

from backend.services.benchmark_summary import (
    BASELINE_POLICY,
    holm_adjust,
    summarize_results_dir,
    summarize_unified,
)


def run(
    seed: int, score: float, elapsed: float, energy: float = 50.0, collisions: int = 1
) -> dict[str, object]:
    return {
        "seed": seed,
        "success_rate": 1.0,
        "popw_score": score,
        "elapsed_s": elapsed,
        "energy_consumed": energy,
        "collision_count": collisions,
    }


def payload() -> dict[str, object]:
    seeds = range(1000, 1010)
    return {
        "harness": "FleetEnv",
        "scenario": "warehouse_v1_20tasks",
        "robot_count": 5,
        "task_count": 20,
        "seed_range": [1000, 1009],
        "git_commit": "abc123",
        "ran_at": "2026-11-03T09:15:29Z",
        "policies": [
            {"policy": "nearest", "runs": [run(s, 90.0 + (s % 3), 160.0 + s % 5) for s in seeds]},
            # Clearly better on every seed.
            {
                "policy": "fast",
                "runs": [run(s, 95.0 + (s % 3), 130.0 + s % 5, energy=40.0) for s in seeds],
            },
            # Identical to the baseline on every seed.
            {"policy": "same", "runs": [run(s, 90.0 + (s % 3), 160.0 + s % 5) for s in seeds]},
        ],
    }


def test_one_row_per_policy_with_baseline_first() -> None:
    summary = summarize_unified(payload(), source="x")
    assert summary.status == "COMPLETE"
    assert summary.baseline == BASELINE_POLICY
    assert [row.policy for row in summary.rows] == ["nearest", "fast", "same"]
    assert all(row.n_runs == 10 for row in summary.rows)
    base = summary.rows[0]
    assert base.is_baseline and base.p_popw_score is None


def test_means_and_std_come_from_the_runs() -> None:
    summary = summarize_unified(payload(), source="x")
    fast = next(row for row in summary.rows if row.policy == "fast")
    scores = [95.0 + (s % 3) for s in range(1000, 1010)]
    assert fast.popw_score.mean == pytest.approx(sum(scores) / len(scores))
    assert fast.energy_consumed.mean == pytest.approx(40.0)
    assert fast.energy_consumed.std == pytest.approx(0.0)


def test_paired_p_values_are_holm_adjusted_wilcoxon() -> None:
    summary = summarize_unified(payload(), source="x")
    fast = next(row for row in summary.rows if row.policy == "fast")
    same = next(row for row in summary.rows if row.policy == "same")

    raw_fast = float(wilcoxon([5.0] * 10).pvalue)
    # Two compared policies: Holm doubles the smallest p, then keeps monotonicity.
    assert fast.p_popw_score == pytest.approx(min(1.0, 2 * raw_fast))
    assert fast.p_popw_score is not None and fast.p_popw_score < 0.05
    # Identical results on every seed: no evidence of a difference.
    assert same.p_popw_score == 1.0
    assert same.p_completion_time_s == 1.0


def test_holm_adjustment_is_monotone_and_capped() -> None:
    adjusted = holm_adjust({"a": 0.01, "b": 0.04, "c": 0.03})
    assert adjusted["a"] == pytest.approx(0.03)
    assert adjusted["c"] == pytest.approx(0.06)
    assert adjusted["b"] == pytest.approx(0.06)  # 1 * 0.04, raised to stay monotone
    assert holm_adjust({"a": 0.9, "b": 0.8})["a"] == 1.0


def test_missing_artifact_is_not_run(tmp_path: Path) -> None:
    summary = summarize_results_dir(tmp_path)
    assert summary.status == "NOT_RUN"
    assert summary.rows == []


def test_artifact_without_per_seed_runs_is_not_run(tmp_path: Path) -> None:
    path = tmp_path / "fleet_env_unified" / "result.json"
    path.parent.mkdir(parents=True)
    path.write_text(
        json.dumps({"policies": [{"policy": "nearest", "mean_popw_score": 90.0}]}), encoding="utf-8"
    )
    assert summarize_results_dir(tmp_path).status == "NOT_RUN"


def test_no_baseline_means_no_p_values() -> None:
    data = payload()
    data["policies"] = [p for p in data["policies"] if p["policy"] != "nearest"]  # type: ignore[union-attr]
    summary = summarize_unified(data, source="x")
    assert summary.baseline == ""
    assert all(row.p_popw_score is None for row in summary.rows)
