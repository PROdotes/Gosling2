import { beforeEach, describe, expect, test } from "vitest";
import { PROCESSING_STATUS } from "../../../src/static/js/dashboard/constants.js";
import {
    renderSongEditorV2,
    updateEditorJazlerStatus,
} from "../../../src/static/js/dashboard/renderers/song_editor.js";
import {
    patchSongRow,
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
    test("song rows show age badge, red JZ only for Done+unlinked, and no pill for healthy linked or unreviewed", () => {
        renderSongs(ctx, [
            makeSong({
                id: 1,
                jazler_id: 84827,
                age_days: 14,
                processing_status: PROCESSING_STATUS.REVIEWED,
            }),
            makeSong({
                id: 2,
                jazler_id: null,
                age_days: 3,
                processing_status: PROCESSING_STATUS.REVIEWED,
            }),
            makeSong({
                id: 3,
                jazler_id: null,
                age_days: null,
                processing_status: PROCESSING_STATUS.NEEDS_REVIEW,
            }),
        ]);

        const row1 = document.querySelector('.song-row[data-id="1"]');
        expect(row1.querySelector(".row-age")).toBeNull();
        expect(row1.querySelector(".row-title .pill")).toBeNull();

        const row2 = document.querySelector('.song-row[data-id="2"]');
        expect(row2.querySelector(".row-age").textContent).toBe("3d");
        const jzMiss = row2.querySelector(".row-title .pill.miss");
        expect(jzMiss.textContent).toBe("JZ");
        expect(jzMiss.getAttribute("title")).toBe("Done, not in Jazler yet");

        const row3 = document.querySelector('.song-row[data-id="3"]');
        expect(row3.querySelector(".row-age")).toBeNull();
        expect(row3.querySelector(".row-title .pill")).toBeNull();
    });

    test("song editor shows linked Jazler ID, unlinked badge + waiting age, and omits for multi-edit", () => {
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
        expect(linked.querySelector(".row-age")).toBeNull();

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

    test("drift warning renders JZ! row pill, patches live, and shows old vs new path in editor", () => {
        renderSongs(ctx, [
            makeSong({
                id: 1,
                jazler_id: 84827,
                jazler_path: "Z:\\Songs\\2026\\Old.mp3",
                jazler_path_drift: false,
            }),
        ]);
        const before = document.querySelector('.song-row[data-id="1"]');
        expect(before.querySelector(".row-title .pill")).toBeNull();

        patchSongRow(
            ctx,
            makeSong({
                id: 1,
                jazler_id: 84827,
                jazler_path: "Z:\\Songs\\2026\\Old.mp3",
                source_path: "Z:\\Songs\\2026\\New.mp3",
                jazler_path_drift: true,
            }),
        );
        const after = document.querySelector('.song-row[data-id="1"]');
        expect(after.querySelector(".pill.done")).toBeNull();
        expect(after.querySelector(".row-title .pill.miss").textContent).toBe(
            "JZ!",
        );
        // JZ/JZ! lives in .row-title, so overwriting .col-missing cannot erase it
        expect(after.querySelector(".col-missing").textContent).toBe("");

        renderSongEditorV2(
            makeSong({
                id: 1,
                jazler_id: 84827,
                jazler_path: "Z:\\Songs\\2026\\Old.mp3",
                source_path: "Z:\\Songs\\2026\\Old.mp3",
                jazler_path_drift: false,
            }),
        );
        expect(
            document.querySelector(".editor-jazler-status .pill.done")
                .textContent,
        ).toBe("In Jazler #84827");

        // Surgical update on non-structural scalar edit flips to drift warning
        updateEditorJazlerStatus(
            makeSong({
                id: 1,
                jazler_id: 84827,
                jazler_path: "Z:\\Songs\\2026\\Old.mp3",
                source_path: "Z:\\Songs\\2026\\New.mp3",
                jazler_path_drift: true,
            }),
        );
        const status = document.querySelector(".editor-jazler-status");
        expect(status.querySelector(".pill.miss").textContent).toBe(
            "Jazler path out of sync (#84827)",
        );
        const box = document.querySelector(".jazler-drift-box");
        expect(box.textContent).toContain("Z:\\Songs\\2026\\Old.mp3");
        expect(box.textContent).toContain("Z:\\Songs\\2026\\New.mp3");

        // Clears surgically when moved back or after Jazler sync
        updateEditorJazlerStatus(
            makeSong({
                id: 1,
                jazler_id: 84827,
                jazler_path: "Z:\\Songs\\2026\\Old.mp3",
                source_path: "Z:\\Songs\\2026\\Old.mp3",
                jazler_path_drift: false,
            }),
        );
        expect(document.querySelector(".jazler-drift-box")).toBeNull();
        expect(
            document.querySelector(".editor-jazler-status .pill.done")
                .textContent,
        ).toBe("In Jazler #84827");
    });
});
