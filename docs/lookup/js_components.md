# JS Components
*Location: `src/static/js/dashboard/components/`*

**Responsibility**: Reusable UI widgets, interactive modals, and shared DOM utility functions.

---

## Modals

### createModalLifecycle(overlayEl, { onOpen, onClose, onBeforeClose, overlayClickCheck })
*Location: `src/static/js/dashboard/components/modal_lifecycle.js`*
Factory that wires open/close lifecycle (overlay click, ESC key, callbacks) onto a modal overlay element. Returns a `{ open, close }` controller object.

### openEditModal(config, actionTarget)
*Location: `src/static/js/dashboard/components/edit_modal.js`*
Displays the modal with custom fields and callbacks.

### closeEditModal()
*Location: `src/static/js/dashboard/components/edit_modal.js`*
Hides the edit modal.

### openLinkModal(config)
*Location: `src/static/js/dashboard/components/link_modal.js`*
Displays the searchable link selector.

### closeLinkModal()
*Location: `src/static/js/dashboard/components/link_modal.js`*
Hides the link modal.

### showConfirm(message, options)
*Location: `src/static/js/dashboard/components/confirm_modal.js`*
Returns a Promise resolving to `true` on OK.

### openScrubberModal(songId, title, options)
*Location: `src/static/js/dashboard/components/scrubber_modal.js`*
Initializes playback and waveform for a song.

### closeScrubberModal()
*Location: `src/static/js/dashboard/components/scrubber_modal.js`*
Stops playback and hides modal. Refused while a removal request is in flight.

### beginScrubberRemoval(songId)
*Location: `src/static/js/dashboard/components/scrubber_modal.js`*
Called by `handleScrubberRemove` just before the removal request. Releases the audio stream (the server cannot delete a file it is still sending), locks navigation/close, and returns `{ fail(), succeed(label) }`, or `null` when the modal is not on that song or a removal is already under way. `fail()` restores playback where it was; `succeed(label)` freezes the modal as a tombstone (audio stays released, play/waveform disabled, tag editor replaced by `label`, Remove button hidden) until the user navigates or closes. The Remove button itself is a menu built from `REJECT_REASONS` plus "Just Delete"; its options are `data-action="scrubber-remove"` buttons, enabled once the song detail arrives.

### openSpotifyModal(songId, title)
*Location: `src/static/js/dashboard/components/spotify_modal.js`*
Displays the credit importer.

### closeSpotifyModal()
*Location: `src/static/js/dashboard/components/spotify_modal.js`*
Hides the spotify modal.

### openSplitterModal(config)
*Location: `src/static/js/dashboard/components/splitter_modal.js`*
Displays the name/credit splitting tool.

### closeSplitterModal()
*Location: `src/static/js/dashboard/components/splitter_modal.js`*
Hides the splitter modal.

### openDuplicateCheckModal(config)
*Location: `src/static/js/dashboard/components/duplicate_check_modal.js`*
Runs the acoustic duplicate scan for a song (Part 2A test harness) and renders the result. Read-only.

### closeDuplicateCheckModal()
*Location: `src/static/js/dashboard/components/duplicate_check_modal.js`*
Hides the duplicate-check modal.

### openFilenameParserModal(config)
*Location: `src/static/js/dashboard/components/filename_parser_modal.js`*
Displays the regex-based extractor.

### closeFilenameParserModal()
*Location: `src/static/js/dashboard/components/filename_parser_modal.js`*
Hides the filename parser modal.

### openSettingsModal(ctx)
*Location: `src/static/js/dashboard/components/settings_modal.js`*
Fetches `GET /api/v1/settings` (which includes `settings`, `schema`, and `warnings`), generates the form from the schema, wires Save. Save sends a changed-only patch via `POST /api/v1/settings`; 400 renders an in-modal warning, success closes + banner.

### closeSettingsModal()
*Location: `src/static/js/dashboard/components/settings_modal.js`*
Hides the settings modal.

### renderSettingsForm(container, settings, schema)
*Location: `src/static/js/dashboard/components/settings_modal.js`*
Generates the settings form from the JSON-schema object returned by `GET /api/v1/settings` (iterates `schema.properties`). Renders `bool` as checkbox, `path` as text input, `select` as select with options — all tagged `[data-key]`. No hardcoded field list; adding a setting requires no changes here.

### collectPatch(container, original)
*Location: `src/static/js/dashboard/components/settings_modal.js`*
Diffs current `[data-key]` control values against `original` and returns a changed-only patch dict (booleans for checkboxes, strings otherwise).

### renderWarnings(container, warnings)
*Location: `src/static/js/dashboard/components/settings_modal.js`*
Renders a warning banner from a `[{kind, error}]` array, or clears the container if empty.

### openRulesModal(ctx)
*Location: `src/static/js/dashboard/components/rules_modal.js`*
Filing rules editor (Gap #2 of settings/rules parity). Fetches `GET /api/v1/rules`, clones it into a local working-state object (`cloneWorkingState`), renders it, and holds all edits (genre chip add/remove, path text, reorder, add/remove rule, default rule) in that local state with zero network calls. Save posts the whole array once via `POST /api/v1/rules` (`toRulesPayload`); a 400 renders an in-modal warning without closing, success closes + banner. Explicit-save-only, same accidental-close risk as the settings modal (not fixed here, matches existing behavior).

### closeRulesModal()
*Location: `src/static/js/dashboard/components/rules_modal.js`*
Hides the rules modal.

### cloneWorkingState(rulesFile)
*Location: `src/static/js/dashboard/components/rules_modal.js`*
Deep-clones a fetched `RulesFile` (`routing_rules` + `default_rule`) into an independent working copy the modal mutates locally; a `null` `default_rule` becomes `""` for the text input.

### toRulesPayload(state)
*Location: `src/static/js/dashboard/components/rules_modal.js`*
Converts the working state back into the `RulesFile`-shaped POST body; a blank/whitespace-only `default_rule` becomes `null`.

### renderRulesForm(container, state)
*Location: `src/static/js/dashboard/components/rules_modal.js`*
Pure DOM builder, unit-tested. Renders one `.rule-row` per routing rule (genre chip list + path input + up/down/remove buttons, Up/Down disabled at the array bounds) plus the default-rule input, fully from `state` — no hardcoded rule count.

### renderWarnings(container, warnings)
*Location: `src/static/js/dashboard/components/rules_modal.js`*
Renders a warning banner from a `[{kind, error}]` array, or clears the container if empty.

### addRule(state)
*Location: `src/static/js/dashboard/components/rules_modal.js`*
Appends an empty rule (`{match_genres: [], target_path: ""}`).

### removeRule(state, ruleIndex)
*Location: `src/static/js/dashboard/components/rules_modal.js`*
Drops the rule at the given index.

### moveRule(state, ruleIndex, direction)
*Location: `src/static/js/dashboard/components/rules_modal.js`*
Reorders a rule by `direction` (-1 up, +1 down); a no-op past the array bounds.

### addGenre(state, ruleIndex, genre)
*Location: `src/static/js/dashboard/components/rules_modal.js`*
Trims and appends a genre to the rule's `match_genres`, case-insensitively deduped against existing entries; blank input is ignored.

### removeGenre(state, ruleIndex, genre)
*Location: `src/static/js/dashboard/components/rules_modal.js`*
Removes the exact genre string from the rule's `match_genres`.

### setPath(state, ruleIndex, path)
*Location: `src/static/js/dashboard/components/rules_modal.js`*
Replaces a single rule's `target_path`.

### setDefaultRule(state, path)
*Location: `src/static/js/dashboard/components/rules_modal.js`*
Replaces the working state's `default_rule` text.

---

## Widgets

### activateInlineEdit(target, config)
*Location: `src/static/js/dashboard/components/inline_editor.js`*
Replaces a text span with an input field and handles commit/revert.

### createChipInput(container, chips, options)
*Location: `src/static/js/dashboard/components/chip_input.js`*
Renders a collection of removable chips with an add-input.

### createAutocomplete({ inputEl, dropdownEl, onSearch, onSelect, renderItem, allowCreate, getCreateLabel, debounceMs, onEnterEmpty })
*Location: `src/static/js/dashboard/components/autocomplete.js`*
Shared dropdown behavior for inputs. Handles debouncing, keyboard navigation (arrows/enter), and custom rendering. Returns `{ destroy, setOptions }`.

### initToastSystem()
*Location: `src/static/js/dashboard/components/toast.js`*
Bootstraps the toast container.

### showToast(msg, type)
*Location: `src/static/js/dashboard/components/toast.js`*
Displays a temporary banner (info, success, error).

---

## Shared Utilities
*Location: `src/static/js/dashboard/components/utils.js`*

### renderSongList(songs, emptyMessage)
Renders a vertical list of song rows with standardized metadata layout.

### renderAlbumList(albums, emptyMessage)
Renders a vertical list of album cards with standardized metadata layout.


### renderEmptyState(container, message)
Renders a centered placeholder view.

### renderModuleToolbar(container, actions)
Renders a standardized toolbar with action buttons.

### isModalOpen()
Returns true if any major modal is currently visible.

### escapeHtml(str)
Standard HTML escaping utility.

### basename(path)
Extracts the filename from a full path.

### asArray(val)
Ensures a value is treated as an array.

### buildNavigateAttrs(mode, query)
Utility to build `data-action="navigate-search"` attributes.

### renderStatus(status)
Returns HTML for a processing status badge.

### textOrDash(val)
Returns value or a horizontal dash if empty.

### wasMousedownInside(event, element)
Helper for click-outside detection.
