/**
 * Album Editor V2 renderer & list row patching tests.
 * jsdom, no mocks.
 */

import { beforeEach, describe, expect, test } from "vitest";
import {
    patchAlbumRow,
    renderAlbumDetailComplete,
    renderAlbums,
} from "../../../src/static/js/dashboard/renderers/albums.js";

function mountWorkspace() {
    document.body.innerHTML = `
<div id="entity-workspace" class="active">
  <div class="entity-list-pane">
    <div class="entity-list-header">
      <span class="entity-list-title" id="entity-list-title">Results</span>
      <div class="entity-list-controls" id="entity-list-controls"></div>
      <div class="entity-list-actions" id="entity-list-actions"></div>
    </div>
    <div class="entity-list-body" id="results-container"></div>
  </div>
  <div class="entity-detail-pane" id="detail-panel"></div>
</div>`;
}

function makeCtx(albums = []) {
    const state = {
        cachedAlbums: albums,
        displayedItems: [],
        selectedIndex: -1,
        settings: { blur_saves_scalars: true },
        validationRules: {},
    };
    const detailPanel = document.getElementById("detail-panel");
    const resultsContainer = document.getElementById("results-container");
    return {
        elements: { detailPanel, resultsContainer },
        getState: () => state,
        setState: (patch) => Object.assign(state, patch),
        updateResultsSummary: () => {},
        showDetailPanel: (html) => {
            detailPanel.innerHTML = html;
        },
    };
}

function makeAlbum(overrides = {}) {
    return {
        id: 100,
        title: "Nevermind",
        album_type: "Album",
        release_year: 1991,
        display_artist: "Nirvana",
        display_publisher: "DGC",
        song_count: 2,
        can_delete: false,
        is_suspect_single: false,
        missing_fields: [],
        credits: [
            {
                album_id: 100,
                name_id: 20,
                identity_id: 2,
                role_id: 1,
                role_name: "Performer",
                display_name: "Nirvana",
            },
        ],
        publishers: [{ id: 10, name: "DGC", parent_name: "Universal" }],
        songs: [
            {
                id: 1,
                display_title: "Smells Like Teen Spirit",
                display_artist: "Nirvana",
                formatted_duration: "5:01",
                disc_number: 1,
                track_number: 1,
                is_primary: true,
            },
            {
                id: 2,
                display_title: "In Bloom",
                display_artist: "Nirvana",
                formatted_duration: "4:14",
                disc_number: 1,
                track_number: 2,
                is_primary: false,
            },
        ],
        ...overrides,
    };
}

describe("renderAlbumDetailComplete (V2 editor)", () => {
    beforeEach(mountWorkspace);

    test("renders inline scalar fields, chip inputs, ordered tracks, and action sidebar", () => {
        const ctx = makeCtx();
        renderAlbumDetailComplete(ctx, makeAlbum());

        const titleInput = document.getElementById("af-title");
        expect(titleInput.value).toBe("Nevermind");
        expect(titleInput.readOnly).toBe(false);

        const caseBtns = document.querySelectorAll(
            '[data-action="format-case"][data-entity-type="album"]',
        );
        expect(caseBtns).toHaveLength(2);

        const yearInput = document.getElementById("af-year");
        expect(yearInput.value).toBe("1991");

        const typeSelect = document.getElementById("af-type");
        expect(typeSelect.value).toBe("Album");

        const artistChip = document.querySelector(
            '[data-chip-field="artist"] .chip-input__chip-label',
        );
        expect(artistChip.textContent).toBe("Nirvana");
        expect(artistChip.dataset.identityId).toBe("2");

        const pubChip = document.querySelector(
            '[data-chip-field="publisher"] .chip-input__chip-label',
        );
        expect(pubChip.textContent).toBe("DGC (Universal)");
        expect(pubChip.dataset.itemId).toBe("10");

        const rows = document.querySelectorAll(".album-track-row");
        expect(rows).toHaveLength(2);
        expect(
            rows[0].querySelector(".album-track-star").classList.contains("is-primary"),
        ).toBe(true);
        expect(
            rows[1].querySelector(".album-track-star").classList.contains("is-primary"),
        ).toBe(false);
        expect(
            rows[0].querySelector('[data-track-field="track_number"]').value,
        ).toBe("1");
        expect(
            rows[1].querySelector('[data-track-field="track_number"]').value,
        ).toBe("2");

        const deleteBtn = document.querySelector(
            '.action-sidebar [data-action="delete-album"]',
        );
        expect(deleteBtn.disabled).toBe(true);
        expect(
            document.querySelector(
                '.action-sidebar [data-action="sync-album-from-song"]',
            ),
        ).not.toBeNull();
    });

    test("marks missing required fields with .missing class", () => {
        const ctx = makeCtx();
        renderAlbumDetailComplete(
            ctx,
            makeAlbum({
                release_year: null,
                album_type: null,
                credits: [],
                publishers: [],
                songs: [],
                song_count: 0,
                can_delete: true,
                missing_fields: [
                    { name: "artist", pill: "ART" },
                    { name: "year", pill: "YR" },
                    { name: "publisher", pill: "PUB" },
                    { name: "type", pill: "TYP" },
                ],
            }),
        );

        expect(
            document
                .querySelector('[data-album-field="title"]')
                .classList.contains("missing"),
        ).toBe(false);
        expect(
            document
                .querySelector('[data-chip-field="artist"]')
                .classList.contains("missing"),
        ).toBe(true);
        expect(
            document
                .querySelector('[data-chip-field="publisher"]')
                .classList.contains("missing"),
        ).toBe(true);
        expect(
            document
                .querySelector('[data-album-field="type"]')
                .classList.contains("missing"),
        ).toBe(true);
        expect(
            document
                .querySelector('[data-album-field="year"]')
                .classList.contains("missing"),
        ).toBe(true);

        const typeSelect = document.getElementById("af-type");
        expect(typeSelect.value).toBe("");

        const deleteBtn = document.querySelector(
            '.action-sidebar [data-action="delete-album"]',
        );
        expect(deleteBtn.disabled).toBe(false);
    });

    test("preserves non-standard album types in the Type select", () => {
        const ctx = makeCtx();
        renderAlbumDetailComplete(ctx, makeAlbum({ album_type: "LP" }));
        const typeSelect = document.getElementById("af-type");
        expect(typeSelect.value).toBe("LP");
    });

    test("renders suspect-single badge and notice when flagged", () => {
        const ctx = makeCtx();
        renderAlbumDetailComplete(
            ctx,
            makeAlbum({ album_type: "Single", is_suspect_single: true }),
        );
        expect(document.querySelector(".album-suspect-notice")).not.toBeNull();
        expect(
            document.querySelector(".album-editor-header-meta .suspect"),
        ).not.toBeNull();
    });

    test("renders non-Performer album credits instead of hiding them", () => {
        const ctx = makeCtx();
        renderAlbumDetailComplete(
            ctx,
            makeAlbum({
                credits: [
                    {
                        album_id: 100,
                        name_id: 20,
                        identity_id: 2,
                        role_id: 1,
                        role_name: "Performer",
                        display_name: "Nirvana",
                    },
                    {
                        album_id: 100,
                        name_id: 30,
                        identity_id: 3,
                        role_id: 4,
                        role_name: "Producer",
                        display_name: "Butch Vig",
                    },
                ],
            }),
        );
        const catLabels = [
            ...document.querySelectorAll(".chip-input__tag-cat"),
        ].map((el) => el.textContent);
        expect(catLabels).toContain("Producer");
    });

    test("groups tracks into Disc boxes with Disc 0 for unset, gap placeholders, and duplicate flags", () => {
        const ctx = makeCtx();
        renderAlbumDetailComplete(
            ctx,
            makeAlbum({
                song_count: 5,
                songs: [
                    {
                        id: 1,
                        display_title: "One",
                        display_artist: "A",
                        formatted_duration: "3:00",
                        disc_number: 1,
                        track_number: 1,
                        is_primary: true,
                    },
                    {
                        id: 2,
                        display_title: "Three A",
                        display_artist: "A",
                        formatted_duration: "3:10",
                        disc_number: 1,
                        track_number: 3,
                        is_primary: true,
                    },
                    {
                        id: 3,
                        display_title: "Three B",
                        display_artist: "A",
                        formatted_duration: "3:20",
                        disc_number: 1,
                        track_number: 3,
                        is_primary: true,
                    },
                    {
                        id: 4,
                        display_title: "Unnumbered",
                        display_artist: "A",
                        formatted_duration: "2:50",
                        disc_number: 1,
                        track_number: null,
                        is_primary: true,
                    },
                    {
                        id: 5,
                        display_title: "No Disc Song",
                        display_artist: "A",
                        formatted_duration: "4:00",
                        disc_number: null,
                        track_number: 2,
                        is_primary: true,
                    },
                ],
            }),
        );

        const boxes = [...document.querySelectorAll(".album-disc-box")];
        expect(boxes).toHaveLength(2);
        // Disc 0 (unset) appears first so newly linked tracks are immediately visible
        expect(boxes[0].dataset.discBox).toBe("0");
        expect(boxes[0].classList.contains("is-unset")).toBe(true);
        expect(boxes[0].querySelector(".album-disc-title").textContent).toBe(
            "Disc 0",
        );
        expect(boxes[1].dataset.discBox).toBe("1");
        expect(boxes[1].querySelector(".album-disc-title").textContent).toBe(
            "Disc 1",
        );

        // Disc 0 is missing slot 1; Disc 1 is missing slot 2
        const d0Placeholders = boxes[0].querySelectorAll(
            ".album-track-placeholder",
        );
        expect(d0Placeholders).toHaveLength(1);
        expect(d0Placeholders[0].dataset.slotNumber).toBe("1");

        const d1Placeholders = boxes[1].querySelectorAll(
            ".album-track-placeholder",
        );
        expect(d1Placeholders).toHaveLength(1);
        expect(d1Placeholders[0].dataset.slotNumber).toBe("2");

        // Duplicate track #3 flagged on both rows
        const dupInputs = boxes[1].querySelectorAll(
            ".album-track-num.is-duplicate",
        );
        expect(dupInputs).toHaveLength(2);

        // Unnumbered song lands at the top of Disc 1 (before track 1)
        const d1Rows = [...boxes[1].querySelectorAll(".album-track-row")];
        expect(d1Rows[0].dataset.songId).toBe("4");

        // Expected track counts: Disc 0 has 1 song (max 2 => 1/2), Disc 1 has 4 songs (max 3 => 4/4), total 5/6
        expect(boxes[0].querySelector(".album-disc-count").textContent).toBe(
            "1/2 tracks",
        );
        expect(boxes[0].querySelector(".album-track-total").textContent).toBe(
            "/2",
        );
        expect(boxes[1].querySelector(".album-disc-count").textContent).toBe(
            "4/4 tracks",
        );
        expect(document.querySelectorAll(".editor-section-title")[1].textContent).toContain(
            "Track List (5/6)",
        );
    });

    test("renders incomplete count pill in album list when expected_track_count exceeds song_count", () => {
        const albums = [
            {
                id: 100,
                title: "Dussanova",
                album_type: "Album",
                release_year: 2026,
                display_artist: "Dussanova",
                display_publisher: "Aquarius",
                song_count: 29,
                expected_track_count: 30,
                can_delete: false,
                is_suspect_single: false,
                missing_fields: [],
            },
        ];
        const ctx = makeCtx(albums);
        renderAlbums(ctx, albums);

        const pill = document.querySelector(".album-row .album-track-count");
        expect(pill.textContent).toBe("29/30");
        expect(pill.classList.contains("incomplete")).toBe(true);
    });
});

describe("patchAlbumRow", () => {
    beforeEach(mountWorkspace);

    test("updates list row pills, title, active state, and unlinked count in place", () => {
        const initial = [
            {
                id: 100,
                title: "Old Title",
                album_type: "Single",
                release_year: null,
                display_artist: null,
                display_publisher: "",
                song_count: 1,
                can_delete: false,
                is_suspect_single: false,
                missing_fields: [
                    { name: "artist", pill: "ART" },
                    { name: "year", pill: "YR" },
                    { name: "publisher", pill: "PUB" },
                ],
            },
        ];
        const ctx = makeCtx(initial);
        renderAlbums(ctx, initial);

        const rowBefore = document.querySelector('.album-row[data-album-id="100"]');
        rowBefore.classList.add("active");

        const patched = patchAlbumRow(ctx, {
            id: 100,
            title: "New Title",
            album_type: "Album",
            release_year: 2024,
            display_artist: "Nirvana",
            display_publisher: "DGC",
            song_count: 0,
            can_delete: true,
            is_suspect_single: false,
            missing_fields: [],
        });

        expect(patched).toBe(true);
        const rowAfter = document.querySelector('.album-row[data-album-id="100"]');
        expect(rowAfter.classList.contains("active")).toBe(true);
        expect(rowAfter.querySelector(".entity-row-title").textContent).toContain(
            "New Title",
        );
        expect(rowAfter.querySelector(".entity-row-sub").textContent).toBe(
            "Nirvana",
        );
        expect(rowAfter.querySelectorAll(".pill.miss")).toHaveLength(0);
        expect(
            document.getElementById("entity-list-actions").textContent,
        ).toContain("Delete 1 unlinked");
    });
});
