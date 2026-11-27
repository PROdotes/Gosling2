import datetime
import os
from enum import IntEnum
from pathlib import Path
from typing import Optional

# --- GOSLING2 ENGINE CONFIG ---
# Centralized source of truth for all paths and environment variables.


class ProcessingStatus(IntEnum):
    REVIEWED = 0
    NEEDS_REVIEW = 1
    PENDING_ENRICHMENT = 2
    CONVERTING = 3


# Editable runtime settings (the Settings model + live `settings` instance) live
# in src/services/config_service.py. config.py holds only immutable code facts.

# Database Path
_PROJECT_ROOT = Path(__file__).parent.parent.parent


def get_db_path() -> Path:
    return Path(os.getenv("GOSLING_DB_PATH", _PROJECT_ROOT / "sqldb/gosling2.db"))


DB_PATH = get_db_path()


def get_downloads_folder() -> Optional[str]:
    """NT/POSIX compatible downloads folder path."""
    if os.name == "nt":
        return os.path.join(os.environ.get("USERPROFILE", ""), "Downloads")
    elif os.name == "posix":
        home = os.environ.get("HOME", "")
        return os.path.join(home, "Downloads")
    return None


# Staging Area (Uploaded but un-indexed files)
STAGING_DIR = _PROJECT_ROOT / "temp/library/staging"

# Media Directory (Permanent storage for ingested files)
MEDIA_DIR = _PROJECT_ROOT / "temp/library/media"

# Accepted file extensions for ingestion
ACCEPTED_EXTENSIONS = [".mp3", ".wav"]

# Tag defaults
TAG_DEFAULT_CATEGORY = "Genre"
TAG_CATEGORY_DELIMITER = "::"
TAG_INPUT_FORMAT = "tag:category"

# Default separators for the Artist Splitter feature
DEFAULT_CREDIT_SEPARATORS = ["&", "feat.", "ft.", " x ", " i ", "vs.", ",", ";", "/"]

# Fields whose values should additionally be split on ", " during metadata extraction
COMMA_SPLIT_FIELDS = ["composers"]

# Album defaults
ALBUM_DEFAULT_TYPE = "Single"

# Duplicate detection (Part 2A test harness) - deliberately loose per
# docs/important/duplicate_detection.md ("nothing is ever auto-decided": the score
# only orders/surfaces, never acts, so a loose cutoff costs nothing). The
# other Part 2A tuning constants (offset window, overlap floor, duration
# floor/prefilter) live beside the algorithm in audio_fingerprint_match.py,
# not here - this one lives in config because it's shared across the
# service and router layers rather than internal to the comparison itself.
DUPLICATE_DETECTION_DEFAULT_THRESHOLD = 0.75

# Song filter sidebar. Every section is "any of" unless listed in the request's
# all_of. Sections that may switch to "all of" are the multi-valued ones below plus
# any tag category, named FILTER_TAG_SECTION_PREFIX + category. Locked sections
# never switch; the sidebar reads FILTER_LOCKED_MODES via /songs/filter-values.
FILTER_ALL_OF_SECTIONS = ("artists", "contributors", "genres", "albums", "publishers")
FILTER_TAG_SECTION_PREFIX = "tag:"
FILTER_LOCKED_MODES = {
    "years": "any",
    "decades": "any",
    "statuses": "any",
    "library": "all",
}

# Song defaults
SONG_DEFAULT_YEAR = 2026
YEAR_MIN = 1860
YEAR_MAX = datetime.date.today().year + 1
YEAR_VALIDATION = {"min": YEAR_MIN, "max": YEAR_MAX, "max_offset": 1}

# Scalar field validation rules (single source of truth — exposed via /api/v1/validation-rules)
SCALAR_VALIDATION = {
    "year": YEAR_VALIDATION,
    "release_year": YEAR_VALIDATION,
    "bpm": {"min": 1, "max": 300},
    "isrc": {
        "pattern": r"^[A-Z]{2}[A-Z0-9]{3}\d{2}\d{5}$",
        "strip": "-",
        "uppercase": True,
    },
    "track_number": {"min": 1, "max": 999},
    "disc_number": {"min": 1, "max": 99},
}

# FFmpeg
FFMPEG_PATH = _PROJECT_ROOT / "ffmpeg/ffmpeg.exe"
FPCALC_PATH = _PROJECT_ROOT / "ffmpeg/fpcalc.exe"

# Jazler RadioStar coexistence (isolated connector in src/jazler/)
JAZLER_LIVE_DB_PATH = Path(
    os.getenv(
        "GOSLING_JAZLER_LIVE_DB_PATH",
        r"\\ONAIR\Jazler RadioStar 2\Databases\JZRS2DB-V5.accdb",
    )
)
JAZLER_TEST_DB_PATH = Path(
    os.getenv(
        "GOSLING_JAZLER_TEST_DB_PATH",
        _PROJECT_ROOT / "sqldb/jazler_test.accdb",
    )
)
JAZLER_DRIVE_MAP = {"B:": "Z:"}

# Song Approval Pipeline
RENAME_RULES_PATH = _PROJECT_ROOT / "json/rules.json"
PARSER_PRESETS_PATH = _PROJECT_ROOT / "json/parser_presets.json"
ID3_FRAMES_PATH = _PROJECT_ROOT / "json/id3_frames.json"
TRANSLITERATIONS_PATH = _PROJECT_ROOT / "json/transliterations.json"
SETTINGS_PATH = _PROJECT_ROOT / "json/settings.json"

# Scalar fields allowed in PATCH /songs/{id}
SCALAR_ALLOWED = {
    "media_name",
    "year",
    "bpm",
    "isrc",
    "is_active",
    "processing_status",
    "mood",
    "energy",
    "notes",
}
METADATA_ALLOWED = SCALAR_ALLOWED | {"credits", "albums", "tags", "publishers"}

# CORS Configuration (Audit #4)
# Whitelist of trusted origins for local development and testing.
TRUSTED_ORIGINS = [
    "http://localhost:3000",
    "http://localhost:5173",
    "http://localhost:8000",
    "http://127.0.0.1:3000",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:8000",
]
