import {
    asArray,
    buildNavigateAttrs,
    escapeHtml,
    renderSongList,
    renderStatus,
    textOrDash,
} from "../components/utils.js";
import { renderEntityList, renderDetailLoading, renderDeleteSection } from "./entity_renderer.js";

function renderAlbumCredits(credits, albumId) {
    const items = asArray(credits);
    if (!items.length) {
        return '<div class="muted-note">No album credits linked</div>';
    }

    return `
        <div class="chip-list">
            ${items
                .map(
                    (credit) => `
                <span class="chip">
                    <button class="inline-link"
                            data-action="open-edit-modal"
                            data-chip-type="credit"
                            data-album-id="${albumId}"
                            data-item-id="${credit.name_id}">
                        ${escapeHtml(credit.display_name || credit.name || "-")}
                    </button>
                    <button class="chip-remove"
                            data-action="remove-album-credit"
                            data-album-id="${albumId}"
                            data-credit-id="${credit.name_id}"
                            title="Remove">✕</button>
                </span>
            `,
                )
                .join("")}
        </div>
    `;
}

function renderAlbumPublishers(publishers, albumId) {
    const items = asArray(publishers);
    if (!items.length) {
        return '<div class="muted-note">No album publishers linked</div>';
    }

    return `
        <div class="chip-list">
            ${items
                .map(
                    (publisher) => `
                <span class="chip publisher">
                    <button class="inline-link"
                            data-action="open-edit-modal"
                            data-chip-type="publisher"
                            data-item-id="${publisher.id}">
                        ${escapeHtml(publisher.parent_name ? `${publisher.name} (${publisher.parent_name})` : publisher.name)}
                    </button>
                    <button class="chip-remove"
                            data-action="remove-album-publisher"
                            data-album-id="${albumId}"
                            data-publisher-id="${publisher.id}"
                            title="Remove">✕</button>
                </span>
            `,
                )
                .join("")}
        </div>
    `;
}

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
        String(a.title || "").localeCompare(String(b.title || ""), undefined, { sensitivity: "base" });
    sorted.sort((a, b) => {
        if (sortKey === "tracks-desc") {
            return (b.song_count || 0) - (a.song_count || 0) || cmpTitle(a, b);
        }
        if (sortKey === "year-desc") {
            return (b.release_year || 0) - (a.release_year || 0) || cmpTitle(a, b);
        }
        if (sortKey === "artist-asc") {
            const aArt = a.display_artist || "";
            const bArt = b.display_artist || "";
            if (!aArt && bArt) return 1;
            if (aArt && !bArt) return -1;
            return aArt.localeCompare(bArt, undefined, { sensitivity: "base" }) || cmpTitle(a, b);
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

function renderAlbumRow(album, index) {
    const missingPills = (album.missing_fields || [])
        .map((m) => `<span class="pill miss" title="Missing: ${escapeHtml(m.name)}">${escapeHtml(m.pill)}</span>`)
        .join("");
    const typeClass = album.album_type
        ? ` ${escapeHtml(String(album.album_type).toLowerCase())}`
        : "";
    const typePill = album.album_type
        ? `<span class="pill album-type${typeClass}">${escapeHtml(album.album_type)}</span>`
        : "";
    const countClass = album.is_suspect_single
        ? " suspect"
        : (album.song_count || 0) > 1
          ? " multi"
          : "";
    const countPill = album.can_delete
        ? '<span class="pill unlinked album-track-count">0</span>'
        : `<span class="pill album-track-count${countClass}" title="${album.is_suspect_single ? "Single with multiple tracks" : "Linked tracks"}">${album.song_count}</span>`;

    return `
        <div class="entity-row album-row" data-action="select-result" data-index="${index}" data-selectable="true">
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
        renderRow: renderAlbumRow,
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

export function renderAlbumDetailLoading(ctx, album) {
    renderDetailLoading(
        ctx,
        album,
        "ALBUM",
        escapeHtml(album.title || "Untitled Album"),
        album.album_type ? ` • ${escapeHtml(String(album.album_type).toUpperCase())}` : "",
    );
}

export function renderAlbumDetailComplete(ctx, album) {
    const credits = asArray(album.credits);
    const songs = asArray(album.songs);
    const publishers = asArray(album.publishers);
    const albumId = album.id;

    ctx.showDetailPanel(`
        <div class="detail-header">
            <div class="detail-title">${escapeHtml(album.title || "Untitled Album")} <span class="pill mono">#${escapeHtml(album.id || "-")}</span></div>
            <div class="detail-subtitle">ALBUM${album.album_type ? ` • ${escapeHtml(String(album.album_type).toUpperCase())}` : ""}</div>
        </div>
        <div class="detail-content">
            <div class="detail-section">
                <div class="section-title">Overview</div>
                <div class="meta-grid">
                    <div class="meta-item"><div class="meta-label">Artist</div><div class="meta-value">${album.display_artist ? `<button class="inline-link" ${buildNavigateAttrs("artists", album.display_artist)}>${escapeHtml(album.display_artist)}</button>` : "-"}</div></div>
                    <div class="meta-item"><div class="meta-label">Year</div><div class="meta-value">${textOrDash(album.release_year)}</div></div>
                    <div class="meta-item"><div class="meta-label">Type</div><div class="meta-value">${textOrDash(album.album_type)}</div></div>
                    <div class="meta-item"><div class="meta-label">Songs</div><div class="meta-value">${escapeHtml(album.song_count || 0)}</div></div>
                </div>
            </div>

            <div class="detail-section">
                <div class="section-title">
                    <span>Publishers</span>
                    <button type="button" class="btn add small" data-action="open-link-modal" data-modal-type="album-publishers" data-album-id="${albumId}">+ Add</button>
                </div>
                ${renderAlbumPublishers(publishers, albumId)}
            </div>

            <div class="detail-section">
                <div class="section-title">
                    <span>Album Credits</span>
                    <button type="button" class="btn add small" data-action="open-link-modal" data-modal-type="album-credits" data-album-id="${albumId}">+ Add</button>
                </div>
                ${renderAlbumCredits(credits, albumId)}
            </div>

            <div class="detail-section">
                <div class="section-title">Track List (${songs.length})</div>
                ${renderSongList(songs)}
            </div>



            ${renderDeleteSection("delete-album", albumId, album.can_delete, "Cannot delete — album has songs")}
        </div>
    `);
}
