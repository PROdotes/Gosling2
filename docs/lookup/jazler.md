# Jazler Connector Layer

*Location: `src/jazler/`*

**Responsibility**: Self-contained, removable MS Access (`pyodbc`) connector and path translation helpers for Jazler RadioStar coexistence. Delete this directory (and the `JAZLER_*` constants in `src/engine/config.py`) when Jazler is retired.

---

## Jazler Paths
*Location: `src/jazler/paths.py`*

### jazler_to_local_path(jazler_path: str, drive_map: Optional[Mapping[str, str]] = None) -> str
Translates a Jazler DB path (e.g. `B:\Songs\a.mp3`) to a local Gosling2 path (`Z:\Songs\a.mp3`) using `drive_map` (defaults to `config.JAZLER_DRIVE_MAP`).

### local_to_jazler_path(local_path: str, drive_map: Optional[Mapping[str, str]] = None) -> str
Inverse of `jazler_to_local_path`: translates a local Gosling2 path back to Jazler's drive prefix.

### normalize_path_key(path: str) -> str
Returns a canonical lowercase Windows-style key for case- and slash-insensitive path matching.

---

## Jazler Connector
*Location: `src/jazler/connector.py`*

### JazlerReadOnlyError
Raised when a write method is called on a `JazlerConnector` opened with `read_only=True`.

### JazlerSafetyError
Raised by `assert_not_live_db` / `ensure_test_db` when a test target resolves to `config.JAZLER_LIVE_DB_PATH`.

### JazlerSong
Frozen dataclass representing one row from `snDatabase` (`auid`, `jazler_path`, `local_path`, `artist`, `title`, `enabled`, `enabled_auto`, `entry_date`).

### assert_not_live_db(target_path: Path | str, live_path: Path | str = config.JAZLER_LIVE_DB_PATH) -> None
Raises `JazlerSafetyError` if `target_path` resolves to `live_path` (case-insensitive on Windows).

### ensure_test_db(test_path: Path | str = config.JAZLER_TEST_DB_PATH, live_path: Path | str = config.JAZLER_LIVE_DB_PATH, *, refresh: bool = False) -> Optional[Path]
Ensures a local test copy of the Jazler DB exists without ever opening the live DB. Copies `live_path` -> `test_path` via `shutil.copy2` if missing; returns `None` if neither is reachable.

## JazlerConnector
*Location: `src/jazler/connector.py`*

### connect() -> None
Opens the MS Access `pyodbc` connection (with `ReadOnly=1;` when `read_only=True`) and configures Croatian text encodings (`cp1250` / `utf-16le` / `utf-8`).

### close() -> None
Closes the active ODBC connection if open.

### is_connected() -> bool
Returns `True` if an ODBC connection is currently open.

### count_songs() -> int
Returns total row count in `snDatabase`.

### list_songs() -> list[JazlerSong]
Fetches all rows from `snDatabase` with translated `local_path`s.

### get_song(auid: int) -> Optional[JazlerSong]
Fetches a single `JazlerSong` by `AUID`, or `None` if not found.

### find_by_local_path(local_path: str) -> Optional[JazlerSong]
Translates `local_path` to a Jazler path and looks up the matching row in `snDatabase`.

### get_lookup_map(category: str) -> dict[int, str]
Returns `{AUID: fldMusicType}` for one of `'genre'` (`snCat1`), `'decade'` (`snCat2`), or `'tempo'` (`snCat3`). Raises `ValueError` on unknown category.

### get_lookup_maps() -> dict[str, dict[int, str]]
Returns all three category lookup maps keyed by category name.

### update_song_path(auid: int, new_path: str, *, already_jazler_path: bool = False) -> int
Phase 3 gated write: updates `fldFilename` for one `AUID` and returns `cursor.rowcount`. Raises `JazlerReadOnlyError` when `read_only=True`, `ValueError` on empty paths, and `FileNotFoundError` if the target file does not exist locally on disk.
