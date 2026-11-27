"""Self-contained MS Access (pyodbc) connector for Jazler RadioStar.

Defaults to read_only=True so Phases 1, 2, and 4 cannot accidentally write to
Jazler's database. Contains no insert or delete methods by design.
"""

from dataclasses import dataclass
import os
from pathlib import Path
import shutil
from typing import Any, Mapping, Optional

import pyodbc

from src.engine import config
from src.jazler.paths import jazler_to_local_path, local_to_jazler_path
from src.services.logger import logger

SONGS_TABLE = "snDatabase"
SONG_COLUMNS = (
    "AUID",
    "fldFilename",
    "fldArtistName",
    "fldTitle",
    "fldEnabled",
    "fldEnabledAuto",
    "fldEntryDate",
)
LOOKUP_TABLES = {
    "genre": "snCat1",
    "decade": "snCat2",
    "tempo": "snCat3",
}


class JazlerReadOnlyError(RuntimeError):
    """Raised when a write operation is attempted on a read-only connector."""


class JazlerSafetyError(RuntimeError):
    """Raised when a test helper is pointed at the live Jazler database."""


@dataclass(frozen=True)
class JazlerSong:
    """Lightweight read projection of one row in Jazler's snDatabase table."""

    auid: int
    jazler_path: str
    local_path: str
    artist: Optional[str] = None
    title: Optional[str] = None
    enabled: bool = True
    enabled_auto: bool = True
    entry_date: Optional[Any] = None


def _same_path(a: Path, b: Path) -> bool:
    return os.path.normcase(os.path.abspath(str(a))) == os.path.normcase(
        os.path.abspath(str(b))
    )


def assert_not_live_db(
    target_path: Path | str,
    live_path: Path | str = config.JAZLER_LIVE_DB_PATH,
) -> None:
    """Fail loudly if a test target resolves to the live Jazler database."""
    target = Path(target_path)
    live = Path(live_path)
    if _same_path(target, live):
        raise JazlerSafetyError(
            f"Refusing to use live Jazler DB as test target: {target}"
        )


def ensure_test_db(
    test_path: Path | str = config.JAZLER_TEST_DB_PATH,
    live_path: Path | str = config.JAZLER_LIVE_DB_PATH,
    *,
    refresh: bool = False,
) -> Optional[Path]:
    """Ensure a local test copy of the Jazler DB exists without touching live.

    - Refuses with JazlerSafetyError if test_path resolves to live_path.
    - If test_path already exists (and refresh=False), returns it immediately.
    - Otherwise copies live_path -> test_path via shutil.copy2 (never opens live).
    - Returns None if neither test_path nor live_path is reachable.
    """
    target = Path(test_path)
    live = Path(live_path)
    assert_not_live_db(target, live)

    if target.exists() and not refresh:
        return target

    if live.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        logger.debug(
            f"[JazlerConnector] -> ensure_test_db(copy '{live}' -> '{target}')"
        )
        shutil.copy2(live, target)
        logger.info(f"[JazlerConnector] TEST_DB_COPIED '{live}' -> '{target}'")
        return target

    if target.exists():
        return target

    return None


class JazlerConnector:
    """Read-first MS Access connector for Jazler RadioStar's snDatabase."""

    def __init__(
        self,
        db_path: Path | str,
        *,
        drive_map: Optional[Mapping[str, str]] = None,
        read_only: bool = True,
    ) -> None:
        self.db_path = Path(db_path)
        self.drive_map = (
            dict(config.JAZLER_DRIVE_MAP) if drive_map is None else dict(drive_map)
        )
        self.read_only = read_only
        self._conn: Optional[pyodbc.Connection] = None

    def _build_connection_string(self) -> str:
        conn_str = (
            f"Driver={{Microsoft Access Driver (*.mdb, *.accdb)}};"
            f"DBQ={self.db_path};"
        )
        if self.read_only:
            conn_str += "ReadOnly=1;"
        return conn_str

    def connect(self) -> None:
        """Open the ODBC connection and configure Croatian text encodings."""
        if self._conn is not None:
            return

        conn_str = self._build_connection_string()
        logger.debug(
            f"[JazlerConnector] -> connect(read_only={self.read_only}, db='{self.db_path}')"
        )
        try:
            conn = pyodbc.connect(conn_str)
            conn.setdecoding(pyodbc.SQL_CHAR, encoding="cp1250")
            conn.setdecoding(pyodbc.SQL_WCHAR, encoding="utf-16le")
            if hasattr(pyodbc, "SQL_WMETADATA"):
                conn.setdecoding(pyodbc.SQL_WMETADATA, encoding="utf-16le")
            conn.setencoding(encoding="utf-8")
            self._conn = conn
            logger.debug(f"[JazlerConnector] <- connect() ok db='{self.db_path}'")
        except Exception as e:
            logger.error(f"[JazlerConnector] connect FAILED db='{self.db_path}': {e}")
            raise

    def close(self) -> None:
        """Close the ODBC connection if open."""
        if self._conn is not None:
            self._conn.close()
            self._conn = None

    def is_connected(self) -> bool:
        """Return True when an active ODBC connection is held."""
        return self._conn is not None

    def __enter__(self) -> "JazlerConnector":
        self.connect()
        return self

    def __exit__(self, exc_type, exc_val, exc_tb) -> None:
        self.close()

    def _cursor(self) -> pyodbc.Cursor:
        if self._conn is None:
            self.connect()
        assert self._conn is not None
        return self._conn.cursor()

    def _row_to_song(self, row: Any) -> JazlerSong:
        jazler_path = row[1] or ""
        return JazlerSong(
            auid=int(row[0]),
            jazler_path=jazler_path,
            local_path=jazler_to_local_path(jazler_path, self.drive_map),
            artist=row[2],
            title=row[3],
            enabled=bool(row[4]),
            enabled_auto=bool(row[5]),
            entry_date=row[6],
        )

    def _song_select_sql(self) -> str:
        cols = ", ".join(f"[{c}]" for c in SONG_COLUMNS)
        return f"SELECT {cols} FROM [{SONGS_TABLE}]"

    def count_songs(self) -> int:
        """Return the total number of rows in snDatabase."""
        cursor = self._cursor()
        try:
            cursor.execute(f"SELECT COUNT(*) FROM [{SONGS_TABLE}]")
            row = cursor.fetchone()
            return int(row[0]) if row else 0
        finally:
            cursor.close()

    def list_songs(self) -> list[JazlerSong]:
        """Fetch all songs from snDatabase with translated local paths."""
        cursor = self._cursor()
        try:
            cursor.execute(self._song_select_sql())
            return [self._row_to_song(row) for row in cursor.fetchall()]
        finally:
            cursor.close()

    def get_song(self, auid: int) -> Optional[JazlerSong]:
        """Fetch a single song by its Jazler AUID."""
        cursor = self._cursor()
        try:
            cursor.execute(f"{self._song_select_sql()} WHERE [AUID] = ?", (auid,))
            row = cursor.fetchone()
            return self._row_to_song(row) if row is not None else None
        finally:
            cursor.close()

    def find_by_local_path(self, local_path: str) -> Optional[JazlerSong]:
        """Look up a song in snDatabase by its local Gosling2 file path."""
        if not local_path:
            return None
        jazler_path = local_to_jazler_path(local_path, self.drive_map)
        cursor = self._cursor()
        try:
            cursor.execute(
                f"{self._song_select_sql()} WHERE [fldFilename] = ?",
                (jazler_path,),
            )
            row = cursor.fetchone()
            return self._row_to_song(row) if row is not None else None
        finally:
            cursor.close()

    def get_lookup_map(self, category: str) -> dict[int, str]:
        """Return {AUID: name} for one of 'genre', 'decade', or 'tempo'."""
        table = LOOKUP_TABLES.get(category)
        if table is None:
            valid = ", ".join(sorted(LOOKUP_TABLES))
            raise ValueError(
                f"Unknown Jazler lookup category '{category}'. Expected one of: {valid}"
            )
        cursor = self._cursor()
        try:
            cursor.execute(f"SELECT [AUID], [fldMusicType] FROM [{table}]")
            return {
                int(row[0]): (row[1] or "")
                for row in cursor.fetchall()
                if row[0] is not None
            }
        finally:
            cursor.close()

    def get_lookup_maps(self) -> dict[str, dict[int, str]]:
        """Return all Jazler lookup maps ('genre', 'decade', 'tempo')."""
        return {category: self.get_lookup_map(category) for category in LOOKUP_TABLES}

    def update_song_path(
        self,
        auid: int,
        new_path: str,
        *,
        already_jazler_path: bool = False,
    ) -> int:
        """Update fldFilename for one AUID (Phase 3). Returns affected rowcount.

        Refuses with JazlerReadOnlyError when opened with read_only=True, and
        FileNotFoundError if the target file does not exist locally on disk.
        """
        if self.read_only:
            raise JazlerReadOnlyError(
                "JazlerConnector is read-only; pass read_only=False to update paths."
            )
        if not new_path or not new_path.strip():
            raise ValueError("new_path must be a non-empty file path.")

        target_path = (
            new_path
            if already_jazler_path
            else local_to_jazler_path(new_path, self.drive_map)
        )
        local_check_path = (
            jazler_to_local_path(new_path, self.drive_map)
            if already_jazler_path
            else new_path
        )
        if not Path(local_check_path).is_file():
            raise FileNotFoundError(
                f"Refusing to update Jazler path; file does not exist locally: {local_check_path}"
            )

        cursor = self._cursor()
        assert self._conn is not None
        logger.debug(
            f"[JazlerConnector] -> update_song_path(auid={auid}, target='{target_path}')"
        )
        try:
            cursor.execute(
                f"UPDATE [{SONGS_TABLE}] SET [fldFilename] = ? WHERE [AUID] = ?",
                (target_path, auid),
            )
            affected = cursor.rowcount
            self._conn.commit()
            if affected > 0:
                logger.info(
                    f"[JazlerConnector] PATH_UPDATED auid={auid} path='{target_path}'"
                )
            else:
                logger.warning(
                    f"[JazlerConnector] update_song_path NOT_FOUND auid={auid}"
                )
            logger.debug(
                f"[JazlerConnector] <- update_song_path(auid={auid}) rows={affected}"
            )
            return affected
        except Exception as e:
            self._conn.rollback()
            logger.error(f"[JazlerConnector] update_song_path FAILED auid={auid}: {e}")
            raise
        finally:
            cursor.close()
