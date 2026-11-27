"""HTTP interface for Jazler RadioStar coexistence (read-only link sync)."""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException

from src.services.jazler_sync_service import JazlerSyncService
from src.services.logger import logger

router = APIRouter(prefix="/api/v1/jazler", tags=["Jazler"])


def _get_service() -> JazlerSyncService:
    return JazlerSyncService()


@router.post("/sync")
def sync_jazler_links(
    target: Literal["test", "live"] = "test",
    refresh_test_copy: bool = False,
    service: JazlerSyncService = Depends(_get_service),
) -> dict:
    """Run a read-only Jazler DB scan and refresh Gosling2's JazlerLinks table."""
    logger.debug(
        f"[JazlerRouter] sync_jazler_links(target={target}, "
        f"refresh_test_copy={refresh_test_copy})"
    )
    try:
        return service.sync_links(target=target, refresh_test_copy=refresh_test_copy)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
