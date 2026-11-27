import { JSDOM } from "jsdom";
import { beforeEach, describe, expect, it } from "vitest";

let mod;

const SAMPLE_PRESETS = [
    { label: "Artist - Title", value: "{Artist} - {Title}" },
    { label: "Artist - Title (...)", value: "{Artist} - {Title} ({Ignore})" },
];

beforeEach(async () => {
    const dom = new JSDOM("<div id='root'></div>");
    global.document = dom.window.document;
    global.window = dom.window;
    mod = await import(
        "../../../src/static/js/dashboard/components/filename_parser_modal.js"
    );
});

describe("getPresetControlsState", () => {
    it("hides clear and disables save/delete when input is empty", () => {
        expect(mod.getPresetControlsState("", SAMPLE_PRESETS)).toEqual({
            clearHidden: true,
            matchedPresetValue: "",
            canSave: false,
            canDelete: false,
        });
    });

    it("shows clear and enables save for a new custom pattern", () => {
        expect(
            mod.getPresetControlsState("{Artist} - {Year}", SAMPLE_PRESETS),
        ).toEqual({
            clearHidden: false,
            matchedPresetValue: "",
            canSave: true,
            canDelete: false,
        });
    });

    it("enables delete and disables save when pattern matches an existing preset", () => {
        expect(
            mod.getPresetControlsState("{Artist} - {Title}", SAMPLE_PRESETS),
        ).toEqual({
            clearHidden: false,
            matchedPresetValue: "{Artist} - {Title}",
            canSave: false,
            canDelete: true,
        });
    });

    it("matches presets ignoring surrounding whitespace", () => {
        expect(
            mod.getPresetControlsState("  {Artist} - {Title}  ", SAMPLE_PRESETS),
        ).toEqual({
            clearHidden: false,
            matchedPresetValue: "{Artist} - {Title}",
            canSave: false,
            canDelete: true,
        });
    });

    it("shows clear but disables save for whitespace-only input", () => {
        expect(mod.getPresetControlsState("   ", SAMPLE_PRESETS)).toEqual({
            clearHidden: false,
            matchedPresetValue: "",
            canSave: false,
            canDelete: false,
        });
    });
});

describe("renderPresetsOptions", () => {
    it("renders default option plus presets and selects matching value", () => {
        const select = document.createElement("select");
        mod.renderPresetsOptions(select, SAMPLE_PRESETS, "{Artist} - {Title}");
        expect(select.options).toHaveLength(3);
        expect(select.options[0].value).toBe("");
        expect(select.options[1].textContent).toBe("Artist - Title");
        expect(select.value).toBe("{Artist} - {Title}");
    });

    it("falls back to empty selection when selectedValue is not in presets", () => {
        const select = document.createElement("select");
        mod.renderPresetsOptions(select, SAMPLE_PRESETS, "{Unknown}");
        expect(select.value).toBe("");
    });
});

describe("renderTokenChips", () => {
    it("renders buttons with explicit type='button' and ignore styling", () => {
        const container = document.createElement("div");
        mod.renderTokenChips(container, [
            { label: "Artist", code: "{Artist}" },
            { label: "Junk", code: "{Ignore}", title: "Skip this part" },
        ]);
        const buttons = container.querySelectorAll("button.token-chip");
        expect(buttons).toHaveLength(2);
        expect(buttons[0].getAttribute("type")).toBe("button");
        expect(buttons[0].dataset.code).toBe("{Artist}");
        expect(buttons[1].classList.contains("ignore")).toBe(true);
        expect(buttons[1].getAttribute("title")).toBe("Skip this part");
    });
});
