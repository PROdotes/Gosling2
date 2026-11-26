# Album Disc Boxes, Missing-Track Slots, and Drag-and-Drop

Status: ACTIVE (2026-11-26). Phase 1 (visual disc boxes + gap placeholders) planned for now; Phase 2 (drag-and-drop reassignment) next.

## Problem

Editing track and disc numbers via raw number fields makes numbering errors hard to spot and tedious to fix. If track 7 is missing because a song was mislabeled as track 9, the user has to mentally scan the list to notice the gap and manually type new numbers on the wrong row.

## Vision

Group an album's track list into **disc boxes**, with numbered track slots inside each disc and visible **empty placeholder slots** wherever a track number is missing.

- **Phase 1 (visual layout + error spotting, now):**
  - Group tracks into boxed disc containers (`Disc 1`, `Disc 2`, etc.), with a `Disc 0` / unset container when `disc_number` is null so unset tracks are visibly distinct from real `Disc 1` tracks.
  - Inside each disc box, render empty placeholder slots for missing track numbers (1 through the highest track number in that disc) so gaps like a missing `#7` jump out immediately.
  - Keep unnumbered tracks (`track_number` is null) and `Disc 0` (unset `disc_number`) at the top (before `1`) so newly linked tracks are immediately visible without scrolling.
  - Flag duplicate track numbers in the same disc if two tracks collide on the same slot.
  - Keep existing inline editing working in the meantime.

- **Phase 2 (drag-and-drop, next):**
  - Drag a track row onto an empty placeholder slot (e.g., drag track `#9` into empty slot `#7`) to update its `track_number` (and `disc_number` if dropped into another disc box) via the normal mutator path.
  - Dragging onto an occupied slot: decide between swap vs. shift/insert when we build Phase 2.
  - Dragging into a new disc container (or "+ Add Disc" drop zone) to split multi-disc releases without typing numbers one by one.

## Notes

- Remember the thin-frontend rule: slot ordering/grouping is presentation over `AlbumTrackView` (`disc_number`, `track_number`), and any drag-and-drop write goes through `POST /api/v1/mutate` (`updateSongAlbumLink`).
- Once disc boxes are visible, per-row `Disc` inputs become redundant for normal reading and can stay quiet or be replaced by drag-between-discs in Phase 2.
- Expected track totals are currently inferred per disc as `max(linked_count, max_track_number)` (no DB migration needed). Detecting missing tracks *past* the highest numbered track on a disc (e.g. having 1..11 of a 12-track album) would require storing an explicit total-tracks count in SQLite later.
