import { beforeEach, describe, expect, test } from "vitest";
import { PROCESSING_STATUS } from "../../../src/static/js/dashboard/constants.js";
import { renderSongEditorV2 } from "../../../src/static/js/dashboard/renderers/song_editor.js";
import {
    renderSongs,
    setActiveStatusFilters,
} from "../../../src/static/js/dashboard/renderers/songs.js";

let state;
const ctx = {
    getState: () => state,
    setState: (patch) => Object.assign(state, patch),
    updateResultsSummary: () => {},
};

function makeSong(overrides = {}) {
    return {
        id: 1,
        display_title: "Song",
        display_artist: "Artist",
        formatted_duration: "3:00",
        review_blockers: [],
        processing_status: PROCESSING_STATUS.REVIEWED,
        media_name: "Song",
        title: "Song",
        year: 2026,
        bpm: null,
        isrc: null,
        notes: "",
        is_active: false,
        can_activate: true,
        file_exists: true,
        source_path: "Z:\\Songs\\2026\\Song.mp3",
        credits_by_role: {},
        publishers: [],
        albums: [],
        tags: [],
        jazler_id: null,
        jazler_path: null,
        age_days: null,
        ...overrides,
    };
}

beforeEach(() => {
    document.body.innerHTML = `
        <div id="song-list-panel"></div>
        <div id="editor-panel"><div class="editor-scroll"></div></div>
    `;
    state = { displayedItems: [], selectedIndex: -1 };
    setActiveStatusFilters([]);
});

describe("Phase 1C Jazler UI indicators", () => {
    test("song rows show age badge and JZ pill only when present", () => {
        renderSongs(ctx, [
            makeSong({ id: 1, jazler_id: 84827, age_days: 14 }),
            makeSong({ id: 2, jazler_id: null, age_days: 3 }),
            makeSong({ id: 3, jazler_id: null, age_days: null }),
        ]);

        const row1 = document.querySelector('.song-row[data-id="1"]');
        expect(row1.querySelector(".row-age").textContent).toBe("14d");
        const jzPill = row1.querySelector(".pill.done");
        expect(jzPill.textContent).toBe("JZ");
        expect(jzPill.getAttribute("title")).toBe("In Jazler (#84827)");

        const row2 = document.querySelector('.song-row[data-id="2"]');
        expect(row2.querySelector(".row-age").textContent).toBe("3d");
        expect(row2.querySelector(".pill.done")).toBeNull();

        const row3 = document.querySelector('.song-row[data-id="3"]');
        expect(row3.querySelector(".row-age")).toBeNull();
        expect(row3.querySelector(".pill.done")).toBeNull();
    });

    test("song editor shows linked Jazler ID, unlinked badge, and omits for multi-edit", () => {
        renderSongEditorV2(
            makeSong({
                id: 1,
                jazler_id: 84827,
                jazler_path: "Z:\\Songs\\2026\\Song.mp3",
                age_days: 12,
            }),
        );
        const linked = document.querySelector(".editor-jazler-status");
        expect(linked.querySelector(".pill.done").textContent).toBe(
            "In Jazler #84827",
        );
        expect(linked.querySelector(".pill.done").getAttribute("title")).toBe(
            "Z:\\Songs\\2026\\Song.mp3",
        );
        expect(linked.querySelector(".row-age").textContent).toBe(
            "12d in Gosling",
        );

        renderSongEditorV2(makeSong({ id: 2, jazler_id: null, age_days: 5 }));
        const unlinked = document.querySelector(".editor-jazler-status");
        expect(unlinked.querySelector(".pill.miss").textContent).toBe(
            "Not in Jazler",
        );
        expect(unlinked.querySelector(".row-age").textContent).toBe(
            "5d in Gosling",
        );

        renderSongEditorV2(makeSong({ id: null }));
        expect(document.querySelector(".editor-jazler-status")).toBeNull();
    });
});
