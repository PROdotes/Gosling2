"""Real MS Access integration tests against the local Jazler test copy ONLY.

Safety procedure:
- Calls ensure_test_db(), which uses config.JAZLER_TEST_DB_PATH and only copies
  from config.JAZLER_LIVE_DB_PATH via shutil.copy2 if no test copy exists yet.
- Never opens or touches config.JAZLER_LIVE_DB_PATH.
- Write tests copy the test DB into pytest's tmp_path so even the shared test
  copy stays clean and unmodified.
"""

from pathlib import Path
import shutil

import pyodbc
import pytest

from src.engine import config
from src.jazler import (
    JazlerConnector,
    JazlerReadOnlyError,
    assert_not_live_db,
    ensure_test_db,
)


def _has_access_driver() -> bool:
    return any("Microsoft Access Driver" in d for d in pyodbc.drivers())


@pytest.fixture(scope="module")
def jazler_test_db() -> Path:
    if not _has_access_driver():
        pytest.skip("Microsoft Access ODBC driver not installed")

    db_path = ensure_test_db()
    if db_path is None:
        pytest.skip("Neither Jazler test DB nor live DB is reachable")

    assert_not_live_db(db_path, config.JAZLER_LIVE_DB_PATH)
    return db_path


class TestJazlerIntegrationReadOnly:
    def test_count_and_list_songs_read_only(self, jazler_test_db):
        with JazlerConnector(jazler_test_db, read_only=True) as jz:
            total = jz.count_songs()
            songs = jz.list_songs()

        assert total > 0
        assert len(songs) == total
        sample = next((s for s in songs if s.jazler_path), None)
        assert sample is not None
        assert isinstance(sample.auid, int)
        assert sample.local_path != ""

    def test_get_song_and_find_by_local_path(self, jazler_test_db):
        with JazlerConnector(jazler_test_db, read_only=True) as jz:
            songs = jz.list_songs()
            sample = next((s for s in songs if s.jazler_path), None)
            assert sample is not None

            by_id = jz.get_song(sample.auid)
            assert by_id == sample

            by_path = jz.find_by_local_path(sample.local_path)
            assert by_path is not None
            assert by_path.local_path.lower() == sample.local_path.lower()

            assert jz.get_song(-999999) is None

    def test_lookup_maps_populated(self, jazler_test_db):
        with JazlerConnector(jazler_test_db, read_only=True) as jz:
            maps = jz.get_lookup_maps()

        assert set(maps.keys()) == {"genre", "decade", "tempo"}
        assert len(maps["genre"]) > 0

    def test_read_only_refuses_write_on_real_db(self, jazler_test_db):
        with JazlerConnector(jazler_test_db, read_only=True) as jz:
            with pytest.raises(JazlerReadOnlyError):
                jz.update_song_path(1, r"Z:\Songs\ShouldNotWrite.mp3")


class TestJazlerIntegrationIsolatedWrite:
    def test_update_song_path_persists_in_isolated_temp_copy(
        self, jazler_test_db, tmp_path
    ):
        temp_copy = tmp_path / "jazler_write_test.accdb"
        assert_not_live_db(temp_copy, config.JAZLER_LIVE_DB_PATH)
        shutil.copy2(jazler_test_db, temp_copy)

        local_root = tmp_path / "local_drive"
        new_file = (
            local_root / "Songs" / "__gosling_phase0_test__" / "renamed_track.mp3"
        )
        new_file.parent.mkdir(parents=True)
        new_file.write_bytes(b"fake-mp3")
        temp_drive_map = {"B:": str(local_root)}

        with JazlerConnector(temp_copy, read_only=True) as jz:
            songs = jz.list_songs()
            target = next((s for s in songs if s.jazler_path), None)
            assert target is not None

        with JazlerConnector(
            temp_copy, drive_map=temp_drive_map, read_only=False
        ) as jz:
            with pytest.raises(FileNotFoundError):
                jz.update_song_path(target.auid, str(local_root / "Songs" / "nope.mp3"))

            affected = jz.update_song_path(target.auid, str(new_file))
            missing_affected = jz.update_song_path(-999999, str(new_file))

        assert affected == 1
        assert missing_affected == 0

        # Fresh reconnect confirms persistence in Access DB
        with JazlerConnector(temp_copy, drive_map=temp_drive_map, read_only=True) as jz:
            reloaded = jz.get_song(target.auid)

        assert reloaded is not None
        assert reloaded.local_path == str(new_file)
        assert (
            reloaded.jazler_path
            == r"B:\Songs\__gosling_phase0_test__\renamed_track.mp3"
        )

        # Confirm the shared test copy was not touched
        with JazlerConnector(jazler_test_db, read_only=True) as jz:
            original = jz.get_song(target.auid)
        assert original == target
