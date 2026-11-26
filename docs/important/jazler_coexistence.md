# Jazler Coexistence & Incremental Migration Plan

**Status:** Planning (target start: next week)  
**Pace:** Do not rush. Every phase that touches or mirrors live data carries real risk to 1,000+ songs and on-air playback. Advance one gate at a time.

---

## Core Architecture Split

Jazler will remain live on-air for the foreseeable future, so Gosling2 and Jazler must coexist cleanly without full two-way metadata sync:

1. **Gosling2 owns metadata cleanup and ID3 output:**
   - All rich metadata cleanup (credits, tags, albums, publishers, etc.) stays inside Gosling2.
   - Gosling2 writes clean ID3 tags to the MP3 files by default.
2. **Jazler sync app reads clean ID3s:**
   - Reference app: `C:\Users\glazb\PycharmProjects\jazler_database_editor` (HTML-based rewrite of the original Python tool).
   - Because Gosling2 produces clean ID3 tags on disk, the Jazler sync app can handle Jazler-side metadata updates itself without schema-mapping coupling between Gosling2 and Jazler.
3. **Gosling2's only Jazler responsibility:**
   - Know **if** a song is in Jazler.
   - Know **where** Jazler thinks the file is (`jazler_id` + `jazler_path`).
   - Surface when Gosling2 moves/renames a file so Jazler's path doesn't silently break, and surface songs/folders that aren't in Jazler yet.
4. **Isolation for eventual retirement:**
   - All Jazler-specific connector/lookup code borrowed from `jazler_database_editor` must live in a separate, self-contained module so it can be deleted cleanly with zero fallout when Jazler is eventually retired.

---

## Phased Rollout

### Phase 0: Self-Contained Jazler Connector Library
- **Goal:** Port everything Gosling2 will ever need from `C:\Users\glazb\PycharmProjects\jazler_database_editor` once into a standalone, removable package (e.g. `src/jazler/`) so we never have to reach back into the editor later.
- **Safety:**
  - **Read-only by default:** Connector defaults to `read_only=True`; any write call refuses unless explicitly opened with `read_only=False`.
  - **No inserts or deletes:** Only reads plus one gated `update_song_path` for Phase 3.
  - **Test DB isolation (mandatory):** Tests must **only ever open the test DB copy**, never the live DB. Same procedure as `jazler_database_editor`: if no test DB copy exists at the configured test path, copy the live DB to the test path (`shutil.copy2`) without opening or modifying the live file. Hard-guard that test path != live path, and copy to a temp file (`tmp_path`) before any write test.
- **Scope:**
  - `pyodbc` MS Access connection with Croatian encoding setup (`cp1250` / `utf-16le` / `utf-8`) and live-vs-test target config in `src/engine/config.py`.
  - Bidirectional `drive_map` path translation (`B:\...` <-> `Z:\...`) for matching and Phase 3 path updates.
  - Read operations: `list_songs()` (`AUID`, `fldFilename`, plus basic display fields), `get_song(auid)`, and category lookup maps (`snCat1`/`snCat2`/`snCat3`).
  - Gated write operation for Phase 3: `update_song_path(auid, new_jazler_path)` (`UPDATE [snDatabase] SET [fldFilename] = ? WHERE [AUID] = ?`).
  - Unit tests (mocked cursor, offline) + real `.accdb` integration tests strictly against the test copy.

### Phase 1: Read-Only Jazler Link & UI Visibility
- **Goal:** Gosling2 knows which songs are already in Jazler and under what ID, and immediately surfaces songs not in Jazler yet.
- **Safety:** Strictly **read-only** against Jazler's Microsoft DB (`read_only=True`). Zero writes to Jazler, zero file moves/renames.
- **Scope:**
  - Use the Phase 0 connector to match Gosling2's file list against Jazler's DB and store the link (`jazler_id`, `jazler_path`) in Gosling2.
  - Surface in the UI whether a song is in Jazler (and its Jazler ID) vs. unlinked.
  - Add a tri-state **In Jazler** library filter (yes / no / either, alongside `Live` / `Has Original` so it ANDs with status filters like `Done` + `In Jazler: No`) to surface "not in Jazler yet" songs directly in the song list.
  - Rely on the existing ID sort (`id-asc` = oldest first) and surface song age (days since the song entered Gosling2, computed server-side from `ChangeLog` insert time or a `CreatedAt` column on `MediaSources`).

### Phase 2: Rename / Move Drift Detection
- **Goal:** Never silently break on-air playback when Gosling2 renames or moves a file.
- **Scope:**
  - Compare `song.source_path` against stored `jazler_path`.
  - When a Jazler-linked file is moved or renamed (`source_path != jazler_path`), show a clear UI warning ("Jazler path broken / out of sync") showing old vs. new path.
  - Once Jazler is updated and re-verified, `jazler_path` matches `source_path` and the warning clears.

### Phase 3: Safe Jazler Path-Update Verification
- **Goal:** Verify whether Gosling2 (or the bridge) can safely update a changed path in Jazler live.
- **Known risk:** Previously observed a **lock/cache bug where Jazler DB changes reverted on restart**.
- **Mandatory test ladder (do not skip steps):**
  1. Test the write against an **offline copy** of the Jazler DB (Jazler closed).
  2. Take a **fresh backup of the live Jazler DB** before any live test.
  3. Run a **1-song live test**:
     - Apply the change.
     - Open and play that song in Jazler.
     - **Restart Jazler** and re-check the DB to confirm the change persisted and did not revert.
  - **Fallback if the test ladder fails:** Do not proceed with live writes. Put a **rename gate** (ask or queue) on Jazler-linked songs before any move/rename proceeds, and handle queued path updates via a Jazler-safe workflow.

### Phase 4: "Check Again" Re-scan Loop
- **Goal:** Adding brand-new songs into Jazler still happens inside Jazler itself (no direct DB inserts).
- **Scope:**
  - User adds unlinked songs (found via Phase 1's `In Jazler: No` filter) in Jazler normally.
  - User triggers **"Check again"** in Gosling2 to re-scan the Jazler DB and link the newly assigned Jazler IDs.

---

## Supporting Guardrails

- **Separate legacy import queue:** When slowly bringing old-DB songs into Gosling2 for cleanup, keep them isolated (separate status/bucket) so they never mix with the daily new-music review workflow.
- **Duplicate detection precondition:** See `docs/important/duplicate_detection.md` ("Jazler import - why this is a precondition, not a companion") before doing any mass legacy import.
