"""Repository for the JazlerLinks mirror table.

Machine-derived mirror of Jazler RadioStar's snDatabase (AUID + local-mapped
fldFilename), EXCLUDED_FROM_AUDIT and recomputable via JazlerSyncService.
"""

import sqlite3
from typing import Optional

from src.data.base_repository import BaseRepository
from src.services.logger import logger


class JazlerLinkRepository(BaseRepository):
    """CRUD access for JazlerLinks."""

    def get_by_source_id(
        self, source_id: int, conn: Optional[sqlite3.Connection] = None
    ) -> Optional[dict]:
        """Return the Jazler link dict for one song, or None if unlinked."""
        local_conn = conn or self.get_connection()
        try:
            row = local_conn.execute(
                """
                SELECT SourceID, JazlerID, JazlerPath, SyncedAt
                FROM JazlerLinks
                WHERE SourceID = ?
                """,
                (source_id,),
            ).fetchone()
            if row is None:
                return None
            return {
                "source_id": row[0],
                "jazler_id": row[1],
                "jazler_path": row[2],
                "synced_at": row[3],
            }
        finally:
            if conn is None:
                local_conn.close()

    def get_all_links(
        self, conn: Optional[sqlite3.Connection] = None
    ) -> dict[int, dict]:
        """Return {source_id: link_dict} for all rows in JazlerLinks."""
        local_conn = conn or self.get_connection()
        try:
            rows = local_conn.execute("""
                SELECT SourceID, JazlerID, JazlerPath, SyncedAt
                FROM JazlerLinks
                """).fetchall()
            return {
                row[0]: {
                    "source_id": row[0],
                    "jazler_id": row[1],
                    "jazler_path": row[2],
                    "synced_at": row[3],
                }
                for row in rows
            }
        finally:
            if conn is None:
                local_conn.close()

    def get_active_song_paths(
        self, conn: Optional[sqlite3.Connection] = None
    ) -> list[tuple[int, str]]:
        """Return [(SourceID, SourcePath)] for all non-deleted songs with a path."""
        local_conn = conn or self.get_connection()
        try:
            rows = local_conn.execute("""
                SELECT m.SourceID, m.SourcePath
                FROM Songs s
                JOIN MediaSources m ON s.SourceID = m.SourceID
                WHERE m.IsDeleted = 0
                  AND m.SourcePath IS NOT NULL
                  AND m.SourcePath != ''
                """).fetchall()
            return [(row[0], row[1]) for row in rows]
        finally:
            if conn is None:
                local_conn.close()

    def upsert_link(
        self,
        source_id: int,
        jazler_id: int,
        jazler_path: str,
        conn: sqlite3.Connection,
    ) -> int:
        """Insert or replace one JazlerLinks row. Returns rowcount; does NOT commit."""
        cursor = conn.cursor()
        cursor.execute(
            """
            INSERT OR REPLACE INTO JazlerLinks
                (SourceID, JazlerID, JazlerPath, SyncedAt)
            VALUES (?, ?, ?, datetime('now'))
            """,
            (source_id, jazler_id, jazler_path),
        )
        return cursor.rowcount

    def delete_link(self, source_id: int, conn: sqlite3.Connection) -> int:
        """Delete one JazlerLinks row. Returns rowcount; does NOT commit."""
        cursor = conn.cursor()
        cursor.execute("DELETE FROM JazlerLinks WHERE SourceID = ?", (source_id,))
        return cursor.rowcount

    def apply_sync_diff(
        self,
        upserts: list[tuple[int, int, str]],
        removals: list[int],
    ) -> dict[str, int]:
        """Apply a batch of upserts and removals atomically in one transaction."""
        logger.debug(
            f"[JazlerLinkRepository] -> apply_sync_diff("
            f"upserts={len(upserts)}, removals={len(removals)})"
        )
        conn = self.get_connection()
        try:
            upserted = 0
            for source_id, jazler_id, jazler_path in upserts:
                upserted += self.upsert_link(source_id, jazler_id, jazler_path, conn)

            removed = 0
            for source_id in removals:
                removed += self.delete_link(source_id, conn)

            conn.commit()
            if upserted or removed:
                logger.info(
                    f"[JazlerLinkRepository] SYNC_DIFF_APPLIED "
                    f"upserted={upserted} removed={removed}"
                )
            logger.debug(
                f"[JazlerLinkRepository] <- apply_sync_diff("
                f"upserted={upserted}, removed={removed})"
            )
            return {"upserted": upserted, "removed": removed}
        except Exception as e:
            conn.rollback()
            logger.error(f"[JazlerLinkRepository] apply_sync_diff FAILED: {e}")
            raise
        finally:
            conn.close()
