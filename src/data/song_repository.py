import sqlite3
from typing import List, Optional, Mapping, Any, Dict, TYPE_CHECKING
from src.models.domain import Song
from src.data.media_source_repository import MediaSourceRepository
from src.data.tag_repository import TagRepository
from src.data.song_album_repository import SongAlbumRepository
from src.data.publisher_repository import PublisherRepository
from src.services.logger import logger
from src.engine.config import FILTER_TAG_SECTION_PREFIX, ProcessingStatus
from src.utils.text import normalize_for_search

if TYPE_CHECKING:
    from src.services.credit_service import CreditService
    from src.services.media_source_service import MediaSourceService

# ── Review blocker SQL fragments ─────────────────────────────────────────────
# These mirror compute_review_blockers() in view_models.py.
# If you add/remove a blocker, update BOTH places.
BLOCKER_SQL = """
    m.MediaName IS NULL OR m.MediaName = ''
    OR s.RecordingYear IS NULL
    OR NOT EXISTS (SELECT 1 FROM SongCredits sc JOIN Roles r ON sc.RoleID = r.RoleID WHERE sc.SourceID = m.SourceID AND r.RoleName = 'Performer')
    OR NOT EXISTS (SELECT 1 FROM SongCredits sc JOIN Roles r ON sc.RoleID = r.RoleID WHERE sc.SourceID = m.SourceID AND r.RoleName = 'Composer')
    OR NOT EXISTS (SELECT 1 FROM MediaSourceTags mst JOIN Tags t ON mst.TagID = t.TagID WHERE mst.SourceID = m.SourceID AND t.TagCategory = 'Genre' AND t.IsDeleted = 0)
    OR NOT EXISTS (SELECT 1 FROM RecordingPublishers rp WHERE rp.SourceID = m.SourceID)
    OR NOT EXISTS (SELECT 1 FROM SongAlbums sa WHERE sa.SourceID = m.SourceID)
"""

NO_BLOCKER_SQL = """
    m.MediaName IS NOT NULL AND m.MediaName != ''
    AND s.RecordingYear IS NOT NULL
    AND EXISTS (SELECT 1 FROM SongCredits sc JOIN Roles r ON sc.RoleID = r.RoleID WHERE sc.SourceID = m.SourceID AND r.RoleName = 'Performer')
    AND EXISTS (SELECT 1 FROM SongCredits sc JOIN Roles r ON sc.RoleID = r.RoleID WHERE sc.SourceID = m.SourceID AND r.RoleName = 'Composer')
    AND EXISTS (SELECT 1 FROM MediaSourceTags mst JOIN Tags t ON mst.TagID = t.TagID WHERE mst.SourceID = m.SourceID AND t.TagCategory = 'Genre' AND t.IsDeleted = 0)
    AND EXISTS (SELECT 1 FROM RecordingPublishers rp WHERE rp.SourceID = m.SourceID)
    AND EXISTS (SELECT 1 FROM SongAlbums sa WHERE sa.SourceID = m.SourceID)
"""
# ─────────────────────────────────────────────────────────────────────────────


class SongRepository(MediaSourceRepository):
    """Repository for loading Song domain models from the SQLite database."""

    # The Golden Truth: All song queries MUST fetch these columns.
    _AGE_DAYS_SQL = """(
                SELECT MAX(0, CAST(julianday('now') - julianday(MIN(cl.changed_at)) AS INTEGER))
                FROM ChangeLog cl
                WHERE cl.table_name = 'MediaSources' AND cl.entity_id = m.SourceID
            ) AS age_days"""

    _COLUMNS = f"""
        m.SourceID, m.TypeID, m.SourcePath, m.SourceDuration, m.AudioHash,
        m.ProcessingStatus, m.IsActive, m.SourceNotes, m.MediaName,
        s.TempoBPM, s.RecordingYear, s.ISRC,
        so.OriginPath,
        jl.JazlerID, jl.JazlerPath,
        {_AGE_DAYS_SQL}
    """

    _SLIM_DISPLAY_ARTIST_SQL = """(
                SELECT GROUP_CONCAT(an_p.DisplayName, ', ')
                FROM SongCredits sc_p
                JOIN ArtistNames an_p ON sc_p.CreditedNameID = an_p.NameID AND an_p.IsDeleted = 0
                JOIN Roles r_p ON sc_p.RoleID = r_p.RoleID
                WHERE sc_p.SourceID = m.SourceID AND r_p.RoleName = 'Performer'
            ) AS DisplayArtist"""
    _JOIN = "FROM MediaSources m JOIN Songs s ON m.SourceID = s.SourceID AND m.TypeID = (SELECT TypeID FROM Types WHERE TypeName = 'Song') AND m.IsDeleted = 0 LEFT JOIN StagingOrigins so ON so.SourceID = m.SourceID LEFT JOIN JazlerLinks jl ON jl.SourceID = m.SourceID"

    def __init__(
        self,
        db_path: str,
        credit_service: Optional["CreditService"] = None,
        media_source_service: Optional["MediaSourceService"] = None,
    ):
        """Initialize SongRepository with optional service dependencies."""
        super().__init__(db_path)

        # Lazy import to avoid circular dependencies
        if credit_service is None:
            from src.services.credit_service import CreditService

            credit_service = CreditService(db_path)
        if media_source_service is None:
            from src.services.media_source_service import MediaSourceService

            media_source_service = MediaSourceService(db_path)

        self._credit_service = credit_service
        self._media_source_service = media_source_service

    def insert(self, song: Song, conn: sqlite3.Connection) -> int:
        """
        Atomic insert into MediaSources, Songs, and all relationship tables.
        Modular: delegates core MediaSource record to service, relationships to specialized repos/services.
        Returns the new SourceID.
        """
        logger.debug(
            f"[SongRepository] -> insert(name='{song.title}', path='{song.source_path}')"
        )

        # 1. Insert core record using media source service (normalizes search fields)
        source_id = self._media_source_service.insert_source(song, "Song", conn)

        # 2. Insert song-specific extension record
        cursor = conn.cursor()
        cursor.execute(
            """
            INSERT INTO Songs (SourceID, TempoBPM, RecordingYear, ISRC)
            VALUES (?, ?, ?, ?)
            """,
            (source_id, song.bpm, song.year, song.isrc),
        )

        # 3. Insert relationship data
        tag_repo = TagRepository(self.db_path)
        album_repo = SongAlbumRepository(self.db_path)
        pub_repo = PublisherRepository(self.db_path)

        # Use credit service to normalize display names for search
        self._credit_service.insert_credits(source_id, song.credits, conn)
        tag_repo.insert_tags(source_id, song.tags, conn)
        album_repo.insert_albums(source_id, song.albums, conn)
        pub_repo.insert_song_publishers(source_id, song.publishers, conn)

        logger.info(
            f"[SongRepository] <- insert() INGESTED ID={source_id} '{song.title}'"
        )
        return source_id

    def reactivate_ghost(
        self, ghost_id: int, song: Song, conn: sqlite3.Connection
    ) -> None:
        """
        Reactivate a soft-deleted ghost song record with new metadata.
        1. Verify ghost exists and is deleted
        2. Update MediaSources with normalized search field (delegated to service)
        3. Update Songs table
        4. Delete old relationships and insert new ones (delegated to services)
        """
        logger.debug(
            f"[SongRepository] -> reactivate_ghost(id={ghost_id}, title='{song.media_name}')"
        )

        # 1. Verify ghost exists
        cursor = conn.cursor()
        cursor.execute(
            "SELECT IsDeleted FROM MediaSources WHERE SourceID = ?", (ghost_id,)
        )
        row = cursor.fetchone()
        if not row:
            raise ValueError(f"Ghost ID {ghost_id} does not exist")
        if row[0] != 1:
            raise ValueError(f"Song ID {ghost_id} is not deleted (IsDeleted={row[0]})")

        # 2. Update MediaSources table with normalized search field (use service)
        self._media_source_service.reactivate_source(ghost_id, song, conn)

        # 3. Update Songs table
        cursor = conn.cursor()
        cursor.execute(
            """
            UPDATE Songs
            SET TempoBPM = ?,
                RecordingYear = ?,
                ISRC = ?
            WHERE SourceID = ?
            """,
            (song.bpm, song.year, song.isrc, ghost_id),
        )

        # 4. Delete old relationships and insert new ones
        self.delete_song_links(ghost_id, conn)

        tag_repo = TagRepository(self.db_path)
        album_repo = SongAlbumRepository(self.db_path)
        pub_repo = PublisherRepository(self.db_path)

        # Use credit service to normalize display names for search
        self._credit_service.insert_credits(ghost_id, song.credits, conn)

        tag_repo.insert_tags(ghost_id, song.tags, conn)
        album_repo.insert_albums(ghost_id, song.albums, conn)
        pub_repo.insert_song_publishers(ghost_id, song.publishers, conn)

        logger.info(
            f"[SongRepository] <- reactivate_ghost() REACTIVATED ID={ghost_id} '{song.media_name}'"
        )

    def update_scalars(
        self, song_id: int, fields: dict, conn: sqlite3.Connection
    ) -> None:
        """
        Update editable scalar fields for a song. Partial updates — only send changed fields.
        Splits updates between MediaSources (media_name, is_active) and Songs (bpm, year, isrc).
        Does NOT commit.
        """
        logger.debug(
            f"[SongRepository] -> update_scalars(id={song_id}, fields={list(fields.keys())})"
        )

        media_source_fields = {
            k: v
            for k, v in fields.items()
            if k
            in (
                "media_name",
                "media_name_search",
                "is_active",
                "processing_status",
                "source_path",
                "audio_hash",
                "notes",
            )
        }
        songs_fields = {k: v for k, v in fields.items() if k in ("bpm", "year", "isrc")}

        col_map = {
            "media_name": "MediaName",
            "media_name_search": "MediaName_Search",
            "is_active": "IsActive",
            "processing_status": "ProcessingStatus",
            "source_path": "SourcePath",
            "audio_hash": "AudioHash",
            "notes": "SourceNotes",
            "bpm": "TempoBPM",
            "year": "RecordingYear",
            "isrc": "ISRC",
        }

        cursor = conn.cursor()
        media_rowcount = 0
        if media_source_fields:
            set_clause = ", ".join(f"{col_map[k]} = ?" for k in media_source_fields)
            cursor.execute(
                f"UPDATE MediaSources SET {set_clause} WHERE SourceID = ?",
                (*media_source_fields.values(), song_id),
            )
            media_rowcount = cursor.rowcount

        if songs_fields:
            set_clause = ", ".join(f"{col_map[k]} = ?" for k in songs_fields)
            cursor.execute(
                f"UPDATE Songs SET {set_clause} WHERE SourceID = ?",
                (*songs_fields.values(), song_id),
            )

        logger.debug(f"[SongRepository] <- update_scalars(id={song_id}) done")
        return media_rowcount if media_source_fields else cursor.rowcount

    def get_deleted_by_id(
        self, song_id: int, conn: Optional[sqlite3.Connection] = None
    ) -> Optional[dict]:
        """
        Fetch the bare row for a soft-deleted song (rejected or plain-deleted).
        No joins — all link tables were hard-deleted at delete time, so there's
        nothing else to fetch. Returns None if the ID isn't a deleted song.
        """
        logger.debug(f"[SongRepository] -> get_deleted_by_id(id={song_id})")
        query = """
            SELECT m.SourceID, m.MediaName, m.SourcePath, m.SourceDuration,
                   m.SourceNotes, s.TempoBPM, s.RecordingYear, s.ISRC,
                   so.OriginPath
            FROM MediaSources m
            JOIN Songs s ON m.SourceID = s.SourceID
            LEFT JOIN StagingOrigins so ON so.SourceID = m.SourceID
            WHERE m.SourceID = ? AND m.IsDeleted = 1
        """

        def _run(c):
            c.row_factory = sqlite3.Row
            row = c.execute(query, (song_id,)).fetchone()
            return dict(row) if row else None

        if conn:
            return _run(conn)
        with self._get_connection() as new_conn:
            return _run(new_conn)

    def get_by_id(
        self, song_id: int, conn: Optional[sqlite3.Connection] = None
    ) -> Optional[Song]:
        """Fetch a single Song by its SourceID."""
        logger.debug(f"[SongRepository] -> get_by_id(id={song_id})")
        results = self.get_by_ids([song_id], conn)
        song = results[0] if results else None
        if song:
            logger.debug(f"[SongRepository] <- get_by_id(id={song_id}) '{song.title}'")
        else:
            logger.debug(f"[SongRepository] <- get_by_id(id={song_id}) NOT_FOUND")
        return song

    def get_by_ids(
        self, ids: List[int], conn: Optional[sqlite3.Connection] = None
    ) -> List[Song]:
        """Batch-fetch multiple Songs by their IDs."""
        if not ids:
            return []

        logger.debug(f"[SongRepository] Batch-fetching {len(ids)} songs.")
        placeholders = ",".join(["?" for _ in ids])
        query = (
            f"SELECT {self._COLUMNS} {self._JOIN} WHERE m.SourceID IN ({placeholders})"
        )

        if conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(query, ids).fetchall()
            return [self._row_to_song(row) for row in rows]

        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            rows = new_conn.execute(query, ids).fetchall()
            logger.debug(
                f"[SongRepository] Found {len(rows)} out of {len(ids)} requested songs."
            )
            return [self._row_to_song(row) for row in rows]

    def search_slim(
        self, query: str, conn: Optional[sqlite3.Connection] = None
    ) -> List[dict]:
        """
        Fast list-view query. Returns dicts with only the fields needed for
        card rendering + the detail loading skeleton. No hydration.
        Covers the same search scope as search() via the same UNION subquery.
        """
        logger.debug(f"[SongRepository] -> search_slim(query='{query}')")
        fmt_q = f"%{query}%"

        query_sql = f"""
            SELECT
                m.SourceID, m.MediaName, m.SourcePath, m.SourceDuration, m.ProcessingStatus,
                s.RecordingYear, s.TempoBPM, s.ISRC, m.IsActive,
                {self._SLIM_DISPLAY_ARTIST_SQL},
                MIN(t.TagName) FILTER (WHERE t.TagCategory = 'Genre' AND mst.IsPrimary = 1) AS PrimaryGenre,
                EXISTS (SELECT 1 FROM RecordingPublishers rp WHERE rp.SourceID = m.SourceID) AS has_publisher,
                EXISTS (SELECT 1 FROM SongAlbums sa WHERE sa.SourceID = m.SourceID) AS has_album,
                COUNT(DISTINCT sc.CreditID) FILTER (WHERE r.RoleName = 'Performer') > 0 AS has_performer,
                COUNT(DISTINCT sc.CreditID) FILTER (WHERE r.RoleName = 'Composer') > 0 AS has_composer,
                jl.JazlerID,
                jl.JazlerPath,
                {self._AGE_DAYS_SQL}
            FROM MediaSources m
            JOIN Songs s ON m.SourceID = s.SourceID
                AND m.TypeID = (SELECT TypeID FROM Types WHERE TypeName = 'Song')
                AND m.IsDeleted = 0
            LEFT JOIN JazlerLinks jl ON jl.SourceID = m.SourceID
            LEFT JOIN SongCredits sc ON m.SourceID = sc.SourceID
            LEFT JOIN ArtistNames an ON sc.CreditedNameID = an.NameID AND an.IsDeleted = 0
            LEFT JOIN Roles r ON sc.RoleID = r.RoleID
            LEFT JOIN MediaSourceTags mst ON m.SourceID = mst.SourceID
            LEFT JOIN Tags t ON mst.TagID = t.TagID AND t.IsDeleted = 0
            WHERE m.SourceID IN (
                SELECT m2.SourceID FROM MediaSources m2
                    WHERE m2.MediaName_Search LIKE ? AND m2.IsDeleted = 0
                UNION
                SELECT sa.SourceID FROM SongAlbums sa
                    JOIN Albums a ON sa.AlbumID = a.AlbumID
                    WHERE a.AlbumTitle_Search LIKE ? AND a.IsDeleted = 0
                UNION
                SELECT sc2.SourceID FROM SongCredits sc2
                    JOIN ArtistNames an2 ON sc2.CreditedNameID = an2.NameID
                    WHERE an2.DisplayName_Search LIKE ? AND an2.IsDeleted = 0
                UNION
                SELECT sc3.SourceID FROM SongCredits sc3
                    JOIN ArtistNames an3 ON sc3.CreditedNameID = an3.NameID
                    JOIN Identities i ON an3.OwnerIdentityID = i.IdentityID
                    WHERE i.LegalName LIKE ? AND i.IsDeleted = 0
                UNION
                SELECT rp.SourceID FROM RecordingPublishers rp
                    JOIN Publishers p ON rp.PublisherID = p.PublisherID
                    WHERE p.PublisherName LIKE ? AND p.IsDeleted = 0
                UNION
                SELECT mst2.SourceID FROM MediaSourceTags mst2
                    JOIN Tags t2 ON mst2.TagID = t2.TagID
                    WHERE t2.TagName LIKE ? AND t2.IsDeleted = 0
                UNION
                SELECT s2.SourceID FROM Songs s2
                    WHERE CAST(s2.RecordingYear AS TEXT) LIKE ?
                       OR s2.ISRC LIKE ?
            )
            GROUP BY m.SourceID
        """
        if conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(query_sql, (fmt_q,) * 8).fetchall()
            return [dict(row) for row in rows]

        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            rows = new_conn.execute(query_sql, (fmt_q,) * 8).fetchall()
            logger.debug(
                f"[SongRepository] <- search_slim(query='{query}') found {len(rows)}"
            )
            return [dict(row) for row in rows]

    def search_slim_by_ids(
        self, ids: List[int], conn: Optional[sqlite3.Connection] = None
    ) -> List[dict]:
        """Fetch slim list-view rows for a specific set of SourceIDs."""
        if not ids:
            return []
        placeholders = ",".join(["?" for _ in ids])
        query_sql = f"""
            SELECT
                m.SourceID, m.MediaName, m.SourcePath, m.SourceDuration, m.ProcessingStatus,
                s.RecordingYear, s.TempoBPM, s.ISRC, m.IsActive,
                {self._SLIM_DISPLAY_ARTIST_SQL},
                MIN(t.TagName) FILTER (WHERE t.TagCategory = 'Genre' AND mst.IsPrimary = 1) AS PrimaryGenre,
                EXISTS (SELECT 1 FROM RecordingPublishers rp WHERE rp.SourceID = m.SourceID) AS has_publisher,
                EXISTS (SELECT 1 FROM SongAlbums sa WHERE sa.SourceID = m.SourceID) AS has_album,
                COUNT(DISTINCT sc.CreditID) FILTER (WHERE r.RoleName = 'Performer') > 0 AS has_performer,
                COUNT(DISTINCT sc.CreditID) FILTER (WHERE r.RoleName = 'Composer') > 0 AS has_composer,
                jl.JazlerID,
                jl.JazlerPath,
                {self._AGE_DAYS_SQL}
            FROM MediaSources m
            JOIN Songs s ON m.SourceID = s.SourceID
                AND m.TypeID = (SELECT TypeID FROM Types WHERE TypeName = 'Song')
                AND m.IsDeleted = 0
            LEFT JOIN JazlerLinks jl ON jl.SourceID = m.SourceID
            LEFT JOIN SongCredits sc ON m.SourceID = sc.SourceID
            LEFT JOIN ArtistNames an ON sc.CreditedNameID = an.NameID AND an.IsDeleted = 0
            LEFT JOIN Roles r ON sc.RoleID = r.RoleID
            LEFT JOIN MediaSourceTags mst ON m.SourceID = mst.SourceID
            LEFT JOIN Tags t ON mst.TagID = t.TagID AND t.IsDeleted = 0
            WHERE m.SourceID IN ({placeholders})
            GROUP BY m.SourceID
        """
        if conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(query_sql, ids).fetchall()
            return [dict(row) for row in rows]

        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            rows = new_conn.execute(query_sql, ids).fetchall()
            logger.debug(f"[SongRepository] <- search_slim_by_ids() found {len(rows)}")
            return [dict(row) for row in rows]

    def search_slim_by_identity_ids(
        self,
        identity_ids: List[int],
        conn: Optional[sqlite3.Connection] = None,
    ) -> List[dict]:
        """Slim list-view rows for songs credited to any of the given identity IDs."""
        if not identity_ids:
            return []

        placeholders = ",".join(["?" for _ in identity_ids])
        query_sql = f"""
            SELECT
                m.SourceID, m.MediaName, m.SourcePath, m.SourceDuration, m.ProcessingStatus,
                s.RecordingYear, s.TempoBPM, s.ISRC, m.IsActive,
                {self._SLIM_DISPLAY_ARTIST_SQL},
                MIN(t.TagName) FILTER (WHERE t.TagCategory = 'Genre' AND mst.IsPrimary = 1) AS PrimaryGenre,
                EXISTS (SELECT 1 FROM RecordingPublishers rp WHERE rp.SourceID = m.SourceID) AS has_publisher,
                EXISTS (SELECT 1 FROM SongAlbums sa WHERE sa.SourceID = m.SourceID) AS has_album,
                COUNT(DISTINCT sc.CreditID) FILTER (WHERE r.RoleName = 'Performer') > 0 AS has_performer,
                COUNT(DISTINCT sc.CreditID) FILTER (WHERE r.RoleName = 'Composer') > 0 AS has_composer,
                jl.JazlerID,
                jl.JazlerPath,
                {self._AGE_DAYS_SQL}
            FROM MediaSources m
            JOIN Songs s ON m.SourceID = s.SourceID
                AND m.TypeID = (SELECT TypeID FROM Types WHERE TypeName = 'Song')
                AND m.IsDeleted = 0
            LEFT JOIN JazlerLinks jl ON jl.SourceID = m.SourceID
            LEFT JOIN SongCredits sc ON m.SourceID = sc.SourceID
            LEFT JOIN ArtistNames an ON sc.CreditedNameID = an.NameID AND an.IsDeleted = 0
            LEFT JOIN Roles r ON sc.RoleID = r.RoleID
            LEFT JOIN MediaSourceTags mst ON m.SourceID = mst.SourceID
            LEFT JOIN Tags t ON mst.TagID = t.TagID AND t.IsDeleted = 0
            WHERE m.SourceID IN (
                SELECT sc2.SourceID FROM SongCredits sc2
                JOIN ArtistNames an2 ON sc2.CreditedNameID = an2.NameID
                WHERE an2.OwnerIdentityID IN ({placeholders}) AND an2.IsDeleted = 0
            )
            GROUP BY m.SourceID
        """

        if conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(query_sql, identity_ids).fetchall()
            return [dict(row) for row in rows]

        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            rows = new_conn.execute(query_sql, identity_ids).fetchall()
            logger.debug(
                f"[SongRepository] <- search_slim_by_identity_ids() found {len(rows)}"
            )
            return [dict(row) for row in rows]

    def get_by_hash(
        self, audio_hash: str, conn: Optional[sqlite3.Connection] = None
    ) -> Optional[Song]:
        """Fetch a Song by its audio-only hash using a single JOIN."""
        logger.debug(f"[SongRepository] -> get_by_hash(hash='{audio_hash}')")
        query = f"SELECT {self._COLUMNS} {self._JOIN} WHERE m.AudioHash = ?"

        if conn:
            conn.row_factory = sqlite3.Row
            row = conn.execute(query, (audio_hash,)).fetchone()
            return self._row_to_song(row) if row else None

        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            row = new_conn.execute(query, (audio_hash,)).fetchone()
            return self._row_to_song(row) if row else None

    def get_by_processing_status(self, status: int) -> List["Song"]:
        """Fetch all non-deleted songs with a given processing status."""
        query = f"SELECT {self._COLUMNS} {self._JOIN} WHERE m.ProcessingStatus = ?"
        with self._get_connection() as conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(query, (status,)).fetchall()
            return [self._row_to_song(row) for row in rows if row]

    def get_by_path(
        self, path: str, conn: Optional[sqlite3.Connection] = None
    ) -> Optional[Song]:
        """Fetch a song by its absolute source path using a single JOIN."""
        if not path:
            return None

        logger.debug(f"[SongRepository] -> get_by_path(path='{path}')")
        query = f"SELECT {self._COLUMNS} {self._JOIN} WHERE m.SourcePath = ?"

        if conn:
            conn.row_factory = sqlite3.Row
            row = conn.execute(query, (path,)).fetchone()
            return self._row_to_song(row) if row else None

        with self._get_connection() as new_conn:
            new_conn.row_factory = sqlite3.Row
            row = new_conn.execute(query, (path,)).fetchone()
            return self._row_to_song(row) if row else None

    def find_by_metadata(
        self,
        title: str,
        artists: List[str],
        year: Optional[int],
        conn: Optional[sqlite3.Connection] = None,
    ) -> List[Song]:
        """
        Find songs matching Title, exact Performer set, and Recording Year.
        """
        if not title or not artists:
            return []

        logger.debug(
            f"[SongRepository] -> find_by_metadata(title='{title}', artists={artists}, year={year})"
        )

        params: List[Any] = [normalize_for_search(title)]
        year_filter = ""
        if year:
            year_filter = "AND s.RecordingYear = ?"
            params.append(year)

        query_sql = f"""
            SELECT DISTINCT {self._COLUMNS}
            {self._JOIN}
            WHERE m.MediaName_Search = ?
            {year_filter}
        """

        def fetch_performers(connection, c_ids):
            p_placeholders = ",".join(["?" for _ in c_ids])
            performer_sql = f"""
                SELECT sc.SourceID, an.DisplayName 
                FROM SongCredits sc
                JOIN ArtistNames an ON sc.CreditedNameID = an.NameID
                WHERE sc.SourceID IN ({p_placeholders})
                  AND sc.RoleID = (SELECT RoleID FROM Roles WHERE RoleName = 'Performer')
                  AND an.IsDeleted = 0
            """
            return connection.execute(performer_sql, c_ids).fetchall()

        if conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(query_sql, tuple(params)).fetchall()
            candidates = [self._row_to_song(row) for row in rows]
            if not candidates:
                return []
            candidate_ids = [c.id for c in candidates if c.id is not None]
            p_rows = fetch_performers(conn, candidate_ids)
            source_performers: Dict[int, List[str]] = {}
            for r in p_rows:
                source_performers.setdefault(r["SourceID"], []).append(r["DisplayName"])
        else:
            with self._get_connection() as new_conn:
                new_conn.row_factory = sqlite3.Row
                rows = new_conn.execute(query_sql, tuple(params)).fetchall()
                candidates = [self._row_to_song(row) for row in rows]
                if not candidates:
                    return []
                candidate_ids = [c.id for c in candidates if c.id is not None]
                p_rows = fetch_performers(new_conn, candidate_ids)
                source_performers: Dict[int, List[str]] = {}
                for r in p_rows:
                    source_performers.setdefault(r["SourceID"], []).append(
                        r["DisplayName"]
                    )

        # Compare sets
        found_matches = []
        target_set = {normalize_for_search(artist) for artist in artists}
        for song in candidates:
            if song.id is None:
                continue
            current_set = {
                normalize_for_search(artist)
                for artist in source_performers.get(song.id, [])
            }
            if current_set == target_set:
                found_matches.append(song)

        logger.debug(
            f"[SongRepository] <- find_by_metadata(title='{title}') matches={len(found_matches)}"
        )
        return found_matches

    def find_duplicate_groups(
        self, conn: Optional[sqlite3.Connection] = None
    ) -> List[List[int]]:
        """
        Find groups of songs sharing the same MediaName (UTF8_NOCASE) and the
        same set of Performer OwnerIdentityIDs. Songs with zero resolved
        performer identities are skipped. Returns a list of groups, each
        containing >= 2 SourceIDs.
        """
        logger.debug("[SongRepository] -> find_duplicate_groups()")

        query_sql = """
            WITH performer_sigs AS (
                SELECT
                    sc.SourceID AS sid,
                    GROUP_CONCAT(DISTINCT an.OwnerIdentityID) AS sig
                FROM SongCredits sc
                JOIN ArtistNames an ON sc.CreditedNameID = an.NameID
                JOIN Roles r ON sc.RoleID = r.RoleID
                WHERE r.RoleName = 'Performer'
                  AND an.IsDeleted = 0
                  AND an.OwnerIdentityID IS NOT NULL
                GROUP BY sc.SourceID
            )
            SELECT
                m.SourceID AS sid,
                LOWER(m.MediaName) AS name_key,
                ps.sig AS sig
            FROM MediaSources m
            JOIN Songs s ON s.SourceID = m.SourceID
            JOIN performer_sigs ps ON ps.sid = m.SourceID
            WHERE m.IsDeleted = 0
              AND m.TypeID = (SELECT TypeID FROM Types WHERE TypeName = 'Song')
            ORDER BY name_key, sig, sid
        """

        def _execute(connection: sqlite3.Connection) -> List[sqlite3.Row]:
            connection.row_factory = sqlite3.Row
            return connection.execute(query_sql).fetchall()

        if conn:
            rows = _execute(conn)
        else:
            with self._get_connection() as new_conn:
                rows = _execute(new_conn)

        # GROUP_CONCAT order is not deterministic; sort the identity sig per row.
        groups: Dict[str, List[int]] = {}
        for row in rows:
            sig_raw = row["sig"] or ""
            sig_sorted = ",".join(sorted(sig_raw.split(",")))
            key = f"{row['name_key']}||{sig_sorted}"
            groups.setdefault(key, []).append(row["sid"])

        result = [ids for ids in groups.values() if len(ids) >= 2]
        logger.debug(
            f"[SongRepository] <- find_duplicate_groups() groups={len(result)}"
        )
        return result

    @staticmethod
    def _status_union_sql(statuses: Optional[List[str]]) -> Optional[str]:
        """Build a UNION subquery of MediaSources.SourceID matching the given status keys."""
        if not statuses:
            return None
        status_map = {
            "done": f"m.IsDeleted = 0 AND m.ProcessingStatus = {ProcessingStatus.REVIEWED}",
            "not_done": f"m.IsDeleted = 0 AND m.ProcessingStatus != {ProcessingStatus.REVIEWED}",
            "missing_data": f"m.IsDeleted = 0 AND ({BLOCKER_SQL})",
            "ready_to_finalize": f"m.IsDeleted = 0 AND m.ProcessingStatus != {ProcessingStatus.REVIEWED} AND {NO_BLOCKER_SQL}",
            "deleted": "m.IsDeleted = 1",
        }
        status_sqs = [
            f"SELECT m.SourceID FROM MediaSources m LEFT JOIN Songs s ON m.SourceID = s.SourceID WHERE {status_map[s]}"
            for s in statuses
            if s in status_map
        ]
        if not status_sqs:
            return None
        return " UNION ".join(status_sqs)

    def get_filter_values(
        self,
        q_search: Optional[str] = None,
        q_raw: Optional[str] = None,
        statuses: Optional[List[str]] = None,
        in_jazler: Optional[bool] = None,
        conn: Optional[sqlite3.Connection] = None,
    ) -> dict:
        """
        Returns all distinct values for each filter category.
        Used to populate the filter sidebar on app load or after a DB write.

        q_search:  normalized (lowercase ASCII) query -- used with _Search shadow columns.
        q_raw:     raw lowercase query -- used as LOWER(col) fallback where no shadow exists.
        statuses:  optional list of status keys ('not_done', 'done', etc.) to scope values.
        in_jazler: optional bool to scope values to Jazler-linked (True) or unlinked (False) songs.
        Both query args are None when returning all values (no text filtering).
        """
        filtering = bool(q_search)
        sq = f"%{q_search}%" if q_search else None
        rq = f"%{q_raw}%" if q_raw else None
        status_sq = self._status_union_sql(statuses)
        base_scope = f"m.SourceID IN ({status_sq})" if status_sq else "m.IsDeleted = 0"
        jazler_sq = (
            "EXISTS (SELECT 1 FROM JazlerLinks jl2 WHERE jl2.SourceID = m.SourceID)"
        )
        jazler_scope = {
            True: f"AND {jazler_sq}",
            False: f"AND NOT {jazler_sq}",
        }.get(in_jazler, "")
        m_scope = f"({base_scope}) {jazler_scope}".strip()

        def _run(c):
            c.row_factory = sqlite3.Row

            def fetch(sql, params=()):
                return [row["val"] for row in c.execute(sql, params).fetchall()]

            if filtering:
                artists = fetch(
                    f"""
                    SELECT DISTINCT an.DisplayName AS val
                    FROM ArtistNames an
                    JOIN SongCredits sc ON an.NameID = sc.CreditedNameID
                    JOIN Roles r ON sc.RoleID = r.RoleID
                    JOIN MediaSources m ON sc.SourceID = m.SourceID
                    WHERE r.RoleName = 'Performer' AND an.IsDeleted = 0 AND {m_scope}
                      AND an.DisplayName_Search LIKE ?
                    ORDER BY an.DisplayName
                    """,
                    (sq,),
                )
                contributors = fetch(
                    f"""
                    SELECT DISTINCT an.DisplayName AS val
                    FROM ArtistNames an
                    JOIN SongCredits sc ON an.NameID = sc.CreditedNameID
                    JOIN MediaSources m ON sc.SourceID = m.SourceID
                    WHERE an.IsDeleted = 0 AND {m_scope}
                      AND an.DisplayName_Search LIKE ?
                    ORDER BY an.DisplayName
                    """,
                    (sq,),
                )
                years = fetch(
                    f"""
                    SELECT DISTINCT s.RecordingYear AS val
                    FROM Songs s
                    JOIN MediaSources m ON s.SourceID = m.SourceID
                    WHERE s.RecordingYear IS NOT NULL AND {m_scope}
                      AND CAST(s.RecordingYear AS TEXT) LIKE ?
                    ORDER BY s.RecordingYear DESC
                    """,
                    (rq,),
                )
                decades = fetch(
                    f"""
                    SELECT DISTINCT (s.RecordingYear / 10) * 10 AS val
                    FROM Songs s
                    JOIN MediaSources m ON s.SourceID = m.SourceID
                    WHERE s.RecordingYear IS NOT NULL AND {m_scope}
                      AND CAST((s.RecordingYear / 10) * 10 AS TEXT) LIKE ?
                    ORDER BY val DESC
                    """,
                    (rq,),
                )
                genres = fetch(
                    f"""
                    SELECT DISTINCT t.TagName AS val
                    FROM Tags t
                    JOIN MediaSourceTags mst ON t.TagID = mst.TagID
                    JOIN MediaSources m ON mst.SourceID = m.SourceID
                    WHERE t.TagCategory = 'Genre' AND t.IsDeleted = 0 AND {m_scope}
                      AND LOWER(t.TagName) LIKE ?
                    ORDER BY t.TagName
                    """,
                    (rq,),
                )
                albums = fetch(
                    f"""
                    SELECT DISTINCT a.AlbumTitle AS val
                    FROM Albums a
                    JOIN SongAlbums sa ON a.AlbumID = sa.AlbumID
                    JOIN MediaSources m ON sa.SourceID = m.SourceID
                    WHERE a.IsDeleted = 0 AND {m_scope}
                      AND a.AlbumTitle_Search LIKE ?
                    ORDER BY a.AlbumTitle
                    """,
                    (sq,),
                )
                publishers = fetch(
                    f"""
                    SELECT DISTINCT p.PublisherName AS val
                    FROM Publishers p
                    JOIN RecordingPublishers rp ON p.PublisherID = rp.PublisherID
                    JOIN MediaSources m ON rp.SourceID = m.SourceID
                    WHERE p.IsDeleted = 0 AND {m_scope}
                      AND LOWER(p.PublisherName) LIKE ?
                    ORDER BY p.PublisherName
                    """,
                    (rq,),
                )
            else:
                artists = fetch(f"""
                    SELECT DISTINCT an.DisplayName AS val
                    FROM ArtistNames an
                    JOIN SongCredits sc ON an.NameID = sc.CreditedNameID
                    JOIN Roles r ON sc.RoleID = r.RoleID
                    JOIN MediaSources m ON sc.SourceID = m.SourceID
                    WHERE r.RoleName = 'Performer' AND an.IsDeleted = 0 AND {m_scope}
                    ORDER BY an.DisplayName
                    """)
                contributors = fetch(f"""
                    SELECT DISTINCT an.DisplayName AS val
                    FROM ArtistNames an
                    JOIN SongCredits sc ON an.NameID = sc.CreditedNameID
                    JOIN MediaSources m ON sc.SourceID = m.SourceID
                    WHERE an.IsDeleted = 0 AND {m_scope}
                    ORDER BY an.DisplayName
                    """)
                years = fetch(f"""
                    SELECT DISTINCT s.RecordingYear AS val
                    FROM Songs s
                    JOIN MediaSources m ON s.SourceID = m.SourceID
                    WHERE s.RecordingYear IS NOT NULL AND {m_scope}
                    ORDER BY s.RecordingYear DESC
                    """)
                decades = fetch(f"""
                    SELECT DISTINCT (s.RecordingYear / 10) * 10 AS val
                    FROM Songs s
                    JOIN MediaSources m ON s.SourceID = m.SourceID
                    WHERE s.RecordingYear IS NOT NULL AND {m_scope}
                    ORDER BY val DESC
                    """)
                genres = fetch(f"""
                    SELECT DISTINCT t.TagName AS val
                    FROM Tags t
                    JOIN MediaSourceTags mst ON t.TagID = mst.TagID
                    JOIN MediaSources m ON mst.SourceID = m.SourceID
                    WHERE t.TagCategory = 'Genre' AND t.IsDeleted = 0 AND {m_scope}
                    ORDER BY t.TagName
                    """)
                albums = fetch(f"""
                    SELECT DISTINCT a.AlbumTitle AS val
                    FROM Albums a
                    JOIN SongAlbums sa ON a.AlbumID = sa.AlbumID
                    JOIN MediaSources m ON sa.SourceID = m.SourceID
                    WHERE a.IsDeleted = 0 AND {m_scope}
                    ORDER BY a.AlbumTitle
                    """)
                publishers = fetch(f"""
                    SELECT DISTINCT p.PublisherName AS val
                    FROM Publishers p
                    JOIN RecordingPublishers rp ON p.PublisherID = rp.PublisherID
                    JOIN MediaSources m ON rp.SourceID = m.SourceID
                    WHERE p.IsDeleted = 0 AND {m_scope}
                    ORDER BY p.PublisherName
                    """)

            result = {
                "artists": artists,
                "contributors": contributors,
                "years": years,
                "decades": decades,
                "genres": genres,
                "albums": albums,
                "publishers": publishers,
            }

            # Dynamic tag categories (all except Genre, which is promoted above)
            if filtering:
                other_tags_rows = c.execute(
                    f"""
                    SELECT DISTINCT t.TagCategory AS cat, t.TagName AS val
                    FROM Tags t
                    JOIN MediaSourceTags mst ON t.TagID = mst.TagID
                    JOIN MediaSources m ON mst.SourceID = m.SourceID
                    WHERE t.TagCategory IS NOT NULL
                      AND LOWER(t.TagCategory) != 'genre'
                      AND t.IsDeleted = 0 AND {m_scope}
                      AND (LOWER(t.TagName) LIKE ? OR LOWER(t.TagCategory) LIKE ?)
                    ORDER BY t.TagCategory, t.TagName
                    """,
                    (rq, rq),
                ).fetchall()
            else:
                other_tags_rows = c.execute(f"""
                    SELECT DISTINCT t.TagCategory AS cat, t.TagName AS val
                    FROM Tags t
                    JOIN MediaSourceTags mst ON t.TagID = mst.TagID
                    JOIN MediaSources m ON mst.SourceID = m.SourceID
                    WHERE t.TagCategory IS NOT NULL
                      AND LOWER(t.TagCategory) != 'genre'
                      AND t.IsDeleted = 0 AND {m_scope}
                    ORDER BY t.TagCategory, t.TagName
                    """).fetchall()

            tag_categories: Dict[str, List[str]] = {}
            for row in other_tags_rows:
                tag_categories.setdefault(row["cat"], []).append(row["val"])
            result["tag_categories"] = tag_categories
            return result

        if conn:
            return _run(conn)
        with self._get_connection() as new_conn:
            return _run(new_conn)

    def filter_slim(
        self,
        artists: Optional[List[str]] = None,
        contributors: Optional[List[str]] = None,
        years: Optional[List[int]] = None,
        decades: Optional[List[int]] = None,
        genres: Optional[List[str]] = None,
        albums: Optional[List[str]] = None,
        publishers: Optional[List[str]] = None,
        statuses: Optional[List[str]] = None,
        tags: Optional[List[str]] = None,
        not_artists: Optional[List[str]] = None,
        not_contributors: Optional[List[str]] = None,
        not_years: Optional[List[int]] = None,
        not_decades: Optional[List[int]] = None,
        not_genres: Optional[List[str]] = None,
        not_albums: Optional[List[str]] = None,
        not_publishers: Optional[List[str]] = None,
        not_tags: Optional[List[str]] = None,
        all_of: Optional[List[str]] = None,
        live: Optional[bool] = None,
        has_original: Optional[bool] = None,
        in_jazler: Optional[bool] = None,
        q: Optional[str] = None,
        conn: Optional[sqlite3.Connection] = None,
    ) -> List[dict]:
        """
        Returns slim song rows matching the given filter criteria.

        Sections always combine with AND. Inside a section the included values
        are "any of" (the song has at least one) unless the section key is in
        all_of, which makes it "all of" (the song has every one). Excluded
        (not_*) values always drop any song that has one of them.
        Section keys: artists, contributors, genres, albums, publishers, and
        "tag:<Category>" for each tag category. Years, decades and statuses are
        always "any of".
        tags / not_tags: "Category:Value" strings.
        live / has_original / in_jazler: True = must be, False = must not be, None = either.
        statuses: list of 'not_done', 'ready_to_finalize', 'missing_data', 'done', 'deleted'
        """
        logger.debug(f"[SongRepository] -> filter_slim(all_of={all_of})")

        clauses: List[str] = []
        params: List[Any] = []
        all_of_set = set(all_of or [])

        def _section(
            key: str,
            base_sq: str,
            col: str,
            included: Optional[List[Any]],
            excluded: Optional[List[Any]],
            base_params: Optional[List[Any]] = None,
        ):
            bp = list(base_params or [])
            if included:
                if key in all_of_set:
                    for v in included:
                        clauses.append(f"m.SourceID IN ({base_sq} AND {col} = ?)")
                        params.extend(bp + [v])
                else:
                    ph = ",".join(["?"] * len(included))
                    clauses.append(f"m.SourceID IN ({base_sq} AND {col} IN ({ph}))")
                    params.extend(bp + list(included))
            if excluded:
                ph = ",".join(["?"] * len(excluded))
                clauses.append(f"m.SourceID NOT IN ({base_sq} AND {col} IN ({ph}))")
                params.extend(bp + list(excluded))

        # 1. Standard matching fields
        _section(
            "artists",
            "SELECT sc.SourceID FROM SongCredits sc JOIN ArtistNames an ON sc.CreditedNameID = an.NameID JOIN Roles r ON sc.RoleID = r.RoleID WHERE an.IsDeleted = 0 AND r.RoleName = 'Performer'",
            "an.DisplayName",
            artists,
            not_artists,
        )
        _section(
            "contributors",
            "SELECT sc.SourceID FROM SongCredits sc JOIN ArtistNames an ON sc.CreditedNameID = an.NameID WHERE an.IsDeleted = 0",
            "an.DisplayName",
            contributors,
            not_contributors,
        )
        _section(
            "years",
            "SELECT s.SourceID FROM Songs s WHERE 1=1",
            "s.RecordingYear",
            years,
            not_years,
        )
        _section(
            "genres",
            "SELECT mst.SourceID FROM MediaSourceTags mst JOIN Tags t ON mst.TagID = t.TagID WHERE t.TagCategory = 'Genre' AND t.IsDeleted = 0",
            "t.TagName",
            genres,
            not_genres,
        )
        _section(
            "albums",
            "SELECT sa.SourceID FROM SongAlbums sa JOIN Albums a ON sa.AlbumID = a.AlbumID WHERE a.IsDeleted = 0",
            "a.AlbumTitle",
            albums,
            not_albums,
        )
        _section(
            "publishers",
            "SELECT rp.SourceID FROM RecordingPublishers rp JOIN Publishers p ON rp.PublisherID = p.PublisherID WHERE p.IsDeleted = 0",
            "p.PublisherName",
            publishers,
            not_publishers,
        )

        # 2. Decades (always "any of": a song has one year)
        def _decade_sq(ds: List[int]) -> str:
            ranges = " OR ".join(
                ["(s.RecordingYear >= ? AND s.RecordingYear < ?)"] * len(ds)
            )
            return f"SELECT s.SourceID FROM Songs s WHERE {ranges}"

        if decades:
            clauses.append(f"m.SourceID IN ({_decade_sq(decades)})")
            params.extend([val for d in decades for val in (d, d + 10)])
        if not_decades:
            clauses.append(f"m.SourceID NOT IN ({_decade_sq(not_decades)})")
            params.extend([val for d in not_decades for val in (d, d + 10)])

        # 3. Tags ("Category:Value"); each category is its own section
        def _by_category(raw: Optional[List[str]]) -> Dict[str, List[str]]:
            grouped: Dict[str, List[str]] = {}
            for t in raw or []:
                if ":" in t:
                    cat, val = t.split(":", 1)
                    grouped.setdefault(cat, []).append(val)
            return grouped

        inc_tags = _by_category(tags)
        exc_tags = _by_category(not_tags)
        for cat in dict.fromkeys(list(inc_tags) + list(exc_tags)):
            _section(
                f"{FILTER_TAG_SECTION_PREFIX}{cat}",
                "SELECT mst.SourceID FROM MediaSourceTags mst JOIN Tags t ON mst.TagID = t.TagID WHERE t.IsDeleted = 0 AND t.TagCategory = ?",
                "t.TagName",
                inc_tags.get(cat),
                exc_tags.get(cat),
                base_params=[cat],
            )

        # 4. Statuses - always "any of": the song is in at least one picked bucket.
        # "deleted" is the only status targeting soft-deleted rows; every other
        # status carries its own "m.IsDeleted = 0" so the outer join can stay tight
        # unless "deleted" is explicitly requested (see include_deleted below).
        include_deleted = bool(statuses and "deleted" in statuses)
        status_sq = self._status_union_sql(statuses)
        if status_sq:
            clauses.append(f"m.SourceID IN ({status_sq})")

        id_filter = " AND ".join(clauses) if clauses else "1=1"

        if q:
            fmt_q = f"%{q}%"
            text_sq = """
                SELECT m2.SourceID FROM MediaSources m2
                    WHERE m2.MediaName_Search LIKE ? AND m2.IsDeleted = 0
                UNION
                SELECT sa.SourceID FROM SongAlbums sa
                    JOIN Albums a ON sa.AlbumID = a.AlbumID
                    WHERE a.AlbumTitle_Search LIKE ? AND a.IsDeleted = 0
                UNION
                SELECT sc2.SourceID FROM SongCredits sc2
                    JOIN ArtistNames an2 ON sc2.CreditedNameID = an2.NameID
                    WHERE an2.DisplayName_Search LIKE ? AND an2.IsDeleted = 0
                UNION
                SELECT rp.SourceID FROM RecordingPublishers rp
                    JOIN Publishers p ON rp.PublisherID = p.PublisherID
                    WHERE p.PublisherName LIKE ? AND p.IsDeleted = 0
                UNION
                SELECT mst2.SourceID FROM MediaSourceTags mst2
                    JOIN Tags t2 ON mst2.TagID = t2.TagID
                    WHERE t2.TagName LIKE ? AND t2.IsDeleted = 0
                UNION
                SELECT s2.SourceID FROM Songs s2
                    WHERE CAST(s2.RecordingYear AS TEXT) LIKE ?
                       OR s2.ISRC LIKE ?
            """
            id_filter = f"({id_filter}) AND m.SourceID IN ({text_sq})"
            params.extend([fmt_q] * 7)

        # Library: hard checks; both must hold when both are set.
        live_clause = {True: "AND m.IsActive = 1", False: "AND m.IsActive = 0"}.get(
            live, ""
        )
        original_sq = (
            "EXISTS (SELECT 1 FROM StagingOrigins so WHERE so.SourceID = m.SourceID)"
        )
        original_clause = {
            True: f"AND {original_sq}",
            False: f"AND NOT {original_sq}",
        }.get(has_original, "")
        jazler_sq = (
            "EXISTS (SELECT 1 FROM JazlerLinks jl2 WHERE jl2.SourceID = m.SourceID)"
        )
        jazler_clause = {
            True: f"AND {jazler_sq}",
            False: f"AND NOT {jazler_sq}",
        }.get(in_jazler, "")
        # Normally the join hides soft-deleted rows outright. When "deleted" is
        # one of the requested statuses, loosen it here — the id_filter subqueries
        # above already scope each status (including "deleted") to the right
        # IsDeleted value, so this outer clause only needs to stop blocking them.
        deleted_clause = "" if include_deleted else "AND m.IsDeleted = 0"

        query_sql = f"""
            SELECT
                m.SourceID, m.MediaName, m.SourcePath, m.SourceDuration, m.ProcessingStatus,
                s.RecordingYear, s.TempoBPM, s.ISRC, m.IsActive, m.IsDeleted,
                {self._SLIM_DISPLAY_ARTIST_SQL},
                MIN(t.TagName) FILTER (WHERE t.TagCategory = 'Genre' AND mst.IsPrimary = 1) AS PrimaryGenre,
                EXISTS (SELECT 1 FROM RecordingPublishers rp WHERE rp.SourceID = m.SourceID) AS has_publisher,
                EXISTS (SELECT 1 FROM SongAlbums sa WHERE sa.SourceID = m.SourceID) AS has_album,
                COUNT(DISTINCT sc.CreditID) FILTER (WHERE r.RoleName = 'Performer') > 0 AS has_performer,
                COUNT(DISTINCT sc.CreditID) FILTER (WHERE r.RoleName = 'Composer') > 0 AS has_composer,
                jl.JazlerID,
                jl.JazlerPath,
                {self._AGE_DAYS_SQL}
            FROM MediaSources m
            JOIN Songs s ON m.SourceID = s.SourceID
                AND m.TypeID = (SELECT TypeID FROM Types WHERE TypeName = 'Song')
                {deleted_clause}
            LEFT JOIN JazlerLinks jl ON jl.SourceID = m.SourceID
            LEFT JOIN SongCredits sc ON m.SourceID = sc.SourceID
            LEFT JOIN ArtistNames an ON sc.CreditedNameID = an.NameID AND an.IsDeleted = 0
            LEFT JOIN Roles r ON sc.RoleID = r.RoleID
            LEFT JOIN MediaSourceTags mst ON m.SourceID = mst.SourceID
            LEFT JOIN Tags t ON mst.TagID = t.TagID AND t.IsDeleted = 0
            WHERE {id_filter} {live_clause} {original_clause} {jazler_clause}
            GROUP BY m.SourceID
        """

        def _run(c):
            c.row_factory = sqlite3.Row
            rows = c.execute(query_sql, params).fetchall()
            logger.debug(f"[SongRepository] <- filter_slim() found {len(rows)}")
            return [dict(row) for row in rows]

        if conn:
            return _run(conn)
        with self._get_connection() as new_conn:
            return _run(new_conn)

    def _row_to_song(self, row: Mapping[str, Any]) -> Song:
        """Map a database row to a Song Pydantic model."""
        return Song(
            id=row["SourceID"],
            type_id=row["TypeID"],
            source_path=row["SourcePath"],
            duration_s=float(row["SourceDuration"] or 0),
            audio_hash=row["AudioHash"],
            processing_status=row["ProcessingStatus"],
            is_active=bool(row["IsActive"]) if row["IsActive"] is not None else False,
            notes=row["SourceNotes"],
            media_name=row["MediaName"],
            bpm=row["TempoBPM"],
            year=row["RecordingYear"],
            isrc=row["ISRC"],
            estimated_original_path=row["OriginPath"],
            jazler_id=row["JazlerID"],
            jazler_path=row["JazlerPath"],
            age_days=row["age_days"],
        )
