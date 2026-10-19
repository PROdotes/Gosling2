# Alias collisions and conflict prompts (undesigned)

Dated draft, 2026-10-19. Nothing here is decided. It captures a conversation so it is not lost;
expect most of it to change once the design is actually thought through across front and back
end.

## The case that started it

Editing Daria-Tamara Rac (identity 3205), adding "Adari" (name 1) as an alias. Adari is its own
identity and carries a second name, "test" (name 341, likely a test leftover). The add was
refused and the UI showed:

> Add failed: Cannot orphan a parent identity: 'Adari' is the primary name for identity 1 which
> already has other aliases linked to it.

(Before 2026-10-19 it did not show at all - the edit modal's chip-list `onSelect` had no catch.
A catch + `showError` was added in `components/edit_modal.js`; the text is still the raw backend
string.)

User's workaround this time: open Adari, remove "test", then link Adari as an alias. Easy only
because Adari has no songs and the user knew what was going on.

## What is wrong

1. **The message says what, technically, but not why or how to fix it.** Neither the user (who
   knows the vocabulary) nor a DJ can tell from it what the problem is or what to do. It is the
   repository's internal wording ("orphan", "parent identity", ids), passed straight to the
   screen. The rest of the app does not even use those words.
2. **It is a dead end.** The only way forward is a detour: close the modal, find the other
   artist, untangle it, come back, relink. The 3am DJ who wants the song on air in 10 minutes is
   stuck (see memory: errors for the 3am DJ).
3. **The refusal itself is reasonable.** Adari "carries" another name, so silently swallowing it
   could be wrong. The click may be a mistake or a real "these are the same person" - the app
   cannot tell, only the user can, and only if they can see what is at stake.

## Code facts (as of 2026-10-19)

- Guard: `IdentityRepository.add_alias`, "Scenario C" (`src/data/identity_repository.py` ~485),
  raises `ValueError` -> router returns 400 with the string as `detail`.
- "Scenario D" in the same method: if the other identity has only its primary name, the add
  silently merges it (re-parents the name, soft-deletes the identity). So the behavior already
  flips between silent merge and hard refusal depending on whether one stray alias exists.
- `merge_orphan_into` (the explicit merge) has the same limit: source identity must own exactly
  one name. There is no merge for an identity with several names.
- Credits point at NameIDs, not identities, so moving names between identities keeps song
  credits attached - no relinking of songs needed.
- Merge logic living in the repository is the already-known layering debt
  (memory: identity repo layering violation).

## Same blind spot elsewhere

`withMergeConfirm` in `orchestrator.js` (credit rename, publisher rename) asks
`"X" already exists. Merge into existing identity?` - politer, but still asks the user to merge
without showing what they are merging. The album merge gap would hit the same wall.

## Directions floated (not decisions)

- A prompt that shows the situation instead of describing it: the artist being edited, the other
  artist and what it carries (names, song count, group memberships), what would happen in one
  line, and the choices (merge / cancel because it was a mistake).
- Possibly a shared "conflict" pattern for all collision prompts, which may mean reworking the
  modals.
- Thin frontend + future second frontend: the backend should describe the conflict as data
  (who collided, what each side carries, which resolutions are allowed) and the frontend just
  draws it. That also takes user-facing wording out of backend exception strings. Who owns the
  user-facing wording is an open question.
- Some way to do the "re-link" from the prompt rather than by hand.

## Open questions

- Its own modal on top of the edit modal, or resolved inline where the alias input is?
- What does the conflict payload look like so the web UI and a future desktop UI can both use it?
- Does "absorb an artist with several names" become a real merge operation (mutator-side)?
