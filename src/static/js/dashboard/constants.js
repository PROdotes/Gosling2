export const PROCESSING_STATUS = Object.freeze({
    REVIEWED: 0,
    NEEDS_REVIEW: 1,
    PENDING_ENRICHMENT: 2,
    CONVERTING: 3,
});

// The reject reasons a song can be removed with. `value` is what gets stored
// (as "REJECTED: {value}" in the song's notes); `label` is the button text.
export const REJECT_REASONS = Object.freeze([
    Object.freeze({ value: "BAD SONG", label: "Bad Song" }),
    Object.freeze({ value: "DUPLICATE", label: "Duplicate" }),
    Object.freeze({ value: "AI GENERATED", label: "AI Generated" }),
]);

export const ALBUM_TYPES = Object.freeze([
    "Album",
    "EP",
    "Single",
    "Compilation",
    "Anthology",
]);
