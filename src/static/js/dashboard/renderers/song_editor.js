/**
 * Song Editor V2 — form renderer + scalar interactivity.
 * Renders into #editor-panel .editor-scroll from getCatalogSong data.
 */

import {
    ABORTED,
    addAlbumCredit,
    addAlbumPublisher,
    addSongAlbum,
    addSongCredit,
    addSongPublisher,
    addSongTag,
    getCatalogSong,
    getMultiView,
    multiMutate,
    patchSongScalars,
    quickCreateAlbum,
    removeAlbumCredit,
    removeAlbumPublisher,
    removeSongAlbum,
    removeSongCredit,
    removeSongPublisher,
    removeSongTag,
    searchAlbums,
    searchArtists,
    searchArtistNames,
    searchPublishers,
    searchTags,
    updateAlbum,
    updateSongAlbumLink,
} from "../api.js";
import { createChipInput } from "../components/chip_input.js";
import { showToast } from "../components/toast.js";
import { ALBUM_TYPES, PROCESSING_STATUS, REJECT_REASONS } from "../constants.js";
import { parseTagInput } from "../utils/tag_input.js";
import { escapeHtml } from "../components/utils.js";

// Per the filing warnings contract: mutate responses are 200 even when the
// post-commit ID3/file pass failed; surface those warnings to the user.
export function notifyMutateWarnings(result) {
    if (result?.warnings?.length) {
        const msg = result.warnings.map((w) => w.error || w.kind).join("; ");
        showToast(`Saved, but file operation failed: ${msg}`, "warning", 5000);
    }
}

function renderChips(items, emptyLabel) {
    if (!items || items.length === 0) {
        return `<span class="editor-chip miss">${escapeHtml(emptyLabel)}</span>`;
    }
    return items
        .map((item) => `<span class="editor-chip">${escapeHtml(item)}</span>`)
        .join("");
}

function renderScalarField(
    label,
    value,
    inputId,
    type = "text",
    extraButtons = "",
    required = true,
) {
    const missing = required && (value == null || value === "");
    return `
<div class="editor-field${missing ? " missing" : ""}">
  <label class="editor-label" for="${inputId}">${escapeHtml(label)}</label>
  <div class="editor-input-row">
    <input class="editor-input" id="${inputId}" type="${type}"
      value="${escapeHtml(value ?? "")}" readonly>${extraButtons}
  </div>
</div>`;
}

function renderCaseButtons(songId, field) {
    return `<button class="editor-case-btn" data-action="format-case" data-entity-type="song" data-entity-id="${songId}" data-field="${field}" data-type="title" title="Title Case" type="button">T</button><button class="editor-case-btn" data-action="format-case" data-entity-type="song" data-entity-id="${songId}" data-field="${field}" data-type="sentence" title="Sentence case" type="button">S</button>`;
}

function renderChipField(
    label,
    chips,
    emptyLabel,
    canMiss = true,
    fieldKey = null,
) {
    const missing = canMiss && (!chips || chips.length === 0);
    const dataAttr = fieldKey ? ` data-chip-field="${fieldKey}"` : "";
    return `
<div class="editor-field${missing ? " missing" : ""}"${dataAttr}>
  <label class="editor-label">${escapeHtml(label)}</label>
  <div class="editor-chip-row">${renderChips(chips, emptyLabel)}</div>
</div>`;
}

const SCALAR_FIELDS = [
    { inputId: "ef-title", field: "media_name", numeric: false },
    { inputId: "ef-year", field: "year", numeric: true },
    { inputId: "ef-bpm", field: "bpm", numeric: true },
    { inputId: "ef-isrc", field: "isrc", numeric: false },
    { inputId: "ef-notes", field: "notes", numeric: false },
];

function renderAlbumSubCards(albums, songId) {
    if (!albums || !albums.length) return "";
    return albums
        .map((album) => {
            const title = album.album_title || album.display_title || "Unknown Album";
            const albumId = album.album_id || album.id;
            const typeOptions = ALBUM_TYPES.map(
                (t) =>
                    `<option value="${t}" ${album.album_type === t ? "selected" : ""}>${t}</option>`,
            ).join("");

            // A "Single" linked to more than one song is suspicious (likely a
            // silent get-or-create merge); flag the count so it draws the eye.
            const songCount = album.song_count ?? null;
            const countSuspicious =
                album.album_type === "Single" && songCount !== null && songCount > 1;

            return `
<div class="album-sub-card" data-album-id="${albumId}">
  <div class="album-sub-title-row">
    <button class="album-sub-star${album.is_primary ? " is-primary" : ""}" data-action="set-primary-album" data-song-id="${songId}" data-album-id="${albumId}" title="${album.is_primary ? "Primary album" : "Set as primary album"}" type="button">&#9733;</button>
    <div class="album-title-input-wrap">
      <div class="editor-input-row">
        <input class="editor-input" data-album-scalar="title" data-album-id="${albumId}" data-song-id="${songId}" type="text" value="${escapeHtml(title)}" readonly>
        <button class="editor-case-btn" data-action="format-case" data-entity-type="album" data-entity-id="${albumId}" data-song-id="${songId}" data-field="title" data-type="sentence" title="Sentence case" type="button">S</button>
        <button class="editor-case-btn" data-action="format-case" data-entity-type="album" data-entity-id="${albumId}" data-song-id="${songId}" data-field="title" data-type="title" title="Title case" type="button">T</button>
      </div>
    </div>
    <button class="album-sub-sync-btn" data-action="sync-album-from-song" data-album-id="${albumId}" data-song-id="${songId}" title="Copy this song's details to the album" type="button">&#8595;</button>
    <button class="album-sub-remove" data-action="remove-album" data-song-id="${songId}" data-album-id="${albumId}" title="Unlink album" type="button">&#10005;</button>
  </div>

  <div class="editor-field">
    <label class="editor-label">Artist</label>
    <div class="album-sub-chips" data-album-chips="artist" data-album-id="${albumId}"></div>
  </div>

  <div class="editor-field">
    <label class="editor-label">Publisher</label>
    <div class="album-sub-chips" data-album-chips="publisher" data-album-id="${albumId}"></div>
  </div>

  <div class="album-sub-meta-row">
    <div class="editor-field album-meta-type">
      <label class="editor-label">Type</label>
      <select class="editor-input" data-action="change-album-type" data-album-id="${albumId}" data-song-id="${songId}">${typeOptions}</select>
    </div>
    <div class="editor-field album-meta-year">
      <label class="editor-label">Year</label>
      <input class="editor-input" data-album-scalar="release_year" data-album-id="${albumId}" data-song-id="${songId}" type="number" value="${album.release_year ?? ""}" readonly>
    </div>
    <div class="editor-field album-meta-disc">
      <label class="editor-label">Disc</label>
      <input class="editor-input" data-album-link="disc_number" data-album-id="${albumId}" data-song-id="${songId}" type="number" value="${album.disc_number ?? ""}" readonly>
    </div>
    <div class="editor-field album-meta-track">
      <label class="editor-label">Track</label>
      <div class="album-track-of">
        <input class="editor-input" data-album-link="track_number" data-album-id="${albumId}" data-song-id="${songId}" type="number" value="${album.track_number ?? ""}" readonly>
        <span class="album-track-sep">/</span>
        <span class="album-track-total${countSuspicious ? " is-suspicious" : ""}" title="${countSuspicious ? "Single linked to multiple songs - possible duplicate album" : "Songs on this album"}">${songCount ?? "?"}</span>
      </div>
    </div>
  </div>
</div>`;
        })
        .join("");
}

function updateAlbumSubSection(freshSong, refreshCallback) {
    const el = document.querySelector(
        `[data-album-sub-song="${freshSong.id}"]`,
    );
    if (el) {
        // Preserve the on-screen card order across in-place updates so toggling
        // primary doesn't reorder cards under the cursor. The server returns
        // albums primary-first (used on full load); here we freeze the existing
        // order and append any newly-added albums at the end.
        const domOrder = Array.from(
            el.querySelectorAll(".album-sub-card"),
        ).map((c) => c.dataset.albumId);
        const ordered = [...(freshSong.albums || [])].sort((a, b) => {
            const ai = domOrder.indexOf(String(a.album_id ?? a.id));
            const bi = domOrder.indexOf(String(b.album_id ?? b.id));
            return (
                (ai === -1 ? Infinity : ai) - (bi === -1 ? Infinity : bi)
            );
        });
        el.innerHTML = renderAlbumSubCards(ordered, freshSong.id);
        wireAlbumSubChips(freshSong, refreshCallback);
        wireAlbumScalarInputs(freshSong, refreshCallback);
    }
    // Sync missing state on the field
    const field = document.querySelector(`[data-chip-field="album"]`);
    if (field)
        field.classList.toggle(
            "missing",
            (freshSong.albums || []).length === 0,
        );
}

function wireAlbumScalarInput(input, onCommit, refresh) {
    input.removeAttribute("readonly");

    const errorEl = document.createElement("div");
    errorEl.className = "editor-input-error";
    const inputRow = input.closest(".editor-input-row");
    (inputRow ?? input).after(errorEl);

    let saving = false;

    function showError(msg) {
        input.classList.add("editor-input--error");
        errorEl.textContent = msg;
    }

    function clearError() {
        input.classList.remove("editor-input--error");
        errorEl.textContent = "";
    }

    function revert() {
        input.value = input.defaultValue;
        clearError();
    }

    async function commit() {
        if (saving) return;
        const raw = input.value.trim();
        clearError();
        if (raw === input.defaultValue) return;

        const isNumeric = input.type === "number";
        const payload = raw === "" ? null : isNumeric ? Number(raw) : raw;

        saving = true;
        input.blur();
        input.disabled = true;
        try {
            await onCommit(payload);
            input.defaultValue = raw;
            await refresh();
        } catch (err) {
            input.value = input.defaultValue;
            showError(`Save failed: ${err.message}`);
        } finally {
            input.disabled = false;
            saving = false;
        }
    }

    input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && input.tagName !== "TEXTAREA") {
            e.preventDefault();
            e.stopPropagation();
            commit();
            input.blur();
        }
        if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            revert();
            input.blur();
        }
    });

    input.addEventListener("blur", () => {
        if (errorEl.textContent) {
            revert();
            return;
        }
        commit();
    });

    input.addEventListener("commit-scalar", () => {
        commit();
    });
}

export function wireAlbumScalarInputs(song, refresh) {
    const card = document.querySelector(`[data-album-sub-song="${song.id}"]`);
    if (!card) return;

    card.querySelectorAll("[data-album-scalar]").forEach((input) => {
        const { albumScalar: field, albumId } = input.dataset;
        wireAlbumScalarInput(input, (val) => updateAlbum(albumId, { [field]: val }), refresh);
    });

    card.querySelectorAll("[data-album-link]").forEach((input) => {
        const { albumLink: field, albumId, songId } = input.dataset;
        const onCommit = (val) => updateSongAlbumLink(
            songId, albumId,
            field === "track_number" ? val : undefined,
            field === "disc_number" ? val : undefined,
        );
        wireAlbumScalarInput(input, onCommit, refresh);
    });
}

function wireAlbumSubChips(song, refresh) {
    const containers = document.querySelectorAll(
        `[data-album-id][data-album-chips]`,
    );
    containers.forEach((container) => {
        const { albumId, albumChips: field } = container.dataset;
        const album = (song.albums || []).find(
            (a) => String(a.album_id || a.id) === String(albumId),
        );
        if (!album) return;

        if (field === "artist") {
            const getItems = (a) => {
                return (a.credits || [])
                    .filter((c) => c.role_name === "Performer")
                    .map((c) => ({
                        id: c.name_id || c.credit_id || c.id,
                        label: c.display_name,
                        _identityId: c.identity_id,
                        _nameId: c.name_id,
                    }));
            };

            createChipInput({
                container,
                items: getItems(album),
                onSearch: async (q) => {
                    const r = await searchArtistNames(q);
                    return (r || []).map((i) => ({
                        id: i.owner_identity_id,
                        name_id: i.name_id,
                        label: i.display_name,
                    }));
                },
                onAdd: async (opt) => {
                    await addAlbumCredit(
                        albumId,
                        opt.label,
                        "Performer",
                        opt.id,
                    );
                    await refresh();
                },
                onRemove: async (nameId) => {
                    await removeAlbumCredit(albumId, nameId);
                    await refresh();
                },
                allowCreate: true,
                placeholder: "Add album artist",
                labelAttrs: (item) =>
                    item._identityId
                        ? {
                              "data-action": "open-edit-modal",
                              "data-chip-type": "credit",
                              "data-item-id": item._nameId ?? "",
                              "data-identity-id": item._identityId,
                          }
                        : null,
            });
        } else if (field === "publisher") {
            const getItems = (a) =>
                (a.album_publishers || []).map((p) => ({
                    id: p.id,
                    label: p.name,
                }));

            createChipInput({
                container,
                items: getItems(album),
                onSearch: async (q) => {
                    const r = await searchPublishers(q);
                    return (r || []).map((p) => ({ id: p.id, label: p.name }));
                },
                onAdd: async (opt) => {
                    await addAlbumPublisher(albumId, opt.label, opt.id);
                    await refresh();
                },
                onRemove: async (pubId) => {
                    await removeAlbumPublisher(albumId, pubId);
                    await refresh();
                },
                allowCreate: true,
                placeholder: "Add album publisher",
                labelAttrs: (item) => ({
                    "data-action": "open-edit-modal",
                    "data-chip-type": "publisher",
                    "data-item-id": item.id,
                }),
            });
        }
    });
}

function updateListRowBlockers(songId, reviewBlockers) {
    const row = document.querySelector(`.song-row[data-id="${songId}"]`);
    if (!row) return;
    const colMissing = row.querySelector(".col-missing");
    if (!colMissing) return;
    colMissing.innerHTML = (reviewBlockers || [])
        .map(
            (b) =>
                `<span class="pill miss" title="Missing: ${b.name}">${b.pill}</span>`,
        )
        .join("");
}

/**
 * Wires scalar inputs in the V2 editor for Enter/Escape/blur save behaviour.
 * Must be called after renderSongEditorV2.
 *
 * @param {object} song - initial song from getCatalogSong
 * @param {object} validationRules - state.validationRules
 * @param {function} onUpdated - called with fresh song after a successful save
 */
export function wireScalarInputs(song, validationRules, onUpdated, onSave = null) {
    const blurSaves = validationRules?.blur_saves_scalars ?? true;
    const doSave = onSave || (async (field, payload) => {
        const fresh = await patchSongScalars(song.id, { [field]: payload });
        updateListRowBlockers(song.id, fresh.review_blockers);
        return fresh;
    });

    for (const { inputId, field, numeric } of SCALAR_FIELDS) {
        const input = document.getElementById(inputId);
        if (!input) continue;

        input.removeAttribute("readonly");

        let committedValue = input.value;
        let hasError = false;
        let saving = false;

        const errorEl = document.createElement("div");
        errorEl.className = "editor-input-error";
        const container = input.closest(".editor-input-row");
        if (container) {
            container.after(errorEl);
        } else {
            input.after(errorEl);
        }

        function showError(msg) {
            hasError = true;
            input.classList.add("editor-input--error");
            errorEl.textContent = msg;
        }

        function clearError() {
            hasError = false;
            input.classList.remove("editor-input--error");
            errorEl.textContent = "";
        }

        function revert() {
            input.value = committedValue;
            clearError();
        }

        async function commit() {
            if (saving) return;
            const raw = input.value.trim();
            clearError();

            if (raw === committedValue) return;

            const payload = numeric
                ? raw === ""
                    ? null
                    : Number(raw)
                : raw === ""
                  ? null
                  : raw;

            saving = true;
            input.disabled = true;
            try {
                const fresh = await doSave(field, payload);
                committedValue = raw;
                input.placeholder = "";
                if (onUpdated) onUpdated(fresh);
            } catch (err) {
                input.value = committedValue;
                showError(`Save failed: ${err.message}`);
            } finally {
                input.disabled = false;
                saving = false;
            }
        }

        input.addEventListener("input", () => {
            // Backend handles validation - no client-side checking needed
        });

        input.addEventListener("keydown", (e) => {
            if (e.key === "Enter" && input.tagName !== "TEXTAREA") {
                e.preventDefault();
                e.stopPropagation();
                commit();
                input.blur();
            }
            if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                revert();
                input.blur();
            }
        });

        input.addEventListener("blur", () => {
            if (hasError) {
                revert();
                return;
            }
            if (blurSaves) commit();
            else revert();
        });

        input.addEventListener("commit-scalar", () => {
            commit();
        });
    }

    return {
        updateField(field, value) {
            const input = document.getElementById(
                SCALAR_FIELDS.find((f) => f.field === field)?.inputId,
            );
            if (!input) return;
            input.value = value ?? "";
        },
    };
}

/**
 * Replaces static chip rows with live chip inputs.
 * Must be called after renderSongEditorV2.
 *
 * @param {object} song - initial song from getCatalogSong
 * @param {function} onUpdated - called with fresh song after add/remove
 * @param {function} onSplit - ({songId, text, role, creditId}) => void — null to disable
 * @param {object} validationRules - state.validationRules (for tag parsing)
 */
/**
 * Adds drift indicator dots to scalar/chip field labels for every drift entry.
 * Must be called after renderSongEditorV2.
 *
 * @param {object|null} diff - {key: {db, file}} from inspect-file. null/empty = in sync.
 *   Keys: media_name, year, bpm, isrc, notes (scalars); credit:{Role}, tag:{Cat},
 *   publisher, album (chips). Unknown keys (e.g. duration) are silently ignored.
 */
const SCALAR_DIFF_INPUT_BY_KEY = {
    media_name: "ef-title",
    year: "ef-year",
    bpm: "ef-bpm",
    isrc: "ef-isrc",
    notes: "ef-notes",
};

export function wireDriftIndicators(diff) {
    document
        .querySelectorAll("#editor-panel .drift-dot")
        .forEach((el) => el.remove());
    if (!diff || Object.keys(diff).length === 0) return;
    const fmt = (v) => {
        if (v == null || v === "") return "(empty)";
        if (Array.isArray(v)) return v.length ? v.join(", ") : "(empty)";
        return String(v);
    };

    for (const [key, entry] of Object.entries(diff)) {
        const tooltip = `Library: ${fmt(entry.db)}\nFile: ${fmt(entry.file)}`;
        let labelEl = null;

        if (SCALAR_DIFF_INPUT_BY_KEY[key]) {
            const input = document.getElementById(SCALAR_DIFF_INPUT_BY_KEY[key]);
            labelEl = input
                ?.closest(".editor-field")
                ?.querySelector(".editor-label");
        } else if (key.startsWith("credit:")) {
            const role = key.slice(7).toLowerCase();
            labelEl = document
                .querySelector(`[data-chip-field="${role}"]`)
                ?.querySelector(".editor-label");
        } else if (key.startsWith("tag:")) {
            // Tag drift surfaces on the unified Tags chip field.
            labelEl = document
                .querySelector(`[data-chip-field="tags"]`)
                ?.querySelector(".editor-label");
        } else if (key === "publisher" || key === "album") {
            labelEl = document
                .querySelector(`[data-chip-field="${key}"]`)
                ?.querySelector(".editor-label");
        }

        if (labelEl) appendDot(labelEl, tooltip);
    }
}

function appendDot(labelEl, title) {
    if (!labelEl) return;
    const dot = document.createElement("span");
    dot.className = "drift-dot";
    dot.title = title;
    labelEl.appendChild(dot);
}

export function wireChipInputs(song, onUpdated, onSplit, validationRules, onSplitPublisher, multiOps = null) {
    const handles = {};
    const getItemsByField = {};

    function syncMissing(fieldKey, items) {
        const field = document.querySelector(`[data-chip-field="${fieldKey}"]`);
        if (!field) return;
        field.classList.toggle("missing", (items || []).length === 0);
    }

    async function refresh() {
        if (multiOps) {
            const fresh = await multiOps.refresh();
            if (onUpdated) onUpdated(fresh);
            return fresh;
        }
        const fresh = await getCatalogSong(song.id);
        updateListRowBlockers(song.id, fresh.review_blockers);
        for (const [key, getItems] of Object.entries(getItemsByField)) {
            syncMissing(key, getItems(fresh));
        }
        if (onUpdated) onUpdated(fresh);
        return fresh;
    }

    async function saveChipOp(ops, singleCall) {
        notifyMutateWarnings(await (multiOps ? multiOps.save(ops) : singleCall()));
    }

    function getContainer(fieldKey) {
        const field = document.querySelector(`[data-chip-field="${fieldKey}"]`);
        if (!field) return null;
        const chipRow = field.querySelector(".editor-chip-row");
        if (!chipRow) return null;
        const wrap = document.createElement("div");
        wrap.className = "editor-chip-wrap";
        chipRow.replaceWith(wrap);
        return wrap;
    }

    // ── Helper to wire a credit role ───────────────────────────────────────────
    function wireCreditRole(role) {
        const wrap = getContainer(role.toLowerCase());
        if (!wrap) return;
        const getItems = (s) =>
            s.credits
                .filter((c) => c.role_name === role)
                .map((c) => ({
                    id: c.credit_id,
                    label: c.display_name,
                    _identityId: c.identity_id,
                    _nameId: c.name_id,
                }));

        const handle = createChipInput({
            container: wrap,
            items: getItems(song),
            onSearch: async (q) => {
                const r = await searchArtistNames(q);
                if (r === ABORTED || !r) return [];
                return r.map((a) => ({
                    id: a.owner_identity_id,
                    name_id: a.name_id,
                    label: a.display_name,
                }));
            },
            onAdd: async (opt) => {
                await saveChipOp(
                    { add: [{ type: "credit", name: opt.label, id: opt.id ?? null, role }] },
                    () => addSongCredit(song.id, opt.label, role, opt.id),
                );
                const fresh = await refresh();
                handle.setItems(getItems(fresh));
            },
            onRemove: async (creditId) => {
                await saveChipOp(
                    { remove: [{ type: "credit", id: creditId }] },
                    () => removeSongCredit(song.id, creditId),
                );
                await refresh();
            },
            placeholder: `Add ${role.toLowerCase()}`,
            onSplit: onSplit
                ? (item) =>
                      onSplit({
                          songId: song.id,
                          text: item.label,
                          role,
                          creditId: item.id,
                      })
                : null,
            allowCreate: true,
            labelAttrs: (item) =>
                item._identityId
                    ? {
                          "data-action": "open-edit-modal",
                          "data-chip-type": "credit",
                          "data-song-id": song.id,
                          "data-item-id": item._nameId ?? "",
                          "data-identity-id": item._identityId,
                      }
                    : null,
        });
        handles[role.toLowerCase()] = handle;
        getItemsByField[role.toLowerCase()] = getItems;
    }

    wireCreditRole("Performer");
    wireCreditRole("Composer");
    wireCreditRole("Lyricist");
    wireCreditRole("Producer");

    // ── Tags ───────────────────────────────────────────────────────────────────
    const tagsWrap = getContainer("tags");
    if (tagsWrap) {
        const tagRules = validationRules?.tags || {};
        const categoryColors = tagRules.category_colors || {};
        const getItems = (s) =>
            s.tags.map((t) => ({
                id: t.id,
                label: t.name,
                category: t.category,
                _isPrimary: t.category === "Genre" && !!t.is_primary,
            }));
        const handle = createChipInput({
            container: tagsWrap,
            items: getItems(song),
            onSearch: async (q) => {
                const { name } = parseTagInput(q, tagRules);
                const r = await searchTags(name);
                if (r === ABORTED || !r) return [];
                return r.map((t) => ({
                    id: t.id,
                    label: t.name,
                    category: t.category,
                }));
            },
            onAdd: async (opt) => {
                const { name, category } = opt.id
                    ? opt
                    : parseTagInput(opt.label, tagRules);
                await saveChipOp(
                    {
                        add: [
                            {
                                type: "tag",
                                name,
                                category: category ?? null,
                                id: opt.id ?? null,
                            },
                        ],
                    },
                    () => addSongTag(song.id, name, category ?? null, opt.id ?? null),
                );
                const fresh = await refresh();
                handle.setItems(getItems(fresh));
            },
            onRemove: async (tagId) => {
                await saveChipOp(
                    { remove: [{ type: "tag", id: tagId }] },
                    () => removeSongTag(song.id, tagId),
                );
                await refresh();
            },
            allowCreate: true,
            placeholder: "Add tag",
            tagMode: true,
            categoryColors,
            getCreateLabel: (q) => {
                const { name, category } = parseTagInput(q, tagRules);
                return `+ Add "${name}" in "${category}"`;
            },
            labelAttrs: (item) => ({
                "data-action": "open-edit-modal",
                "data-chip-type": "tag",
                "data-item-id": item.id,
            }),
            extraChipButtons: (item) => {
                if (item.category !== "Genre") return [];
                return [
                    {
                        className: `chip-input__chip-btn chip-input__chip-star${item._isPrimary ? " is-primary" : ""}`,
                        html: "★",
                        title: item._isPrimary
                            ? "Primary genre"
                            : "Set as primary genre",
                        dataset: {
                            action: "set-primary-tag",
                            songId: String(song.id),
                            tagId: String(item.id),
                        },
                    },
                ];
            },
        });
        handles.tags = handle;
        getItemsByField.tags = getItems;
    }

    // ── Publisher ──────────────────────────────────────────────────────────────
    const pubWrap = getContainer("publisher");
    if (pubWrap) {
        const getItems = (s) =>
            s.publishers.map((p) => ({ id: p.id, label: p.name }));
        const handle = createChipInput({
            container: pubWrap,
            items: getItems(song),
            onSearch: async (q) => {
                const r = await searchPublishers(q);
                if (r === ABORTED || !r) return [];
                return r.map((p) => ({ id: p.id, label: p.name }));
            },
            onAdd: async (opt) => {
                await saveChipOp(
                    { add: [{ type: "publisher", name: opt.label, id: opt.id ?? null }] },
                    () => addSongPublisher(song.id, opt.label, opt.id),
                );
                const fresh = await refresh();
                handle.setItems(getItems(fresh));
            },
            onRemove: async (pubId) => {
                await saveChipOp(
                    { remove: [{ type: "publisher", id: pubId }] },
                    () => removeSongPublisher(song.id, pubId),
                );
                await refresh();
            },
            allowCreate: true,
            placeholder: "Add publisher",
            onSplit: onSplitPublisher
                ? (item) => onSplitPublisher({ songId: song.id, text: item.label, publisherId: item.id })
                : null,
            labelAttrs: (item) => ({
                "data-action": "open-edit-modal",
                "data-chip-type": "publisher",
                "data-item-id": item.id,
            }),
        });
        handles.publisher = handle;
        getItemsByField.publisher = getItems;
    }

    // ── Album ──────────────────────────────────────────────────────────────────
    // Albums render as sub-cards (not chips). We only wire the search-to-add
    // input here. The cards themselves are rendered by renderAlbumSubCards and
    // refreshed via updateAlbumSubSection.
    const albumField = document.querySelector(`[data-chip-field="album"]`);
    if (albumField) {
        const searchWrap = albumField.querySelector(".album-search-wrap");
        if (searchWrap) {
            // Re-use createChipInput with no initial items — it gives us a
            // search input + dropdown for free. We suppress chip rendering
            // (items always stays empty; cards are the display).
            handles.album = createChipInput({
                container: searchWrap,
                items: [],
                onSearch: async (q) => {
                    const r = await searchAlbums(q);
                    if (r === ABORTED || !r) return [];
                    return r.map((a) => ({
                        id: a.id,
                        label: a.display_title || a.title || a.name,
                    }));
                },
                onAdd: async (opt) => {
                    await saveChipOp(
                        {
                            add: [
                                {
                                    type: "album",
                                    id: opt.id ?? null,
                                    name: opt.id ? null : opt.label,
                                },
                            ],
                        },
                        () =>
                            addSongAlbum(
                                song.id,
                                opt.id ?? null,
                                opt.id ? null : opt.label,
                                null,
                                null,
                            ),
                    );
                    const fresh = await refresh();
                    if (!multiOps) updateAlbumSubSection(fresh, refresh);
                },
                onRemove: async () => {}, // removal handled by card × buttons
                allowCreate: true,
                collapseOnAdd: true,
                placeholder: "Add album / release",
                getCreateLabel: (q) => `+ Create "${q}"`,
                // Fast path pinned to the top of this same dropdown while the
                // search is empty — quick-creates a Single album from the
                // song's own title and syncs its metadata, rather than the
                // bare album stub a typed "+ Create" would produce.
                pinnedOption: song.media_name
                    ? {
                          label: `+ Create single "${song.media_name}"`,
                          onSelect: async () => {
                              try {
                                  await quickCreateAlbum(song.id, song.media_name);
                                  const fresh = await refresh();
                                  if (!multiOps) updateAlbumSubSection(fresh, refresh);
                                  showToast(
                                      `Album "${song.media_name}" created & synced.`,
                                      "success",
                                  );
                              } catch (err) {
                                  showToast(
                                      `Quick Create failed: ${err.message}`,
                                      "error",
                                      5000,
                                  );
                              }
                          },
                      }
                    : null,
            });
        }
    }

    // Album artist/publisher chips are album-level; always wire them.
    // Track/disc scalar inputs are per-song-link; skip in multi mode.
    wireAlbumSubChips(song, refresh);
    if (!multiOps) {
        wireAlbumScalarInputs(song, refresh);
    }

    return {
        updateField(fieldKey, freshSong) {
            const key = String(fieldKey).toLowerCase();
            if (key === "album") {
                updateAlbumSubSection(freshSong, refresh);
                updateListRowBlockers(freshSong.id, freshSong.review_blockers);
                return;
            }
            const handle = handles[key];
            const getItems = getItemsByField[key];
            if (!handle || !getItems) return;
            const items = getItems(freshSong);
            handle.setItems(items);
            syncMissing(key, items);
            updateListRowBlockers(freshSong.id, freshSong.review_blockers);
        },
        // Re-open a field's add-input after a structural re-render so the user
        // can keep adding (e.g. several composers) without re-clicking the stub.
        expandField(fieldKey) {
            if (!fieldKey) return;
            const handle = handles[String(fieldKey).toLowerCase()];
            if (handle && handle.expand) handle.expand();
        },
        // Re-unfold a field after a full re-render so editing a >5-item field
        // (e.g. removing one of many tags) doesn't snap it back to its
        // auto-folded default on every refresh.
        unfoldField(fieldKey) {
            if (!fieldKey) return;
            const handle = handles[String(fieldKey).toLowerCase()];
            if (handle && handle.unfold) handle.unfold();
        },
    };
}

// Field keys of the chip fields the user currently has unfolded. Read before a
// full editor rebuild so the rebuild can restore them (auto-fold otherwise
// re-collapses every >5-item field). Only foldable+open fields qualify, which
// are exactly the ones unfolded past their default.
export function captureUnfoldedChipFields() {
    return [
        ...document.querySelectorAll(
            "#editor-panel .editor-field.foldable.open[data-chip-field]",
        ),
    ].map((f) => f.dataset.chipField);
}

/**
 * Renders the action sidebar for a song.
 * Must be called after renderSongEditorV2.
 *
 * @param {object} song - from getCatalogSong
 * @param {object} opts - { searchEngines, defaultSearchEngine }
 */
export function renderActionSidebar(
    song,
    { searchEngines = {}, defaultSearchEngine = null } = {},
) {
    const panel = document.getElementById("editor-panel");
    if (!panel) return;
    const sidebar = panel.querySelector(".action-sidebar");
    if (!sidebar) return;

    const status = song.processing_status ?? PROCESSING_STATUS.NEEDS_REVIEW;
    const blockers = song.review_blockers || [];
    const isInStaging = song.is_in_staging ?? false;

    // ── Organize / Mark as Done button ────────────────────────────────────────
    let organizeBtn = "";
    let unreviewBtn = "";
    const actions = song.available_actions || [];
    if (actions.includes("mark_reviewed")) {
        const blocked = blockers.length > 0;
        organizeBtn = `<button class="sidebar-btn organize${blocked ? " blocked" : ""}"
            data-action="mark-reviewed" data-id="${song.id}"
            ${blocked ? 'disabled title="Missing required fields"' : ""}>Mark as Done</button>`;
    } else if (
        actions.includes("move_to_library") ||
        actions.includes("refile") ||
        actions.includes("unreview")
    ) {
        if (actions.includes("move_to_library")) {
            organizeBtn = `<button class="sidebar-btn organize" data-action="move-to-library" data-id="${song.id}" title="Move the file into the library folder">Move to Library</button>`;
        } else if (actions.includes("refile")) {
            organizeBtn = `<button class="sidebar-btn organize" data-action="move-to-library" data-id="${song.id}" title="Rename or move file to match expected library path">Rename / Move File</button>`;
        }
        if (actions.includes("unreview")) {
            unreviewBtn = `<button class="sidebar-btn" data-action="unreview-song" data-id="${song.id}" title="Put this song back in the Needs Review list">Back to Review</button>`;
        }
    }

    const targetPath =
        song.needs_organization && song.projected_path
            ? `<div class="sidebar-path" title="Current: ${escapeHtml(song.source_path || "")}">&#8594; ${escapeHtml(song.projected_path)}</div>`
            : "";

    // ── Web search split button ────────────────────────────────────────────────
    const engine =
        defaultSearchEngine || Object.keys(searchEngines)[0] || "spotify";
    const engineLabel = searchEngines[engine] || engine;
    const otherEngines = Object.entries(searchEngines)
        .filter(([k]) => k !== engine)
        .map(
            ([k, v]) =>
                `<button class="web-search-option" data-engine="${escapeHtml(k)}" data-label="${escapeHtml(v)}">${escapeHtml(v)}</button>`,
        )
        .join("");
    const searchSplitBtn = `
<div class="web-search-split sidebar-split-btn">
    <button class="sidebar-btn web-search-main" data-action="web-search" data-song-id="${song.id}" data-engine="${escapeHtml(engine)}" data-label="${escapeHtml(engineLabel)}" style="flex:1;border-right:none;border-radius:5px 0 0 5px">Search [${escapeHtml(engineLabel.slice(0, 2).toUpperCase())}]</button><button class="sidebar-btn" data-action="web-search-set-engine" style="border-radius:0 5px 5px 0;padding:8px 6px;width:22px;flex-shrink:0">▾</button>
    <div class="web-search-dropdown" hidden>${otherEngines}</div>
</div>`;

    // ── Delete Original ────────────────────────────────────────────────────────
    const hasOriginal = song.original_exists && song.estimated_original_path;
    const hasStaleOrigin = !song.original_exists && song.estimated_original_path;
    const deleteOriginalBtn = hasOriginal
        ? `<button class="sidebar-btn delete-original" data-action="cleanup-original" data-song-id="${song.id}" data-path="${escapeHtml(song.estimated_original_path)}" title="Delete the original downloaded file">Delete Original</button>
           <div class="sidebar-path" style="opacity:0.6">${escapeHtml(song.estimated_original_path)}</div>`
        : hasStaleOrigin
        ? `<button class="sidebar-btn" data-action="cleanup-original" data-song-id="${song.id}" data-path="${escapeHtml(song.estimated_original_path)}" title="The original file is gone; clear its saved location">Forget Original</button>
           <div class="sidebar-path" style="opacity:0.6">${escapeHtml(song.estimated_original_path)}</div>`
        : "";

    const fileIndicator = song.file_exists
        ? `<span class="file-indicator file-indicator--ok" title="File found"></span>`
        : `<span class="file-indicator file-indicator--missing" title="File not found"></span>`;
    const playBtn = `<button class="sidebar-btn" data-action="open-scrubber" data-id="${song.id}" data-title="${escapeHtml(song.media_name || "")}">${fileIndicator} Play</button>`;

    const syncLedHtml = `<span class="sync-led" data-song-id="${song.id}"></span>`;

    sidebar.innerHTML = `
<div class="sidebar-group-label">File</div>
${playBtn}
<button class="sidebar-btn" data-action="open-duplicate-check-modal" data-id="${song.id}" data-title="${escapeHtml(song.media_name || "")}">Check Duplicates</button>
<button class="sidebar-btn" data-action="open-filename-parser-single" data-id="${song.id}" data-filename="${escapeHtml((song.source_path || "").split(/[\\/]/).pop())}" title="Fill in song details from the file name">Read Filename</button>

<div class="sidebar-divider"></div>

<div class="sidebar-group-label">Research</div>
${searchSplitBtn}
<button class="sidebar-btn sidebar-btn--spotify" data-action="open-spotify-modal" data-id="${song.id}" data-title="${escapeHtml(song.media_name || "")}"><img class="sidebar-btn__icon" src="/static/resources/Spotify_icon.svg" alt="">Spotify</button>

<div class="sidebar-divider"></div>

<div class="sidebar-group-label">Finalize</div>
<button class="sidebar-btn sidebar-btn--id3" data-action="sync-id3" data-song-id="${song.id}">${syncLedHtml} Save to File</button>
${organizeBtn}
${unreviewBtn}
${targetPath}

<div class="sidebar-divider"></div>

${deleteOriginalBtn}
<div style="margin-top:auto; display:flex; flex-direction:column; gap:6px;">
<button class="sidebar-btn sidebar-btn--warning" data-action="reject-song" data-id="${song.id}" title="Remove this song and remember why, so it is flagged if it comes back">Reject Song</button>
<button class="sidebar-btn sidebar-btn--danger" data-action="delete-song" data-id="${song.id}" data-processing-status="${song.processing_status}" data-in-staging="${song.is_in_staging ? "1" : "0"}" title="Remove this song from the library">Delete Song</button>
</div>
`;
}

// The scroll container survives re-renders, so multi-preview state attached to
// it (class + capture-phase save guard) must be stripped whenever the editor
// re-renders as anything else.
function clearMultiPreview(scroll) {
    scroll.classList.remove("editor-multi-preview");
    if (scroll._multiGuard) {
        scroll.removeEventListener("click", scroll._multiGuard, true);
        scroll.removeEventListener("mousedown", scroll._multiGuard, true);
        delete scroll._multiGuard;
    }
}

const MULTI_SCALAR_INPUTS = {
    media_name: "ef-title",
    year: "ef-year",
    bpm: "ef-bpm",
    isrc: "ef-isrc",
    notes: "ef-notes",
};

function mixedPlaceholder(values) {
    const parts = values.map((v) => (v == null || v === "" ? "(empty)" : String(v)));
    const text = parts.join(", ");
    return text.length > 60 ? "Mixed" : `Mixed: ${text}`;
}

export function renderSongEditorMulti(view, songIds, validationRules = null) {
    // Multi-edit re-renders the whole editor on every chip op, so preserve the
    // user's unfolded fields across the rebuild instead of re-auto-folding.
    const unfolded = captureUnfoldedChipFields();
    renderSongEditorV2(view, null, null);
    const panel = document.getElementById("editor-panel");
    const scroll = panel?.querySelector(".editor-scroll");
    if (!scroll) return;

    scroll.classList.add("editor-multi-preview");
    const sidebar = panel.querySelector(".action-sidebar");
    if (sidebar) sidebar.innerHTML = `<div class="multi-edit-count">Editing ${songIds.length} songs</div>`;

    const rerender = (freshView) => {
        if (freshView) {
            renderSongEditorMulti(freshView, songIds, validationRules);
            return;
        }
        getMultiView(songIds)
            .then((v) => renderSongEditorMulti(v, songIds, validationRules))
            .catch((err) =>
                showToast("Multi-view refresh failed: " + err.message, "error", 5000),
            );
    };

    const multiOps = {
        save: async (ops) => {
            const result = await multiMutate(songIds, ops);
            notifyMutateWarnings(result);
        },
        refresh: () => getMultiView(songIds),
    };

    const chipHandles = wireChipInputs(view, rerender, null, validationRules, null, multiOps);
    for (const key of unfolded) chipHandles.unfoldField(key);
    wireScalarInputs(view, validationRules, rerender, async (field, payload) => {
        const result = await multiMutate(songIds, { update: { [field]: payload } });
        notifyMutateWarnings(result);
        return null;
    });

    // Actions that still have no multi path (album-card internals, splitters,
    // primary stars, edit modals) stay blocked at capture phase.
    const blockMutations = (e) => {
        const t = e.target.closest(".chip-input__chip-split, [data-action]");
        if (t && t.dataset.action !== "remove-album") {
            e.preventDefault();
            e.stopPropagation();
            if (e.type === "click")
                showToast("Not supported in multi-edit yet", "error", 3000);
        }
    };
    scroll.addEventListener("click", blockMutations, true);
    // Autocomplete options commit on mousedown, not click
    scroll.addEventListener("mousedown", blockMutations, true);
    scroll._multiGuard = blockMutations;

    // Mixed scalars: empty input + ghost text listing the conflicting values
    for (const [field, values] of Object.entries(view.mixed_fields || {})) {
        const input = document.getElementById(MULTI_SCALAR_INPUTS[field] || "");
        if (input) input.placeholder = mixedPlaceholder(values);
    }

    // Partial chips: dim entries that exist on some but not all selected songs
    const partialByField = {
        tags: new Set(
            (view.tags || []).filter((t) => !t.universal).map((t) => t.name),
        ),
        publisher: new Set(
            (view.publishers || [])
                .filter((p) => !p.universal)
                .map((p) => p.name),
        ),
    };
    for (const c of view.credits || []) {
        if (c.universal) continue;
        const role = c.role_name.toLowerCase();
        (partialByField[role] = partialByField[role] || new Set()).add(
            c.display_name,
        );
    }
    scroll.querySelectorAll("[data-chip-field]").forEach((fieldEl) => {
        const partial = partialByField[fieldEl.dataset.chipField];
        if (!partial) return;
        fieldEl.querySelectorAll(".chip-input__chip").forEach((chip) => {
            const label = chip.querySelector(
                ".chip-input__chip-label",
            )?.textContent;
            if (partial.has(label)) chip.classList.add("chip-partial");
        });
    });

    // Album sub-cards render in view.albums order; dim the partial ones
    const cards = scroll.querySelectorAll("[data-album-sub-song] > *");
    (view.albums || []).forEach((album, i) => {
        if (!album.universal && cards[i]) cards[i].classList.add("chip-partial");
    });
}


// Deleted songs have no credits/albums/tags/publishers left (hard-deleted at
// delete time) and usually no backing file, so this is deliberately a bare,
// read-only view — not the full editor. See DeletedSongView on the backend.
export function renderDeletedSongView(song) {
    const panel = document.getElementById("editor-panel");
    if (!panel) return;
    const scroll = panel.querySelector(".editor-scroll");
    if (scroll) {
        clearMultiPreview(scroll);
        const reasonToggle = REJECT_REASONS.map((r) => r.value)
            .map((reason) => {
                const active = song.reject_reason === reason;
                return `<button class="${active ? "active" : ""}" data-action="change-reject-reason" data-id="${song.id}" data-reason="${escapeHtml(reason)}"${active ? " disabled" : ""}>${escapeHtml(reason)}</button>`;
            })
            .join("");
        const noReason = !song.is_rejected;
        const clearReason = `<button class="reason-clear-btn${noReason ? " active" : ""}" data-action="clear-reject-reason" data-id="${song.id}"${noReason ? " disabled" : ""}>Not rejected</button>`;
        scroll.innerHTML = `
<div class="editor-section">
  <div class="editor-section-title">Deleted Song</div>
  ${renderScalarField("Title", song.media_name, "ef-title", "text", "", false)}
  ${renderScalarField("Year", song.year, "ef-year", "text", "", false)}
  ${renderScalarField("BPM", song.bpm, "ef-bpm", "text", "", false)}
  ${renderScalarField("ISRC", song.isrc, "ef-isrc", "text", "", false)}
  <div class="editor-field">
    <label class="editor-label">Path</label>
    <div class="full-path">${escapeHtml(song.source_path || "")}</div>
  </div>
  <div class="editor-field">
    <label class="editor-label">Reason</label>
    <div class="reason-row" data-deleted-song-id="${song.id}">
      <div class="reason-toggle-group">${reasonToggle}</div>
      ${clearReason}
    </div>
  </div>
</div>`;
    }
    const sidebar = panel.querySelector(".action-sidebar");
    if (sidebar) sidebar.innerHTML = renderDeletedOriginalActions(song);
}

function renderDeletedOriginalActions(song) {
    if (!song.estimated_original_path) return "";
    const path = escapeHtml(song.estimated_original_path);
    if (!song.original_exists) {
        return `<button class="sidebar-btn" data-action="cleanup-original" data-song-id="${song.id}" data-deleted="1" data-path="${path}" title="The original file is gone; clear its saved location">Forget Original</button>
           <div class="sidebar-path" style="opacity:0.6">${path}</div>`;
    }
    return `<button class="sidebar-btn delete-original" data-action="cleanup-original" data-song-id="${song.id}" data-deleted="1" data-path="${path}" title="Delete the original downloaded file">Delete Original</button>
           <div class="sidebar-path" style="opacity:0.6">${path}</div>`;
}

export function renderSongEditorEmpty() {
    const panel = document.getElementById("editor-panel");
    if (!panel) return;
    const scroll = panel.querySelector(".editor-scroll");
    if (scroll) {
        clearMultiPreview(scroll);
        scroll.innerHTML = `<div class="editor-empty-state">Select a song to edit</div>`;
    }
    const sidebar = panel.querySelector(".action-sidebar");
    if (sidebar) sidebar.innerHTML = "";
}

function renderJazlerStatusInner(song) {
    return `
    <div class="editor-jazler-status">
      ${song.jazler_id != null
          ? song.jazler_path_drift
              ? `<span class="pill miss">Jazler path out of sync (#${escapeHtml(String(song.jazler_id))})</span>`
              : `<span class="pill done" title="${escapeHtml(song.jazler_path || "")}">In Jazler #${escapeHtml(String(song.jazler_id))}</span>`
          : `<span class="pill miss">Not in Jazler</span>`}
      ${song.jazler_id == null && song.age_days != null ? `<span class="row-age" title="Days waiting to be added to Jazler">${escapeHtml(String(song.age_days))}d in Gosling</span>` : ""}
    </div>
    ${song.jazler_id != null && song.jazler_path_drift ? `<div class="jazler-drift-box">
      <div class="jazler-drift-row"><span class="jazler-drift-label">Jazler:</span> <span class="jazler-drift-path">${escapeHtml(song.jazler_path || "")}</span></div>
      <div class="jazler-drift-row"><span class="jazler-drift-label">Disk:</span> <span class="jazler-drift-path">${escapeHtml(song.source_path || "")}</span></div>
    </div>` : ""}`;
}

export function updateEditorJazlerStatus(song) {
    if (!song || song.id == null) return;
    const slot = document.querySelector("#editor-panel [data-jazler-status]");
    if (!slot) return;
    slot.innerHTML = renderJazlerStatusInner(song);
}

export function updateEditorFileButton(song) {
    if (!song || song.id == null) return;
    const btn = document.querySelector(
        '#editor-panel button[data-action="reveal-file"]',
    );
    if (!btn) return;
    btn.disabled = !song.file_exists;
    btn.title = song.file_exists
        ? song.source_path || ""
        : "File not found on disk";
}

export function renderSongEditorV2(song, diff = null, rawTags = null) {
    const panel = document.getElementById("editor-panel");
    if (!panel) return;
    const scroll = panel.querySelector(".editor-scroll");
    if (!scroll) return;
    clearMultiPreview(scroll);

    const REQUIRED_ROLES = ["Performer", "Composer"];
    const OPTIONAL_ROLES = ["Lyricist", "Producer"];
    const creditsByRole = song.credits_by_role || {};
    const publishers = song.publishers.map((p) => p.name);
    const albums = song.albums.map((a) => a.display_title);
    const tags = song.tags.map((t) =>
        t.category ? `${t.category}::${t.name}` : t.name,
    );

    scroll.innerHTML = `
<div class="editor-section">
  <div class="editor-section-title">Required Metadata</div>
  ${renderScalarField("Title", song.media_name, "ef-title", "text", renderCaseButtons(song.id, "media_name"))}
  ${renderScalarField("Year", song.year, "ef-year", "number")}
  ${REQUIRED_ROLES.map((role) => renderChipField(role, creditsByRole[role], `No ${role.toLowerCase()}s`, true, role.toLowerCase())).join("")}
  ${renderChipField("Tags", tags, "No tags", true, "tags")}
  ${renderChipField("Publisher", publishers, "No publisher", true, "publisher")}
  <div class="editor-field${song.albums.length === 0 ? " missing" : ""}" data-chip-field="album">
    <label class="editor-label">Album</label>
    <div class="album-field-body">
      <div class="album-search-wrap"></div>
      <div data-album-sub-song="${song.id}">${renderAlbumSubCards(song.albums, song.id)}</div>
    </div>
  </div>
</div>

<div class="editor-section">
  <div class="editor-section-title">Additional Data</div>
  ${OPTIONAL_ROLES.map((role) => renderChipField(role, creditsByRole[role], `No ${role.toLowerCase()}s`, false, role.toLowerCase())).join("")}
  ${renderScalarField("BPM", song.bpm, "ef-bpm", "number", "", false)}
  ${renderScalarField("ISRC", song.isrc, "ef-isrc", "text", "", false)}
</div>

${(() => {
    if (!diff && !rawTags) return "";

    const rows = [];

    // Drift entries where the DB is empty and the file has a value:
    // "the file knows something the DB doesn't". Mismatches where both have
    // values are surfaced via drift dots, not here.
    const isEmpty = (v) =>
        v == null
        || v === ""
        || (Array.isArray(v) && v.length === 0);
    const fmtVal = (v) => (Array.isArray(v) ? v.join(", ") : String(v));
    const labelFor = (key) => {
        if (key.startsWith("credit:")) return key.slice(7);
        if (key.startsWith("tag:")) return key.slice(4);
        if (key === "media_name") return "Title";
        if (key === "isrc") return "ISRC";
        if (key === "bpm") return "BPM";
        return key.charAt(0).toUpperCase() + key.slice(1);
    };

    if (diff) {
        for (const [key, entry] of Object.entries(diff)) {
            if (!isEmpty(entry.db) || isEmpty(entry.file)) continue;
            rows.push(`<div class="raw-tag-row">
        <span class="raw-tag-key">${escapeHtml(labelFor(key))}</span>
        <span class="raw-tag-val">${escapeHtml(fmtVal(entry.file))}</span>
      </div>`);
        }
    }

    if (rawTags) {
        for (const [k, vals] of Object.entries(rawTags)) {
            rows.push(`<div class="raw-tag-row">
        <span class="raw-tag-key">${escapeHtml(k)}</span>
        <span class="raw-tag-val">${escapeHtml(Array.isArray(vals) ? vals.join(", ") : String(vals))}</span>
      </div>`);
        }
    }

    if (rows.length === 0) return "";

    return `
<div class="editor-section">
  <div class="editor-section-title">File-Only Data</div>
  <div class="editor-field">
    <div class="editor-raw-tags">
      ${rows.join("")}
    </div>
  </div>
</div>`;
})()}

<div class="editor-section">
  <div class="editor-section-title">Notes</div>
  ${song.id != null ? `<div class="editor-field">
    <label class="editor-label">Jazler</label>
    <div data-jazler-status>${renderJazlerStatusInner(song)}</div>
  </div>` : ""}
  <div class="editor-field">
    <label class="sidebar-toggle" data-action="toggle-active" data-id="${song.id}">
      <input type="checkbox" ${song.is_active ? "checked" : ""} ${song.can_activate ? "" : "disabled"}>
      <span>Active (airplay)</span>
    </label>
  </div>
  <div class="editor-field">
    <label class="editor-label" for="ef-notes">Comments</label>
    <textarea class="editor-input editor-textarea" id="ef-notes" rows="3">${escapeHtml(song.notes ?? "")}</textarea>
  </div>
  <div class="editor-field">
    <button class="sidebar-btn" data-action="reveal-file" data-song-id="${song.id}" ${song.file_exists ? "" : "disabled"} title="${song.file_exists ? escapeHtml(song.source_path || "") : "File not found on disk"}">Go to File</button>
  </div>
</div>
`;
}
