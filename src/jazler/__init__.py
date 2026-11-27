"""Isolated Jazler RadioStar connector package.

Self-contained so it can be deleted cleanly when Jazler is retired.
"""

from src.jazler.connector import (
    JazlerConnector,
    JazlerReadOnlyError,
    JazlerSafetyError,
    JazlerSong,
    assert_not_live_db,
    ensure_test_db,
)
from src.jazler.paths import (
    jazler_to_local_path,
    local_to_jazler_path,
    normalize_path_key,
)

__all__ = [
    "JazlerConnector",
    "JazlerReadOnlyError",
    "JazlerSafetyError",
    "JazlerSong",
    "assert_not_live_db",
    "ensure_test_db",
    "jazler_to_local_path",
    "local_to_jazler_path",
    "normalize_path_key",
]
