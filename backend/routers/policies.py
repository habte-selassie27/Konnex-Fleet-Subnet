"""Policies router — miner-facing policy registry.

Status: COMPLETE (Phase 6).

POST /policies                 submit (API key; SHA-256 recomputed server-side)
GET  /policies                 list registered policies
GET  /policies/{id}            one policy
GET  /policies/{id}/artifact   the exact submitted bytes
"""

from typing import cast

from fastapi import APIRouter, HTTPException, Request, Response, status

from backend.schemas import PolicyResponse, PolicySubmitRequest
from backend.security import require_api_key
from backend.services.policy_service import (
    PolicyRejectedError,
    PolicyService,
    PolicyTooLargeError,
)

router = APIRouter(prefix="/policies", tags=["policies"])


def _policies(request: Request) -> PolicyService:
    return cast(PolicyService, request.app.state.policies)


@router.post("", status_code=status.HTTP_201_CREATED, response_model=PolicyResponse)
@router.post("/", status_code=status.HTTP_201_CREATED, response_model=PolicyResponse)
async def submit_policy(body: PolicySubmitRequest, request: Request) -> PolicyResponse:
    """Register a policy artifact after verifying its SHA-256."""
    require_api_key(request)
    try:
        return await _policies(request).submit(body)
    except PolicyTooLargeError as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    except PolicyRejectedError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("", response_model=list[PolicyResponse])
@router.get("/", response_model=list[PolicyResponse])
async def list_policies(request: Request) -> list[PolicyResponse]:
    return await _policies(request).list()


@router.get("/{policy_id}", response_model=PolicyResponse)
async def get_policy(policy_id: str, request: Request) -> PolicyResponse:
    policy = await _policies(request).get(policy_id)
    if policy is None:
        raise HTTPException(status_code=404, detail=f"policy {policy_id} not found")
    return policy


@router.get("/{policy_id}/artifact")
async def get_policy_artifact(policy_id: str, request: Request) -> Response:
    data = await _policies(request).artifact_bytes(policy_id)
    if data is None:
        raise HTTPException(status_code=404, detail=f"policy {policy_id} artifact not found")
    return Response(content=data, media_type="application/octet-stream")
