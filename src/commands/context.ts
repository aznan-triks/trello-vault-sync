import type { App } from "obsidian";
import type { JournalEntry } from "../core/journal";
import type { OperationGuard } from "../core/operationGuard";
import type { SyncAction, SyncRun } from "../core/syncHistory";
import type { AuditOptions } from "../features/auditShared";
import type { FolderSyncOptions } from "../features/syncFolder";
import type { NoteSyncOptions } from "../features/syncNote";
import type { CardRefStore, NoteHandle, Reporter, TemplateResolver, VaultGateway } from "../obsidian/gateway";
import type { TrelloVaultSyncSettings } from "../settings/types";
import type { TrelloClient } from "../trello/client";

/**
 * Everything a command handler needs from the plugin, without depending on the
 * `Plugin` subclass itself — lets `src/commands/*.ts` stay about "what a command
 * does" instead of "how the plugin is wired".
 */
export interface CommandContext {
	readonly app: App;
	readonly vault: VaultGateway & CardRefStore & TemplateResolver;
	readonly settings: TrelloVaultSyncSettings;
	/** In-memory log history, oldest first, capped — survives the floating panel closing. */
	readonly journal: readonly JournalEntry[];
	/**
	 * Truly empties the persisted journal (not just its on-screen display) — optional so
	 * existing `CommandContext` test fixtures that never exercise "Clear display" don't
	 * need to implement it; `SidebarView` falls back to a display-only clear without it.
	 */
	clearJournal?(): Promise<void>;
	/**
	 * Conflicts counted in the most recent sync run's stats (`syncFolder`/`syncVault`),
	 * or `null` before any run this session — in-memory only, not persisted across reload
	 * (a conflict is a transient decision outcome, not a stored fact).
	 * Feeds the sidebar's conflict badge, gated by `settings.showConflictIndicator`.
	 */
	readonly lastRunConflicts?: number | null;
	/** Vault paths of notes that conflicted during the most recent sync run(s) — in-memory only. */
	readonly lastRunConflictPaths?: readonly string[];
	/** Records the last run's conflict count (and optional note paths) — called from `syncCommands.ts` after each vault/mapping sync. */
	setLastRunConflicts?(count: number, paths?: readonly string[]): void;
	/** Records one conflicted note path (e.g. from a single-note sync). */
	addConflictPath?(path: string): void;
	/** Removes one resolved/cleanly-synced note path from the unresolved-conflict list. */
	clearConflictPath?(path: string): void;
	/** Epoch ms of the last successful sync (manual or auto), or `null` before any sync. */
	readonly lastSyncAt?: number | null;
	/** Cards whose note the user deleted and chose to stop recreating: never offered as orphan cards. */
	ignoredCardIds?(): ReadonlySet<string>;
	/** Completed sync runs, oldest first, capped at `settings.historyMaxRuns` — feeds "Show the sync history" / "Undo the last sync". */
	readonly history: readonly SyncRun[];
	/** Appends a completed run's actions to `history` (a no-op when `actions` is empty) — in memory; the enclosing `run()` persists once when it finishes. */
	recordSyncRun(scope: string, actions: SyncAction[]): Promise<void>;
	/** Replaces `history` wholesale — how "Undo the last sync"/"Undo the last sync of this note" consume a run after applying it. */
	setHistory(next: readonly SyncRun[]): Promise<void>;
	/** Shared by every operation running at the same time — see `OperationGuard`. Optional so test contexts needn't stub it. */
	readonly guard?: OperationGuard;
	client(reporter?: Reporter): TrelloClient;
	/** Downloads a url's bytes — `null` on anything short of success. `redactFrom` masks secrets out of a failure's console warning; `headers` carries request headers (e.g. `Authorization`) — see `obsidianDownloadBinary` for why a card attachment download needs one. Both omitted for a public url (a Trello avatar) with nothing to redact and no auth needed. */
	fetchBinary(
		url: string,
		signal?: AbortSignal,
		redactFrom?: (text: string) => string,
		headers?: Record<string, string>,
	): Promise<ArrayBuffer | null>;
	run(
		title: string,
		body: (reporter: Reporter, signal: AbortSignal) => Promise<string>,
		/** `countsAsSync`: a clean finish restarts the auto-sync timer (full folder/vault syncs only). */
		opts?: { cancellable?: boolean; countsAsSync?: boolean },
	): Promise<void>;
	activeNote(): NoteHandle | null;
	/** Whether at least one operation (manual or auto) is running right now. */
	isSyncing(): boolean;
	ready(needsBoard?: boolean): boolean;
	noteOptions(force?: "pull" | "push", bypassConflict?: boolean): NoteSyncOptions;
	folderOptions(force?: "pull" | "push", bypassConflict?: boolean): FolderSyncOptions;
	auditOptions(kind?: "links" | "locations" | "changes"): AuditOptions;
	activateSidebarView(): Promise<void>;
	/** Opens (or reveals) the Trello card side panel. */
	openCardView?(): Promise<void>;
	/** Auto-sync status for the sidebar switch — optional so test contexts needn't stub it. */
	autoSyncState?(): "off" | "on" | "paused";
	/** Turns auto-sync on/off (and lifts a failure pause). */
	setAutoSyncEnabled?(enabled: boolean): Promise<void>;
	/** Launches Trello OAuth authorization in the user's browser. */
	startTrelloOAuth?(): void;
	/** Opens the guided 3-step setup wizard. */
	openOnboarding?(): void;
	saveSettings(): Promise<void>;
}
