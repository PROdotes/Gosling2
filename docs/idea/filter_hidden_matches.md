# Filter: "N hidden by filters" footer

Status: footer count BUILT 2026-11-19 (uncommitted at time of writing);
hover with the hidden songs (last section) is still an idea.

## Problem

A song tagged with two genres (rock and pop: Queen, Toto, half the 80s):

1. The DJ builds "80s, rock, not pop" to cut synth-pop out of the list.
2. Later they search "Africa" with that filter still on.
3. It is not there: it is also tagged pop, and the exclude wins.
4. They think it is missing or that Gosling lost it. Worst case they
   re-import it (duplicate) or report a bug.

The filter quietly eats search matches. The DJ needs to know "your filters
are on and they are hiding something".

## Agreed shape

- Only when there is search text AND filters are on. With filters alone,
  "4,812 hidden" means nothing: hiding most of the library is the point.
- A divider label as the last entry of the list: a thin line with
  `3 more hidden by your filters` centered in it, the number a step
  brighter. It must be where the DJ is already looking (a pinned footer at
  the bottom edge was rejected: a DJ who does not see the song does not look
  there either), and it must read as "end of results, more beyond", not as
  an error (an orange box shouted; a dashed box looked like an empty
  placeholder).
- Not clickable, no "which filter hid it" reasons. The line only says the
  filters are on and hiding matches; the DJ decides what to drop.
- "Hidden" = songs that plain search (same text, no filters) would show
  minus the ones actually shown. Count by set difference, not by
  subtracting totals: some filters (status "deleted") can show songs plain
  search hides, so subtraction could go wrong.

## Where it lives (decided)

- The server computes it, not the frontend (thin frontend; the desktop app
  needs the same number).
- The service that already asks the repo for the filtered list makes the
  second, text-only request. No new SQL: the existing filter query with only
  the search text is exactly "what plain search shows".
- The number rides along in the `/songs/filter` response (`{songs, hidden}`)
  instead of a separate endpoint: one round trip, no stale race, and the
  object shape makes later additions (below) a new key, not a reshape.
  Cost: every caller and API test that reads the response as a bare list
  changes.

## Later: hover with the hidden songs

Hovering the footer shows the hidden songs as `Artist - Title`. Cheap: the
text-only query already returns title and performers, so it is just picking
two fields from rows the server already has. Open: the cap (suggested 10,
then "+N more") so a short query like "a" does not dump hundreds of names.
