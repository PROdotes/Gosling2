# Services Layer

*Location: `src/services/`*

**Responsibility**: Stateless orchestrators containing the business logic.

---

## FilenameParser
*Location: `src/services/filename_parser.py`*

### parse_with_pattern(filename: str, pattern: str) -> Dict[str, str]
Parses the filename (stem) using tokens like {Artist}, {Title}, and {Ignore}.
- **Greedy**: The final token captures all remaining text.
- **Sanitized**: Discards {Ignore} segments and strips whitespace from results.
- **Identity Result**: Returns an empty dict if the pattern does not fully explain the stem.

### derive_preset_label(pattern: str) -> str
Converts a tokenized pattern into a readable preset label (`{Ignore}` -> `...`, other `{Token}` -> `Token`).

### load_parser_config() -> dict
Reads `{tokens, presets}` from `config.PARSER_PRESETS_PATH` (`json/parser_presets.json`), returning empty lists if the file is missing.

### add_parser_preset(value: str, label: Optional[str] = None) -> dict
Validates a pattern (non-empty, at least one `{Token}`, not a duplicate), derives a label if omitted, appends it to `config.PARSER_PRESETS_PATH`, and returns the updated `{tokens, presets}` config. Raises `ValueError` on invalid or duplicate patterns.

### delete_parser_preset(value: str) -> dict
Removes the preset matching `value` from `config.PARSER_PRESETS_PATH` and returns the updated `{tokens, presets}` config. Raises `LookupError` if not found.

---

## MultiEditService
*Location: `src/services/multi_edit_service.py`*
Multi-song editing: collapses a selection into one virtual `SongView` (read) and packs single-song-shaped ops into per-song mutation items (write). See `docs/done/multiedit.md`.

### get_multi_view(song_ids: List[int]) -> SongView
Fetches (`SongRepository.get_by_ids`) and hydrates all songs, then collapses:
- Scalars (`media_name`, `bpm`, `year`, `isrc`, `notes`): agreed value passes through; disagreements become null and are listed in `SongView.mixed_fields` with their distinct values.
- M2M (credits/tags/publishers/albums): union; entries on all songs get `universal=True`, partial entries `universal=False`. Credits keyed by `(name_id, role_name)`.
- Virtual song has `id=None`, empty `source_path`, zero duration.
- Raises `LookupError` if any ID is missing; duplicate IDs are deduped.

### multi_mutate(song_ids, update=None, add=None, remove=None) -> dict
The packer: expands ops (dicts, no `song_id`) into existing per-song mutation items and applies them as one `MutationRequest` via `MutationCoordinator` (one transaction, full rollback; coordinator's touched-song ID3/filing pass runs as usual). Returns the coordinator's `{songs, warnings}` payload.
- `update`: collapsed scalars only (exclude_unset semantics); other fields raise `ValueError`. One `UpdateSongItem` per song.
- `add`: blind clone per song (credit/tag/publisher/album only) — mutator add paths are idempotent (get-or-create + INSERT OR IGNORE). Album links get explicit `track_number=0, disc_number=0`.
- `remove`: entry must be universal across the selection (`ValueError` otherwise, `LookupError` if absent). Credits arrive as the virtual view's `credit_id`; resolved to `(name_id, role_name)` and re-found per song.
- No expanded items (e.g. empty update dict) returns `{"songs": [], "warnings": []}` without touching the coordinator.

---

## Settings (config_service)
*Location: `src/services/config_service.py`*
Defines the editable runtime settings. `json/settings.json` is the source of truth; the live `settings` instance is the in-memory mirror that read sites import (`from src.services.config_service import settings`). A setting is one typed field on the `Settings` pydantic model — type, default, and validation all live on the field, and the editor form is generated from `Settings.model_json_schema()`.

### Settings(BaseModel)
The eight editable settings as typed fields (library_root, wav_auto_convert, auto_move_on_approve, prompt_before_move, auto_save_id3, scrubber_auto_play, blur_saves_scalars, default_search_engine). `default_search_engine` is the `SearchEngine` enum (option set for the select); `SEARCH_ENGINE_LABELS` holds the display labels consumed by the search UI.

### SearchEngine(str, Enum)
The external search engines a song can be looked up on (spotify, google, youtube, musicbrainz). Declares the option set for the `default_search_engine` select; `model_json_schema()` exposes these values to the editor form.

### settings
The single live `Settings` instance. Read sites read `settings.x`, analogous to `config.X`. Starts at field defaults; populated from the file by `reload_settings()` at boot and mutated in place on save.

### load_settings_from(path: Path) -> tuple[Settings, list[dict]]
Pure read. Missing file -> defaults; a corrupt or model-invalid file -> defaults plus a `settings_load` warning. Used by GET /api/v1/settings (for display) and by `reload_settings`.

### reload_settings() -> list[dict]
Re-reads `json/settings.json` into the live `settings` instance (boot overlay). Returns load warnings.

### save_settings(patch: dict) -> Settings
Validates a partial settings dict, persists the full settings to `json/settings.json`, and updates the live instance in place. Raises `ValueError` / pydantic `ValidationError` (writing nothing) on unknown keys or values that fail field validation.

## Filing Rules (rules_service)
*Location: `src/services/rules_service.py`*
Ordered, first-match-wins genre-to-path routing rules consumed by `FilingService.evaluate_routing`. `json/rules.json` is the source of truth. Unlike settings, there is no live in-memory instance to keep in sync — `FilingService` reads its own copy fresh each time it's constructed (per `LibraryService.__init__`).

### RoutingRule(BaseModel)
`match_genres: list[str]` (non-empty), `target_path: str` (must only use known `{token}`s: `artist`, `title`, `year`, `genre` — the same four `evaluate_routing` actually substitutes; also rejected if unsafe, see below).

### RulesFile(BaseModel)
`routing_rules: list[RoutingRule]`, `default_rule: Optional[str]` (same token + path-safety validation as `target_path`, used when no rule's `match_genres` matches the song's primary genre).

### _check_path_safety(v, field_name) / _check_tokens(v, field_name)
Shared validators called by both `target_path` and `default_rule`. `_check_path_safety` rejects a leading `/` or `\`, a drive letter (`C:`), or any `..` path segment — `evaluate_routing` only sanitizes the *interpolated token values*, not the literal template text, so an absolute/traversal template would otherwise make `library_root / target_relative` silently escape the library root entirely (pathlib's `/` replaces the whole left side when the right side is absolute).

### load_rules_from(path: Path) -> tuple[RulesFile, list[dict]]
Pure read. Missing file -> empty rule list; a corrupt or model-invalid file -> empty rule list plus a `rules_load` warning.

### get_rules() -> tuple[RulesFile, list[dict]]
Reads `config.RENAME_RULES_PATH` fresh via `load_rules_from`.

### save_rules(rules: RulesFile) -> RulesFile
Validates and persists the full ordered rule list to `json/rules.json`. Raises `ValueError` / pydantic `ValidationError` (writing nothing) on an empty `match_genres` or an unknown token.

### resolve_target_for_genre(genre: str) -> dict
Finds which rule (if any) a genre would match, mirroring `FilingService.evaluate_routing`'s case-insensitive first-match-wins genre lookup — but with no song context, so `{artist}/{title}/{year}/{genre}` tokens in the returned `target_path` stay literal. Returns `{"target_path": str|None, "rule_index": int|None, "source": "rule"|"default"|"none"}`.

## IdentityService
*Location: `src/services/identity_service.py`*

### get_identity(identity_id: int) -> Optional[Identity]
Fetch a single Identity and all its aliases/members/groups by ID.

### resolve_identity_by_name(display_name: str) -> Optional[int]
Return the IdentityID for an ArtistName (Truth-First resolution).

### search_slim(query: str, exclude_groups: bool = False) -> List[dict]
Slim list-view identity search. Query is normalized to diacritic-stripped lowercase before repo access (Phase 3.1).

### search_artist_names(query: str, exclude_groups: bool = False) -> List[ArtistChipView]
Fuzzy search artist names (aliases). Query is normalized to diacritic-stripped lowercase before repo access (Phase 3.1).

### get_all_slim() -> List[dict]
Fetch slim list-view rows for all active identities (no hydration).

---

## CreditService
*Location: `src/services/credit_service.py`*
**Responsibility**: Orchestrates credit operations with normalized display names for search.

### insert_credits(source_id: int, credits: List[SongCredit], conn: sqlite3.Connection) -> None
Insert a batch of credits with normalized display names. Computes `display_name_search` (diacritic-stripped lowercase) for each credit before repo write. Does NOT commit.

### add_credit(source_id: int, display_name: str, role_name: str, conn: sqlite3.Connection, identity_id: Optional[int] = None) -> SongCredit
Add a single credit to a song with normalized display name. Does NOT commit.

### remove_credit(credit_id: int, conn: sqlite3.Connection) -> None
Remove a credit by ID. Does NOT commit.

### update_credit_name(name_id: int, new_name: str, conn: sqlite3.Connection) -> int
Update a credit name globally with normalized search shadow. Returns rowcount. Does NOT commit.

### get_all_roles() -> List[str]
Fetch all available role names, ordered alphabetically.

---

## MediaSourceService
*Location: `src/services/media_source_service.py`*
**Responsibility**: Orchestrates media source operations with normalized MediaName for search.

### insert_source(model: MediaSource, type_name: str, conn: sqlite3.Connection) -> int
Insert a media source (base file record) with normalized MediaName_Search. Computes `media_name_search` (diacritic-stripped lowercase) before repo write. Returns the new SourceID. Does NOT commit.

### reactivate_source(source_id: int, model: MediaSource, conn: sqlite3.Connection) -> None
Reactivate a soft-deleted MediaSource record with new metadata and normalized MediaName_Search. Used when re-ingesting previously deleted files. Does NOT commit.

---

## IngestionService
*Location: `src/services/ingestion_service.py`*

### get_session_status() -> Dict[str, int]
Returns the current session-wide ingestion counters: `{pending, success, action}`. Derived from class-level `_active_tasks`, `_session_success`, `_session_action`.

### register_task(task_id: str, total: int) -> None
Register a new ingestion batch task in `_active_tasks`. Call before streaming begins.

### reset_session_status() -> None  *(classmethod)*
Reset `_session_success` and `_session_action` to zero. Does not clear active tasks.

### check_ingestion(file_path: str) -> Dict[str, Any]
Performs a multi-tiered collision check for a new file (Path, Hash, Metadata).

### ingest_file(staged_path: str) -> Dict[str, Any]
Primary write path for staged files. Atomic record insertion with duplication safety.

### ingest_wav_as_converting(staged_path: str) -> Dict[str, Any]
Ingest a WAV file immediately with `processing_status=3` (Converting).

### finalize_wav_conversion(song_id: int, mp3_path: str) -> int
Update a status-3 record with the final MP3 path and hash post-conversion. Handles ghost reactivation.

### resolve_conflict(ghost_id: int, staged_path: str) -> Dict[str, Any]
Resolve a 409 conflict by reactivating a soft-deleted record with new file data.

### ingest_single(file_path: str, original_path: Optional[str] = None) -> Dict[str, Any]
Thread-safe single-file ingestion wrapper around `ingest_file`. Catches `ReingestionConflictError` and returns it as a `CONFLICT` dict instead of raising.

### enrich_metadata(song_id: int, conn: sqlite3.Connection) -> None
Internal post-insert metadata enrichment hook (currently simulated).

### scan_folder(folder_path: str, recursive: bool = True) -> List[str]
Scan a directory for supported audio formats. Pure discovery path.

---

## LibraryService
*Location: `src/services/library_service.py`*

### get_song(song_id: int) -> Optional[Song]
Fetch a single song and all its credits by ID.

### get_deleted_song(song_id: int, conn: Optional[Connection] = None) -> Optional[dict]
Bare row for a soft-deleted song. No hydration — see `SongRepository.get_deleted_by_id`.

### get_song_any_state(song_id: int, conn: Optional[Connection] = None) -> Optional[dict]
Identity (`{"id", "source_path"}`) of a song whether it is live or soft-deleted; `None` only when no such song exists. `get_song()` filters `IsDeleted` rows out, so callers reasoning about a rejected song's own file need this. `source_path` may be `None` on a deleted row whose file was removed at delete time.

### get_all_publishers() -> List[Publisher]
Fetch the full directory of publishers with resolved hierarchy chains.

### get_all_albums() -> List[Album]
Fetch the full directory of albums with hydrated publishers, credits, and songs.

### hydrate_songs(songs: List[Song], pre_albums: Optional[Dict[int, List[SongAlbum]]] = None) -> List[Song]
Centralized batch hydration for songs and their relations (Credits, Albums, Publishers, Tags, Staging Origins). Handles Desired State Sync (physical organization).

### search_albums_slim(query: str) -> List[dict]
Slim list-view album search. No tracklist hydration. Query is normalized to diacritic-stripped lowercase before repo access (Phase 3.1).

### get_album(album_id: int) -> Optional[Album]
Fetch a single album and all its tracks/credits by ID.

### search_publishers(query: str) -> List[Publisher]
Search publishers by name (base layer).

### get_publisher(publisher_id: int) -> Optional[Publisher]
Fetch a single publisher by ID and resolve its full ancestry.


### get_songs_slim_by_publisher(publisher_id: int) -> List[dict]
Fetch slim list-view rows for all songs linked to a publisher.

### get_all_tags() -> List[Tag]
Fetch the full directory of tags.

### get_tag_categories() -> List[str]
Fetch all distinct tag categories.

### search_tags(query: str) -> List[Tag]
Search tags by name match.

### get_tag(tag_id: int) -> Optional[Tag]
Fetch a single tag by ID.


### get_songs_slim_by_tag(tag_id: int) -> List[dict]
Fetch slim list-view rows for all songs linked to a tag.


### get_songs_slim_by_identity(identity_id: int) -> List[dict]
Slim reverse credit lookup — resolves aliases/members/groups, returns slim rows.

### get_albums_slim_by_identity(identity_id: int) -> List[dict]
Slim reverse album-credit lookup for an identity and its related aliases/members/groups.

### find_duplicate_groups() -> List[List[int]]
Returns groups of song IDs sharing the same MediaName + performer identity set.

### get_filter_values(q: str = "") -> dict
Returns all distinct filter sidebar values. When `q` is non-empty, normalizes it (via `normalize_for_search`) and delegates both forms to the repo for server-side filtering per category.

### filter_songs_slim(artists, contributors, years, decades, genres, albums, publishers, statuses, tags, not_artists, not_contributors, not_years, not_decades, not_genres, not_albums, not_publishers, not_tags, all_of, live, has_original, q) -> dict
Filter songs by sidebar criteria. Returns `{"songs": slim rows, "hidden": int}`. Calls `SongRepository.filter_slim` (see data.md for the search semantics); `q` is normalized first. When `q` and at least one filter are set, runs `filter_slim(q=...)` alone and counts the songs it returns that are not shown (`hidden`); otherwise `hidden` is 0.

### search_songs_slim(query: str) -> List[dict]
Slim list-view search. Returns raw dicts for SongSlimView — no hydration. Query is normalized to diacritic-stripped lowercase before repo access (Phase 3.1).

### search_songs_deep_slim(query: str) -> List[dict]
Deep slim search. Base matches + identity/publisher expansion, no hydration. Query is normalized to diacritic-stripped lowercase before repo access (Phase 3.1).

---

## CatalogService
*Location: `src/services/catalog_service.py`*
**Responsibility**: The primary facade for all read operations and legacy/specialized write paths.

### get_song(song_id: int) -> Optional[Song]
### get_deleted_song(song_id: int) -> Optional[dict]
Bare row for a soft-deleted song, no hydration. Passthrough to `LibraryService.get_deleted_song`.
### get_song_any_state(song_id: int) -> Optional[dict]
Identity of a song whether live or soft-deleted. Passthrough to `LibraryService.get_song_any_state`.
### get_album(album_id: int) -> Optional[Album]
### get_publisher(publisher_id: int) -> Optional[Publisher]
### get_tag(tag_id: int) -> Optional[Tag]
### get_identity(identity_id: int) -> Optional[Identity]

### search_songs_slim(query: str) -> List[dict]
### search_songs_deep_slim(query: str) -> List[dict]
### search_albums_slim(query: str) -> List[dict]
### search_publishers(query: str) -> List[Publisher]
### search_tags(query: str) -> List[Tag]

### get_all_publishers() -> List[Publisher]
### get_all_albums() -> List[Album]
### get_all_tags() -> List[Tag]
### get_all_roles() -> List[str]

### filter_songs_slim(...) -> dict
### get_filter_values(q: str = "") -> dict
### get_tag_categories() -> List[str]

### ingest_file(staged_path: str) -> Dict[str, Any]
### ingest_single(file_path: str) -> Dict[str, Any]
### scan_folder(folder_path: str, recursive: bool) -> List[str]
### check_ingestion(file_path: str) -> Dict[str, Any]
### ingest_wav_as_converting(...) -> Dict[str, Any]
### finalize_wav_conversion(...) -> int
### resolve_conflict(...) -> Dict[str, Any]

### get_staging_origin(song_id: int) -> Optional[str]

### enrich_metadata(song_id: int, conn: sqlite3.Connection)
### publisher_exists(name: str) -> bool
### resolve_identity_by_name(name: str) -> Optional[int]
### get_publisher_link_counts(publisher_ids: List[int]) -> dict
### get_songs_slim_by_publisher(publisher_id: int) -> List[dict]
### get_songs_slim_by_tag(tag_id: int) -> List[dict]
### get_songs_slim_by_identity(identity_id: int) -> List[dict]
### get_all_identities_slim() -> List[dict]
Slim list-view rows for all active identities (no hydration).
### search_identities_slim(query: str, exclude_groups: bool = False) -> List[dict]
Slim list-view search (no hydration).
### search_artist_names(query: str, exclude_groups: bool = False)
Search ArtistNames for picker results (one row per name).
### get_albums_slim_by_identity(identity_id: int) -> List[dict]
Slim reversed album-credit lookup from identity.
### find_duplicate_songs() -> List[List[int]]
Groups of song IDs sharing MediaName + performer identity set.

---

## MutationCoordinator
*Location: `src/services/mutation_coordinator.py`*

**Responsibility**: The high-level orchestrator for all database write operations. It coordinates multiple mutators and ensures atomicity across DB writes and physical file operations.

### apply(body: MutationRequest) -> dict
The single entry point for all mutations (Add, Remove, Update, Delete).
- Coordinates `SongMutator`, `CreditMutator`, `TagMutator`, `PublisherMutator`, `AlbumMutator`, and `DeleteMutator`.
- Ensures atomic transactions: if any mutation fails, the entire batch is rolled back.
- Triggers physical file move/renaming via `FilingService` and ID3 writing via `MetadataWriter` for any touched songs.
- Returns the updated song views and a list of warnings.

---

## SongMutator
*Location: `src/services/mutators/song_mutator.py`*
**Responsibility**: Handles scalar updates for the `Songs` and `MediaSources` tables.

### apply_within(action: str, item: UpdateSongItem, conn: sqlite3.Connection) -> None
Performs the low-level SQL update within an existing transaction. When media_name is patched, computes media_name_search shadow (Phase 3.1) via `normalize_for_search()`.

---

## CreditMutator
*Location: `src/services/mutators/credit_mutator.py`*
**Responsibility**: Handles adding and removing artist credits.

### apply_within(action: str, item: MutationItem, conn: sqlite3.Connection) -> None
Performs the low-level SQL operations for credit links. When adding or updating credits, computes display_name_search shadow (Phase 3.1) via `normalize_for_search()`.

---

## TagMutator
*Location: `src/services/mutators/tag_mutator.py`*
**Responsibility**: Handles adding, removing, and updating metadata tags.

### apply_within(action: str, item: MutationItem, conn: sqlite3.Connection) -> None
Performs the low-level SQL operations for tag links and tag records.

---

## PublisherMutator
*Location: `src/services/mutators/publisher_mutator.py`*
**Responsibility**: Handles adding, removing, and updating publisher links.

### apply_within(action: str, item: MutationItem, conn: sqlite3.Connection) -> None
Performs the low-level SQL operations for publisher links and publisher records.

---

## AlbumMutator
*Location: `src/services/mutators/album_mutator.py`*
**Responsibility**: Handles adding, removing, and updating album links.

### apply_within(action: str, item: MutationItem, conn: sqlite3.Connection) -> None
Performs the low-level SQL operations for album links and album records. When adding or updating albums, computes title_search shadow (Phase 3.1) via `normalize_for_search()`.

---

## DeleteMutator
*Location: `src/services/mutators/delete_mutator.py`*
**Responsibility**: Handles soft-deletion of songs, albums, identities, and tags.

### apply_within(action: str, item: MutationItem, conn: sqlite3.Connection) -> None
Performs the low-level SQL soft-delete operations.


---

## IdentityMutator
*Location: `src/services/mutators/identity_mutator.py`*
**Responsibility**: Handles identity mutations (alias/member add/remove, identity update, identity merge).

### apply_within(action: str, item: Union[AddIdentityAliasItem, AddIdentityMemberItem, RemoveIdentityAliasItem, RemoveIdentityMemberItem, UpdateIdentityItem, MergeIdentityItem], conn: sqlite3.Connection) -> None
Routes the mutation to the correct internal handler based on item type.

### _add(item: Union[AddIdentityAliasItem, AddIdentityMemberItem], conn: sqlite3.Connection) -> None
Adds an alias or member to an identity.

### _remove(item: Union[RemoveIdentityAliasItem, RemoveIdentityMemberItem], conn: sqlite3.Connection) -> None
Removes an alias or member from an identity.

### _update(item: UpdateIdentityItem, conn: sqlite3.Connection) -> None
Updates identity type (person/group).

### _merge(item: MergeIdentityItem, conn: sqlite3.Connection) -> None
Merges one identity into another via `merge_orphan_into`.

---

## CasingService
*Location: `src/services/casing_service.py`*

### to_title_case(text: str) -> str
Converts text to Title Case (Every word capitalized, no exclusions).

### to_sentence_case(text: str) -> str
Converts text to Sentence Case (First letter capitalized, the rest lowercase).

---

---

---

## FilingService
*Location: `src/services/filing_service.py`*

### is_same_file(a: Path, b: Path) -> bool
Module-level. True when two paths point at the same physical file. Prefers `samefile()` (sees through case differences, symlinks, junctions, 8.3 short names); falls back to a `normcase`'d resolved compare when either path is missing. Used by the original-cleanup guards to refuse deleting a song's own file.

### evaluate_routing(song: Song) -> Path
Calculates the target relative path based on rules. Internally calls `_sanitize_for_filesystem()` which uses shared `strip_diacritics()` from utils/text.py (Phase 3.1).

### copy_to_library(song: Song, library_root: Path) -> Path
Copies physical file to library. Handles same-file bypass logic.

### write_id3_if_needed(song: Song, writer) -> list[dict]
Writes current DB state to the physical ID3 tags if they differ. Returns a list of warning dicts.

### delete_staging_file(song: Song, staging_dir: Path) -> list[dict]
Physically deletes the song's file if it lives inside the staging area. Returns warning dicts: a failed unlink (e.g. file locked by playback) becomes `{"song_id", "kind": "file_delete", "error", "path"}` instead of raising, because this runs after the DB commit.

### delete_physical_file(song: Song) -> list[dict]
Physically deletes the song's file wherever it lives. Same `file_delete` warning contract as `delete_staging_file`.

### copy_if_needed(src: Path, dst: Path) -> None
Copies file if destination doesn't exist or is different.

---

## MetadataService
*Location: `src/services/metadata_service.py`*

### extract_metadata(file_path: str) -> Dict[str, List[str]]
Extracts raw tags from audio files via Mutagen.

### compare_songs(db_song: Song, file_song: Song) -> dict
Compares two Song objects field by field.
Returns a diff dict: `{key: {"db": db_val, "file": file_val}, ...}`.
Empty dict means in sync. Keys align with frontend chip/scalar identifiers (media_name, year, bpm, isrc, notes, credit:{Role}, tag:{Cat}, publisher, album).

---

## MetadataWriter
*Location: `src/services/metadata_writer.py`*

**Responsibility**: Stateless service that writes a Song domain object back to physical ID3 tags. DB is always source of truth; ID3 is a "backup save".

### write_metadata(song: Song) -> None
Writes current Song state to the file at `song.source_path`.
- Skips non-.mp3 files silently. Raises `FileNotFoundError` if the file is missing.
- Opens existing ID3 or creates a new container — **preserves non-owned frames** (APIC, TXXX from other tools, etc.).
- Scalar fields (`media_name`, `year`, `bpm`, `isrc`) written via `field_to_tag` config map.
- Credits written by role via `role_to_tag` map (Performer→TPE1, Composer→TCOM, etc.); unmapped roles fall back to `TXXX:RoleName`.
- Tags written by category via `category_to_tag` map (Genre→TCON, Mood→TMOO, etc.); unmapped categories fall back to `TXXX:CategoryName`.
- Only first album is written (TALB, TRCK, TPOS, TPE2).
- Duplicate names within a role/category are deduplicated before writing.
- Saves as ID3v2.4 (`v2_version=4`), converting any v2.3 aliases via `update_to_v24()`.

---

## MetadataParser
*Location: `src/services/metadata_parser.py`*

### parse(raw_metadata: Dict[str, List[str]], file_path: str) -> Song
Translates raw tags into a Song object using the frame map.

---

## SearchService
*Location: `src/services/search_service.py`*

### get_search_url(song: Song, engine: str = "spotify") -> str
Builds a search URL.

---

## SpotifyService
*Location: `src/services/spotify_service.py`*

### parse_credits(raw_text: str, reference_title: str, known_roles: list[str]) -> SpotifyParseResult
Heuristic parser for Spotify credit blocks.
- **Role Expansion**: Automatically expands "Writer" into ["Composer", "Lyricist"].
- **Deduplication**: Ensures unique (Name, Role) pairs in the result.

---

## Tokenizer
*Location: `src/services/tokenizer.py`*

### tokenize_credits(text: str, separators: List[str]) -> List[dict]
Splits a raw credit string into alternating name/separator tokens.

### resolve_names(tokens: List[dict]) -> List[str]
Collapses tokens into resolved name strings.

---

## MetadataFramesReader
*Location: `src/services/metadata_frames_reader.py`*

### load_id3_frames(path: str = "json/id3_frames.json") -> ID3FrameMapping
The single source of truth for ID3 frame mapping.

### load_tag_categories(path: str = "json/id3_frames.json") -> List[str]
Returns the live registry of known user-defined tag categories from `id3_frames.json`.

---

## Logger
*Location: `src/services/logger.py`*

### debug(msg: str)
### info(msg: str)
### warning(msg: str)
### error(msg: str)
### critical(msg: str)

---

## Converter
*Location: `src/services/converter.py`*

### convert_to_mp3(src_path: Path) -> Path
Converts a WAV file to MP3 using FFmpeg.

---

## AudioRepair
*Location: `src/services/audio_repair.py`*

**Responsibility**: Repairs MP3s missing a valid Xing/Info header. Without that header a VBR file reports a wrong duration (mutagen/browsers estimate from the first frame's bitrate) and seeks incorrectly. Used by ingestion before hashing and by `tools/repair_xing_headers.py` for backfill.

### needs_xing_repair(file_path: str) -> bool
True when an MP3 has `BitrateMode.UNKNOWN` (no valid Xing/Info header). Non-MP3 or unreadable files return False.

### has_trailing_junk(file_path: str) -> bool
True when the audio region is far larger than the ffmpeg-decoded duration can account for at the 320 kbps ceiling — i.e. a truncated/corrupt source padded with junk. `repair_xing_header` refuses such files (re-muxing would fold the junk into the Xing byte_count and yield a header players reject).

### repair_xing_header(file_path: str) -> float
Re-muxes the MP3 with FFmpeg (`-map 0:a -map_metadata -1 -c copy -write_xing 1`) to add a Xing header without re-encoding, re-applies the original ID3 block byte-faithfully via mutagen (FFmpeg mangles multi-value frames), and atomically replaces the original. Returns the corrected duration. Raises RuntimeError on failure, leaving the original untouched.

---

## WaveformService
*Location: `src/services/waveform_service.py`*

**Responsibility**: Generates and caches normalized waveform peak data for songs (1000 RMS bars per song, normalized 0..1).

### get_or_build_peaks(song_id: int, audio_path: Path) -> List[float]
Returns 1000 normalized RMS peaks. Cache hit reads from `sqldb/waveform_cache/{song_id}.json`; miss invokes ffmpeg to decode the file as mono 8kHz s16le PCM, splits into 1000 chunks, computes RMS per chunk, normalizes against the loudest bar, and writes the cache.

### delete_cache(song_id: int) -> None
Best-effort removal of the cached waveform for a song. Silent if missing.

---

## DuplicateDetectionService
*Location: `src/services/duplicate_detection_service.py`*

**Responsibility**: Part 2A test harness for acoustic duplicate detection - read-only, no writes, no `MutationCoordinator` involvement. Temporary: the tuning harness for Part 2, expected to be removed or absorbed into Part 3 (see `docs/important/duplicate_detection.md`).

### find_duplicates(song_id: int, threshold: float = DUPLICATE_DETECTION_DEFAULT_THRESHOLD) -> Optional[dict]
Runs the song's stored fingerprint against every other computed fingerprint (`AudioFingerprintRepository.get_all_computed`) via `src/utils/audio_fingerprint_match.find_matches`, then resolves matched IDs to slim song info (`SongRepository.search_slim_by_ids`).
- Returns `None` if the song does not exist (router turns this into a 404).
- Returns `{"comparable": False, "matches": []}` if the song has no computed fingerprint - distinct from "comparable but zero matches" (the "not comparable is a third state" pin).
- Otherwise `{"comparable": True, "matches": [{"song_id", "score", "title", "artist", "path"}, ...]}`, best score first.
- `DUPLICATE_DETECTION_DEFAULT_THRESHOLD = 0.75` (`src/engine/config.py`) - deliberately loose per "nothing is ever auto-decided" (score only orders/surfaces, never acts).


---

## JazlerSyncService
*Location: `src/services/jazler_sync_service.py`*

**Responsibility**: Reconciles Gosling2's `JazlerLinks` mirror table against Jazler RadioStar's `snDatabase` via the isolated Phase 0 `JazlerConnector` (strictly `read_only=True`).

### resolve_db_path(target: JazlerTarget = "test", *, refresh_test_copy: bool = False) -> Path
Resolves the `.accdb` path for `"test"` (via `ensure_test_db`, copying live if missing without opening live) or `"live"`. Raises `FileNotFoundError` if unreachable and `ValueError` on unknown target.

### sync_links(target: JazlerTarget = "test", *, db_path: Optional[Path] = None, refresh_test_copy: bool = False) -> dict
Reads `snDatabase` read-only and reconciles `JazlerLinks` atomically. Preserves existing links by `JazlerID` so files renamed in Gosling2 stay linked for Phase 2 drift detection; matches unlinked active songs by `normalize_path_key(source_path) == normalize_path_key(jazler.local_path)`. Returns sync summary counts.
