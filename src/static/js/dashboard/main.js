import {
    ABORTED,
    abortAllSearches,
    fetchAppConfig,
    getAuditIntegrity,
    fetchId3Frames,
    fetchRoles,
    fetchValidationRules,
    getAcceptedFormats,
    getAlbumDetail,
    getArtistAlbums,
    getArtistSongs,
    getArtistTree,
    getCatalogSong,
    getMultiView,
    getIngestStatus,
    getDeletedSong,
    getPublisherDetail,
    getPublisherSongs,
    getSongDetail,
    getTagDetail,
    getTagSongs,
    isAbortError,
    fetchSettings,
    resetIngestStatus,
    filterSongs,
    searchAlbums,
    searchArtists,
    searchPublishers,
    searchTags,
    syncJazlerLinks,
} from "./api.js";
import { initToastSystem, showToast } from "./components/toast.js";
import { basename, isModalOpen, renderEmptyState } from "./components/utils.js";
import { FilterSidebarHandler } from "./handlers/filter_sidebar.js";
import { NavigationHandler } from "./handlers/navigation.js";
import { SongActionsHandler, updateSyncLed } from "./handlers/song_actions.js";
import { WebSearchHandler } from "./handlers/web_search.js";
import {
    patchAlbumRow,
    renderAlbumDetailComplete,
    renderAlbumDetailLoading,
    renderAlbums,
} from "./renderers/albums.js";
import {
    renderArtistDetailComplete,
    renderArtistDetailLoading,
    renderArtists,
} from "./renderers/artists.js";
import {
    handleIngestDrop,
    INGEST_RESULTS_LIST_ID,
    insertPendingCard,
    resolvePendingCard,
    trackIngestResult,
} from "./renderers/ingestion.js";
import {
    renderPublisherDetailComplete,
    renderPublisherDetailLoading,
    renderPublishers as renderPublisherResults,
} from "./renderers/publishers.js";
import {
    captureUnfoldedChipFields,
    renderActionSidebar,
    renderDeletedSongView,
    renderSongEditorEmpty,
    renderSongEditorMulti,
    renderSongEditorV2,
    updateEditorFileButton,
    updateEditorJazlerStatus,
    wireChipInputs,
    wireDriftIndicators,
    wireScalarInputs,
} from "./renderers/song_editor.js";
import {
    renderSongs,
    patchSongRow,
    setActiveStatusFilters,
} from "./renderers/songs.js";
import { renderAuditLog } from "./renderers/audit_log.js";
import {
    renderTagDetailComplete,
    renderTagDetailLoading,
    renderTags,
} from "./renderers/tags.js";

const elements = {
    searchInput: document.getElementById("searchInput"),
    searchClear: document.getElementById("searchClear"),
    resultsContainer: document.getElementById("results-container"),
    detailPanel: document.getElementById("detail-panel"),
    totalCount: document.getElementById("total-count"),
    totalLabel: document.getElementById("total-label"),
    matchCount: document.getElementById("match-count"),
    statSep: document.getElementById("stat-sep"),
    deepSearchToggle: document.getElementById("deepSearchToggle"),
    songsWorkspace: document.getElementById("songs-workspace"),
    entityWorkspace: document.getElementById("entity-workspace"),
    ingestWorkspace: document.getElementById("ingest-workspace"),
    logWorkspace: document.getElementById("log-workspace"),
};

const state = {
    cachedSongs: [],
    cachedIdentities: [],
    cachedAlbums: [],
    cachedPublishers: [],
    cachedTags: [],
    cachedIngestResults: [], // Persistent storage for ingestion results
    displayedItems: [], // Track currently displayed items in visual order (for keyboard nav)
    debounceTimer: null,
    currentQuery: "",
    totalLibraryCount: 0,
    selectedIndex: -1, // focus cursor: last clicked/arrowed-to row
    selectedSongIds: new Set(), // selection: highlighted rows (songs mode)
    selectionAnchor: -1, // range anchor: last non-shift selection action
    isDeep: false,
    validationRules: null,
    id3Frames: null,
    allRoles: [],
    activeSong: null,
    activeSongDiff: null,
    activeSongRawTags: null,
    currentMode: "songs", // Renaming activeView to currentMode for consistency
    successCount: 0,
    actionCount: 0,
    pendingCount: 0,
    uploadPct: null,
    lastSearch: "",
    allowedExtensions: [],
    searchEngines: {},
    settings: {},
    chipHandles: null,
    scalarHandles: null,
};

const modeConfig = {
    songs: {
        placeholder: "Search songs, artists, albums...",
        noun: "song",
        fetcher: null,
        renderer: renderSongs,
    },
    albums: {
        placeholder: "Search albums...",
        noun: "album",
        fetcher: searchAlbums,
        renderer: renderAlbums,
    },
    artists: {
        placeholder: "Search artists and aliases...",
        noun: "artist",
        fetcher: searchArtists,
        renderer: renderArtists,
    },
    publishers: {
        placeholder: "Search music publishers...",
        noun: "publisher",
        fetcher: searchPublishers,
        renderer: renderPublisherResults,
    },
    tags: {
        placeholder: "Search tags...",
        noun: "tag",
        fetcher: searchTags,
        renderer: renderTags,
    },
    ingest: {
        placeholder: "Enter full file path on the server...",
        noun: "ingestion task",
        fetcher: async () => [],
        renderer: (ctx) => {
            import("./renderers/ingestion.js").then((m) =>
                m.renderIngestionPanel(ctx),
            );
        },
    },
    log: {
        placeholder: "",
        noun: "entry",
        fetcher: async () => [],
        renderer: (ctx) => renderAuditLog(ctx),
    },
};

let detailController = null;
let activeDetailKey = null;

const ctx = {
    elements,
    getState: () => state,
    setState(patch) {
        Object.assign(state, patch);
    },
    refreshActiveDetail,
    refreshActiveAlbum,
    updateResultsSummary(count, singular) {
        if (!state.currentQuery && !filterSidebar.hasActiveFilters()) {
            state.totalLibraryCount = count;
        } else if (state.totalLibraryCount === 0) {
            // Filters active on load — fetch unfiltered total in background
            filterSongs({}, "")
                .then((result) => {
                    const items = result?.songs;
                    if (Array.isArray(items)) {
                        state.totalLibraryCount = items.length;
                        elements.totalCount.textContent = String(items.length);
                        elements.totalCount.style.display = "";
                        elements.statSep.style.display = "";
                    }
                })
                .catch(() => {});
        }
        const isFiltered =
            (state.currentQuery || filterSidebar.hasActiveFilters()) &&
            count !== state.totalLibraryCount;
        elements.matchCount.textContent = String(count);
        elements.totalCount.textContent = String(state.totalLibraryCount);
        elements.totalLabel.textContent = `${singular.charAt(0).toUpperCase()}${singular.slice(1)}s`;
        elements.totalCount.style.display = isFiltered ? "" : "none";
        elements.statSep.style.display = isFiltered ? "" : "none";
    },
    clearSongEditorV2() {
        state.activeSong = null;
        state.activeSongDiff = null;
        state.activeSongRawTags = null;
        renderSongEditorEmpty();
    },
    async refreshActiveSongV2(songId) {
        const fresh = await getCatalogSong(songId);

        // Detect structural changes that require a full re-render
        const old = state.activeSong;
        const structuralChange =
            !old ||
            fresh.albums?.length !== old.albums?.length ||
            fresh.credits?.length !== old.credits?.length ||
            fresh.publishers?.length !== old.publishers?.length;

        state.activeSong = fresh;

        // Keep the list row (badges, artist, title) in sync with the edit. The
        // row reads from the slim cache, which a full re-fetch would otherwise
        // be needed to refresh; patchSongRow copies the changed fields across.
        patchSongRow(ctx, fresh);

        if (structuralChange) {
            // Preserve which chip field was actively being edited so a structural
            // re-render (e.g. after adding a credit) doesn't collapse it shut.
            const openFieldKey =
                document
                    .querySelector("#editor-panel .chip-input--expanded")
                    ?.closest("[data-chip-field]")?.dataset.chipField || null;
            // Same idea for fold: don't re-collapse fields the user unfolded.
            const unfoldedFields = captureUnfoldedChipFields();

            // Full re-render to handle new cards/structure
            renderSongEditorV2(fresh, state.activeSongDiff, state.activeSongRawTags);
            state.chipHandles = wireChipInputs(
                fresh,
                () => ctx.refreshActiveSongV2(fresh.id),
                state.onSplit,
                {...state.validationRules, ...state.settings},
                state.onSplitPublisher,
            );
            state.scalarHandles = wireScalarInputs(
                fresh,
                {...state.validationRules, ...state.settings},
                () => ctx.refreshActiveSongV2(fresh.id),
            );
            state.chipHandles.expandField(openFieldKey);
            for (const key of unfoldedFields) state.chipHandles.unfoldField(key);
        }

        renderActionSidebar(fresh, {
            searchEngines: state.searchEngines,
            defaultSearchEngine: state.settings?.default_search_engine,
        });

        // The DB just changed — the cached diff is stale. Show "checking" and
        // refetch the file-side state in the background.
        state.activeSongDiff = null;
        state.activeSongRawTags = null;
        updateSyncLed(fresh.id, null);
        wireDriftIndicators(null);
        getSongDetail(fresh)
            .catch(() => null)
            .then((fileData) => {
                if (!fileData || state.activeSong?.id !== fresh.id) return;
                state.activeSongDiff = fileData.diff || {};
                state.activeSongRawTags = fileData.raw_tags || {};
                wireDriftIndicators(state.activeSongDiff);
                updateSyncLed(fresh.id, state.activeSongDiff);
            });

        if (!structuralChange && state.chipHandles && state.scalarHandles) {
            updateEditorJazlerStatus(fresh);
            updateEditorFileButton(fresh);
            // Surgical updates for performance and focus preservation
            for (const field of [
                "media_name",
                "media_path",
                "year",
                "bpm",
                "genre",
                "is_reviewed",
            ]) {
                state.scalarHandles.updateField(field, fresh[field]);
            }
            for (const field of [
                "performer",
                "composer",
                "lyricist",
                "producer",
                "publisher",
                "tags",
                "album",
            ]) {
                state.chipHandles.updateField(field, fresh);
            }
        }

        // Sync scalar inputs (Title, Year, etc.)
        if (state.scalarHandles?.updateField) {
            for (const field of [
                "media_name",
                "year",
                "bpm",
                "isrc",
                "notes",
            ]) {
                state.scalarHandles.updateField(field, fresh[field]);
            }
        }
    },
    performSearch: (query) => {
        if (
            state.currentMode === "songs" &&
            filterSidebar?.hasActiveFilters()
        ) {
            filterSidebar.reapply();
        } else {
            performSearch(query);
        }
    },
    reloadFilters: () => filterSidebar.load(state.currentQuery),
    syncIngestBadges: async () => {
        try {
            const status = await getIngestStatus();
            updateIngestBadges({
                success: status.success,
                action: status.action,
                pending: status.pending,
            });
        } catch (e) {
            console.error("Ingest sync failed", e);
        }
    },
    showDetailPanel(html) {
        elements.detailPanel.innerHTML = html;
        elements.detailPanel.style.display = "";
    },
    hideDetailPanel() {
        elements.detailPanel.innerHTML =
            '<div class="entity-detail-empty">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg>' +
            '<div class="entity-detail-empty-title">Nothing selected</div>' +
            '<div class="entity-detail-empty-sub">Choose an item from the list to see details</div>' +
            "</div>";
        elements.detailPanel.style.display = "";
    },
    showBanner(msg, type = "error") {
        const banner = document.createElement("div");
        banner.className = `ui-banner ui-banner-${type}`;
        banner.textContent = msg;

        // Find existing banner and remove it
        const existing = elements.detailPanel.querySelector(".ui-banner");
        if (existing) existing.remove();

        elements.detailPanel.prepend(banner);

        // Auto-remove if success
        if (type === "success") {
            setTimeout(() => banner.remove(), 4000);
        }
    },
    applySettings(settings) {
        Object.assign(state.settings, settings);
        if (state.activeSong && !state.multiSelectIds) {
            renderActionSidebar(state.activeSong, {
                searchEngines: state.searchEngines,
                defaultSearchEngine: state.settings.default_search_engine,
            });
            updateSyncLed(state.activeSong.id, state.activeSongDiff);
        }
    },
    switchMode,
    navigate,
    getActiveList,
    openSelectedResult,
    openEntityAtIndex,
    applySongSelection,
    selectAllSongs,
    clearSongEditor() {
        state.multiSelectIds = null;
        state.activeSong = null;
        state.activeSongDiff = null;
        state.activeSongRawTags = null;
        renderSongEditorEmpty();
    },
    async refreshMultiEditor() {
        const songIds = state.multiSelectIds;
        if (!songIds) return;
        const fresh = await getMultiView(songIds);
        renderSongEditorMulti(fresh, songIds, {...state.validationRules, ...state.settings});
    },
    updateSelection,
    updateIngestBadges,
    updateCachedIngestResult(stagedPath, patch) {
        const idx = state.cachedIngestResults.findIndex(
            (r) =>
                r.stagedPath === stagedPath ||
                (r.stagedPath === null && r.path === stagedPath),
        );
        if (idx >= 0) {
            state.cachedIngestResults[idx].result = {
                ...state.cachedIngestResults[idx].result,
                ...patch,
            };
        }
    },
    abortDetailRequest,
    getActiveDetailKey: () => activeDetailKey,
};

const songActions = new SongActionsHandler(ctx);
const navigationHandler = new NavigationHandler(
    ctx,
    elements,
    elements.searchInput,
);
navigationHandler.setupKeyboardHandler(songActions);
const webSearchHandler = new WebSearchHandler(ctx);
webSearchHandler.setupListeners();

async function doSongSearch() {
    const search = filterSidebar.getState();
    // Mirror the active status filters so an edit that moves a song out of the
    // current bucket can tombstone its row (see patchSongRow).
    setActiveStatusFilters(search.filters.statuses || []);
    const request = filterSongs(search, state.currentQuery);
    try {
        const result = await request;
        if (result === ABORTED) return;
        setActiveCache("songs", result.songs);
        renderSongs(ctx, result.songs, result.hidden);
    } catch (err) {
        elements.resultsContainer.innerHTML = renderEmptyState(`Error: ${err.message}`);
    }
}

const filterSidebar = new FilterSidebarHandler({
    ...ctx,
    onSearch: () => doSongSearch(),
});
filterSidebar.setupListeners();
const filterLoadPromise = filterSidebar.load();

function getActiveList() {
    if (state.currentMode === "songs") {
        return state.cachedSongs;
    }
    if (state.currentMode === "albums") {
        return state.cachedAlbums;
    }
    if (state.currentMode === "artists") {
        return state.cachedIdentities;
    }
    if (state.currentMode === "tags") {
        return state.cachedTags;
    }
    return state.cachedPublishers;
}

function setActiveCache(mode, items) {
    if (mode === "songs") {
        state.cachedSongs = items;
    } else if (mode === "albums") {
        state.cachedAlbums = items;
    } else if (mode === "artists") {
        state.cachedIdentities = items;
    } else if (mode === "tags") {
        state.cachedTags = items;
    } else {
        state.cachedPublishers = items;
    }
}

function syncModeUi() {
    document.querySelectorAll(".mode-tab").forEach((button) => {
        button.classList.toggle(
            "active",
            button.dataset.mode === state.currentMode,
        );
    });
    elements.searchInput.placeholder =
        modeConfig[state.currentMode].placeholder;

    const mode = state.currentMode;
    const isSongs = mode === "songs";
    const isIngest = mode === "ingest";
    const isLog = mode === "log";
    const isEntity = !isSongs && !isIngest && !isLog;

    elements.songsWorkspace?.classList.toggle("active", isSongs);
    elements.entityWorkspace?.classList.toggle("active", isEntity);
    elements.ingestWorkspace?.classList.toggle("active", isIngest);
    elements.logWorkspace?.classList.toggle("active", isLog);

    if (isSongs) renderSongEditorEmpty();
}

function updateSelection() {
    const songListPanel = document.getElementById("song-list-panel");
    const songsWorkspaceActive = document
        .getElementById("songs-workspace")
        ?.classList.contains("active");
    if (songListPanel && songsWorkspaceActive) {
        const rows = songListPanel.querySelectorAll("[data-selectable='true']");
        rows.forEach((row, index) => {
            row.classList.toggle(
                "selected",
                state.selectedSongIds.has(Number(row.dataset.id)),
            );
            row.classList.toggle("focused", index === state.selectedIndex);
        });
        if (state.selectedIndex >= 0 && state.selectedIndex < rows.length) {
            rows[state.selectedIndex].scrollIntoView({ block: "nearest" });
        }
        return;
    }

    const cards = elements.resultsContainer.querySelectorAll(
        "[data-selectable='true']",
    );
    cards.forEach((card, index) => {
        card.classList.toggle("active", index === state.selectedIndex);
    });

    if (state.selectedIndex >= 0 && state.selectedIndex < cards.length) {
        cards[state.selectedIndex].scrollIntoView({ block: "nearest" });
    }
}

function abortDetailRequest() {
    if (detailController) {
        detailController.abort();
    }
    detailController = null;
    activeDetailKey = null;
}

function beginDetailRequest(mode, id) {
    abortDetailRequest();
    detailController = new AbortController();
    activeDetailKey = `${mode}:${id}`;
    return { signal: detailController.signal };
}

function isActiveDetail(mode, id) {
    return state.currentMode === mode && activeDetailKey === `${mode}:${id}`;
}

async function performSearch(query = state.currentQuery) {
    const mode = state.currentMode;
    const { fetcher, renderer } = modeConfig[mode];
    state.currentQuery = query;
    try {
        const items = await fetcher(query, state.isDeep);
        if (
            items === ABORTED ||
            mode !== state.currentMode ||
            query !== state.currentQuery
        ) {
            return;
        }

        setActiveCache(mode, items);
        renderer(ctx, items);
    } catch (error) {
        if (isAbortError(error)) {
            return;
        }
        elements.resultsContainer.innerHTML = renderEmptyState(
            `Error: ${error.message}`,
        );
        elements.totalCount.textContent = "0";
        elements.matchCount.textContent = "0";
    }
}

async function switchMode(mode) {
    if (!modeConfig[mode]) {
        return;
    }

    clearTimeout(state.debounceTimer);
    abortAllSearches();
    abortDetailRequest();
    state.currentMode = mode;
    state.currentQuery = "";
    state.selectedIndex = -1;
    state.selectedSongIds = new Set();
    state.selectionAnchor = -1;

    elements.searchInput.value = "";
    syncSearchClear();
    syncModeUi();
    ctx.hideDetailPanel();
    if (mode === "songs") {
        filterSidebar.load("");
        doSongSearch();
    } else {
        performSearch("");
    }
}

function navigate(mode, query = "") {
    clearTimeout(state.debounceTimer);
    abortAllSearches();
    abortDetailRequest();
    state.currentMode = mode;
    state.currentQuery = String(query || "").trim();
    state.selectedIndex = -1;
    state.selectedSongIds = new Set();
    state.selectionAnchor = -1;
    elements.searchInput.value = state.currentQuery;
    syncSearchClear();
    syncModeUi();
    ctx.hideDetailPanel();
    if (mode === "songs") {
        filterSidebar.load(state.currentQuery);
        doSongSearch();
    } else {
        performSearch(state.currentQuery);
    }
    elements.searchInput.focus();
}

async function openAlbumDetail(album) {
    const request = beginDetailRequest("albums", album.id);
    renderAlbumDetailLoading(ctx, album);

    const [albumResult] = await Promise.allSettled([
        getAlbumDetail(album.id, { signal: request.signal }),
    ]);

    if (albumResult.status === "rejected" && isAbortError(albumResult.reason)) {
        return;
    }
    if (!isActiveDetail("albums", album.id)) {
        return;
    }
    if (albumResult.status === "rejected") {
        ctx.showDetailPanel(
            '<div class="detail-content"><div class="file-status missing">Failed to load album details.</div></div>',
        );
        return;
    }

    renderAlbumDetailComplete(ctx, albumResult.value);
}

async function refreshActiveAlbum(albumId) {
    if (!isActiveDetail("albums", albumId)) return;
    try {
        const fresh = await getAlbumDetail(albumId);
        if (!isActiveDetail("albums", albumId)) return;
        patchAlbumRow(ctx, fresh);
        renderAlbumDetailComplete(ctx, fresh);
    } catch (err) {
        if (!isAbortError(err)) {
            showToast(`Refresh failed: ${err.message}`, "error", 4000);
        }
    }
}

async function openArtistDetail(artist) {
    const request = beginDetailRequest("artists", artist.id);
    renderArtistDetailLoading(ctx, artist);

    const [treeResult, songsResult, albumsResult] = await Promise.allSettled([
        getArtistTree(artist.id, { signal: request.signal }),
        getArtistSongs(artist.id, { signal: request.signal }),
        getArtistAlbums(artist.id, { signal: request.signal }),
    ]);

    if (
        (treeResult.status === "rejected" && isAbortError(treeResult.reason)) ||
        (songsResult.status === "rejected" && isAbortError(songsResult.reason)) ||
        (albumsResult.status === "rejected" && isAbortError(albumsResult.reason))
    ) {
        return;
    }
    if (!isActiveDetail("artists", artist.id)) {
        return;
    }
    if (songsResult.status === "rejected") {
        ctx.showDetailPanel(
            '<div class="detail-content"><div class="file-status missing">Failed to load artist details.</div></div>',
        );
        return;
    }

    const tree = treeResult.status === "fulfilled" ? treeResult.value : artist;
    const albums = albumsResult.status === "fulfilled" ? albumsResult.value : [];
    renderArtistDetailComplete(ctx, tree, songsResult.value, albums);
}

async function openPublisherDetail(publisher) {
    const request = beginDetailRequest("publishers", publisher.id);
    renderPublisherDetailLoading(ctx, publisher);

    const [publisherResult, songsResult] = await Promise.allSettled([
        getPublisherDetail(publisher.id, { signal: request.signal }),
        getPublisherSongs(publisher.id, { signal: request.signal }),
    ]);

    if (
        (publisherResult.status === "rejected" &&
            isAbortError(publisherResult.reason)) ||
        (songsResult.status === "rejected" && isAbortError(songsResult.reason))
    ) {
        return;
    }
    if (!isActiveDetail("publishers", publisher.id)) {
        return;
    }
    if (songsResult.status === "rejected") {
        ctx.showDetailPanel(
            '<div class="detail-content"><div class="file-status missing">Failed to load repertoire.</div></div>',
        );
        return;
    }

    const fullPublisher =
        publisherResult.status === "fulfilled"
            ? publisherResult.value
            : publisher;
    renderPublisherDetailComplete(ctx, fullPublisher, songsResult.value);
}

async function openTagDetail(tag) {
    const request = beginDetailRequest("tags", tag.id);
    renderTagDetailLoading(ctx, tag);

    const [tagResult, songsResult] = await Promise.allSettled([
        getTagDetail(tag.id, { signal: request.signal }),
        getTagSongs(tag.id, { signal: request.signal }),
    ]);

    if (
        (tagResult.status === "rejected" && isAbortError(tagResult.reason)) ||
        (songsResult.status === "rejected" && isAbortError(songsResult.reason))
    ) {
        return;
    }
    if (!isActiveDetail("tags", tag.id)) {
        return;
    }
    if (songsResult.status === "rejected") {
        ctx.showDetailPanel(
            '<div class="detail-content"><div class="file-status missing">Failed to load songs.</div></div>',
        );
        return;
    }

    const fullTag = tagResult.status === "fulfilled" ? tagResult.value : tag;
    renderTagDetailComplete(ctx, fullTag, songsResult.value);
}

function refreshActiveDetail() {
    if (!activeDetailKey) return;
    const [mode, id] = activeDetailKey.split(":");
    if (mode === "songs") {
        ctx.refreshActiveSongV2(id);
        return;
    }
    if (mode === "albums") {
        refreshActiveAlbum(id);
        return;
    }
    const list = getActiveList();
    const item = list.find((i) => String(i.id) === id);
    if (!item) return;
    if (mode === "artists") openArtistDetail(item);
    else if (mode === "tags") openTagDetail(item);
    else if (mode === "publishers") openPublisherDetail(item);
}

async function openSelectedResult(index) {
    const items = getActiveList();
    const selected = items[index];
    if (!selected) {
        return;
    }

    if (
        state.currentMode === "songs" &&
        document.getElementById("songs-workspace")?.classList.contains("active")
    ) {
        state.multiSelectIds = null;
        // Keep the highlighted selection in step when opened outside the
        // selection flow (e.g. programmatic refresh paths)
        if (
            state.selectedSongIds.size !== 1 ||
            !state.selectedSongIds.has(selected.id)
        ) {
            state.selectedSongIds = new Set([selected.id]);
            updateSelection();
        }
        const request = beginDetailRequest("songs", selected.id);

        // Deleted songs have no credits/albums/tags left (hard-deleted at
        // delete time) and usually no backing file, so they get a separate
        // bare read-only view instead of the full song editor.
        if (selected.is_deleted) {
            const deleted = await getDeletedSong(selected.id, {
                signal: request.signal,
            }).catch((e) => {
                if (!isAbortError(e)) throw e;
                return null;
            });
            if (!deleted || !isActiveDetail("songs", selected.id)) return;
            state.activeSong = null;
            state.activeSongDiff = null;
            state.activeSongRawTags = null;
            renderDeletedSongView(deleted);
            return;
        }

        const result = await getCatalogSong(selected.id, {
            signal: request.signal,
        }).catch((e) => {
            if (!isAbortError(e)) throw e;
            return null;
        });
        if (!result || !isActiveDetail("songs", selected.id)) return;
        state.activeSong = result;
        state.activeSongDiff = null;
        state.activeSongRawTags = null;
        renderSongEditorV2(result, null, null);
        renderActionSidebar(result, {
            searchEngines: state.searchEngines,
            defaultSearchEngine: state.settings?.default_search_engine,
        });
        updateSyncLed(result.id, null);
        state.scalarHandles = wireScalarInputs(
            result,
            {...state.validationRules, ...state.settings},
            () => {
                ctx.refreshActiveSongV2(result.id);
            },
        );
        state.onSplit = async ({ songId, text, role, creditId }) => {
            const { openSplitterModal } = await import(
                "./components/splitter_modal.js"
            );
            openSplitterModal({
                songId,
                text,
                target: "credits",
                classification: role,
                remove: { type: "credit", id: creditId },
                separators: state.validationRules?.credit_separators || [],
                onConfirm: async () => {
                    await ctx.refreshActiveSongV2(songId);
                },
            });
        };
        state.onSplitPublisher = async ({ songId, text, publisherId }) => {
            const { openSplitterModal } = await import(
                "./components/splitter_modal.js"
            );
            openSplitterModal({
                songId,
                text,
                target: "publishers",
                classification: null,
                remove: { type: "publisher", id: publisherId },
                separators: state.validationRules?.credit_separators || [],
                onConfirm: async () => {
                    await ctx.refreshActiveSongV2(songId);
                },
            });
        };
        state.chipHandles = wireChipInputs(
            result,
            () => {
                ctx.refreshActiveSongV2(result.id);
            },
            state.onSplit,
            {...state.validationRules, ...state.settings},
            state.onSplitPublisher,
        );

        getSongDetail(state.activeSong, { signal: request.signal })
            .catch(() => null)
            .then((fileData) => {
                if (!fileData || !isActiveDetail("songs", selected.id)) return;
                state.activeSongDiff = fileData.diff || {};
                state.activeSongRawTags = fileData.raw_tags || {};
                renderSongEditorV2(
                    state.activeSong,
                    state.activeSongDiff,
                    state.activeSongRawTags,
                );
                state.scalarHandles = wireScalarInputs(
                    state.activeSong,
                    {...state.validationRules, ...state.settings},
                    () => {
                        ctx.refreshActiveSongV2(state.activeSong.id);
                    },
                );
                state.chipHandles = wireChipInputs(
                    state.activeSong,
                    () => {
                        ctx.refreshActiveSongV2(state.activeSong.id);
                    },
                    state.onSplit,
                    {...state.validationRules, ...state.settings},
                    state.onSplitPublisher,
                );
                wireDriftIndicators(state.activeSongDiff);
                updateSyncLed(state.activeSong.id, state.activeSongDiff);
            });
    } else if (state.currentMode === "albums") {
        await openAlbumDetail(selected);
    } else if (state.currentMode === "artists") {
        await openArtistDetail(selected);
    } else if (state.currentMode === "tags") {
        await openTagDetail(selected);
    } else {
        await openPublisherDetail(selected);
    }
}

/**
 * Updates the Triple-Badge system on the Ingest tab.
 * @param {Object} counts - {success?, action?, pending?} deltas or absolute values
 * @param {boolean} replace - If true, replaces the counts instead of adding
 */
function updateIngestBadges(counts = {}) {
    const tab = document.querySelector(".mode-tab[data-mode='ingest']");
    if (!tab) return;

    // Sync state (Absolute only, NO MATH)
    state.successCount = counts.success ?? state.successCount;
    state.actionCount = counts.action ?? state.actionCount;
    state.pendingCount = counts.pending ?? state.pendingCount;
    if ("currentFile" in counts) state.ingestCurrentFile = counts.currentFile;
    if ("uploadPct" in counts) state.uploadPct = counts.uploadPct;

    // Remove old badge container
    tab.querySelector(".ingest-badge-container")?.remove();

    const total = state.pendingCount + state.successCount + state.actionCount;
    if (total === 0 && !state.ingestCurrentFile && state.uploadPct === null) return;

    const container = document.createElement("div");
    container.className = "ingest-badge-container";

    if (state.uploadPct !== null) {
        const b = document.createElement("span");
        b.className = "ingest-badge uploading";
        b.title = "Uploading files...";
        b.textContent = `${state.uploadPct}%`;
        container.appendChild(b);
    }

    if (state.ingestCurrentFile) {
        const currentFile = state.ingestCurrentFile;
        const ext = currentFile.split(".").pop()?.toUpperCase() || "";
        const b = document.createElement("span");
        b.className = "ingest-badge pending";
        b.title = `Processing: ${currentFile}`;
        b.textContent = ext ? `${ext}…` : "…";
        container.appendChild(b);

        if (state.pendingCount > 0) {
            const p = document.createElement("span");
            p.className = "ingest-badge pending";
            p.title = `${state.pendingCount} more files in queue`;
            p.textContent = String(state.pendingCount);
            container.appendChild(p);
        }
    } else if (state.pendingCount > 0) {
        const b = document.createElement("span");
        b.className = "ingest-badge pending";
        b.title = `${state.pendingCount} files currently processing`;
        b.textContent = String(state.pendingCount);
        container.appendChild(b);
    }

    if (state.successCount > 0) {
        const b = document.createElement("span");
        b.className = "ingest-badge success";
        b.title = `${state.successCount} new songs added — click to refresh the library`;
        b.dataset.action = "refresh-results";
        b.textContent = `↺ ${state.successCount}`;
        container.appendChild(b);
    }

    if (state.actionCount > 0) {
        const b = document.createElement("span");
        b.className = "ingest-badge danger";
        b.title = `${state.actionCount} songs need attention`;
        b.textContent = String(state.actionCount);
        container.appendChild(b);
    }

    tab.appendChild(container);
}

async function setupHeaderDropZone() {
    const tab = document.querySelector(".mode-tab[data-mode='ingest']");
    if (!tab) return;

    tab.addEventListener("dragover", (e) => {
        e.preventDefault();
        tab.classList.add("drop-target");
    });

    tab.addEventListener("dragleave", (e) => {
        if (!tab.contains(e.relatedTarget)) {
            tab.classList.remove("drop-target");
        }
    });

    tab.addEventListener("drop", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        tab.classList.remove("drop-target");

        const items = e.dataTransfer?.items;
        if (!items || items.length === 0) return;

        await handleIngestDrop(items, state.allowedExtensions, {
            onCollected(count) {
                updateIngestBadges({ pending: count, uploadPct: 0 });
            },
            onUploadProgress(loaded, total) {
                const pct = total > 0 ? Math.round((loaded / total) * 100) : 0;
                updateIngestBadges({ uploadPct: pct });
            },
            onEmpty() {
                updateIngestBadges({ uploadPct: null });
                showToast("No valid audio files found in drop", "error", 3000);
            },
            onStarted(update) {
                updateIngestBadges({ uploadPct: null, currentFile: update.filename });
                insertPendingCard(
                    INGEST_RESULTS_LIST_ID,
                    update.filename,
                    update.is_wav,
                );
            },
            onUpdate(update) {
                updateIngestBadges({
                    success: update.success,
                    action: update.action,
                    pending: update.pending,
                    currentFile: null,
                });
                const res = update.last_result;
                if (res) {
                    const fileName =
                        basename(res.song?.source_path) ||
                        basename(res.staged_path) ||
                        "Unknown";
                    resolvePendingCard(
                        INGEST_RESULTS_LIST_ID,
                        res,
                        fileName,
                        update.filename,
                    );
                    trackIngestResult(res, fileName, { getState: () => state });
                    const title = res.display_title || "Unknown File";
                    const severity = res.status_severity || "error";
                    const duration =
                        severity === "error"
                            ? 5000
                            : severity === "success"
                              ? 2000
                              : 3000;
                    showToast(
                        `${res.status_label}: ${title}`,
                        severity,
                        duration,
                    );
                }
            },
            onError(err) {
                updateIngestBadges({ uploadPct: null });
                console.error("Ingestion failed:", err);
                showToast("Could not add music files: " + err.message, "error", 5000);
            },
        });
    });
}

async function setupSongsWorkspaceDropZone() {
    const workspace = document.getElementById("songs-workspace");
    if (!workspace) return;

    workspace.addEventListener("dragover", (e) => {
        if (state.currentMode !== "songs") return;
        e.preventDefault();
        workspace.classList.add("drop-target");
    });

    workspace.addEventListener("dragleave", (e) => {
        if (!workspace.contains(e.relatedTarget)) {
            workspace.classList.remove("drop-target");
        }
    });

    workspace.addEventListener("drop", async (e) => {
        if (state.currentMode !== "songs") return;
        e.preventDefault();
        e.stopPropagation();
        workspace.classList.remove("drop-target");

        const items = e.dataTransfer?.items;
        if (!items || items.length === 0) return;

        await handleIngestDrop(items, state.allowedExtensions, {
            onCollected(count) {
                updateIngestBadges({ pending: count, uploadPct: 0 });
            },
            onUploadProgress(loaded, total) {
                const pct = total > 0 ? Math.round((loaded / total) * 100) : 0;
                updateIngestBadges({ uploadPct: pct });
            },
            onEmpty() {
                updateIngestBadges({ uploadPct: null });
                showToast("No valid audio files found in drop", "error", 3000);
            },
            onStarted(update) {
                updateIngestBadges({ uploadPct: null, currentFile: update.filename });
                insertPendingCard(
                    INGEST_RESULTS_LIST_ID,
                    update.filename,
                    update.is_wav,
                );
            },
            onUpdate(update) {
                updateIngestBadges({
                    success: update.success,
                    action: update.action,
                    pending: update.pending,
                    currentFile: null,
                });
                const res = update.last_result;
                if (res) {
                    const fileName =
                        basename(res.song?.source_path) ||
                        basename(res.staged_path) ||
                        "Unknown";
                    resolvePendingCard(
                        INGEST_RESULTS_LIST_ID,
                        res,
                        fileName,
                        update.filename,
                    );
                    trackIngestResult(res, fileName, { getState: () => state });
                    const title = res.display_title || "Unknown File";
                    const severity = res.status_severity || "error";
                    const duration =
                        severity === "error"
                            ? 5000
                            : severity === "success"
                              ? 2000
                              : 3000;
                    showToast(
                        `${res.status_label}: ${title}`,
                        severity,
                        duration,
                    );
                }
            },
            onError(err) {
                updateIngestBadges({ uploadPct: null });
                console.error("Ingestion failed:", err);
                showToast("Could not add music files: " + err.message, "error", 5000);
            },
        });
    });
}

// ── Song list selection (general-table semantics) ──────────────────────────
// Selection (highlighted set) drives the editor; focus (cursor) is purely
// navigational. kind: "set" = collapse to row, "toggle" = ctrl, "range" = shift.
function applySongSelection(index, kind = "set") {
    const items = state.displayedItems || [];
    if (index < 0 || index >= items.length) return;
    const id = items[index].id;

    if (kind === "toggle") {
        if (state.selectedSongIds.has(id)) state.selectedSongIds.delete(id);
        else state.selectedSongIds.add(id);
        state.selectionAnchor = index;
    } else if (kind === "range") {
        const anchor = state.selectionAnchor >= 0 ? state.selectionAnchor : index;
        const lo = Math.min(anchor, index);
        const hi = Math.max(anchor, index);
        state.selectedSongIds = new Set(
            items.slice(lo, hi + 1).map((s) => s.id),
        );
    } else {
        state.selectedSongIds = new Set([id]);
        state.selectionAnchor = index;
    }

    state.selectedIndex = index;
    updateSelection();
    syncSongSelectionEditor();
}

function selectAllSongs() {
    const items = state.displayedItems || [];
    if (!items.length) return;
    state.selectedSongIds = new Set(items.map((s) => s.id));
    updateSelection();
    syncSongSelectionEditor();
}

// Move the cursor to an entity row (non-songs modes) and open its detail.
// Shared by row-click, keyboard arrows, and scrubber navigation.
function openEntityAtIndex(index) {
    state.selectedIndex = index;
    updateSelection();
    const selected = state.displayedItems?.[index];
    if (!selected) return;
    const cachedList = getActiveList();
    const actualIndex = cachedList?.findIndex((item) => item.id === selected.id);
    if (actualIndex >= 0) openSelectedResult(actualIndex);
}

function syncSongSelectionEditor() {
    const songIds = Array.from(state.selectedSongIds);
    if (songIds.length > 1) {
        state.multiSelectIds = songIds;
        state.activeSong = null;
        state.activeSongDiff = null;
        state.activeSongRawTags = null;
        abortDetailRequest();
        getMultiView(songIds)
            .then((view) => {
                // Selection may have changed while the request was in flight
                if (
                    state.multiSelectIds &&
                    state.multiSelectIds.join() === songIds.join()
                ) {
                    renderSongEditorMulti(view, songIds, {...state.validationRules, ...state.settings});
                }
            })
            .catch((err) => {
                console.error("Multi-view failed:", err);
                showToast("Multi-view failed: " + err.message, "error", 5000);
            });
    } else if (songIds.length === 1) {
        state.multiSelectIds = null;
        const cachedList = getActiveList();
        const actualIndex = cachedList.findIndex((s) => s.id === songIds[0]);
        if (actualIndex >= 0) openSelectedResult(actualIndex);
    } else {
        state.multiSelectIds = null;
        abortDetailRequest();
        renderSongEditorEmpty();
        state.activeSong = null;
        state.activeSongDiff = null;
        state.activeSongRawTags = null;
    }
}

document.addEventListener("click", async (event) => {
    const actionTarget = event.target.closest("[data-action]");
    if (!actionTarget) return;

    // Protocol: Modals are top-level. Block global click actions if any modal is open,
    // UNLESS the action is actually inside a modal (edit-modal or link-modal)
    // or is a close-modal action.
    const { action } = actionTarget.dataset;
    const isModalComponent = actionTarget.closest(".link-modal");
    const isCloseAction =
        action === "close-edit-modal" ||
        action === "close-link-modal" ||
        action === "close-spotify-modal" ||
        action === "close-splitter-modal" ||
        action === "close-filename-parser-modal" ||
        action === "close-settings-modal" ||
        action === "close-rules-modal";

    if (isModalOpen() && !isModalComponent && !isCloseAction) {
        return;
    }

    // High-density delegation for Song Actions
    try {
        if (await songActions.handle(event)) return;
    } catch (err) {
        console.error(`[Main] SongActionsHandler CRASHED: ${err.message}`, err);
    }

    // Navigation actions
    if (await navigationHandler.handle(event, songActions)) {
        return;
    }

    if (action === "toggle-filter-sidebar") {
        filterSidebar.toggle();
        document
            .getElementById("filter-toggle-btn")
            ?.classList.toggle("active", filterSidebar._sidebarVisible);
        return;
    }

    if (action === "sync-jazler") {
        const btn = document.getElementById("jazler-sync-btn");
        if (btn?.disabled) return;
        if (btn) {
            btn.disabled = true;
            btn.textContent = "Syncing...";
        }
        try {
            const res = await syncJazlerLinks({
                target: "test",
                refreshTestCopy: true,
            });
            const parts = [`${res.total_linked} linked`];
            if (res.matched_new) parts.push(`+${res.matched_new} new`);
            if (res.refreshed) parts.push(`${res.refreshed} updated`);
            if (res.unlinked) parts.push(`${res.unlinked} unlinked`);
            showToast(`Jazler sync: ${parts.join(", ")}`, "success");
            await filterSidebar._applyFilters();
            if (filterSidebar._library.in_jazler !== null) {
                await filterSidebar.load(filterSidebar._lastQuery, {
                    apply: false,
                });
            }
        } catch (err) {
            showToast(
                `Jazler sync failed: ${err?.message || "DB unreachable"}`,
                "error",
            );
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = "Sync Jazler";
            }
        }
        return;
    }

    if (action === "open-settings") {
        const { openSettingsModal } = await import(
            "./components/settings_modal.js"
        );
        await openSettingsModal(ctx);
        return;
    }

    if (action === "close-settings-modal") {
        const { closeSettingsModal } = await import(
            "./components/settings_modal.js"
        );
        closeSettingsModal();
        return;
    }

    if (action === "open-rules") {
        const { openRulesModal } = await import("./components/rules_modal.js");
        await openRulesModal(ctx);
        return;
    }

    if (action === "close-rules-modal") {
        const { closeRulesModal } = await import("./components/rules_modal.js");
        closeRulesModal();
        return;
    }
});

function syncSearchClear() {
    elements.searchClear.hidden = elements.searchInput.value.length === 0;
}

elements.searchInput.addEventListener("input", (event) => {
    clearTimeout(state.debounceTimer);
    state.currentQuery = event.target.value.trim();
    syncSearchClear();
    state.debounceTimer = setTimeout(() => {
        if (state.currentMode === "songs") {
            doSongSearch();
        } else {
            performSearch(state.currentQuery);
        }
        filterSidebar.load(state.currentQuery);
    }, 250);
});

elements.searchClear.addEventListener("click", () => {
    clearTimeout(state.debounceTimer);
    elements.searchInput.value = "";
    state.currentQuery = "";
    syncSearchClear();
    if (state.currentMode === "songs") {
        doSongSearch();
    } else {
        performSearch("");
    }
    filterSidebar.load("");
    elements.searchInput.focus();
});

elements.deepSearchToggle.addEventListener("change", (event) => {
    state.isDeep = event.target.checked;
    if (state.currentMode === "songs") {
        doSongSearch();
    } else {
        performSearch(state.currentQuery);
    }
});

syncModeUi();
initToastSystem();
Promise.all([
    fetchValidationRules().catch(() => null),
    fetchId3Frames().catch(() => null),
    fetchRoles(),
    getAcceptedFormats().catch(() => []),
    fetchAppConfig().catch(() => null),
    fetchSettings().catch(() => null),
]).then(([rules, frames, roles, exts, appConfig, settingsData]) => {
    state.validationRules = rules;
    state.id3Frames = frames;
    state.allRoles = roles;
    state.allowedExtensions = exts;
    if (appConfig) {
        state.searchEngines = appConfig.search_engines || {};
    }
    if (settingsData) {
        state.settings = settingsData.settings || {};
    }
});
setupHeaderDropZone();
setupSongsWorkspaceDropZone();
filterLoadPromise.then(() => {
    doSongSearch();
});

function syncIntegrityBanner(nullCount) {
    const banner = document.getElementById("db-integrity-banner");
    if (!banner) return;
    if (nullCount === 0) {
        banner.style.display = "none";
        banner.textContent = "";
        return;
    }
    banner.style.display = "";
    banner.textContent =
        `DB LOCKED: ${nullCount} ChangeLog row${nullCount === 1 ? "" : "s"} with NULL batch_id detected. ` +
        `A write path bypassed write_connection(). Manual DB inspection required before the app will accept writes.`;
}

async function checkAuditIntegrity() {
    try {
        const result = await getAuditIntegrity();
        syncIntegrityBanner(result.null_batch_rows ?? 0);
    } catch (e) {
        console.error("Audit integrity check failed:", e);
    }
}

// Checked once on load so an already-locked DB shows before anything is touched.
// After that the write path reports it: every mutate that hits the lock fires
// "db-locked", which is the only moment the lock actually costs the user anything.
checkAuditIntegrity();
window.addEventListener("db-locked", (e) => {
    syncIntegrityBanner(e.detail?.null_batch_rows ?? 0);
});

// Restore in-progress badges on page reload
(async () => {
    try {
        const status = await getIngestStatus();
        if (status.pending > 0) {
            updateIngestBadges({
                success: status.success,
                action: status.action,
                pending: status.pending,
            });
        }
    } catch (e) {
        console.error("Initial ingest sync failed", e);
    }
})();
