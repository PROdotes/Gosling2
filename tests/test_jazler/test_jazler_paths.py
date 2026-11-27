"""Unit tests for src.jazler.paths."""

from src.jazler.paths import (
    jazler_to_local_path,
    local_to_jazler_path,
    normalize_path_key,
)


class TestJazlerPaths:
    def test_jazler_to_local_default_drive_map(self):
        assert (
            jazler_to_local_path(r"B:\Songs\Rock\Track.mp3")
            == r"Z:\Songs\Rock\Track.mp3"
        )

    def test_jazler_to_local_case_insensitive_drive(self):
        assert (
            jazler_to_local_path(r"b:\Songs\Pop\Song.mp3", {"B:": "Z:"})
            == r"Z:\Songs\Pop\Song.mp3"
        )

    def test_local_to_jazler_round_trip(self):
        local = r"Z:\Songs\Jazz\Song.mp3"
        jazler = local_to_jazler_path(local, {"B:": "Z:"})
        assert jazler == r"B:\Songs\Jazz\Song.mp3"
        assert jazler_to_local_path(jazler, {"B:": "Z:"}) == local

    def test_local_to_jazler_preserves_canonical_drive_case(self):
        assert (
            local_to_jazler_path(r"z:\Songs\Track.mp3", {"B:": "Z:"})
            == r"B:\Songs\Track.mp3"
        )

    def test_unmapped_drive_passed_through(self):
        assert (
            jazler_to_local_path(r"D:\Other\Track.mp3", {"B:": "Z:"})
            == r"D:\Other\Track.mp3"
        )
        assert (
            local_to_jazler_path(r"D:\Other\Track.mp3", {"B:": "Z:"})
            == r"D:\Other\Track.mp3"
        )

    def test_empty_paths(self):
        assert jazler_to_local_path("") == ""
        assert local_to_jazler_path("") == ""
        assert normalize_path_key("") == ""

    def test_croatian_diacritics_preserved(self):
        local = "Z:\\Songs\\Doma\u0107e\\Pri\u010da o \u0161umi \u017eivota.mp3"
        jazler = local_to_jazler_path(local, {"B:": "Z:"})
        assert (
            jazler == "B:\\Songs\\Doma\u0107e\\Pri\u010da o \u0161umi \u017eivota.mp3"
        )
        assert jazler_to_local_path(jazler, {"B:": "Z:"}) == local

    def test_normalize_path_key_case_and_slashes(self):
        a = normalize_path_key("Z:/Songs/Rock//Track.MP3 ")
        b = normalize_path_key(r"z:\songs\rock\track.mp3")
        assert a == b
