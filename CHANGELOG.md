# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.26.0] — 2026-12-06

### Changed

- **Plain words:** The sync now remembers what each linked note and card looked like the last time it succeeded, and decides field by field which side changed since, instead of comparing two "last activity" times. A comment posted on a card no longer makes the old description win over your edit, and a text edit in the note no longer overwrites a due date changed on Trello.
  **Technical:**
  - `core/syncBase.ts` (new, pure): `SyncBase` (title, body fingerprint + length, due instant, check items by id), `baseFromState`, `decideWithBase`. One side moved from the base: it wins, whatever the clocks say. Both moved to the same value: nothing. Both moved apart: the policy and the clocks settle that field, a tie being a conflict of the pair. No base, or a synced field the base lacks: exactly `decideSync`.
  - `core/syncDecision.ts`: `SyncDecision.fields` (`title`/`body`/`due`/`labels`: `pull`, `push` or `none`) and the new direction `merge` (some fields pulled, others pushed); `decideSync` fills `fields` from its single direction. Exports `sidesFor`, `comparableTitle`, `normalizeDue`, `sameDue`.
  - `core/syncTally.ts`: a `merge` counts as one note pulled and one pushed, logged "(merged)"; `describeSyncOutcome` says "Merged".
  - `core/pluginData.ts`: `PersistedData.syncBases` (card id → base), read defensively by `normalizeSyncBases` (an unreadable base or field is left out, never an error); a 1.25.1 `data.json` loads unchanged. `main.ts` loads and saves it next to `knownLinks` and hands the engines a `syncBase` store through `NoteSyncOptions`.
  - New setting `useSyncBase` (Advanced → Expert settings, default on): off, the store reads nothing and every write drops the pair's base, so the 1.25.1 rule applies exactly and re-enabling starts clean.
  - `features/syncNote.ts`: `decideForCard` reads the pair's base from `options.syncBase` and calls `decideWithBase`. Each field is written only on its own side (`sides.body`, `sides.title`, `sides.due`, `sides.labels`); a forced pull/push still takes every field that differs; a `merge` writes the card first, then the note (rename only on a pulled title). The base is recorded in one place, at the end of `syncNoteWithCardUnguarded`, from what each side holds after the writes — never after a conflict, a dry run, an abort or an error. Labels in `overwrite` mode stay on the old rule (they are not a field of the base).
  - Checklists: the base also keeps each check item's state (`checkItems`, by `checkItemId`). When it knows an item, the side that moved away from it wins, item by item (`resolveChecklists(..., base)`), so a tick made on either side survives a comment or any other activity; a checklist-only difference then picks no direction and is settled whatever the clocks say (`SyncInput.checklistsByItem`, reason `checklists`), and the result reports what travelled. Items the base does not know, and forced pulls/pushes, keep the 1.25.1 rule. The item states are recorded only if every check-item write went out.
  - A base is dropped when it stops describing the pair: unlink (`unlinkActive`, not in a dry run), a card archived/deleted and handled by `noteFate` (`noteWithGoneCard`), and every card an undo from the history really reverted (`forgetBases`, fed by `UndoResult.reverted`). The next sync of those pairs falls back to the clocks. Bases of cards that disappear any other way are not pruned (`data.json` grows by one small record per linked card).
  - The in-stream cleanup (`cleanUpDuringSync`) now reports a key migration blocked by the note's own value, with the same message as the batch cleanup (`migrationConflictMessage`, shared); `NoteSyncResult.warnings` is logged as `warn` by `tallyNoteResult`.
  - Review fixes: a base also records `env`, the fingerprint of `dueFrontmatterKey`, `checklistHeading` and `noteNameMaxLength` (`scopedSyncBases`, applied in `main.ts`): after one of them changes, the old bases are not read and the clocks decide until the next sync records fresh ones, so a changed due key can no longer push `due: null`. Folder and vault passes hand their cards' read time to the pair sync (`cardsFetchedAt`): a pair whose base is newer was synced by another operation meanwhile and is skipped ("changed by another operation"). A base is also dropped on a manual (re)link (the new card, and the previous one when a note is re-pointed), on a fate rule that unlinks the note, and the undo reads each action's card id before it runs (it may trash or move the note). A failed checklist read keeps the previous item states; a dry run reports what the boxes would do instead of "already up to date" (only when the card's checklists were fetched, which a dry run does not do by default).
  - Known limits: on a `merge` mapped label properties and the card's labels only grow towards each other (a removal travels on a plain pull or push); two notes linked to the same card share one base (it is keyed by card).
  - Tests: `tests/syncBase.test.ts`, `tests/reconciliation.test.ts` (the two `todo` proofs F2a and F2b are real tests now, plus recording and fallback cases), `tests/pluginData.test.ts`, `tests/mainPersist.test.ts`, `tests/settings.test.ts`, `tests/historyCommands.test.ts`, `tests/noteCommands.test.ts`, `tests/syncNote.test.ts`, `tests/syncNoteAlign.test.ts`.

### Added

- **Plain words:** Setting up and using the plugin day-to-day is now much faster and clearer. A guided 3-step setup wizard walks you through connecting Trello with one-click OAuth authorization (including optional automatic return to Obsidian via `obsidian://trello-vault-sync-auth`), picking your board, and starting safely in dry-run mode. Conflict comparison now highlights added, removed, and modified lines side by side with a "Show only differences" filter. The sidebar shows a contextual card for the open note, pinnable Quick actions, and collapsible command groups, alongside right-click menu actions on notes/folders and a clickable status bar indicator. The card view now toggles on and off immediately without restarting Obsidian, old sync bases are pruned automatically, the offline changelog keeps `main.js` ~82 KB lighter, and mobile screens get responsive layouts.
  **Technical:**
  - `src/core/trelloAuth.ts` (new, pure) + `docs/auth.html` (new static GitHub Pages bridge): `buildTrelloAuthorizeUrl`, `generateOAuthState`, `parseOAuthCallbackParams` with CSRF state check; `main.ts` registers `obsidian://trello-vault-sync-auth`, `startTrelloOAuth()`, and `handleOAuthCallback()`. New settings: `oauthExpiration`, `oauthReturnUrl`.
  - `src/ui/OnboardingModal.ts` (new): 3-step setup wizard (`open-setup-wizard` command, first-run trigger gated by `showOnboardingOnFirstRun` and persisted `onboardingDismissed` in `core/pluginData.ts`).
  - `src/core/lineDiff.ts` (new, pure) + `src/ui/ConflictModal.ts`: LCS-based side-by-side line diff with large-note fallback, color-coded rows, diff stats, and "Show only differences" toggle.
  - `src/ui/SidebarView.ts`: active-note status card (`Linked`/`Unlinked` + direct buttons), pinnable Quick actions (`sidebarFavoriteCommandIds`), collapsible `<details>` sections (`sidebarCollapseSections`).
  - `src/main.ts` + `src/ui/CardView.ts`: file/folder right-click menus (`showContextMenu`), clickable bottom status bar (`showStatusBar`), hot-toggleable `CardView` (registered unconditionally), and automatic `pruneSyncBases()` on clean sync completion.
  - `src/settings/ChangelogTabRenderer.ts` + modular tab renderers under `src/settings/tabs/*` (`cardViewTab`, `creationTab`, `automationTab`, `mappingsTab`, `ribbonSection`, `advancedTab`) via `src/settings/host.ts`, cutting `SettingsTab.ts` nearly in half; `scripts/sync-changelog.mjs` bundles `[Unreleased]` + latest 5 releases offline; responsive `@media (max-width: 640px)` rules in `styles.css`.
  - `src/trello/client.ts::getActions`: automatic multi-page pagination via `before=<lastId>` with deduplication, abort support, and configurable `changeLogMaxPages` (default 5, up to 5000 actions) in Advanced → Expert settings → Tuning.
  - Obsidian community validator cleanups: removed `globalThis` usages (`core/asyncUtil.ts`, `trello/client.ts`, `core/trelloAuth.ts`), dropped redundant `as string` cast in `core/staleProperties.ts`, switched `createEl("div"|"span")` to `createDiv`/`createSpan`, typed `moment()` in `CardView.ts`, and refreshed `SidebarView`/`CardView` on `metadataCache` `resolved`/`changed` events.
  - Tests: `tests/trelloAuth.test.ts`, `tests/lineDiff.test.ts`, plus new cases in `tests/syncBase.test.ts`, `tests/pluginData.test.ts`, `tests/sidebarView.test.ts`, `tests/modalFocus.test.ts`, `tests/registry.test.ts`, `tests/mainPersist.test.ts`, `tests/trelloClient.test.ts`.

- **Plain words:** You can now declare several Trello boards in the settings and give each folder mapping its own board. The board in "Trello connection" stays the default one, so nothing changes for you until you add a second board. This first step only lets you choose; the sync itself still reads the default board until the next steps land (not released on its own).
  **Technical:**
  - `core/boardResolve.ts` (new, pure): `BoardRef`, `registeredBoards` (default first, ids unique), `boardForMapping` (`{ boardId, fellBack }`: no board or the default one -> default; unregistered board -> default with `fellBack: true`), `boardForRef` (the note's own `boardId`, else the default).
  - `settings/types.ts`: `boards: BoardRef[]` (default `[]`, cleaned by `normalizeBoards`), `FolderMapping.boardId` (written only when set: a 1.25.1 `data.json` reloads unchanged).
  - `settings/SettingsTab.ts`: "Additional boards" list in Trello connection (add through `TrelloPickerSuggest` on `getMyBoards()`, remove line by line); each mapping gets a "Trello board" field and its list picker reads that board's lists (`listNames` now accumulates across boards).
  - Tests: `tests/boardResolve.test.ts`, `tests/settings.test.ts`.
- **Plain words:** Folder sync and whole-vault sync now follow the boards. A folder mapped to a list of your second board is synced against that board (cards, labels, members, custom fields, the duplicate check before creating a card); "Sync whole vault" reads each board that your linked notes belong to, once, and finds a card that moved from one of your boards to another instead of calling its note orphaned (the board prefix in the note is then updated). A board that cannot be read is reported and its notes are left alone. Nothing changes until you add a second board. Also fixed: turning on "create cards for unlinked notes" alone could create notes for archived cards.
  **Technical:**
  - `features/syncFolder.ts`: `FolderSyncOptions.boards`; `syncFolder` works on `boardForMapping(mapping)` (warns when the mapping's board is no longer registered); `syncAllMappings` groups mappings by board and runs one `readBoardShare` per board (cards "all" when needed, actions, members, custom fields), each shared by that board's mappings; a board whose reads fail is counted as an error and only its mappings are skipped. `createArchivedCardNotes` now runs only for the "archived cards get a note" option (`archiveCreateMissing` + archive-folder rule): it used to run whenever the board-wide fetch had been made for card creation.
  - `features/syncVault.ts`: `VaultSyncScope.boards`; linked notes are grouped by `boardForRef` (a prefix naming an unregistered board counts as the default board, as before), one series of reads per board used; a card is looked up among the cards of every board read; the prefix of a note whose card changed board is rewritten (only when the note already had a registered prefix, never in a dry run); an unreadable board (several boards only) is an error, its notes are neither synced nor treated as phantoms.
  - `core/boardResolve.ts::boardForRef`: registered boards only. `main.ts`, `syncCommands.ts`, `forceSyncCommands.ts` pass `settings.boards`.
  - Tests: `tests/syncFolder.test.ts` ("several boards", "archived cards"), `tests/syncVault.test.ts` ("several boards"), `tests/boardResolve.test.ts`.
- **Plain words:** Creating cards and linking notes now work with several boards. A card created for a note in a mapped folder goes to that folder's list on its own board, with that board's labels; elsewhere, the list picker shows the lists of all your registered boards ("Board › List"). Linking a note and finding orphan cards or phantom notes look at every registered board. A new command, "Add the board id to note references" (palette and sidebar, "Vault"), writes `board;card` in the notes that only hold a card id, if you want your notes to say which board they belong to: it touches only that one property, honours test mode, and can be undone from the sync history. Nothing is done automatically, and nothing changes until you add a second board.
  **Technical:**
  - `core/boardResolve.ts`: `boardForList`, `boardForFolder`. `features/boardIndex.ts`: `fetchBoardIndexes` (one `fetchBoardIndex` per board, merged, with `listBoards`), `fetchBoardsCards`. `features/linkNote.ts`: `LinkOptions.boardIds` replaces `boardId`.
  - `commands/boardPick.ts` (new): `registeredBoardIds`, `listChoices` / `registeredListChoices` (plain names with one board, "Board › List" with several; the default board shows as "Default board" since its name is not stored), `boardIdsForNote` (the mapping's board for a note in a mapped folder, otherwise every registered board).
  - `commands/createCardCommand.ts`: labels come from the list's board (`boardForList`, or the board of the list the user picked), read once per board in a batch and no longer up front; the phantom scan indexes every registered board.
  - `commands/createNoteCommand.ts`, `noteCommands.ts`, `auditReportCreateCommand.ts`: orphan cards, link candidates and the audit-report check read the registered boards.
  - `commands/boardPrefixCommand.ts` (new) + `registry.ts` (`add-board-to-note-references`, section Vault, tone `link`): `fetchBoardIndexes` maps card -> board, then `writeFrontmatter` sets only the reference key (`keepMtime`) through `withHistoryRecording`; dry run only counts; a card on no registered board is counted and left alone.
  - Tests: `tests/boardPick.test.ts`, `tests/boardPrefixCommand.test.ts`, `tests/createCardCommand.multiboard.test.ts`, `tests/linkNote.test.ts`, `tests/boardIndex.test.ts`, `tests/boardResolve.test.ts`.
- **Plain words:** The card view can now move a card to a list of another board you registered. It is off by default (Settings -> Card view, "Edit the board"): Trello may drop the labels and custom fields the other board does not have, so the view warns you before it moves anything, and the card is never deleted. If the note already names its board, the note follows. Not measured against a real board yet, so the exact loss is unknown.
  **Technical:**
  - `trello/client.ts::updateCard` accepts `idBoard`. `core/cardViewModel.ts`: editable field `board` (default off, also for saved settings that predate it). `features/cardViewActions.ts::moveToBoard`: one `PUT` with `idBoard`, `idList` and `pos` under the card's guard, refused with no request when editing or the field is off.
  - `ui/CardView.ts`: a second pencil on the List block (only when the field is on and another board is registered) -> board picker -> list picker (`ListPickerModal` with a placeholder argument) -> `ConfirmModal` -> move; a board prefix the note already holds is rewritten to the new board (a bare id is left bare).
  - Tests: `tests/cardViewActions.test.ts`, `tests/cardViewModel.test.ts`, and a non-flapping proof in `tests/syncNote.test.ts` (a note label the target board lacks is neither pushed nor lost, two passes write nothing).

- **Plain words:** The audits (links, locations, changes log and its HTML page) now cover every registered board. Each result names its board, and a card of another board is no longer reported as "not found". Two new settings in the Audit tab let you restrict the audits to one board, or have the plugin ask which board each time. The "changes since last run" audit remembers one cursor per board. Nothing changes until you add a second board. The README and the launch posts no longer say "one board per vault".
  **Technical:**
  - `features/auditShared.ts`: `AuditOptions.onlyBoardId`, `ChangesSource` (`boardId`, `since`, `extraBoards`), `ChangesAuditOptions.extraBoards`, `ChangesAuditResult.cursors` (board id -> cursor), `ChangesHtmlOptions.extraBoards`. `auditLinks`/`auditLocations`/`auditChanges`/`exportChangesHtml` read each registered board once per pass and qualify the rows with the board name (`core/boardResolve.ts`, `DEFAULT_BOARD_LABEL`).
  - Settings `auditBoardFilter` (`""` = all), `auditAskBoard` (`false`), `auditChangesCursors` (board id -> cursor; the default board keeps `auditChangesCursor`), with `normalizeSettings` fallbacks; Audit tab: board dropdown + "Ask which board" toggle (`track(...)`).
  - `commands/auditCommands.ts`: `forAuditBoard` (asks via `ListPickerModal` when `auditAskBoard` and several boards), `changesSource`, one cursor written back per board. `main.ts::auditOptions` passes `boards` and `onlyBoardId`.
  - Tests: `tests/auditMultiBoard.test.ts`, `tests/settings.test.ts` ("multi-board audits"), `tests/auditCommands.test.ts` (mock gains `FuzzySuggestModal`).

- **Plain words:** A long Trello list organised with heading cards ("separators": `Cities`, `Races`, `NEUTRAL`...) can now receive new cards in the right section. Pick the label that marks your separators, and a card created from a note is no longer dropped at the bottom of the list: it goes right after its separator, or right before the next one (your choice). The section is the note's first-level subfolder under the mapped folder, or a property of the note, or the property first and the subfolder otherwise. A note that names a section no separator carries still goes to the bottom, with a warning in the journal. Off by default (the label is empty): nothing changes until you fill it in. Not tried against a real board yet.
  **Technical:**
  - `core/sections.ts` (new, pure): `splitSections` cuts the cards, sorted by `pos`, into `{ separator, cards }[]`; `sectionOfNote` reads the section name from the property and/or the first subfolder under the mapped folder; `positionInSection` returns the `pos` halfway between the two neighbours (`"bottom"` for the last section, `null` when no separator carries the name); `sectionTarget` chains them; `insertCard` files a created card by its returned `pos`; `sectionRulesFrom` is `null` while the label is empty. Names are compared with `isSameCardName`.
  - Settings `separatorLabelName` (`""`), `separatorPlacement` (`"last"`), `sectionSource` (`"auto"`), `sectionFrontmatterKey` (`DEFAULT_SECTION_KEY`), with `normalizeSettings` fallbacks.
  - `features/syncFolder.ts`: with `FolderSyncOptions.sections` set (`sectionRulesFrom(settings)`, passed by `main.ts::folderOptions`), the list's already loaded cards are cut into sections once; each card created for an unlinked note gets the `pos` of its section, and the card Trello returns is filed back (`insertCard`) so the next note of the pass is placed after it. The journal line names the section; an unknown section logs a `warn`. With `sections` null the code path and the journal lines are unchanged.
  - `commands/createCardCommand.ts`: `createCardFromNoteAction` and `batchCreateCardsFromNotesAction` read the target list's cards once per list (`sectionTargetFor`; none while the label is empty), place the card the same way and file each created card back. A failed read fails the note instead of misplacing its card.
  - `settings/SettingsTab.ts` (Mappings tab, "Separator cards"): the label with the board-label picker (`TrelloPickerSuggest`), then placement, section source and section property in a block shown once a label is set. All four are tracked.
  - `trello/client.ts`: `TrelloCard.pos` (already returned by `fields: all`). `features/createCardFromNote.ts`: new option `pos` (`number | "bottom"`, default `"bottom"`), sent as the card's `pos`; callers that do not pass it behave as before.
  - Review fixes, commands: a note naming no section no longer reads the list (so it can neither fail nor cost a request); the read is started once per list and its promise shared, so a failure is reported for every note that needs it without a new request; the folder a subfolder section is read under is the deepest mapping of the target list holding the note (`mappingFolderFor`), and `features/listSections.ts::readSections` is the one read-and-cut.
  - Review fixes, names: section and separator names are compared after `normalize("NFC")` and without the emoji variation selector (U+FE0F), which Trello and the filesystem may each add or drop; a list property with a single item (`[Cities]`) names that item.
  - Review fixes, new separators: `insertCard` takes the separator test; a created card that carries the separator label (its note lists it in the labels property) opens a section, and the cards after it in the old section move into it, so the next note of the pass is placed under the right heading.
  - Review fixes, renumbering: when the `pos` Trello returns for a created card differs from the one asked (Trello renumbered the list), `features/listSections.ts::fileCreatedCard` reads the list again and cuts it anew before the next placement (a failed re-read logs a `warn` and files the card in by its returned `pos`). `shortcut:` only a renumbering is noticed, not a card moved by someone else during the run, nor positions running out after many bisections without a renumbering; upgrade by reading before every placement if reported.
  - Tests: `tests/sections.test.ts`, `tests/settings.test.ts`, `tests/createCardFromNote.test.ts` (default `pos=bottom`, explicit `pos`, dry run), `tests/syncFolder.test.ts` (two notes of one subfolder in one pass, first placement, property over subfolder, renamed separator, off, dry run), `tests/createCardCommand.test.ts` (no list read when off, one read per list, batch, unknown section, failed read).

### Fixed

- **Plain words:** A folder whose mapping names a board you removed (or mistyped) is now skipped with a clear error, instead of being synced as if it belonged to the default board, which could erase members and custom fields from the notes, create duplicates and use the wrong labels. Changing a mapping's board empties its list (a list belongs to one board), and a list whose cards belong to another board than the mapping's is refused before anything is written. A cancelled sync no longer counts its interrupted board read as an error, and with a single board a failed read fails the sync again, as before.
  **Technical:**
  - `features/syncFolder.ts`: `syncFolder` returns right after `skipUnregisteredMapping` (one error, no request); `syncAllMappings` filters such mappings out before the shared reads. After `getListCards`, a card whose `idBoard` differs from the expected board is an error and the folder is skipped (no extra request). A failed board read is left silently when the signal is aborted, rethrown when only one board is read, counted otherwise. Same abort/ rethrow order in `features/syncVault.ts`.
  - `core/boardResolve.ts::setMappingBoard` (used by both inputs of the Mappings tab): empties `listId` when the effective board changes. The "no longer registered" hint now says the folder is skipped.
  - Tests: `tests/syncFolder.test.ts` ("several boards": unregistered board, foreign list, unreadable board, abort), `tests/boardResolve.test.ts`.

- **Plain words:** The "label <-> property" rules (a label on the card becomes a property in the note, and back) now apply only to cards of the default board, whose labels they were written for. Before, a card of another board could get a wrong label or a wrong property. The warning before moving a card to another board now names the labels and custom fields it will probably lose there (from cached data), and no longer promises anything about the note.
  **Technical:**
  - `features/syncNote.ts`: `NoteSyncOptions.labelProperties.boardId` (set by `main.ts` to `settings.boardId`); `labelRules` is `undefined` for a card whose `idBoard` differs, which turns off the property pull/push and the merge's property ownership. Absent `boardId` = every card, as before.
  - `core/cardViewModel.ts::lostOnBoardMove` (pure, by name); `ui/CardView.ts::confirmBoardMove` reads the target board's labels and custom fields through `CardViewData` and falls back to a general sentence if the read fails.
  - Tests: `tests/syncNote.test.ts` (pull and push with a card of another board), `tests/cardViewModel.test.ts`.

- **Plain words:** "Add the board id to note references" now reads only the cards of each registered board (no more list reads) and also looks at archived cards, so a note whose card was archived still gets its board. The link audit now judges a note without a board prefix on the board of its folder's mapping before falling back to the default board, so the board filter shows it under the right board.
  **Technical:**
  - `features/boardIndex.ts::fetchBoardsCards` takes an optional `filter` (`"all"` = archived included); `commands/boardPrefixCommand.ts` uses it instead of `fetchBoardIndexes`.
  - `features/auditLinks.ts`: `LinkAuditOptions.mappings` (passed by `commands/auditCommands.ts`), `phantomBoard` = prefix, else `boardForFolder`, else the default board; `MappingLookup.boardId`.
  - Tests: `tests/boardPrefixCommand.test.ts`, `tests/auditMultiBoard.test.ts`.

## [1.25.1] — 2026-10-23

### Fixed

- **Plain words:** A note and a card that were both edited at about the same time are no longer settled behind your back. The label, checklist, attachment, member and cover steps used to run anyway during that standoff, which made one side look newer and let the next sync overwrite the other side without asking. They now do nothing until you decide. A push is also safer: if sending the note's text to Trello fails, nothing else has been written to the card yet, so the next sync does not wrongly pull the card over your edit. Labels typed in the note and labels set through a mapped property now reach the card in a single update instead of two that could erase each other. This is part of the reconciliation fixes (issue #2); the root cause (a local edit lost when anything else happens on the card) is still open and will be a separate change.
  **Technical:**
  - `features/syncNote.ts`: `writesAllowed = !dryRun && direction !== "conflict"` gates every sub-sync (labels, label properties, attachments, checklists, downloads, cover, members, custom fields); previously only `dryRun` did.
  - Label steps (`convergeLabelsOnMerge`, `convergeLabelProperties`) no longer call `updateCard`: they compute one target id list (the property step starts from the merge step's result), written once by `writeCardFields` — inside the main `updateCard` on a push, on its own on pull/skip. Fixes the stale-snapshot lost update.
  - `convergeChecklists` returns its check-item writes as a deferred `pushCheckItems`; on a push they go out after the card write.
  - Tests: `tests/reconciliation.test.ts` (F3a, F3b, F3 checklists, F4 x3, F6).

- **Plain words:** A box ticked on Trello is no longer unticked by the next sync (GitHub issue #2). Until now the note always won the checked state of a checklist item and a checklist-only change was invisible to the sync, so the tick made on Trello was rolled back and the note and the card flipped over and over. A checklist difference now counts like any other change: the newer side wins, so a tick made on Trello reaches the note, and a tick made in the note reaches Trello. Names with a stray space on Trello now match the note. Still open: if anything else happens on the card after your edit (a comment, a member), Trello is still seen as newer and your unsynced edit can lose; that needs the base-snapshot change, planned separately.
  **Technical:**
  - `core/syncDecision.ts`: new input `checklistsChanged` takes part in the `identical` short-circuit; `decideForCard` takes it as a trailing parameter.
  - `features/checklistSync.ts`: `resolveChecklists(..., winner)` — `"local"` (default, push) keeps the old rule, `"remote"` (pull) takes Trello's state and pushes nothing; names compared `trim()`med on both sides; new `checklistsDiffer`.
  - `features/syncNote.ts`: the card's checklists are read once before the decision (`loadChecklists`, no request in dry run unless the card carried them); the checklist step runs only on `pull` (remote wins) or `push` (note wins), never on `skip` or `conflict`.
  - Behavior change: a checklist-only difference now reports `pull`/`push` instead of `skip`. Tests rewritten for it in `tests/syncNote.test.ts`: the old "pushes a local checkbox toggle even when the overall sync direction is skip" (the note must now be the newer side), the section-added test (`pull`), and the history test (note newer). New: a Trello tick on a newer card is pulled with no `PUT`.
  - Tests: `tests/reconciliation.test.ts` (F1, F1bis, F12), `tests/checklistSync.test.ts`, `tests/syncDecision.test.ts`.

- **Plain words:** Three ways the sync used to throw away your data are closed. When Trello changed a checklist, the note was rewritten from scratch: your Templater tags and anything you had written below the checklist (a "Notes" section, say) disappeared; now only the checklist itself is rewritten, in place, and everything around it stays. Sending a label to a card used to wipe the colour-only labels (labels with no name) the card already had; they are now kept, and a label the card already holds is not swapped for another one of the same name. And a label name that does not exist on the board no longer triggers a useless update to the card at every sync (it used to make the card look freshly edited each time); it is now just noted in the console once per sync.
  **Technical:**
  - `core/noteBody.ts`: the checklist section is now bounded like `removeChecklistSection` (extracted as `checklistSectionEnd`, shared): through sub-headings, checkbox lines, indented lines and blanks, up to the next heading of its level or higher, or prose. `splitChecklistSection` returns that block plus `after` (when non-empty); `insertChecklistSection(rest, block, after)` and `replaceBody` put it back in place; new `rawBody` keeps Templater tags. The description sent to or pulled from Trello stays the text before the heading; what follows the section is local only and never rewritten. Closes review point Grok #4.
  - `features/syncNote.ts`: `convergeChecklists` rebuilds from the raw body; the description is written on a pull or a push only when `decision.bodyChanged` (a checklist-only change no longer rewrites or re-sends an unchanged description).
  - `resolveLabelIds` keeps the card's nameless labels and prefers a label the card already holds when names collide; `labelIdsToWrite` returns `null` when the resolved set equals the card's, so the merge and overwrite pushes skip the `PUT`.
  - Test rewritten: "ignores a local name with no match on the board..." in `tests/syncNote.test.ts` expected the useless `PUT idLabels=`; it now expects no `PUT`.
  - Tests: `tests/reconciliation.test.ts` (F10 x3, F7 x2, F8), `tests/noteBody.test.ts`.

- **Plain words:** The sync no longer mistakes its own work for your edits, which used to flip the direction of the next sync. Copying labels, attachments, a checklist, the cover, members or custom fields from Trello into a note used to refresh the note's "last edited" time, so the next sync could think the note was newer and overwrite the card's description with an old copy. The same happened when you linked a note to a card by hand. Those writes now leave the time alone, and linking by hand has a new setting, "Card wins after a manual link" (on by default): the card's content is pulled into the note straight away, as for a note adopted by a folder sync; switch it off and the first sync goes by whichever side was edited last. Three smaller fixes: the same due date written two ways (`…:00Z` and `…:00.000Z`) is no longer a change; the " (2)" added to a note's name when two cards share a title is no longer sent back to Trello as a rename; and a mapped label you removed by deleting its property is no longer put back by the label list (`trello_labels`). Still open: an unrelated activity on the card (a comment, a member) still makes Trello look newer than your unsynced edit; that needs the base-snapshot change, planned separately.
  **Technical:**
  - `features/syncNote.ts`: `COPY_FROM_TRELLO` (`{ keepMtime: true }`) on every note write that copies Trello data in: labels (`writeLocalLabels`), label properties, attachments, checklist rewrite, cover, members, custom fields. `ObsidianVault.setCardRef` (and the test fake) keep the mtime too. The pull's own body/due writes are unchanged.
  - New setting `manualLinkCardWins` (default `true`; `types.ts`, `DEFAULT_SETTINGS`, `normalizeSettings`, `SettingsTab`, tracked): `linkActive` and `linkActivePick` run `syncNoteAt(ctx, note, "pull")` after a successful link. A conflict is still reported, never overwritten.
  - `core/syncDecision.ts`: `sameDue` compares due dates as instants (`Date.parse`), text that does not parse is compared as written; `core/fileName.ts::isCollisionVariant` recognises `base (n)`, n from 2, so a collision suffix is not a title change.
  - `convergeLabelsOnMerge` / `labelIdsToWrite` take `propertyOwned` (the mapped label ids, when label properties flow to Trello): the merge never adds one the card does not hold, and never removes one it does.
  - Tests: `tests/reconciliation.test.ts` (F3b x7, F13, F5 x2, F9), `tests/syncDecision.test.ts` (F11 x2, F9 x2), `tests/noteCommands.test.ts` (F13 x5).

- **Plain words:** Three safety nets from the external review of 1.25.0 are in place. Creating cards for notes that have none no longer risks duplicates when Trello cannot be reached: if the board's cards or its history cannot be read, no card is created in that pass and the error is shown (before, the failure was swallowed and the duplicate check ran on an empty list). The plugin also remembers which cards have a note even when one note of the pass failed, so a note you delete later is still recognised as deleted rather than recreated. And a property migration (the "old key becomes new key" cleanup) no longer overwrites a new key that already holds a different value: both are kept and the clean-up report says so. Still open from that review: the board history is read as one page (Trello's own limit), so a card deleted long ago can still be missing from the duplicate check.
  **Technical:**
  - `features/syncFolder.ts`: new `readCreationHistory` reads the board's cards (all, archived included) and actions; on failure it returns `null`, increments `stats.errors` and logs an `error` line, and the creation block is skipped. The two silent `catch {}` there are gone; the board-labels read now logs a `warn` and creates the cards without labels. In `syncAllMappings` the up-front action read logs a `warn` instead of falling back to `[]`: each folder then reads it again and creates nothing if it still fails. `shortcut:` comment on the single-page `getActions` limit.
  - `deletedNotes.record` no longer requires `stats.errors === 0`: `knownLinks` is "the cards that have a note", which a failed sync of one note does not change. Still nothing on dry run or after a cancel. `syncVault.ts` has no such guard.
  - `core/staleProperties.ts`: `detectStaleChanges` leaves a migration out when the target key holds a different value (`JSON.stringify` comparison, same value still migrates, which removes the duplicate); new `conflictingMigrations`, used by `alignNotes` to log a `warn` per note. The in-sync clean-up skips such a migration without a report.
  - Tests rewritten in `tests/challenger_m6_tier5_adversarial.test.ts`: "key migration replaces existing target key..." (now keeps both keys) and the cyclic migration test (now expects no change and both values intact), since both encoded the overwrite.
  - Tests: `tests/syncFolder.test.ts` (history read failures x3, labels read failure, `record` after an error, cancel), `tests/staleProperties.test.ts` x2, `tests/alignNotes.test.ts` x1.

## [1.25.0] — 2026-10-19

### Added

- **Plain words:** Mapped folder synchronization can now automatically create missing Trello cards for local unlinked notes when enabled, with smart deduplication that checks active cards, archived cards, and board action history before creating anything.
  **Technical:**
  - Added pure module `src/core/cardHistoryMatch.ts` implementing `isSameCardName`, `hasMatchingCardInBoardOrHistory`, and `extractCardNamesFromActions` to safely compare sanitized note and card titles across casing and spacing.
  - Added setting `allowCreateCards: boolean` (defaults to `false`) in `src/settings/types.ts` and per-folder mapping override `allowCreateCardOverride` (`inherit | on | off`).
  - Added UI controls in `src/settings/SettingsTab.ts`: global toggle under Folder Sync and per-folder dropdown in the mappings table.
  - Updated `src/features/syncFolder.ts` to inspect board cards (open + archived) and Trello board actions via `getActions` when card creation is enabled, creating the missing card with `createCardFromNote`, linking the note, recording sync history, and reporting `createdCards` in stats.
  - Updated `src/commands/syncCommands.ts` and `src/ui/ProgressPanel.ts` to surface card creation progress and register rollback on write.
  - Tests: unit test suite `tests/cardHistoryMatch.test.ts`, settings tests in `tests/settings.test.ts`, and 9 folder sync integration tests in `tests/syncFolder.test.ts`. All 1508 tests passing.

## [1.24.3] — 2026-10-19

### Fixed

- **Plain words:** The Changelog viewer in settings now reliably filters Plain and Technical descriptions regardless of how release notes are formatted (including "Plain words:", colons inside bold tags, and unbolded markers), and displays indented bullet lists properly instead of leaving raw hyphens.
  **Technical:**
  - `src/core/changelog.ts::parseChangelogVoiceBlocks()`: replaced rigid regex with comprehensive voice marker pattern supporting `Plain words`, `Technical`, `Humanisé`, `Technique`, colons placed inside or outside bold/italic formatting, and unbolded colon-terminated markers.
  - `src/core/changelog.ts::renderChangelogMarkdown()`: lists now allow optional leading indentation `^[ \t]*[-*]` so nested or indented bullets render as proper HTML list items.
  - `src/core/changelog.ts::filterAndGroupChangelog()`: non-standard categories such as `Documentation & Onboarding` are preserved in the default view and mapped to known categories when filtering.
  - Tests: added test coverage in `tests/changelog.test.ts` for all marker variations, indented list parsing, and isolation across real changelog entries.

## [1.24.2] — 2026-10-19

### Fixed

- **Plain words:** Three defects found by running the plugin in a real vault (nothing had been tried outside the unit tests). A note whose card moved to a mapped folder that did not exist yet now moves instead of failing silently and staying in the old folder. "Update the card from this note" now really takes a label off the card when you removed its mapped value from the note, instead of writing the value back. "Show only changed" in the settings now shows only the changed settings, not the whole tab.
  **Technical:**
  - `ObsidianVault.rename()` calls `ensureParentFolder(newPath)` before `fileManager.renameFile`: `renameFile` does not create the destination folder, so a card moved to a newly mapped folder failed with `ENOENT` and the note stayed where it was (folder sync logged the error).
  - `features/syncNote.ts`: the labels-to-properties pass now receives `labelDirection` (`options.force` when the decision was "skip") instead of the decision's direction, so an explicit Push still propagates a removal when title, body and due date are identical (`convergeLabelProperties` only removes on `"push"`).
  - `settings/SettingsTab.ts::updateVisibility()`: "Show only changed" matched every row because it reuses the search path with an empty query; rows are now filtered on `tvs-setting--modified` as well.
  - Test: `tests/syncNote.test.ts` — "a forced push propagates a removal even when nothing else differs".

## [1.24.1] — 2026-10-19

### Documentation & Onboarding

- **Plain words:** Complete onboarding and documentation overhaul: a quick 6-step "First 10 minutes" guide, "Top 5 commands to know" reducing initial complexity, visual Card View architecture diagram, automated live test-vault validation harness, and verified community showcase guidelines.
  **Technical:**
  - Restructured `README.md` with streamlined onboarding flow ("First 10 minutes") absorbing legacy quickstart into 6 straightforward steps.
  - Added "The 5 commands you need to know" to lower cognitive load for new users, clarifying that default settings require zero initial configuration.
  - Added dark-theme vector demonstration diagram (`docs/media/card-view-preview.svg`) and recording specifications (`docs/media/README.md`) for lightweight GIF screen captures.
  - Added live integration test runner `scripts/verify-real-test-vault.mjs` validating real Trello board API payloads (`TrelloCardView`, checklists, attachments, actions, members, board labels) against deployed assets in `test-vault/`.
  - Added acquisition post templates and baseline community tracking sheet (`docs/ACQUISITION_POSTS.md`) for Reddit (`r/ObsidianMD`, `r/PKMS`, `r/worldbuilding`, `r/Trello`), Obsidian Discord, and early user review outreach.

## [1.24.0] — 2026-10-18

### Added

- **Plain words:** Clean up Obsidian notes to strictly reflect your active sync settings — automatically during syncs or on demand with a dedicated command. When features like due dates, labels, members, custom fields, attachments, or card covers are turned off, leftover frontmatter properties are pruned without touching note modification dates (`mtime`).
  **Technical:**
  - Pure decision logic engine in `src/core/staleProperties.ts` detecting stale frontmatter properties and content across 12 categories (`due`, `labels`, `members`, `custom-fields`, `attachments`, `linked-cards`, `cover`, `plugin-note-id`, `missing-plugin-note-id`, `checklist-section`, `obsolete-label-property`, `key-migration`).
  - Safe batch and single-note execution in `src/features/alignNotes.ts` with atomic single-pass frontmatter updates, `card:<id>` locking via `OperationGuard`, dry-run simulation mode, and full recording in sync history for 100% undoability.
  - Filesystem modification timestamp preservation (`keepMtime: true`) in `VaultGateway`, `ObsidianVault`, and `FakeVault` so cleanups never falsely trigger sync conflicts or push local overwrites to Trello.
  - Automatic background alignment during card sync via `cleanUpDuringSync` setting (enabled by default, `true`) with zero extra Trello network API calls (`SAFE_ALIGN_CATEGORIES`).
  - Interactive command "Clean up notes to match current settings" (`clean-up-notes`) in command palette, ribbon, and sidebar with category selection modal and live note counts (`src/commands/alignCommand.ts`, `src/ui/MultiSelectPickerModal.ts`).
  - Dynamic helper banners in `SettingsTab` under disabled feature toggles showing detected stale note counts and one-click cleanup triggers.
  - New settings in `src/settings/types.ts`: `cleanUpDuringSync` (boolean, default `true`), `keyMigrations` (Record<string, string>, default `{}`), and `obsoleteLabelPropertyKeys` (string[], default `[]`).

## [1.23.1] — 2026-10-18

### Fixed

- **Plain**: Code cleanup flagged by Obsidian's plugin review (no behaviour change): timers use `globalThis`, redundant type assertions and an unused import were removed.
  **Technical**: `core/asyncUtil.ts`, `trello/client.ts`, `main.ts`, `settings/SettingsTab.ts`, `settings/types.ts`, `ui/CardViewSectionsModal.ts`.

## [1.23.0] — 2026-10-18

### Added

- **Plain**: A **Trello card side panel** ("Open the card view", palette and sidebar) that follows the open note and shows its card: cover, title, list, due date, labels, members, description, checklists, attachments, custom fields and comments. Everything can be edited from it (title, description, due date and done, list, labels, members, checklist items, comments, custom fields, attached links, archive); deleting a comment, a checklist item, an attachment or the card is deliberately not offered (nothing irreversible on Trello). Each card can show or hide sections on its own (gear button). Empty states explain what to do (note not linked, card archived or gone, bad key, rate limit).
  **Technical**: `ui/CardView.ts` (`ItemView`), `features/cardViewData.ts` (one `GET /cards/{id}` per card with `list`, `members`, `checklists`, `attachments`, `customFieldItems` and `actions=commentCard`; card cache `cardViewCacheSeconds`, board data fetched only on first use and cached `cardViewBoardCacheSeconds`), `features/cardViewActions.ts` (every write refused with no request when editing or the field is off; written under `OperationGuard.withKey("card:<id>")`), pure model in `core/cardViewModel.ts`. A new "Card view" settings tab controls the sections and their order, editing per field, caches, comments loaded, follow delay, hidden-view behaviour, link target, Markdown rendering, date format, due-soon threshold, archive confirmation and "update the note after an edit".
- **Plain**: New command "Unlink this note from its card" (also in the sidebar and the card view): removes the Trello properties from the note, leaves the card and the note's text alone, undoable from the sync history (confirmation switch `confirmUnlink`).
- **Plain**: Optional `trello_plugin_note_id` property (off by default) for people who also use the "Trello" plugin by nathonius.
- **Plain**: You choose what happens to a note when its card is moved to another list, archived or deleted: follow it to the matching folder, remove the Trello properties (new default for archived and deleted), keep, move to an archive folder, or trash. Optional creation of notes for archived cards in the archive folder, and notes come back from it when a card is unarchived.
  **Technical**: pure decision `core/cardFate.ts` shared by the note, folder and vault engines; `features/noteFate.ts`, `goneCards.ts`, `unlinkNote.ts`.
- **Plain**: A synced note you delete is no longer recreated by the next folder sync: the card goes on an "Ignored cards" list (setting, with "Stop ignoring"), or is archived on Trello, or the note is recreated as before (`onLinkedNoteDeleted`). A note that carries the card again takes it off the list.
  **Technical**: `knownLinks` (list id to card ids that had a note at the last complete pass) and `ignoredCards` are persisted in `data.json`; ignored cards are also left out of the link report and the "create a note from an unlinked card" lists. Limit: the first sync after updating has nothing remembered yet, so a deletion is only detected from the second one.
- **Plain**: Trello labels can be mapped to note properties (scan the board's labels, choose key and values, both directions, optional removal of the values when the label goes).
  **Technical**: `core/labelProperty.ts`, `labelProperties` options in `syncNote`.
- **Plain**: Settings are easier to read: every setting shows its default value, a changed one is marked and has a reset button, a summary at the top counts the changed ones and can show only those, sub-settings of a switch are hidden while it is off (with "N more settings when this is on"; still found by the search), each tab starts with a one-line description, and rarely used values (network retries, timings, report wording) are in a closed "Expert settings" block at the bottom of Advanced. Terms like "orphan" and "phantom" are replaced by plain wording in setting names.
  **Technical**: `track()` in `SettingsTab`, `core/settingValue.ts` (`sameSettingValue`).
- **Plain**: New settings for values that were fixed: auto-sync check frequency, own-write grace delay, retried HTTP statuses, change log page size, UI pause frequency, title containment score, dry-run log prefix, change log avatar size and extra CSS, report headings and group prefixes, adopting an unlinked note named like a card, success and queue notices.
  Left fixed on purpose (nobody has a reason to change them): Trello API root and field lists, forbidden file-name characters and reserved Windows names, the BOM, parsing regexes, view type ids, changelog URLs, and the name of the `trello_plugin_note_id` key (imposed by the other plugin).

### Changed

- **Plain**: Command names say what they do (for example "Update this note from its card", "Overwrite the card with this note"). Command ids, keyboard shortcuts and ribbon icons are unchanged.
- **Plain**: "Allow delete" and "Protect cards moved or archived elsewhere" are replaced by three explicit choices (card moved, archived, deleted) in Sync Rules. Existing settings are migrated so behaviour stays the same; the per-folder "allow delete" override becomes "Never trash notes in this folder" (an old "allow" value now means "follow the global choice").
- **Plain**: Arbitrary maximums on settings were removed (only sensible minimums remain; large values are warned about in the description). The note name length keeps 255, the file systems' limit.
- **Plain**: The report wording settings moved to the Expert block in Advanced.

### Fixed

- **Plain**: A note deleted by hand in a synced folder came back at the next sync because its card still existed.
- **Plain**: A card moved to another list left an orphaned note in the old folder and got a second note in the new one; the note now follows the card, or is left alone, never duplicated.

## [1.22.0] — 2026-09-30

### Added

- **Plain**: You can now start several operations at once (a sync, an audit, a note creation…): each one gets its own progress panel, stacked on screen, and starting one never cancels or hides another.
  **Technical**: `run()` no longer holds a single `syncing` lock. `ConcurrencyGate` (new setting `maxConcurrentOperations`, 1-10, default 3; 1 = one at a time, extra operations queue) limits parallelism; `ProgressPanel` cards live in a shared `.tvs-panel-stack` container instead of removing every other panel; outcome, background flag and titles are per operation (`execute()` returns it; auto-sync gets a proxy context whose `run()` marks its own operations).
- **Plain**: When several operations run together, each line of the shared log (sidebar) names the operation it comes from.
  **Technical**: optional `JournalEntry.source`, set by `withJournal` only while `gate.active > 1`; `renderLogRow` shows it.

### Changed

- **Plain**: Two operations that reach the same card or create the same note no longer step on each other: they take turns, and a card is never turned into a note twice.
  **Technical**: `OperationGuard` — `withKey("card:<id>")` around `syncNoteWithCard` (re-reads the note handle after waiting; skips with reason `changed by another operation` if it was renamed/removed) and `claim("create:<id>")` in `createNoteFromCard` (overload returning `null` when already claimed; claims reset when no operation is left). Passed to engines via `noteOptions().guard` / `ctx.guard`.
- **Plain**: Launching an operation that is already running (same title) is refused with a message instead of being silently dropped or duplicated.
  **Technical**: `pendingTitles` set replaces the global busy check.
- **Plain**: Saving the plugin data when several operations finish together can no longer mix up writes.
  **Technical**: `persist()` chains writes through `persistQueue` and snapshots state when the write starts.

## [1.21.0] — 2026-09-29

### Added

- **Plain**: Auto-sync can now sync a linked note by itself a few seconds after you stop editing it.
  **Technical**: New trigger `autoSyncOnNoteChange` (default off) with `autoSyncNoteChangeDelaySeconds` (2-600, default 10): per-note debounce on `vault.on("modify")`, scoped to `scope`/`excludedFolders`, linked notes only; edits during a sync or within 1.5 s after it are ignored as the sync's own writes. Reuses the new `noteCommands.syncNoteAt`.
- **Plain**: A quick Auto-sync switch in the sidebar (showing ON / OFF / PAUSED) and a "Toggle auto-sync" command.
  **Technical**: `SidebarView.renderAutoSyncRow`, `setAutoSyncEnabled`/`autoSyncState` on the plugin (optional on `CommandContext`), palette command `toggle-auto-sync`.
- **Plain**: Auto-sync pauses itself after several failures in a row instead of failing on every trigger, and simply waits while you're offline.
  **Technical**: `autoSyncPauseAfterFailures` (0-50, default 3, 0 = never); `decideAutoSync` gains `offline`/`paused` skip reasons; a successful manual sync or re-enabling resumes.
- **Plain**: Option to skip timer syncs while Obsidian is minimized or hidden.
  **Technical**: `autoSyncOnlyWhenVisible` (default off), `hidden` skip reason for interval ticks only.

### Changed

- **Plain**: Automatic syncs are now quiet by default: no progress panel and no success pop-up; errors still show, and everything is in the journal.
  **Technical**: `autoSyncShowPanel` (default off) — `run()` uses a silent reporter and suppresses the success notice for background runs; error notices are prefixed "Auto-sync:".

### Fixed

- **Plain**: Opening Obsidian no longer triggers an auto-sync half a minute later when the "at startup" trigger is off, and a manual sync now resets the auto-sync timer.
  **Technical**: The timer now counts from `lastSyncAt` (last successful full sync, manual or auto, not dry-run), persisted in data.json via `pluginData`, instead of an in-memory "last attempt" reset on every load.
- **Plain**: Auto-sync with no Trello key yet no longer shows a "set the key and token" pop-up on every trigger.
  **Technical**: `autoSyncAllowed` checks `hasCredentials` silently before `ready()` can notify.
- **Plain**: With both "mapped folders" and "whole vault" scopes on, notes in mapped folders are no longer synced twice per auto-sync (fewer Trello requests); a failed folder pass no longer chains into the vault pass.
  **Technical**: `syncAllLinked(..., { skipMappedFolders })` adds mapping folders to the excluded list for that pass.

## [1.20.0] — 2026-09-28

### Added

- **Plain**: The audit report can now be used one direction at a time: "Create notes from audit report (unchecked cards)" and "Create Trello cards from audit report (unchecked notes)", next to the existing both-ways button.
  **Technical**: `createFromAuditReport(ctx, direction)` with `AuditReportDirection = "both" | "notes" | "cards"`; new commands `create-notes-from-audit-report`, `create-cards-from-audit-report`. Existing settings `auditReportCreateNotes`/`auditReportCreateCards` still gate each side.
- **Plain**: Plain (non-forced) Pull and Push now exist for a mapped folder and for the whole vault, not only for the active note — a real conflict is reported instead of overwritten.
  **Technical**: `syncOneMapping(ctx, direction?)` / `syncAllLinked(ctx, direction?)` pass the direction to `folderOptions`/`noteOptions` without `bypassConflict`; new commands `pull-folder`, `push-folder`, `pull-vault`, `push-vault`.
- **Plain**: New "Open link audit report" button opens the report note directly.
  **Technical**: `openLinkReport` in `src/commands/auditCommands.ts`, command `open-link-audit-report`.
- **Plain**: Searching the settings now shows which tab each result lives in, with a link that jumps straight to that tab.
  **Technical**: `.tvs-settings__search-jump` button per section in `SettingsTab.renderAllSections`, visible only while searching; click clears the search, sets `activeTab`, re-renders and scrolls to the section.
- **Plain**: Three limits that were fixed in the code are now settings: journal lines kept (Advanced, default 60), note name max length (Advanced, default 120), and the sync-history "runs kept" setting now accepts up to 1000 instead of 200.
  **Technical**: New settings `logMaxRows` (10-2000) and `noteNameMaxLength` (20-200) replace `MAX_LOG_ROWS`/`MAX_BASENAME_LENGTH` at runtime; `maxNameLength` threaded through `NoteSyncOptions`, `decideSync`, `planFolderMatch`, `createNoteFromCard`; `HISTORY_MAX_RUNS_CEILING` 200 → 1000.

### Changed

- **Plain**: The sidebar's long "Vault" group is split into Vault, Create, Audit and History.
  **Technical**: `CommandSection` gains `"Create" | "Audit" | "History"`; creation/audit/history commands reassigned in `registry.ts`.

## [1.19.0] — 2026-09-25

### Added

- **Plain**: A new "Create from audit report (unchecked items)" button turns what is still unchecked in the link report into notes (for unlinked Trello cards) and Trello cards (for unlinked notes), for the whole report or just one list or folder, after a confirmation showing the counts.
  **Technical**: New command `create-from-audit-report` (`src/commands/auditReportCreateCommand.ts`, sidebar + palette) parses the report with the pure `src/core/auditReportSelection.ts`, re-checks every item against the live board and vault (stale items logged as `skip`), then chains `batchCreateNotesFromCardsAction` and `batchCreateCardsFromNotesAction`; a cancelled notes batch stops the chain. Broken-link notes are excluded. New settings (Creation tab): `auditReportCreateNotes`, `auditReportCreateCards`, `auditReportApplyCreationScopes` (all default `true`).
- **Plain**: The note and card pickers now offer "Select several…" to create for a hand-picked subset, and "create for ALL" asks for confirmation first.
  **Technical**: New generic `src/ui/MultiSelectPickerModal.ts` wired into `OrphanCardPickerModal`/`PhantomNotePickerModal`; confirmation gated by new setting `confirmBatchCreate` (default `true`).
- **Plain**: Batch-created notes and cards now appear in sync history, so you can undo them like any other run.
  **Technical**: Batch actions run inside `withHistoryRecording`; new `trello-card-create` sync-action kind, undone by archiving the card (never deleting it).
- **Plain**: Every sidebar button now has a one-line tooltip explaining what it does, and the sidebar shows a badge with the number of conflicts from the last run.
  **Technical**: `CommandDescriptor.description` and explicit `tone` in `src/commands/registry.ts` (replaces id-guessing `getActionTone`); conflict badge fed by `setLastRunConflicts` from `syncCommands.ts`, gated by new setting `showConflictIndicator` (default `true`, in-memory only).

### Changed

- **Plain**: Settings are easier to understand: orphan/phantom/unlinked are defined, the order in which a destination is chosen is spelled out, ranges and defaults are shown, empty fields say what they mean, and risky options point to sync history for undo.
  **Technical**: Clarity pass on `src/settings/SettingsTab.ts`; card/note creation sections moved from "Mappings" to a new "Creation" tab; Attachments split into links / download / cover sub-headings with dependent settings hidden when their parent toggle is off; settings search also matches changelog content.
- **Plain**: "Force pull" and "Force push" on the active note now really override a conflict instead of behaving like a normal pull/push.
  **Technical**: New `bypassConflict` option on `NoteSyncOptions`, set only by `forceSyncCommands.ts`, still behind `confirmForceSync`.
- **Plain**: The progress panel stays open when a run had errors, so you don't miss them.
  **Technical**: Pure `src/core/panelAutoClose.ts::shouldAutoClosePanel`, gated by new setting `keepPanelOpenOnError` (default `true`).
- **Plain**: Modals now start with a sensible button focused (Cancel on destructive confirmations).
  **Technical**: `renderConfirmActions` accepts `focus: "primary" | "cancel"`, used by `ConfirmModal`, `SyncActionPickerModal`, `FolderPickerModal`, `ConflictModal`.

### Fixed

- **Plain**: Creating a single note from a Trello card now respects dry-run mode instead of creating the note anyway.
  **Technical**: `createInFolder` (`src/commands/createNoteCommand.ts`) checks dry-run before writing.
- **Plain**: In dry-run, every line of the log is now clearly marked "[dry-run]".
  **Technical**: Single prefix point in `main.ts::withJournal` via `core/journal.ts::prefixDryRunMessage`.
- **Plain**: "Clear display" in the sidebar journal now really clears it — entries no longer come back on the next refresh.
  **Technical**: New `CommandContext.clearJournal()` empties and persists the journal.
- **Plain**: Typing a folder that doesn't exist in the folder picker now shows an error instead of silently doing nothing.
  **Technical**: Inline `.tvs-confirm__error` message in `src/ui/FolderPickerModal.ts`.
- **Plain**: The "Create cards from phantom notes" sidebar button is no longer grey.
  **Technical**: Explicit `tone` per registry entry.
- **Plain**: The link report now lists the same cards and notes as the creation pickers, so the counts match.
  **Technical**: Report applies `filterOrphanCardsByScope` / phantom scope when `auditReportApplyCreationScopes` is on.

## [1.18.1] — 2026-09-23

### Added

- **Plain**: You can now create notes for all unlinked Trello cards at once from the "Create note from a Trello card" picker, routing mapped cards to their configured folders and asking only once for any remaining cards.
  **Technical**: New `batchCreateNotesFromCardsAction` (`src/commands/createNoteCommand.ts`) creates notes for all orphan cards in sequence with progress reporting, cancellation via `AbortSignal`, per-card error tolerance, template caching (missing link key warning logged at most once per template), and dry-run safety. Added `OrphanCardPickerModal` (`src/ui/OrphanCardPickerModal.ts`) offering an initial `ALL` action when `orphanCardBatchCreate` is enabled and candidate count > 1. Added `filterOrphanCardsByScope` (`src/core/orphanCardDestination.ts`) and two new settings: `orphanCardBatchCreate` (toggle "create all" proposal, default `true`) and `orphanCardScope` (`all` or `mapped-lists-only`, default `all`) under `SettingsTab.ts` ("Note creation from a card").

## [1.18.0] — 2026-09-23

### Added

- **Plain**: You can now turn a note into a Trello card directly, without going through a folder mapping — either the note you're currently editing, or a whole batch of unlinked notes at once picked from a list, sent to a Trello list you choose.
  **Technical**: New command `create-card-from-active-note` (`src/commands/createCardCommand.ts`, `src/features/createCardFromNote.ts`) creates a card from the active note and writes back its `trello_board_card_id`. New bulk command scans the vault for phantom/unlinked notes and opens `PhantomNotePickerModal` (pick one note or "Create for ALL"), then `ListPickerModal` to choose the destination list when none is configured. New settings: `phantomCardListId` (default destination list, `src/core/phantomCardDestination.ts` resolves it by id or by name against the board), `phantomNotePreferFolderMapping` (use a note's mapped folder list instead when it has one), and `phantomNoteScope` (which notes count as candidates). The checklist section is excluded from the card description the same way an existing synced note's is.

### Changed

- **Plain**: Ribbon icon settings have moved into General & Scope, grouped by section with headings, and each icon can now have its own color instead of all sharing the theme's default.
  **Technical**: `renderRibbon` (`SettingsTab.ts`) groups `COMMANDS` by `section` under heading rows and adds a color picker + reset button per command, backed by the new `ribbonIconColors: Record<string, string>` setting. `open-sidebar` is no longer hardcoded into `main.ts`'s ribbon — it lives in `COMMANDS`/`ribbonCommandIds` like every other command, so unchecking it removes it like any other icon.
- **Plain**: The plugin's side panel now shows up the moment Obsidian finishes loading, instead of staying blank until you switch to another tab and back.
  **Technical**: `registerView` moved to the top of `onload()` (was previously registered later, after `data.json` had already loaded). `ensureSidebarViewsLoaded()` wakes any deferred sidebar leaf on `workspace.onLayoutReady`, and an `active-leaf-change` listener catches leaves that were still deferred at that point.

### Fixed

- **Plain**: Unchecking a ribbon icon in settings now makes it disappear immediately — previously it stayed visible and clickable until you fully restarted Obsidian, even though the setting itself had correctly saved.
  **Technical**: `rebuildRibbon()` (`main.ts`) was only calling `el.remove()` on the DOM node returned by `addRibbonIcon`. Since a recent Obsidian version, `app.workspace.leftRibbon` keeps its own persistent registry of every ribbon item ever added (keyed `"pluginId:title"`, with a `hidden` flag — this is what backs the built-in right-click "hide icon" menu) and silently re-inserts an item that's still registered and not marked hidden on the next ribbon render pass, undoing the plain DOM removal. `rebuildRibbon()` now also calls the internal `leftRibbon.removeRibbonAction(...)` before rebuilding, wrapped in a defensive `try/catch` since it isn't part of the public Plugin API. See `CONTEXT.md` §8ter for the full investigation.

## [1.17.2] — 2026-09-17

### Fixed

- **Plain**: Re-cut the release with the plugin files properly attached — the previous release page (1.17.1) went out without them due to a packaging slip, which the Obsidian community validator caught.
  **Technical**: No source change from 1.17.1. Version-only bump so `manifest.json` matches a fresh GitHub release tag with `main.js`/`manifest.json`/`styles.css` attached via the same `gh release create` command (per `CONTEXT.md` §6.5) rather than a later `gh release upload`.

## [1.17.1] — 2026-09-17

### Fixed

- **Plain**: Fixed more findings from the Obsidian community validator on the new Changelog tab — a raw HTML heading is now a proper settings heading, and the changelog content is now built as real page elements instead of injected as a block of HTML text. Also patched a packaging gap where 1.17.0 was missing from the plugin's own version-compatibility table.
  **Technical**: `renderChangelog`'s `h3` (`SettingsTab.ts`) replaced with `new Setting(info).setName(...).setHeading()`. Added `renderSafeHtml()` (parses the already-escaped, whitelisted-tag HTML from `changelog.ts` via `DOMParser` and appends the resulting nodes) and used it in place of the two direct `.innerHTML` assignments in `renderChangelogView`, satisfying `no-innerHTML`/`no-outerHTML` without changing what renders — `parseRawChangelogMarkdown`/`buildChangelogVersionCard` already escape all raw text before emitting their fixed tag set. Added the missing `"1.17.0"` entry to `versions.json` alongside `"1.17.1"`. Left the `global` timer-host fallback (`asyncUtil.ts`, `client.ts`) and `display()` deprecation as-is — both are documented, deliberate trade-offs (see 1.16.7 changelog and `minAppVersion: 1.7.2` support) rather than unaddressed findings.

## [1.17.0] — 2026-09-17

### Added

- **Plain**: You can now read and search the full version history directly inside the plugin's settings via a brand new Changelog tab, with instant filtering between plain-English and technical descriptions, category badges, and a refresh button to pull the latest notes live from Git.
  **Technical**: Ported the Keep-a-Changelog parsing and display engine modeled after `top-des-tops`. Added `src/core/changelog.ts` with line-anchored voice block isolation (`parseChangelogVoiceBlocks`), safe markdown-to-HTML parser preventing inline code underscore mangling (`renderChangelogMarkdown`), and multi-criteria reactive filtering (`filterAndGroupChangelog`). In `SettingsTab.ts`, added the "Changelog" tab with live GitHub fetching via `requestUrl`, bundled offline fallback (`src/core/bundledChangelog.ts` synced via `scripts/sync-changelog.mjs`), interactive category chips (`Added`, `Changed`, `Fixed`, `Removed`, `Security`), view mode segmented control (`All`, `Plain`, `Technical`), sort toggle, version range selectors, and styled timeline cards under `.tvs-cl-*` in `styles.css`.

## [1.16.8] — 2026-09-16

### Added

- **Plain**: "Linked cards" (the wikilinks a card-link attachment resolves to) now has its own on/off switch, separate from "Sync attachments" — you can keep plain attachment urls syncing while turning off the linked-card wikilinks, or the other way isn't needed since it's the same list either way.
  **Technical**: New `syncLinkedCards: boolean` setting (default `true`, matching the previous un-toggleable behavior — `DEFAULT_SYNC_LINKED_CARDS`, `core/attachmentRef.ts`). `convergeAttachments` (`features/syncNote.ts`) now takes it as a parameter and skips reading/writing the linked-cards key when off, without touching plain attachment urls or costing an extra Trello request (both lists come from the same already-fetched attachment array). Toggle added to `SettingsTab.ts` right below "Sync attachments". This closes a gap against the project's own "every behavior ships with a setting" rule — the wikilink resolution had none until now.

## [1.16.7] — 2026-09-16

### Fixed

- **Plain**: A card's cover image was silently never reaching the note's frontmatter, no matter which sync settings you had on or off — this is now fixed, so the cover shows up as soon as "Sync card cover" is enabled.
  **Technical**: Trello's API was silently dropping `cover.scaled` (the image renditions `coverImageUrl()` reads) whenever the card request's `fields` parameter named an explicit whitelist instead of `all` — confirmed against the live API, see `audits/AUDIT_cover-scaled-fields.md`. `CARD_FIELDS` (`src/trello/client.ts`) now requests `fields=all` on `getCard`/`getBoardCards`/`getListCards`. `trello_attachments` was independently confirmed to never leak when `syncAttachments` is off (`convergeAttachments` stays gated on it, `syncNote.ts`).
- **Plain**: Fixed two more findings from the Obsidian community validator — a redundant type check and an unnecessary style override, neither changing how the plugin behaves.
  **Technical**: Removed the unnecessary `as unknown as Window` type assertion in the timer-host fallback (`asyncUtil.ts`, `client.ts`) — the receiver's declared type already accepts `global` directly. Removed the redundant `!important` on `.tvs-sidebar__search-clear.is-hidden` in `styles.css`, where the compound class selector already outranks the base rule's specificity in the same stylesheet.

## [1.16.6] — 2026-09-16

### Fixed

- **Plain**: Fixed community validator and linter findings across settings search filtering and timer hosts.
  **Technical**: Replaced direct `.style.display` assignments in `SettingsTab.ts` with the standard `.is-hidden` CSS class satisfying `obsidianmd/no-static-styles-assignment`, eliminated `globalThis` identifiers in `asyncUtil.ts` and `client.ts` for pop-out-safe timer resolution across Obsidian and Vitest, and removed deprecated `setDynamicTooltip()` on the similarity slider.

## [1.16.5] — 2026-09-16

### Changed

- **Plain**: The sidebar view opened via "Open Trello Vault Sync" has been completely redesigned into a compact, practical command center featuring real-time search, category filtering tabs, quick dry-run toggle at the top, semantic action cards, and a manageable activity journal.
  **Technical**: `SidebarView.ts` replaces the vertical full-setting rows with a modern layout: header with quick settings shortcut and refresh button, status badges (connection and mappings count), top-level Dry-run toggle with real-time `SIMULATION`/`LIVE` mode badge, search input with instant matching and dynamic results counter (`Found N actions`), category pills (`All`, `Active note`, `Folders`, `Vault`) with count badges, compact accessible action cards with semantic tone icons (`sync`, `pull`, `push`, `link`, `audit`, `history`) supporting click and keyboard (Enter/Space) activation, and an activity journal with count badge and display-clear button. `styles.css` adds scoped styles under `.tvs-sidebar*`. All 24 commands from the registry are preserved and verified by an independent regression monitor agent and automated unit tests (`tests/sidebarView.test.ts`).

## [1.16.4] — 2026-09-16

### Added

- **Plain**: A new "Auto-create report notes" setting (on by default) makes the audit commands create their report note the first time, instead of blocking with a "Report note not found" error.
  **Technical**: `types.ts` adds `autoCreateReportNote: boolean` (default `true`); `requireReportNote` (`features/auditShared.ts`) is now async and calls `vault.create(reportPath, "")` when the note is missing and the flag is on; `auditChanges`/`auditLinks`/`auditLocations` await it and forward `options.autoCreateReportNote`; `main.ts` passes `settings.autoCreateReportNote` into `AuditOptions`; `SettingsTab.ts` adds the toggle and drops the "It must already exist" wording from the three report-path descriptions.
- **Plain**: You can now choose to replace the remote Trello image URL for a card's cover with a local link to the downloaded image file in your vault (either as a vault path or an Obsidian wikilink like `[[Attachments/cover.jpg]]`).
  **Technical**: `types.ts` adds `preferLocalCover: boolean` (default `false`) and `coverLocalFormat: "vault-path" | "wikilink"` (default `"vault-path"`); `syncNote.ts` runs `convergeAttachmentDownloads` before `convergeCover`, caches attachments on `card.attachments`, and checks for the downloaded file on disk (`vault.binarySize`), writing `planned.path` or `formatWikilink(planned.path)` when present, with automatic fallback to `coverImageUrl(card.cover)` when absent; `SettingsTab.ts` exposes "Prefer local cover" and "Local cover format" in the Sync Rules tab under "Attachments"; `main.ts` threads both options into `noteOptions()`.

### Changed

- **Plain**: The settings tab is now organized into five clean categories (General & Scope, Sync Rules, Mappings, Automation & History, Advanced) with instant global search, compact mapping cards with collapsible override options, state summary badges, and an eye toggle to show or hide the API token.
  **Technical**: `SettingsTab.ts` introduces tabbed navigation (`SETTINGS_TABS`), instant live CSS search filtering (`updateVisibility`) preserving input focus without DOM rebuilding, mapping card layout with collapsible `<details>` for per-mapping create/delete overrides and status badges, token visibility toggle, and connection/mapping/auto-sync status badges without passive network calls. `styles.css` adds scoped styles for tabs, badges, mapping cards, and search feedback. All 48 settings, suggesters, and imperative `display()` compatibility are 100% preserved and verified by an independent regression monitor agent.

## [1.16.3] — 2026-09-16

### Fixed

- **Plain**: A checklist section left over from a time when "Sync checklists" was turned on no longer leaks into the card's description on Trello, or gets wiped out, once you turn that setting back off.
  **Technical**: `syncNoteWithCard` (`features/syncNote.ts`) now always passes `checklistHeading` to `extractBody`/`replaceBody`, decoupling "split off the checklist section" from the `syncChecklists` toggle — only the active reconciliation against Trello's own checklists stays gated by the setting.
- **Plain**: If your note's own text happens to contain a line matching the checklist heading (e.g. `## Checklist`) before the real checklist section, the plugin no longer mistakes that line for the start of the checklist and overwrites everything after it.
  **Technical**: `splitChecklistSection` (`core/noteBody.ts`) now matches the LAST line equal to `heading`, not the first, consistent with the documented invariant that the checklist section is always the last thing in a note's body.
- **Plain**: Cancelling a running sync while attachments are downloading now stops immediately instead of finishing the whole batch first.
  **Technical**: `downloadAttachments` (`features/attachmentDownload.ts`) now checks `signal?.aborted` at the top of its loop, matching the pattern already used by `convergeChecklists`/`convergeAttachments`/etc. `convergeAttachmentDownloads` (`features/syncNote.ts`) also now actually forwards its `signal` to `downloadAttachments` — it was never wired through before, so the new guard would otherwise have had no effect.

Bugs found and confirmed by re-reading the code against an external review (Grok) supplied by the user; three other claims from that review were checked and declined — see `plans/PLAN_2026-09-16_fix-grok-review-findings.md` (gitignored) for the full diagnostic and the reasoning for each.

## [1.16.2] — 2026-09-15

### Fixed

- **Plain**: Creating a note manually from a Trello card now warns you the same way a folder sync already does, if your template doesn't link the note back to its card — instead of silently creating an orphaned note.
  **Technical**: `createInFolder` (`commands/createNoteCommand.ts`, now exported for testing) calls `templateMissingCardRefKey` (`core/template.ts`) before `createNoteFromCard` and logs a `"warn"` via the run reporter — the same guard already wired in `syncFolder.ts`, previously missing from the manual "Create note from a Trello card" command.

### Changed

- **Plain**: The cover-image settings ("Sync card cover", "Cover key") now live under "Attachments" instead of their own separate section, since downloading the cover is really just a special case of attachment handling.
  **Technical**: `SettingsTab.ts` removes the standalone `renderCover` method and its call in `display()`; its two `Setting` blocks move into `renderAttachments`, and the section description is updated to mention the cover. No settings added or renamed, no behavior change.

## [1.16.1] — 2026-09-15

### Added

- **Plain**: You can now restrict "Download attachments" to just the card's cover image, instead of every uploaded attachment — handy when you only want the banner locally and don't need every file offline.
  **Technical**: `types.ts` adds `attachmentsDownloadScope: "all" | "cover-only"` (default `"all"`); `SettingsTab.ts` adds an "Attachment download scope" dropdown under "Attachments"; `convergeAttachmentDownloads` (`features/syncNote.ts`) filters the attachment list to the one matching `card.cover?.idAttachment` in `"cover-only"` mode, and skips the `getCardAttachments` request entirely when the card has no image cover.

## [1.16.0] — 2026-09-15

### Fixed

- **Plain**: "Download attachments" now actually downloads the file. Until now, every download silently failed — Trello rejected the way the plugin was authenticating the request — so only the link ever showed up, with nothing telling you why.
  **Technical**: Trello's card-attachment download endpoint (`.../attachments/.../download/...`) rejects `key`/`token` in the query string (confirmed 401 against the live API) — `TrelloClient.authenticatedAttachmentUrl` (removed) used exactly that. `obsidianDownloadBinary` (`obsidian/transport.ts`) now accepts an optional `headers` param forwarded to `requestUrl`; `main.ts::noteOptions()` builds an `Authorization: OAuth oauth_consumer_key="...", oauth_token="..."` header from settings and passes it through `fetchBinary`. `AttachmentDownloadDeps`/`downloadAttachments()` (`features/attachmentDownload.ts`) drop the now-unnecessary `authenticatedUrl` step — the attachment's own url is fetched unmodified. Root cause and reproduction documented in `audits/AUDIT_attachment-download.md`.

## [1.15.6] — 2026-09-15

### Added

- **Plain**: You can now choose a separate note for each type of audit report: one for link audits, one for location comparisons, and one for the change log.
  **Technical**: `types.ts` adds `linkAuditReportPath`, `locationAuditReportPath`, and `changesReportPath` to `TrelloVaultSyncSettings` with backward-compatible fallback to `reportPath`; `SettingsTab.ts` renders dedicated settings with `VaultPathSuggest` autocompletion in "Audit output"; `auditCommands.ts` and `main.ts` pass the audit kind to select the respective target note.
- **Plain**: New toggles allow you to choose exactly what syncs: you can turn note body/description sync off to protect your text from overwrites while still syncing metadata, and toggle due dates or labels sync independently.
  **Technical**: `types.ts` adds `syncDescription`, `syncDue`, and `syncLabels` boolean toggles (default `true`); `decideSync` (`core/syncDecision.ts`) and `syncNoteWithCard` (`features/syncNote.ts`) honor each toggle on both pull and push operations; `SettingsTab.ts` exposes "Sync descriptions" and "Sync due dates" in "Arbitration & safety" and "Sync labels" in "Labels".
- **Plain**: A global default note template can now be set as a fallback for any new note created from a card whose list has no specific template.
  **Technical**: `types.ts` adds `defaultTemplateName` (default `""`); `SettingsTab.ts` adds "Default note template" with `VaultPathSuggest` under "Note creation from a card"; `createNoteCommand.ts` and `syncFolder.ts` resolve `mapping?.templateName || defaultTemplateName`.

### Changed

- **Plain**: The settings section for orphan cards has been renamed to "Note creation from a card" to clarify where fallback settings for new notes are configured.
  **Technical**: `SettingsTab.ts` updates the heading and description of `renderOrphanCards` to reflect fallback destination folder and fallback note template options.

## [1.15.5] — 2026-09-14

### Changed

- **Plain**: "Compare locations" no longer judges where a note lives — it just
  shows the table of which list each linked note's card sits in, like the
  vault's original script used to. The "misplaced" count and its warnings are
  gone (they were wrong almost every time a folder wasn't named exactly like
  its list).
  **Technical**: `auditLocations.ts` drops the `slug`-based folder/list name
  comparison, the `misplaced` counter and its `reporter.log("warn", …)`;
  `LocationAuditResult` only exposes `rows`/`markdown`. `misplaced` removed
  from `countSeverity.ts`'s `PROBLEM_KEYS` and `ProgressPanel.ts`'s labels;
  the summary line is now `"N note(s) compared"`.
- **Plain**: Clicking anywhere on a command's row in the side panel now runs
  it — not just the small icon on the right. Works with the keyboard too
  (Tab to the row, Enter or Space to run it).
  **Technical**: `SidebarView.ts` moves the click handler from the button to
  `setting.settingEl` (`role="button"`, `tabindex="0"`, `keydown` on
  Enter/Space); the icon button keeps `tabindex="-1"` so a row is one tab
  stop, not two. New `.tvs-sidebar__command` styles in `styles.css` (hover,
  focus-visible).

### Fixed

- **Plain**: Cancelling an undo while it's checking a card's current state no
  longer claims the card "no longer exists" — it now says the check was
  cancelled, which is what actually happened.
  **Technical**: `CurrentTrelloState` (`core/syncHistory.ts`) gains a
  `{ kind: "cancelled" }` variant, distinct from `null` ("card no longer
  exists"); `planTrelloUndo` reports `"cancelled"` for it.
  `rollback.ts`'s `cachedFetch` takes the abort signal and logs "cancelled"
  instead of a fetch-failure message when the signal fired; `applyUndo` skips
  a Trello read outright when the signal is already aborted.
- **Plain**: Cancelling a folder or vault sync no longer prints a scary red
  warning in the console for the card it interrupted — a deliberate
  cancellation isn't an error.
  **Technical**: the `catch` blocks in `syncNote.ts`'s `convergeAttachments`,
  `convergeChecklists`, `convergeMembers`, `convergeCustomFields` and
  `convergeAttachmentDownloads` now go through a shared `warnUnlessAborted`
  helper that skips `console.warn` when `signal?.aborted` is true.

## [1.15.4] — 2026-09-14

### Changed

- **Plain**: Syncing a folder or the vault is fast again: attachments and
  checklists now arrive with the cards instead of one extra trip to Trello per
  note. A new switch lets you go back to the old way on very heavy boards.
  **Technical**: `TrelloClient.getCard`/`getListCards`/`getBoardCards` accept
  `CardIncludes` (`attachments=true`, `checklists=all`, same field lists as the
  per-card endpoints, `pos` added to checklists/items). `cardIncludesFor`
  (`features/syncNote.ts`) decides what to embed; `convergeAttachments`,
  `convergeChecklists` and attachment downloads use `card.attachments`/
  `card.checklists` and fall back to their own request when absent. New setting
  `fetchCardDetailsWithCards` (default on, "Advanced"). Stable-state folder sync
  of N notes: 2N+3 requests → 3.
- **Plain**: A sync no longer re-reads every note from disk after each step.
  **Technical**: each `converge*` step in `syncNoteWithCard` returns whether it
  wrote; the note is re-read only before the checklist rewrite or the pull
  branch, and only after a real write (8 reads per note → 1 in stable state).
- **Plain**: The plugin's data file is saved once per sync instead of twice.
  **Technical**: `recordSyncRun` (`main.ts`) only updates history in memory; the
  command's `finish` persists `data.json` once.
### Fixed

- **Plain**: Checklist items keep Trello's order whichever way they were fetched.
  **Technical**: `orderedChecklists` sorts checklists and items by `pos`.
## [1.15.3] — 2026-09-14

### Added

- **Plain**: A new switch lets you keep undo inside your vault only — when it is
  off, undo never touches your Trello cards.
  **Technical**: `historyRevertTrelloWrites` (default on, "Sync history"
  section). Off: the three undo commands build no Trello client and
  `features/rollback.ts` reports Trello actions as "disabled in settings".
- **Plain**: Undo now asks for confirmation first, like force sync already did.
  You can turn the question off.
  **Technical**: `confirmUndo` (default on) gates "Undo last sync run" and "Undo
  last sync for the active note" through `ConfirmModal`; the picker command is not
  gated, its "Undo selected" button already confirms. The gate is the new shared
  `confirmIfEnabled` (`commands/confirmAction.ts`), also used by force sync.
- **Plain**: You can now set the longest wait between two retries when Trello is
  slow or busy.
  **Technical**: `maxBackoffDelayMs` (default 30000 ms, ceiling 300000,
  "Advanced" section), passed from `main.ts` to `TrelloClient`, which already
  supported it but never received it.
### Changed

- **Plain**: The README now matches the plugin as it is today: installed from the
  community store, every command listed, every settings section described, and
  one plain sentence on why the plugin lists all the notes in your vault.
  **Technical**: `README.md` resynchronised with `commands/registry.ts` (24
  commands) and `SettingsTab.ts` sections; stale claims fixed (manual-install
  badge, "one request per run", "checks the whole board before deleting").
## [1.15.2] — 2026-09-14

### Added

- **Plain**: You can now undo any recorded sync, not just the last one, and pick
  exactly which of its changes to undo. Everything you leave unchecked stays in
  history, still undoable later.
  **Technical**: new command `undo-sync-run-picked` ("Undo a sync run (pick what
  to undo)", `commands/registry.ts`, so it shows in the palette and the sidebar):
  `SyncRunPickerModal` (fuzzy pick of a run) then `SyncActionPickerModal` (one
  toggle per action, labelled by the pure `describeSyncAction`, never showing
  content). Nothing checked → nothing undone, and the notice says so.

### Changed

- **Plain**: "Show sync history" now tells you how to undo an older run or part
  of one.
  **Technical**: one extra log line in `showSyncHistory` pointing to the new command.
- **Plain**: No visible change to "Undo last sync run" or "Undo last sync for the
  active note" — they now share the same engine as the new command.
  **Technical**: `features/rollback.ts` has a single `undoSelectedActions`;
  `undoRun`/`undoRunForNote` are thin calls to it. History is rebuilt by the pure
  `replaceRunAt` (`core/syncHistory.ts`) instead of two hand-written
  `slice(0, -1)` in `historyCommands.ts`, so a run in the middle of history can
  be replaced or removed.
## [1.15.1] — 2026-09-14

### Added

- **Plain**: Undo now puts your Trello cards back too, not just your notes.
  If a sync overwrote a card's description, title, due date or labels, or ticked
  a checklist item, "Undo last sync run" reverses that on Trello as well.
  **Technical**: sync history gained two action kinds, `trello-card` and
  `trello-checkitem` (`core/syncHistory.ts`), each recording the card fields as
  they were before the push and as the push left them. `syncNote.ts` emits them
  through a new optional `onTrelloWrite` in `NoteSyncOptions` — the same
  "optional capability bundled into options" shape `fetchBinary` already used —
  at its three and only three write sites. `features/rollback.ts` replays them
  through `TrelloClient`.
- **Plain**: Undo never overwrites a card someone else edited in the meantime.
  It checks each field one by one: the ones still holding what the sync wrote
  are put back, the ones changed since are left alone and reported as skipped.
  **Technical**: `planTrelloUndo` (`core/syncHistory.ts`) is a pure decision
  function mirroring `planActionUndo`'s contract, comparing field by field
  against the card's current remote state. `rollback.ts` reads that state back
  before reverting, caching it so a card is fetched at most once per undo and
  re-read after it is changed.

### Changed

- **Plain**: The message after an undo now tells you what was put back in your
  vault and what was put back on Trello, separately.
  **Technical**: `UndoStats` gained `revertedRemote`; `historyCommands.ts`
  renders "N reverted in the vault, N on Trello, N skipped." and keeps the
  shorter wording for a vault-only undo.
- **Plain**: The sync-history setting now says plainly that it covers Trello
  too, and that cancelling a sync cannot recall a request already sent —
  but undo can put it back.
  **Technical**: description of the "Sync history" toggle in `SettingsTab.ts`.

### Fixed

- **Plain**: A card that cannot be read back — deleted, or a network failure —
  no longer aborts the whole undo. It is reported and skipped, and the rest of
  the undo carries on.
  **Technical**: the remote read in `rollback.ts` is caught narrowly, logged at
  "skip" level with the error message, and treated as "state unknown".

## [1.15.0] — 2026-09-14

### Added

- **Plain**: The Cancel button now appears on almost every command instead of
  only the folder- and vault-wide ones. Syncing a single note, linking a note to
  a card, resolving a conflict, creating a note from a card and undoing a sync
  can all be stopped while they run.
  **Technical**: `cancellable: false` removed from `noteCommands.syncActive`,
  `linkActive`, `linkActivePick`, `resolveConflict`,
  `createNoteCommand.createNoteFromOrphanCard`, `historyCommands.undoLastSyncRun`
  and `undoLastSyncForActiveNote`. It survives on exactly two bodies that do no
  network call and run no unbounded loop (`createInFolder`, `showSyncHistory`),
  each with an inline justification.

### Fixed

- **Plain**: Cancelling a sync now actually stops it in the middle of a note.
  Before, once a note's turn started, all of its Trello requests went out anyway
  — the sync could only be stopped between two notes.
  **Technical**: `syncNote`/`syncNoteWithCard` (`features/syncNote.ts`) gained an
  optional trailing `signal?: AbortSignal`, forwarded to all nine `TrelloClient`
  calls and to `fetchBinary`, with an abort guard before every Trello and vault
  write. `syncFolder`/`syncVault` now pass their own `signal` into the per-note
  call.
- **Plain**: Cancelling a link audit or a location audit during its first, slowest
  step (loading the whole board) now works.
  **Technical**: `fetchBoardIndex` (`features/boardIndex.ts`) takes a `signal` and
  forwards it to `getBoardLists`/`getBoardCards`; `auditLinks` and `auditLocations`
  pass theirs.
- **Plain**: Undoing a sync can be interrupted, and whatever it did not get to
  stays in the history so you can finish undoing it later.
  **Technical**: `undoRun`/`undoRunForNote` (`features/rollback.ts`) take a
  `signal`, checked at the top of each iteration only — an action is never
  interrupted mid-write. `undoRun` now returns `{ stats, remainingRun }` like
  `undoRunForNote`; `historyCommands.undoLastSyncRun` keeps the run in history
  while `remainingRun.actions` is non-empty.
- **Plain**: A cancelled note sync no longer reports "Not linked to a Trello card".
  **Technical**: `syncNote` returns `direction: "skip"` with `reason: "aborted"`
  on an aborted signal, not `"unlinked"` — the command layer turns `"unlinked"`
  into a user-facing warning.

### Changed

- **Plain**: No visible change — an internal comment that explained a rule was
  saying something that stopped being true a few versions ago.
  **Technical**: the doc comment on `main.ts::run` justified `cancellable: false`
  with "single-note commands — one HTTP call". A single-note sync has issued up
  to eight Trello requests since v1.13; the comment now states the real rule
  (Cancel shown by default, hidden only where nothing can be stopped).

## [1.14.1] — 2026-09-14

### Fixed

- **Plain**: In the settings, each mapping's "create missing notes" / "delete
  phantom notes" dropdown says what the global setting is currently set to.
  That text used to stay wrong until you closed and reopened the settings tab;
  it now updates the moment you flip the global switch.
  **Technical**: the `allowCreate`/`allowDelete` toggle handlers in
  `SettingsTab.ts` now call `this.display()` after saving, the same rebuild
  pattern already used by the mapping add/remove buttons (scroll position is
  preserved by `display()`).

### Changed

- **Plain**: No visible change — internal tidy-up of the settings code.
  **Technical**: the two near-identical per-mapping override dropdown blocks in
  `SettingsTab.ts` are now built by one shared private helper
  (`renderMappingOverride`), removing the duplication flagged by the v1.14.0
  code review.
- **Plain**: Checked that every piece of text the plugin shows is in English.
  **Technical**: full non-English audit of `src/` (accented-character sweep plus
  a French-without-accent word sweep, per CONTEXT.md §9) — zero findings, no
  code change needed.

## [1.14.0] — 2026-09-14

### Added

- **Plain**: Each folder ↔ list mapping can now override the global "create
  missing notes" / "delete phantom notes" rules with its own "always" or
  "never" — leave it on "inherit" to keep following the global setting. Useful
  when one mapping should behave differently from the rest (e.g. never delete
  notes for an archive-only board, but do for everything else).
  **Technical**: `src/core/mappingOverride.ts` (`MappingOverride`
  "inherit"/"on"/"off", `resolveOverride`, `safeOverrideMode` for legacy
  `data.json` payloads). `FolderMapping` gained `allowCreateOverride`/
  `allowDeleteOverride`; `syncFolder.ts` resolves the effective
  create/delete flags per mapping before planning. Two new dropdowns per
  mapping row in `SettingsTab.ts`.
- **Plain**: New optional safety net, off by default — when a card is no
  longer in its mapped list (moved elsewhere on the board, or archived), you
  can now choose to keep its note instead of deleting it, regardless of why
  the card left the list.
  **Technical**: `protectMovedOrArchivedCards` setting (default `false`).
  When on and deletion is allowed, `syncFolder.ts` fetches all board cards
  once (`getBoardCards(..., "all")`) and skips deleting any phantom note
  whose card id is still found anywhere on the board, logging "moved
  elsewhere" or "archived (kept)" accordingly. When off, a phantom note is
  deleted as soon as its card isn't in the mapped list, with no further
  check — this replaces the previous unconditional "check the whole board"
  behavior with an explicit, user-controlled choice (see `CONTEXT.md` §9,
  revised 2026-09-14).

## [1.13.1] — 2026-09-12

### Changed

- **Plain**: Auto-sync's trigger and scope are no longer an either/or — pick
  any combination of "on a timer", "when Obsidian regains focus", and now
  also "at startup"; and any combination of "every mapped folder" and "the
  whole vault" (mapped folders run first, since that's the one that can
  create a note).
  **Technical**: `autoSyncTrigger`/`autoSyncScope` (3-value enums) replaced
  by 5 independent booleans (`autoSyncOnInterval`/`autoSyncOnFocus`/
  `autoSyncOnStartup`/`autoSyncScopeMappings`/`autoSyncScopeVault`).
  `core/autoSyncSchedule.ts::decideAutoSync` now takes a resolved
  `triggerEnabled: boolean` instead of comparing against the old enum.
  Startup trigger fires once via `workspace.onLayoutReady`, not `onload()`
  itself (avoids racing the workspace before it settles).
- **Plain**: The settings tab's "Sync behaviour" section — 20 unrelated
  settings under one heading, no description anywhere — is now 9 focused
  sections (Arbitration & safety, Labels, Attachments, Checklists, Cover
  image, Members, Custom fields, Sync history, Create note from a card),
  each with its own description. "Scope" split into "Scope" and "Audit
  output"; descriptions added to Advanced, Frontmatter keys, and Auto-sync.
  No setting changed name, default, or behavior — purely reorganized.

## [1.13.0] — 2026-09-12

### Added

- **Plain**: A card's assigned members now show up in the note as readable
  names (never raw Trello ids) — added and removed as the card's assignments
  change. Pull-only, on by default.
  **Technical**: `src/core/memberRef.ts` (parse/format/resolve, id→name via a
  directory built once per sync run — not once per note). `TrelloClient`
  gained `getBoardMembers` and `idMembers` on `CARD_FIELDS`. New settings
  `syncMembers` (default on) and `membersFrontmatterKey` (default
  `trello_members`).
- **Plain**: A card's custom fields (text, number, date, checkbox, dropdown)
  now land in the note as one grouped, typed frontmatter object — a dropdown
  option removed from the board is simply skipped, never an error. Pull-only,
  on by default, no extra request per note (values ride the card already
  fetched).
  **Technical**: `src/core/customFieldRef.ts` resolves each field type
  (`text`/`number`/`date`/`checkbox`/`list`) against the board's field
  definitions, fetched once per run via the new `TrelloClient.getBoardCustomFields`.
  Card fetches now request `customFieldItems=true`. New settings
  `syncCustomFields` (default on) and `customFieldsFrontmatterKey` (default
  `trello_custom_fields`).

## [1.12.0] — 2026-09-12

### Added

- **Plain**: A card's cover photo now shows up as the note's banner (works
  with the Pixelbanner plugin, or any other that reads the same frontmatter
  key), and uploaded attachments can be downloaded straight into the vault
  instead of staying links. Both pull-only. Downloading is off by default;
  choose whether files land next to the note or in one shared folder.
  **Technical**: `src/core/attachmentRef.ts::coverImageUrl` picks the largest
  `cover.scaled` rendition; `TrelloClient` now requests `cover`/`cover_scaled`
  and attachment `bytes`. `src/core/attachmentPath.ts` resolves the download
  destination (refuses instead of guessing when "one shared folder" has no
  folder set). `src/features/attachmentDownload.ts` dedupes by name+size,
  skipping the fetch entirely when the size is already known to match.
  `VaultGateway` gained `binarySize`/`writeBinary`; downloads reuse the
  existing `ctx.fetchBinary` (now redaction-aware) via
  `TrelloClient.authenticatedAttachmentUrl`, so no new network plumbing was
  needed. New settings: `syncCardCover`, `coverFrontmatterKey`,
  `downloadAttachments`, `attachmentsDestination`, `attachmentsFolder`.
- **Plain**: Six new commands force a pull or push — for the active note, a
  mapped folder, or the whole vault — ignoring which side changed last.
  Folder/vault scope asks for confirmation first (skippable in settings).
  Nothing happens when both sides already agree, even when forced.
  **Technical**: `src/commands/forceSyncCommands.ts` reuses the existing
  `force` option (already threaded through `syncFolder`/`syncVault`) — the
  only engine change is in `src/features/syncNote.ts`: identical content now
  stays a no-op even under a forced direction. New `src/ui/ConfirmModal.ts`
  and setting `confirmForceSync` (default on).
- **Plain**: A new command creates a note straight from a Trello card that
  has none yet — pick a card, and it lands (linked) in its mapped folder, or
  wherever you choose if the list isn't mapped. A card already linked to a
  note never shows up in the list.
  **Technical**: `src/features/createNoteFromCard.ts` extracts `syncFolder`'s
  existing "create missing note" logic so both paths fabricate a note the
  same way. New `src/ui/FolderPickerModal.ts` and setting `orphanCardFolder`
  (empty = prompt each time).
- **Plain**: Optional auto-sync — on a timer, when Obsidian regains focus, or
  both. Off by default; a sync already running is skipped silently, and two
  triggers can't fire closer together than the configured minimum gap.
  **Technical**: `src/core/autoSyncSchedule.ts::decideAutoSync` is the pure
  decision (disabled / wrong trigger / already syncing / too soon / run);
  `main.ts` polls it every 30s (a fixed internal cadence, not a setting) and
  listens for window focus via `registerDomEvent`, so enabling/disabling or
  changing the interval takes effect on the next tick with no reload. New
  settings: `autoSyncEnabled`, `autoSyncTrigger`, `autoSyncIntervalMinutes`,
  `autoSyncScope`, `autoSyncMinIdleSeconds`.

## [1.11.0] — 2026-09-12

### Added

- **Plain**: Every sync now keeps a short history of what it changed, so a
  bad sync can be undone. Three new commands (palette and sidebar):
  "Show sync history", "Undo last sync run", and "Undo last sync for the
  active note". Undoing skips (and says so) any note you've edited again
  since the run, instead of overwriting your newer edit.
  **Technical**: `src/core/syncHistory.ts` (pure: `SyncAction`/`SyncRun`
  types, content `fingerprint`, `appendSyncRun`, `planActionUndo` — the last
  one decides how to invert one action given the note's *current* state,
  with no IO of its own). `src/features/syncHistoryRecorder.ts` wraps
  `VaultGateway` so every `write`/`writeFrontmatter`/`setCardRef`/`create`/
  `rename`/`trash` call also emits the `SyncAction` needed to invert it —
  `syncNote`/`syncFolder`/`syncVault` stay unaware it exists.
  `src/features/rollback.ts` replays a run's actions in reverse through the
  real vault. New settings `historyEnabled` (default on) and
  `historyMaxRuns` (default 20, oldest run dropped past that). History is
  plugin data (`saveData`), not a vault note — it doesn't sync through the
  user's Drive. Commands wired through
  `src/commands/syncHistoryHelper.ts::withHistoryRecording`, shared by all
  four sync entry points (`syncActive`, one-mapping, all-mappings,
  vault-wide).

## [1.10.4] — 2026-09-12

> Correction (2026-09-12) : cette livraison remplace ce qui avait été publié
> sous 1.11.0/1.12.0/1.13.0 — trois versions MINEUR taguées à tort pour de la
> plomberie interne sans aucune fonctionnalité visible (voir `CONTEXT.md` §6).
> Les 3 releases/tags GitHub correspondants ont été supprimés et republiés
> sous ce seul numéro PATCH.

### Changed

- **Plain**: Nothing changes in how the settings tab looks or behaves. An
  attempt was made to also index every setting in Obsidian's own settings
  search (available from Obsidian 1.13), but that required raising the
  plugin's minimum Obsidian version to 1.13 — which would have made the
  plugin unloadable for anyone still on an older release, including the
  machine it is developed on. That path was reverted; the tab keeps rendering
  the way it always has.
  **Technical**: `src/settings/SettingsTab.ts` renders imperatively from
  `display()`, as before. The declarative path added and removed during this
  round-trip (`getSettingDefinitions()`, `SettingGroupSpec`/`SettingRow`,
  `update()`) is gone from the working tree but stays recoverable at commit
  `fb124d0` if `minAppVersion` can move to 1.13 later. `manifest.json`
  `minAppVersion` stays `1.7.2`.

### Fixed

- **Plain**: Saving a setting no longer makes the interface wait for the
  write to land on disk.
  **Technical**: every settings handler is synchronous and fires the persist
  with `void this.save()`, instead of handing an `async` callback to a
  component property typed to return nothing (37 sites in `SettingsTab.ts`
  plus the sidebar's Dry-run toggle). "Test connection" keeps its round trip
  in a private `testConnection()` method.
- **Plain**: When a sync is cancelled, what the plugin reports internally is
  now always a real error object, so nothing downstream can mistake it for a
  plain value.
  **Technical**: `src/obsidian/transport.ts` rejects with `abortError(signal)`
  — the signal's own reason when it is an `Error`, otherwise a new `Error`
  carrying it as `cause`.
- **Plain**: Timers now belong to the window the plugin is actually running
  in, which matters if you tear a pane out into its own window.
  **Technical**: `src/core/asyncUtil.ts` and `src/trello/client.ts` call
  `timers.setTimeout`, resolved once to `window` under Obsidian and to
  `globalThis` under the Node test run — `core/` and `trello/` must stay
  importable outside Obsidian.

## [1.10.3] — 2026-09-11

### Changed

- **Plain**: Deleting a note during a sync now follows whatever you chose in
  Obsidian's own "Deleted files" setting, instead of always using the vault
  trash. It stays recoverable either way.
  **Technical**: `src/obsidian/ObsidianVault.ts::trash` uses
  `FileManager.trashFile()` instead of the older `Vault.trash(file, false)`,
  the API Obsidian now sanctions for honouring the user's preference. The
  guard that only deletes once a card has left the *board* is unchanged.
- **Plain**: One fewer third-party package in the build — nothing changes for
  you, there is just less to go wrong.
  **Technical**: `esbuild.config.mjs` reads Node's own `builtinModules` from
  `node:module` (and also marks the `node:`-prefixed spellings external)
  instead of depending on `builtin-modules`, now dropped from
  `devDependencies`.

### Fixed

- **Plain**: Picking a board or a list from the autocomplete in the settings
  now saves through a path that cannot silently drop the save.
  **Technical**: `src/settings/SettingsTab.ts` no longer hands an `async`
  lambda to `TrelloPickerSuggest.onPick` (typed `(item) => void`, so the
  returned promise was discarded): both call sites now call
  `void this.applyPickedBoard(...)` / `void this.applyPickedList(...)`,
  the same shape as `void runMapping(...)` in the commands layer.
- **Plain**: Internal type-safety and linting cleanups — no visible change.
  **Technical**: `src/core/fileName.ts` strips ASCII control characters by
  code point (`stripControlChars`) instead of a regex holding literal control
  characters, pinned by a new test in `tests/fileName.test.ts`;
  `src/core/similarity.ts` initialises its cost row with `.fill(0)` and drops
  all three `as number` assertions; `src/commands/syncCommands.ts::reportStats`
  takes the stats record itself under a `T extends Record<keyof T, number>`
  constraint instead of untyped `Object.entries` pairs;
  `ObsidianVault.writeFrontmatter` converts Obsidian's `any` frontmatter
  parameter once, explicitly, at the boundary.

## [1.10.2] — 2026-09-11

### Fixed

- **Plain**: The sidebar panel now comes back exactly where you left it after
  the plugin is reloaded or updated, instead of sometimes vanishing from the
  layout.
  **Technical**: `src/main.ts::onunload` no longer calls
  `Workspace.detachLeavesOfType(VIEW_TYPE_TVS_SIDEBAR)` — Obsidian already
  tears down views registered through `registerView`, and detaching them by
  hand kept a reference to the dead leaf and broke workspace restoration.
- **Plain**: The plugin now states honestly which Obsidian version it needs,
  so anyone on an older release is told up front instead of hitting a crash.
  **Technical**: `manifest.json`.minAppVersion `1.5.0` → `1.7.2`, matching the
  API actually used (`obsidian@^1.7.2`: awaited `Workspace.revealLeaf`,
  `Vault.getAllFolders`, `FileManager.processFrontMatter`); `versions.json`
  gains `"1.10.2": "1.7.2"`.
- **Plain**: The progress bar is now styled entirely by the stylesheet, so a
  theme or a custom snippet can restyle it.
  **Technical**: `src/ui/ProgressPanel.ts` replaces the two direct
  `barEl.style.transform` assignments with
  `setCssProps({ "--tvs-progress-scale": … })`; `styles.css`'s
  `.tvs-panel__bar` reads `transform: scaleX(var(--tvs-progress-scale, 0))`.
  `grep -rn "\.style\." src/` is now empty.

## [1.10.1] — 2026-09-11

### Changed

- **Plain**: Nothing changes for anyone using the plugin — this only
  strengthens an internal safety check so a Trello property name (like
  `trello_attachments`) can never again get hardcoded somewhere it shouldn't
  be, the way `trello_labels` briefly was before v1.9.1.
  **Technical**: `npm run check` now runs `scripts/check-hardcode.mjs` (new),
  which fails the build if a `"trello_xxx"` string literal appears anywhere
  outside its single `DEFAULT_..._KEY` definition in `src/core/`, or if
  `src/core/`/`src/trello/` import `"obsidian"`, or `src/features/` touches
  `TFile`/`app.vault`/`app.workspace` — automates two of the manual
  `CONTEXT.md` §8 grep checks instead of relying on remembering to run them.

## [1.10.0] — 2026-09-11

### Added

- **Plain**: A card's attachments now sync into a note's frontmatter — plain
  links in one property, and a clickable reference to any attachment that
  points at another Trello card in another. If that other card already has
  its own note in the vault, the reference points straight to it; otherwise
  it shows the card's name as a placeholder. Both properties, and the whole
  feature, are configurable in Settings — on by default, but it does cost one
  extra request to Trello per note synced.
  **Technical**: `src/trello/client.ts` (`TrelloAttachment`, `getCardAttachments`,
  `ATTACHMENT_FIELDS`) ; `src/core/attachmentRef.ts` (new: frontmatter keys,
  parse/format, `extractCardShortLink`, `formatWikilink`) ;
  `src/features/attachmentSync.ts` (new: `buildCardIndex` — one vault-wide
  card-id→note scan, shared once per run by `syncFolder`/`syncAllMappings`/
  `syncVault` — and `resolveAttachments`, exact-match deduped) ; wired into
  `src/features/syncNote.ts::convergeAttachments`, independent of the
  pull/push direction decided for title/body/due (never a cause of conflict,
  respects `dryRun`, best-effort on a network failure — logged, never
  thrown). New settings `syncAttachments` (default `true`),
  `attachmentsFrontmatterKey`/`linkedCardsFrontmatterKey` (defaults
  `trello_attachments`/`trello_linked_cards`).
- **Plain**: Trello checklists now show up as a checkbox list at the end of
  the note. Ticking a box in Obsidian pushes that change to Trello right
  away, even if nothing else on the note changed; an item added or renamed on
  Trello shows up the same way on the next sync. A box typed by hand with no
  matching Trello item is not created there — it's dropped on the next sync,
  by design, not a bug. Configurable in Settings — on by default, one extra
  request to Trello per note synced.
  **Technical**: `src/trello/client.ts` (`TrelloChecklist`/`TrelloChecklistItem`,
  `getCardChecklists`, `updateCheckItemState`) ; `src/core/checklistRef.ts`
  (new: `renderChecklistMarkdown`/`parseChecklistMarkdown`) ;
  `src/core/noteBody.ts` gains `splitChecklistSection`/`insertChecklistSection`
  and an optional `checklistHeading` parameter on `extractBody`/`replaceBody`
  — omitted (the default), behavior is byte-for-byte identical to before this
  change, so the description sync every other feature relies on is
  unaffected ; `src/features/checklistSync.ts` (new: `resolveChecklists` —
  matches items by (checklist name, item name), Obsidian wins an already-known
  item's checked state, Trello wins which items/checklists exist) ; wired
  into `syncNote.ts::convergeChecklists` (same independent-of-direction,
  best-effort hook point as attachments) and
  `noteCommands.ts::resolveConflict` (checklist-aware, so a checkbox-only
  change never shows up as a false conflict). New settings `syncChecklists`
  (default `true`), `checklistHeading` (default `## Checklist`, must be the
  last thing in the note's body).

## [1.9.2] — 2026-09-11

### Fixed

- **Plain**: Three settings had no explanation of what they do — "Folder" and
  "Note template" in each Trello list ↔ folder mapping, and "Show the
  progress panel". All three now have a description, like every other
  setting.
  **Technical**: Added `.setDesc(...)` to the three `Setting` instances in
  `src/settings/SettingsTab.ts::renderMappings`/`renderAdvanced`. Audited all
  37 `Setting` instances in the file; these were the only ones missing a
  description among fields that take a value (list-item rows under an
  already-described section, and one-shot action buttons, are exempt).

## [1.9.1] — 2026-09-11

### Changed

- **Plain**: The three frontmatter properties the plugin reads and writes
  (the one linking a note to its card, plus the due-date and labels ones) are
  now all editable in Settings → Frontmatter keys, instead of being fixed
  names baked into the plugin. Nothing changes for existing vaults — the
  defaults are exactly the old fixed names. Changing the card-link key on a
  vault that already has linked notes will make them look unlinked until
  their frontmatter is updated to match; the settings field says so.
  **Technical**: `CARD_REF_KEY`/`DUE_KEY`/`LABELS_KEY` renamed to
  `DEFAULT_CARD_REF_KEY`/`DEFAULT_DUE_KEY`/`DEFAULT_LABELS_KEY` in
  `core/cardRef.ts`/`dueRef.ts`/`labelRef.ts` — the only fixed thing left is
  the default value, never used directly by the sync logic anymore. New
  settings `cardRefFrontmatterKey`/`dueFrontmatterKey`/`labelsFrontmatterKey`,
  each normalized to a non-empty string (`safeFrontmatterKey`, reused by both
  `normalizeSettings` and the settings-tab inputs) threaded through
  `NoteSyncOptions`/`FolderSyncOptions` into `syncNote.ts`/`syncFolder.ts`
  (including `template.ts`'s `templateMissingCardRefKey`, now parameterized),
  and into `ObsidianVault.ts` via a constructor-injected `() => string`
  accessor rather than a settings-object dependency. This closes a no-hardcode
  gap the user flagged mid-session on `trello_labels` and generalized to all
  three keys, plus a new §1.4 rule in `CONTEXT.md` so it doesn't recur.

## [1.9.0] — 2026-09-11

### Added

- **Plain**: Trello labels now sync with a note's `trello_labels` frontmatter.
  By default nothing is ever lost — a label added on either side is added to
  the other on the next sync, never removed just because it's missing from
  one. A stricter "last writer wins" mode is available for anyone who wants
  the card's/note's labels to fully replace the other side instead.
  **Technical**: `src/core/labelRef.ts` (`LABELS_KEY = "trello_labels"`,
  `parseLabelsRef`/`formatLabelsRef`, case-insensitive
  `normalizeLabelSet`/`sameLabelSet`) and `src/core/labelMerge.ts`
  (`resolveLabelSync`, pure `merge`/`overwrite` split) mirror the `trello_due`
  pattern; `TrelloLabel`/`TrelloCard.labels`/`getBoardLabels`/
  `updateCard.idLabels` added to `src/trello/client.ts`; wired into
  `src/features/syncNote.ts` (label convergence in `merge` mode runs
  independently of the pull/push direction decided for title/body/due, never
  a cause of conflict — `src/core/syncDecision.ts`'s `labelsChanged` only
  applies in `overwrite` mode); new `labelsSyncMode` setting (`merge`
  default), dropdown in `SettingsTab.ts` next to "Arbitration". A local name
  with no match on the board is dropped on push without throwing and without
  losing the labels that did resolve; a color-only Trello label is never
  turned into an empty frontmatter entry.

### Fixed

- **Plain**: Empty settings fields (API key, board id, report note path…) now
  show their example text visibly greyed out and in italics, so it's obvious
  it's a placeholder and not something you already typed — in both light and
  dark Obsidian themes.
  **Technical**: `containerEl.addClass("tvs-settings")` in
  `SettingsTab.ts::display()`; `.tvs-settings input::placeholder { color:
  var(--text-faint); font-style: italic; }` in `styles.css`.

## [1.8.0] — 2026-09-08

### Added

- **Plain**: Notes now track their Trello due date in a `trello_due`
  frontmatter field — any due date set or cleared on the card is reflected in
  the note on the next pull; a date edited locally is pushed back to Trello on
  the next push. Always on for a linked note, no setting to toggle it.
  **Technical**: `src/core/dueRef.ts` (`DUE_KEY = "trello_due"`,
  `parseDueRef`/`formatDueRef`, pure functions mirroring `cardRef.ts`), read
  and written from `src/features/syncNote.ts` through the generic
  `VaultGateway.readFrontmatter`/`writeFrontmatter` (no dedicated
  `getDueDate`/`setDueDate` methods); `TrelloCard.due` added to
  `src/trello/client.ts`; `syncDecision.dueChanged` flag wired in
  `src/features/syncNote.ts`.

- **Plain**: A network call that hangs or takes longer than the configured
  timeout now actually stops waiting, instead of stalling the sync
  indefinitely — you set the per-request ceiling in the settings.
  **Technical**: `Transport` signature extended with optional
  `signal?: AbortSignal`; `TrelloClient.send` (in `src/trello/client.ts`)
  combines a per-request timeout with the command-level cancel signal via
  `AbortSignal.any`; `obsidianTransport` and `obsidianDownloadBinary`
  (in `src/obsidian/transport.ts`) honour it via `Promise.race`. New setting
  `requestTimeoutMs` (default 30 000 ms). Structural note: `requestUrl` has no
  native abort — the race stops waiting on this side; the underlying socket may
  still complete inside Obsidian.

- **Plain**: You can now choose which commands get a button in Obsidian's left
  ribbon, from a new "Ribbon icons" section in the plugin settings — a change
  applies immediately, no restart needed. Every command stays available from
  the sidebar panel and the command palette either way.
  **Technical**: New setting `ribbonCommandIds: string[]` (default:
  `sync-active-note`, `sync-vault`, `sync-all-mappings`, `audit-links`) in
  `src/settings/types.ts`. `SettingsTab.renderRibbon()` renders one toggle per
  `commands/registry.ts` entry. `main.ts`'s hardcoded `RIBBON_COMMAND_IDS`
  replaced by `rebuildRibbon()`, called on load and after every
  `saveSettings()`; a stale id (a command removed since the setting was saved)
  is skipped rather than treated as an error, unlike the old dev-time constant.

### Changed

- **Plain**: Under the hood, the plugin's vault interface was split into three
  focused contracts — no change visible to you, but keeps each part easier to
  test and extend without touching the others.
  **Technical**: `VaultGateway` in `src/obsidian/gateway.ts` split into three
  interfaces: `VaultGateway` (file I/O + generic `readFrontmatter`/
  `writeFrontmatter`), `CardRefStore` (`getCardRef`/`setCardRef`),
  `TemplateResolver` (`readTemplate`). `ObsidianVault` implements all three;
  `CommandContext.vault` typed as the intersection of the three.

- **Plain**: A small internal helper that describes the outcome of a single-note
  sync was moved to a testable location — no behavior change.
  **Technical**: `describeSyncOutcome()` extracted into `src/core/syncTally.ts`;
  `tests/noteCommands.test.ts` (which imported `src/commands/` and broke the
  `obsidian`-import isolation rule) removed; `tests/syncTally.test.ts` now
  covers the extracted function directly.

---

## [1.7.0] — 2026-09-05

### Added

- New command "Link active note to a card (pick manually)": fuzzy-search
  modal over the configured board's cards, for when the existing
  title-matching link command picks the wrong card or refuses to fire (no
  match close enough). Reuses `getBoardCards` and the existing
  `trello_board_card_id` write path — no new Trello API calls.

## [1.6.0] — 2026-09-05

### Added

- New command "Export change log as HTML": a standalone HTML page of the
  Trello change log, each author's avatar downloaded once and embedded
  (works offline, one self-contained file). Independent of "Audit changes" —
  it never advances the change-log cursor, so generating the page doesn't
  consume entries the Markdown audit would otherwise report next. New
  setting: the page's destination path (`Change log HTML page`).

## [1.5.7] — 2026-09-05

### Changed

- The sidebar's activity journal now survives an Obsidian restart — written
  into the plugin's own `data.json` alongside the settings (once per
  finished command, not per log line), instead of living in memory only.
  An existing `data.json` from an earlier version keeps loading normally.

## [1.5.6] — 2026-09-05

### Changed

- Trello change log ("Audit changes" report): entries are now grouped by day
  (most recent first), then by card within each day, instead of one flat
  list — makes it easy to scan everything that happened to a specific card,
  or everything that happened on a specific day. Times are shown in UTC.

## [1.5.5] — 2026-09-04

### Changed

- "Excluded folders" setting: replaced the one-folder-per-line textarea with
  a row per folder (autocomplete via `VaultPathSuggest`, a "Remove" button
  per row, an "Add a folder" button) — same editing pattern already used for
  Trello list ↔ folder mappings, instead of typing raw paths by hand.

## [1.5.4] — 2026-09-04

### Added

- Color coding for the progress panel: the two log levels that had no icon
  color yet (`info`, `skip`) now do, and every counter (`errors`,
  `conflicts`, `orphan cards`, …) turns green when clean, orange or red once
  it flags something needing attention. `countSeverity()`
  (`src/core/countSeverity.ts`, unit-tested) decides which counters are
  "problem counts" versus routine action counts.

## [1.5.3] — 2026-09-04

### Added

- "Audit changes" command: logs Trello board activity (`/boards/{id}/actions`)
  into the Report note, same as "Audit links" and "Audit locations". Only
  changes since the last run are fetched (a cursor — the last processed
  action id — is persisted internally, no new settings-tab field). Dry run
  reports without advancing the cursor.
- `describeAction()` (`src/core/auditAction.ts`, unit-tested): maps a Trello
  action to a human-readable change-log entry — card renames, description
  edits, archive/unarchive, list moves, due date changes, member changes,
  attachments, comments, checklists. Unmapped action types are skipped to
  keep the log readable.
- `TrelloClient.getActions()`.

## [1.5.2] — 2026-09-04

### Added

- Persistent in-memory activity journal ("Activity" section in the sidebar
  view): every `Reporter.log()` call is recorded even with the floating
  panel disabled (`showPanel: false`), and survives that panel closing.
  Hydrated from history on open, then appended row by row — no full sidebar
  re-render on each log line. `appendJournalEntry()` (`src/core/journal.ts`,
  unit-tested) caps the history, dropping the oldest entry first.
- `renderLogRow()` extracted from `ProgressPanel` and shared with the
  sidebar's journal — one row renderer, one set of CSS classes.

### Fixed

- The two remaining silent `catch` blocks (`TrelloPickerSuggest.ts`,
  `SettingsTab.ts`) now also log to `console.error`, matching the pattern
  already used everywhere else (`main.ts`).

## [1.5.1] — 2026-09-04

### Added

- `excludedFolders` setting (Scope section, one folder per line): folders
  skipped by "Sync all linked notes", "Audit links" and "Compare locations
  against Trello", regardless of link state. Does not affect the per-folder
  mapping commands (`syncFolder`/`syncAllMappings`), which target an explicit
  1:1 folder chosen by the user.
- `excludeFolders()` in `src/core/fileName.ts`, the blacklist counterpart to
  `notesInFolder()`; `VaultGateway.listNotes()` gained an optional second
  parameter implementing it once per gateway (`ObsidianVault`, `FakeVault`).

## [1.5.0] — 2026-09-04

### Added

- Persistent sidebar view (`SidebarView`, right sidebar by default, opened via
  a new ribbon icon) with a button for every command, grouped into "Active
  note" / "Folders" / "Vault" sections, plus a dry-run switch synced with the
  setting in both directions. Missing credentials show a blocking message
  with an "Open settings" button instead of buttons that would fail silently.
- `src/commands/registry.ts`: single source of truth for command
  id/name/icon, consumed by both the command palette (`main.ts`) and the
  sidebar — replaces 11 separately-declared `addCommand` calls.
- `hasCredentials()` in `src/settings/types.ts`: the pure key/token check
  shared by `ctx.ready()` and the sidebar's render gate.

## [1.4.6] — 2026-09-04

### Changed

- Extracted `errorMessage(e: unknown)` into `src/core/errorMessage.ts` and
  replaced the duplicated `(error as Error).message` cast at 10 call sites
  across 6 files (`syncFolder.ts`, `syncVault.ts`, `main.ts`,
  `SettingsTab.ts`, `client.ts`, `TrelloPickerSuggest.ts`). No behavior
  change for an actual `Error` instance; a non-`Error` thrown value now
  stringifies via `String(e)` instead of reading `undefined` off the unsafe
  cast.

## [1.4.5] — 2026-09-04

### Fixed

- `resolveConflict` now runs through the same `ctx.run()` path as every
  other command — the progress panel shows while its Trello call is in
  flight, a failure gets logged via the shared error path
  (`console.error`), and the rate-limit reporter is passed to the client
  so a retry backoff shows up in the panel instead of looking stalled.
  Previously it built its own client without a reporter and swallowed
  errors with a bare `Notice`.

## [1.4.4] — 2026-09-04

### Changed

- `main.ts` (438 lines, 12 mixed responsibilities) split into a thin
  plugin-lifecycle/wiring layer plus `src/commands/{context,noteCommands,
  syncCommands,auditCommands}.ts` — each command's body now lives next to
  the others of its kind instead of inside the `Plugin` subclass. No
  behavior change (command ids, names, ribbon icons and notices are
  unchanged); a duplicated stats-reporting loop found across the extracted
  file was consolidated into one helper.

## [1.4.3] — 2026-09-04

### Changed

- `AuditOptions` and `requireReportNote` moved out of `auditLinks.ts` into a
  new `auditShared.ts` — `auditLocations.ts` no longer imports from a
  sibling feature file it has nothing to do with (hidden coupling flagged by
  the 2026-09-04 audit). No behavior change.

## [1.4.2] — 2026-09-04

### Security

- Trello card names are now escaped before being embedded in generated audit
  reports (link report, location report). A card name containing `]` or `(`
  — editable by anyone with access to the shared Trello board — could
  previously break the markdown link syntax the plugin builds and inject an
  arbitrary link (hidden URL, spoofing).

## [1.4.1] — 2026-09-04

### Fixed

- "Sync every list with its folder" no longer aborts the whole run when one
  mapping fails (e.g. its Trello list was deleted) — the failing mapping is
  now counted as an error and the mappings after it still run.
- A network failure while checking whether a card just moved to another
  Trello list (the check that stops the plugin from wrongly deleting a note)
  no longer loses the create/pull/push counts already gathered earlier in
  the same folder sync — it now keeps every note that pass instead of
  guessing, and reports the failure as an error.
- "Sync every list with its folder" now scans the vault once for all
  mappings instead of once per mapping.

### Security

- Bumped `esbuild` (dev-only) to 0.28.2 and `vitest` to 4.1.11, closing a
  moderate advisory that escalated to critical through the
  vite → @vitest/mocker → vitest chain. `npm audit` is clean.

## [1.4.0] — 2026-09-03

### Added

- New command: "Resolve conflict (active note), side by side" — when a note
  and its card both changed since the last sync, this shows the local body
  and the Trello card description next to each other and lets you pick
  which side to keep, instead of guessing and force-pulling/force-pushing
  blind.
- Cancelling an in-flight multi-note sync or audit now actually stops it.
  The progress panel's × becomes a working Cancel button once there is
  something to cancel (any multi-item command); clicking it stops the run
  before the next note/card/mapping, shows "Cancelling…", then reports
  "Aborted". Single-note commands (sync/push/pull/link active note) keep no
  cancel button — cancelling a single already-in-flight request could only
  misreport a change that actually landed as "Cancelled".
- The plugin now warns once per folder mapping if its configured note
  template has no `trello_board_card_id` frontmatter key — notes created
  from it would otherwise never link back to their card.

### Changed

- Audit commands ("Audit links", "Compare locations against Trello lists")
  yield to the UI periodically while scanning, so the progress panel keeps
  repainting on a very large vault instead of freezing until the scan ends.
- `requireReportNote` now looks up the configured report note directly
  instead of scanning every note in the vault to find it.

### Fixed

- `tests/linkNote.test.ts` split out of `tests/audit.test.ts` (no behavior
  change, easier to find and extend).

## [1.3.1] — 2026-09-02

### Changed

- The board/list picker button (a separate click that opened a searchable
  list) is now inline autocomplete: matching names drop down as you type
  directly in the id field, fetched once per field-focus. Applies to board
  id and each mapping's Trello list id.
- The same inline-autocomplete pattern now also covers every vault-path
  field — synced folder, report note, mapping folder, mapping note
  template — suggesting existing folders/notes as you type.
- The settings tab no longer jumps back to the top on every change (picking
  a board/list, adding or removing a mapping); it restores the scroll
  position after redrawing.

## [1.3.0] — 2026-08-31

### Added

- The board id and each mapping's Trello list id can now be picked from a
  live, searchable list instead of typed by hand — a picker button next to
  each field fetches the current boards (or, for a list, the selected
  board's lists) fresh from Trello and lets you fuzzy-search by name.
  Finding a raw board/list id in Trello's UI was tedious; the raw id field
  is still there and still works on its own, this is additive.

### Changed

- Settings-tab placeholder examples that used to be the developer's own
  personal Obsidian vault folder and file names (meaningless to anyone else
  using the plugin) are now generic (`Projects`, `Projects/Ideas`,
  `Trello Card`, `Projects/Trello Sync Report.md`).

## [1.2.1] — 2026-08-30

A second structured pass in the same audit style as 1.2.0 — a five-persona
council (UX/UI, Obsidian API, QA/reliability, performance, security) filed
findings independently, a synthesis pass deduped and ranked them, and each
surviving item was re-verified against the actual code before being fixed.
16 findings survived verification; all 16 are fixed here, plus a few small
extras folded in along the way.

### Fixed

- A note's frontmatter could be silently destroyed on the next pull: the
  parser only recognized a closing `---` fence with no trailing characters,
  so a fence with trailing whitespace (common from editor auto-formatting)
  made the whole file — YAML included — look like a bodyless note. The next
  pull then overwrote the entire file with the card's description, losing
  the `trello_board_card_id` link and every other frontmatter field with no
  error and no trash/undo path. Fences with trailing spaces or tabs are now
  recognized correctly.
- A card whose title contains a character Obsidian forbids in file names
  (`* " \ / < > : | ?`), a trailing period, or is over 120 characters would
  never match its own note's sanitized file name — so on every push, the
  plugin overwrote the *real* Trello card title with the sanitized filename,
  permanently mangling it. Title comparison is now sanitization-aware.
- An exact timestamp tie between a note and its card (both changed, same
  millisecond) was mislabeled `local-newer` instead of being reported as a
  conflict.
- A card title or description landing inside a custom template's frontmatter
  fence could corrupt or inject into the YAML block (a colon-space, a
  leading `#`, an embedded quote or newline). `{{TITLE}}`/`{{DESCRIPTION}}`
  are now YAML-escaped when they land inside the frontmatter fence;
  `{{CARD_ID}}`/`{{BOARD_ID}}`/`{{URL}}` are untouched since they're
  Trello's own safe fixed-format ids and the shipped default template
  hand-quotes them together.
- Archiving a card on Trello (not deleting it) got its note trashed the same
  as a genuinely deleted card, when "delete phantom notes" was on — the
  board-cards check only asked for visible cards, which excludes archived
  ones by default. Archived cards are now fetched and kept, logged
  separately from a genuine deletion.
- A vault path typed or pasted with a leading slash or a backslash (scope,
  report note path, a mapping's folder) silently matched zero notes instead
  of failing — "sync every list with its folder" would then mass-create
  duplicate notes for every card with no warning. Paths are now normalized
  both live in the settings tab and when settings are loaded.
- "Sync every list with its folder" issued one full board-cards request per
  mapping instead of one for the whole run, when "delete phantom notes" was
  on — wasteful against Trello's rate limit on larger mapping sets. The
  board is now fetched once and shared across every mapping in the run.
- "Sync active note" showed a raw internal token (`within-margin`,
  `remote-newer`…) in the panel log instead of a human-readable line, and a
  genuine conflict logged at the same level as routine info instead of a
  warning. It now goes through the same formatting the bulk sync commands
  already use.
- A rate-limit or server-error retry wait was invisible in the progress
  panel — the sync just appeared to stall for however long the backoff
  took. Each retry now logs what's happening and how long the wait is.
- The retry backoff delay had no ceiling of its own: a corrupted or
  aggressively-tuned `maxRetries`/`baseDelayMs` combination could produce a
  single wait of several hours, and — combined with the concurrent-sync
  guard added in 1.2.0 — would wedge every other command in the plugin for
  that whole duration. A backoff wait is now capped independently of
  `maxRetries`/`baseDelayMs`. Trello's `Retry-After` response header is now
  read and honored when present, instead of always falling back to the
  exponential formula.
- A transport-level failure (a DNS hiccup, a dropped connection) was fatal
  on the very first attempt, while the same underlying transience showed as
  an HTTP 5xx/429 got retried up to `maxRetries` times. Both now go through
  the same retry budget.
- A corrupted `data.json` with a non-string value in a text setting (API
  key, token, board id, scope, report path, or a mapping's list id/folder/
  template name) passed straight through to crash later, deep in unrelated
  code, with an unclear error. Every string setting now falls back to a
  safe default instead.
- The Retries and Initial-delay-ms fields in the settings tab accepted any
  value while the plugin was running, bypassing the same ceiling
  `normalizeSettings` already enforces at load — a live edit could produce
  the multi-hour-wedge scenario above without even restarting the plugin.
  The settings tab now enforces the identical bound live.
- Auto-linking a note to a card ("Link active note to a card") could
  spuriously match a short or generic note name against any card whose
  title merely contained that word as a substring, reporting a false 90%
  confidence. The containment heuristic now requires a whole-word match —
  the legitimate "Sagondo (brouillon)" → "Sagondo" case still works.
- The floating progress panel lived entirely outside Obsidian's plugin
  lifecycle: disabling or reloading the plugin while a panel was still open
  (or configured to stay open) left an orphaned DOM node behind with no
  owner left to remove it. The panel is now torn down on unload.
- A mapping's Trello-list field never actually showed the list name
  resolved by "Test connection" — the placeholder it relied on is invisible
  whenever the field already has a value, which is the only case where
  showing a name would help. The resolved name is now shown as a caption
  under the field.
- `sanitizeFileName` truncated a very long title by UTF-16 code unit rather
  than Unicode code point, which could split an emoji's surrogate pair in
  two and produce an unwritable file name. It now truncates on a code-point
  boundary.
- The "created" log line for a new note showed the raw card title even when
  the actual file written used a sanitized name (e.g. a Windows-reserved
  device name prefixed with `_`) — the panel and the file on disk disagreed
  silently. The log line now shows the name actually written when it
  differs.

### Changed

- Renamed the "Delete orphan notes" toggle to "Delete phantom notes" — it
  controls `allowDelete`/`phantomNotes`, not orphan cards; the old name
  named the wrong side of the relationship.
- "Unlinked Trello cards" in the link-audit report is now "Orphan Trello
  cards", matching the vocabulary the progress panel and the rest of the
  report already use — "unlinked" was naming both directions of the
  card/note relationship in the same document.
- Removed an unused `WeakMap<TFile, NoteHandle>` cache from `ObsidianVault`
  — write-only, nothing ever read it.
- The API key field's help link is now a real clickable link instead of
  plain text.

## [1.2.0] — 2026-08-30

A structured pass — five independent reviews (security/fail-fast, architecture,
Obsidian UX, reliability, fresh-eyes) read the codebase and each filed findings;
this release resolves the ones confirmed by re-reading the actual code.

### Fixed

- A card with a missing or unreadable `dateLastActivity` no longer silently
  produces a `NaN` timestamp that made the sync engine guess a direction with
  no clue it was guessing. It now throws a clear error instead, naming the
  card and the bad value.
- Two commands can no longer run at the same time. Previously, starting a
  second sync while one was still running silently destroyed the first
  sync's progress panel — the first sync kept writing to the vault in the
  background with no visible feedback, and the two runs could race on the
  same notes. A sync now refuses to start while another is in flight
  (a Notice explains why) instead of racing silently.
- The progress panel's × button no longer implies it can cancel a running
  sync — there was no actual cancellation behind it, so closing the panel
  mid-run just hid a sync that kept going. The button is now hidden until
  the run has actually finished.
- "Sync every list with its folder" now reports live counters to the
  progress panel, the same way every other sync command does — previously
  it tracked only 4 of the ~10 stat fields and never updated the panel at
  all.
- A Trello card titled a Windows-reserved device name (`CON`, `PRN`, `AUX`,
  `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`) no longer produces an unwritable file
  path; the file name is now prefixed with `_`.
- A hand-edited or corrupted `data.json` can no longer disable the
  conflict-detection safety margin by turning it into `NaN`, nor push
  `maxRetries`/`baseDelayMs` past a sane bound and turn a "bounded retry"
  into a fast loop against Trello's rate limiter. Every numeric setting is
  now validated and clamped when the plugin loads.
- A duplicate note claiming a card another note in the same folder already
  claims is now counted and logged as a warning instead of being silently
  dropped. A folder-synced note with no card id at all is now counted too.

### Changed

- Removed `FolderPair.targetPath` and `FolderPair.needsLocalRename` from the
  folder planner — confirmed dead: nothing in the codebase read either
  field.
- The renamed/pulled/pushed/conflicts/skipped tally that was duplicated
  almost verbatim between `syncVault` and `syncFolder` now lives in one
  shared helper (`core/syncTally.ts`).
- The "fetch board lists + cards, index list names by id" logic duplicated
  between the two audit commands now lives in one shared helper
  (`features/boardIndex.ts`).

## [1.1.0] — 2026-08-28

### Changed

- The entire plugin is now English-only. Every user-facing string — command names,
  ribbon tooltips, the settings tab, the progress panel, Notices, and the Markdown
  audit reports written into notes — is English. The vault this plugin was originally
  built for is French, and an earlier release kept those strings in French; that
  design call is reversed here.
- Report timestamps switch from a French date format to an unambiguous `en-CA`
  (`YYYY-MM-DD, HH:mm:ss`) one.

## [1.0.1] — 2026-08-28

### Fixed

- Three progress-panel counters (`reportLinks`/`reportLocations`) used a French string as
  their internal key instead of the English key the rest of the codebase uses to look up
  a display label — harmless in practice, but inconsistent.
- `TrelloClient` and `ObsidianVault` — the transport and file-access layers, meant to stay
  independent of any display language — threw French error messages. They now throw in
  English. Trade-off accepted: a network failure or a missing credential now surfaces an
  English Notice inside an otherwise French UI; every other user-facing string (commands,
  settings, progress panel, audit reports) stays French.

## [1.0.0] — 2026-08-27

First release. Replaces eight Templater user scripts (`trello_sync`,
`trello_auto_sync`, `trello_batch_sync`, `trello_folder_sync`,
`trello_folder_sync_alternatif`, `trello_audit`, `trello_location_audit`,
`trello_active_note_linker`) driven by Commander ribbon buttons.

### Added

- Ten native commands and four ribbon icons; Templater and Commander are no longer
  needed for Trello work.
- A single Trello credential pair in the plugin settings, with a connection test.
- Configurable list ↔ folder mappings, replacing the two hard-coded folder scripts.
- Conflict arbitration policy (newer wins / Obsidian wins / Trello wins).
- Dry-run mode, and a command to toggle it.
- Retry with exponential backoff on 429 and 5xx responses.
- Audit reports written to a configured note, preserving previously ticked boxes.
- 150 unit and integration tests over the pure logic and the sync engines.

### Changed

- Batch sync fetches the board once instead of once per note.
- Frontmatter is parsed line-wise (and written through Obsidian's own YAML round-trip),
  so a `---` inside a value, a BOM, or CRLF endings no longer corrupt a note.
- A divergence inside the clock margin is reported as a conflict instead of skipped.
- Rename collisions are resolved with a ` (2)` suffix instead of failing.
- One shared progress panel, styled from `styles.css`, instead of eight inline copies.

### Fixed

- A note is no longer deleted when its card was merely dragged to another list: the
  board is consulted first, and such a note is reported as moved instead.
- The progress total no longer counts creations or deletions the current settings
  forbid, so the bar reaches 100%.
- A missing report-note setting now says so, instead of reporting an empty path.

### Security

- Credentials are stored only in the plugin's `data.json`, never in a vault note, and
  are redacted from error messages and logs — including from a transport-level failure,
  whose message would otherwise carry the full URL with the key and token in it.
