# JS Renderers
*Location: `src/static/js/dashboard/renderers/`*

**Responsibility**: HTML construction and UI injection for specific entity types and views.

---

## Shared Entity Rendering
*Location: `src/static/js/dashboard/renderers/entity_renderer.js`*

### renderEntityList(ctx, items, options)
Renders the entity list with common wrapper logic. Handles setState, results summary, list title, actions slot, and empty state.

### renderDetailLoading(ctx, entity, entityType, entityName, subtitle = "")
Renders the skeleton loader/header for an entity detail panel.

### renderDeleteSection(action, entityId, canDelete, reason = "")
Renders a standardized delete button section for the detail panel.

---

## Song Rendering
*Location: `src/static/js/dashboard/renderers/songs.js`*

### renderSongs(songs, selectedId)
Renders the list of song cards. Highlights the selected song.

### setActiveStatusFilters(statuses)
Mirrors the sidebar's active status filters into the songs renderer so patchSongRow can decide list membership without coupling to the sidebar.

### patchSongRow(ctx, fresh)
Surgically updates a single song row in the rendered list and the cached song object, without a full re-render. Returns true if the row was found.

### flushTombstones(ctx)
Sweeps tombstoned rows out of the list (collapse animation, then one re-render that re-finds the selection by id). Never sweeps a selected row. Fired when the pointer leaves the list, and by the listen modal's Up/Down navigation so a removed song disappears as soon as the modal steps off it.

### tombstoneRow(id)
Marks a song row as deleted: dims it, overlays a tombstone label, and wires a hover-to-sweep interaction. Used after reject/delete mutations.

---

## Song Editor V2
*Location: `src/static/js/dashboard/renderers/song_editor.js`*

High-density metadata editor for single songs or multi-selection.

### renderSongEditorV2(container, song)
Renders the full V2 editor grid for a single song.

### updateEditorJazlerStatus(song)
Surgically refreshes the Jazler link / path-drift status slot inside the open V2 song editor on non-structural edits (e.g. scalar saves that move the file on disk).

### renderSongEditorMultiSelect(container, songs)
Renders a specialized editor view for bulk editing common fields across multiple songs.

### renderSongEditorMulti(view, songIds, validationRules)
Renders the multi-edit editor: the collapsed virtual SongView through renderSongEditorV2 plus banner, mixed-scalar ghost placeholders, and partial-chip dimming. Tags `view._multiIds` so wireScalarInputs/wireChipInputs route saves through multiMutate; every save re-fetches the collapsed view and re-renders. A capture-phase guard still blocks actions with no multi path (`[data-action]`, splitters: album-card internals, primary stars, edit modals).

### renderSongEditorEmpty(container)
Renders the placeholder view when no song is selected.

### renderDeletedSongView(song)
Bare, read-only view for a soft-deleted song (`DeletedSongView` — no credits/albums/tags, hard-deleted at delete time). Shows a reject-reason toggle (`change-reject-reason` action, plus a separate neutral "Not rejected" button with `clear-reject-reason`, active when `is_rejected` is false). Selected state comes from the backend's `is_rejected`/`reject_reason`, never parsed from notes) instead of the full editor.

### renderActionSidebar(container, song)
Renders the vertical action column (Organization, Cleanup, etc).

### wireScalarInputs(container, song)
Attaches inline-edit triggers to all scalar fields (BPM, Year, ISRC).

### wireAlbumScalarInputs(song, refresh)
Attaches inline-edit triggers to scalar fields on album cards (track number, disc number, etc).

### wireChipInputs(container, song)
Attaches link-modal triggers to all relationship chips (Artists, Albums, Tags).


### wireDriftIndicators(container, song)
Initializes ID3 sync status indicators (LEDs).

### notifyMutateWarnings(result)
Inspects a mutate response for `warnings` and shows a toast if any filing or ID3 write warnings are present. Called after every chip add/remove and scalar save.

### captureUnfoldedChipFields()
Snapshots the set of chip field keys currently in expanded (unfolded) state so they can be restored after an editor rebuild.

---

## Album Rendering
*Location: `src/static/js/dashboard/renderers/albums.js`*

### renderAlbums(albums, selectedId)
Renders the list of album cards with sort, type filter, and missing-only controls.

### patchAlbumRow(ctx, fresh)
Surgically updates a single album row in the rendered list, the cached album arrays, and the unlinked-count action button after an in-editor edit without re-fetching. Returns true if the album was found.

### renderAlbumDetailComplete(container, album)
Renders and wires the Songs V2-style album editor (inline scalar inputs with title casing, inline Artist/Publisher chip inputs, album Type select, ordered track list with inline disc/track editing, primary star, add/unlink/sync track actions, and action sidebar).

### renderAlbumDetailLoading(container)
Renders the skeleton loader for album details.

---

## Artist Rendering
*Location: `src/static/js/dashboard/renderers/artists.js`*

### renderArtists(identities, selectedId)
Renders the artist list cards.

### renderArtistDetailComplete(container, identity)
Renders the artist profile view including aliases, members, and full repertoire.

### renderArtistDetailLoading(container)
Renders the skeleton loader for artist details.

---

## Publisher Rendering
*Location: `src/static/js/dashboard/renderers/publishers.js`*

### renderPublishers(publishers, selectedId)
Renders the list of publisher cards.

### renderPublisherDetailComplete(container, publisher)
Renders the publisher profile view with hierarchy and repertoire listing.

### renderPublisherDetailLoading(container)
Renders the skeleton loader for publisher details.

---

## Tag Rendering
*Location: `src/static/js/dashboard/renderers/tags.js`*

### renderTags(tags, selectedId)
Renders the list of tag cards with category badges.

### renderTagDetailComplete(container, tag)
Renders the detailed tag view with membership listing.

### renderTagDetailLoading(container)
Renders the skeleton loader for tag details.

---

## Ingest Rendering
*Location: `src/static/js/dashboard/renderers/ingestion.js`*

### renderIngestionPanel(container, history)
Renders the file staging workflow (drop-zone, path input, verification results).

### handleIngestDrop(items, allowedExtensions, callbacks)
Orchestrates the drag-and-drop ingestion pipeline.

### collectFilesFromItems(dataTransferItems)
Utility to recursively collect files from a drag-and-drop event.

### INGEST_RESULTS_LIST_ID
Constant — DOM id of the ingest results list (`"ingest-results"`).

### insertPendingCard(resultsId, filename, isWav)
Inserts a "pending" spinner card into the results list while a file is being ingested.

### resolvePendingCard(resultsId, result, path, stagedFilename)
Replaces the pending card with the final result card after ingestion completes.

### trackIngestResult(result, path, ctx)
Records an ingest result into `ctx` state (`ingestTasks` and `cachedIngestResults`).

---

## Audit Rendering
*Location: `src/static/js/dashboard/renderers/audit_log.js`*

### renderAuditLog(ctx)
Renders the complete audit log UI. Fetches changelog data via `getChangelog()`, groups entries by batch, and displays expandable batch panels with field-change details. Includes "Expand All", "Collapse All", and "Refresh" controls.
