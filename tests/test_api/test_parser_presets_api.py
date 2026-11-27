"""HTTP-layer tests for filename parser preset endpoints."""

import json

import pytest
from fastapi.testclient import TestClient

from src.engine import config


@pytest.fixture
def api(populated_db, tmp_path, monkeypatch):
    monkeypatch.setenv("GOSLING_DB_PATH", populated_db)
    presets_path = tmp_path / "parser_presets.json"
    presets_path.write_text(
        json.dumps(
            {
                "tokens": [{"label": "Artist", "code": "{Artist}"}],
                "presets": [{"label": "Artist - Title", "value": "{Artist} - {Title}"}],
            },
            indent=4,
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(config, "PARSER_PRESETS_PATH", presets_path)
    from src.engine_server import app

    return TestClient(app)


def test_get_parser_config_returns_tokens_and_presets(api):
    resp = api.get("/api/v1/ingest/parser-config")
    assert resp.status_code == 200
    body = resp.json()
    assert body["tokens"] == [{"label": "Artist", "code": "{Artist}"}]
    assert body["presets"] == [
        {"label": "Artist - Title", "value": "{Artist} - {Title}"}
    ]


def test_post_preset_appends_and_persists_with_derived_label(api):
    resp = api.post(
        "/api/v1/ingest/parser-config/presets",
        json={"value": "{Artist} - {Title} [{Year}]"},
    )
    assert resp.status_code == 200
    presets = resp.json()["presets"]
    assert presets[-1] == {
        "label": "Artist - Title [Year]",
        "value": "{Artist} - {Title} [{Year}]",
    }

    on_disk = json.loads(config.PARSER_PRESETS_PATH.read_text(encoding="utf-8"))
    assert on_disk["presets"] == presets
    assert on_disk["tokens"] == [{"label": "Artist", "code": "{Artist}"}]


def test_post_preset_with_custom_label(api):
    resp = api.post(
        "/api/v1/ingest/parser-config/presets",
        json={"value": "{Year} - {Title}", "label": "Year Prefix"},
    )
    assert resp.status_code == 200
    assert resp.json()["presets"][-1] == {
        "label": "Year Prefix",
        "value": "{Year} - {Title}",
    }


def test_post_preset_rejects_duplicate_pattern(api):
    resp = api.post(
        "/api/v1/ingest/parser-config/presets",
        json={"value": "{Artist} - {Title}"},
    )
    assert resp.status_code == 400
    assert "already exists" in resp.json()["detail"].lower()


def test_post_preset_rejects_pattern_without_tokens(api):
    resp = api.post(
        "/api/v1/ingest/parser-config/presets",
        json={"value": "plain text without tokens"},
    )
    assert resp.status_code == 400
    assert "token" in resp.json()["detail"].lower()


def test_delete_preset_removes_from_disk(api):
    resp = api.delete(
        "/api/v1/ingest/parser-config/presets",
        params={"value": "{Artist} - {Title}"},
    )
    assert resp.status_code == 200
    assert resp.json()["presets"] == []

    on_disk = json.loads(config.PARSER_PRESETS_PATH.read_text(encoding="utf-8"))
    assert on_disk["presets"] == []
    assert on_disk["tokens"] == [{"label": "Artist", "code": "{Artist}"}]


def test_delete_missing_preset_returns_404(api):
    resp = api.delete(
        "/api/v1/ingest/parser-config/presets",
        params={"value": "{DoesNotExist}"},
    )
    assert resp.status_code == 404
