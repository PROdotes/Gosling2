"""Pure path translation helpers between Jazler (ONAIR) and Gosling2 (local)."""

import os
from typing import Mapping, Optional

from src.engine import config


def _effective_drive_map(drive_map: Optional[Mapping[str, str]]) -> Mapping[str, str]:
    return config.JAZLER_DRIVE_MAP if drive_map is None else drive_map


def jazler_to_local_path(
    jazler_path: str, drive_map: Optional[Mapping[str, str]] = None
) -> str:
    """Translate a Jazler DB path (e.g. 'B:\\Songs\\a.mp3') to a local path ('Z:\\Songs\\a.mp3')."""
    if not jazler_path:
        return ""

    mapping = _effective_drive_map(drive_map)
    lower = jazler_path.lower()
    for jazler_prefix, local_prefix in mapping.items():
        if lower.startswith(jazler_prefix.lower()):
            return local_prefix + jazler_path[len(jazler_prefix) :]
    return jazler_path


def local_to_jazler_path(
    local_path: str, drive_map: Optional[Mapping[str, str]] = None
) -> str:
    """Translate a local Gosling2 path (e.g. 'Z:\\Songs\\a.mp3') to a Jazler DB path ('B:\\Songs\\a.mp3')."""
    if not local_path:
        return ""

    mapping = _effective_drive_map(drive_map)
    lower = local_path.lower()
    for jazler_prefix, local_prefix in mapping.items():
        if lower.startswith(local_prefix.lower()):
            return jazler_prefix + local_path[len(local_prefix) :]
    return local_path


def normalize_path_key(path: str) -> str:
    """Return a canonical lowercase Windows-style key for path equality comparisons."""
    if not path:
        return ""
    cleaned = path.strip().replace("/", "\\")
    return os.path.normcase(os.path.normpath(cleaned))
