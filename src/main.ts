import { Menu, Notice, Plugin, TFile, TFolder, type TAbstractFile } from "obsidian";
import type { CommandContext } from "./commands/context";
import * as noteCommands from "./commands/noteCommands";
import { COMMANDS, type CommandDescriptor } from "./commands/registry";
import * as syncCommands from "./commands/syncCommands";
import { createCardFromActiveNote } from "./commands/createCardCommand";
import { decideAutoSync, type AutoSyncEvent } from "./core/autoSyncSchedule";
import { registeredBoards } from "./core/boardResolve";
import { cardLink } from "./core/cardViewModel";
import { ConcurrencyGate } from "./core/concurrencyGate";
import { excludeFolders, notesInFolder } from "./core/fileName";
import { errorMessage } from "./core/errorMessage";
import { configureYieldEvery } from "./core/asyncUtil";
import { appendJournalEntry, prefixDryRunMessage, type JournalEntry, type LogLevel } from "./core/journal";
import { OperationGuard } from "./core/operationGuard";
import { normalizePersistedData } from "./core/pluginData";
import type { IgnoredCards } from "./core/deletedNotes";
import { pruneSyncBases, scopedSyncBases, syncBaseEnv, type SyncBase, type SyncBaseStore } from "./core/syncBase";
import { activeMappings } from "./core/labelProperty";
import { sectionRulesFrom } from "./core/sections";
import { trelloPropertyKeys } from "./core/trelloProperties";
import { appendSyncRun, type SyncAction, type SyncRun } from "./core/syncHistory";
import {
	buildTrelloAuthorizeUrl,
	generateOAuthState,
	OBSIDIAN_AUTH_PROTOCOL_ACTION,
	parseOAuthCallbackParams,
} from "./core/trelloAuth";
import type { AuditOptions } from "./features/auditShared";
import type { FolderSyncOptions } from "./features/syncFolder";
import type { NoteSyncOptions } from "./features/syncNote";
import { ObsidianVault } from "./obsidian/ObsidianVault";
import { obsidianDownloadBinary, obsidianTransport } from "./obsidian/transport";
import { silentReporter, type NoteHandle, type Reporter } from "./obsidian/gateway";
import { TrelloVaultSyncSettingsTab } from "./settings/SettingsTab";
import { DEFAULT_SETTINGS, hasCredentials, normalizeSettings, type TrelloVaultSyncSettings } from "./settings/types";
import { redactSecrets, TrelloClient } from "./trello/client";
import { ProgressPanel } from "./ui/ProgressPanel";
import { CardView, VIEW_TYPE_TVS_CARD } from "./ui/CardView";
import { OnboardingModal } from "./ui/OnboardingModal";
import { SidebarView, VIEW_TYPE_TVS_SIDEBAR } from "./ui/SidebarView";

/** How an operation ended — `busy` means it was refused because the same one was already running. */
type RunOutcome = "done" | "error" | "aborted" | "busy";

export default class TrelloVaultSyncPlugin extends Plugin implements CommandContext {
	override settings: TrelloVaultSyncSettings = { ...DEFAULT_SETTINGS };
	vault!: ObsidianVault;
	journal: JournalEntry[] = [];
	history: SyncRun[] = [];
	/** Conflicts counted in the most recent sync run — in-memory only, see `CommandContext.lastRunConflicts`. */
	lastRunConflicts: number | null = null;
	/** Vault paths of notes that conflicted in recent sync runs — feeds the clickable conflict badge and "Review unresolved conflicts". */
	lastRunConflictPaths: string[] = [];
	/** Shared by every operation running at the same time — two that reach the same card take turns. Handed to the engines through `noteOptions()`. */
	readonly guard = new OperationGuard();
	/** Caps how many operations run together (setting `maxConcurrentOperations`); the next one waits for a slot. */
	private readonly gate = new ConcurrencyGate(() => this.settings.maxConcurrentOperations);
	/** Titles of the operations running or waiting for a slot — launching one that is already there is refused, not stacked. */
	private readonly pendingTitles = new Set<string>();
	/** Epoch ms of the last successful sync (manual or auto) — persisted in data.json, so the auto-sync timer survives a restart and a manual sync resets it. */
	lastSyncAt: number | null = null;
	private autoSyncPoll: number | null = null;
	private autoSyncPollSeconds = 0;
	/** See `PersistedData`: how a deleted note is told from a new card. Public so the settings tab can list and clear the ignored cards. */
	knownLinks: Record<string, string[]> = {};
	ignoredCards: IgnoredCards = {};
	/** See `PersistedData`: what each linked pair looked like after its last successful sync, by card id. */
	syncBases: Record<string, SyncBase> = {};
	/** Auto-syncs that ended in error in a row — `autoSyncPauseAfterFailures` pauses auto-sync when reached. */
	private autoSyncFailures = 0;
	/** Paused after too many failures; cleared by re-enabling auto-sync or by any successful sync. In memory: a restart retries. */
	private autoSyncPaused = false;
	/** Epoch ms when the latest operation ended — edits right after a sync are the sync's own writes, not the user's. */
	private lastRunEndedAt = 0;
	/** Pending "note changed" syncs, one debounce timer per note path. */
	private noteChangeTimers = new Map<string, number>();
	/** The panels of the operations currently on screen — torn down on unload. */
	private readonly panels = new Set<ProgressPanel>();
	/** Writes to `data.json` one after the other: operations finishing together must not interleave their writes. */
	private persistQueue: Promise<unknown> = Promise.resolve();
	/** Tracked ribbon icon elements (with their title, for proper native removal) — removed and rebuilt by `rebuildRibbon()` when settings change. */
	private configurableRibbonEls: { el: HTMLElement; title: string }[] = [];
	/** True once the first-run setup wizard has been completed or dismissed. */
	onboardingDismissed = false;
	/** Expected CSRF state nonce for the currently pending OAuth redirect (null when none is pending). */
	private pendingOAuthState: string | null = null;
	/** Currently open setup wizard modal, notified if an OAuth callback lands while it is open. */
	private activeOnboardingModal: OnboardingModal | null = null;
	/** Compact status indicator in Obsidian's bottom status bar. */
	private statusBarEl: HTMLElement | null = null;

	override async onload(): Promise<void> {
		this.registerView(VIEW_TYPE_TVS_SIDEBAR, (leaf) => new SidebarView(leaf, this));
		// Always register the card view so toggling cardView.enabled works immediately without restarting Obsidian.
		this.registerView(VIEW_TYPE_TVS_CARD, (leaf) => new CardView(leaf, this));

		const { settingsRaw, journal, history, lastSyncAt, knownLinks, ignoredCards, syncBases, onboardingDismissed } =
			normalizePersistedData(await this.loadData());
		this.lastSyncAt = lastSyncAt;
		this.knownLinks = knownLinks;
		this.ignoredCards = ignoredCards;
		this.syncBases = syncBases;
		this.onboardingDismissed = onboardingDismissed;
		this.settings = normalizeSettings(settingsRaw);
		configureYieldEvery(this.settings.yieldEveryNotes);
		this.journal = journal;
		this.history = history;
		this.vault = new ObsidianVault(
			this.app,
			() => this.settings.cardRefFrontmatterKey,
			() => this.settings.writeTrelloPluginNoteId,
		);
		this.addSettingTab(new TrelloVaultSyncSettingsTab(this.app, this));
		this.registerCommands();
		this.registerRibbon();
		this.registerOAuthHandler();
		this.registerContextMenus();
		this.initStatusBar();
		this.registerAutoSync();

		if (typeof this.app.workspace?.onLayoutReady === "function") {
			this.app.workspace.onLayoutReady(() => {
				if (this.settings.cardView.enabled && this.settings.cardView.openOnStartup) void this.openCardView();
				if (this.settings.showOnboardingOnFirstRun && !this.onboardingDismissed && !hasCredentials(this.settings)) {
					this.openOnboarding();
				}
			});
		}
	}

	override onunload(): void {
		for (const panel of [...this.panels]) panel.destroy();
		for (const timer of this.noteChangeTimers.values()) window.clearTimeout(timer);
	}

	async saveSettings(): Promise<void> {
		configureYieldEvery(this.settings.yieldEveryNotes);
		if (this.autoSyncPoll !== null && this.autoSyncPollSeconds !== this.settings.autoSyncCheckSeconds) this.armAutoSyncPoll();
		await this.persist();
		this.refreshSidebarViews();
		this.refreshCardViews();
		this.rebuildRibbon();
		this.updateStatusBar();
	}

	/** Writes settings, journal and sync history together into the plugin's own `data.json` — none of it a vault note (internal state, not a user-facing deliverable like the audit reports). */
	private persist(): Promise<void> {
		// The snapshot is taken when the write actually starts, so the last write always carries the newest state.
		const write = this.persistQueue.then(() =>
			this.saveData({
				settings: this.settings,
				journal: this.journal,
				history: this.history,
				lastSyncAt: this.lastSyncAt,
				knownLinks: this.knownLinks,
				ignoredCards: this.ignoredCards,
				syncBases: this.syncBases,
				onboardingDismissed: this.onboardingDismissed,
			}),
		);
		this.persistQueue = write.catch(() => undefined);
		return write;
	}

	/**
	 * Appends a completed run's actions to `history` — a no-op when nothing was written
	 * (dry run, or history disabled). In memory only: every sync command records inside
	 * `run()`, whose `finish` already writes `data.json` once at the end of the command
	 * (see `withJournal`) — persisting here too rewrote the whole file twice per sync.
	 */
	async recordSyncRun(scope: string, actions: SyncAction[]): Promise<void> {
		if (actions.length === 0) return;
		const run: SyncRun = { timestamp: new Date().toISOString(), scope, actions };
		this.history = appendSyncRun(this.history, run, this.settings.historyMaxRuns);
	}

	async setHistory(next: readonly SyncRun[]): Promise<void> {
		this.history = [...next];
		await this.persist();
	}

	/** Truly empties the journal (not just the sidebar's display) and persists it — see `CommandContext.clearJournal`. */
	async clearJournal(): Promise<void> {
		this.journal = [];
		await this.persist();
	}

	ignoredCardIds(): ReadonlySet<string> {
		return new Set(Object.keys(this.ignoredCards));
	}

	setLastRunConflicts(count: number, paths?: readonly string[]): void {
		this.lastRunConflicts = count;
		if (paths !== undefined) {
			this.lastRunConflictPaths = [...new Set(paths)];
		} else if (count === 0) {
			this.lastRunConflictPaths = [];
		}
		this.refreshSidebarViews();
		this.updateStatusBar();
	}

	addConflictPath(path: string): void {
		if (!this.lastRunConflictPaths.includes(path)) {
			this.lastRunConflictPaths = [...this.lastRunConflictPaths, path];
		}
		this.lastRunConflicts = Math.max(this.lastRunConflicts ?? 0, this.lastRunConflictPaths.length);
		this.refreshSidebarViews();
		this.updateStatusBar();
	}

	clearConflictPath(path: string): void {
		if (!this.lastRunConflictPaths.includes(path)) return;
		this.lastRunConflictPaths = this.lastRunConflictPaths.filter((entry) => entry !== path);
		this.lastRunConflicts = this.lastRunConflictPaths.length;
		this.refreshSidebarViews();
		this.updateStatusBar();
	}

	/** Reflects a settings change (settings tab, or the palette's dry-run toggle) in any open sidebar. */
	private refreshSidebarViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_TVS_SIDEBAR)) {
			if (leaf.view instanceof SidebarView) leaf.view.refresh();
		}
	}

	/** Redraws any open card view from its cache - a setting changed. */
	private refreshCardViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_TVS_CARD)) {
			if (leaf.view instanceof CardView) leaf.view.refresh();
		}
	}

	/** Opens the card view on the side chosen in the settings, or reveals it if already open. */
	async openCardView(): Promise<void> {
		if (!this.settings.cardView.enabled) {
			new Notice("The card view is turned off — turn it on in the plugin settings (Card view tab).");
			return;
		}
		const { workspace } = this.app;
		const existing = workspace.getLeavesOfType(VIEW_TYPE_TVS_CARD)[0];
		if (existing) {
			await workspace.revealLeaf(existing);
			return;
		}
		const leaf = this.settings.cardView.side === "left" ? workspace.getLeftLeaf(false) : workspace.getRightLeaf(false);
		if (!leaf) return;
		await leaf.setViewState({ type: VIEW_TYPE_TVS_CARD, active: true });
		await workspace.revealLeaf(leaf);
	}

	/**
	 * Ensures any sidebar leaf restored from workspace layout is fully loaded,
	 * woken up if deferred, instantiated as SidebarView if needed, and rendered.
	 */
	async ensureSidebarViewsLoaded(): Promise<void> {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_TVS_SIDEBAR)) {
			const leafWithDeferred = leaf as unknown as { loadIfDeferred?: () => Promise<void> };
			if (typeof leafWithDeferred.loadIfDeferred === "function") {
				await leafWithDeferred.loadIfDeferred();
			}
			if (!(leaf.view instanceof SidebarView) && typeof leaf.getViewState === "function" && typeof leaf.setViewState === "function") {
				await leaf.setViewState(leaf.getViewState());
			}
			if (leaf.view instanceof SidebarView) {
				leaf.view.refresh();
			}
		}
	}

	/** Opens the sidebar view, or reveals it if already open — never a second instance. */
	async activateSidebarView(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_TVS_SIDEBAR);
		if (existing.length > 0 && existing[0]) {
			await this.app.workspace.revealLeaf(existing[0]);
			return;
		}
		const leaf = this.app.workspace.getRightLeaf(false);
		if (!leaf) return;
		await leaf.setViewState({ type: VIEW_TYPE_TVS_SIDEBAR, active: true });
		await this.app.workspace.revealLeaf(leaf);
	}

	/**
	 * A client built from the single configured credential pair.
	 * Pass the active reporter so a rate-limit retry shows up in the panel
	 * instead of the sync looking stalled while it silently backs off.
	 */
	client(reporter: Reporter = silentReporter): TrelloClient {
		return new TrelloClient(
			{ apiKey: this.settings.apiKey, token: this.settings.token },
			obsidianTransport,
			{
				maxRetries: this.settings.maxRetries,
				baseDelayMs: this.settings.baseDelayMs,
				requestTimeoutMs: this.settings.requestTimeoutMs,
				maxBackoffDelayMs: this.settings.maxBackoffDelayMs,
				retryableStatusCodes: this.settings.retryableStatusCodes,
				actionsPageLimit: this.settings.changeLogPageSize,
				actionsMaxPages: this.settings.changeLogMaxPages,
				onRetry: ({ attempt, maxAttempts, delayMs, status }) =>
					reporter.log(
						"warn",
						`${status === 0 ? "Connection failed" : `Trello responded with ${status}`} — retrying in ${(delayMs / 1000).toFixed(1)}s (attempt ${attempt}/${maxAttempts})`,
					),
			},
		);
	}

	fetchBinary(
		url: string,
		signal?: AbortSignal,
		redactFrom?: (text: string) => string,
		headers?: Record<string, string>,
	): Promise<ArrayBuffer | null> {
		return obsidianDownloadBinary(url, signal, redactFrom, headers);
	}

	/**
	 * The header Trello's card-attachment download endpoint actually accepts —
	 * see `audits/AUDIT_attachment-download.md` for why the query string this
	 * plugin used before doesn't work. Built from `this.settings` directly
	 * since a full `TrelloClient` isn't needed just for this string. No
	 * quote-escaping: Trello's own key/token format is fixed-length hex
	 * (`apps.trello.com`'s own docs), never containing a `"`.
	 */
	private attachmentAuthHeaders(): Record<string, string> {
		return { Authorization: `OAuth oauth_consumer_key="${this.settings.apiKey}", oauth_token="${this.settings.token}"` };
	}

	/** The bases as the engines see them. With the setting off nothing is read and every write drops the pair's base, so re-enabling starts from a clean slate instead of an old base. */
	private syncBaseStore(): SyncBaseStore {
		const drop = (cardId: string) => void Reflect.deleteProperty(this.syncBases, cardId);
		if (!this.settings.useSyncBase) return { get: () => undefined, set: drop, drop };
		const { dueFrontmatterKey, checklistHeading, noteNameMaxLength } = this.settings;
		return scopedSyncBases(
			{ get: (cardId) => this.syncBases[cardId], set: (cardId, base) => void (this.syncBases[cardId] = base), drop },
			syncBaseEnv(dueFrontmatterKey, checklistHeading, noteNameMaxLength),
		);
	}

	noteOptions(force?: "pull" | "push", bypassConflict?: boolean): NoteSyncOptions {
		return {
			syncBase: this.syncBaseStore(),
			policy: this.settings.policy,
			marginMs: this.settings.marginSeconds * 1000,
			syncTitle: this.settings.syncTitle,
			maxNameLength: this.settings.noteNameMaxLength,
			syncDescription: this.settings.syncDescription,
			syncDue: this.settings.syncDue,
			syncLabels: this.settings.syncLabels,
			dryRun: this.settings.dryRun,
			labelsSyncMode: this.settings.labelsSyncMode,
			dueFrontmatterKey: this.settings.dueFrontmatterKey,
			labelsFrontmatterKey: this.settings.labelsFrontmatterKey,
			syncAttachments: this.settings.syncAttachments,
			syncLinkedCards: this.settings.syncLinkedCards,
			attachmentsFrontmatterKey: this.settings.attachmentsFrontmatterKey,
			linkedCardsFrontmatterKey: this.settings.linkedCardsFrontmatterKey,
			cardRefFrontmatterKey: this.settings.cardRefFrontmatterKey,
			syncChecklists: this.settings.syncChecklists,
			checklistHeading: this.settings.checklistHeading,
			syncCardCover: this.settings.syncCardCover,
			coverFrontmatterKey: this.settings.coverFrontmatterKey,
			preferLocalCover: this.settings.preferLocalCover,
			coverLocalFormat: this.settings.coverLocalFormat,
			syncMembers: this.settings.syncMembers,
			membersFrontmatterKey: this.settings.membersFrontmatterKey,
			syncCustomFields: this.settings.syncCustomFields,
			customFieldsFrontmatterKey: this.settings.customFieldsFrontmatterKey,
			fetchCardDetailsWithCards: this.settings.fetchCardDetailsWithCards,
			downloadAttachments: this.settings.downloadAttachments,
			preferLocalAttachments: this.settings.preferLocalAttachments,
			attachmentsLocalFormat: this.settings.attachmentsLocalFormat,
			attachmentsDestination: this.settings.attachmentsDestination,
			attachmentsFolder: this.settings.attachmentsFolder,
			attachmentsDownloadScope: this.settings.attachmentsDownloadScope,
			fetchBinary: (url, signal) =>
				this.fetchBinary(
					url,
					signal,
					(text) => redactSecrets(text, [this.settings.token, this.settings.apiKey]),
					this.attachmentAuthHeaders(),
				),
			cleanUpDuringSync: this.settings.cleanUpDuringSync,
			writeTrelloPluginNoteId: this.settings.writeTrelloPluginNoteId,
			obsoleteLabelPropertyKeys: this.settings.obsoleteLabelPropertyKeys,
			keyMigrations: this.settings.keyMigrations,
			guard: this.guard,
			...(this.settings.labelPropertySync && activeMappings(this.settings.labelPropertyMappings).length > 0
				? {
						labelProperties: {
							direction: this.settings.labelPropertyDirection,
							removeValues: this.settings.labelPropertyRemoveValues,
							mappings: activeMappings(this.settings.labelPropertyMappings),
							boardId: this.settings.boardId,
						},
					}
				: {}),
			...this.fateOptions(),
			trashBlockedFolders: this.settings.mappings
				.filter((mapping) => mapping.allowDeleteOverride === "off")
				.map((mapping) => mapping.folder),
			archiveRestoreOnUnarchive: this.settings.archiveFolderRestoreOnUnarchive,
			...(force ? { force } : {}),
			...(bypassConflict ? { bypassConflict } : {}),
		};
	}

	/** Every frontmatter key an "unlink" removes. */
	propertyKeys(): string[] {
		return trelloPropertyKeys(this.settings);
	}

	/** What the engines need to decide the fate of a note whose card moved, was archived or deleted. */
	private fateOptions() {
		return {
			cardFate: {
				onCardMoved: this.settings.onCardMoved,
				onCardArchived: this.settings.onCardArchived,
				onCardDeleted: this.settings.onCardDeleted,
				archiveFolder: this.settings.archiveFolder,
			},
			trelloPropertyKeys: this.propertyKeys(),
			mappedFolderByListId: new Map(
				this.settings.mappings.filter((mapping) => mapping.listId !== "").map((mapping) => [mapping.listId, mapping.folder]),
			),
		};
	}

	folderOptions(force?: "pull" | "push", bypassConflict?: boolean): FolderSyncOptions {
		return {
			...this.noteOptions(force, bypassConflict),
			...this.fateOptions(),
			archiveCreateMissing: this.settings.archiveFolderCreateMissing,
			adoptUnlinkedByName: this.settings.adoptUnlinkedNotesByName,
			deletedNotes: {
				rule: this.settings.onLinkedNoteDeleted,
				knownLinks: (listId) => new Set(this.knownLinks[listId] ?? []),
				ignoredIds: new Set(Object.keys(this.ignoredCards)),
				record: ({ listId, knownLinks, newlyIgnored, unignored }) => {
					this.knownLinks[listId] = knownLinks;
					for (const { id, name } of newlyIgnored) this.ignoredCards[id] = { name, since: new Date().toISOString().slice(0, 10) };
					for (const id of unignored) Reflect.deleteProperty(this.ignoredCards, id);
				},
			},
			allowCreate: this.settings.allowCreate,
			allowCreateCards: this.settings.allowCreateCards,
			sections: sectionRulesFrom(this.settings),
			separatorLabelName: this.settings.separatorLabelName,
			excludeSeparatorCards: this.settings.syncExcludeSeparatorCards,
			historyCardNames: new Set([
				...Object.values(this.ignoredCards).map((c) => c.name),
				...this.history.flatMap((run) =>
					run.actions.flatMap((action) => {
						if (action.kind === "trello-card") {
							return [action.previous.name, action.written.name].filter((n): n is string => Boolean(n));
						}
						return [];
					}),
				),
			]),
			boardId: this.settings.boardId,
			boards: this.settings.boards,
			cardRefFrontmatterKey: this.settings.cardRefFrontmatterKey,
			defaultTemplateName: this.settings.defaultTemplateName,
		};
	}

	auditOptions(kind?: "links" | "locations" | "changes"): AuditOptions {
		let reportPath = this.settings.reportPath;
		if (kind === "links") {
			reportPath = this.settings.linkAuditReportPath || this.settings.reportPath;
		} else if (kind === "locations") {
			reportPath = this.settings.locationAuditReportPath || this.settings.reportPath;
		} else if (kind === "changes") {
			reportPath = this.settings.changesReportPath || this.settings.reportPath;
		}
		const filter = this.settings.auditBoardFilter;
		return {
			scope: this.settings.scope,
			boardId: this.settings.boardId,
			boards: this.settings.boards,
			onlyBoardId: registeredBoards(this.settings).some((board) => board.id === filter) ? filter : "",
			reportPath,
			timestamp: new Date().toLocaleString("en-CA", { hour12: false }),
			excludedFolders: this.settings.excludedFolders,
			ignoredCardIds: this.ignoredCardIds(),
			reportLabels: {
				linkHeading: this.settings.linkReportHeading,
				locationHeading: this.settings.locationReportHeading,
				changesHeading: this.settings.changesReportHeading,
				orphanCardPrefix: this.settings.orphanCardGroupPrefix,
				phantomNotePrefix: this.settings.phantomNoteGroupPrefix,
				unlinkedNotePrefix: this.settings.unlinkedNoteGroupPrefix,
			},
			autoCreateReportNote: this.settings.autoCreateReportNote,
		};
	}

	private panel(title: string, background: boolean, onCancel?: () => void): Reporter {
		const visible = this.settings.showPanel && (!background || this.settings.autoSyncShowPanel);
		const base = visible ? this.buildPanel(title, onCancel) : silentReporter;
		return this.withJournal(base, title);
	}

	private buildPanel(title: string, onCancel?: () => void): ProgressPanel {
		const suffix = this.settings.dryRun ? " (dry run)" : "";
		const panel = new ProgressPanel({
			title: title + suffix,
			autoCloseMs: this.settings.panelAutoCloseSeconds * 1000,
			maxLogRows: this.settings.logMaxRows,
			onCancel,
			keepOpenOnError: this.settings.keepPanelOpenOnError,
			onDestroy: () => this.panels.delete(panel),
		});
		// Tracked so onunload() can tear them down: without this, a panel left open
		// (autoCloseMs: 0, or one still mid-sync) survives a plugin disable/reload
		// with no owner left to remove it.
		this.panels.add(panel);
		return panel;
	}

	/**
	 * Wraps a `Reporter` so every `log()` call also lands in the persistent
	 * journal — even with `showPanel: false`, since the journal is a separate,
	 * always-on record. Explicit method forwarding (not `{ ...base }`): `base`
	 * can be a `ProgressPanel` instance, whose methods live on the prototype
	 * and would be lost by a shallow spread.
	 */
	private withJournal(base: Reporter, title: string): Reporter {
		return {
			setTotal: (total) => base.setTotal(total),
			step: (label) => base.step(label),
			count: (key, value) => base.count(key, value),
			// Single point that sees every log() call plus `settings.dryRun` — the
			// only place a "[Dry-run]" prefix is ever added (core/journal.ts::prefixDryRunMessage),
			// so the panel, the in-memory journal and every sidebar copy stay in sync for free.
			log: (level, rawMessage) => {
				const message = prefixDryRunMessage(rawMessage, this.settings.dryRun, this.settings.dryRunLogPrefix);
				base.log(level, message);
				// The shared journal mixes lines from every running operation: name the source only when that is ambiguous.
				const source = this.gate.active > 1 ? title : undefined;
				this.journal = appendJournalEntry(
					this.journal,
					source ? { level, message, source } : { level, message },
					this.settings.logMaxRows,
				);
				this.appendJournalToSidebars(level, message, source);
			},
			// Written to disk once per finished command, not once per log() call
			// — a sync can emit dozens of log lines, one disk write per line would be wasteful.
			// Fire-and-forget: onunload() doesn't await this, so a plugin disable in the
			// instant right after finish() could lose that last write — acceptable, the
			// journal is best-effort operational history, not data the user relies on.
			finish: (outcome, summary) => {
				base.finish(outcome, summary);
				void this.persist();
			},
		};
	}

	private appendJournalToSidebars(level: LogLevel, message: string, source?: string): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_TVS_SIDEBAR)) {
			if (leaf.view instanceof SidebarView) leaf.view.appendJournalEntry(level, message, source);
		}
	}

	activeNote(): NoteHandle | null {
		const file = this.app.workspace.getActiveFile();
		if (!(file instanceof TFile) || file.extension !== "md") {
			new Notice("No active note.");
			return null;
		}
		return this.vault.noteAt(file.path);
	}

	isSyncing(): boolean {
		return this.pendingTitles.size > 0;
	}

	/**
	 * Guard every command behind usable settings. Each command still builds its
	 * own client via `this.client(reporter)` once its panel/reporter exists —
	 * this only checks the settings, it never constructs a client.
	 */
	ready(needsBoard = false): boolean {
		if (!hasCredentials(this.settings)) {
			new Notice("Trello Vault Sync: set the key and token in the plugin settings.");
			return false;
		}
		if (needsBoard && this.settings.boardId.trim() === "") {
			new Notice("Trello Vault Sync: set the board id in the plugin settings.");
			return false;
		}
		return true;
	}

	/**
	 * Run a command body with its own panel, one error path and one summary notice.
	 * Operations run side by side (up to `maxConcurrentOperations`), each with its own
	 * panel and cancel button; launching one never cancels another.
	 * The Cancel button is shown by default. `cancellable: false` is reserved for
	 * bodies that make no network call and run no unbounded loop — there, the
	 * button would have nothing to actually stop, so showing it would just risk a
	 * falsely reported "Cancelled." over a change that landed anyway.
	 */
	async run(
		title: string,
		body: (reporter: Reporter, signal: AbortSignal) => Promise<string>,
		opts: { cancellable?: boolean; countsAsSync?: boolean } = {},
	): Promise<void> {
		await this.execute(title, body, opts);
	}

	/** Launches Trello OAuth authorization in the user's browser. */
	startTrelloOAuth(): void {
		if (!this.settings.apiKey.trim()) {
			new Notice("Trello Vault Sync: enter your Trello API key before authorizing.");
			return;
		}
		const returnUrl = this.settings.oauthReturnUrl.trim();
		const state = returnUrl ? generateOAuthState() : undefined;
		this.pendingOAuthState = state ?? null;
		const url = buildTrelloAuthorizeUrl({
			apiKey: this.settings.apiKey,
			expiration: this.settings.oauthExpiration,
			returnUrl,
			state,
		});
		window.open(url, "_blank", "noopener");
		new Notice(
			returnUrl
				? "Approve access in your browser — Trello will send the token back to Obsidian automatically."
				: "Approve access in your browser, then copy the token shown by Trello and paste it into the Token field.",
		);
	}

	/** Opens the guided 3-step setup wizard modal. */
	openOnboarding(): void {
		const modal = new OnboardingModal(this.app, this, () => {
			if (this.activeOnboardingModal === modal) this.activeOnboardingModal = null;
			if (!this.onboardingDismissed) {
				this.onboardingDismissed = true;
				void this.persist();
			}
		});
		this.activeOnboardingModal = modal;
		modal.open();
	}

	/** Registers `obsidian://trello-vault-sync-auth` so a static OAuth callback bridge can return tokens directly. */
	private registerOAuthHandler(): void {
		if (typeof this.registerObsidianProtocolHandler !== "function") return;
		this.registerObsidianProtocolHandler(OBSIDIAN_AUTH_PROTOCOL_ACTION, (params) => {
			void this.handleOAuthCallback(params);
		});
	}

	async handleOAuthCallback(params: Record<string, string | undefined>): Promise<void> {
		const expectedState = this.pendingOAuthState;
		const parsed = parseOAuthCallbackParams(params, expectedState);
		this.pendingOAuthState = null;
		if (!parsed.ok) {
			new Notice(`❌ ${parsed.message}`);
			return;
		}
		this.settings.token = parsed.token;
		if (parsed.apiKey && !this.settings.apiKey.trim()) {
			this.settings.apiKey = parsed.apiKey;
		}
		await this.saveSettings();
		new Notice("✅ Trello authorization token saved.");
		this.activeOnboardingModal?.onOAuthTokenReceived();
	}

	/** Adds contextual Trello actions to Obsidian's right-click menu on notes and mapped folders. */
	private registerContextMenus(): void {
		if (typeof this.app.workspace?.on !== "function" || typeof this.registerEvent !== "function") return;
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu: Menu, file: TAbstractFile) => {
				this.populateFileMenu(menu, file);
			}),
		);
	}

	private populateFileMenu(menu: Menu, file: TAbstractFile): void {
		if (!this.settings.showContextMenu || !hasCredentials(this.settings)) return;

		if (file instanceof TFile && file.extension === "md") {
			const note = this.vault.noteAt(file.path);
			if (!note) return;
			const ref = this.vault.getCardRef(note);
			menu.addSeparator();
			if (ref) {
				menu.addItem((item) =>
					item
						.setTitle("Trello: Sync this note with its card")
						.setIcon("refresh-cw")
						.onClick(() => void noteCommands.syncNoteAt(this, note)),
				);
				menu.addItem((item) =>
					item
						.setTitle("Trello: Open card on Trello")
						.setIcon("external-link")
						.onClick(() => {
							const url = cardLink(`https://trello.com/c/${encodeURIComponent(ref.cardId)}`, this.settings.cardView.openLinksIn);
							window.open(url, "_blank", "noopener");
						}),
				);
				menu.addItem((item) =>
					item
						.setTitle("Trello: Copy card URL")
						.setIcon("copy")
						.onClick(() => {
							const url = `https://trello.com/c/${encodeURIComponent(ref.cardId)}`;
							void navigator.clipboard?.writeText(url).then(
								() => new Notice("Trello card URL copied to clipboard."),
								() => new Notice("Could not copy Trello card URL to clipboard."),
							);
						}),
				);
				if (this.settings.cardView.enabled) {
					menu.addItem((item) =>
						item
							.setTitle("Trello: Open the card view")
							.setIcon("square-kanban")
							.onClick(() => void this.openCardView()),
					);
				}
			} else {
				menu.addItem((item) =>
					item
						.setTitle("Trello: Link to a card...")
						.setIcon("link-2")
						.onClick(() => {
							void this.app.workspace.openLinkText(file.path, "", false).then(() => noteCommands.linkActivePick(this));
						}),
				);
				menu.addItem((item) =>
					item
						.setTitle("Trello: Create a card from this note")
						.setIcon("plus-circle")
						.onClick(() => {
							void this.app.workspace.openLinkText(file.path, "", false).then(() => createCardFromActiveNote(this));
						}),
				);
			}
			return;
		}

		if (file instanceof TFolder) {
			const mapping = this.settings.mappings.find((m) => m.folder === file.path);
			if (!mapping) return;
			menu.addSeparator();
			menu.addItem((item) =>
				item
					.setTitle("Trello: Sync this folder with its list")
					.setIcon("folder-sync")
					.onClick(() => void syncCommands.runMapping(this, mapping)),
			);
		}
	}

	private initStatusBar(): void {
		if (typeof this.addStatusBarItem !== "function") return;
		this.statusBarEl = this.addStatusBarItem();
		this.statusBarEl.addClass("tvs-status-bar");
		this.statusBarEl.addEventListener("click", () => {
			if (!hasCredentials(this.settings)) {
				this.openOnboarding();
			} else if (
				this.settings.showConflictIndicator &&
				(this.lastRunConflicts ?? 0) > 0 &&
				this.lastRunConflictPaths.length > 0
			) {
				void noteCommands.reviewConflicts(this);
			} else {
				void this.activateSidebarView();
			}
		});
		this.updateStatusBar();
	}

	private updateStatusBar(): void {
		const el = this.statusBarEl;
		if (!el) return;
		if (!this.settings.showStatusBar) {
			el.addClass("is-hidden");
			return;
		}
		el.removeClass("is-hidden");
		el.removeClass("is-warn");
		if (!hasCredentials(this.settings)) {
			el.setText("Trello: Setup");
			el.setAttribute("aria-label", "Click to open Trello Vault Sync setup wizard");
			el.addClass("is-warn");
			return;
		}
		if (this.isSyncing()) {
			el.setText("Trello: Syncing...");
			el.setAttribute("aria-label", "Trello sync in progress — click to open sidebar");
			return;
		}
		if (this.settings.dryRun) {
			el.setText("Trello: Dry run");
			el.setAttribute("aria-label", "Dry run (simulation) mode is active — click to open sidebar");
			el.addClass("is-warn");
			return;
		}
		const conflicts = this.lastRunConflicts ?? 0;
		if (this.settings.showConflictIndicator && conflicts > 0) {
			el.setText(`Trello: ⚠ ${conflicts} conflict${conflicts === 1 ? "" : "s"}`);
			el.setAttribute(
				"aria-label",
				this.lastRunConflictPaths.length > 0
					? "Unresolved Trello sync conflicts — click to review"
					: "Unresolved Trello sync conflicts — click to open sidebar",
			);
			el.addClass("is-warn");
			return;
		}
		if (this.autoSyncPaused) {
			el.setText("Trello: Auto-sync paused");
			el.setAttribute("aria-label", "Auto-sync paused after repeated failures — click to open sidebar");
			el.addClass("is-warn");
			return;
		}
		const when = this.lastSyncAt
			? `Last sync: ${new Date(this.lastSyncAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
			: "No sync yet this session";
		el.setText("Trello: Ready");
		el.setAttribute("aria-label", `${when} — click to open sidebar`);
	}

	/** Removes stale `syncBases` entries whose card id is no longer linked to any note in the vault. */
	pruneOrphanSyncBases(): number {
		if (!this.vault || Object.keys(this.syncBases).length === 0) return 0;
		const activeIds = new Set<string>();
		for (const note of this.vault.listNotes("")) {
			const ref = this.vault.getCardRef(note);
			if (ref) activeIds.add(ref.cardId);
		}
		return pruneSyncBases(this.syncBases, activeIds);
	}

	/** `run()` plus what auto-sync needs: the operation's outcome, and whether it is a background one. */
	private async execute(
		title: string,
		body: (reporter: Reporter, signal: AbortSignal) => Promise<string>,
		{
			cancellable = true,
			countsAsSync = false,
			background = false,
		}: { cancellable?: boolean; countsAsSync?: boolean; background?: boolean } = {},
	): Promise<RunOutcome> {
		if (this.pendingTitles.has(title)) {
			if (!background && this.settings.showQueueNotices) new Notice(`Trello Vault Sync: "${title}" is already running — wait for it to finish.`);
			return "busy";
		}
		this.pendingTitles.add(title);
		this.updateStatusBar();
		let release: (() => void) | null = null;
		try {
			const mustWait = this.gate.waiting > 0 || this.gate.active >= this.settings.maxConcurrentOperations;
			if (mustWait && !background && this.settings.showQueueNotices) {
				new Notice(`Trello Vault Sync: "${title}" is queued — ${this.gate.active} operation(s) running.`);
			}
			release = await this.gate.acquire();
			return await this.executeInSlot(title, body, cancellable, countsAsSync, background);
		} finally {
			release?.();
			this.pendingTitles.delete(title);
			this.lastRunEndedAt = Date.now();
			// Nothing running or waiting any more: the next busy period starts with a clean slate.
			if (this.pendingTitles.size === 0) this.guard.resetClaims();
			this.updateStatusBar();
		}
	}

	private async executeInSlot(
		title: string,
		body: (reporter: Reporter, signal: AbortSignal) => Promise<string>,
		cancellable: boolean,
		countsAsSync: boolean,
		background: boolean,
	): Promise<RunOutcome> {
		const quiet = background && !this.settings.autoSyncShowPanel;
		const prefix = background ? "Auto-sync: " : "";
		const controller = new AbortController();
		const reporter = this.panel(title, background, cancellable ? () => controller.abort() : undefined);
		try {
			const summary = await body(reporter, controller.signal);
			if (controller.signal.aborted) {
				reporter.finish("aborted", "Cancelled.");
				new Notice("Trello Vault Sync: sync cancelled.");
				return "aborted";
			}
			if (countsAsSync && !this.settings.dryRun) this.markSyncSucceeded();
			reporter.finish("done", summary);
			if (!quiet && this.settings.showSuccessNotices) new Notice(`✅ ${prefix}${summary}`);
			return "done";
		} catch (error) {
			if (controller.signal.aborted) {
				reporter.finish("aborted", "Cancelled.");
				new Notice("Trello Vault Sync: sync cancelled.");
				return "aborted";
			}
			const message = errorMessage(error);
			reporter.log("error", message);
			reporter.finish("error", message);
			new Notice(`❌ ${prefix}${message}`);
			console.error("[trello-vault-sync]", error);
			return "error";
		}
	}

	/** A sync finished cleanly: restart the auto-sync timer from now, prune orphan sync bases, and lift a failure pause. */
	private markSyncSucceeded(): void {
		this.lastSyncAt = Date.now();
		this.autoSyncFailures = 0;
		this.pruneOrphanSyncBases();
		if (this.autoSyncPaused) {
			this.autoSyncPaused = false;
		}
		this.refreshSidebarViews();
		this.updateStatusBar();
	}

	/** What the sidebar shows next to its auto-sync switch. */
	autoSyncState(): "off" | "on" | "paused" {
		if (!this.settings.autoSyncEnabled) return "off";
		return this.autoSyncPaused ? "paused" : "on";
	}

	/** Palette command and sidebar switch: turning auto-sync on also lifts a failure pause. */
	async setAutoSyncEnabled(enabled: boolean): Promise<void> {
		this.settings.autoSyncEnabled = enabled;
		this.autoSyncPaused = false;
		this.autoSyncFailures = 0;
		await this.saveSettings();
	}

	private registerCommands(): void {
		for (const command of COMMANDS) {
			this.addCommand({
				id: command.id,
				name: command.name,
				callback: () => command.run(this),
			});
		}

		this.addCommand({
			id: "toggle-auto-sync",
			name: "Toggle auto-sync",
			callback: async () => {
				await this.setAutoSyncEnabled(!this.settings.autoSyncEnabled);
				new Notice(`Auto-sync ${this.settings.autoSyncEnabled ? "enabled" : "disabled"}.`);
			},
		});

		this.addCommand({
			id: "toggle-dry-run",
			name: "Turn test mode (dry-run) on or off",
			callback: () => noteCommands.toggleDryRun(this),
		});

		this.addCommand({
			id: "open-setup-wizard",
			name: "Open the setup wizard",
			callback: () => this.openOnboarding(),
		});
	}

	private registerRibbon(): void {
		this.rebuildRibbon();
	}

	/**
	 * Re-reads `settings.ribbonCommandIds` and replaces the configurable ribbon
	 * icons accordingly — called after every settings save so a change made in
	 * the settings tab shows up without restarting Obsidian. An id no longer in
	 * `COMMANDS` (settings saved by an older version, a command since removed)
	 * is skipped rather than treated as an error: unlike the old hardcoded list,
	 * this one is user data, not a dev-time invariant.
	 */
	private rebuildRibbon(): void {
		for (const { el, title } of this.configurableRibbonEls) this.removeRibbonIconEl(el, title);
		this.configurableRibbonEls = this.settings.ribbonCommandIds
			.map((id) => COMMANDS.find((entry) => entry.id === id))
			.filter((command): command is CommandDescriptor => command !== undefined)
			.map((command) => {
				const el = this.addRibbonIcon(command.icon, command.name, () => command.run(this));
				const customColor = this.settings.ribbonIconColors[command.id];
				if (customColor) {
					el.style.color = customColor;
					el.style.setProperty("--icon-color", customColor);
					el.style.setProperty("--ribbon-icon-color", customColor);
					const svg = el.querySelector?.("svg") ?? null;
					if (svg) {
						svg.style.color = customColor;
						if (typeof svg.style.setProperty === "function") {
							svg.style.setProperty("stroke", customColor);
						}
					}
				}
				return { el, title: command.name };
			});
	}

	/**
	 * Detaches a ribbon icon and purges it from Obsidian's own ribbon registry.
	 * `el.remove()` alone only hides the icon until the next workspace layout pass:
	 * since some Obsidian version, `app.workspace.leftRibbon` keeps its own list of
	 * every icon ever added (keyed `"pluginId:title"`, with a `hidden` flag — this is
	 * what backs the built-in right-click "Hide icon" feature) and re-inserts any
	 * entry that's still registered and not marked hidden, silently undoing a plain
	 * `.remove()`. `removeRibbonAction` is how the icon actually gets forgotten.
	 * It's not part of the public Plugin API, so this is wrapped defensively — if a
	 * future Obsidian release changes its shape, this quietly no-ops and the icon
	 * falls back to disappearing only after a restart, same as before this fix.
	 */
	private removeRibbonIconEl(el: HTMLElement, title: string): void {
		el.remove();
		try {
			const leftRibbon = (
				this.app.workspace as unknown as {
					leftRibbon?: { removeRibbonAction?: (id: string) => void };
				}
			).leftRibbon;
			leftRibbon?.removeRibbonAction?.(`${this.manifest.id}:${title}`);
		} catch {
			// Best-effort only — see doc comment above.
		}
	}

	/**
	 * Wires the two possible auto-sync triggers, once, for the plugin's whole
	 * lifetime — `registerInterval`/`registerDomEvent` tear both down automatically
	 * on unload, so there is nothing to clean up when a setting changes: every
	 * tick re-reads `this.settings` live, `decideAutoSync` (pure) does the
	 * actual gating. This means disabling auto-sync, or changing its interval,
	 * takes effect on the very next tick — no reload needed.
	 */
	private registerAutoSync(): void {
		this.armAutoSyncPoll();
		this.registerDomEvent(window, "focus", () => void this.checkAutoSync("focus"));
		this.registerEvent(this.app.vault.on("modify", (file) => this.onNoteModified(file)));
		// Layout-ready, not onload() itself: the workspace (active file, panes)
		// isn't settled yet inside onload(), and a sync that fires before it is
		// would race Obsidian's own startup.
		this.app.workspace.onLayoutReady(() => {
			void this.ensureSidebarViewsLoaded();
			void this.checkAutoSync("startup");
		});
	}

	/** (Re)starts the periodic auto-sync check at the configured pace; a previous timer is stopped first. */
	private armAutoSyncPoll(): void {
		if (this.autoSyncPoll !== null) window.clearInterval(this.autoSyncPoll);
		this.autoSyncPollSeconds = this.settings.autoSyncCheckSeconds;
		this.autoSyncPoll = window.setInterval(() => void this.checkAutoSync("interval"), this.autoSyncPollSeconds * 1000);
		this.registerInterval(this.autoSyncPoll);
	}

	/** Whether `event` is one of the triggers the user turned on — a plain lookup, not a fixed enum, so a 4th trigger kind is just one more setting and one more branch here. */
	private isAutoSyncTriggerEnabled(event: AutoSyncEvent): boolean {
		switch (event) {
			case "interval":
				return this.settings.autoSyncOnInterval;
			case "focus":
				return this.settings.autoSyncOnFocus;
			case "startup":
				return this.settings.autoSyncOnStartup;
			case "note-change":
				return this.settings.autoSyncOnNoteChange;
		}
	}

	/**
	 * "Sync a linked note after I edit it": debounced per note, so a typing
	 * burst becomes one sync once the note has been quiet for
	 * `autoSyncNoteChangeDelaySeconds`. Edits during a sync, or just after, are
	 * the sync's own writes (pull, rename) and are ignored.
	 */
	private onNoteModified(file: unknown): void {
		if (!this.settings.autoSyncEnabled || !this.settings.autoSyncOnNoteChange) return;
		if (!(file instanceof TFile) || file.extension !== "md") return;
		if (this.isSyncing() || Date.now() - this.lastRunEndedAt < this.settings.ownWriteGraceMs) return;
		const inScope = excludeFolders(notesInFolder([file], this.settings.scope), this.settings.excludedFolders);
		if (inScope.length === 0) return;

		const path = file.path;
		const pending = this.noteChangeTimers.get(path);
		if (pending !== undefined) window.clearTimeout(pending);
		this.noteChangeTimers.set(
			path,
			window.setTimeout(() => {
				this.noteChangeTimers.delete(path);
				void this.runNoteChangeSync(path);
			}, this.settings.autoSyncNoteChangeDelaySeconds * 1000),
		);
	}

	private async runNoteChangeSync(path: string): Promise<void> {
		const note = this.vault.noteAt(path);
		if (!note || !this.vault.getCardRef(note)) return;
		if (!this.autoSyncAllowed("note-change")) return;
		await this.inBackground((ctx) => noteCommands.syncNoteAt(ctx, note));
	}

	/** Shared gate for every trigger. A single-note sync ignores `lastSyncAt`: its own floor is the edit debounce. */
	private autoSyncAllowed(event: AutoSyncEvent): boolean {
		// No credentials yet: stay silent — `ready()` would otherwise pop a notice on every tick.
		if (!hasCredentials(this.settings)) return false;
		const decision = decideAutoSync({
			enabled: this.settings.autoSyncEnabled,
			triggerEnabled: this.isAutoSyncTriggerEnabled(event),
			event,
			now: Date.now(),
			lastRunAt: event === "note-change" ? null : this.lastSyncAt,
			syncing: this.isSyncing(),
			intervalMinutes: this.settings.autoSyncIntervalMinutes,
			minIdleSeconds: this.settings.autoSyncMinIdleSeconds,
			online: navigator.onLine,
			paused: this.autoSyncPaused,
			hidden: document.hidden,
			onlyWhenVisible: this.settings.autoSyncOnlyWhenVisible,
		});
		return decision.action === "run";
	}

	/**
	 * Runs `body` as an automatic sync (quiet by default) and counts its failures toward the pause threshold.
	 * `body` gets a context whose `run()` marks each operation as a background one and records its outcome —
	 * per call, so a manual operation running at the same time cannot be mistaken for it.
	 */
	private async inBackground(
		body: (ctx: this, lastOutcome: () => RunOutcome | undefined) => Promise<void>,
	): Promise<void> {
		const outcomes: RunOutcome[] = [];
		const lastOutcome = () => outcomes[outcomes.length - 1];
		const ctx = new Proxy(this, {
			get: (target, key) => {
				if (key === "run") {
					return async (
						title: string,
						runBody: (reporter: Reporter, signal: AbortSignal) => Promise<string>,
						opts: { cancellable?: boolean; countsAsSync?: boolean } = {},
					): Promise<void> => {
						outcomes.push(await target.execute(title, runBody, { ...opts, background: true }));
					};
				}
				const value: unknown = Reflect.get(target, key, target);
				return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
			},
		});
		await body(ctx, lastOutcome);
		if (lastOutcome() === "error") this.recordAutoSyncFailure();
		else if (lastOutcome() === "done") this.autoSyncFailures = 0;
	}

	private recordAutoSyncFailure(): void {
		this.autoSyncFailures++;
		const limit = this.settings.autoSyncPauseAfterFailures;
		if (limit > 0 && this.autoSyncFailures >= limit && !this.autoSyncPaused) {
			this.autoSyncPaused = true;
			new Notice(
				`Trello Vault Sync: auto-sync paused after ${this.autoSyncFailures} failed runs in a row. ` +
					"A successful manual sync, or switching auto-sync off and on, resumes it.",
			);
			this.refreshSidebarViews();
		}
	}

	private async checkAutoSync(event: AutoSyncEvent): Promise<void> {
		if (!this.autoSyncAllowed(event)) return;
		const { autoSyncScopeMappings: mappings, autoSyncScopeVault: vault } = this.settings;
		if (!mappings && !vault) return;

		// Mapped folders first — it's the only one of the two that can create a
		// note — then the whole vault, so a note just created above is already
		// linked and gets picked up by the same run. With both on, the vault pass
		// skips the mapped folders: they were just synced, a second pass would
		// only spend Trello requests. A failed folder pass stops there.
		await this.inBackground(async (ctx, lastOutcome) => {
			if (mappings) await syncCommands.syncAllMappings(ctx);
			if (vault && (!mappings || lastOutcome() === "done")) {
				await syncCommands.syncAllLinked(ctx, undefined, { skipMappedFolders: mappings });
			}
		});
	}
}
