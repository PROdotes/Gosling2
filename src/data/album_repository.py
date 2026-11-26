import sqlite3
from typing import List, Optional, Dict, Mapping, Any

from src.data.base_repository import BaseRepository
from src.models.domain import Album
from src.services.logger import logger


class AlbumRepository(BaseRepository):
    """Repository for loading first-class Album records."""

    _COLUMNS = "AlbumID, AlbumTitle, AlbumType, ReleaseYear"

    _SLIM_SELECT_JOINS = """
        SELECT
            a.AlbumID, a.AlbumTitle, a.AlbumType, a.ReleaseYear,
            (
                SELECT GROUP_CONCAT(an.DisplayName, ', ')
                FROM AlbumCredits ac
                JOIN ArtistNames an ON ac.CreditedNameID = an.NameID AND an.IsDeleted = 0
                JOIN Roles r ON ac.RoleID = r.RoleID
                WHERE ac.AlbumID = a.AlbumID AND r.RoleName = 'Performer'
            ) AS DisplayArtist,
            MIN(p.PublisherName) AS DisplayPublisher,
            COALESCE(ts.SongCount, 0) AS SongCount,
            COALESCE(ts.ExpectedTrackCount, 0) AS ExpectedTrackCount
        FROM Albums a
        LEFT JOIN AlbumPublishers ap ON a.AlbumID = ap.AlbumID
        LEFT JOIN Publishers p ON ap.PublisherID = p.PublisherID AND p.IsDeleted = 0
        LEFT JOIN (
            SELECT
                AlbumID,
                SUM(DiscSongs) AS SongCount,
                SUM(CASE WHEN MaxTrack > DiscSongs THEN MaxTrack ELSE DiscSongs END) AS ExpectedTrackCount
            FROM (
                SELECT
                    sa.AlbumID,
                    CASE WHEN sa.DiscNumber > 0 THEN sa.DiscNumber ELSE 0 END AS DiscKey,
                    COUNT(*) AS DiscSongs,
                    MAX(CASE WHEN sa.TrackNumber > 0 THEN sa.TrackNumber ELSE 0 END) AS MaxTrack
                FROM SongAlbums sa
                JOIN MediaSources ms ON sa.SourceID = ms.SourceID
                WHERE ms.IsDeleted = 0
                GROUP BY sa.AlbumID, DiscKey
            )
            GROUP BY AlbumID
        ) ts ON ts.AlbumID = a.AlbumID
    """

    _SLIM_GROUP_ORDER = "GROUP BY a.AlbumID ORDER BY a.AlbumTitle COLLATE NOCASE ASC"

    def get_all(self, conn: Optional[sqlite3.Connection] = None) -> List[Album]:
        """Fetch the full album directory."""
        logger.debug("[AlbumRepository] -> get_all()")
        query = f"SELECT {self._COLUMNS} FROM Albums WHERE IsDeleted = 0 ORDER BY AlbumTitle COLLATE NOCASE ASC"

        if conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(query).fetchall()
            return [self._row_to_album(row) for row in rows]

        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            rows = new_conn.execute(query).fetchall()
            result = [self._row_to_album(row) for row in rows]
            logger.debug(f"[AlbumRepository] <- get_all() count={len(result)}")
            return result

    def search_slim(
        self, query: str, conn: Optional[sqlite3.Connection] = None
    ) -> List[dict]:
        """Fast list-view query. Returns dicts for AlbumSlimView — no tracklist hydration."""
        logger.debug(f"[AlbumRepository] -> search_slim(q='{query}')")
        where = """
            WHERE a.IsDeleted = 0
              AND (a.AlbumTitle_Search LIKE ? OR EXISTS (
                SELECT 1 FROM AlbumCredits ac2
                JOIN ArtistNames an2 ON ac2.CreditedNameID = an2.NameID AND an2.IsDeleted = 0
                WHERE ac2.AlbumID = a.AlbumID AND an2.DisplayName_Search LIKE ?
              ))
        """
        sql = f"{self._SLIM_SELECT_JOINS} {where} {self._SLIM_GROUP_ORDER}"
        params = (f"%{query}%", f"%{query}%")
        if conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(sql, params).fetchall()
            return [dict(row) for row in rows]

        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            rows = new_conn.execute(sql, params).fetchall()
            result = [dict(row) for row in rows]
            logger.debug(
                f"[AlbumRepository] <- search_slim(q='{query}') count={len(result)}"
            )
            return result

    def get_slim_by_ids(
        self, album_ids: List[int], conn: Optional[sqlite3.Connection] = None
    ) -> List[dict]:
        """Fetch slim list-view rows for a specific set of AlbumIDs. Same column shape as search_slim."""
        if not album_ids:
            return []
        placeholders = ",".join(["?" for _ in album_ids])
        where = f"WHERE a.IsDeleted = 0 AND a.AlbumID IN ({placeholders})"
        sql = f"{self._SLIM_SELECT_JOINS} {where} {self._SLIM_GROUP_ORDER}"
        if conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(sql, album_ids).fetchall()
            return [dict(row) for row in rows]

        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            rows = new_conn.execute(sql, album_ids).fetchall()
            result = [dict(row) for row in rows]
            logger.debug(f"[AlbumRepository] <- get_slim_by_ids() count={len(result)}")
            return result

    def get_by_id(
        self, album_id: int, conn: Optional[sqlite3.Connection] = None
    ) -> Optional[Album]:
        """Fetch a single album by ID."""
        logger.debug(f"[AlbumRepository] -> get_by_id(id={album_id})")
        query = (
            f"SELECT {self._COLUMNS} FROM Albums WHERE AlbumID = ? AND IsDeleted = 0"
        )
        if conn:
            conn.row_factory = sqlite3.Row
            row = conn.execute(query, (album_id,)).fetchone()
            if row is None:
                return None
            return self._row_to_album(row)

        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            row = new_conn.execute(query, (album_id,)).fetchone()
            if row is None:
                logger.warning(
                    f"[AlbumRepository] <- get_by_id(id={album_id}) NOT_FOUND"
                )
                return None
            result = self._row_to_album(row)
            logger.debug(
                f"[AlbumRepository] <- get_by_id(id={album_id}) '{result.title}'"
            )
            return result

    def get_song_ids_by_album(
        self, album_id: int, conn: Optional[sqlite3.Connection] = None
    ) -> List[int]:
        """Fetch all song IDs linked to an album."""
        logger.debug(f"[AlbumRepository] -> get_song_ids_by_album(id={album_id})")
        return self._get_song_ids_for_albums([album_id], conn).get(album_id, [])

    def _get_song_ids_for_albums(
        self, album_ids: List[int], conn: Optional[sqlite3.Connection] = None
    ) -> Dict[int, List[int]]:
        """Batch fetch song IDs for a set of albums in a single query."""
        if not album_ids:
            return {}

        logger.debug(
            f"[AlbumRepository] -> _get_song_ids_for_albums(count={len(album_ids)})"
        )
        placeholders = ",".join(["?"] * len(album_ids))
        query = f"""
            SELECT sa.AlbumID, sa.SourceID
            FROM SongAlbums sa
            JOIN MediaSources ms ON sa.SourceID = ms.SourceID
            WHERE sa.AlbumID IN ({placeholders}) AND ms.IsDeleted = 0
            ORDER BY sa.DiscNumber, sa.TrackNumber, sa.SourceID
        """

        results: Dict[int, List[int]] = {}
        if conn:
            rows = conn.execute(query, album_ids).fetchall()
            for album_id, song_id in rows:
                results.setdefault(album_id, []).append(song_id)
            return results

        with self._get_connection() as new_conn:
            rows = new_conn.execute(query, album_ids).fetchall()
            for album_id, song_id in rows:
                results.setdefault(album_id, []).append(song_id)

            logger.debug(
                f"[AlbumRepository] <- _get_song_ids_for_albums() grouped={len(results)} albums"
            )
            return results

    def create_album(
        self,
        title: str,
        album_type: Optional[str],
        release_year: Optional[int],
        conn: sqlite3.Connection,
        title_search: Optional[str] = None,
    ) -> int:
        """
        Get-or-create an Album by title+year. Reactivates soft-deleted. Returns album_id. Does NOT commit.
        title_search is the diacritic-stripped lowercase shadow for the search index;
        consumed only when this call inserts a brand-new Albums row.
        """
        logger.debug(
            f"[AlbumRepository] -> create_album(title='{title}', year={release_year})"
        )
        cursor = conn.cursor()
        row = cursor.execute(
            "SELECT AlbumID, IsDeleted FROM Albums WHERE AlbumTitle = ? COLLATE UTF8_NOCASE AND ReleaseYear IS ?",
            (title, release_year),
        ).fetchone()
        if row:
            album_id = row[0]
            if row[1]:
                cursor.execute(
                    "UPDATE Albums SET IsDeleted = 0 WHERE AlbumID = ?", (album_id,)
                )
            logger.debug(
                f"[AlbumRepository] <- create_album() reused album_id={album_id}"
            )
            return album_id
        cursor.execute(
            "INSERT INTO Albums (AlbumTitle, AlbumTitle_Search, AlbumType, ReleaseYear) VALUES (?, ?, ?, ?)",
            (title, title_search, album_type, release_year),
        )
        album_id = cursor.lastrowid
        logger.debug(f"[AlbumRepository] <- create_album() created album_id={album_id}")
        return album_id

    def update_album(
        self, album_id: int, fields: dict, conn: sqlite3.Connection
    ) -> int:
        """
        Update editable Album fields. Partial updates -- only send changed fields.
        Returns rowcount. Does NOT commit.
        """
        logger.debug(
            f"[AlbumRepository] -> update_album(album_id={album_id}, fields={list(fields.keys())})"
        )
        col_map = {
            "title": "AlbumTitle",
            "title_search": "AlbumTitle_Search",
            "album_type": "AlbumType",
            "release_year": "ReleaseYear",
        }
        valid = {k: v for k, v in fields.items() if k in col_map}
        if not valid:
            return
        set_clause = ", ".join(f"{col_map[k]} = ?" for k in valid)
        cursor = conn.cursor()
        cursor.execute(
            f"UPDATE Albums SET {set_clause} WHERE AlbumID = ?",
            (*valid.values(), album_id),
        )
        logger.debug("[AlbumRepository] <- update_album() done")
        return cursor.rowcount

    def get_unlinked_ids(self, conn: sqlite3.Connection) -> List[int]:
        """Return IDs of all active albums with no active song links."""
        query = """
            SELECT a.AlbumID FROM Albums a
            WHERE a.IsDeleted = 0
              AND NOT EXISTS (
                SELECT 1 FROM SongAlbums sa
                JOIN MediaSources ms ON sa.SourceID = ms.SourceID
                WHERE sa.AlbumID = a.AlbumID AND ms.IsDeleted = 0
              )
        """
        rows = conn.execute(query).fetchall()
        return [row[0] for row in rows]

    def soft_delete(self, album_id: int, conn: sqlite3.Connection) -> bool:
        """Set IsDeleted = 1 for an album. Returns True if a record was updated."""
        logger.debug(f"[AlbumRepository] -> soft_delete(id={album_id})")
        cursor = conn.cursor()
        cursor.execute(
            "UPDATE Albums SET IsDeleted = 1 WHERE AlbumID = ? AND IsDeleted = 0",
            (album_id,),
        )
        updated = cursor.rowcount > 0
        logger.debug(
            f"[AlbumRepository] <- soft_delete(id={album_id}) updated={updated}"
        )
        return updated

    def delete_album_links(self, album_id: int, conn: sqlite3.Connection) -> None:
        """Hard-delete AlbumCredits and AlbumPublishers rows for this album. Does NOT commit."""
        logger.debug(f"[AlbumRepository] -> delete_album_links(id={album_id})")
        conn.execute("DELETE FROM AlbumCredits WHERE AlbumID = ?", (album_id,))
        conn.execute("DELETE FROM AlbumPublishers WHERE AlbumID = ?", (album_id,))
        logger.debug(f"[AlbumRepository] <- delete_album_links(id={album_id}) done")

    def _row_to_album(self, row: Mapping[str, Any]) -> Album:
        return Album(
            id=row["AlbumID"],
            title=row["AlbumTitle"],
            album_type=row["AlbumType"],
            release_year=row["ReleaseYear"],
        )
