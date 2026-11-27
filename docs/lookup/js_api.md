# JS API
*Location: `src/static/js/dashboard/api.js`*

**Responsibility**: Centralized data fetching with AbortController support and standardized error handling.

---

## Configuration & Core

### fetchValidationRules()
Fetches server-side validation rules for tags, BPM, and other metadata.

### fetchAppConfig()
Fetches general application configuration.

### fetchSettings()
Fetches `{settings, schema, warnings}` (`GET /api/v1/settings`) — current values, the JSON schema the form renders from, and corrupt-file warnings.

### saveSettings(patch)
Persists a changed-only settings patch (`POST /api/v1/settings`); throws on a 400 (unknown key / bad value).

### fetchRules()
Fetches `{rules, warnings}` (`GET /api/v1/rules`) — the current ordered routing rule list + default_rule, plus corrupt-file warnings.

### saveRules(rulesFile)
Persists the whole ordered rule list (`POST /api/v1/rules`); throws on a 400 (empty `match_genres` / unknown `{token}`).

### resolveRuleForGenre(genre)
Fetches which rule (if any) a genre would match (`GET /api/v1/rules/resolve?genre=...`) — `{target_path, rule_index, source}`.

### mutate(command)
The single entry point for all database mutations.
- **Command structure**: `{ add: [], update: [], merge: [], remove: [], delete: [] }` (merge is used by `mergeIdentity`/`mergePublisher`/`mergeTag`).
- Processes the batch atomically on the server.
- Used internally by almost all mutation-specific helper functions (e.g. `patchSongScalars`, `addSongCredit`).

### abortAllSearches()
Aborts all ongoing search requests (songs, albums, artists, etc).

---

## Entity Search

### searchSongs(query, deep)
Fetches songs matching query. Supports `deep=true` for extensive discovery.

### searchAlbums(query)
Fetches albums matching query.

### searchArtists(query)
Fetches identities matching query.

### searchArtistNames(query, options)
Search ArtistNames for picker results. One row per name. Supports `{ excludeGroups }` option.

### searchPublishers(query)
Fetches publishers matching query.

### searchTags(query)
Fetches tags matching query.

---

## Entity Details

### getCatalogSong(id, options)
Fetches basic catalog song data.

### getDeletedSong(id, options)
Fetches the bare view of a soft-deleted song (`GET /api/v1/songs/{id}/deleted`) — no credits/albums/tags, those are hard-deleted at delete time.

### getMultiView(songIds)
POSTs `{song_ids}` to `POST /api/v1/songs/multi-view`; returns the collapsed virtual SongView (`mixed_fields` + per-entry `universal` flags) for the multi-edit editor.

### multiMutate(songIds, ops)
POSTs `{song_ids, ...ops}` to `POST /api/v1/songs/multi-mutate`; ops are single-song-shaped (`update` scalars, `add`/`remove` lists without song_id) and fan out server-side via the packer. Returns the coordinator's `{songs, warnings}`.

### getSongDetail(dbSong, options)
POSTs the caller's SongView to `POST /api/v1/metabolic/inspect-file`. Returns `{diff, raw_tags}` — diff is `{field_key: {db, file}}` (empty = in sync), raw_tags are unmapped ID3 frames. Result stored in `state.activeSongDiff` + `state.activeSongRawTags`.

### getSongWebSearch(id, engine)
Triggers a web search for song metadata.

### getAlbumDetail(id, options)
Fetches album details and track list.

### getArtistTree(id, options)
Fetches identity details including aliases and members.

### getArtistSongs(id, options)
Fetches all songs associated with an identity.

### getArtistAlbums(id, options)
Fetches all albums associated with an identity.

### getPublisherDetail(id, options)
Fetches publisher details.

### getPublisherSongs(id, options)
Fetches all songs associated with a publisher.

### getTagDetail(id, options)
Fetches tag details.

### getTagSongs(id, options)
Fetches all songs associated with a tag.

### getTagCategories()
Fetches list of unique tag categories.


---

## Mutations (Songs)

### patchSongScalars(songId, fields)
Updates scalar fields (BPM, Year, ISRC, etc).

### deleteSong(id)
Soft-deletes a song.

### rejectSong(id, reason)
Sets `notes` to `REJECTED: {reason}` and soft-deletes the song in one mutate call.

### changeRejectReason(id, reason)
Updates `notes` to a new `REJECTED: {reason}` on an already-deleted song — update only, no delete (the song is already soft-deleted).

### clearRejectReason(id)
Sets `notes` to null on an already-deleted song, turning a reject into a plain delete — update only, no delete.

### moveSongToLibrary(id)
Moves song from staging to organized library.

### syncSongId3(id)
Triggers ID3 tag sync from DB to physical file.

---

## Mutations (Identities)

### addIdentityAlias(identityId, displayName, nameId)
Adds a new display name to an identity.

### removeIdentityAlias(identityId, nameId)
Removes an alias.

### updateIdentityLegalName(identityId, legalName)
Updates the legal name of an identity.

### setIdentityType(identityId, type)
Sets identity type (person/group).

### addIdentityMember(groupId, memberId)
Adds a member to a group.

### removeIdentityMember(groupId, memberId)
Removes a member from a group.

### mergeIdentity(sourceNameId, targetNameId)
Merges one identity into another.

---

## Mutations (Publishers)

### updatePublisher(publisherId, name)
Renames a publisher.

### setPublisherParent(publisherId, parentId)
Sets/updates the parent publisher (hierarchy).

### deletePublisher(publisherId)
Deletes a publisher.

### bulkDeleteUnlinkedPublishers()
Deletes all publishers with no associated songs or albums.

### mergePublisher(sourceId, targetId)
Merges one publisher into another.

## Mutations (Tags)

### updateTag(tagId, name, category)
Updates tag name or category.

### deleteTag(tagId)
Deletes a tag.

### bulkDeleteUnlinkedTags()
Deletes all tags with no associated songs.

### mergeTag(sourceId, targetId)
Merges one tag into another.

---

## Mutations (Albums)

### updateAlbum(albumId, fields)
Updates album metadata (Title, Year, etc).

### deleteAlbum(albumId)
Deletes an album.

### bulkDeleteUnlinkedAlbums()
Deletes all albums with no associated songs.

### quickCreateAlbum(songId, title = null)
Quick-create an album from a song. Creates album with song's media_name, defaults disc=1, track=1, then syncs metadata atomically.

### syncAlbumFromSong(albumId, songId)
Triggers a metadata sync from a song to its parent album.

---

## Relationship Management (Links)

### addSongPublisher(songId, publisherName, publisherId)
Links a publisher to a song.

### removeSongPublisher(songId, publisherId)
Unlinks a publisher from a song.

### addSongCredit(songId, displayName, roleName, identityId)
Adds a credit (Artist/Role) to a song.

### removeSongCredit(songId, creditId)
Removes a song credit.

### updateCreditName(songId, nameId, displayName)
Updates the display name on a credit.

### addSongTag(songId, tagName, category, tagId)
Links a tag to a song.

### removeSongTag(songId, tagId)
Unlinks a tag from a song.

### setPrimarySongTag(songId, tagId)
Sets a tag as the primary (Main Genre/Language) for a song.

### addSongAlbum(songId, albumId, title, trackNumber, discNumber)
Links a song to an album.

### removeSongAlbum(songId, albumId)
Unlinks a song from an album.

### updateSongAlbumLink(songId, albumId, trackNumber, discNumber)
Updates track/disc position on an album link.

### setPrimarySongAlbum(songId, albumId)
Marks an album link as the primary album for a song (the one written to the single ID3 album frame).

### addAlbumCredit(albumId, displayName, roleName, identityId)
Adds a credit to an album.

### removeAlbumCredit(albumId, nameId)
Removes an album credit.

### addAlbumPublisher(albumId, publisherName, publisherId)
Links a publisher to an album.

### removeAlbumPublisher(albumId, publisherId)
Unlinks a publisher from an album.

---

## Ingest & Tools

### uploadFiles(files)
Uploads multiple files to the staging area.

### uploadFilesWithProgress(files, { onUploadProgress, onLine })
Uploads files via XHR (not fetch) to expose upload-direction progress. `onUploadProgress(loaded, total)` fires during upload; `onLine(obj)` fires for each NDJSON line in the response stream. Returns a Promise that resolves when the full response is consumed.

### checkIngestion(filePath)
Dry-run check for existing files or ghost records.

### getIngestStatus()
Fetches current status of the ingestion/conversion queue.

### resetIngestStatus()
Clears the ingestion status.

### resolveConflict(ghostId, stagedPath)
Resolves a file conflict by re-activating a ghost record.

### scanFolder(folderPath, recursive)
Scans a server-side folder for files to stage.

### getDownloadsFolder()
Fetches the default downloads path from server config.

### getAcceptedFormats()
Fetches list of supported file extensions.

### getPendingConvert()
Fetches list of files waiting for WAV-to-MP3 conversion.

### getStagingOrphans()
Fetches files in staging that are not in the DB.

### deleteStagingOrphan(filePath)
Deletes an orphan file from staging.

### cleanupOriginalFile(filePath)
Deletes the original source file after successful processing.

### deleteOriginalByPath(filePath)
Deletes the original source file by its absolute path.

### formatText(text, type)
Stateless text casing via `POST /api/v1/tools/format-text`. `type` is `"title"` or `"sentence"`. Returns `{ result }`.

### readNdjsonStream(response, onUpdate)
Helper to parse streaming NDJSON responses.

### parseSpotifyCredits(rawText, referenceTitle)
Parses raw Spotify credit text into structured data.

### importSpotifyCredits(songId, credits, publishers)
Imports parsed Spotify credits to a song.

### splitterTokenize(text, separators)
Tokenizes a string (e.g. filename) for the Splitter tool.

### splitterPreview(names, target)
Previews a name split operation.

### splitterConfirm(songId, tokens, target, classification, remove)
Executes a name split operation.

### previewFilenameParsing(filenames, pattern)
Previews metadata extraction from filenames.

### applyFilenameParsing(items, pattern)
Applies metadata extraction from filenames.

### findDuplicates(songId, threshold)
Read-only acoustic duplicate scan (Part 2A test harness). Calls `POST /api/v1/songs/{songId}/find-duplicates`, writes nothing.

---

## Entity Details (Roles & Frames)

### fetchRoles()
Fetches list of available credit roles (Performer, Composer, etc).

### fetchId3Frames()
Fetches list of supported ID3 frames for metadata mapping.

### isAbortError(error)
Helper to check if an error is a fetch AbortError.

---

## Filtering

### getFilterValues()
Fetches all unique values for sidebar filters (Genres, Years, etc).

### filterSongs(search, q)
Fetches songs matching the sidebar search. `search` is `FilterSidebarHandler.getState()`: `{ filters, exclude, allOf, live, hasOriginal }`. Resolves to `{ songs, hidden }` (or `ABORTED`).

---

## Mutations (Additional)

### deleteIdentity(identityId)
Deletes an identity record.

### bulkDeleteUnlinkedIdentities()
Deletes all identities with no associated songs, albums, or roles.

### revealSongFile(id)
Posts to `POST /api/v1/songs/{id}/reveal`. Opens the song's containing folder in Windows Explorer with the file selected. Returns `{ status, song_id }`.

---

## Audit

### getChangelog(limit)
Fetches audit log entries. Returns `{ batches: [...] }` where each batch contains `batch_id`, `batch_label`, `timestamp`, and `rows` (field changes).
Entries are ordered by most recent first. Supports pagination via `limit` query param.

### getAuditIntegrity()
Fetches `GET /api/v1/audit/integrity`. Returns `{ null_batch_count: N }`. Nonzero means a write bypassed `write_connection()` or the DB was edited manually.


### syncJazlerLinks({ target, refreshTestCopy })
Triggers `POST /api/v1/jazler/sync` to run a read-only Jazler link scan. Defaults to `target="test", refreshTestCopy=true` (copies the live Jazler `.accdb` locally via OS file copy without opening an ODBC lock on ONAIR).
