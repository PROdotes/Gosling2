import json

import pytest

from src.engine import config
from src.services.filename_parser import (
    add_parser_preset,
    delete_parser_preset,
    derive_preset_label,
    load_parser_config,
    parse_with_pattern,
)


class TestFilenameParserPattern:
    def test_basic_dash_separator(self):
        filename = "Oliver - Cezanj.mp3"
        pattern = "{Artist} - {Title}"
        result = parse_with_pattern(filename, pattern)
        assert result == {"Artist": "Oliver", "Title": "Cezanj"}

    def test_dash_matches_en_and_em_dash(self):
        pattern = "{Artist} - {Title}"
        for dash in ("–", "—"):
            result = parse_with_pattern(f"Oliver {dash} Cezanj.mp3", pattern)
            assert result == {"Artist": "Oliver", "Title": "Cezanj"}

    def test_em_dash_in_pattern_matches_hyphen(self):
        result = parse_with_pattern("Oliver - Cezanj.mp3", "{Artist} — {Title}")
        assert result == {"Artist": "Oliver", "Title": "Cezanj"}

    def test_ignore_track_number(self):
        filename = "01 - Oliver - Cezanj.mp3"
        pattern = "{Ignore} - {Artist} - {Title}"
        result = parse_with_pattern(filename, pattern)
        # {Ignore} should be discarded from the result dictionary
        assert result == {"Artist": "Oliver", "Title": "Cezanj"}
        assert "Ignore" not in result

    def test_extract_year_and_album(self):
        filename = "Oliver - Cezanj [Album Name] (2024).mp3"
        pattern = "{Artist} - {Title} [{Album}] ({Year})"
        result = parse_with_pattern(filename, pattern)
        assert result == {
            "Artist": "Oliver",
            "Title": "Cezanj",
            "Album": "Album Name",
            "Year": "2024",
        }

    def test_custom_underscore_separator(self):
        filename = "Oliver_Cezanj_120.wav"
        pattern = "{Artist}_{Title}_{BPM}"
        result = parse_with_pattern(filename, pattern)
        assert result == {"Artist": "Oliver", "Title": "Cezanj", "BPM": "120"}

    def test_mismatch_returns_empty_dict(self):
        # Pattern expects a dash, filename uses underscore
        filename = "Oliver_Cezanj.mp3"
        pattern = "{Artist} - {Title}"
        result = parse_with_pattern(filename, pattern)
        assert result == {}

    def test_strip_whitespace_from_results(self):
        filename = "Oliver   -   Cezanj.mp3"
        pattern = "{Artist} - {Title}"
        result = parse_with_pattern(filename, pattern)
        assert result == {"Artist": "Oliver", "Title": "Cezanj"}

    def test_dot_separator_with_extension_collision(self):
        filename = "Oliver.Cezanj.mp3"
        pattern = "{Artist}.{Title}"
        result = parse_with_pattern(filename, pattern)
        assert result == {"Artist": "Oliver", "Title": "Cezanj"}

    def test_multiple_ignores(self):
        filename = "[Official Video] Oliver - Cezanj (Original Mix).mp3"
        pattern = "[{Ignore}] {Artist} - {Title} ({Ignore})"
        result = parse_with_pattern(filename, pattern)
        assert result == {"Artist": "Oliver", "Title": "Cezanj"}

    def test_last_token_is_greedy(self):
        # The final token should absorb any trailing content
        filename = "Oliver - Cezanj - Extra Content.mp3"
        pattern = "{Artist} - {Title}"
        result = parse_with_pattern(filename, pattern)
        assert result == {"Artist": "Oliver", "Title": "Cezanj - Extra Content"}


class TestFilenameParserPresets:
    def test_derive_preset_label(self):
        assert derive_preset_label("{Artist} - {Title}") == "Artist - Title"
        assert (
            derive_preset_label("{Artist} - {Title} ({Ignore})")
            == "Artist - Title (...)"
        )
        assert (
            derive_preset_label("{Album}_{Title}_{Artist}_{Publisher}")
            == "Album_Title_Artist_Publisher"
        )

    def test_load_missing_file_returns_empty_config(self, tmp_path, monkeypatch):
        monkeypatch.setattr(config, "PARSER_PRESETS_PATH", tmp_path / "missing.json")
        assert load_parser_config() == {"tokens": [], "presets": []}

    def test_add_and_delete_preset_round_trip(self, tmp_path, monkeypatch):
        presets_path = tmp_path / "parser_presets.json"
        presets_path.write_text(
            json.dumps(
                {
                    "tokens": [{"label": "Artist", "code": "{Artist}"}],
                    "presets": [],
                }
            ),
            encoding="utf-8",
        )
        monkeypatch.setattr(config, "PARSER_PRESETS_PATH", presets_path)

        after_add = add_parser_preset("  {Artist} - {Title}  ")
        assert after_add["presets"] == [
            {"label": "Artist - Title", "value": "{Artist} - {Title}"}
        ]

        with pytest.raises(ValueError, match="already exists"):
            add_parser_preset("{Artist} - {Title}")

        after_delete = delete_parser_preset("{Artist} - {Title}")
        assert after_delete["presets"] == []
        assert after_delete["tokens"] == [{"label": "Artist", "code": "{Artist}"}]

        with pytest.raises(LookupError, match="not found"):
            delete_parser_preset("{Artist} - {Title}")

    def test_add_preset_requires_token(self, tmp_path, monkeypatch):
        monkeypatch.setattr(
            config, "PARSER_PRESETS_PATH", tmp_path / "parser_presets.json"
        )
        with pytest.raises(ValueError, match="token"):
            add_parser_preset("no tokens here")
        assert not config.PARSER_PRESETS_PATH.exists()
