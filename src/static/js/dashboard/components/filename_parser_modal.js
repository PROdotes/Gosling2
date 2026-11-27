/**
 * Filename Parser Modal -- Extracts metadata from filenames using tokenized patterns.
 *
 * Usage:
 *   openFilenameParserModal({
 *     entries: [{ id: 1, filename: "Artist - Title.mp3", ... }],
 *     onApply: async () => {}, // Refresh UI after batch update
 *   });
 */

import {
    addParserPreset,
    applyFilenameParsing,
    deleteParserPreset,
    fetchParserConfig,
    mutate,
    previewFilenameParsing,
} from "../api.js";
import { createModalLifecycle } from "./modal_lifecycle.js";
import { showToast } from "./toast.js";
import { escapeHtml, wasMousedownInside } from "./utils.js";

// ---------------------------------------------------------------------------
// Pure Helpers (unit-tested)
// ---------------------------------------------------------------------------

export function getPresetControlsState(patternValue, presets) {
    const raw = patternValue || "";
    const trimmed = raw.trim();
    const matched = presets.some((p) => p.value === trimmed);
    return {
        clearHidden: raw.length === 0,
        matchedPresetValue: matched ? trimmed : "",
        canSave: Boolean(trimmed) && !matched,
        canDelete: matched,
    };
}

export function renderPresetsOptions(selectEl, presets, selectedValue = "") {
    selectEl.innerHTML =
        `<option value="">(Select Preset)</option>` +
        presets
            .map(
                (p) =>
                    `<option value="${escapeHtml(p.value)}">${escapeHtml(p.label)}</option>`,
            )
            .join("");
    selectEl.value = presets.some((p) => p.value === selectedValue)
        ? selectedValue
        : "";
}

export function renderTokenChips(containerEl, tokens) {
    containerEl.innerHTML = tokens
        .map(
            (t) => `
        <button type="button" class="token-chip ${t.code === "{Ignore}" ? "ignore" : ""}"
                data-code="${escapeHtml(t.code)}"
                title="${escapeHtml(t.title || `Add ${t.label}`)}">
            ${escapeHtml(t.label)}
        </button>
    `,
        )
        .join("");
}

// ---------------------------------------------------------------------------
// DOM & Module State
// ---------------------------------------------------------------------------

const overlay = document.getElementById("filename-parser-modal");
const patternInput = document.getElementById("filename-pattern-input");
const clearBtn = document.getElementById("filename-pattern-clear");
const presetSelect = document.getElementById("filename-preset-select");
const savePresetBtn = document.getElementById("filename-preset-save-btn");
const deletePresetBtn = document.getElementById("filename-preset-delete-btn");
const tokenContainer = document.getElementById("filename-parser-tokens");
const previewThead = document.getElementById("filename-preview-thead");
const previewTbody = document.getElementById("filename-preview-tbody");
const applyBtn = document.getElementById("filename-parser-apply-btn");

let _config = null;
let _debounceTimer = null;
let _lastPreview = [];

let _tokens = [];
let _presets = [];
let modal;

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------

function syncControls() {
    const state = getPresetControlsState(patternInput.value, _presets);
    clearBtn.hidden = state.clearHidden;
    presetSelect.value = state.matchedPresetValue;
    savePresetBtn.disabled = !state.canSave;
    savePresetBtn.hidden = state.canDelete;
    deletePresetBtn.hidden = !state.canDelete;
}

function renderTokens() {
    renderTokenChips(tokenContainer, _tokens);

    tokenContainer.querySelectorAll(".token-chip").forEach((btn) => {
        btn.addEventListener("click", () => {
            const code = btn.dataset.code;
            const start = patternInput.selectionStart;
            const end = patternInput.selectionEnd;
            const text = patternInput.value;

            patternInput.value = text.slice(0, start) + code + text.slice(end);
            patternInput.dispatchEvent(new Event("input"));
            patternInput.focus();
            const newPos = start + code.length;
            patternInput.setSelectionRange(newPos, newPos);
        });
    });
}

function applyConfigData(data, selectedValue = patternInput.value.trim()) {
    _tokens = data.tokens || [];
    _presets = data.presets || [];
    renderTokens();
    renderPresetsOptions(presetSelect, _presets, selectedValue);
    syncControls();
}

async function initConfig() {
    try {
        const data = await fetchParserConfig();
        applyConfigData(data);
    } catch (err) {
        console.error("[ParserModal] Failed to load config:", err);
    }
}

// Lazy init -- only when modal elements are actually in the DOM.
// Guard all module-level DOM work so importing this module in a test
// environment (where the modal isn't rendered) doesn't crash.
const _elementsPresent =
    overlay &&
    patternInput &&
    clearBtn &&
    presetSelect &&
    savePresetBtn &&
    deletePresetBtn &&
    tokenContainer &&
    previewThead &&
    previewTbody &&
    applyBtn;

if (_elementsPresent) {
    initConfig();
} else {
    console.debug("[ParserModal] Modal elements not in DOM -- deferring init");
}

// ---------------------------------------------------------------------------
// Main Logic
// ---------------------------------------------------------------------------

function renderFilenameHeader() {
    const firstEntry = _config?.entries?.[0];
    if (firstEntry?.filename) {
        previewThead.innerHTML = `<tr><th colspan="2" class="preview-filename" title="${escapeHtml(firstEntry.filename)}">${escapeHtml(firstEntry.filename)}</th></tr>`;
    } else {
        previewThead.innerHTML = "";
    }
}

async function updatePreview() {
    const pattern = patternInput.value.trim();
    if (!pattern || !_config || _config.entries.length === 0) {
        renderFilenameHeader();
        previewTbody.innerHTML = "";
        applyBtn.disabled = true;
        return;
    }

    try {
        const filenames = _config.entries.map((e) => e.filename);
        const data = await previewFilenameParsing(filenames, pattern);

        _lastPreview = data.results;
        renderPreviewTable(data.results);

        const successCount = data.results.filter(
            (r) => Object.keys(r.metadata).length > 0,
        ).length;
        applyBtn.disabled = successCount === 0;
    } catch (err) {
        console.error("Preview failed:", err);
        applyBtn.disabled = true;
    }
}

function renderPreviewTable(results) {
    if (!results.length) {
        previewThead.innerHTML = "";
        previewTbody.innerHTML = "";
        return;
    }

    // Single-file mode: filename header + field rows
    const r = results[0];
    const fields = Object.entries(r.metadata || {});

    previewThead.innerHTML = `
        <tr><th colspan="2" class="preview-filename" title="${escapeHtml(r.filename)}">${escapeHtml(r.filename)}</th></tr>
    `;

    previewTbody.innerHTML = fields.length
        ? fields
              .map(
                  ([k, v]) => `
            <tr>
                <td class="preview-field-name">${escapeHtml(k)}</td>
                <td class="preview-val-found">${escapeHtml(v)}</td>
            </tr>`,
              )
              .join("")
        : `<tr><td colspan="2" class="preview-val-missing">No fields matched</td></tr>`;
}

// ---------------------------------------------------------------------------
// Event Handlers
// ---------------------------------------------------------------------------

if (_elementsPresent) {
    patternInput.addEventListener("input", () => {
        syncControls();
        clearTimeout(_debounceTimer);
        _debounceTimer = setTimeout(updatePreview, 300);
    });

    clearBtn.addEventListener("click", () => {
        clearTimeout(_debounceTimer);
        patternInput.value = "";
        syncControls();
        updatePreview();
        patternInput.focus();
    });

    presetSelect.addEventListener("change", () => {
        patternInput.value = presetSelect.value;
        syncControls();
        clearTimeout(_debounceTimer);
        updatePreview();
    });

    savePresetBtn.addEventListener("click", async () => {
        const value = patternInput.value.trim();
        if (!value) return;

        savePresetBtn.disabled = true;
        try {
            const data = await addParserPreset(value);
            applyConfigData(data, value);
            showToast("Preset saved", "success");
        } catch (err) {
            showToast(err.message || "Failed to save preset", "error");
            syncControls();
        }
    });

    deletePresetBtn.addEventListener("click", async () => {
        const value = presetSelect.value;
        if (!value) return;

        deletePresetBtn.disabled = true;
        try {
            const data = await deleteParserPreset(value);
            applyConfigData(data, "");
            showToast("Preset deleted", "success");
        } catch (err) {
            showToast(err.message || "Failed to delete preset", "error");
        } finally {
            deletePresetBtn.disabled = false;
            syncControls();
        }
    });

    applyBtn.addEventListener("click", async () => {
        if (!_config) return;

        const pattern = patternInput.value.trim();
        if (!pattern) return;

        applyBtn.disabled = true;
        applyBtn.textContent = "Applying...";
        const { onApply, onError } = _config;

        try {
            const items = _config.entries.map((e) => ({
                song_id: e.id,
                filename: e.filename,
            }));

            const payload = await applyFilenameParsing(items, pattern);
            if (!payload.add?.length && !payload.update?.length) {
                throw new Error(
                    "No actionable fields extracted. Use tokens: Artist, Title, Year, BPM, ISRC, Genre, Publisher.",
                );
            }
            const result = await mutate(payload);
            if (result?.warnings?.length) {
                for (const w of result.warnings) {
                    showToast(w.error || w.message || "Warning during update", "warning");
                }
            }
            closeFilenameParserModal();
            if (onApply) await onApply();
        } catch (err) {
            if (typeof onError === "function")
                onError(`Apply failed: ${err.message}`);
            applyBtn.disabled = false;
            applyBtn.textContent = "Apply Metadata";
        }
    });

    // --- Modal Lifecycle ---

    modal = createModalLifecycle(overlay, {
        onOpen: (config) => {
            _config = config;
            applyBtn.disabled = true;
            applyBtn.textContent = "Apply Metadata";

            renderFilenameHeader();
            previewTbody.innerHTML = "";

            const saved = localStorage.getItem("gosling_last_pattern");
            patternInput.value = saved || "{Artist} - {Title}";
            syncControls();

            updatePreview();
        },
        onClose: () => {
            clearTimeout(_debounceTimer);
            localStorage.setItem("gosling_last_pattern", patternInput.value);
            _config = null;
            _lastPreview = [];
        },
        overlayClickCheck: (e) => {
            if (wasMousedownInside(overlay.querySelector(".link-modal")))
                return false;
            return e.target === overlay;
        },
    });
}

// ---------------------------------------------------------------------------
// Open / Close
// ---------------------------------------------------------------------------

export function openFilenameParserModal(config) {
    modal.open(config);
}

export function closeFilenameParserModal() {
    modal.close();
}
