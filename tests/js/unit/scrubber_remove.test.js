/**
 * Listen modal (scrubber) Remove menu + tombstone state.
 * Real module against a jsdom copy of the modal markup; no mocks. The
 * waveform fetch fails in jsdom and is swallowed by the module, as in a
 * browser that cannot reach the server.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { REJECT_REASONS } from "../../../src/static/js/dashboard/constants.js";

const MARKUP = `
<div id="scrubber-modal" class="link-modal-overlay" style="display:none">
  <div class="link-modal scrubber-window">
    <span id="scrubber-modal-artist" hidden></span>
    <span id="scrubber-modal-title">Player</span>
    <div id="scrubber-waveform-box"></div>
    <div class="scrubber-transport">
      <button id="scrubber-play-pause" type="button"></button>
      <span id="scrubber-time-current">0:00</span>
      <span id="scrubber-time-total">0:00</span>
      <span class="scrubber-remove">
        <button id="scrubber-remove-btn" type="button" disabled>Remove Song</button>
        <div id="scrubber-remove-menu" hidden></div>
      </span>
      <input id="scrubber-volume" type="range" min="0" max="1" value="1" step="0.05">
    </div>
    <div id="scrubber-tags-section">
      <span class="scrubber-tags-label">Tags</span>
      <div id="scrubber-tags"></div>
    </div>
    <audio id="scrubber-audio"></audio>
  </div>
</div>`;

let scrubber;
const el = (id) => document.getElementById(id);
const options = () => [...el("scrubber-remove-menu").querySelectorAll("button")];

// Opens the modal on a song and waits for the tag editor callback, which is
// what enables the Remove button.
async function open(songId, removal = { processingStatus: 1, inStaging: true }) {
    const navigated = [];
    scrubber.openScrubberModal(songId, "Song", {
        onRenderTags: async (container) => {
            container.innerHTML = '<span class="chip">rock</span>';
            return { handle: { expand() {} }, artist: "Artist", removal };
        },
        onNavigate: (direction) => {
            navigated.push(direction);
            return { id: songId + direction, title: "Next", artist: null };
        },
    });
    await vi.waitFor(() => expect(el("scrubber-remove-btn").disabled).toBe(false));
    return navigated;
}

function press(key) {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    return event;
}

// jsdom has no canvas; the waveform only needs these calls to exist.
HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {},
    setTransform() {},
    fillRect() {},
});

beforeEach(async () => {
    document.body.innerHTML = MARKUP;
    vi.resetModules();
    scrubber = await import(
        "../../../src/static/js/dashboard/components/scrubber_modal.js"
    );
});

// Each test imports a fresh module, but `document` is shared: a modal left
// open would keep its key listeners and swallow the next test's key presses.
afterEach(() => {
    scrubber.closeScrubberModal();
    expect(el("scrubber-modal").style.display).toBe("none");
});

describe("Remove menu", () => {
    test("offers every reject reason plus plain delete, all aimed at the open song", async () => {
        await open(7);
        expect(options().map((b) => b.textContent)).toEqual([
            ...REJECT_REASONS.map((r) => r.label),
            "Just Delete",
        ]);
        expect(options().map((b) => b.dataset.reason)).toEqual([
            ...REJECT_REASONS.map((r) => r.value),
            undefined,
        ]);
        for (const b of options()) {
            expect(b.dataset.action).toBe("scrubber-remove");
            expect(b.dataset.id).toBe("7");
        }
    });

    test("stays disabled until the song's details arrive", () => {
        scrubber.openScrubberModal(7, "Song", {
            onRenderTags: () => new Promise(() => {}),
        });
        expect(el("scrubber-remove-btn").disabled).toBe(true);
    });

    test("plain delete carries the song state the file prompt depends on", async () => {
        await open(7, { processingStatus: 0, inStaging: false });
        const plain = options().at(-1);
        expect(plain.dataset.processingStatus).toBe("0");
        expect(plain.dataset.inStaging).toBe("0");
    });

    test("button toggles the menu", async () => {
        await open(7);
        el("scrubber-remove-btn").click();
        expect(el("scrubber-remove-menu").hidden).toBe(false);
        el("scrubber-remove-btn").click();
        expect(el("scrubber-remove-menu").hidden).toBe(true);
    });

    test("Escape closes only the menu, then the modal", async () => {
        await open(7);
        el("scrubber-remove-btn").click();
        press("Escape");
        expect(el("scrubber-remove-menu").hidden).toBe(true);
        expect(el("scrubber-modal").style.display).toBe("flex");
        press("Escape");
        expect(el("scrubber-modal").style.display).toBe("none");
    });

    test("a click elsewhere closes the menu", async () => {
        await open(7);
        el("scrubber-remove-btn").click();
        el("scrubber-waveform-box").dispatchEvent(
            new MouseEvent("mousedown", { bubbles: true }),
        );
        expect(el("scrubber-remove-menu").hidden).toBe(true);
    });

    test("navigating closes the menu and re-aims it at the new song", async () => {
        await open(7);
        el("scrubber-remove-btn").click();
        press("ArrowDown");
        expect(el("scrubber-remove-menu").hidden).toBe(true);
        expect(options()[0].dataset.id).toBe("8");
    });
});

describe("removal", () => {
    test("refuses to start for another song or while one is under way", async () => {
        await open(7);
        expect(scrubber.beginScrubberRemoval(99)).toBeNull();
        const removal = scrubber.beginScrubberRemoval(7);
        expect(removal).not.toBeNull();
        expect(scrubber.beginScrubberRemoval(7)).toBeNull();

        removal.fail();
        const retry = scrubber.beginScrubberRemoval(7);
        expect(retry).not.toBeNull();
        retry.fail();
    });

    test("while in flight: stream released, controls locked, no navigation, no close", async () => {
        const navigated = await open(7);
        const removal = scrubber.beginScrubberRemoval(7);

        expect(el("scrubber-audio").hasAttribute("src")).toBe(false);
        expect(el("scrubber-remove-btn").disabled).toBe(true);
        expect(el("scrubber-play-pause").disabled).toBe(true);

        press("ArrowDown");
        expect(navigated).toEqual([]);
        press("Escape");
        scrubber.closeScrubberModal();
        expect(el("scrubber-modal").style.display).toBe("flex");

        removal.fail(); // the lock lifts once the request has an outcome
    });

    test("failure puts the live song back", async () => {
        await open(7);
        scrubber.beginScrubberRemoval(7).fail();

        expect(el("scrubber-audio").getAttribute("src")).toBe("/api/v1/songs/7/audio");
        expect(el("scrubber-remove-btn").disabled).toBe(false);
        expect(el("scrubber-remove-btn").textContent).toBe("Remove Song");
        expect(el("scrubber-play-pause").disabled).toBe(false);
        expect(document.querySelector(".scrubber-window--dead")).toBeNull();
        expect(el("scrubber-tags").textContent).toBe("rock");
    });

    test("success freezes the modal as a tombstone", async () => {
        await open(7);
        scrubber.beginScrubberRemoval(7).succeed("Rejected: Bad Song");

        expect(document.querySelector(".scrubber-window--dead")).not.toBeNull();
        expect(el("scrubber-tags").textContent).toBe("Rejected: Bad Song");
        expect(el("scrubber-remove-btn").hidden).toBe(true);
        expect(el("scrubber-play-pause").disabled).toBe(true);
        expect(el("scrubber-audio").hasAttribute("src")).toBe(false);
        expect(el("scrubber-modal-title").textContent).toBe("Song");
        expect(el("scrubber-modal").style.display).toBe("flex");
    });

    test("stepping off a tombstone brings the modal back to life on the next song", async () => {
        const navigated = await open(7);
        scrubber.beginScrubberRemoval(7).succeed("Deleted");

        press("ArrowDown");

        expect(navigated).toEqual([1]);
        expect(document.querySelector(".scrubber-window--dead")).toBeNull();
        expect(el("scrubber-remove-btn").hidden).toBe(false);
        expect(el("scrubber-play-pause").disabled).toBe(false);
        expect(el("scrubber-audio").getAttribute("src")).toBe("/api/v1/songs/8/audio");
        await vi.waitFor(() => expect(el("scrubber-tags").textContent).toBe("rock"));
    });

    test("closing on a tombstone leaves a clean modal for the next open", async () => {
        await open(7);
        scrubber.beginScrubberRemoval(7).succeed("Deleted");
        scrubber.closeScrubberModal();

        expect(el("scrubber-modal").style.display).toBe("none");
        await open(9);
        expect(document.querySelector(".scrubber-window--dead")).toBeNull();
        expect(el("scrubber-remove-btn").hidden).toBe(false);
    });

    test("an outcome arriving after the modal closed changes nothing", async () => {
        await open(7);
        const removal = scrubber.beginScrubberRemoval(7);
        // The modal cannot close while locked, so finish the request, close,
        // reopen on another song, and replay a late outcome for the old one.
        removal.fail();
        scrubber.closeScrubberModal();
        await open(9);
        removal.succeed("Deleted");
        expect(document.querySelector(".scrubber-window--dead")).toBeNull();
    });
});
