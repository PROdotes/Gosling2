# JS Handlers
*Location: `src/static/js/dashboard/handlers/`*

**Responsibility**: Specialized handlers that offload user interaction logic from the main search orchestrator.

---

## SongActionsHandler
*Location: `src/static/js/dashboard/handlers/song_actions.js`*

Handles mutations, file operations, and metadata formatting for individual songs or selection stacks.

### handle(event)
The primary entry point for action dispatching based on `data-action`.

### syncAlbumWithSong(albumId, songId)
Syncs BPM, Year, Credits, and Publishers from a song to its parent album.

### updateSyncLed(songId)
Checks ID3 sync status and updates the UI indicator.

### handleDeleteSong(actionTarget)
Handles song deletion (sidebar: two-click confirm). Like every reject/delete control it ends in `_removeSong(id, { reason, deleteFile })`, the one removal path, made of `_requestRemoval` (the mutate call; a throw means nothing was removed) and `_afterRemoval` (everything after a removal that already happened): toast any `file_delete` warning ("file is still on disk"), offer the downloaded original after a reject, clear the editor, tombstone the row. `_askDeleteFile(actionTarget)` decides the "Also delete the file from disk?" prompt from the button's `data-processing-status` / `data-in-staging`.

### handleScrubberRemove(actionTarget)
A pick in the listen modal's Remove menu: a reject reason (`data-reason`) or plain delete (no reason). No second confirm. Calls `beginScrubberRemoval` first (locking the modal before the file question is asked), then `_requestRemoval`; only a failed request shows the "nothing was changed" toast (the banner is behind the modal) and restores playback. On success it freezes the modal, then runs `_afterRemoval`.

### handleRejectSong(actionTarget, event)
Handles song rejection.

### handleRejectReason(actionTarget)
Opens a reason picker for song rejection.

### handleRejectCancel(actionTarget)
Cancels an in-progress song rejection.

### handleChangeRejectReason(actionTarget)
Updates the reject reason on an already-deleted song's detail panel (`changeRejectReason` + re-fetch via `getDeletedSong` + `renderDeletedSongView`). Distinct from `handleRejectSong` — no delete happens here, the song is already dead.

### handleClearRejectReason(actionTarget)
Clears the reject reason on an already-deleted song's detail panel (`clearRejectReason` + re-fetch via `getDeletedSong` + `renderDeletedSongView`). Fired by the "Not rejected" button next to the reason toggle. Both reason handlers share `_applyDeletedSongReason`: locks the whole reason row while saving, and skips the re-render if a different song is now shown.

### handleToggleActive(actionTarget, event)
Toggles song active status.

### handleMarkReviewed(actionTarget)
Sets status to `REVIEWED`.

### handleUnreviewSong(actionTarget)
Sets status to `NEEDS_REVIEW`.

### handleMoveToLibrary(actionTarget)
Triggers organization task.

### handleSyncId3(actionTarget)
Triggers ID3 tag write.

### handleStartEditScalar(actionTarget)
Activates inline scalar editing.

### handleSetPrimaryTag(actionTarget)
Sets a tag as primary.

### handleSetPrimaryAlbum(actionTarget)
Sets an album as the song's primary album.

### handleRemoveTag(actionTarget)
Unlinks a tag.

### handleRemovePublisher(actionTarget)
Unlinks a publisher from a song.

### handleRemoveCredit(actionTarget)
Unlinks a credit.

### handleRemoveAlbum(actionTarget)
Unlinks an album.

### handleRevealFile(actionTarget)
Calls `revealSongFile` to open the song's containing folder in Explorer with the file selected.

### handleOpenScrubber(actionTarget)
Opens the audio playback scrubber.

### handleFormatCase(actionTarget)
Applies title/sentence casing.

### handleWebSearch(actionTarget)
Triggers a web search.

### handleWebSearchSetEngine(actionTarget)
Changes preferred search engine.

### handleConvertWav(actionTarget)
Triggers WAV-to-MP3 conversion.

### handleResolveConflict(actionTarget)
Handles ghost record resolution.

### handleCleanupOriginal(actionTarget)
Deletes source file in staging.

### handleOpenSplitterModal(actionTarget)
Opens name/credit splitter.

### handleOpenFilenameParserSingle(actionTarget)
Opens filename extractor.

### handleStartEditAlbumScalar(actionTarget)
Activates inline editing for album fields.

### handleStartEditAlbumLink(actionTarget)
Activates inline editing for track/disc number.

### handleSyncAlbumFromSong(actionTarget)
Explicit action trigger to sync metadata from a sibling song to the album.

### handleRemoveAlbumCredit(actionTarget)
Unlinks a credit from an album.

### handleRemoveAlbumPublisher(actionTarget)
Unlinks a publisher from an album.

### handleChangeAlbumType(actionTarget)
Updates an album's release type (CD, Vinyl, Digital).

### handleOpenSpotifyModal(actionTarget)
Opens the Spotify credit importer.

### handleOpenDuplicateCheckModal(actionTarget)
Opens the duplicate-check modal (Part 2A test harness) and runs the scan for the song.

### handleQuickCreateAlbum(actionTarget)
Quickly creates an album from a song and links it.

### handleCloseEditModal(actionTarget)
Closes the EditModal.

### handleCloseLinkModal(actionTarget)
Closes the LinkModal.

### handleCloseScrubberModal(actionTarget)
Closes the ScrubberModal.

### handleCloseSpotifyModal(actionTarget)
Closes the SpotifyModal.

### handleCloseDuplicateCheckModal(actionTarget)
Closes the duplicate-check modal.

### handleCloseSplitterModal(actionTarget)
Closes the SplitterModal.

### handleCloseFilenameParserModal(actionTarget)
Closes the FilenameParserModal.

---

## NavigationHandler
*Location: `src/static/js/dashboard/handlers/navigation.js`*

### handle(event, songActions)
Entry point for global navigation actions.

### handleSwitchMode(actionTarget)
Changes active view.

### handleRefreshResults(actionTarget)
Full cache reset and refresh.

### handleSelectResult(actionTarget, event)
Selection tracking.

### handleNavigateSearch(actionTarget)
Deep search navigation.

### handleOpenEditModal(actionTarget)
Opens entity edit modal.

### handleOpenLinkModal(actionTarget)
Opens relationship link modal.

### setupKeyboardHandler(songActions)
Global hotkeys.

### handleDeleteTag(actionTarget)
Tag deletion.

### handleBulkDeleteUnlinkedTags()
Bulk tag cleanup.

### handleDeleteAlbum(actionTarget)
Album deletion.

### handleBulkDeleteUnlinkedAlbums()
Bulk album cleanup.

### handleDeletePublisher(actionTarget)
Publisher deletion.

### handleBulkDeleteUnlinkedPublishers()
Bulk publisher cleanup.

### handleDeleteIdentity(actionTarget)
Identity deletion.

### handleBulkDeleteUnlinkedIdentities()
Bulk identity cleanup.

---

## FilterSidebarHandler
*Location: `src/static/js/dashboard/handlers/filter_sidebar.js`*

### setupListeners()
Attaches UI listeners.

### getState()
Returns the search for `filterSongs`: `{ filters, exclude, allOf, live, hasOriginal }`. `allOf` holds section keys set to "all of" that have 2+ included values; locked sections (from `locked_modes`) are never sent.

### load()
Fetches counts and values.

### render()
Sidebar injection.

### show()
Expands sidebar.

### hide()
Collapses sidebar.

### toggle()
Toggles sidebar state.

### _includeValue / _excludeValue / _clearValue(key, value, cat)
Updates filter selection. A row click includes or clears, the hover "not" target excludes, a chip click clears. Library values map to true / false / null.

### applyFilters()
Triggers filtered search.

### reapply()
Re-triggers current filters after a tab switch.

### clearAll()
Resets filters.

### hasActiveFilters()
Status check.

### setSearchText(text)
Inline sidebar search for values.

### saveFilterState()
Persistence in localStorage `gosling_filter_state`: included, excluded, library, last-used any of / all of per section, sidebar visibility. Older saved state (global mode, liveOnly) is read once and its mode ignored.

### loadSavedFilterState()
Retrieval.

---

## WebSearchHandler
*Location: `src/static/js/dashboard/handlers/web_search.js`*

### setupListeners()
Attaches interaction listeners.

### handleClick(event)
Handles engine selection.

### showOneTimeEnginePicker(target)
Displays engine selector popup.

### handlePointerDown(event)
Tracking for click-outside detection.

### handlePointerUp(event)
Tracking for click-outside detection.
