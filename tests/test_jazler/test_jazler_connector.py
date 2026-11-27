"""Offline unit tests for src.jazler.connector (mocked pyodbc, no live DB)."""

from unittest.mock import MagicMock, patch

import pyodbc
import pytest

from src.jazler import (
    JazlerConnector,
    JazlerReadOnlyError,
    JazlerSafetyError,
    assert_not_live_db,
    ensure_test_db,
)


@pytest.fixture
def fake_odbc():
    cursor = MagicMock()
    cursor.fetchall.return_value = []
    cursor.fetchone.return_value = None
    cursor.rowcount = 1

    conn = MagicMock()
    conn.cursor.return_value = cursor

    with patch(
        "src.jazler.connector.pyodbc.connect", return_value=conn
    ) as mock_connect:
        yield mock_connect, conn, cursor


class TestConnectionAndEncoding:
    def test_defaults_to_read_only_connection_string(self, fake_odbc):
        mock_connect, conn, _ = fake_odbc
        with JazlerConnector(r"C:\tmp\test.accdb") as jz:
            assert jz.is_connected()
            assert jz.read_only is True

        conn_str = mock_connect.call_args[0][0]
        assert "Driver={Microsoft Access Driver (*.mdb, *.accdb)};" in conn_str
        assert r"DBQ=C:\tmp\test.accdb;" in conn_str
        assert "ReadOnly=1;" in conn_str

        conn.setdecoding.assert_any_call(pyodbc.SQL_CHAR, encoding="cp1250")
        conn.setdecoding.assert_any_call(pyodbc.SQL_WCHAR, encoding="utf-16le")
        conn.setencoding.assert_called_once_with(encoding="utf-8")
        conn.close.assert_called_once()

    def test_writable_connection_omits_readonly_flag(self, fake_odbc):
        mock_connect, _, _ = fake_odbc
        with JazlerConnector(r"C:\tmp\test.accdb", read_only=False):
            pass

        conn_str = mock_connect.call_args[0][0]
        assert "ReadOnly=1" not in conn_str


class TestReads:
    def test_list_songs_maps_rows_and_drive_paths(self, fake_odbc):
        _, _, cursor = fake_odbc
        cursor.fetchall.return_value = [
            (
                42,
                r"B:\Songs\Rock\Track.mp3",
                "Artist A",
                "Title A",
                1,
                0,
                "2025-01-02",
            ),
            (43, None, None, None, 0, 1, None),
        ]

        with JazlerConnector(r"C:\tmp\test.accdb", drive_map={"B:": "Z:"}) as jz:
            songs = jz.list_songs()

        assert len(songs) == 2
        assert songs[0].auid == 42
        assert songs[0].jazler_path == r"B:\Songs\Rock\Track.mp3"
        assert songs[0].local_path == r"Z:\Songs\Rock\Track.mp3"
        assert songs[0].artist == "Artist A"
        assert songs[0].title == "Title A"
        assert songs[0].enabled is True
        assert songs[0].enabled_auto is False
        assert songs[0].entry_date == "2025-01-02"

        assert songs[1].auid == 43
        assert songs[1].jazler_path == ""
        assert songs[1].local_path == ""
        assert songs[1].enabled is False
        assert songs[1].enabled_auto is True

    def test_get_song_found_and_missing(self, fake_odbc):
        _, _, cursor = fake_odbc
        cursor.fetchone.return_value = (
            7,
            r"B:\Songs\A.mp3",
            "Art",
            "Tit",
            1,
            1,
            None,
        )

        with JazlerConnector(r"C:\tmp\test.accdb", drive_map={"B:": "Z:"}) as jz:
            song = jz.get_song(7)
            assert song is not None
            assert song.auid == 7
            assert song.local_path == r"Z:\Songs\A.mp3"

            cursor.fetchone.return_value = None
            assert jz.get_song(999) is None

    def test_find_by_local_path_translates_drive(self, fake_odbc):
        _, _, cursor = fake_odbc
        cursor.fetchone.return_value = (
            12,
            r"B:\Songs\Pop\Hit.mp3",
            "Singer",
            "Hit",
            1,
            1,
            None,
        )

        with JazlerConnector(r"C:\tmp\test.accdb", drive_map={"B:": "Z:"}) as jz:
            assert jz.find_by_local_path("") is None
            song = jz.find_by_local_path(r"Z:\Songs\Pop\Hit.mp3")

        assert song is not None
        assert song.auid == 12
        sql, params = cursor.execute.call_args[0]
        assert "WHERE [fldFilename] = ?" in sql
        assert params == (r"B:\Songs\Pop\Hit.mp3",)

    def test_count_songs(self, fake_odbc):
        _, _, cursor = fake_odbc
        cursor.fetchone.return_value = (1234,)

        with JazlerConnector(r"C:\tmp\test.accdb") as jz:
            assert jz.count_songs() == 1234

    def test_lookup_maps_and_invalid_category(self, fake_odbc):
        _, _, cursor = fake_odbc
        cursor.fetchall.side_effect = [
            [(1, "Rock"), (2, "Pop")],
            [(10, "90s")],
            [(20, "Fast")],
        ]

        with JazlerConnector(r"C:\tmp\test.accdb") as jz:
            maps = jz.get_lookup_maps()
            assert maps == {
                "genre": {1: "Rock", 2: "Pop"},
                "decade": {10: "90s"},
                "tempo": {20: "Fast"},
            }
            with pytest.raises(ValueError, match="Unknown Jazler lookup category"):
                jz.get_lookup_map("invalid")


class TestGatedWrites:
    def test_update_song_path_refused_when_read_only(self, fake_odbc, tmp_path):
        mock_connect, _, cursor = fake_odbc
        real_file = tmp_path / "New.mp3"
        real_file.write_bytes(b"mp3")
        jz = JazlerConnector(r"C:\tmp\test.accdb", read_only=True)
        with pytest.raises(JazlerReadOnlyError):
            jz.update_song_path(42, str(real_file))
        mock_connect.assert_not_called()
        cursor.execute.assert_not_called()

    def test_update_song_path_refused_when_file_missing(self, fake_odbc, tmp_path):
        mock_connect, _, cursor = fake_odbc
        missing = tmp_path / "Missing.mp3"
        jz = JazlerConnector(
            r"C:\tmp\test.accdb",
            drive_map={"B:": str(tmp_path)},
            read_only=False,
        )
        with pytest.raises(FileNotFoundError):
            jz.update_song_path(42, str(missing))
        with pytest.raises(FileNotFoundError):
            jz.update_song_path(42, r"B:\Missing.mp3", already_jazler_path=True)
        mock_connect.assert_not_called()
        cursor.execute.assert_not_called()

    def test_update_song_path_refused_for_directory(self, fake_odbc, tmp_path):
        mock_connect, _, cursor = fake_odbc
        jz = JazlerConnector(
            r"C:\tmp\test.accdb",
            drive_map={"B:": str(tmp_path)},
            read_only=False,
        )
        with pytest.raises(FileNotFoundError):
            jz.update_song_path(42, str(tmp_path))
        mock_connect.assert_not_called()
        cursor.execute.assert_not_called()

    def test_update_song_path_translates_commits_and_returns_rowcount(
        self, fake_odbc, tmp_path
    ):
        _, conn, cursor = fake_odbc
        cursor.rowcount = 1
        real_file = tmp_path / "Songs" / "Renamed.mp3"
        real_file.parent.mkdir()
        real_file.write_bytes(b"mp3")

        with JazlerConnector(
            r"C:\tmp\test.accdb",
            drive_map={"B:": str(tmp_path)},
            read_only=False,
        ) as jz:
            affected = jz.update_song_path(42, str(real_file))

        assert affected == 1
        sql, params = cursor.execute.call_args[0]
        assert sql == "UPDATE [snDatabase] SET [fldFilename] = ? WHERE [AUID] = ?"
        assert params == (r"B:\Songs\Renamed.mp3", 42)
        conn.commit.assert_called_once()

    def test_update_song_path_already_jazler_path(self, fake_odbc, tmp_path):
        _, _, cursor = fake_odbc
        cursor.rowcount = 1
        real_file = tmp_path / "Songs" / "Direct.mp3"
        real_file.parent.mkdir()
        real_file.write_bytes(b"mp3")

        with JazlerConnector(
            r"C:\tmp\test.accdb",
            drive_map={"B:": str(tmp_path)},
            read_only=False,
        ) as jz:
            jz.update_song_path(42, r"B:\Songs\Direct.mp3", already_jazler_path=True)

        _, params = cursor.execute.call_args[0]
        assert params == (r"B:\Songs\Direct.mp3", 42)

    def test_update_song_path_rejects_empty_path(self, fake_odbc):
        with JazlerConnector(r"C:\tmp\test.accdb", read_only=False) as jz:
            with pytest.raises(ValueError):
                jz.update_song_path(42, "   ")

    def test_update_song_path_rolls_back_on_error(self, fake_odbc, tmp_path):
        _, conn, cursor = fake_odbc
        cursor.execute.side_effect = pyodbc.Error("locked")
        real_file = tmp_path / "Locked.mp3"
        real_file.write_bytes(b"mp3")

        with JazlerConnector(
            r"C:\tmp\test.accdb",
            drive_map={"B:": str(tmp_path)},
            read_only=False,
        ) as jz:
            with pytest.raises(pyodbc.Error):
                jz.update_song_path(42, str(real_file))

        conn.rollback.assert_called_once()
        conn.commit.assert_not_called()

    def test_no_insert_or_delete_methods_exposed(self):
        assert not hasattr(JazlerConnector, "insert")
        assert not hasattr(JazlerConnector, "insert_song")
        assert not hasattr(JazlerConnector, "delete")
        assert not hasattr(JazlerConnector, "delete_song")


class TestTestDbSafety:
    def test_assert_not_live_db_rejects_same_path_case_insensitively(self, tmp_path):
        live = tmp_path / "Live.accdb"
        same_diff_case = tmp_path / "live.accdb"
        with pytest.raises(JazlerSafetyError):
            assert_not_live_db(same_diff_case, live)

    def test_ensure_test_db_copies_live_when_test_missing(self, tmp_path):
        live = tmp_path / "live.accdb"
        test = tmp_path / "sub" / "test.accdb"
        live.write_bytes(b"live-db-bytes")

        result = ensure_test_db(test_path=test, live_path=live)
        assert result == test
        assert test.read_bytes() == b"live-db-bytes"
        assert live.read_bytes() == b"live-db-bytes"

    def test_ensure_test_db_reuses_existing_without_overwriting(self, tmp_path):
        live = tmp_path / "live.accdb"
        test = tmp_path / "test.accdb"
        live.write_bytes(b"newer-live")
        test.write_bytes(b"existing-test")

        result = ensure_test_db(test_path=test, live_path=live, refresh=False)
        assert result == test
        assert test.read_bytes() == b"existing-test"

    def test_ensure_test_db_refresh_overwrites_copy(self, tmp_path):
        live = tmp_path / "live.accdb"
        test = tmp_path / "test.accdb"
        live.write_bytes(b"newer-live")
        test.write_bytes(b"stale-test")

        result = ensure_test_db(test_path=test, live_path=live, refresh=True)
        assert result == test
        assert test.read_bytes() == b"newer-live"

    def test_ensure_test_db_returns_none_when_neither_exists(self, tmp_path):
        result = ensure_test_db(
            test_path=tmp_path / "missing_test.accdb",
            live_path=tmp_path / "missing_live.accdb",
        )
        assert result is None

    def test_ensure_test_db_refuses_live_as_target(self, tmp_path):
        live = tmp_path / "live.accdb"
        with pytest.raises(JazlerSafetyError):
            ensure_test_db(test_path=live, live_path=live)
