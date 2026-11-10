import { REJECT_REASONS } from "../constants.js";
import { wasMousedownInside } from "./utils.js";
import { createModalLifecycle } from "./modal_lifecycle.js";

const overlay = document.getElementById("scrubber-modal");
const titleEl = document.getElementById("scrubber-modal-title");
const artistEl = document.getElementById("scrubber-modal-artist");
const audio = document.getElementById("scrubber-audio");
const waveformBox = document.getElementById("scrubber-waveform-box");
const playBtn = document.getElementById("scrubber-play-pause");
const volumeBar = document.getElementById("scrubber-volume");
const timeCurrent = document.getElementById("scrubber-time-current");
const timeTotal = document.getElementById("scrubber-time-total");
const tagsBox = document.getElementById("scrubber-tags");
const tagsSection = document.getElementById("scrubber-tags-section");
const windowEl = overlay.querySelector(".scrubber-window");
const removeBtn = document.getElementById("scrubber-remove-btn");
const removeMenu = document.getElementById("scrubber-remove-menu");

const REMOVE_LABEL = "Remove Song";

// A removal request is in flight: navigation and close wait for it, so its
// outcome always lands on the song it was sent for.
let _removing = false;

let _currentId = null;
let _currentTitle = null;
let _onRenderTags = null;
let _tagsHandle = null;
let _tagsRequestId = 0;
let _onClose = null;
let _onNavigate = null;
let _autoPlay = false;
let modal;

// Waveform canvas + playhead inside the waveform box
waveformBox.style.position = "relative";

const waveformCanvas = document.createElement("canvas");
waveformCanvas.style.cssText = `
    position: absolute; top: 0; left: 0; width: 100%; height: 100%;
    display: block; pointer-events: none;
`;
waveformBox.appendChild(waveformCanvas);

const playhead = document.createElement("div");
playhead.style.cssText = `
    position: absolute; top: 0; left: 0; width: 2px; height: 100%;
    background: var(--accent, #7c6af7); pointer-events: none;
`;
waveformBox.appendChild(playhead);

let _peaks = null;
let _peaksRequestId = 0;

function downsample(peaks, targetCount) {
    if (targetCount >= peaks.length) return peaks.slice();
    const out = new Array(targetCount);
    const ratio = peaks.length / targetCount;
    for (let i = 0; i < targetCount; i++) {
        const start = Math.floor(i * ratio);
        const end = Math.floor((i + 1) * ratio);
        let sum = 0;
        const n = Math.max(1, end - start);
        for (let j = start; j < end; j++) sum += peaks[j];
        out[i] = sum / n;
    }
    return out;
}

function _setupCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const cssW = waveformBox.clientWidth;
    const cssH = waveformBox.clientHeight;
    if (cssW === 0 || cssH === 0) return null;
    waveformCanvas.width = Math.floor(cssW * dpr);
    waveformCanvas.height = Math.floor(cssH * dpr);
    const ctx = waveformCanvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    return { ctx, cssW, cssH };
}

function renderPlaceholder() {
    const setup = _setupCanvas();
    if (!setup) return;
    const { ctx, cssW, cssH } = setup;

    const barPx = 2;
    const gapPx = 1;
    const stride = barPx + gapPx;
    const barCount = Math.max(1, Math.floor(cssW / stride));

    const styles = getComputedStyle(document.documentElement);
    const color = styles.getPropertyValue("--accent").trim() || "#7c6af7";
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.18;

    const mid = cssH / 2;
    for (let i = 0; i < barCount; i++) {
        ctx.fillRect(i * stride, mid - 1, barPx, 2);
    }
    ctx.globalAlpha = 1;
}

function renderWaveform() {
    if (!_peaks) return;
    const setup = _setupCanvas();
    if (!setup) return;
    const { ctx, cssW, cssH } = setup;

    const barPx = 2;
    const gapPx = 1;
    const stride = barPx + gapPx;
    const barCount = Math.max(1, Math.floor(cssW / stride));
    const bars = downsample(_peaks, barCount);

    const styles = getComputedStyle(document.documentElement);
    const color = styles.getPropertyValue("--accent").trim() || "#7c6af7";
    ctx.fillStyle = color;

    const mid = cssH / 2;
    const maxHalf = cssH / 2 - 1;
    for (let i = 0; i < bars.length; i++) {
        const h = Math.max(1, bars[i] * maxHalf);
        const x = i * stride;
        ctx.fillRect(x, mid - h, barPx, h * 2);
    }
}

async function loadWaveform(songId) {
    _peaks = null;
    renderPlaceholder();

    const requestId = ++_peaksRequestId;
    try {
        const res = await fetch(`/api/v1/songs/${songId}/waveform`);
        if (!res.ok) return;
        const data = await res.json();
        if (requestId !== _peaksRequestId) return; // stale
        _peaks = data.peaks;
        renderWaveform();
    } catch (err) {
        console.warn("Waveform load failed:", err);
    }
}

window.addEventListener("resize", () => {
    if (overlay.style.display === "none") return;
    if (_peaks) renderWaveform();
    else renderPlaceholder();
});

function fmt(secs) {
    if (!isFinite(secs)) return "0:00";
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60)
        .toString()
        .padStart(2, "0");
    return `${m}:${s}`;
}

function updatePlayhead() {
    const pct = audio.duration ? (audio.currentTime / audio.duration) * 100 : 0;
    playhead.style.left = `${pct}%`;
}

function updatePlayBtn() {
    playBtn.textContent = audio.paused ? "▶" : "⏸";
}

audio.addEventListener("timeupdate", () => {
    if (!audio.duration) return;
    updatePlayhead();
    timeCurrent.textContent = fmt(audio.currentTime);
});

audio.addEventListener("loadedmetadata", () => {
    timeTotal.textContent = fmt(audio.duration);
    updatePlayhead();
});

audio.addEventListener("play", updatePlayBtn);
audio.addEventListener("pause", updatePlayBtn);
audio.addEventListener("ended", updatePlayBtn);

// Click anywhere on the box to seek
waveformBox.addEventListener("click", (e) => {
    if (!audio.duration) return;
    const rect = waveformBox.getBoundingClientRect();
    const pct = (e.clientX - rect.left) / rect.width;
    audio.currentTime = pct * audio.duration;
});

waveformBox.style.cursor = "pointer";

playBtn.addEventListener("click", () => {
    if (audio.paused) {
        audio.play();
    } else {
        audio.pause();
    }
});

volumeBar.addEventListener("input", () => {
    audio.volume = volumeBar.value;
});

// ─── Remove menu ──────────────────────────────────────────────
// One button whose choices float out of it (nothing in the modal shifts).
// The choices are plain data-action buttons: the click itself is handled by
// SongActionsHandler, which calls back in through beginScrubberRemoval().

removeMenu.innerHTML = [
    ...REJECT_REASONS.map(
        (r) =>
            `<button type="button" class="scrubber-remove__option" data-action="scrubber-remove" data-reason="${r.value}">${r.label}</button>`,
    ),
    `<button type="button" class="scrubber-remove__option scrubber-remove__option--delete" data-action="scrubber-remove" title="Remove without a reason">Just Delete</button>`,
].join("");

function closeRemoveMenu() {
    if (removeMenu.hidden) return;
    removeMenu.hidden = true;
    document.removeEventListener("keydown", handleRemoveMenuKeydown, true);
    document.removeEventListener("mousedown", handleRemoveMenuOutside, true);
}

function openRemoveMenu() {
    removeMenu.hidden = false;
    // Capture phase: Escape must close only the menu, before the modal's own
    // Escape handler (bubble phase on document) gets to close the modal.
    document.addEventListener("keydown", handleRemoveMenuKeydown, true);
    document.addEventListener("mousedown", handleRemoveMenuOutside, true);
}

function handleRemoveMenuKeydown(e) {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    closeRemoveMenu();
}

function handleRemoveMenuOutside(e) {
    if (removeMenu.contains(e.target) || removeBtn.contains(e.target)) return;
    closeRemoveMenu();
}

removeBtn.addEventListener("click", () => {
    if (removeMenu.hidden) openRemoveMenu();
    else closeRemoveMenu();
});

// Point the menu at a song. The button stays disabled until the song's
// details arrive (setRemovable), which also proves the song is still alive.
function resetRemove(songId) {
    closeRemoveMenu();
    _removing = false;
    removeBtn.disabled = true;
    removeBtn.hidden = false;
    removeBtn.textContent = REMOVE_LABEL;
    for (const option of removeMenu.querySelectorAll("button")) {
        option.dataset.id = songId ?? "";
        delete option.dataset.processingStatus;
        delete option.dataset.inStaging;
    }
}

// The plain-delete choice carries the song's state, which decides whether the
// user is asked about the file on disk (same rule as the sidebar Delete).
function setRemovable({ processingStatus, inStaging }) {
    const plainDelete = removeMenu.querySelector(
        ".scrubber-remove__option--delete",
    );
    plainDelete.dataset.processingStatus = String(processingStatus);
    plainDelete.dataset.inStaging = inStaging ? "1" : "0";
    removeBtn.disabled = false;
}

function clearDeadState() {
    windowEl.classList.remove("scrubber-window--dead");
    tagsSection.style.minHeight = "";
    playBtn.disabled = false;
}

/**
 * Start removing the song the modal is on. Lets go of the audio stream first:
 * the server cannot delete a file it is still sending to the player.
 * Returns the two ways the removal can end, or null when it must not start:
 * the modal is no longer on that song, or a removal is already under way
 * (a second click on the menu).
 *
 * @param {number|string} songId
 * @returns {{ fail: () => void, succeed: (label: string) => void } | null}
 */
export function beginScrubberRemoval(songId) {
    const isCurrent = () => String(_currentId) === String(songId);
    if (!isCurrent() || _removing) return null;

    const resumeAt = audio.currentTime;
    const wasPlaying = !audio.paused;

    _removing = true;
    closeRemoveMenu();
    removeBtn.disabled = true;
    removeBtn.textContent = "Removing...";
    playBtn.disabled = true;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();

    return {
        // Nothing was removed: put the song back the way it was playing.
        fail: () => {
            if (!isCurrent()) return;
            _removing = false;
            removeBtn.disabled = false;
            removeBtn.textContent = REMOVE_LABEL;
            playBtn.disabled = false;
            audio.addEventListener(
                "loadedmetadata",
                () => {
                    // The user may have moved on before this song reloaded;
                    // never seek or start whatever is loaded now.
                    if (!isCurrent()) return;
                    audio.currentTime = resumeAt;
                    if (wasPlaying) {
                        audio
                            .play()
                            .catch((err) =>
                                console.warn("Resume after failed removal blocked:", err),
                            );
                    }
                },
                { once: true },
            );
            audio.src = `/api/v1/songs/${songId}/audio`;
        },
        // The song is gone: freeze the modal on it until the user moves on.
        succeed: (label) => {
            if (!isCurrent()) return;
            _removing = false;
            removeBtn.hidden = true;
            // Hold the tag area's height so the modal does not jump.
            tagsSection.style.minHeight = `${tagsSection.offsetHeight}px`;
            _tagsHandle = null;
            _tagsRequestId++;
            const tombstone = document.createElement("span");
            tombstone.className = "scrubber-dead-label";
            tombstone.textContent = label;
            tagsBox.replaceChildren(tombstone);
            windowEl.classList.add("scrubber-window--dead");
            updatePlayBtn();
        },
    };
}

function seek(delta) {
    audio.currentTime = Math.max(
        0,
        Math.min(audio.duration || 0, audio.currentTime + delta),
    );
}

// Scrubber keydown handler — only active when modal is open
function handleScrubberKeydown(e) {
    if (overlay.style.display === "none") return;
    if (e.target.tagName === "INPUT") return;

    // Safety: ignore if a sub-modal is open on top of the scrubber
    const subModals = ["link-modal", "edit-modal", "confirm-modal", "spotify-modal", "splitter-modal", "filename-parser-modal"];
    if (subModals.some(id => document.getElementById(id)?.style.display === "flex")) return;
    if (e.key === " ") {
        e.preventDefault();
        e.stopImmediatePropagation();
        playBtn.click();
    }
    if (e.key === "ArrowLeft" || e.key === "a") {
        e.preventDefault();
        e.stopImmediatePropagation();
        seek(-10);
    }
    if (e.key === "ArrowRight" || e.key === "d") {
        e.preventDefault();
        e.stopImmediatePropagation();
        seek(10);
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (_removing) return;
        closeRemoveMenu();
        if (!_onNavigate) return;
        const next = _onNavigate(e.key === "ArrowDown" ? 1 : -1);
        if (next) loadSong(next.id, next.title, _autoPlay, next.artist);
    }
    if (e.key === "+" || e.key === "NumpadAdd") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (_tagsHandle) _tagsHandle.expand();
    }
    if (e.key === "Enter") {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeScrubberModal();
    }
}

function setArtist(artist) {
    artistEl.textContent = artist || "";
    artistEl.hidden = !artist;
}

// Build the inline tag editor for the current song. The renderer is supplied
// by the orchestrator; isCurrent() lets it bail before touching the DOM when
// the user has already navigated to another song mid-fetch.
async function loadTags(songId) {
    _tagsHandle = null;
    tagsBox.innerHTML = "";
    if (!_onRenderTags) return;
    const requestId = ++_tagsRequestId;
    try {
        const result = await _onRenderTags(
            tagsBox,
            songId,
            () => requestId === _tagsRequestId,
        );
        if (requestId !== _tagsRequestId || !result) return;
        _tagsHandle = result.handle;
        setRemovable(result.removal);
        // The detail fetch is authoritative for the artist line: it fills it
        // in when the caller didn't know it, and clears a stale one.
        setArtist(result.artist);
        // Escape inside the add-input collapses it without closing the modal
        const input = tagsBox.querySelector(".chip-input__text");
        input?.addEventListener("keydown", (e) => {
            if (e.key === "Escape") e.stopPropagation();
        });
    } catch (err) {
        console.warn("Tag editor load failed:", err);
    }
}

// Swap the audio/title/waveform for a song into the already-open modal.
// Does NOT touch modal lifecycle (listeners stay registered once per open).
function loadSong(songId, title, autoPlay, artist = null) {
    _currentId = songId;
    _currentTitle = title;
    resetRemove(songId);
    clearDeadState();
    audio.pause();
    audio.src = `/api/v1/songs/${songId}/audio`;
    timeCurrent.textContent = "0:00";
    timeTotal.textContent = "0:00";
    updatePlayhead();
    updatePlayBtn();
    titleEl.textContent = title || "Player";
    setArtist(artist);
    loadWaveform(songId);
    loadTags(songId);
    if (autoPlay) {
        audio
            .play()
            .catch((err) => console.warn("Auto-play blocked by browser:", err));
    }
}

export function openScrubberModal(
    songId,
    title,
    {
        autoPlay = false,
        artist = null,
        onRenderTags = null,
        onClose = null,
        onNavigate = null,
    } = {},
) {
    modal.open(songId, title, {
        autoPlay,
        artist,
        onRenderTags,
        onClose,
        onNavigate,
    });
}

export function closeScrubberModal() {
    modal.close();
}

// ─── Modal Lifecycle ──────────────────────────────────────────

modal = createModalLifecycle(overlay, {
    onOpen: (songId, title, { autoPlay, artist, onRenderTags, onClose, onNavigate }) => {
        _onRenderTags = onRenderTags;
        _onClose = onClose;
        _onNavigate = onNavigate;
        _autoPlay = autoPlay;

        loadSong(songId, title, autoPlay, artist);

        document.addEventListener("keydown", handleScrubberKeydown);
    },
    onClose: () => {
        document.removeEventListener("keydown", handleScrubberKeydown);
        audio.pause();
        audio.src = "";
        _peaksRequestId++;
        _peaks = null;
        const ctx = waveformCanvas.getContext("2d");
        ctx.clearRect(0, 0, waveformCanvas.width, waveformCanvas.height);
        _currentId = null;
        _currentTitle = null;
        _onRenderTags = null;
        _tagsHandle = null;
        _tagsRequestId++;
        tagsBox.innerHTML = "";
        resetRemove(null);
        clearDeadState();
        _onNavigate = null;
        const cb = _onClose;
        _onClose = null;
        if (cb) cb();
    },
    onBeforeClose: () => !_removing,
    overlayClickCheck: (e) => {
        if (wasMousedownInside(overlay.querySelector(".link-modal"))) return false;
        return e.target === overlay;
    }
});
