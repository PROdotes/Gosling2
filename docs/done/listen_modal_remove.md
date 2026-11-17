# Remove (reject/delete) from the listen modal

Status: BUILT AND COMMITTED 2026-11-10 (a10c3c8 backend warning, 58d4047 shared removal
path, then the modal commit). The user read the diff and saw the menu open, but has NOT yet
done a real removal through the modal. Open decisions are listed under the Opus review.
Update the "State" section whenever it changes.

"Listen modal" = the scrubber modal (`components/scrubber_modal.js`, markup in
`templates/dashboard.html` `#scrubber-modal`, opened by `orchestrateScrubber` in
`orchestrator.js` from the sidebar Play button). Play is only rendered by
`renderActionSidebar`, so the modal only ever runs over the Songs list.

## Why

The user and their boss both asked why the listen modal has no reject/delete. The use is an
audition run: listen, tag, kill the bad ones, without closing the modal per song.

## Decisions (grilled with the user 2026-11-10)

1. After a removal the modal STAYS on the dead song until the user navigates. No auto-advance,
   no close. Same rule as a selected tombstoned row in the list: nothing is pulled out from
   under the user.
2. Dead state is a frozen tombstone: artist and title stay, audio stops, waveform dims, play
   and seek are disabled, the tag editor is replaced by a label.
3. Stepping off a dead song with Up/Down sweeps it from the list (call the existing tombstone
   flush in `renderers/songs.js`). So a dead song can never be navigated back onto and no
   skip logic is needed. The sweep already re-finds the selection by id. Safe because the
   pointer is on the overlay, not the list.
4. One "Remove Song" button in the modal's TITLE BAR, left of the close X, styled like the
   sidebar buttons. It opens a menu with four choices: Bad Song / Duplicate / AI Generated /
   Just Delete. The menu is anchored to the modal box and flies out to its RIGHT, outside the
   box, so it covers nothing and nothing shifts.
   Tried and rejected by the user on sight ("looks bad"): the button in the transport row with
   the menu dropping down over the tags. Other rejected alternatives: a footer row under the
   tags (tag dropdown would cover the buttons, and the chip row wrapping would move them under
   the cursor); the button on the TAGS heading line; an always-on side rail.
5. No "Confirm Delete?" second click in the modal: opening the popout and picking is the
   confirmation. The user said "no reason to have double popups".
6. Mouse only. No keyboard shortcuts for now.
7. File behaviour identical to the sidebar: the reasons never ask about files; Just Delete
   shows "Also delete the file from disk?" only when `processing_status === 0` and the song is
   not in staging (reuse `_askDeleteFile`, which reads `data-processing-status` and
   `data-in-staging` off the clicked button); the "Downloaded file still on disk" toast
   appears after a reject as today.
8. Failures are toasts (they render above modals; the page banner sits behind the overlay).
   Removal failed outright: modal stays live, toast "Could not remove the song. Nothing was
   changed, try again." No backend text. Removal succeeded but the file is left on disk: the
   shared path already toasts it.
9. The sidebar keeps its two separate buttons.

The whole layout is PROVISIONAL: the user said they have to see and use it before judging,
and may want one-click reasons instead. Build it so that is a small change.

Assumed defaults, shown to the user, not objected to:

- Popout closes on Esc, outside click, or Up/Down. No timer. Esc with the popout open closes
  only the popout, not the modal.
- Tombstone label: "Rejected: Bad Song" (etc.) or "Deleted".
- The Remove button is hidden on a dead song.
- The editor panel behind the modal empties on removal, as after a sidebar reject.
- Last or only song: the modal stays on the tombstone until closed.

## The file-lock problem (found mid-session, drives unit 1 and part of unit 2)

The modal removes a song while its file is being streamed to the player. Windows refuses to
delete an open file. The unlink runs after the DB commit, so before unit 1 it failed the
request while the song was already deleted.

- Unit 1 (backend): a failed unlink is now a `file_delete` warning in a 200.
- Unit 2 (frontend) must also release the audio stream BEFORE sending the removal
  (`audio.pause()`, drop `src`, `load()`), and reload it if the removal fails. This makes the
  lock unlikely, not impossible: the server closes its handle asynchronously.

NOT VERIFIED: how long the server really holds the file open during playback. Expected to be
short for an mp3 and long for a large WAV. Never reproduced against the real server.

## State

### Unit 1: shared removal path + file_delete warning. COMMITTED

- `src/services/filing_service.py`: `delete_staging_file` / `delete_physical_file` return
  warning dicts via `_unlink_song_file` (`{"song_id", "kind": "file_delete", "error", "path"}`).
- `src/services/mutation_coordinator.py`: collects those into `warnings`.
- `tests/test_api/test_mutation_coordinator.py`:
  `test_locked_file_becomes_warning_and_delete_still_commits` (real open handle, Windows only).
- `src/static/js/dashboard/handlers/song_actions.js`: `_removeSong(id, {reason, deleteFile})`
  is the one removal path (mutate, warnings, original-cleanup toast, clear editor, tombstone
  row). `_askDeleteFile(actionTarget)` and `_notifyRemovalWarnings(result)` extracted.
  `handleDeleteSong` and `handleRejectReason` call it and keep their own error presentation.
- `docs/lookup/services.md` updated.

Checked: API + service suites pass, ruff/black clean, sidebar strip and delete-arm verified in
headless Edge. NOT checked: a real removal through the new path (would delete a live song).

### Unit 2: the modal. COMMITTED

- `constants.js`: `REJECT_REASONS` (`[{value, label}]`), now the single source for the sidebar
  strip, the modal menu, and the deleted-song reason toggle.
- `templates/dashboard.html`: `#scrubber-remove-btn` + `#scrubber-remove-menu` in the
  modal header (the menu is a child of `.link-modal`, so clicks in it still count as inside
  the modal); `#scrubber-tags-section` id.
- `components/scrubber_modal.js`: builds the menu (options are `data-action="scrubber-remove"`
  buttons); the button is disabled until the song detail arrives; exports
  `beginScrubberRemoval(songId)` -> `{fail, succeed(label)}` or `null`. It releases the audio
  stream, and locks Up/Down and close while the request is in flight (so the outcome always
  lands on the song it was sent for, and a second click cannot send a second request).
  `succeed` freezes the modal (`.scrubber-window--dead`), holding the tag area's height so the
  modal does not jump. Escape closes only the menu (capture-phase listener).
- `handlers/song_actions.js`: `handleScrubberRemove` (wraps `_removeSong`).
- `orchestrator.js`: the tag-editor callback also returns `removal: {processingStatus,
  inStaging}`; `onNavigate` calls `flushTombstones(ctx)` after moving the selection.
- `renderers/songs.js`: `flushTombstones` exported.
- `css/dashboard/modals.css`: remove button, menu, dead state.
- `tests/js/unit/scrubber_remove.test.js` (14 tests); lookup docs updated.

Checked: vitest passes (except the unrelated duplicate-check failure below); headless Edge at
1600 and 1366 wide with `POST /api/v1/mutate` intercepted and answered locally, covering menu,
Escape, failure toast + playback restored, success tombstone, file-left-on-disk toast, sweep
on Down, no return on Up, Just Delete + the file dialog. The modal's box did not move at any
step.

NOT checked: a real removal against the server (interception means the backend never ran in
the browser check; the backend half is covered only by the pytest lock test). The user has not
tried it by hand yet.

Open points to raise with the user after they try it:

- The title-bar placement puts a destructive button beside the close X (the user chose it
  knowing that). Second layout attempt; the user has not yet said whether it looks right.
- The menu needs about 120px of free space to the right of the modal; fine at 1366 and 1600.

### Opus review of the diff, 2026-11-10

Fixed the same day (tests + headless flow re-run, all pass):

- The modal is now locked BEFORE the "Also delete the file from disk?" dialog opens
  (`handleScrubberRemove` calls `beginScrubberRemoval` first). Before, Escape during the dialog
  closed the modal and the user's answer went nowhere.
- Only a failed REQUEST reaches `fail()`. `_removeSong` is split into `_requestRemoval` and
  `_afterRemoval`; the modal calls `succeed` right after the request and guards the follow-up,
  so a UI hiccup can no longer be reported as "Nothing was changed".
- `fail()`'s reload listener ignores a song the user has since navigated away from (it used to
  seek and start the next song).
- `_unlink_song_file` no longer calls `exists()` outside the `try` (could raise on the network
  drive after commit).
- An unknown `data-reason` no longer falls through to a plain delete.

NOT fixed, need the user's decision:

1. Up/Down in the modal sweeps EVERY tombstoned row, including songs that left the active
   status filter because they were just tagged in the modal. So after tagging a song and
   pressing Down, Up cannot return to it. Options: sweep only removed songs on modal
   navigation (separate id set or an `only` filter on `flushTombstones`), or accept.
2. `delete_file=True` + locked file: `SourcePath` is already NULL, so the library file becomes
   an orphan nothing tracks; the only trace is an 8-second toast showing the file name.
   Options: sticky toast with full path, or only clear `SourcePath` once the unlink succeeded.
   The lock test does not pin `SourcePath` for this case.
3. A removal request that never settles locks the modal until page reload (no timeout on
   `fetchJson`).
4. Waveform building may also hold the file open; Remove is enabled as soon as the detail
   arrives, not when the waveform does. Unverified.
5. Cancel / backdrop on the file dialog still deletes the song and keeps the file (same as the
   sidebar, but there a "Confirm Delete?" step comes first). Relabel "Keep File" / "Delete
   File", or make Cancel abort?
6. The tag editor stays usable while a removal is in flight.

Where the user left these on 2026-11-10 (they were tired; do not re-litigate, pick up here):

- 1: BANKED, the user wants to think about it. It is not specific to "missing data": it
  happens under any status filter that a tag edit pushes the song out of.
- 2: parked, not explained in detail yet. Explain it plainly before asking for a decision.
- 3: the user agrees accidents should be guarded against and floated an "undo toast that
  stays up a while". Real undo is the parked ChangeLog undo work (`docs/important/changelog_undo.md`):
  removal hard-deletes the song's links and may delete the file, so it cannot be faked cheaply.
  Cheap fix offered: relabel the dialog buttons "Keep File" / "Delete File". DECLINED: the
  user said leave it as is for now, and that undo should be built one day anyway ("it's why
  we have the audit"). Do not relabel unless asked.
- 4: the user sees it as the app-wide "everything awaits" problem, not this feature's.
- 5: agreed rare, "should be looked at", nothing done.

Test gaps the review named: no tests for `handleScrubberRemove`, `_requestRemoval`,
`_afterRemoval`, `_notifyRemovalWarnings`, the navigation-triggered sweep, or the stale
reload listener.

## Later, not now

- The user expects the reject reasons to move into a JSON file or the DB eventually, so
  users can add their own (said 2026-11-10 while reading the diff). Not wanted yet. Today
  they are `REJECT_REASONS` in `constants.js`, the only frontend copy, so the swap is one
  place there; how the backend validates or parses the stored reason was not checked.

## Known unrelated issues seen this session (not touched)

- `tests/js/unit/duplicate_check_modal.test.js` fails: expects "no fingerprint", the modal now
  says "This song hasn't been analyzed for a...". Looks like the 2026-10-12 relabel commit.
- Rejecting a song already filed in the library leaves its library file on disk with no
  prompt. The user said keep as is.
