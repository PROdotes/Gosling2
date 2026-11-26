/**
 * GOSLING SONG ACTIONS HANDLER
 * Offloads business logic for song-related click actions from main.js.
 */

import {
    changeRejectReason,
    cleanupOriginalFile,
    clearRejectReason,
    deleteSong,
    formatText,
    getDeletedSong,
    getIngestStatus,
    getSongDetail,
    getSongWebSearch,
    moveSongToLibrary,
    mutate,
    patchSongScalars,
    rejectSong,
    removeAlbumCredit,
    removeAlbumPublisher,
    multiMutate,
    removeSongAlbum,
    removeSongCredit,
    removeSongPublisher,
    removeSongTag,
    resolveConflict,
    revealSongFile,
    setPrimarySongAlbum,
    setPrimarySongTag,
    syncAlbumFromSong,
    syncSongId3,
    updateAlbum,
} from "../api.js";
import { closeEditModal } from "../components/edit_modal.js";
import { closeLinkModal } from "../components/link_modal.js";
import { showToast } from "../components/toast.js";
import { isModalOpen } from "../components/utils.js";
import { PROCESSING_STATUS, REJECT_REASONS } from "../constants.js";
import {
    INGEST_RESULTS_LIST_ID,
    resolvePendingCard,
} from "../renderers/ingestion.js";
import { tombstoneRow } from "../renderers/songs.js";
import {
    notifyMutateWarnings,
    renderDeletedSongView,
    wireDriftIndicators,
} from "../renderers/song_editor.js";

/**
 * Renders the sync LED + mismatch chip list from a diff dict.
 * Pure render; does no network. Pass null to show "checking" / unknown state.
 *
 * @param {number|string} songId
 * @param {object|null} diff - {key: {db, file}} or null/empty when in sync.
 */
export function updateSyncLed(songId, diff) {
    const led = document.querySelector(`.sync-led[data-song-id="${songId}"]`);
    if (!led) return;
    const btn = led.closest("button");
    if (diff == null) {
        led.style.background = "var(--text-mute)";
        if (btn) btn.title = "Checking file tags...";
        return;
    }

    const keys = Object.keys(diff);
    const inSync = keys.length === 0;
    led.style.background = inSync ? "var(--success)" : "var(--danger)";
    if (btn)
        btn.title = inSync
            ? "File tags match library details"
            : `File tags differ from library details:\n${keys.join("\n")}`;
}

import { showConfirm } from "../components/confirm_modal.js";
import { activateInlineEdit } from "../components/inline_editor.js";

export class SongActionsHandler {
    constructor(ctx, _window = typeof window !== "undefined" ? window : null) {
        this.ctx = ctx;
        this._window = _window;
        // List of actions this handler is responsible for.
        // If an action is NOT here, it's considered a "Global" navigation/system action.
        this.songActions = new Set([
            "convert-wav",
            "resolve-conflict",
            "format-case",
            "remove-publisher",
            "open-spotify-modal",
            "open-duplicate-check-modal",
            "close-duplicate-check-modal",
            "open-splitter-modal",
            "open-filename-parser-single",
            "set-primary-tag",
            "set-primary-album",
            "remove-tag",
            "remove-credit",
            "remove-album",
            "remove-album-publisher",
            "remove-album-credit",
            "cleanup-original",
            "sync-album-from-song",
            "change-album-type",
            "close-edit-modal",
            "open-scrubber",
            "web-search",
            "web-search-set-engine",
            "close-link-modal",
            "start-edit-scalar",
            "move-to-library",
            "mark-reviewed",
            "unreview-song",
            "toggle-active",
            "delete-song",
            "reject-song",
            "reject-reason",
            "reject-cancel",
            "change-reject-reason",
            "clear-reject-reason",
            "close-spotify-modal",
            "close-splitter-modal",
            "close-filename-parser-modal",
            "close-scrubber-modal",
            "scrubber-remove",
            "sync-id3",
            "reveal-file",
        ]);
    }

    /**
     * Dispatcher for click events.
     * @param {Event} event
     * @returns {Promise<boolean>} True if action was handled
     */
    async handle(event) {
        // Support both real DOM events and virtual dispatch objects
        const actionTarget =
            event.target && typeof event.target.closest === "function"
                ? event.target.closest("[data-action]")
                : event.target;

        if (!actionTarget) return false;

        const { action } = actionTarget.dataset;
        if (!this.songActions.has(action)) return false;

        // Protocol: Modals are top-level. Block actions if any modal is open,
        // UNLESS the action is specifically a close-modal action or inside a modal.
        const isInsideModal =
            typeof actionTarget.closest === "function" &&
            actionTarget.closest(".link-modal");
        if (isModalOpen() && !isInsideModal && !action.startsWith("close-")) {
            return false;
        }

        // Method dispatch pattern: handleActionName
        const methodName = `handle${action
            .split("-")
            .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
            .join("")}`;

        if (typeof this[methodName] === "function") {
            try {
                await this[methodName](actionTarget, event);
                return true;
            } catch (err) {
                console.error(
                    `[Handler] Method ${methodName} failed: ${err.message}`,
                    err,
                );
                return true;
            }
        }

        return false;
    }

    // ─── ACTION HANDLERS ───────────────────────────────────────────────────────

    async handleDeleteSong(actionTarget) {
        const id = actionTarget.dataset.id || actionTarget.dataset.songId;
        const { title } = actionTarget.dataset;

        // Two-stage confirmation
        if (!actionTarget.classList.contains("confirming")) {
            const originalText = actionTarget.textContent;
            // Hold the button's height so a shorter "Confirm Delete?" label
            // does not shrink it out from under the cursor before click two.
            actionTarget.style.minHeight = `${actionTarget.offsetHeight}px`;
            actionTarget.classList.add("confirming");
            actionTarget.textContent = "Confirm Delete?";

            // Reset after 3 seconds if not clicked again
            setTimeout(() => {
                if (
                    actionTarget.classList.contains("confirming") &&
                    !actionTarget.disabled
                ) {
                    actionTarget.classList.remove("confirming");
                    actionTarget.style.minHeight = "";
                    actionTarget.textContent = originalText;
                }
            }, 3000);
            return;
        }

        // Second click - proceed with deletion
        actionTarget.disabled = true;
        actionTarget.textContent = "Deleting...";

        const deleteFile = await this._askDeleteFile(actionTarget);

        try {
            await this._removeSong(id, { deleteFile });
        } catch (err) {
            actionTarget.disabled = false;
            actionTarget.classList.remove("confirming");
            actionTarget.textContent = "Delete";
            if (this.ctx.showBanner) {
                this.ctx.showBanner(`Deletion failed: ${err.message}`, "error");
            }
        }
    }

    // Only a finished song filed outside staging has a file the user may want
    // to keep; ask before deleting it. The button carries the song's state.
    async _askDeleteFile(actionTarget) {
        const processingStatus = parseInt(
            actionTarget.dataset.processingStatus ?? "-1",
            10,
        );
        const inStaging = actionTarget.dataset.inStaging === "1";
        if (processingStatus !== 0 || inStaging) return false;
        return showConfirm("Also delete the file from disk?", {
            title: "Delete File",
            okLabel: "Delete File",
        });
    }

    // The one removal path, shared by every reject/delete control. `reason` is
    // a reject reason, or null for a plain delete. Throws when the removal
    // itself failed (nothing changed); callers own that error's presentation.
    async _removeSong(id, { reason = null, deleteFile = false } = {}) {
        const result = await this._requestRemoval(id, { reason, deleteFile });
        this._afterRemoval(id, reason, result);
    }

    // The request alone: if this throws, nothing was removed.
    _requestRemoval(id, { reason = null, deleteFile = false } = {}) {
        return reason ? rejectSong(id, reason) : deleteSong(id, deleteFile);
    }

    // Everything that follows a removal that has already happened.
    _afterRemoval(id, reason, result) {
        this._notifyRemovalWarnings(result);
        if (reason) this._offerOriginalCleanup(id);

        const inSongsList = this.ctx.getState().currentMode === "songs";
        if (inSongsList && this.ctx.clearSongEditorV2) {
            this.ctx.clearSongEditorV2();
        } else if (this.ctx.hideDetailPanel) {
            this.ctx.hideDetailPanel();
        }

        // Red flash + dim + mouse-leave sweep, same path as mark-done.
        // Falls back to a full refetch when the song isn't in the list view.
        if (!(inSongsList && tombstoneRow(Number(id)))) {
            if (typeof performSearch === "function") {
                performSearch();
            } else if (this.ctx.performSearch) {
                this.ctx.performSearch();
            }
        }
    }

    // The song is gone either way; a file_delete warning means its file could
    // not be removed (typically still open for playback) and is left on disk.
    _notifyRemovalWarnings(result) {
        const warnings = result?.warnings || [];
        for (const w of warnings.filter((w) => w.kind === "file_delete")) {
            const name = (w.path || "").split(/[\\/]/).pop();
            showToast(
                name
                    ? `Song removed, but its file is still on disk: ${name}`
                    : "Song removed, but its file is still on disk.",
                "warning",
                8000,
            );
        }
        notifyMutateWarnings({
            warnings: warnings.filter((w) => w.kind !== "file_delete"),
        });
    }

    // A choice in the listen modal's Remove menu: a reject reason, or plain
    // delete when the button carries no reason. Opening the menu and picking
    // is the confirmation, so there is no second "are you sure" step here.
    async handleScrubberRemove(actionTarget) {
        const id = actionTarget.dataset.id;
        if (!id) return;
        const reason =
            REJECT_REASONS.find((r) => r.value === actionTarget.dataset.reason) ??
            null;
        // A reason this build does not know must not turn into a plain delete.
        if (actionTarget.dataset.reason && !reason) return;

        const { beginScrubberRemoval } = await import(
            "../components/scrubber_modal.js"
        );
        // Lock the modal before anything is awaited (including the file
        // question), so it cannot be closed or moved out from under this.
        const removal = beginScrubberRemoval(id);
        if (!removal) return;

        let result;
        try {
            const deleteFile = reason
                ? false
                : await this._askDeleteFile(actionTarget);
            result = await this._requestRemoval(id, {
                reason: reason?.value,
                deleteFile,
            });
        } catch (err) {
            console.error(`[Handler] Removing song ${id} failed:`, err);
            removal.fail();
            // The page banner sits behind the modal; a toast does not.
            showToast(
                "Could not remove the song. Nothing was changed, try again.",
                "error",
                6000,
            );
            return;
        }

        // The song is gone from here on: a hiccup in the follow-up must not
        // be reported as "nothing was changed".
        removal.succeed(reason ? `Rejected: ${reason.label}` : "Deleted");
        try {
            this._afterRemoval(id, reason?.value, result);
        } catch (err) {
            console.error(`[Handler] After removing song ${id}:`, err);
        }
    }

    async handleRejectSong(actionTarget) {
        const id = actionTarget.dataset.id || actionTarget.dataset.songId;
        if (!id) return;

        // Replace the single Reject button with an inline reason strip.
        const parent = actionTarget.parentElement;
        if (!parent) return;

        const strip = document.createElement("div");
        strip.className = "reject-reason-strip";
        strip.dataset.rejectStrip = "true";
        const reasonButtons = REJECT_REASONS.map(
            (r) =>
                `<button class="sidebar-btn sidebar-btn--warning reject-reason-btn" data-action="reject-reason" data-id="${id}" data-reason="${r.value}">${r.label}</button>`,
        ).join("");
        strip.innerHTML = `
            ${reasonButtons}
            <button class="sidebar-btn reject-cancel-btn" data-action="reject-cancel" data-id="${id}" title="Cancel">&times;</button>
        `;

        parent.replaceChild(strip, actionTarget);

        // Auto-revert after 5 seconds of inactivity.
        const timeoutId = setTimeout(() => {
            this._collapseRejectStrip(strip, id);
        }, 5000);
        strip.dataset.timeoutId = String(timeoutId);
    }

    _collapseRejectStrip(strip, id) {
        if (!strip || !strip.parentElement) return;
        const timeoutId = Number(strip.dataset.timeoutId);
        if (timeoutId) clearTimeout(timeoutId);

        const btn = document.createElement("button");
        btn.className = "sidebar-btn sidebar-btn--warning";
        btn.dataset.action = "reject-song";
        btn.dataset.id = id;
        btn.textContent = "Reject Song";
        strip.parentElement.replaceChild(btn, strip);
    }

    async handleRejectCancel(actionTarget) {
        const strip = actionTarget.closest("[data-reject-strip]");
        const id = actionTarget.dataset.id;
        this._collapseRejectStrip(strip, id);
    }

    async handleRejectReason(actionTarget) {
        const id = actionTarget.dataset.id;
        const reason = actionTarget.dataset.reason;
        if (!id || !reason) return;

        const strip = actionTarget.closest("[data-reject-strip]");
        if (strip) {
            const timeoutId = Number(strip.dataset.timeoutId);
            if (timeoutId) clearTimeout(timeoutId);
            strip
                .querySelectorAll("button")
                .forEach((b) => (b.disabled = true));
        }
        actionTarget.textContent = "Rejecting...";

        try {
            await this._removeSong(id, { reason });
        } catch (err) {
            if (strip) this._collapseRejectStrip(strip, id);
            if (this.ctx.showBanner) {
                this.ctx.showBanner(
                    `Rejection failed: ${err.message}`,
                    "error",
                );
            }
        }
    }

    async _offerOriginalCleanup(songId) {
        // Reject clears the panel and sweeps the row, so the rejected song's own
        // view is never shown. Offer its leftover source file here instead, as an
        // explicit act: nothing is deleted unless this button is pressed.
        let deleted;
        try {
            deleted = await getDeletedSong(songId);
        } catch {
            return;
        }
        if (!deleted || !deleted.original_exists) return;

        const path = deleted.estimated_original_path || "";
        const name = path.split(/[\\/]/).pop() || path;
        showToast(`Downloaded file still on disk: ${name}`, "warning", 12000, {
            label: "Delete Downloaded File",
            onClick: async () => {
                try {
                    await cleanupOriginalFile(songId);
                    showToast("Downloaded file deleted", "success");
                } catch (err) {
                    showToast(`Could not delete downloaded file: ${err.message}`, "error");
                }
            },
        });
    }

    async handleChangeRejectReason(actionTarget) {
        const id = actionTarget.dataset.id;
        const reason = actionTarget.dataset.reason;
        if (!id || !reason) return;
        await this._applyDeletedSongReason(
            actionTarget,
            id,
            () => changeRejectReason(id, reason),
            "Reason change failed",
        );
    }

    async handleClearRejectReason(actionTarget) {
        const id = actionTarget.dataset.id;
        if (!id) return;
        await this._applyDeletedSongReason(
            actionTarget,
            id,
            () => clearRejectReason(id),
            "Reason clear failed",
        );
    }

    // Shared by the reason toggle and "Not rejected": lock the whole row so two
    // quick clicks can't race, and only re-render if this song is still shown.
    async _applyDeletedSongReason(actionTarget, id, apply, failLabel) {
        const row = actionTarget.closest("[data-deleted-song-id]");
        const buttons = row ? [...row.querySelectorAll("button")] : [actionTarget];
        const wasDisabled = buttons.map((b) => b.disabled);
        buttons.forEach((b) => (b.disabled = true));
        const unlock = () =>
            buttons.forEach((b, i) => (b.disabled = wasDisabled[i]));

        try {
            await apply();
        } catch (err) {
            unlock();
            if (this.ctx.showBanner) {
                this.ctx.showBanner(`${failLabel}: ${err.message}`, "error");
            }
            return;
        }

        let fresh;
        try {
            fresh = await getDeletedSong(id);
        } catch (err) {
            if (this.ctx.showBanner) {
                this.ctx.showBanner(
                    `Saved, but refreshing the view failed: ${err.message}`,
                    "error",
                );
            }
            return;
        }
        const stillShown = document.querySelector(
            `[data-deleted-song-id="${id}"]`,
        );
        if (stillShown) renderDeletedSongView(fresh);
    }

    async handleToggleActive(actionTarget, event) {
        // Prevent card selection when toggling
        if (event) event.stopPropagation();

        if (actionTarget.classList.contains("disabled")) {
            return;
        }

        const input = actionTarget.querySelector("input");
        if (!input) return;

        // Clicking a <label> wrapping an <input> fires two click events (label + synthetic input).
        // Handle only the input event to avoid double-firing the mutation.
        if (event && event.target !== input) return;

        const id = actionTarget.dataset.id || actionTarget.dataset.songId;
        const isChecked = input.checked;

        try {
            await mutate({
                update: [
                    { type: "song", id: Number(id), is_active: isChecked },
                ],
            });

            // Sync current items in any list results
            const state = this.ctx.getState();
            state.cachedSongs = state.cachedSongs.map((s) =>
                String(s.id) === String(id)
                    ? { ...s, is_active: isChecked }
                    : s,
            );

            // Refresh V2 editor if in V2 songs mode and this song is active
            if (
                this.ctx.refreshActiveSongV2 &&
                state.currentMode === "songs" &&
                state.activeSong &&
                String(state.activeSong.id) === String(id)
            ) {
                await this.ctx.refreshActiveSongV2(id);
            } else {
                const activeKey = this.ctx.getActiveDetailKey?.() ?? null;
                if (activeKey === `songs:${id}`) {
                    this.ctx.refreshActiveDetail();
                }
            }
        } catch (err) {
            // Revert state if failed (validation error, etc.)
            input.checked = !isChecked;
            if (this.ctx.showBanner) {
                this.ctx.showBanner(
                    `Failed to toggle activation: ${err.message}`,
                    "error",
                );
            }
        }
    }

    async handleMarkReviewed(actionTarget) {
        return this._handleReviewStatus(
            actionTarget,
            PROCESSING_STATUS.REVIEWED,
        );
    }

    async handleMarkReviewed(actionTarget) {
        return this._handleReviewStatus(
            actionTarget,
            PROCESSING_STATUS.REVIEWED,
        );
    }

    async handleUnreviewSong(actionTarget) {
        return this._handleReviewStatus(
            actionTarget,
            PROCESSING_STATUS.NEEDS_REVIEW,
        );
    }

    async _handleReviewStatus(actionTarget, newStatus) {
        const id = actionTarget.dataset.id || actionTarget.dataset.songId;
        try {
            const result = await patchSongScalars(id, {
                processing_status: newStatus,
            });
            if (result?.warnings?.length) {
                const msg = result.warnings
                    .map((w) => w.error || w.kind)
                    .join("; ");
                showToast(
                    `Status updated but file operation failed: ${msg}`,
                    "warning",
                );
            }
            if (this.ctx.refreshActiveSongV2) {
                await this.ctx.refreshActiveSongV2(id);
            }
        } catch (err) {
            if (this.ctx.showBanner) {
                this.ctx.showBanner(
                    `Failed to update status: ${err.message}`,
                    "error",
                );
            }
        }
    }

    async handleMoveToLibrary(actionTarget) {
        const id = actionTarget.dataset.id || actionTarget.dataset.songId;
        actionTarget.disabled = true;
        const originalText = actionTarget.textContent;
        actionTarget.textContent = "Moving file...";

        try {
            const result = await moveSongToLibrary(id);

            const fileMoveWarning = result?.warnings?.find(
                (w) => w.kind === "file_move",
            );
            if (fileMoveWarning) {
                actionTarget.disabled = false;
                actionTarget.textContent = originalText;
                showToast(
                    `Could not move file: ${fileMoveWarning.error || "file move failed"}`,
                    "error",
                );
                if (this.ctx.refreshActiveSongV2) {
                    await this.ctx.refreshActiveSongV2(id);
                }
                return;
            }

            showToast("File moved to library folder.", "success");
            if (this.ctx.refreshActiveSongV2) {
                await this.ctx.refreshActiveSongV2(id);
            }
        } catch (err) {
            actionTarget.disabled = false;
            actionTarget.textContent = originalText;

            const msg = `Could not move file: ${err.message}`;
            // 409 Conflict - File already exists at target
            if (
                err.message &&
                (err.message.includes("already exists") ||
                    err.message.includes("409"))
            ) {
                await showConfirm(
                    "Conflict detected: A file with this name already exists in the destination library folder. Please check for duplicates.",
                    {
                        title: "Organization Conflict",
                        okLabel: "OK",
                        cancelLabel: null,
                    },
                );
                return;
            }

            showToast(msg, "error");
        }
    }

    async handleSyncId3(actionTarget) {
        const id = actionTarget.dataset.songId;
        actionTarget.disabled = true;
        const originalText = actionTarget.textContent;
        actionTarget.textContent = "Saving to file...";
        try {
            await syncSongId3(id);
            if (this.ctx.showBanner)
                this.ctx.showBanner("Details saved to file.", "success");
            const activeSong = this.ctx.getState().activeSong;
            if (activeSong && String(activeSong.id) === String(id)) {
                const fileData = await getSongDetail(activeSong).catch(() => null);
                const diff = fileData?.diff || {};
                this.ctx.getState().activeSongDiff = diff;
                this.ctx.getState().activeSongRawTags = fileData?.raw_tags || {};
                wireDriftIndicators(diff);
                updateSyncLed(id, diff);
            }
        } catch (err) {
            if (this.ctx.showBanner)
                this.ctx.showBanner(`Could not save details to file: ${err.message}`, "error");
        } finally {
            actionTarget.disabled = false;
            actionTarget.textContent = originalText;
        }
    }

    async handleRevealFile(actionTarget) {
        const id = actionTarget.dataset.songId;
        actionTarget.disabled = true;
        try {
            await revealSongFile(id);
        } catch (err) {
            if (this.ctx.showBanner)
                this.ctx.showBanner(`Could not open file: ${err.message}`, "error");
        } finally {
            actionTarget.disabled = false;
        }
    }

    async handleStartEditScalar(actionTarget) {
        const { songId, field } = actionTarget.dataset;
        const state = this.ctx.getState();

        activateInlineEdit(actionTarget, {
            field,
            validationRules: state.validationRules,
            onCommit: async (val) => {
                return await patchSongScalars(songId, { [field]: val });
            },
            onSave: async (updatedSong, savedField) => {
                if (savedField === "media_name" || savedField === "title") {
                    const cached = state.cachedSongs.find(
                        (s) => String(s.id) === String(songId),
                    );
                    if (cached) {
                        cached.media_name = updatedSong.media_name;
                        cached.title = updatedSong.media_name;
                    }
                }
                if (this.ctx.refreshActiveSongV2) {
                    await this.ctx.refreshActiveSongV2(songId);
                }
            },
        });
    }

    async handleSetPrimaryTag(actionTarget) {
        const { songId, tagId } = actionTarget.dataset;
        try {
            await setPrimarySongTag(songId, tagId);
            if (
                this.ctx.refreshActiveSongV2 &&
                this.ctx.getState().currentMode === "songs"
            ) {
                await this.ctx.refreshActiveSongV2(songId);
            } else {
                this.ctx.refreshActiveDetail();
            }
        } catch (err) {
            if (this.ctx.showBanner) {
                this.ctx.showBanner(
                    `Failed to set primary tag: ${err.message}`,
                    "error",
                );
            }
        }
    }

    async handleSetPrimaryAlbum(actionTarget) {
        const { songId, albumId } = actionTarget.dataset;
        try {
            const result = await setPrimarySongAlbum(songId, albumId);
            notifyMutateWarnings(result);
            if (
                this.ctx.refreshActiveSongV2 &&
                this.ctx.getState().currentMode === "songs"
            ) {
                await this.ctx.refreshActiveSongV2(songId);
            } else {
                this.ctx.refreshActiveDetail();
            }
        } catch (err) {
            if (this.ctx.showBanner) {
                this.ctx.showBanner(
                    `Failed to set primary album: ${err.message}`,
                    "error",
                );
            }
        }
    }

    async handleRemoveTag(actionTarget) {
        const { songId, tagId } = actionTarget.dataset;
        try {
            await removeSongTag(songId, tagId);
            this.ctx.refreshActiveDetail();
        } catch (err) {
            if (this.ctx.showBanner) {
                this.ctx.showBanner(
                    `Failed to remove tag: ${err.message}`,
                    "error",
                );
            }
        }
    }

    async handleRemoveCredit(actionTarget) {
        const { songId, creditId } = actionTarget.dataset;
        try {
            await removeSongCredit(songId, creditId);
            this.ctx.refreshActiveDetail();
        } catch (err) {
            if (this.ctx.showBanner) {
                this.ctx.showBanner(
                    `Failed to remove credit: ${err.message}`,
                    "error",
                );
            }
        }
    }

    async handleRemoveAlbum(actionTarget) {
        if (
            actionTarget.dataset.confirmUnlink === "true" &&
            !actionTarget.classList.contains("confirming")
        ) {
            const originalText = actionTarget.textContent;
            actionTarget._confirmOriginalText = originalText;
            actionTarget.classList.add("confirming");
            actionTarget.textContent = "Unlink?";

            actionTarget._confirmTimer = setTimeout(() => {
                if (
                    actionTarget.classList.contains("confirming") &&
                    !actionTarget.disabled
                ) {
                    actionTarget.classList.remove("confirming");
                    actionTarget.textContent = originalText;
                    actionTarget._confirmTimer = null;
                }
            }, 3000);
            return;
        }

        if (actionTarget._confirmTimer) {
            clearTimeout(actionTarget._confirmTimer);
            actionTarget._confirmTimer = null;
        }

        const { songId, albumId } = actionTarget.dataset;
        const multiIds = this.ctx.getState().multiSelectIds;
        actionTarget.disabled = true;
        try {
            if (multiIds) {
                await multiMutate(multiIds, {
                    remove: [{ type: "album", id: Number(albumId) }],
                });
                await this.ctx.refreshMultiEditor();
            } else {
                const result = await removeSongAlbum(songId, albumId);
                notifyMutateWarnings(result);
                if (
                    this.ctx.refreshActiveSongV2 &&
                    this.ctx.getState().currentMode === "songs"
                ) {
                    await this.ctx.refreshActiveSongV2(songId);
                } else {
                    this.ctx.refreshActiveDetail();
                }
            }
        } catch (err) {
            actionTarget.disabled = false;
            actionTarget.classList.remove("confirming");
            if (actionTarget._confirmOriginalText != null) {
                actionTarget.textContent = actionTarget._confirmOriginalText;
            }
            if (this.ctx.showBanner) {
                this.ctx.showBanner(
                    `Failed to remove album: ${err.message}`,
                    "error",
                );
            }
        }
    }

    async handleOpenScrubber(actionTarget) {
        const id = actionTarget.dataset.id || actionTarget.dataset.songId;
        const { title } = actionTarget.dataset;
        const orch = await import("../orchestrator.js");
        orch.orchestrateScrubber(this.ctx, id, title);
    }

    async handleFormatCase(actionTarget) {
        const { entityType, entityId, field, type } = actionTarget.dataset;
        let input = actionTarget
            .closest(".editor-input-row")
            ?.querySelector("input");
        if (!input) {
            if (entityType === "song") {
                input = document.getElementById("ef-title");
            } else if (entityType === "album") {
                input = document.querySelector(
                    `[data-album-scalar="${field}"][data-album-id="${entityId}"]`,
                );
            }
        }
        if (!input || !input.value.trim()) return;
        try {
            const { result } = await formatText(input.value.trim(), type);
            input.value = result;
            input.dispatchEvent(new CustomEvent("commit-scalar"));
        } catch (err) {
            if (this.ctx.showBanner) {
                this.ctx.showBanner(
                    `Formatting failed: ${err.message}`,
                    "error",
                );
            }
        }
    }

    async handleWebSearch(actionTarget) {
        const { engine } = actionTarget.dataset;
        const songId =
            actionTarget.dataset.songId ||
            actionTarget.dataset.id ||
            actionTarget
                .closest(".web-search-split")
                ?.querySelector(".web-search-main")?.dataset.songId;
        try {
            const data = await getSongWebSearch(songId, engine || null);
            if (data && data.url) {
                this._window.open(data.url, "_blank");
            }
        } catch (err) {
            if (this.ctx.showBanner) {
                this.ctx.showBanner(`Search failed: ${err.message}`, "error");
            }
        }
    }

    async handleWebSearchSetEngine(actionTarget) {
        const splitEl = actionTarget.closest(".web-search-split");
        if (!splitEl) return;
        const dropdown = splitEl.querySelector(".web-search-dropdown");
        if (!dropdown) return;
        const isOpen = !dropdown.hidden;
        dropdown.hidden = isOpen;
        if (isOpen) return;

        // Close on outside click
        const close = (e) => {
            if (!splitEl.contains(e.target)) {
                dropdown.hidden = true;
                document.removeEventListener("click", close, true);
            }
        };
        document.addEventListener("click", close, true);

        dropdown.querySelectorAll(".web-search-option").forEach((btn) => {
            btn.onclick = () => {
                const newEngine = btn.dataset.engine;
                const newLabel = btn.textContent.trim();
                const mainBtn = splitEl.querySelector(".web-search-main");
                const oldEngine = mainBtn.dataset.engine;
                const oldLabel = mainBtn.dataset.label;

                // Swap main button (preserve songId)
                mainBtn.dataset.engine = newEngine;
                mainBtn.dataset.label = newLabel;
                mainBtn.textContent = `Search [${newLabel.slice(0, 2).toUpperCase()}]`;

                // Swap this option to show the old engine
                btn.dataset.engine = oldEngine;
                btn.dataset.label = oldLabel;
                btn.textContent = oldLabel;
                btn.dataset.songId = mainBtn.dataset.songId;

                dropdown.hidden = true;
                document.removeEventListener("click", close, true);
            };
        });
    }

    async handleConvertWav(actionTarget) {
        const { stagedPath } = actionTarget.dataset;
        actionTarget.disabled = true;
        const originalText = actionTarget.textContent;
        actionTarget.textContent = "Converting...";

        try {
            const res = await fetch(
                `/api/v1/ingest/convert-wav?staged_path=${encodeURIComponent(stagedPath)}`,
                { method: "POST" },
            );
            const data = await res.json();
            if (!res.ok || data.status === "ERROR")
                throw new Error(data.message || "Conversion failed");

            const card = actionTarget.closest(".result-card");
            const path = data.song?.source_path || stagedPath;
            if (card) {
                const filename = stagedPath.split(/[\\/]/).pop();
                card.dataset.pendingFile = filename;
                resolvePendingCard(
                    INGEST_RESULTS_LIST_ID,
                    data,
                    path,
                    filename,
                );
            }
            if (this.ctx.updateCachedIngestResult) {
                this.ctx.updateCachedIngestResult(stagedPath, { ...data });
            }
            if (this.ctx.updateIngestBadges) {
                const status = await getIngestStatus();
                this.ctx.updateIngestBadges({
                    success: status.success,
                    action: status.action,
                    pending: status.pending,
                });
            }
            showToast("Conversion complete!", "success");
        } catch (err) {
            actionTarget.disabled = false;
            actionTarget.textContent = originalText;
            showToast(`Error: ${err.message}`, "error");
        }
    }

    async handleResolveConflict(actionTarget) {
        const { ghostId, stagedPath, originalPath } = actionTarget.dataset;
        actionTarget.disabled = true;
        const originalText = actionTarget.textContent;
        actionTarget.textContent = "Processing...";

        try {
            const data = await resolveConflict(ghostId, stagedPath, originalPath);

            showToast("Song restored successfully!", "success");

            if (data.status === "INGESTED") {
                const card = actionTarget.closest(".result-card");
                if (card) {
                    card.classList.remove("conflict");
                    card.classList.add("ingested");
                    card.innerHTML = `
                        <div class="card-icon ingest-icon">&#10003;</div>
                        <div class="card-body">
                            <div class="card-title-row">
                                <div class="card-title">Song Restored</div>
                                <div class="file-status found">Added to Library</div>
                            </div>
                            <div class="muted-note">Song entry restored using the new file.</div>
                        </div>
                    `;
                }

                if (this.ctx.updateIngestBadges) {
                    const status = await getIngestStatus();
                    this.ctx.updateIngestBadges({
                        success: status.success,
                        action: status.action,
                        pending: status.pending,
                    });
                }
                if (this.ctx.updateCachedIngestResult) {
                    this.ctx.updateCachedIngestResult(stagedPath, {
                        status: "INGESTED",
                        song: data.song,
                    });
                }
            } else if (data.status === "PENDING_CONVERT") {
                const card = actionTarget.closest(".result-card");
                if (card) {
                    const conflictBox = card.querySelector("[data-ghost-box]");
                    if (conflictBox) {
                        conflictBox.className = "pending-convert-box";
                        conflictBox.innerHTML = `
                            <div class="muted-note" style="font-size: 0.75rem; margin-bottom: 0.75rem; font-style: italic;">
                                This WAV file needs to be converted to MP3 before it can be added to the library.
                            </div>
                            <button style="padding: 0.5rem 1rem; background: #ff9500; color: white; border: none; border-radius: 4px; font-weight: 600; cursor: pointer;" data-action="convert-wav" data-staged-path="${stagedPath}">
                                Convert and Add
                            </button>
                        `;
                    }
                }
            }
        } catch (err) {
            actionTarget.disabled = false;
            actionTarget.textContent = originalText;
            showToast(`Error: ${err.message}`, "error");
        }
    }

    async handleCleanupOriginal(actionTarget) {
        if (!actionTarget.classList.contains("confirming")) {
            const originalText = actionTarget.textContent;
            // Hold the button's height so a shorter "Confirm Delete?" label
            // does not shrink it out from under the cursor before click two.
            actionTarget.style.minHeight = `${actionTarget.offsetHeight}px`;
            actionTarget.classList.add("confirming");
            actionTarget.textContent = "Confirm Delete?";

            setTimeout(() => {
                if (
                    actionTarget.classList.contains("confirming") &&
                    !actionTarget.disabled
                ) {
                    actionTarget.classList.remove("confirming");
                    actionTarget.style.minHeight = "";
                    actionTarget.textContent = originalText;
                }
            }, 3000);
            return;
        }

        actionTarget.disabled = true;
        actionTarget.classList.remove("confirming");
        actionTarget.style.opacity = "0.5";
        actionTarget.style.pointerEvents = "none";
        const songId = actionTarget.dataset.id || actionTarget.dataset.songId;
        try {
            await cleanupOriginalFile(songId);
            if (actionTarget.dataset.deleted) {
                renderDeletedSongView(await getDeletedSong(songId));
            } else if (this.ctx.refreshActiveSongV2) {
                await this.ctx.refreshActiveSongV2(songId);
            } else {
                this.ctx.refreshActiveDetail();
            }
            if (this.ctx.showBanner) {
                this.ctx.showBanner(
                    "Downloaded file deleted",
                    "success",
                );
            }
        } catch (err) {
            actionTarget.disabled = false;
            actionTarget.style.opacity = "1";
            actionTarget.style.pointerEvents = "auto";
            if (this.ctx.showBanner) {
                this.ctx.showBanner(`Could not delete downloaded file: ${err.message}`, "error");
            }
        }
    }

    async handleOpenSplitterModal(actionTarget) {
        const id = actionTarget.dataset.id || actionTarget.dataset.songId;
        const { text, target, classification, removeType, removeId } =
            actionTarget.dataset;
        const state = this.ctx.getState();
        const { openSplitterModal } = await import(
            "../components/splitter_modal.js"
        );

        openSplitterModal({
            songId: id,
            text,
            target,
            classification: classification || null,
            remove: { type: removeType, id: Number(removeId) },
            separators: state.validationRules?.credit_separators || [],
            onConfirm: async () => {
                const song = state.cachedSongs.find(
                    (s) => String(s.id) === String(id),
                );
                if (song && this.ctx.refreshActiveSongV2)
                    await this.ctx.refreshActiveSongV2(song.id);
            },
        });
    }

    async handleOpenFilenameParserSingle(actionTarget) {
        const id = actionTarget.dataset.id || actionTarget.dataset.songId;
        const { filename } = actionTarget.dataset;
        const { openFilenameParserModal } = await import(
            "../components/filename_parser_modal.js"
        );

        openFilenameParserModal({
            entries: [{ id: Number(id), filename }],
            onApply: async () => {
                if (this.ctx.showBanner)
                    this.ctx.showBanner("Metadata applied", "success");
                if (this.ctx.refreshActiveSongV2) {
                    await this.ctx.refreshActiveSongV2(id);
                } else {
                    this.ctx.refreshActiveDetail();
                }
            },
            onError: (msg) => {
                if (this.ctx.showBanner) this.ctx.showBanner(msg, "error");
            },
        });
    }
    async handleOpenSpotifyModal(actionTarget) {
        const id = actionTarget.dataset.id || actionTarget.dataset.songId;
        const { title } = actionTarget.dataset;
        const state = this.ctx.getState();
        const { openSpotifyModal } = await import(
            "../components/spotify_modal.js"
        );

        // Truth-First: Use the hydrated active song if it matches, otherwise fallback to cache
        let song = state.cachedSongs.find((s) => String(s.id) === String(id));
        if (state.activeSong && String(state.activeSong.id) === String(id)) {
            song = state.activeSong;
        }

        openSpotifyModal({
            songId: id,
            title,
            existingCredits: song?.credits || [],
            existingPublishers: song?.publishers || [],
            onComplete: async () => {
                if (this.ctx.showBanner)
                    this.ctx.showBanner(
                        "Spotify credits imported successfully",
                        "success",
                    );
                if (this.ctx.refreshActiveSongV2) {
                    await this.ctx.refreshActiveSongV2(id);
                } else {
                    this.ctx.refreshActiveDetail();
                }
            },
        });
    }

    async handleOpenDuplicateCheckModal(actionTarget) {
        const id = actionTarget.dataset.id || actionTarget.dataset.songId;
        const { title } = actionTarget.dataset;
        const { openDuplicateCheckModal } = await import(
            "../components/duplicate_check_modal.js"
        );
        openDuplicateCheckModal({ songId: id, title });
    }

    async handleCloseDuplicateCheckModal() {
        const { closeDuplicateCheckModal } = await import(
            "../components/duplicate_check_modal.js"
        );
        closeDuplicateCheckModal();
    }

    handleCloseEditModal() {
        closeEditModal();
    }

    handleCloseLinkModal() {
        closeLinkModal();
    }

    async handleCloseSpotifyModal() {
        const { closeSpotifyModal } = await import(
            "../components/spotify_modal.js"
        );
        closeSpotifyModal();
    }

    async handleCloseSplitterModal() {
        const { closeSplitterModal } = await import(
            "../components/splitter_modal.js"
        );
        closeSplitterModal();
    }

    async handleCloseFilenameParserModal() {
        const { closeFilenameParserModal } = await import(
            "../components/filename_parser_modal.js"
        );
        closeFilenameParserModal();
        await this._refreshActiveSong();
    }

    async handleCloseScrubberModal() {
        const { closeScrubberModal } = await import(
            "../components/scrubber_modal.js"
        );
        closeScrubberModal();
    }

    async handleRemovePublisher(actionTarget) {
        const { songId, publisherId } = actionTarget.dataset;
        actionTarget.disabled = true;
        try {
            await removeSongPublisher(songId, publisherId);
            this.ctx.refreshActiveDetail();
        } catch (err) {
            actionTarget.disabled = false;
            if (this.ctx.showBanner)
                this.ctx.showBanner(
                    `Failed to remove publisher: ${err.message}`,
                    "error",
                );
        }
    }

    async handleRemoveAlbumPublisher(actionTarget) {
        const { albumId, publisherId, songId } = actionTarget.dataset;
        actionTarget.disabled = true;
        try {
            await removeAlbumPublisher(albumId, publisherId);
            if (
                songId &&
                this.ctx.refreshActiveSongV2 &&
                this.ctx.getState().currentMode === "songs"
            ) {
                await this.ctx.refreshActiveSongV2(songId);
            } else {
                this.ctx.refreshActiveDetail();
            }
        } catch (err) {
            actionTarget.disabled = false;
            if (this.ctx.showBanner)
                this.ctx.showBanner(
                    `Failed to remove album publisher: ${err.message}`,
                    "error",
                );
        }
    }

    async handleRemoveAlbumCredit(actionTarget) {
        const { albumId, creditId, songId } = actionTarget.dataset;
        actionTarget.disabled = true;
        try {
            await removeAlbumCredit(albumId, creditId);
            if (
                songId &&
                this.ctx.refreshActiveSongV2 &&
                this.ctx.getState().currentMode === "songs"
            ) {
                await this.ctx.refreshActiveSongV2(songId);
            } else {
                this.ctx.refreshActiveDetail();
            }
        } catch (err) {
            actionTarget.disabled = false;
            if (this.ctx.showBanner)
                this.ctx.showBanner(
                    `Failed to remove album credit: ${err.message}`,
                    "error",
                );
        }
    }

    async handleSyncAlbumFromSong(actionTarget) {
        const { albumId, songId } = actionTarget.dataset;
        const originalText = actionTarget.textContent;
        actionTarget.disabled = true;
        actionTarget.textContent = "...";
        try {
            const result = await syncAlbumFromSong(albumId, songId);
            notifyMutateWarnings(result);
            this.ctx.refreshActiveDetail();
        } catch (err) {
            actionTarget.disabled = false;
            actionTarget.textContent = originalText;
            if (this.ctx.showBanner)
                this.ctx.showBanner(`Sync failed: ${err.message}`, "error");
        }
    }

    async handleChangeAlbumType(actionTarget) {
        const { albumId } = actionTarget.dataset;
        const newType = actionTarget.value;
        try {
            await updateAlbum(albumId, { album_type: newType });
        } catch (err) {
            if (this.ctx.showBanner)
                this.ctx.showBanner(`Update failed: ${err.message}`, "error");
            this.ctx.refreshActiveDetail();
        }
    }

    async _refreshActiveSong() {
        const state = this.ctx.getState();
        const song = state.activeSong;
        if (!song) return;
        if (state.currentMode === "songs" && this.ctx.refreshActiveSongV2) {
            await this.ctx.refreshActiveSongV2(song.id);
        } else if (this.ctx.refreshActiveDetail) {
            this.ctx.refreshActiveDetail();
        }
    }
}
