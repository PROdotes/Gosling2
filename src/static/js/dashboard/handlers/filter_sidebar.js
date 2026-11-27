/**
 * GOSLING FILTER SIDEBAR HANDLER
 * Manages filter sidebar state, rendering, and song filtering.
 * Filter values are fetched from the server on every search — no client-side text normalization.
 *
 * Search model (decided by the server, see song_repository.filter_slim):
 *   - sections always AND together
 *   - inside a section the included values are "any of" or "all of"
 *   - excluded ("not") values are always left out
 * This handler only keeps what the DJ picked and shows it; locked sections
 * come from /songs/filter-values (locked_modes).
 */

import { ABORTED, getFilterValues, filterSongs } from "../api.js";
import { escapeHtml } from "../components/utils.js";

const FILTER_STORAGE_KEY = "gosling_filter_state";

// Section key the API uses for a tag category in all_of (FILTER_TAG_SECTION_PREFIX).
const TAG_SECTION_PREFIX = "tag:";

// Sections that hold plain value lists, in display order.
const LIST_KEYS = [
    "artists",
    "contributors",
    "years",
    "decades",
    "genres",
    "albums",
    "publishers",
];

const STATUS_FILTERS = [
    { key: "not_done", label: "Not Done" },
    { key: "ready_to_finalize", label: "Ready to Finalize" },
    { key: "missing_data", label: "Missing Data" },
    { key: "done", label: "Done" },
    { key: "deleted", label: "Deleted" },
];

// Library checks: true = must be, false = must not be, null = either.
const LIBRARY_FILTERS = [
    { key: "live", label: "Live" },
    { key: "has_original", label: "Has Original" },
    { key: "in_jazler", label: "In Jazler" },
];

function emptyIncluded() {
    const active = { statuses: [], tag_categories: {} };
    for (const key of LIST_KEYS) active[key] = [];
    return active;
}

function emptyExcluded() {
    const excluded = { tag_categories: {} };
    for (const key of LIST_KEYS) excluded[key] = [];
    return excluded;
}

function emptyLibrary() {
    return { live: null, has_original: null, in_jazler: null };
}

// Fill any keys an older saved state lacks, so the rest of the handler can
// assume every list exists.
function withDefaults(saved, empty) {
    const out = empty;
    if (!saved || typeof saved !== "object") return out;
    for (const key of Object.keys(out)) {
        if (key === "tag_categories") {
            if (saved.tag_categories && typeof saved.tag_categories === "object") {
                out.tag_categories = { ...saved.tag_categories };
            }
        } else if (Array.isArray(saved[key])) {
            out[key] = [...saved[key]];
        }
    }
    return out;
}

function loadSavedFilterState() {
    try {
        const saved = localStorage.getItem(FILTER_STORAGE_KEY);
        return saved ? JSON.parse(saved) : null;
    } catch {
        return null;
    }
}

function saveFilterState(state) {
    try {
        localStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify(state));
    } catch {}
}

export class FilterSidebarHandler {
    constructor(ctx) {
        this.ctx = ctx;

        this._filterValues = null; // populated on load
        const saved = loadSavedFilterState();
        this._active = withDefaults(saved?.active, emptyIncluded());
        this._excluded = withDefaults(saved?.excluded, emptyExcluded());
        this._library = emptyLibrary();
        if (saved?.library && typeof saved.library === "object") {
            for (const { key } of LIBRARY_FILTERS) {
                const v = saved.library[key];
                this._library[key] = v === true || v === false ? v : null;
            }
        } else {
            // Older saved state only had on/off flags.
            if (saved?.liveOnly === true) this._library.live = true;
            if (saved?.hasOriginal === true) this._library.has_original = true;
        }
        // Last-used any of / all of per section, keyed like the API's all_of.
        this._modes = {};
        if (saved?.modes && typeof saved.modes === "object") {
            for (const [k, v] of Object.entries(saved.modes)) {
                if (v === "all" || v === "any") this._modes[k] = v;
            }
        }
        this._sidebarVisible = saved?.sidebarVisible ?? false;

        // Restore sidebar visibility immediately (before async load)
        if (this._sidebarVisible) {
            const sidebar = document.getElementById("filter-sidebar");
            if (sidebar) sidebar.style.display = "flex";
        }
        this._collapsed = {}; // { sectionKey: bool }
        this._lastQuery = "";
    }

    // ─── INIT ─────────────────────────────────────────────────────────────────

    async load(query = "", { apply = true } = {}) {
        this._lastQuery = query;
        try {
            const result = await getFilterValues(
                query,
                this._active.statuses,
                this._library.in_jazler,
            );
            if (result === ABORTED) {
                return;
            }
            this._filterValues = result;
            this._render();
            if (apply && !query && this.hasActiveFilters()) {
                this._applyFilters();
            }
        } catch (err) {
            console.error("[FilterSidebar] Failed to load filter values:", err);
        }
    }

    setupListeners() {
        const sidebar = document.getElementById("filter-sidebar");
        if (!sidebar) return;
        sidebar.addEventListener("click", (e) => this._handleClick(e));
    }

    // ─── PUBLIC API ───────────────────────────────────────────────────────────

    show() {
        this._sidebarVisible = true;
        const sidebar = document.getElementById("filter-sidebar");
        if (sidebar) sidebar.style.display = "flex";
        this._save();
    }

    hide() {
        this._sidebarVisible = false;
        const sidebar = document.getElementById("filter-sidebar");
        if (sidebar) sidebar.style.display = "none";
        this._save();
    }

    toggle() {
        this._sidebarVisible ? this.hide() : this.show();
    }

    reapply() {
        this.ctx.onSearch?.();
    }

    /**
     * The search as the API wants it:
     *   filters  - included values per section (tags as "Category:Value")
     *   exclude  - not_* lists
     *   allOf    - section keys switched to "all of" that have 2+ included values
     *   live / hasOriginal - true, false or null
     */
    getState() {
        const filters = {};
        const exclude = {};
        const allOf = [];
        for (const key of LIST_KEYS) {
            if (this._active[key].length) filters[key] = [...this._active[key]];
            if (this._excluded[key].length) exclude[`not_${key}`] = [...this._excluded[key]];
            if (this._active[key].length > 1 && this._modeOf(key) === "all") {
                allOf.push(key);
            }
        }
        if (this._active.statuses.length) filters.statuses = [...this._active.statuses];

        const tagPairs = [];
        for (const [cat, vals] of Object.entries(this._active.tag_categories)) {
            for (const v of vals) tagPairs.push(`${cat}:${v}`);
            const modeKey = `${TAG_SECTION_PREFIX}${cat}`;
            if (vals.length > 1 && this._modeOf(modeKey) === "all") allOf.push(modeKey);
        }
        if (tagPairs.length) filters.tags = tagPairs;

        const notTagPairs = [];
        for (const [cat, vals] of Object.entries(this._excluded.tag_categories)) {
            for (const v of vals) notTagPairs.push(`${cat}:${v}`);
        }
        if (notTagPairs.length) exclude.not_tags = notTagPairs;

        return {
            filters,
            exclude,
            allOf,
            live: this._library.live,
            hasOriginal: this._library.has_original,
            inJazler: this._library.in_jazler,
        };
    }

    hasActiveFilters() {
        const anyList = (group) =>
            Object.entries(group).some(([key, v]) =>
                key === "tag_categories"
                    ? Object.values(v).some((vals) => vals.length > 0)
                    : v.length > 0,
            );
        return (
            anyList(this._active) ||
            anyList(this._excluded) ||
            Object.values(this._library).some((v) => v !== null)
        );
    }

    clearAll() {
        const hadScope =
            this._active.statuses.length > 0 || this._library.in_jazler !== null;
        this._active = emptyIncluded();
        this._excluded = emptyExcluded();
        this._library = emptyLibrary();
        this._render();
        this._applyFilters();
        if (hadScope) {
            this.load(this._lastQuery, { apply: false });
        }
    }

    // ─── CLICK HANDLER ────────────────────────────────────────────────────────

    _handleClick(e) {
        const target = e.target;

        if (target.closest("#filter-open-close")) {
            if (this._anyCollapsed()) {
                this._collapsed = {};
            } else {
                for (const key of this._allSectionKeys()) this._collapsed[key] = true;
            }
            this._render();
            return;
        }

        if (target.closest("#filter-clear-all")) {
            this.clearAll();
            return;
        }

        // any of / all of switch in a section header
        const modeBtn = target.closest("[data-filter-mode-key]");
        if (modeBtn) {
            const key = modeBtn.dataset.filterModeKey;
            this._modes[key] = this._modeOf(key) === "all" ? "any" : "all";
            this._render();
            this._applyFilters();
            return;
        }

        // Section collapse toggle
        const sectionHeader = target.closest(".filter-section-header");
        if (sectionHeader) {
            const key = sectionHeader.closest("[data-filter-section]")?.dataset.filterSection;
            if (key) {
                this._collapsed[key] = !this._collapsed[key];
                this._render();
            }
            return;
        }

        // Whole chip removes the value
        const chip = target.closest(".filter-chip");
        if (chip) {
            const key = chip.dataset.filterKey;
            const value = chip.dataset.filterValue;
            this._clearValue(key, value, chip.dataset.filterCat);
            this._render();
            this._applyFilters();
            if (key === "statuses" || (key === "library" && value === "in_jazler")) {
                this.load(this._lastQuery, { apply: false });
            }
            return;
        }

        // "not" target on a row
        const notBtn = target.closest(".filter-not");
        if (notBtn) {
            const key = notBtn.dataset.filterKey;
            const value = notBtn.dataset.filterValue;
            this._excludeValue(key, value, notBtn.dataset.filterCat);
            this._render();
            this._applyFilters();
            if (key === "library" && value === "in_jazler") {
                this.load(this._lastQuery, { apply: false });
            }
            return;
        }

        // Row click: on if nothing, otherwise clear
        const item = target.closest(".filter-value[data-filter-key]");
        if (item) {
            const { filterKey: key, filterValue: value, filterCat: cat } = item.dataset;
            if (this._stateOf(key, value, cat)) {
                this._clearValue(key, value, cat);
            } else {
                this._includeValue(key, value, cat);
            }
            this._render();
            this._applyFilters();
            if (key === "statuses" || (key === "library" && value === "in_jazler")) {
                this.load(this._lastQuery, { apply: false });
            }
        }
    }

    // ─── VALUE STATE ──────────────────────────────────────────────────────────

    _list(group, key, cat) {
        if (key === "tag_categories") {
            group.tag_categories[cat] = group.tag_categories[cat] || [];
            return group.tag_categories[cat];
        }
        return group[key];
    }

    _remove(arr, value) {
        const idx = arr.indexOf(value);
        if (idx >= 0) arr.splice(idx, 1);
    }

    // "inc", "exc" or null
    _stateOf(key, value, cat = null) {
        if (key === "library") {
            const v = this._library[value];
            return v === true ? "inc" : v === false ? "exc" : null;
        }
        if (this._list(this._active, key, cat).includes(value)) return "inc";
        if (key !== "statuses" && this._list(this._excluded, key, cat).includes(value)) {
            return "exc";
        }
        return null;
    }

    _includeValue(key, value, cat = null) {
        if (key === "library") {
            this._library[value] = true;
            return;
        }
        if (key !== "statuses") this._remove(this._list(this._excluded, key, cat), value);
        const arr = this._list(this._active, key, cat);
        if (!arr.includes(value)) arr.push(value);
    }

    _excludeValue(key, value, cat = null) {
        if (key === "statuses") return;
        if (key === "library") {
            this._library[value] = false;
            return;
        }
        this._remove(this._list(this._active, key, cat), value);
        const arr = this._list(this._excluded, key, cat);
        if (!arr.includes(value)) arr.push(value);
    }

    _clearValue(key, value, cat = null) {
        if (key === "library") {
            this._library[value] = null;
            return;
        }
        this._remove(this._list(this._active, key, cat), value);
        if (key !== "statuses") this._remove(this._list(this._excluded, key, cat), value);
    }

    // Effective mode: the server's lock wins, then the last one used, then "any".
    _modeOf(modeKey) {
        const locked = this._filterValues?.locked_modes?.[modeKey];
        if (locked) return locked;
        return this._modes[modeKey] || "any";
    }

    // ─── APPLY ────────────────────────────────────────────────────────────────

    _save() {
        saveFilterState({
            active: this._active,
            excluded: this._excluded,
            library: this._library,
            modes: this._modes,
            sidebarVisible: this._sidebarVisible,
        });
    }

    _applyFilters() {
        this._save();
        this.ctx.onSearch?.();
    }

    // ─── RENDER ───────────────────────────────────────────────────────────────

    _allSectionKeys() {
        if (!this._filterValues) return [];
        const keys = ["statuses", "library", ...LIST_KEYS];
        for (const cat of Object.keys(this._filterValues.tag_categories || {})) {
            keys.push(`tag_cat_${cat}`);
        }
        return keys;
    }

    _anyCollapsed() {
        return this._allSectionKeys().some((key) => this._collapsed[key]);
    }

    /**
     * One section.
     *   sectionKey - collapse key and data-filter-section
     *   key / cat  - what a click on a value changes
     *   modeKey    - key for any of / all of; null = section shows no mode word
     *   canExclude - whether rows offer "not"
     *   values     - [{ value, label }]
     */
    _renderSection({ sectionKey, label, key, cat = null, modeKey, canExclude, values }) {
        if (values.length === 0) return "";
        const isCollapsed = this._collapsed[sectionKey];
        const states = values.map((v) => this._stateOf(key, v.value, cat));
        const included = states.filter((s) => s === "inc").length;
        const used = states.filter(Boolean).length;
        const mode = modeKey ? this._modeOf(modeKey) : key === "library" ? "all" : "any";
        const joinWord = mode === "all" ? "and" : "or";

        let modeHtml = "";
        if (modeKey && included > 1) {
            const word = mode === "all" ? "all of" : "any of";
            modeHtml = this._filterValues?.locked_modes?.[modeKey]
                ? `<span class="filter-section-mode locked">${word}</span>`
                : `<button class="filter-section-mode" data-filter-mode-key="${escapeHtml(modeKey)}" title="Switch between any of and all of">${word}</button>`;
        }

        const catAttr = cat !== null ? ` data-filter-cat="${escapeHtml(cat)}"` : "";
        const rows = isCollapsed
            ? ""
            : values
                  .map((v, i) => {
                      const state = states[i];
                      const attrs = `data-filter-key="${key}" data-filter-value="${escapeHtml(v.value)}"${catAttr}`;
                      const pre =
                          !state && included > 0
                              ? `<span class="filter-value-pre">${joinWord}</span>`
                              : "";
                      const stateClass = state === "inc" ? " active" : state === "exc" ? " excluded" : "";
                      const notBtn =
                          canExclude && state !== "exc"
                              ? `<button class="filter-not" ${attrs} title="Leave out songs with ${escapeHtml(v.label)}">not</button>`
                              : "";
                      return `<div class="filter-row"><button class="filter-value${stateClass}" ${attrs}>${pre}<span class="filter-value-name">${escapeHtml(v.label)}</span></button>${notBtn}</div>`;
                  })
                  .join("");

        return `
            <div class="filter-section" data-filter-section="${escapeHtml(sectionKey)}">
                <div class="filter-section-header">
                    <span class="filter-section-label">${escapeHtml(label)}${used > 0 ? ` <span class="filter-section-count">${used}</span>` : ""}</span>
                    <span class="filter-section-end">${modeHtml}<span class="filter-section-toggle">${isCollapsed ? "&#9654;" : "&#9660;"}</span></span>
                </div>
                ${isCollapsed ? "" : `<div class="filter-section-body">${rows}</div>`}
            </div>`;
    }

    // Chip group for one section: included values joined by and/or, then the "not" ones.
    _renderChipGroup({ key, cat = null, joinWord, included, excluded }) {
        if (!included.length && !excluded.length) return "";
        const catAttr = cat !== null ? ` data-filter-cat="${escapeHtml(cat)}"` : "";
        const chip = (v, isNot) =>
            `<button class="filter-chip${isNot ? " excluded" : ""}" data-filter-key="${key}" data-filter-value="${escapeHtml(v.value)}"${catAttr} title="Remove ${escapeHtml(v.label)}">${isNot ? '<span class="filter-chip-not">not</span> ' : ""}${escapeHtml(v.label)} <span class="filter-chip-remove">x</span></button>`;
        const parts = included.map((v, i) =>
            i === 0
                ? chip(v, false)
                : `<span class="filter-chip-unit"><span class="filter-chip-join">${joinWord}</span>${chip(v, false)}</span>`,
        );
        for (const v of excluded) parts.push(chip(v, true));
        return `<div class="filter-chip-group">${parts.join("")}</div>`;
    }

    _render() {
        const sidebar = document.getElementById("filter-sidebar");
        if (!sidebar) return;
        const fv = this._filterValues || {};

        const asValues = (arr, label = (v) => v) =>
            arr.map((v) => ({ value: String(v), label: String(label(v)) }));
        const decadeLabel = (v) => `${v}s`;
        const statusLabel = (v) => STATUS_FILTERS.find((s) => s.key === v)?.label ?? v;
        const libraryLabel = (v) => LIBRARY_FILTERS.find((s) => s.key === v)?.label ?? v;

        const sections = [
            {
                sectionKey: "statuses",
                label: "Status",
                key: "statuses",
                modeKey: null,
                canExclude: false,
                values: STATUS_FILTERS.map((s) => ({ value: s.key, label: s.label })),
            },
            {
                sectionKey: "library",
                label: "Library",
                key: "library",
                modeKey: null,
                canExclude: true,
                values: LIBRARY_FILTERS.map((s) => ({ value: s.key, label: s.label })),
            },
            { key: "artists", label: "Artist" },
            { key: "contributors", label: "All Contributors" },
            { key: "years", label: "Year" },
            { key: "decades", label: "Decade", fmt: decadeLabel },
            { key: "genres", label: "Genre" },
            { key: "albums", label: "Album" },
            { key: "publishers", label: "Publisher" },
        ].map((s) =>
            s.values
                ? s
                : {
                      sectionKey: s.key,
                      label: s.label,
                      key: s.key,
                      modeKey: s.key,
                      canExclude: true,
                      values: asValues(fv[s.key] || [], s.fmt),
                  },
        );
        for (const [cat, vals] of Object.entries(fv.tag_categories || {})) {
            sections.push({
                sectionKey: `tag_cat_${cat}`,
                label: cat,
                key: "tag_categories",
                cat,
                modeKey: `${TAG_SECTION_PREFIX}${cat}`,
                canExclude: true,
                values: asValues(vals),
            });
        }
        const sectionsHtml = sections.map((s) => this._renderSection(s)).join("");

        // Chip tray: one group per section, read top to bottom like the sidebar.
        const groups = [];
        groups.push(
            this._renderChipGroup({
                key: "statuses",
                joinWord: "or",
                included: asValues(this._active.statuses, statusLabel),
                excluded: [],
            }),
        );
        const libIncluded = LIBRARY_FILTERS.filter((s) => this._library[s.key] === true).map((s) => s.key);
        const libExcluded = LIBRARY_FILTERS.filter((s) => this._library[s.key] === false).map((s) => s.key);
        groups.push(
            this._renderChipGroup({
                key: "library",
                joinWord: "and",
                included: asValues(libIncluded, libraryLabel),
                excluded: asValues(libExcluded, libraryLabel),
            }),
        );
        for (const key of LIST_KEYS) {
            const fmt = key === "decades" ? decadeLabel : undefined;
            groups.push(
                this._renderChipGroup({
                    key,
                    joinWord: this._modeOf(key) === "all" ? "and" : "or",
                    included: asValues(this._active[key], fmt),
                    excluded: asValues(this._excluded[key], fmt),
                }),
            );
        }
        const tagCats = [
            ...new Set([
                ...Object.keys(this._active.tag_categories),
                ...Object.keys(this._excluded.tag_categories),
            ]),
        ];
        for (const cat of tagCats) {
            groups.push(
                this._renderChipGroup({
                    key: "tag_categories",
                    cat,
                    joinWord: this._modeOf(`${TAG_SECTION_PREFIX}${cat}`) === "all" ? "and" : "or",
                    included: asValues(this._active.tag_categories[cat] || []),
                    excluded: asValues(this._excluded.tag_categories[cat] || []),
                }),
            );
        }
        const chipsHtml = groups.filter(Boolean).join("");
        const hasFilters = this.hasActiveFilters();

        const prevSectionsScroll =
            sidebar.querySelector(".filter-sections")?.scrollTop ?? 0;
        const prevChipsScroll =
            sidebar.querySelector(".filter-active-chips")?.scrollTop ?? 0;

        sidebar.innerHTML = `
            <div class="filter-header">
                <button id="filter-open-close" class="filter-ctrl-btn">${this._anyCollapsed() ? "Open all" : "Close all"}</button>
                ${hasFilters ? '<button id="filter-clear-all" class="filter-ctrl-btn">Clear all</button>' : ""}
            </div>
            <div class="filter-sections">
                ${sectionsHtml}
            </div>
            <div class="filter-active-chips">
                ${chipsHtml || '<span class="filter-chips-empty">No active filters</span>'}
            </div>`;

        const sectionsEl = sidebar.querySelector(".filter-sections");
        if (sectionsEl) sectionsEl.scrollTop = prevSectionsScroll;
        const chipsEl = sidebar.querySelector(".filter-active-chips");
        if (chipsEl) chipsEl.scrollTop = prevChipsScroll;
    }
}
