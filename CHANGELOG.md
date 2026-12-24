<!-- changelog: en -->
# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.28.0] - 2026-12-24 — Local Attachment Links, Nested Separators & Sync Polish

### Added

**Plain** :
- **Local links for downloaded attachments**: when attachment downloads are enabled, remote Trello URLs in `trello_attachments` are now replaced by local vault paths (or wikilinks) once downloaded, and the Card View opens local attachments and covers directly from the vault.
- **Collision-free attachment names**: two uploaded files sharing the same name on a card are saved with distinct suffixes (`image.png`, `image (2).png`) instead of overwriting each other.
- **Nested subfolder sections & separator filtering**: choose whether nested subfolders match the first folder or the deepest matching separator, decide where notes without a section land (`bottom` or `before-first`), and exclude separator cards from folder syncs and orphan audits.

**Technical** :
- `core/attachmentRef.ts`, `settings/types.ts`, `settings/SettingsTab.ts`, `features/attachmentSync.ts`, `features/syncNote.ts`, `ui/CardView.ts`: `preferLocalAttachments` (default `true`), `attachmentsLocalFormat`, `formatLocalLink`, `localAttachmentPath`, and `convergeAttachmentDownloads` ordered before `convergeAttachments`/`convergeCover` with `ensureCardAttachments()` caching.
- `core/attachmentPath.ts`, `features/attachmentDownload.ts`: `planCardAttachmentPaths()` for case-insensitive per-card upload deduplication preserving extensions and dotfiles.
- `core/sections.ts`, `core/phantomCardDestination.ts`, `core/boardResolve.ts`, `features/syncFolder.ts`, `features/auditLinks.ts`, `commands/auditReportCreateCommand.ts`, `commands/createNoteCommand.ts`, `settings/tabs/mappingsTab.ts`, `settings/tabs/creationTab.ts`: `sectionSubfolderDepth`, `sectionUnsectionedPlacement`, `auditExcludeSeparatorCards`, `syncExcludeSeparatorCards`, and `findMappingForFolder`.

### Fixed

**Plain** :
- **Custom card reference key in cleanup**: note cleanup and alignment now respect a renamed card-reference frontmatter key.
- **Accurate download setting description**: clarified that downloaded binary attachments are not removed by *Undo the last sync*.
- **Sidebar search, live redraws & Trello client hardening**: sidebar filtering now searches command descriptions, unrelated file changes no longer trigger active-note refreshes, `Retry-After` headers are matched case-insensitively (ignoring blank values), and `requestTimeoutMs: 0` disables timeouts cleanly.

**Technical** :
- `core/staleProperties.ts`, `features/alignNotes.ts`, `commands/alignCommand.ts`, `features/syncNote.ts`, `main.ts`: wired `cardRefFrontmatterKey` through `AlignSettings` and `NoteSyncOptions`; logged redacted errors in `convergeCover`.
- `features/syncFolder.ts`, `features/syncVault.ts`, `features/attachmentSync.ts`, `core/cardViewModel.ts`, `commands/noteCommands.ts`, `ui/SidebarView.ts`, `trello/client.ts`: reused `attachmentsCardIndex`, added per-run `shortLinkCache`, extracted `formatLocalInputDate()`/`trelloCardUrl()`, reused `this.parse<T>()`, guarded `AbortSignal.timeout`, and scoped `metadataCache.on("changed")` to the active note.

## [1.27.0] - 2026-12-06 — Audit Report Automation, Conflict Diff & Per-Folder Undo

### Added

**Plain** :
- **Link report auto-check & match linking**: processed items tick automatically in the link report, and a new command pairs matching orphan cards and unlinked notes without creating duplicates.
- **Move misplaced notes in one pass**: list linked notes outside their card's mapped folder and move selected ones with undo support.
- **Clickable conflict review & per-folder undo**: clicking the conflict badge opens a metadata + body diff, and you can undo the last sync for a single folder with filterable bulk pickers.
- **Card shortcuts, due presets, log filters & JSON backup**: open or copy a note's Trello URL, set due date presets, filter/copy sync logs, and export or import settings safely without credentials.

**Technical** :
- `core/auditReportSelection.ts`, `core/similarity.ts`, `commands/auditReportCreateCommand.ts`: `checkReportKeys`, `matchReportOrphansAndNotes`, `scoreTitleMatch`, `linkMatchesFromAuditReport`, and `auditReportAutoCheck`.
- `core/locationPlan.ts`, `features/fixLocations.ts`: `auditCommands.fixMisplacedNotes` (`fix-misplaced-notes`) with `locationAllowSubfolders`.
- `main.ts`, `syncCommands.ts`, `ui/ConflictModal.ts`: `lastRunConflictPaths` tracking, `noteCommands.reviewConflicts`, and `ConflictMetadataDiff`.
- `core/syncHistory.ts`, `features/rollback.ts`, `ui/MultiSelectPickerModal.ts`, `ui/SyncActionPickerModal.ts`: `foldersInRun`, `actionMatchesFolder`, `undoRunForFolder`, and `renderFilterableSelectionList`.
- `core/cardViewModel.ts`, `core/journal.ts`, `core/settingsTransfer.ts`, `ui/SettingsTransferModal.ts`: card URL commands, `duePresetInputValue` (`quickDueHour`), `filterJournalEntries`/`formatJournalForCopy`, and credential-stripped JSON settings transfer.

## [1.26.1] — 2026-12-06

### Fixed

- **Plain:** **Obsidian plugin review fixes** — Removed the word "Obsidian" from the plugin description, used the active vault config folder path in the setup wizard, and cleaned up TypeScript, timer, and CSS lint warnings.
  **Technical:** Updated `manifest.json`/`package.json`/`README.md` description, `OnboardingModal.ts` (`app.vault.configDir`), `core/asyncUtil.ts` (avoid bare `setTimeout`), `core/sections.ts` & `settings/types.ts` (strict `unknown` narrowing), and removed `!important` in `styles.css`.

## [1.26.0] — 2026-12-06

### Added

- **Plain:** **Guided setup wizard & one-click OAuth** — A 3-step wizard walks new users through connecting Trello, picking a board, and starting safely in dry-run mode. Supports automatic token return via `obsidian://trello-vault-sync-auth`.
  **Technical:** `core/trelloAuth.ts`, `docs/auth.html` (GitHub Pages bridge with CSRF `state`), `ui/OnboardingModal.ts` (`open-setup-wizard`, `showOnboardingOnFirstRun`, `onboardingDismissed`), and settings `oauthExpiration`, `oauthReturnUrl`.
- **Plain:** **Multi-board support** — Register multiple Trello boards, map each folder to its own board, move cards across boards from the Card View (opt-in), and run link/location/change audits across all boards. Includes a new *"Add the board id to note references"* command.
  **Technical:** `core/boardResolve.ts`, `commands/boardPick.ts`, `commands/boardPrefixCommand.ts`, `settings.boards`, `FolderMapping.boardId`, `CardViewActions.moveToBoard`, and multi-board scoping in `syncFolder`, `syncVault`, and all audits (`auditBoardFilter`, `auditAskBoard`, `auditChangesCursors`).
- **Plain:** **Separator cards for sections** — New cards created from notes can be inserted directly under a matching heading/separator card (matched by subfolder or frontmatter property), either right after it or right before the next separator. Off by default.
  **Technical:** `core/sections.ts`, `features/listSections.ts`, `TrelloCard.pos`, and Mappings settings `separatorLabelName`, `separatorPlacement`, `sectionSource`, `sectionFrontmatterKey`.
- **Plain:** **Visual side-by-side conflict diff** — The conflict modal now highlights added, removed, and modified lines side by side with diff stats and a *"Show only differences"* filter.
  **Technical:** `core/lineDiff.ts` (LCS diff with large-note fallback) wired into `ui/ConflictModal.ts`.
- **Plain:** **Sidebar, context menus, status bar & UX polish** — Active-note status card, pinnable Quick actions, collapsible command sections, right-click menus on notes/folders, clickable status bar, instant Card View toggle (no restart), responsive mobile layouts, and multi-page Trello action history.
  **Technical:** `ui/SidebarView.ts` (`sidebarFavoriteCommandIds`, `sidebarCollapseSections`), `main.ts` (`showContextMenu`, `showStatusBar`, unconditional `CardView` registration), `TrelloClient.getActions` pagination (`changeLogMaxPages`), and responsive rules in `styles.css`.

### Changed

- **Plain:** **Field-by-field sync base (fixes issue #2 root cause)** — The sync now remembers the last synced state of each note/card pair and merges title, body, due date, and checklist items independently. A Trello comment no longer overwrites a local edit, and disjoint edits on both sides merge cleanly. Orphan bases are pruned automatically.
  **Technical:** `core/syncBase.ts`, `SyncDecision.fields` + `"merge"` direction, `PersistedData.syncBases` with `env` scoping and `pruneSyncBases()`, `useSyncBase` toggle (default on), and automatic base invalidation on unlink, card fate, or undo.
- **Plain:** **Lighter bundle & modular settings** — The offline changelog keeps only the 5 latest releases (~82 KB lighter `main.js`), with full history one click away in settings.
  **Technical:** `scripts/sync-changelog.mjs`, `settings/ChangelogTabRenderer.ts`, and split tab modules under `src/settings/tabs/*`; cleared Obsidian community validator warnings.

### Fixed

- **Plain:** **Multi-board safeguards** — Mappings pointing to a removed board or a foreign list are skipped with a clear error instead of silently falling back to the default board. Changing a mapping's board clears its list.
  **Technical:** `skipUnregisteredMapping` and `idBoard` guard in `features/syncFolder.ts`, `setMappingBoard` in `core/boardResolve.ts`, and cleaner abort/error handling in `syncFolder`/`syncVault`.
- **Plain:** **Cross-board label rules & move warnings** — Label ↔ property rules now apply only to default-board cards, and the cross-board move prompt lists labels/custom fields likely to be lost on the target board.
  **Technical:** `NoteSyncOptions.labelProperties.boardId` in `features/syncNote.ts`; `lostOnBoardMove` in `core/cardViewModel.ts` and `ui/CardView.ts`.
- **Plain:** **Board prefix & link audit accuracy** — *"Add the board id to note references"* now covers archived cards with fewer API calls, and the link audit resolves unprefixed notes against their folder's mapped board first.
  **Technical:** `fetchBoardsCards(..., "all")` in `commands/boardPrefixCommand.ts`; `LinkAuditOptions.mappings` in `features/auditLinks.ts`.

## [1.25.1] — 2026-10-23

### Fixed

- **Plain:** **Checklist ticks from Trello (issue #2)** — Checklist differences now count as real changes so the newer side wins instead of rolling back Trello ticks. Trailing spaces in item names are handled cleanly.
  **Technical:** `checklistsChanged` in `core/syncDecision.ts`, `resolveChecklists(..., winner)` and `checklistsDiffer` in `features/checklistSync.ts`, and single pre-decision `loadChecklists` in `features/syncNote.ts`.
- **Plain:** **Safer conflicts & atomic pushes** — Sub-syncs (labels, checklists, attachments, members, cover) pause during a conflict instead of mutating timestamps, and label updates are sent in a single request.
  **Technical:** `writesAllowed = !dryRun && direction !== "conflict"` in `features/syncNote.ts`, batched label target resolution in `writeCardFields`, and deferred `pushCheckItems`.
- **Plain:** **Non-destructive checklist & label writes** — Checklist updates rewrite only the checklist block in place (preserving Templater tags and text below), color-only labels are kept, and unknown local labels no longer trigger repeated card updates.
  **Technical:** `checklistSectionEnd` / `splitChecklistSection` / `insertChecklistSection` in `core/noteBody.ts`; `resolveLabelIds` and `labelIdsToWrite` in `features/syncNote.ts`.
- **Plain:** **Metadata timestamps & manual linking** — Copying Trello metadata into a note no longer bumps its `mtime`. Added *"Card wins after a manual link"* (on by default), normalized due-date comparisons, ignored ` (2)` collision suffixes, and prevented `trello_labels` from re-adding removed mapped labels.
  **Technical:** `{ keepMtime: true }` on metadata writes, `manualLinkCardWins` setting, `sameDue` instant comparison, `isCollisionVariant` in `core/fileName.ts`, and `propertyOwned` in `convergeLabelsOnMerge`.
- **Plain:** **Folder creation & migration safety nets** — Aborts card creation if board history fails to load, records `knownLinks` even when a single note fails, and skips conflicting key migrations with a warning instead of overwriting.
  **Technical:** `readCreationHistory` in `features/syncFolder.ts`, `deletedNotes.record` guard relaxed, and `conflictingMigrations` in `core/staleProperties.ts`.

## [1.25.0] — 2026-10-19

### Added

- **Plain:** **Auto-create Trello cards for unlinked notes** — Mapped folder sync can optionally create missing Trello cards for unlinked notes, with duplicate protection across active cards, archived cards, and board history.
  **Technical:** `core/cardHistoryMatch.ts`, settings `allowCreateCards` (default off) and `allowCreateCardOverride`, wired into `features/syncFolder.ts` with rollback support.

## [1.24.3] — 2026-10-19

### Fixed

- **Plain:** **Changelog viewer filtering & lists** — Plain/Technical filtering now handles all marker styles reliably, and indented bullet lists render cleanly instead of showing raw hyphens.
  **Technical:** Updated `parseChangelogVoiceBlocks`, `renderChangelogMarkdown`, and `filterAndGroupChangelog` in `src/core/changelog.ts`.

## [1.24.2] — 2026-10-19

### Fixed

- **Plain:** **Three defects found in real-vault testing** — Notes following a moved card now create missing destination folders, explicit pushes remove deleted mapped label values from the card, and *"Show only changed"* filters settings properly.
  **Technical:** `ObsidianVault.rename` calls `ensureParentFolder`, `features/syncNote.ts` passes `labelDirection` on forced push, and `SettingsTab.updateVisibility` filters on `tvs-setting--modified`.

## [1.24.1] — 2026-10-19

### Documentation & Onboarding

- **Plain:** **Onboarding & docs overhaul** — Added a quick *"First 10 minutes"* guide, *"The 5 commands to know"*, Card View visual preview, and community showcase templates.
  **Technical:** Updated `README.md`, added `docs/media/card-view-preview.svg`, `docs/media/README.md`, `docs/ACQUISITION_POSTS.md`, and `scripts/verify-real-test-vault.mjs`.

## [1.24.0] — 2026-10-18

### Added

- **Plain:** **Note cleanup & settings alignment** — Prune leftover Trello properties when features are turned off, automatically during sync or on demand via *"Clean up notes to match current settings"*, without changing file `mtime`.
  **Technical:** `core/staleProperties.ts` (12 categories), `features/alignNotes.ts` (`keepMtime`, `OperationGuard`, undoable), `commands/alignCommand.ts`, settings `cleanUpDuringSync`, `keyMigrations`, `obsoleteLabelPropertyKeys`, and inline cleanup banners in `SettingsTab`.

## [1.23.1] — 2026-10-18

### Fixed

- **Plain:** Internal code cleanup flagged by Obsidian's plugin review (no behavior change).
  **Technical:** Cleaned up timers, redundant casts, and unused imports across `core/asyncUtil.ts`, `trello/client.ts`, `main.ts`, `settings/`, and `ui/CardViewSectionsModal.ts`.

## [1.23.0] — 2026-10-18

### Added

- **Plain:** **Interactive Trello Card View** — Side panel that follows the active note and displays/edits title, description, cover, list, due date, labels, members, checklists, attachments, custom fields, and comments (no destructive deletions), with per-card section toggles.
  **Technical:** `ui/CardView.ts`, `features/cardViewData.ts` (1 request/card + cache), `features/cardViewActions.ts`, `core/cardViewModel.ts`, and the Card View settings tab.
- **Plain:** **Card fate & deleted-note protection** — Choose how notes react when a card is moved, archived, or deleted, and prevent deleted notes from being recreated on the next folder sync via an Ignored cards list.
  **Technical:** `core/cardFate.ts`, `features/noteFate.ts`, `goneCards.ts`, `unlinkNote.ts`, plus `knownLinks` and `ignoredCards` in `data.json`.
- **Plain:** **Label ↔ property mapping & unlink command** — Map Trello labels to note properties in both directions, unlink notes cleanly with undo support, and optionally write `trello_plugin_note_id`.
  **Technical:** `core/labelProperty.ts`, `unlink-active-note` command (`confirmUnlink`), and `writeTrelloPluginNoteId`.
- **Plain:** **Clearer settings UI** — Every setting shows its default, modified marker, and reset button, with a *"Show only changed"* filter, collapsible sub-settings, and an Expert settings block.
  **Technical:** `track()` in `SettingsTab`, `core/settingValue.ts`, and configurable settings replacing former fixed values.

### Changed

- **Plain:** **Clearer commands & settings** — Renamed commands to plain descriptions (ids/hotkeys unchanged), replaced legacy delete switches with explicit moved/archived/deleted rules, and removed arbitrary setting maximums.

### Fixed

- **Plain:** Deleted notes in synced folders are no longer recreated on the next sync, and cards moved between mapped lists no longer create duplicate notes.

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
