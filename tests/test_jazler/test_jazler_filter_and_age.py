"""Tests for Phase 1B: in_jazler filter, jazler_id/jazler_path fields, and age_days."""

from fastapi.testclient import TestClient

from src.data.jazler_link_repository import JazlerLinkRepository
from src.data.song_repository import SongRepository
from src.engine.routers import catalog as catalog_router_module
from src.engine_server import app
from src.services.catalog_service import CatalogService


def _seed_song(
    db_path: str,
    source_id: int,
    title: str,
    source_path: str,
    *,
    processing_status: int = 0,
    added_days_ago: int | None = None,
) -> None:
    with SongRepository(db_path).write_connection("seed phase 1b") as conn:
        conn.execute(
            "INSERT OR IGNORE INTO Types (TypeID, TypeName) VALUES (1, 'Song')"
        )
        conn.execute(
            """
            INSERT INTO MediaSources
                (SourceID, TypeID, MediaName, MediaName_Search, SourcePath,
                 SourceDuration, ProcessingStatus, IsDeleted)
            VALUES (?, 1, ?, ?, ?, 180.0, ?, 0)
            """,
            (source_id, title, title.lower(), source_path, processing_status),
        )
        conn.execute("INSERT INTO Songs (SourceID) VALUES (?)", (source_id,))
        if added_days_ago is not None:
            conn.execute(
                """
                INSERT INTO ChangeLog
                    (batch_id, batch_label, changed_at, table_name, entity_id,
                     field_name, old_value, new_value)
                VALUES ('seed', 'seed', datetime('now', ?), 'MediaSources', ?, 'MediaName', NULL, ?)
                """,
                (f"-{added_days_ago} days", source_id, title),
            )


class TestInJazlerFilterAndAge:
    def test_filter_slim_in_jazler_tristate_and_status_composition(self, empty_db):
        _seed_song(
            empty_db,
            1,
            "Done Linked",
            r"Z:\Songs\2026\A.mp3",
            processing_status=0,
            added_days_ago=10,
        )
        _seed_song(
            empty_db,
            2,
            "Done Unlinked",
            r"Z:\Songs\2026\B.mp3",
            processing_status=0,
            added_days_ago=3,
        )
        _seed_song(
            empty_db,
            3,
            "Pending Unlinked",
            r"Z:\Songs\2026\C.mp3",
            processing_status=1,
            added_days_ago=None,
        )

        JazlerLinkRepository(empty_db).apply_sync_diff(
            upserts=[(1, 84001, r"Z:\Songs\2026\A.mp3")], removals=[]
        )

        repo = SongRepository(empty_db)

        all_rows = repo.filter_slim()
        assert {r["SourceID"] for r in all_rows} == {1, 2, 3}
        by_id = {r["SourceID"]: r for r in all_rows}
        assert by_id[1]["JazlerID"] == 84001
        assert by_id[1]["age_days"] == 10
        assert by_id[2]["JazlerID"] is None
        assert by_id[2]["age_days"] == 3
        assert by_id[3]["JazlerID"] is None
        assert by_id[3]["age_days"] is None

        in_jz = repo.filter_slim(in_jazler=True)
        assert [r["SourceID"] for r in in_jz] == [1]

        not_in_jz = repo.filter_slim(in_jazler=False)
        assert {r["SourceID"] for r in not_in_jz} == {2, 3}

        # Done AND not in Jazler
        ready_for_jazler = repo.filter_slim(statuses=["done"], in_jazler=False)
        assert [r["SourceID"] for r in ready_for_jazler] == [2]

    def test_api_filter_and_song_detail_expose_jazler_and_age(
        self, empty_db, monkeypatch
    ):
        _seed_song(
            empty_db,
            1,
            "Shared Keyword Linked",
            r"Z:\Songs\2026\A.mp3",
            processing_status=0,
            added_days_ago=7,
        )
        _seed_song(
            empty_db,
            2,
            "Shared Keyword Unlinked",
            r"Z:\Songs\2026\B.mp3",
            processing_status=0,
            added_days_ago=2,
        )
        JazlerLinkRepository(empty_db).apply_sync_diff(
            upserts=[(1, 90010, r"Z:\Songs\2026\A.mp3")], removals=[]
        )

        svc = CatalogService(empty_db)
        app.dependency_overrides[catalog_router_module._get_service] = lambda: svc
        monkeypatch.setattr(catalog_router_module, "_get_service", lambda: svc)
        try:
            client = TestClient(app)

            # Filter with q + in_jazler=false counts the linked match as hidden
            resp = client.get(
                "/api/v1/songs/filter",
                params={"q": "Shared", "in_jazler": "false", "statuses": ["done"]},
            )
            assert resp.status_code == 200
            body = resp.json()
            assert body["hidden"] == 1
            assert len(body["songs"]) == 1
            assert body["songs"][0]["id"] == 2
            assert body["songs"][0]["jazler_id"] is None
            assert body["songs"][0]["age_days"] == 2

            # Full song detail includes jazler_id, jazler_path, and age_days
            detail = client.get("/api/v1/songs/1")
            assert detail.status_code == 200
            d = detail.json()
            assert d["jazler_id"] == 90010
            assert d["jazler_path"] == r"Z:\Songs\2026\A.mp3"
            assert d["age_days"] == 7
        finally:
            app.dependency_overrides.clear()

    def test_filter_values_scoped_by_in_jazler(self, empty_db):
        _seed_song(empty_db, 1, "Linked 2026", r"Z:\Songs\2026\A.mp3")
        _seed_song(empty_db, 2, "Unlinked 2025", r"Z:\Songs\2025\B.mp3")
        with SongRepository(empty_db).write_connection("seed years") as conn:
            conn.execute("UPDATE Songs SET RecordingYear = 2026 WHERE SourceID = 1")
            conn.execute("UPDATE Songs SET RecordingYear = 2025 WHERE SourceID = 2")
        JazlerLinkRepository(empty_db).apply_sync_diff(
            upserts=[(1, 90010, r"Z:\Songs\2026\A.mp3")], removals=[]
        )

        repo = SongRepository(empty_db)
        assert sorted(repo.get_filter_values()["years"]) == [2025, 2026]
        assert repo.get_filter_values(in_jazler=True)["years"] == [2026]
        assert repo.get_filter_values(in_jazler=False)["years"] == [2025]

        svc = CatalogService(empty_db)
        app.dependency_overrides[catalog_router_module._get_service] = lambda: svc
        try:
            client = TestClient(app)
            resp = client.get(
                "/api/v1/songs/filter-values", params={"in_jazler": "false"}
            )
            assert resp.status_code == 200
            assert resp.json()["years"] == [2025]
        finally:
            app.dependency_overrides.clear()

    def test_jazler_path_drift_detection_and_clearance(self, empty_db, monkeypatch):
        _seed_song(empty_db, 1, "In Sync Case Diff", r"Z:\Songs\2026\Same.mp3")
        _seed_song(empty_db, 2, "Moved Song", r"Z:\Songs\2026\NewName.mp3")
        _seed_song(empty_db, 3, "Unlinked Song", r"Z:\Songs\2026\Unlinked.mp3")

        link_repo = JazlerLinkRepository(empty_db)
        link_repo.apply_sync_diff(
            upserts=[
                (1, 84001, r"Z:\songs\2026\same.mp3"),
                (2, 84002, r"Z:\Songs\2026\OldName.mp3"),
            ],
            removals=[],
        )

        svc = CatalogService(empty_db)
        app.dependency_overrides[catalog_router_module._get_service] = lambda: svc
        monkeypatch.setattr(catalog_router_module, "_get_service", lambda: svc)
        try:
            client = TestClient(app)

            # Slim list rows report drift accurately
            listed = client.get("/api/v1/songs/filter").json()["songs"]
            by_id = {s["id"]: s for s in listed}
            assert by_id[1]["jazler_path_drift"] is False
            assert by_id[2]["jazler_path_drift"] is True
            assert by_id[2]["jazler_path"] == r"Z:\Songs\2026\OldName.mp3"
            assert by_id[3]["jazler_path_drift"] is False

            # Full detail reports drift
            d2 = client.get("/api/v1/songs/2").json()
            assert d2["jazler_path_drift"] is True
            assert d2["jazler_path"] == r"Z:\Songs\2026\OldName.mp3"
            assert d2["source_path"] == r"Z:\Songs\2026\NewName.mp3"

            # Once Jazler is updated and re-synced, warning clears
            link_repo.apply_sync_diff(
                upserts=[(2, 84002, r"Z:\Songs\2026\NewName.mp3")], removals=[]
            )
            d2_after = client.get("/api/v1/songs/2").json()
            assert d2_after["jazler_path_drift"] is False
        finally:
            app.dependency_overrides.clear()
