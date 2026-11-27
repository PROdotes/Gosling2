"""Unit & seam tests for Phase 1A: JazlerLinks repo, JazlerSyncService, and router.

Uses hermetic SQLite (empty_db) and fake JazlerConnector instances so neither
the live Gosling2 DB nor the live Jazler DB is ever touched.
"""

import sqlite3
from unittest.mock import MagicMock

from fastapi.testclient import TestClient

from src.data.jazler_link_repository import JazlerLinkRepository
from src.data.schema import EXCLUDED_FROM_AUDIT, build_trigger_sql
from src.engine.routers import jazler as jazler_router_module
from src.engine_server import app
from src.jazler import JazlerSong
from src.services.jazler_sync_service import JazlerSyncService


def _seed_song(
    db_path: str,
    source_id: int,
    title: str,
    source_path: str,
    *,
    is_deleted: int = 0,
) -> None:
    with JazlerLinkRepository(db_path).write_connection("test seed") as conn:
        conn.execute(
            "INSERT OR IGNORE INTO Types (TypeID, TypeName) VALUES (1, 'Song')"
        )
        conn.execute(
            """
            INSERT INTO MediaSources
                (SourceID, TypeID, MediaName, SourcePath, SourceDuration, IsDeleted)
            VALUES (?, 1, ?, ?, 180.0, ?)
            """,
            (source_id, title, source_path, is_deleted),
        )
        conn.execute("INSERT INTO Songs (SourceID) VALUES (?)", (source_id,))


class _FakeConnector:
    def __init__(self, songs: list[JazlerSong]):
        self._songs = songs
        self.closed = False

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        self.closed = True

    def list_songs(self) -> list[JazlerSong]:
        return list(self._songs)


class TestJazlerLinkRepository:
    def test_crud_and_excluded_from_audit(self, empty_db):
        conn = sqlite3.connect(empty_db)
        conn.executescript(build_trigger_sql(conn))
        conn.commit()
        conn.close()

        assert "JazlerLinks" in EXCLUDED_FROM_AUDIT

        _seed_song(empty_db, 1, "Song One", r"Z:\Songs\Rock\One.mp3")
        _seed_song(empty_db, 2, "Deleted Song", r"Z:\Songs\Rock\Two.mp3", is_deleted=1)

        repo = JazlerLinkRepository(empty_db)
        assert repo.get_by_source_id(1) is None
        assert repo.get_active_song_paths() == [(1, r"Z:\Songs\Rock\One.mp3")]

        res = repo.apply_sync_diff(
            upserts=[(1, 500, r"Z:\Songs\Rock\One.mp3")], removals=[]
        )
        assert res == {"upserted": 1, "removed": 0}

        link = repo.get_by_source_id(1)
        assert link is not None
        assert link["jazler_id"] == 500
        assert link["jazler_path"] == r"Z:\Songs\Rock\One.mp3"
        assert link["synced_at"]

        # Verify JazlerLinks writes never create ChangeLog rows
        conn = sqlite3.connect(empty_db)
        audit_rows = conn.execute(
            "SELECT COUNT(*) FROM ChangeLog WHERE table_name = 'JazlerLinks'"
        ).fetchone()[0]
        conn.close()
        assert audit_rows == 0

        res2 = repo.apply_sync_diff(upserts=[], removals=[1, 999])
        assert res2 == {"upserted": 0, "removed": 1}
        assert repo.get_by_source_id(1) is None


class TestJazlerSyncService:
    def test_initial_match_case_and_slash_insensitive(self, empty_db, tmp_path):
        _seed_song(empty_db, 1, "Alpha", r"Z:\Songs\Rock\Alpha.mp3")
        _seed_song(empty_db, 2, "Beta", r"Z:\Songs\Pop\Beta.mp3")
        _seed_song(empty_db, 3, "Unlinked", r"Z:\Songs\New\Gamma.mp3")

        jazler_songs = [
            JazlerSong(
                auid=101,
                jazler_path=r"b:\songs\rock\alpha.mp3",
                local_path=r"Z:\songs\rock\alpha.mp3",
            ),
            JazlerSong(
                auid=102,
                jazler_path=r"B:\Songs\Pop\Beta.mp3",
                local_path="Z:/Songs/Pop/Beta.mp3",
            ),
            JazlerSong(
                auid=103,
                jazler_path=r"B:\Songs\Other\NotInGosling.mp3",
                local_path=r"Z:\Songs\Other\NotInGosling.mp3",
            ),
        ]

        repo = JazlerLinkRepository(empty_db)
        svc = JazlerSyncService(
            repo=repo,
            connector_factory=lambda _p: _FakeConnector(jazler_songs),
        )
        summary = svc.sync_links(db_path=tmp_path / "fake.accdb")

        assert summary["total_jazler"] == 3
        assert summary["total_gosling"] == 3
        assert summary["matched_new"] == 2
        assert summary["refreshed"] == 0
        assert summary["unchanged"] == 0
        assert summary["unlinked"] == 0
        assert summary["total_linked"] == 2

        assert repo.get_by_source_id(1)["jazler_id"] == 101
        assert repo.get_by_source_id(2)["jazler_id"] == 102
        assert repo.get_by_source_id(3) is None

    def test_preserves_link_by_auid_when_gosling_song_renamed(self, empty_db, tmp_path):
        """Renamed file in Gosling2 keeps its JazlerID so Phase 2 detects path drift."""
        _seed_song(empty_db, 1, "Renamed", r"Z:\Songs\Rock\NewName.mp3")

        repo = JazlerLinkRepository(empty_db)
        repo.apply_sync_diff(
            upserts=[(1, 201, r"Z:\Songs\Rock\OldName.mp3")], removals=[]
        )

        # Jazler still has AUID 201 pointing to OldName.mp3
        jazler_songs = [
            JazlerSong(
                auid=201,
                jazler_path=r"B:\Songs\Rock\OldName.mp3",
                local_path=r"Z:\Songs\Rock\OldName.mp3",
            )
        ]
        svc = JazlerSyncService(
            repo=repo,
            connector_factory=lambda _p: _FakeConnector(jazler_songs),
        )
        summary = svc.sync_links(db_path=tmp_path / "fake.accdb")

        assert summary["unchanged"] == 1
        assert summary["unlinked"] == 0
        assert summary["total_linked"] == 1
        link = repo.get_by_source_id(1)
        assert link["jazler_id"] == 201
        assert link["jazler_path"] == r"Z:\Songs\Rock\OldName.mp3"

    def test_refreshes_path_on_auid_and_handles_readded_or_removed_auid(
        self, empty_db, tmp_path
    ):
        _seed_song(empty_db, 1, "MovedInJazler", r"Z:\Songs\Rock\Moved.mp3")
        _seed_song(empty_db, 2, "ReaddedInJazler", r"Z:\Songs\Pop\Readded.mp3")
        _seed_song(empty_db, 3, "DeletedFromJazler", r"Z:\Songs\Jazz\Gone.mp3")
        _seed_song(
            empty_db, 4, "SoftDeletedInGosling", r"Z:\Songs\Old.mp3", is_deleted=1
        )

        repo = JazlerLinkRepository(empty_db)
        repo.apply_sync_diff(
            upserts=[
                (1, 301, r"Z:\Songs\Rock\Before.mp3"),
                (2, 302, r"Z:\Songs\Pop\Readded.mp3"),
                (3, 303, r"Z:\Songs\Jazz\Gone.mp3"),
                (4, 304, r"Z:\Songs\Old.mp3"),
            ],
            removals=[],
        )

        jazler_songs = [
            # AUID 301 updated its path in Jazler
            JazlerSong(
                auid=301,
                jazler_path=r"B:\Songs\Rock\Moved.mp3",
                local_path=r"Z:\Songs\Rock\Moved.mp3",
            ),
            # AUID 302 vanished, but same file exists under new AUID 999
            JazlerSong(
                auid=999,
                jazler_path=r"B:\Songs\Pop\Readded.mp3",
                local_path=r"Z:\Songs\Pop\Readded.mp3",
            ),
            # AUID 304 still in Jazler, but song 4 was soft-deleted in Gosling2
            JazlerSong(
                auid=304,
                jazler_path=r"B:\Songs\Old.mp3",
                local_path=r"Z:\Songs\Old.mp3",
            ),
        ]
        svc = JazlerSyncService(
            repo=repo,
            connector_factory=lambda _p: _FakeConnector(jazler_songs),
        )
        summary = svc.sync_links(db_path=tmp_path / "fake.accdb")

        assert summary["refreshed"] == 2
        assert summary["unlinked"] == 1
        assert summary["total_linked"] == 2
        assert repo.get_by_source_id(1)["jazler_path"] == r"Z:\Songs\Rock\Moved.mp3"
        assert repo.get_by_source_id(2)["jazler_id"] == 999
        assert repo.get_by_source_id(3) is None
        assert repo.get_by_source_id(4) is None

    def test_duplicate_jazler_paths_prefer_enabled_then_lowest_auid(
        self, empty_db, tmp_path
    ):
        _seed_song(empty_db, 1, "Dup", r"Z:\Songs\Dup.mp3")
        jazler_songs = [
            JazlerSong(
                auid=10,
                jazler_path=r"B:\Songs\Dup.mp3",
                local_path=r"Z:\Songs\Dup.mp3",
                enabled=False,
            ),
            JazlerSong(
                auid=50,
                jazler_path=r"B:\Songs\Dup.mp3",
                local_path=r"Z:\Songs\Dup.mp3",
                enabled=True,
            ),
            JazlerSong(
                auid=25,
                jazler_path=r"B:\Songs\Dup.mp3",
                local_path=r"Z:\Songs\Dup.mp3",
                enabled=True,
            ),
        ]

        repo = JazlerLinkRepository(empty_db)
        svc = JazlerSyncService(
            repo=repo,
            connector_factory=lambda _p: _FakeConnector(jazler_songs),
        )
        svc.sync_links(db_path=tmp_path / "fake.accdb")
        assert repo.get_by_source_id(1)["jazler_id"] == 25


class TestJazlerRouter:
    def test_default_service_factory_uses_configured_db_path(
        self, empty_db, monkeypatch
    ):
        from pathlib import Path
        from src.engine import config

        monkeypatch.setattr(config, "get_db_path", lambda: Path(empty_db))
        svc = jazler_router_module._get_service()
        assert svc._repo.db_path == empty_db

    def test_sync_endpoint_returns_summary_and_503_on_missing_db(self):
        fake_svc = MagicMock(spec=JazlerSyncService)
        fake_svc.sync_links.return_value = {
            "db_target": "sqldb/jazler_test.accdb",
            "total_jazler": 100,
            "total_gosling": 10,
            "matched_new": 8,
            "refreshed": 0,
            "unchanged": 0,
            "unlinked": 0,
            "total_linked": 8,
        }

        app.dependency_overrides[jazler_router_module._get_service] = lambda: fake_svc
        try:
            client = TestClient(app)
            resp = client.post("/api/v1/jazler/sync")
            assert resp.status_code == 200
            assert resp.json()["matched_new"] == 8
            fake_svc.sync_links.assert_called_once_with(
                target="test", refresh_test_copy=False
            )

            fake_svc.sync_links.side_effect = FileNotFoundError("not reachable")
            resp_503 = client.post("/api/v1/jazler/sync?target=live")
            assert resp_503.status_code == 503
        finally:
            app.dependency_overrides.clear()
