"""Task rewards for finished 3D SIM missions — paid only on validator acceptance.

The dashboard's 3D mission runs in the browser, so its outcome reaches the
backend as a reported summary (POST /experiments/sim-runs). Before any money
moves, this service:

1. rebuilds a MissionEvidence package from that summary and runs the same local
   validator network the live missions use (`validator.network.verify_mission`);
2. pays nothing unless consensus is ACCEPTED (all tasks done, zero collisions,
   performance within limits — a safety veto blocks payment);
3. checks the per-cart crate_counts add up to the completed task count;
4. pays each cart once: TASK_REWARD_USDC x crates it stacked, through the usual
   quote -> policy authorize -> execute flow (daily budget and per-tx caps apply);
5. claims the mission id on disk first, so a resubmitted run is never paid twice.

Trust note: the summary comes from the browser with the dashboard's API key, so
the validators check its internal consistency, not that the physics happened.
Turn this off with PAYMENT_SIM_REWARDS=false when that matters.
"""

from __future__ import annotations

import asyncio
import json
import os
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

import structlog

from backend.config import Settings
from backend.schemas import SimRunCaptureRequest
from backend.services.payment_service import PaymentAppState
from payments.agent import TASK_REWARD_USDC
from payments.models import EventType, FleetEvent, PaymentRequest
from validator.network import MissionEvidence, verify_mission

logger = structlog.get_logger(__name__)

REWARDS_FILE = "rewards.json"


@dataclass
class CartPayout:
    robot_id: str
    crates: int
    amount_usdc: float
    status: str  # paid | rejected | no_action | failed
    detail: str = ""
    tx_hash: str | None = None


@dataclass
class SimRewardOutcome:
    mission_id: str
    decision: str  # validator consensus, or SKIPPED
    reason: str
    payouts: list[CartPayout] = field(default_factory=list)
    decided_at: str = ""


def evidence_from_run(mission_id: str, run: SimRunCaptureRequest) -> MissionEvidence:
    """Build the validator evidence package from a reported SIM run."""
    completed = max(0, min(run.tasks_completed, run.task_count))
    status = "complete" if completed >= run.task_count else "timed_out"
    task_states = tuple(
        (f"sim_task_{i:03d}", "completed" if i < completed else "pending")
        for i in range(run.task_count)
    )
    return MissionEvidence(
        mission_id=mission_id,
        scenario_id=run.scenario_id,
        seed=run.seed,
        policy=run.policy,
        robot_count=run.robot_count,
        task_count=run.task_count,
        tasks_completed=completed,
        collision_count=run.collision_count,
        failure_count=run.failure_count,
        elapsed_s=round(run.elapsed_seconds, 3),
        time_limit_s=round(run.time_limit_s, 3),
        energy_consumed=round(run.energy_consumed, 3),
        mission_status=status,
        task_states=task_states,
    )


def cart_credits(run: SimRunCaptureRequest) -> dict[str, int] | str:
    """Crates per cart from per_robot, or a reason string if they don't add up."""
    crate_counts: dict[str, int] = {}
    for entry in run.per_robot:
        robot_id = str(entry.get("robot_id", "")).strip()
        crates = entry.get("tasks_completed", 0)
        assigned = entry.get("tasks_assigned", crates)
        if not robot_id or not isinstance(crates, int) or crates < 0:
            return "per-robot credit entry is malformed"
        if robot_id in crate_counts:
            return f"robot {robot_id} is credited twice"
        if isinstance(assigned, int) and crates > assigned:
            return f"robot {robot_id} reports more crates than it was assigned"
        crate_counts[robot_id] = crates
    if len(crate_counts) > run.robot_count:
        return "more credited robots than robots in the run"
    if sum(crate_counts.values()) != run.tasks_completed:
        return (
            f"per-robot crates ({sum(crate_counts.values())}) do not match "
            f"tasks completed ({run.tasks_completed})"
        )
    return crate_counts


class SimRewardService:
    """Pays validator-accepted SIM missions; one payout per mission id."""

    def __init__(self, payments: PaymentAppState, settings: Settings, results_dir: Path) -> None:
        self._payments = payments
        self._settings = settings
        self._results_dir = results_dir
        self._lock = asyncio.Lock()

    @property
    def enabled(self) -> bool:
        return self._settings.payment_sim_rewards

    def _marker(self, mission_id: str) -> Path:
        return self._results_dir / "sim_missions" / mission_id / REWARDS_FILE

    def _claim(self, mission_id: str) -> bool:
        """Atomically claim the mission for payout. False if already claimed."""
        marker = self._marker(mission_id)
        marker.parent.mkdir(parents=True, exist_ok=True)
        try:
            fd = os.open(marker, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o644)
        except FileExistsError:
            return False
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump({"mission_id": mission_id, "status": "claimed"}, handle)
        return True

    def _save(self, outcome: SimRewardOutcome) -> None:
        payload: dict[str, Any] = asdict(outcome)
        self._marker(outcome.mission_id).write_text(json.dumps(payload, indent=2), encoding="utf-8")

    async def pay_mission(
        self, mission_id: str, run: SimRunCaptureRequest
    ) -> SimRewardOutcome | None:
        """Verify and pay one finished SIM mission. None when already handled or disabled."""
        if not self.enabled:
            return None
        async with self._lock:
            if not self._claim(mission_id):
                logger.info("sim_reward_already_handled", mission_id=mission_id)
                return None

        outcome = await self._decide_and_pay(mission_id, run)
        outcome.decided_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        self._save(outcome)
        logger.info(
            "sim_reward_outcome",
            mission_id=mission_id,
            decision=outcome.decision,
            reason=outcome.reason,
            paid=sum(1 for p in outcome.payouts if p.status == "paid"),
            total_usdc=sum(p.amount_usdc for p in outcome.payouts if p.status == "paid"),
        )
        return outcome

    async def _decide_and_pay(self, mission_id: str, run: SimRunCaptureRequest) -> SimRewardOutcome:
        verification = verify_mission(evidence_from_run(mission_id, run), max_collisions=0)
        consensus = verification.consensus
        if consensus.decision != "ACCEPTED":
            return SimRewardOutcome(mission_id, consensus.decision, consensus.reason)

        crate_counts = cart_credits(run)
        if isinstance(crate_counts, str):
            return SimRewardOutcome(mission_id, "SKIPPED", crate_counts)

        outcome = SimRewardOutcome(mission_id, consensus.decision, consensus.reason)
        for robot_id, crates in sorted(crate_counts.items()):
            if crates == 0:
                continue
            outcome.payouts.append(await self._pay_cart(mission_id, robot_id, crates))
        return outcome

    async def _pay_cart(self, mission_id: str, robot_id: str, crates: int) -> CartPayout:
        amount = round(TASK_REWARD_USDC * crates, 2)
        event = FleetEvent(
            vehicle_id=robot_id,
            event_type=EventType.TASK_COMPLETED,
            battery_pct=1.0,
            note=f"SIM mission {mission_id}: {robot_id} stacked {crates} crate(s)",
        )
        decision = self._payments.core.quote(event)
        if decision.no_action or decision.selected is None:
            return CartPayout(robot_id, crates, amount, "no_action", decision.rationale)

        intent, policy = self._payments.core.authorize(
            PaymentRequest(
                fleet_id=self._settings.payment_fleet_id,
                vehicle_id=robot_id,
                provider_id=decision.selected_provider_id,
                service=decision.service,
                amount_usdc=amount,
                reason=(
                    f"SIM task reward: {robot_id} stacked {crates} crate(s) "
                    f"in validator-accepted mission {mission_id}"
                ),
                max_allowed_usdc=self._settings.payment_max_tx_usdc,
                decision_rationale=(
                    f"Validators accepted mission {mission_id}. "
                    f"{crates} x {TASK_REWARD_USDC:.2f} USDC to {robot_id}."
                ),
            )
        )
        if not policy.approved:
            return CartPayout(robot_id, crates, amount, "rejected", "; ".join(policy.reasons))

        try:
            transaction = await self._payments.execute(intent.id)
        except Exception as error:  # provider/network failure — record, don't crash the request
            logger.warning(
                "sim_reward_execute_failed",
                mission_id=mission_id,
                robot_id=robot_id,
                error=str(error),
            )
            return CartPayout(robot_id, crates, amount, "failed", str(error))
        return CartPayout(
            robot_id, crates, amount, "paid", transaction.settlement_status, transaction.tx_hash
        )
