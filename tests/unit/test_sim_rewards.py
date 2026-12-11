"""SimRewardService — 3D SIM missions pay crate rewards only on validator acceptance."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

from backend.config import Settings
from backend.db.database import Database
from backend.schemas import SimRunCaptureRequest
from backend.services.payment_service import PaymentAppState
from backend.services.sim_reward_service import SimRewardService, cart_credits


def _settings(tmp_path: Path, **overrides: object) -> Settings:
    values: dict[str, object] = {
        "database_url": f"sqlite+aiosqlite:///{tmp_path}/rewards.db",
        "artifact_dir": tmp_path / "artifacts",
        "payment_live_bridge": False,
        "payment_provider": "mock",  # never touch the real Arc testnet from tests
    }
    values.update(overrides)
    return Settings(**values)  # type: ignore[arg-type]


def _run(**overrides: object) -> SimRunCaptureRequest:
    values: dict[str, object] = {
        "mission_id": "sim-abc",
        "policy": "hungarian",
        "robot_count": 3,
        "seed": 7,
        "task_count": 5,
        "tasks_completed": 5,
        "collision_count": 0,
        "elapsed_seconds": 120.0,
        "time_limit_s": 600.0,
        "energy_consumed": 60.0,
        "energy_budget": 300.0,
        "per_robot": [
            {"robot_id": "robot_0", "tasks_completed": 3, "tasks_assigned": 3},
            {"robot_id": "robot_1", "tasks_completed": 2, "tasks_assigned": 2},
            {"robot_id": "robot_2", "tasks_completed": 0, "tasks_assigned": 0},
        ],
    }
    values.update(overrides)
    return SimRunCaptureRequest(**values)  # type: ignore[arg-type]


async def _service(tmp_path: Path, **overrides: object) -> SimRewardService:
    settings = _settings(tmp_path, **overrides)
    db = Database(settings.database_url)
    await db.create_all()
    return SimRewardService(PaymentAppState(db, settings), settings, tmp_path / "results")


def test_accepted_mission_pays_each_cart_per_crate(tmp_path: Path) -> None:
    async def scenario() -> None:
        service = await _service(tmp_path)
        outcome = await service.pay_mission("sim-abc", _run())
        assert outcome is not None
        assert outcome.decision == "ACCEPTED"
        paid = {p.robot_id: p.amount_usdc for p in outcome.payouts if p.status == "paid"}
        assert paid == {"robot_0": 15.0, "robot_1": 10.0}  # robot_2 stacked nothing
        txs = await service._payments.list_transactions()
        assert sorted(t.amount_usdc for t in txs) == [10.0, 15.0]
        assert all(t.service == "task_reward" for t in txs)
        saved = json.loads((tmp_path / "results/sim_missions/sim-abc/rewards.json").read_text())
        assert saved["decision"] == "ACCEPTED"

    asyncio.run(scenario())


def test_resubmitted_mission_is_never_paid_twice(tmp_path: Path) -> None:
    async def scenario() -> None:
        service = await _service(tmp_path)
        first, second = await asyncio.gather(
            service.pay_mission("sim-abc", _run()), service.pay_mission("sim-abc", _run())
        )
        assert [first is None, second is None].count(True) == 1
        assert await service.pay_mission("sim-abc", _run()) is None
        assert len(await service._payments.list_transactions()) == 2

    asyncio.run(scenario())


def test_collision_is_vetoed_and_pays_nothing(tmp_path: Path) -> None:
    async def scenario() -> None:
        service = await _service(tmp_path)
        outcome = await service.pay_mission("sim-abc", _run(collision_count=1))
        assert outcome is not None
        assert outcome.decision == "REJECTED"
        assert outcome.payouts == []
        assert await service._payments.list_transactions() == []

    asyncio.run(scenario())


def test_partial_mission_accepted_by_majority_pays_only_stacked_crates(tmp_path: Path) -> None:
    # Consensus is 2-of-3: execution fails (4/5) but safety + performance pass.
    async def scenario() -> None:
        service = await _service(tmp_path)
        run = _run(
            tasks_completed=4,
            per_robot=[{"robot_id": "robot_0", "tasks_completed": 4, "tasks_assigned": 5}],
        )
        outcome = await service.pay_mission("sim-abc", run)
        assert outcome is not None
        assert outcome.decision == "ACCEPTED"
        txs = await service._payments.list_transactions()
        assert [t.amount_usdc for t in txs] == [20.0]

    asyncio.run(scenario())


def test_inconsistent_credits_are_skipped(tmp_path: Path) -> None:
    async def scenario() -> None:
        service = await _service(tmp_path)
        run = _run(per_robot=[{"robot_id": "robot_0", "tasks_completed": 50, "tasks_assigned": 50}])
        outcome = await service.pay_mission("sim-abc", run)
        assert outcome is not None
        assert outcome.decision == "SKIPPED"
        assert await service._payments.list_transactions() == []

    asyncio.run(scenario())


def test_disabled_flag_pays_nothing(tmp_path: Path) -> None:
    async def scenario() -> None:
        service = await _service(tmp_path, payment_sim_rewards=False)
        assert await service.pay_mission("sim-abc", _run()) is None
        assert await service._payments.list_transactions() == []

    asyncio.run(scenario())


def test_cart_credits_rejects_duplicates_and_overclaims() -> None:
    dup = _run(
        per_robot=[
            {"robot_id": "robot_0", "tasks_completed": 3},
            {"robot_id": "robot_0", "tasks_completed": 2},
        ]
    )
    assert isinstance(cart_credits(dup), str)
    over = _run(
        per_robot=[
            {"robot_id": "robot_0", "tasks_completed": 5, "tasks_assigned": 1},
        ]
    )
    assert isinstance(cart_credits(over), str)
    assert cart_credits(_run()) == {"robot_0": 3, "robot_1": 2, "robot_2": 0}
