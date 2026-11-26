import {
    ABORTED,
    addAlbumCredit,
    addAlbumPublisher,
    addSongAlbum,
    removeAlbumCredit,
    removeAlbumPublisher,
    searchArtistNames,
    searchPublishers,
    searchSongs,
    updateAlbum,
    updateSongAlbumLink,
} from "../api.js";
import { createChipInput } from "../components/chip_input.js";
import { showToast } from "../components/toast.js";
import {
    asArray,
    buildNavigateAttrs,
    escapeHtml,
} from "../components/utils.js";
import { ALBUM_TYPES } from "../constants.js";
import { renderEntityList, renderDetailLoading } from "./entity_renderer.js";
import { notifyMutateWarnings } from "./song_editor.js";

const ALBUM_TYPE_FILTERS = [
    { key: "all", label: "All" },
    { key: "albums", label: "Albums" },
    { key: "singles", label: "Singles" },
];

const ALBUM_SORTS = [
    { key: "tracks-desc", label: "Tracks &darr;" },
    { key: "title-asc", label: "Title &uarr;" },
    { key: "year-desc", label: "Year &darr;" },
    { key: "artist-asc", label: "Artist &uarr;" },
];

const ALBUM_ROW_PATCH_FIELDS = [
    "title",
    "album_type",
    "release_year",
    "display_artist",
    "display_publisher",
    "song_count",
    "expected_track_count",
    "can_delete",
    "missing_fields",
    "is_suspect_single",
];

let currentAlbums = [];
let activeTypeFilter = "all";
let missingOnly = false;
let activeSort = "tracks-desc";

function filterAlbums(albums, typeFilter, onlyMissing) {
    let result = albums;
    if (typeFilter === "albums") {
        result = result.filter((a) => a.album_type === "Album");
    } else if (typeFilter === "singles") {
        result = result.filter((a) => a.album_type === "Single");
    }
    if (onlyMissing) {
        result = result.filter((a) => (a.missing_fields || []).length > 0);
    }
    return result;
}

function sortAlbums(albums, sortKey) {
    const sorted = [...albums];
    const cmpTitle = (a, b) =>
        String(a.title || "").localeCompare(String(b.title || ""), undefined, {
            sensitivity: "base",
        });
    sorted.sort((a, b) => {
        if (sortKey === "tracks-desc") {
            return (b.song_count || 0) - (a.song_count || 0) || cmpTitle(a, b);
        }
        if (sortKey === "year-desc") {
            return (
                (b.release_year || 0) - (a.release_year || 0) || cmpTitle(a, b)
            );
        }
        if (sortKey === "artist-asc") {
            const aArt = a.display_artist || "";
            const bArt = b.display_artist || "";
            if (!aArt && bArt) return 1;
            if (aArt && !bArt) return -1;
            return (
                aArt.localeCompare(bArt, undefined, { sensitivity: "base" }) ||
                cmpTitle(a, b)
            );
        }
        return cmpTitle(a, b);
    });
    return sorted;
}

function buildAlbumControlsHtml() {
    const sortOptions = ALBUM_SORTS.map(
        (opt) =>
            `<option value="${opt.key}"${opt.key === activeSort ? " selected" : ""}>${opt.label}</option>`,
    ).join("");
    const typeButtons = ALBUM_TYPE_FILTERS.map(
        (f) =>
            `<button type="button" class="entity-filter-btn${f.key === activeTypeFilter ? " active" : ""}" data-album-type="${f.key}">${f.label}</button>`,
    ).join("");
    return `
        <select class="entity-sort-select" id="album-sort-select" title="Sort albums" aria-label="Sort albums">${sortOptions}</select>
        <div class="entity-filter-group">
            <div class="entity-filter-seg" id="album-type-seg" role="group" aria-label="Filter by album type">${typeButtons}</div>
            <button type="button" class="entity-filter-toggle${missingOnly ? " active" : ""}" id="album-missing-toggle" aria-pressed="${missingOnly}" title="Show only albums with missing metadata">Missing</button>
        </div>
    `;
}

function renderAlbumRow(album, index, isActive = false) {
    const missingPills = (album.missing_fields || [])
        .map(
            (m) =>
                `<span class="pill miss" title="Missing: ${escapeHtml(m.name)}">${escapeHtml(m.pill)}</span>`,
        )
        .join("");
    const typeClass = album.album_type
        ? ` ${escapeHtml(String(album.album_type).toLowerCase())}`
        : "";
    const typePill = album.album_type
        ? `<span class="pill album-type${typeClass}">${escapeHtml(album.album_type)}</span>`
        : "";
    const songCount = album.song_count || 0;
    const expectedCount = Math.max(songCount, album.expected_track_count || 0);
    const hasGap = expectedCount > songCount;
    const countClass = album.is_suspect_single
        ? " suspect"
        : hasGap
          ? " incomplete"
          : songCount > 1
            ? " multi"
            : "";
    const countLabel =
        hasGap || songCount > 1
            ? `${songCount}/${expectedCount}`
            : String(songCount);
    const countTitle = album.is_suspect_single
        ? "Single with multiple tracks"
        : hasGap
          ? `${songCount} of ${expectedCount} tracks (${expectedCount - songCount} missing)`
          : "Linked tracks";
    const countPill = album.can_delete
        ? '<span class="pill unlinked album-track-count">0</span>'
        : `<span class="pill album-track-count${countClass}" title="${countTitle}">${countLabel}</span>`;

    return `
        <div class="entity-row album-row${isActive ? " active" : ""}" data-action="select-result" data-album-id="${escapeHtml(album.id)}" data-index="${index}" data-selectable="true">
            <div class="entity-row-info">
                <div class="entity-row-title">
                    ${escapeHtml(album.title || "Untitled Album")}
                    <span class="entity-row-id">#${escapeHtml(album.id || "-")}</span>
                </div>
                <div class="entity-row-sub">${escapeHtml(album.display_artist || "Unknown Artist")}</div>
            </div>
            <div class="album-row-missing">${missingPills}</div>
            <div class="entity-row-meta album-row-meta">
                ${typePill}
                ${countPill}
            </div>
        </div>
    `;
}

function syncUnlinkedAlbumsAction() {
    const actionsSlot = document.getElementById("entity-list-actions");
    if (!actionsSlot) return;
    const unlinkedCount = currentAlbums.filter((a) => a.can_delete).length;
    actionsSlot.innerHTML =
        unlinkedCount > 0
            ? `<button type="button" class="btn danger small" data-action="bulk-delete-unlinked-albums">Delete ${unlinkedCount} unlinked</button>`
            : "";
}

function renderFilteredAlbums(ctx) {
    const state = ctx.getState?.();
    const selectedId = state?.displayedItems?.[state.selectedIndex]?.id ?? null;

    const isFiltered = activeTypeFilter !== "all" || missingOnly;
    const visible = sortAlbums(
        filterAlbums(currentAlbums, activeTypeFilter, missingOnly),
        activeSort,
    );
    const titleText = isFiltered
        ? `Albums (${visible.length} / ${currentAlbums.length})`
        : `Albums (${currentAlbums.length})`;

    renderEntityList(ctx, visible, {
        entityType: "album",
        listTitle: "Albums",
        titleText,
        emptyMessage: isFiltered
            ? "No albums match this filter"
            : "No albums found",
        renderRow: (album, index) => renderAlbumRow(album, index),
        getUnlinkedCount: (items) => items.filter((a) => a.can_delete).length,
        unlinkedItems: currentAlbums,
        deleteAction: "bulk-delete-unlinked-albums",
        controlsHtml: buildAlbumControlsHtml(),
    });

    if (selectedId != null) {
        const newIndex = visible.findIndex((a) => a.id === selectedId);
        if (newIndex >= 0) {
            ctx.setState({ selectedIndex: newIndex });
            const row = ctx.elements.resultsContainer?.querySelector(
                `.entity-row[data-index="${newIndex}"]`,
            );
            row?.classList.add("active");
        }
    }

    const sortSelect = document.getElementById("album-sort-select");
    if (sortSelect) {
        sortSelect.addEventListener("change", (e) => {
            activeSort = e.target.value;
            renderFilteredAlbums(ctx);
        });
    }

    const typeSeg = document.getElementById("album-type-seg");
    if (typeSeg) {
        typeSeg.addEventListener("click", (e) => {
            const btn = e.target.closest("[data-album-type]");
            if (!btn) return;
            const next = btn.dataset.albumType;
            if (next === activeTypeFilter) return;
            activeTypeFilter = next;
            renderFilteredAlbums(ctx);
        });
    }

    const missingToggle = document.getElementById("album-missing-toggle");
    if (missingToggle) {
        missingToggle.addEventListener("click", () => {
            missingOnly = !missingOnly;
            renderFilteredAlbums(ctx);
        });
    }
}

export function renderAlbums(ctx, albums) {
    currentAlbums = asArray(albums);
    renderFilteredAlbums(ctx);
}

/**
 * Surgically refreshes a single album row in the left list and cached arrays
 * after an in-editor edit, without re-fetching or resetting scroll position.
 */
export function patchAlbumRow(ctx, fresh) {
    if (!fresh || fresh.id == null) return false;
    const cached = currentAlbums.find((a) => String(a.id) === String(fresh.id));
    if (!cached) return false;

    for (const field of ALBUM_ROW_PATCH_FIELDS) {
        if (field in fresh) cached[field] = fresh[field];
    }

    const stateCached = ctx
        ?.getState?.()
        ?.cachedAlbums?.find((a) => String(a.id) === String(fresh.id));
    if (stateCached && stateCached !== cached) {
        for (const field of ALBUM_ROW_PATCH_FIELDS) {
            if (field in fresh) stateCached[field] = fresh[field];
        }
    }

    const container =
        ctx?.elements?.resultsContainer ||
        document.getElementById("results-container");
    const node = container?.querySelector(
        `.album-row[data-album-id="${fresh.id}"]`,
    );
    if (node) {
        const index = Number(node.dataset.index);
        const isActive = node.classList.contains("active");
        node.outerHTML = renderAlbumRow(cached, index, isActive);
    }

    syncUnlinkedAlbumsAction();
    return true;
}

export function renderAlbumDetailLoading(ctx, album) {
    renderDetailLoading(
        ctx,
        album,
        "ALBUM",
        escapeHtml(album.title || "Untitled Album"),
        album.album_type
            ? ` &bull; ${escapeHtml(String(album.album_type).toUpperCase())}`
            : "",
    );
}

// -- Album Editor V2 (detail/edit view) --

function buildAlbumTypeOptionsHtml(currentType) {
    const types = [...ALBUM_TYPES];
    const hasCurrent = currentType != null && currentType !== "";
    if (hasCurrent && !types.includes(currentType)) {
        types.push(currentType);
    }
    const unsetOption = hasCurrent
        ? ""
        : '<option value="" selected>-- Unset --</option>';
    const options = types
        .map(
            (t) =>
                `<option value="${escapeHtml(t)}"${currentType === t ? " selected" : ""}>${escapeHtml(t)}</option>`,
        )
        .join("");
    return `${unsetOption}${options}`;
}

function renderOtherAlbumCredits(credits, albumId) {
    const others = asArray(credits).filter((c) => c.role_name !== "Performer");
    if (!others.length) return "";
    const chips = others
        .map(
            (c) => `
            <span class="chip-input__chip">
                <span class="chip-input__tag-cat">${escapeHtml(c.role_name)}</span>
                <button type="button" class="chip-input__chip-label"
                        data-action="open-edit-modal"
                        data-chip-type="credit"
                        data-item-id="${escapeHtml(c.name_id ?? "")}"
                        data-identity-id="${escapeHtml(c.identity_id ?? "")}">${escapeHtml(c.display_name || "-")}</button>
                <button type="button" class="chip-input__chip-btn chip-input__chip-remove"
                        data-action="remove-album-credit"
                        data-album-id="${albumId}"
                        data-credit-id="${escapeHtml(c.name_id ?? "")}"
                        title="Remove">&times;</button>
            </span>`,
        )
        .join("");
    return `
        <div class="editor-field">
            <label class="editor-label">Credits</label>
            <div class="chip-input">${chips}</div>
        </div>
    `;
}

const MAX_INDIVIDUAL_GAP_SLOTS = 20;

function groupTracksByDisc(songs) {
    const groups = new Map();
    for (const song of songs) {
        const key =
            Number.isInteger(song.disc_number) && song.disc_number > 0
                ? song.disc_number
                : 0;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(song);
    }
    // Disc 0 (unset/newly linked) first so unassigned tracks are immediately visible,
    // followed by Disc 1, Disc 2, ...
    const keys = [...groups.keys()].sort((a, b) => a - b);
    return keys.map((discNum) => ({ discNum, songs: groups.get(discNum) }));
}

function buildDiscEntries(discSongs) {
    const byTrack = new Map();
    const unnumbered = [];
    let maxTrack = 0;

    for (const song of discSongs) {
        const n = song.track_number;
        if (Number.isInteger(n) && n >= 1) {
            if (!byTrack.has(n)) byTrack.set(n, []);
            byTrack.get(n).push(song);
            if (n > maxTrack) maxTrack = n;
        } else {
            unnumbered.push(song);
        }
    }

    const entries = [];
    let missingCount = 0;
    let duplicateCount = 0;

    // Unnumbered tracks first so newly linked / missing-number tracks are visible right away.
    for (const song of unnumbered) {
        entries.push({ kind: "track", song, isDuplicate: false });
    }

    let slot = 1;
    while (slot <= maxTrack) {
        const bucket = byTrack.get(slot);
        if (bucket && bucket.length) {
            const isDuplicate = bucket.length > 1;
            if (isDuplicate) duplicateCount += bucket.length - 1;
            for (const song of bucket) {
                entries.push({ kind: "track", song, isDuplicate });
            }
            slot += 1;
        } else {
            let runEnd = slot;
            while (runEnd + 1 <= maxTrack && !byTrack.has(runEnd + 1)) {
                runEnd += 1;
            }
            const runLen = runEnd - slot + 1;
            missingCount += runLen;
            if (runLen > MAX_INDIVIDUAL_GAP_SLOTS) {
                entries.push({
                    kind: "gap-range",
                    from: slot,
                    to: runEnd,
                    count: runLen,
                });
            } else {
                for (let n = slot; n <= runEnd; n += 1) {
                    entries.push({ kind: "gap", slot: n });
                }
            }
            slot = runEnd + 1;
        }
    }

    const expectedCount = Math.max(discSongs.length, maxTrack);
    return { entries, missingCount, duplicateCount, expectedCount };
}

function renderTrackRowHtml(song, albumId, discTotal, isDuplicate) {
    const dupClass = isDuplicate ? " is-duplicate" : "";
    const posTitle = isDuplicate
        ? "Duplicate track number in this disc (click to edit)"
        : "Track number (click to edit)";
    return `
                <div class="album-track-row${dupClass}" data-song-id="${song.id}">
                    <button type="button"
                            class="album-track-star${song.is_primary ? " is-primary" : ""}"
                            data-action="set-primary-album"
                            data-song-id="${song.id}"
                            data-album-id="${albumId}"
                            title="${song.is_primary ? "Primary album for this track" : "Set as primary album for this track"}">&#9733;</button>
                    <div class="album-track-pos" title="${posTitle}">
                        <input class="album-track-num${dupClass}"
                               type="number"
                               min="1"
                               max="999"
                               value="${song.track_number ?? ""}"
                               placeholder="-"
                               aria-label="Track number"
                               data-track-field="track_number"
                               data-song-id="${song.id}"
                               data-album-id="${albumId}">
                        <span class="album-track-total">/${discTotal}</span>
                    </div>
                    <div class="album-track-info" ${buildNavigateAttrs("songs", song.display_title)} title="Open in Songs">
                        <div class="album-track-title">${escapeHtml(song.display_title)}<span class="row-id"> #${song.id}</span></div>
                        <div class="album-track-artist">${escapeHtml(song.display_artist || "Unknown Artist")}</div>
                    </div>
                    <label class="album-track-disc${song.disc_number == null ? " is-empty" : ""}" title="Disc number (click to edit)">
                        <span class="album-track-disc-label">Disc</span>
                        <input class="album-track-num album-track-disc-num"
                               type="number"
                               min="1"
                               max="99"
                               value="${song.disc_number ?? ""}"
                               placeholder="-"
                               aria-label="Disc number"
                               data-track-field="disc_number"
                               data-song-id="${song.id}"
                               data-album-id="${albumId}">
                    </label>
                    <div class="album-track-duration">${escapeHtml(song.formatted_duration || "")}</div>
                    <div class="album-track-actions">
                        <button type="button"
                                class="album-track-btn"
                                data-action="open-scrubber"
                                data-id="${song.id}"
                                data-title="${escapeHtml(song.display_title)}"
                                title="Play track">&#9654;</button>
                        <button type="button"
                                class="album-track-btn"
                                data-action="sync-album-from-song"
                                data-album-id="${albumId}"
                                data-song-id="${song.id}"
                                title="Copy missing artist, year and publisher from this track to the album">&uarr;</button>
                        <button type="button"
                                class="album-track-btn album-track-btn--danger"
                                data-action="remove-album"
                                data-confirm-unlink="true"
                                data-song-id="${song.id}"
                                data-album-id="${albumId}"
                                title="Unlink track from album">&times;</button>
                    </div>
                </div>`;
}

function renderGapPlaceholderHtml(discNum, slotNum) {
    return `
                <div class="album-track-placeholder" data-disc-number="${discNum}" data-slot-number="${slotNum}">
                    <span class="album-track-star-spacer" aria-hidden="true"></span>
                    <div class="album-track-pos">
                        <span class="album-track-slot-num">${slotNum}</span>
                    </div>
                    <div class="album-track-placeholder-label">Missing track</div>
                </div>`;
}

function renderGapRangePlaceholderHtml(discNum, from, to, count) {
    return `
                <div class="album-track-placeholder album-track-placeholder--range" data-disc-number="${discNum}" data-slot-from="${from}" data-slot-to="${to}">
                    <span class="album-track-star-spacer" aria-hidden="true"></span>
                    <div class="album-track-pos">
                        <span class="album-track-slot-num">${from}-${to}</span>
                    </div>
                    <div class="album-track-placeholder-label">${count} missing tracks</div>
                </div>`;
}

function renderAlbumTrackList(songs, albumId) {
    const items = asArray(songs);
    if (!items.length) {
        return {
            html: '<div class="muted-note">No tracks linked yet</div>',
            expectedTotal: 0,
        };
    }

    const discs = groupTracksByDisc(items);
    let expectedTotal = 0;
    const boxesHtml = discs
        .map(({ discNum, songs: discSongs }) => {
            const discTotal = discSongs.length;
            const { entries, missingCount, duplicateCount, expectedCount } =
                buildDiscEntries(discSongs);
            expectedTotal += expectedCount;
            const trackWord = expectedCount === 1 ? "track" : "tracks";
            const missingBadge =
                missingCount > 0
                    ? `<span class="album-disc-badge album-disc-badge--warn">${missingCount} missing</span>`
                    : "";
            const dupBadge =
                duplicateCount > 0
                    ? `<span class="album-disc-badge album-disc-badge--warn">duplicate #</span>`
                    : "";
            const rowsHtml = entries
                .map((entry) => {
                    if (entry.kind === "track") {
                        return renderTrackRowHtml(
                            entry.song,
                            albumId,
                            expectedCount,
                            entry.isDuplicate,
                        );
                    }
                    if (entry.kind === "gap-range") {
                        return renderGapRangePlaceholderHtml(
                            discNum,
                            entry.from,
                            entry.to,
                            entry.count,
                        );
                    }
                    return renderGapPlaceholderHtml(discNum, entry.slot);
                })
                .join("");

            return `
            <div class="album-disc-box${discNum === 0 ? " is-unset" : ""}" data-disc-box="${discNum}">
                <div class="album-disc-header">
                    <span class="album-disc-title">Disc ${discNum}</span>
                    <span class="album-disc-meta">
                        <span class="album-disc-count">${discTotal}/${expectedCount} ${trackWord}</span>
                        ${missingBadge}
                        ${dupBadge}
                    </span>
                </div>
                <div class="album-disc-body">
                    ${rowsHtml}
                </div>
            </div>`;
        })
        .join("");

    return {
        html: `<div class="album-track-list">${boxesHtml}</div>`,
        expectedTotal,
    };
}

function renderAlbumActionSidebar(album) {
    const albumId = album.id;
    const songs = asArray(album.songs);
    const syncBtn = songs.length
        ? `<button type="button" class="sidebar-btn" data-action="sync-album-from-song" data-album-id="${albumId}" data-song-id="${songs[0].id}" title="Copy missing artist, year and publisher from Track 1">Sync from Track 1</button>`
        : "";
    const viewSongsBtn = `<button type="button" class="sidebar-btn" ${buildNavigateAttrs("songs", album.title || "")} title="Search this album in the Songs tab">Show in Songs</button>`;
    const deleteBtn = `<button type="button" class="sidebar-btn sidebar-btn--danger" data-action="delete-album" data-album-id="${albumId}" ${album.can_delete ? "" : 'disabled title="Cannot delete - album has songs"'}>Delete Album</button>`;

    return `
        <div class="sidebar-group-label">Album</div>
        ${syncBtn}
        ${viewSongsBtn}
        <div class="sidebar-divider"></div>
        <div style="margin-top:auto; display:flex; flex-direction:column; gap:6px;">
            ${deleteBtn}
        </div>
    `;
}

function wireScalarInput(input, { numeric, blurSaves, onCommit, refresh }) {
    let committedValue = input.value;
    let hasError = false;
    let saving = false;

    const errorEl = document.createElement("div");
    errorEl.className = "editor-input-error";
    const row = input.closest(".editor-input-row");
    if (row) {
        row.after(errorEl);
    } else if (!input.classList.contains("album-track-num")) {
        input.after(errorEl);
    }

    function showError(msg) {
        hasError = true;
        input.classList.add("editor-input--error");
        if (errorEl.parentElement) {
            errorEl.textContent = msg;
        } else {
            showToast(msg, "error", 4000);
        }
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
            const result = await onCommit(payload);
            notifyMutateWarnings(result);
            committedValue = raw;
            await refresh();
        } catch (err) {
            input.value = committedValue;
            showError(`Save failed: ${err.message}`);
        } finally {
            input.disabled = false;
            saving = false;
        }
    }

    input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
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

function wireAlbumEditor(ctx, panel, album, preservedState) {
    const albumId = album.id;
    const state = ctx.getState?.() || {};
    const blurSaves =
        state.settings?.blur_saves_scalars ??
        state.validationRules?.blur_saves_scalars ??
        true;

    const refresh = async () => {
        if (ctx.refreshActiveAlbum) {
            await ctx.refreshActiveAlbum(albumId);
        } else if (ctx.refreshActiveDetail) {
            await ctx.refreshActiveDetail();
        }
    };

    // -- Scalar inputs (Title, Year) --
    panel.querySelectorAll("[data-album-scalar]").forEach((input) => {
        const field = input.dataset.albumScalar;
        wireScalarInput(input, {
            numeric: input.type === "number",
            blurSaves,
            onCommit: (val) => updateAlbum(albumId, { [field]: val }),
            refresh,
        });
    });

    // -- Type select --
    const typeSelect = panel.querySelector("[data-album-type-select]");
    if (typeSelect) {
        let committedType = typeSelect.value;
        typeSelect.addEventListener("change", async () => {
            const nextVal = typeSelect.value || null;
            typeSelect.disabled = true;
            try {
                const res = await updateAlbum(albumId, { album_type: nextVal });
                notifyMutateWarnings(res);
                committedType = typeSelect.value;
                await refresh();
            } catch (err) {
                typeSelect.value = committedType;
                showToast(`Save failed: ${err.message}`, "error", 4000);
            } finally {
                typeSelect.disabled = false;
            }
        });
    }

    // -- Chip inputs (Artist, Publisher) --
    const chipHandles = {};

    const artistWrap = panel.querySelector('[data-album-editor-chips="artist"]');
    if (artistWrap) {
        const performerItems = asArray(album.credits)
            .filter((c) => c.role_name === "Performer")
            .map((c) => ({
                id: c.name_id,
                label: c.display_name || "-",
                _identityId: c.identity_id,
                _nameId: c.name_id,
            }));

        chipHandles.artist = createChipInput({
            container: artistWrap,
            items: performerItems,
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
                const res = await addAlbumCredit(
                    albumId,
                    opt.label,
                    "Performer",
                    opt.id ?? null,
                );
                notifyMutateWarnings(res);
                await refresh();
            },
            onRemove: async (nameId) => {
                const res = await removeAlbumCredit(albumId, nameId);
                notifyMutateWarnings(res);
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
    }

    const pubWrap = panel.querySelector('[data-album-editor-chips="publisher"]');
    if (pubWrap) {
        const pubItems = asArray(album.publishers).map((p) => ({
            id: p.id,
            label: p.parent_name ? `${p.name} (${p.parent_name})` : p.name,
        }));

        chipHandles.publisher = createChipInput({
            container: pubWrap,
            items: pubItems,
            onSearch: async (q) => {
                const r = await searchPublishers(q);
                if (r === ABORTED || !r) return [];
                return r.map((p) => ({ id: p.id, label: p.name }));
            },
            onAdd: async (opt) => {
                const res = await addAlbumPublisher(
                    albumId,
                    opt.label,
                    opt.id ?? null,
                );
                notifyMutateWarnings(res);
                await refresh();
            },
            onRemove: async (pubId) => {
                const res = await removeAlbumPublisher(albumId, pubId);
                notifyMutateWarnings(res);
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

    // Restore open add-input and unfolded chip fields when refreshing the same album
    if (preservedState?.openFieldKey) {
        chipHandles[preservedState.openFieldKey]?.expand?.();
    }
    for (const key of preservedState?.unfoldedFields || []) {
        chipHandles[key]?.unfold?.();
    }

    // -- Add Song to Album --
    const addTrackWrap = panel.querySelector("[data-album-add-track]");
    if (addTrackWrap) {
        const linkedIds = new Set(asArray(album.songs).map((s) => s.id));
        createChipInput({
            container: addTrackWrap,
            items: [],
            onSearch: async (q) => {
                if (!q) return [];
                const r = await searchSongs(q);
                if (r === ABORTED || !r) return [];
                return r
                    .filter((s) => !linkedIds.has(s.id))
                    .slice(0, 25)
                    .map((s) => ({
                        id: s.id,
                        label: s.display_artist
                            ? `${s.display_title} - ${s.display_artist}`
                            : s.display_title,
                    }));
            },
            onAdd: async (opt) => {
                if (!opt.id) return;
                const res = await addSongAlbum(
                    opt.id,
                    albumId,
                    null,
                    null,
                    null,
                );
                notifyMutateWarnings(res);
                await refresh();
            },
            onRemove: async () => {},
            allowCreate: false,
            collapseOnAdd: true,
            placeholder: "Add song to album",
        });
    }

    // -- Track Disc / Track Number Inputs --
    panel.querySelectorAll("[data-track-field]").forEach((input) => {
        const field = input.dataset.trackField;
        const songId = input.dataset.songId;
        wireScalarInput(input, {
            numeric: true,
            blurSaves,
            onCommit: (val) =>
                updateSongAlbumLink(
                    songId,
                    albumId,
                    field === "track_number" ? val : undefined,
                    field === "disc_number" ? val : undefined,
                ),
            refresh,
        });
    });
}

export function renderAlbumDetailComplete(ctx, album) {
    const panel =
        ctx.elements?.detailPanel || document.getElementById("detail-panel");
    const albumId = album.id;
    const songs = asArray(album.songs);
    const missingSet = new Set((album.missing_fields || []).map((m) => m.name));

    // Preserve active chip input / unfolded chip fields when refreshing the same album
    let preservedState = null;
    if (
        panel?.querySelector(`[data-album-editor-id="${albumId}"]`)
    ) {
        const openFieldKey =
            panel
                .querySelector(".chip-input--expanded")
                ?.closest("[data-chip-field]")?.dataset.chipField || null;
        const unfoldedFields = [
            ...panel.querySelectorAll(
                ".editor-field.foldable.open[data-chip-field]",
            ),
        ].map((f) => f.dataset.chipField);
        preservedState = { openFieldKey, unfoldedFields };
    }

    const trackList = renderAlbumTrackList(songs, albumId);
    const expectedTotal = Math.max(
        songs.length,
        album.expected_track_count || 0,
        trackList.expectedTotal,
    );
    const trackListCount = songs.length
        ? `${songs.length}/${expectedTotal}`
        : "0";

    const suspectBadge = album.is_suspect_single
        ? `<span class="pill album-track-count suspect" title="Single with multiple tracks">Suspect Single</span>`
        : "";
    const suspectNotice = album.is_suspect_single
        ? `<div class="album-suspect-notice">Marked as Single with ${songs.length} tracks. Change Type above or unlink extra tracks.</div>`
        : "";

    ctx.showDetailPanel(`
        <div class="editor-body album-editor" data-album-editor-id="${albumId}">
            <div class="editor-scroll">
                <div class="editor-section">
                    <div class="editor-section-title">
                        <span>Album Metadata</span>
                        <span class="album-editor-header-meta">
                            ${suspectBadge}
                            <span class="pill mono">#${escapeHtml(albumId ?? "-")}</span>
                        </span>
                    </div>

                    <div class="editor-field${missingSet.has("title") ? " missing" : ""}" data-album-field="title">
                        <label class="editor-label" for="af-title">Title</label>
                        <div class="editor-input-row">
                            <input class="editor-input" id="af-title" data-album-scalar="title" data-album-id="${albumId}" type="text" value="${escapeHtml(album.title || "")}">
                            <button class="editor-case-btn" data-action="format-case" data-entity-type="album" data-entity-id="${albumId}" data-field="title" data-type="title" title="Title Case" type="button">T</button>
                            <button class="editor-case-btn" data-action="format-case" data-entity-type="album" data-entity-id="${albumId}" data-field="title" data-type="sentence" title="Sentence case" type="button">S</button>
                        </div>
                    </div>

                    <div class="editor-field${missingSet.has("artist") ? " missing" : ""}" data-chip-field="artist">
                        <label class="editor-label">Artist</label>
                        <div class="editor-chip-wrap" data-album-editor-chips="artist"></div>
                    </div>

                    <div class="editor-field${missingSet.has("publisher") ? " missing" : ""}" data-chip-field="publisher">
                        <label class="editor-label">Publisher</label>
                        <div class="editor-chip-wrap" data-album-editor-chips="publisher"></div>
                    </div>

                    <div class="editor-field${missingSet.has("type") ? " missing" : ""}" data-album-field="type">
                        <label class="editor-label" for="af-type">Type</label>
                        <select class="editor-input" id="af-type" data-album-type-select="${albumId}">
                            ${buildAlbumTypeOptionsHtml(album.album_type)}
                        </select>
                    </div>

                    <div class="editor-field${missingSet.has("year") ? " missing" : ""}" data-album-field="year">
                        <label class="editor-label" for="af-year">Year</label>
                        <div class="editor-input-row">
                            <input class="editor-input" id="af-year" data-album-scalar="release_year" data-album-id="${albumId}" type="number" value="${album.release_year ?? ""}">
                        </div>
                    </div>

                    ${renderOtherAlbumCredits(album.credits, albumId)}
                </div>

                <div class="editor-section">
                    <div class="editor-section-title">
                        <span>Track List (${trackListCount})</span>
                    </div>
                    ${suspectNotice}
                    <div class="album-add-track-wrap" data-album-add-track="${albumId}"></div>
                    ${trackList.html}
                </div>
            </div>

            <div class="action-sidebar">
                ${renderAlbumActionSidebar(album)}
            </div>
        </div>
    `);

    const livePanel =
        ctx.elements?.detailPanel || document.getElementById("detail-panel");
    if (livePanel) {
        wireAlbumEditor(ctx, livePanel, album, preservedState);
    }
}
