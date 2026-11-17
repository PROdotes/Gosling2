/**
 * Audit Fix Tests (docs/specs/AUDIT_REFACTOR_SPEC.md)
 * Pure logic tests — no mocks, no network.
 *
 * Covers:
 *   Fix 3  — cache key fallback (stagedPath → path)
 *   Fix 8  — renderModuleToolbar dead filterSidebar reference
 *   Filter sidebar — saved state, clicks, any of / all of
 *   Fix 13 — inline editor blur race condition (rAF instead of setTimeout)
 */

import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { renderModuleToolbar } from "../../../src/static/js/dashboard/components/utils.js";
import { activateInlineEdit } from "../../../src/static/js/dashboard/components/inline_editor.js";
import { FilterSidebarHandler } from "../../../src/static/js/dashboard/handlers/filter_sidebar.js";

beforeEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
});

beforeAll(() => {
    if (!globalThis.requestAnimationFrame) {
        globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 16);
    }
    if (!globalThis.cancelAnimationFrame) {
        globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
    }
});

// ─── Fix 3: main.js — cache key fallback ──────────────────────────────────

describe("Ingest cache key lookup", () => {
    function findCachedIndex(cache, key) {
        return cache.findIndex(
            (r) => r.stagedPath === key || (r.stagedPath === null && r.path === key),
        );
    }

    test("finds entry by stagedPath when stagedPath matches", () => {
        const cache = [
            { stagedPath: "/a.mp3", path: "/a.mp3", result: { status: "CONFLICT" } },
            { stagedPath: null, path: "/b.wav", result: { status: "PENDING_CONVERT" } },
        ];
        expect(findCachedIndex(cache, "/a.mp3")).toBe(0);
    });

    test("falls back to path when stagedPath is null", () => {
        const cache = [
            { stagedPath: "/a.mp3", path: "/a.mp3", result: { status: "CONFLICT" } },
            { stagedPath: null, path: "/b.wav", result: { status: "PENDING_CONVERT" } },
        ];
        expect(findCachedIndex(cache, "/b.wav")).toBe(1);
    });

    test("returns -1 when nothing matches", () => {
        const cache = [
            { stagedPath: "/a.mp3", path: "/a.mp3", result: { status: "CONFLICT" } },
        ];
        expect(findCachedIndex(cache, "/c.flac")).toBe(-1);
    });

    test("prefers stagedPath match over path fallback", () => {
        const cache = [
            { stagedPath: "/x.mp3", path: "/y.mp3", result: { status: "INGESTED" } },
            { stagedPath: null, path: "/x.mp3", result: { status: "ERROR" } },
        ];
        expect(findCachedIndex(cache, "/x.mp3")).toBe(0);
    });
});

// ─── Fix 8: utils.js — renderModuleToolbar ────────────────────────────────

describe("renderModuleToolbar", () => {
    test("renders filter toggle button without active class when ctx has no handlers", () => {
        const html = renderModuleToolbar({});
        expect(html).toContain("filter-toggle-btn");
        expect(html).toContain("toggle-filter-sidebar");
        expect(html).not.toMatch(/filter-toggle-btn\s+active/);
    });

    test("includes sort controls and separator when sortControlsHtml provided", () => {
        const html = renderModuleToolbar({}, '<div class="sort-ctrl">A-Z</div>');
        expect(html).toContain("sort-ctrl");
        expect(html).toContain("toolbar-separator");
    });

    test("omits separator when no sort controls", () => {
        const html = renderModuleToolbar({});
        expect(html).not.toContain("toolbar-separator");
    });
});

// ─── filter_sidebar.js — saved state and per-section search ──────────────

const FILTER_VALUES = {
    artists: ["Alice", "Bob", "Cara"],
    contributors: [],
    years: [1991, 1997],
    decades: [1990],
    genres: ["Jazz", "Rock"],
    albums: [],
    publishers: [],
    tag_categories: { Jezik: ["Italian", "French"] },
    locked_modes: { years: "any", decades: "any", statuses: "any", library: "all" },
};

function mountSidebar(saved = null) {
    if (saved) localStorage.setItem("gosling_filter_state", JSON.stringify(saved));
    document.body.innerHTML = '<div id="filter-sidebar"></div>';
    let searches = 0;
    const handler = new FilterSidebarHandler({ onSearch: () => searches++ });
    handler.setupListeners();
    handler._filterValues = FILTER_VALUES;
    handler._render();
    const click = (selector) => {
        const el = document.querySelector(selector);
        if (!el) throw new Error(`missing ${selector}`);
        el.click();
    };
    return { handler, click, searches: () => searches };
}

describe("FilterSidebarHandler saved state", () => {
    test("old every/any mode is ignored and old Live Only becomes live", () => {
        const { handler } = mountSidebar({
            mode: "ANY",
            active: { artists: ["Alice"] },
            liveOnly: true,
            sidebarVisible: false,
        });
        const state = handler.getState();
        expect(state.filters.artists).toEqual(["Alice"]);
        expect(state.live).toBe(true);
        expect(state.hasOriginal).toBe(null);
        expect(state.allOf).toEqual([]);
        expect(handler._active.genres).toEqual([]);
    });

    test("no saved state starts empty", () => {
        const { handler } = mountSidebar();
        expect(handler.hasActiveFilters()).toBe(false);
        expect(handler.getState()).toEqual({
            filters: {},
            exclude: {},
            allOf: [],
            live: null,
            hasOriginal: null,
        });
    });

    test("last-used mode per section is saved", () => {
        const { click } = mountSidebar();
        click('.filter-value[data-filter-key="genres"][data-filter-value="Jazz"]');
        click('.filter-value[data-filter-key="genres"][data-filter-value="Rock"]');
        click('[data-filter-mode-key="genres"]');
        const saved = JSON.parse(localStorage.getItem("gosling_filter_state"));
        expect(saved.modes).toEqual({ genres: "all" });
    });
});

describe("FilterSidebarHandler clicks", () => {
    test("row click turns a value on, second click turns it off", () => {
        const { handler, click, searches } = mountSidebar();
        const row = '.filter-value[data-filter-key="artists"][data-filter-value="Alice"]';
        click(row);
        expect(handler.getState().filters.artists).toEqual(["Alice"]);
        click(row);
        expect(handler.getState().filters.artists).toBeUndefined();
        expect(searches()).toBe(2);
    });

    test("not excludes a value, row click clears it", () => {
        const { handler, click } = mountSidebar();
        click('.filter-not[data-filter-key="artists"][data-filter-value="Bob"]');
        expect(handler.getState().exclude).toEqual({ not_artists: ["Bob"] });
        click('.filter-value[data-filter-key="artists"][data-filter-value="Bob"]');
        expect(handler.getState().exclude).toEqual({});
        expect(handler.getState().filters.artists).toBeUndefined();
    });

    test("not on an included value moves it to excluded", () => {
        const { handler, click } = mountSidebar();
        click('.filter-value[data-filter-key="genres"][data-filter-value="Jazz"]');
        click('.filter-not[data-filter-key="genres"][data-filter-value="Jazz"]');
        const state = handler.getState();
        expect(state.filters.genres).toBeUndefined();
        expect(state.exclude.not_genres).toEqual(["Jazz"]);
    });

    test("status rows have no not", () => {
        mountSidebar();
        expect(document.querySelector('.filter-not[data-filter-key="statuses"]')).toBeNull();
    });

    test("library: on is true, not is false", () => {
        const { handler, click } = mountSidebar();
        click('.filter-value[data-filter-key="library"][data-filter-value="live"]');
        click('.filter-not[data-filter-key="library"][data-filter-value="has_original"]');
        expect(handler.getState().live).toBe(true);
        expect(handler.getState().hasOriginal).toBe(false);
    });

    test("clicking a chip anywhere removes it", () => {
        const { handler, click } = mountSidebar();
        click('.filter-not[data-filter-key="tag_categories"][data-filter-value="French"]');
        expect(handler.getState().exclude.not_tags).toEqual(["Jezik:French"]);
        click('.filter-chip[data-filter-value="French"] .filter-chip-not');
        expect(handler.hasActiveFilters()).toBe(false);
    });

    test("Clear all only shows when something is picked", () => {
        const { click } = mountSidebar();
        expect(document.getElementById("filter-clear-all")).toBeNull();
        click('.filter-value[data-filter-key="years"][data-filter-value="1991"]');
        click("#filter-clear-all");
        expect(document.getElementById("filter-clear-all")).toBeNull();
    });

    test("Open all / Close all names what it will do", () => {
        const { click } = mountSidebar();
        expect(document.getElementById("filter-open-close").textContent).toBe("Close all");
        click("#filter-open-close");
        expect(document.getElementById("filter-open-close").textContent).toBe("Open all");
        expect(document.querySelector(".filter-value")).toBeNull();
    });
});

describe("FilterSidebarHandler any of / all of", () => {
    test("mode word only appears once a section has two values", () => {
        const { click } = mountSidebar();
        const jazz = '.filter-value[data-filter-key="genres"][data-filter-value="Jazz"]';
        click(jazz);
        expect(document.querySelector('[data-filter-mode-key="genres"]')).toBeNull();
        click('.filter-value[data-filter-key="genres"][data-filter-value="Rock"]');
        expect(document.querySelector('[data-filter-mode-key="genres"]').textContent).toBe("any of");
    });

    test("all of is sent only for that section", () => {
        const { handler, click } = mountSidebar();
        for (const v of ["Jazz", "Rock"]) {
            click(`.filter-value[data-filter-key="genres"][data-filter-value="${v}"]`);
        }
        for (const v of ["Alice", "Bob"]) {
            click(`.filter-value[data-filter-key="artists"][data-filter-value="${v}"]`);
        }
        click('[data-filter-mode-key="genres"]');
        expect(handler.getState().allOf).toEqual(["genres"]);
        expect(document.querySelector('[data-filter-mode-key="genres"]').textContent).toBe("all of");
    });

    test("tag category uses tag:<Category> as its key", () => {
        const { handler, click } = mountSidebar();
        for (const v of ["Italian", "French"]) {
            click(`.filter-value[data-filter-key="tag_categories"][data-filter-value="${v}"]`);
        }
        click('[data-filter-mode-key="tag:Jezik"]');
        const state = handler.getState();
        expect(state.allOf).toEqual(["tag:Jezik"]);
        expect(state.filters.tags).toEqual(["Jezik:Italian", "Jezik:French"]);
    });

    test("locked sections show a plain word and are never sent", () => {
        const { handler, click } = mountSidebar();
        for (const v of ["1991", "1997"]) {
            click(`.filter-value[data-filter-key="years"][data-filter-value="${v}"]`);
        }
        expect(document.querySelector('[data-filter-mode-key="years"]')).toBeNull();
        expect(document.querySelector(".filter-section-mode.locked").textContent).toBe("any of");
        expect(handler.getState().allOf).toEqual([]);
    });

    test("chip tray joins a section's values with its mode", () => {
        const { click } = mountSidebar();
        for (const v of ["Italian", "French"]) {
            click(`.filter-value[data-filter-key="tag_categories"][data-filter-value="${v}"]`);
        }
        expect(document.querySelector(".filter-chip-join").textContent).toBe("or");
        click('[data-filter-mode-key="tag:Jezik"]');
        expect(document.querySelector(".filter-chip-join").textContent).toBe("and");
    });

    test("values with quotes stay intact in attributes", () => {
        const { handler, click } = mountSidebar();
        handler._filterValues = { ...FILTER_VALUES, artists: ['Guns "N" Roses'] };
        handler._render();
        click(".filter-value[data-filter-key=\"artists\"]");
        expect(handler.getState().filters.artists).toEqual(['Guns "N" Roses']);
    });
});

// ─── Fix 13: inline_editor.js — blur uses rAF, not setTimeout ────────────

describe("activateInlineEdit blur handling", () => {
    test("blur without error commits the edit", async () => {
        const span = document.createElement("span");
        span.textContent = "old value";
        document.body.appendChild(span);

        let committedValue = null;
        activateInlineEdit(span, {
            field: "notes",
            validationRules: null,
            onCommit: async (val) => {
                committedValue = val;
                return {};
            },
            onSave: () => {},
        });

        const input = document.querySelector(".inline-edit-input");
        expect(input).not.toBeNull();
        input.value = "new value";

        input.dispatchEvent(new Event("blur"));

        await new Promise((resolve) => requestAnimationFrame(resolve));
        expect(committedValue).toBe("new value");
    });

    test("blur does not commit when value unchanged", async () => {
        const span = document.createElement("span");
        span.textContent = "same";
        document.body.appendChild(span);

        let committed = false;
        activateInlineEdit(span, {
            field: "notes",
            validationRules: null,
            onCommit: async () => {
                committed = true;
                return {};
            },
            onSave: () => {},
        });

        const input = document.querySelector(".inline-edit-input");
        input.value = "same";
        input.dispatchEvent(new Event("blur"));

        await new Promise((resolve) => requestAnimationFrame(resolve));
        expect(committed).toBe(false);
    });
});
