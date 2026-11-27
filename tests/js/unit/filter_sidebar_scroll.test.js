import { beforeEach, describe, expect, test } from "vitest";
import { FilterSidebarHandler } from "../../../src/static/js/dashboard/handlers/filter_sidebar.js";

beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="filter-sidebar"></div>';
});

describe("FilterSidebarHandler scroll preservation", () => {
    test("preserves .filter-sections scrollTop when toggling a filter", () => {
        const handler = new FilterSidebarHandler({ onSearch: () => {} });
        handler._filterValues = {
            artists: ["A", "B", "C"],
            contributors: [],
            years: [2026, 2025],
            decades: [2020],
            genres: ["Rock", "Pop"],
            albums: [],
            publishers: [],
            tag_categories: {},
            locked_modes: {},
        };
        handler._render();

        const sections = document.querySelector(".filter-sections");
        sections.scrollTop = 240;

        // Click a genre filter item
        const rockBtn = document.querySelector(
            '.filter-value[data-filter-key="genres"][data-filter-value="Rock"]',
        );
        handler._handleClick({ target: rockBtn });

        expect(document.querySelector(".filter-sections").scrollTop).toBe(240);
    });
});
