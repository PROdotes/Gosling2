"""Read-only sync service linking Gosling2 songs to Jazler RadioStar IDs."""

from pathlib import Path
from typing import Callable, Literal, Optional

from src.data.jazler_link_repository import JazlerLinkRepository
from src.engine import config
from src.jazler import (
    JazlerConnector,
    JazlerSong,
    ensure_test_db,
    normalize_path_key,
)
from src.services.logger import logger

JazlerTarget = Literal["test", "live"]


def _index_jazler_by_path(songs: list[JazlerSong]) -> dict[str, JazlerSong]:
    """Map normalized local path -> JazlerSong (deterministic on duplicates)."""
    by_path: dict[str, JazlerSong] = {}
    for song in sorted(songs, key=lambda s: (not s.enabled, s.auid)):
        key = normalize_path_key(song.local_path)
        if key and key not in by_path:
            by_path[key] = song
    return by_path


class JazlerSyncService:
    """Reconciles JazlerLinks against Jazler's snDatabase (strictly read-only)."""

    def __init__(
        self,
        repo: Optional[JazlerLinkRepository] = None,
        connector_factory: Optional[Callable[[Path], JazlerConnector]] = None,
    ) -> None:
        self._repo = repo or JazlerLinkRepository(str(config.get_db_path()))
        self._connector_factory = connector_factory or (
            lambda path: JazlerConnector(path, read_only=True)
        )

    def resolve_db_path(
        self, target: JazlerTarget = "test", *, refresh_test_copy: bool = False
    ) -> Path:
        """Resolve the Jazler .accdb path for 'test' (copy-if-missing) or 'live'."""
        if target == "test":
            path = ensure_test_db(refresh=refresh_test_copy)
            if path is None:
                raise FileNotFoundError(
                    "Neither Jazler test DB nor live DB is reachable."
                )
            return path
        if target == "live":
            path = config.JAZLER_LIVE_DB_PATH
            if not path.exists():
                raise FileNotFoundError(f"Jazler live DB not reachable: {path}")
            return path
        raise ValueError(
            f"Unknown Jazler target '{target}'. Expected 'test' or 'live'."
        )

    def sync_links(
        self,
        target: JazlerTarget = "test",
        *,
        db_path: Optional[Path] = None,
        refresh_test_copy: bool = False,
    ) -> dict:
        """Read Jazler's snDatabase (read-only) and update Gosling2's JazlerLinks.

        Existing links are preserved by Jazler AUID so a file renamed in Gosling2
        stays linked and surfaces path drift in Phase 2 instead of looking unlinked.
        """
        resolved_path = (
            Path(db_path)
            if db_path is not None
            else self.resolve_db_path(target, refresh_test_copy=refresh_test_copy)
        )
        logger.debug(
            f"[JazlerSyncService] -> sync_links(target={target}, db='{resolved_path}')"
        )

        with self._connector_factory(resolved_path) as connector:
            jazler_songs = connector.list_songs()

        by_auid = {s.auid: s for s in jazler_songs}
        by_path = _index_jazler_by_path(jazler_songs)

        existing_links = self._repo.get_all_links()
        active_songs = self._repo.get_active_song_paths()
        active_by_id = dict(active_songs)

        upserts: list[tuple[int, int, str]] = []
        removals: list[int] = []
        matched_new = 0
        refreshed = 0
        unchanged = 0
        unlinked = 0

        # Pass 1: reconcile existing links by AUID first so renames keep their link.
        for source_id, link in existing_links.items():
            if source_id not in active_by_id:
                removals.append(source_id)
                continue

            current_jz = by_auid.get(link["jazler_id"])
            if current_jz is not None:
                if current_jz.local_path != link["jazler_path"]:
                    upserts.append((source_id, current_jz.auid, current_jz.local_path))
                    refreshed += 1
                else:
                    unchanged += 1
                continue

            # Stored AUID no longer exists in Jazler: check if re-added under a new AUID.
            path_match = by_path.get(normalize_path_key(active_by_id[source_id]))
            if path_match is not None:
                upserts.append((source_id, path_match.auid, path_match.local_path))
                refreshed += 1
            else:
                removals.append(source_id)
                unlinked += 1

        # Pass 2: match currently unlinked active songs by normalized local path.
        for source_id, source_path in active_songs:
            if source_id in existing_links:
                continue
            path_match = by_path.get(normalize_path_key(source_path))
            if path_match is not None:
                upserts.append((source_id, path_match.auid, path_match.local_path))
                matched_new += 1

        if upserts or removals:
            self._repo.apply_sync_diff(upserts, removals)
            logger.info(
                f"[JazlerSyncService] JAZLER_LINKS_SYNCED "
                f"matched_new={matched_new} refreshed={refreshed} "
                f"unlinked={unlinked} total_linked={matched_new + refreshed + unchanged}"
            )

        summary = {
            "db_target": str(resolved_path),
            "total_jazler": len(jazler_songs),
            "total_gosling": len(active_songs),
            "matched_new": matched_new,
            "refreshed": refreshed,
            "unchanged": unchanged,
            "unlinked": unlinked,
            "total_linked": matched_new + refreshed + unchanged,
        }
        logger.debug(f"[JazlerSyncService] <- sync_links() {summary}")
        return summary
