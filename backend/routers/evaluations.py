"""Evaluations router — POST /evaluations, GET /evaluations/{id}, artifact.

Status: COMPLETE (Phase 6).
"""

import json
import time
from typing import Any, cast

from fastapi import APIRouter, HTTPException, Request

from backend.schemas import EvaluationResponse, EvaluationSubmitRequest
from backend.security import require_api_key
from backend.services.evaluation_service import EvaluationService
from validator.anti_gaming.checks import (
    MAX_SUBMISSION_AGE_S,
    AntiGamingError,
    check_submission,
    verify_envelope_against_artifact,
)

router = APIRouter(prefix="/evaluations", tags=["evaluations"])


def _evaluations(request: Request) -> EvaluationService:
    """Resolve the evaluation service from request context."""
    return cast(EvaluationService, request.app.state.evaluations)


@router.get("", response_model=list[EvaluationResponse])
@router.get("/", response_model=list[EvaluationResponse])
async def list_evaluations(request: Request) -> list[EvaluationResponse]:
    """List all evaluations (minimal for dashboard/validators)."""
    return await _evaluations(request).list()


class _NonceLedger:
    """Nonces seen within the freshness window (older ones fail freshness anyway)."""

    def __init__(self) -> None:
        self._seen: dict[str, float] = {}

    def claim(self, nonce: str, timestamp: float) -> None:
        cutoff = time.time() - MAX_SUBMISSION_AGE_S
        self._seen = {n: t for n, t in self._seen.items() if t >= cutoff}
        seen = set(self._seen)
        check_submission(nonce, timestamp, seen_nonces=seen)
        self._seen[nonce] = timestamp


def _ledger(request: Request) -> _NonceLedger:
    ledger = getattr(request.app.state, "evaluation_nonces", None)
    if ledger is None:
        ledger = _NonceLedger()
        request.app.state.evaluation_nonces = ledger
    return cast(_NonceLedger, ledger)


@router.post("", status_code=201, response_model=EvaluationResponse)
@router.post("/", status_code=201, response_model=EvaluationResponse)
async def submit_evaluation(body: EvaluationSubmitRequest, request: Request) -> EvaluationResponse:
    """Accept a validator's evaluation result (stores record + artifact).

    Submissions that carry a `nonce` + `timestamp` envelope are anti-gaming
    checked: fresh, one-time nonce, and every field bound to the sealed artifact
    (hash recomputed). Failing checks answer 422 and nothing is stored.
    """
    require_api_key(request)
    if body.nonce is not None:
        if body.timestamp is None:
            raise HTTPException(status_code=422, detail="timestamp is required with a nonce")
        envelope: dict[str, Any] = body.model_dump()
        try:
            verify_envelope_against_artifact(body.artifact, envelope)
            _ledger(request).claim(body.nonce, body.timestamp)
        except AntiGamingError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    return await _evaluations(request).submit(body)


@router.get("/{evaluation_id}", response_model=EvaluationResponse)
async def get_evaluation(evaluation_id: str, request: Request) -> EvaluationResponse:
    """Fetch an evaluation by id."""
    response = await _evaluations(request).get(evaluation_id)
    if response is None:
        raise HTTPException(status_code=404, detail=f"evaluation {evaluation_id} not found")
    return response


@router.get("/{evaluation_id}/artifact")
async def get_artifact(evaluation_id: str, request: Request) -> dict[str, object]:
    """Download the evaluation artifact JSON."""
    text = await _evaluations(request).artifact_text(evaluation_id)
    if text is None:
        raise HTTPException(status_code=404, detail=f"evaluation {evaluation_id} not found")
    return cast(dict[str, object], json.loads(text))
