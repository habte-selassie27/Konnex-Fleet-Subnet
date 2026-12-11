"""PolicyService — miner policy submission with server-side SHA-256 verification.

Status: COMPLETE (Phase 6 policy registry).

The backend never trusts a declared hash: it decodes the artifact, computes the
SHA-256 itself and rejects a submission whose declared hash differs (AGENTS.md
anti-gaming: "Policy tampering"). Artifacts are stored at the deterministic
path ``{policy_dir}/{policy_hash}/artifact.bin`` so identical submissions
deduplicate (AGENTS.md §2.9 rule 7); resubmitting the same bytes returns the
existing record with ``duplicate=True``.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
from pathlib import Path

import structlog
from sqlmodel import col, select

from backend.db.database import Database
from backend.db.models import PolicyRecord
from backend.schemas import PolicyResponse, PolicySubmitRequest

logger = structlog.get_logger(__name__)

MAX_POLICY_BYTES = 50 * 1024 * 1024
ARTIFACT_FILE = "artifact.bin"


class PolicyRejectedError(ValueError):
    """The submission is malformed or its declared hash does not match."""


class PolicyTooLargeError(ValueError):
    """The decoded artifact exceeds MAX_POLICY_BYTES."""


def _decode(artifact_base64: str) -> bytes:
    try:
        data = base64.b64decode(artifact_base64, validate=True)
    except (binascii.Error, ValueError) as error:
        raise PolicyRejectedError("artifact_base64 is not valid base64") from error
    if not data:
        raise PolicyRejectedError("artifact is empty")
    return data


class PolicyService:
    """Registers and serves policy artifacts."""

    def __init__(self, db: Database, policy_dir: Path) -> None:
        self._db = db
        self._dir = Path(policy_dir)

    def _artifact_path(self, policy_hash: str) -> Path:
        return self._dir / policy_hash / ARTIFACT_FILE

    async def submit(self, request: PolicySubmitRequest) -> PolicyResponse:
        """Verify, store and register a policy (idempotent by artifact hash)."""
        if len(request.artifact_base64) > MAX_POLICY_BYTES * 4 // 3 + 4:
            raise PolicyTooLargeError(f"artifact exceeds {MAX_POLICY_BYTES} bytes")
        data = _decode(request.artifact_base64)
        if len(data) > MAX_POLICY_BYTES:
            raise PolicyTooLargeError(f"artifact exceeds {MAX_POLICY_BYTES} bytes")

        computed = hashlib.sha256(data).hexdigest()
        declared = request.policy_hash.strip().lower().removeprefix("sha256:")
        if declared and declared != computed:
            logger.warning("policy_hash_mismatch", name=request.name, declared=declared[:12])
            raise PolicyRejectedError(
                f"declared policy_hash {declared[:12]}… does not match the artifact "
                f"SHA-256 {computed[:12]}…"
            )

        async with self._db.session() as session:
            existing = (
                await session.execute(
                    select(PolicyRecord).where(col(PolicyRecord.policy_hash) == computed)
                )
            ).scalar_one_or_none()
            if existing is not None:
                return self._to_response(existing, duplicate=True)

            path = self._artifact_path(computed)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
            record = PolicyRecord(
                name=request.name,
                version=request.version,
                author=request.author,
                algorithm=request.algorithm,
                policy_hash=computed,
                status="VERIFIED",
                size_bytes=len(data),
                artifact_path=str(path),
            )
            session.add(record)
            await session.commit()
            await session.refresh(record)
        logger.info("policy_registered", policy_id=record.id, name=record.name, hash=computed[:12])
        return self._to_response(record)

    async def list(self) -> list[PolicyResponse]:  # noqa: A003
        """All registered policies, newest first."""
        async with self._db.session() as session:
            result = await session.execute(
                select(PolicyRecord).order_by(col(PolicyRecord.created_at).desc())
            )
            return [self._to_response(record) for record in result.scalars().all()]

    async def get(self, policy_id: str) -> PolicyResponse | None:
        async with self._db.session() as session:
            record = await session.get(PolicyRecord, policy_id)
        return None if record is None else self._to_response(record)

    async def artifact_bytes(self, policy_id: str) -> bytes | None:
        """The stored artifact, re-verified against its hash before serving."""
        async with self._db.session() as session:
            record = await session.get(PolicyRecord, policy_id)
        if record is None:
            return None
        path = self._artifact_path(record.policy_hash)
        if not path.is_file():
            return None
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != record.policy_hash:
            logger.error("policy_artifact_corrupted", policy_id=policy_id)
            return None
        return data

    @staticmethod
    def _to_response(record: PolicyRecord, duplicate: bool = False) -> PolicyResponse:
        return PolicyResponse(
            id=record.id,
            name=record.name,
            version=record.version,
            author=record.author,
            algorithm=record.algorithm,
            policy_hash=record.policy_hash,
            status=record.status,
            size_bytes=record.size_bytes,
            duplicate=duplicate,
            artifact_url=f"/api/v1/policies/{record.id}/artifact",
            created_at=record.created_at.isoformat(),
        )
