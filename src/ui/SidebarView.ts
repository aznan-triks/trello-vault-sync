import { ItemView, Notice, Setting, setIcon, setTooltip, type App, type WorkspaceLeaf } from "obsidian";
import type { CommandContext } from "../commands/context";
import { ALL_SECTIONS, COMMANDS, type CommandDescriptor, type CommandSection } from "../commands/registry";
import { trelloCardUrl } from "../core/cardViewModel";
import {
	filterJournalEntries,
	formatJournalForCopy,
	matchesJournalFilter,
	type JournalFilter,
	type LogLevel,
} from "../core/journal";
import { hasCredentials } from "../settings/types";
import { renderLogRow } from "./ProgressPanel";

/**
 * `App.setting` opens/targets the settings dialog but isn't part of Obsidian's
 * public type declarations — this is the minimal typed shape plugins rely on
 * instead of casting to `any`. "trello-vault-sync" mirrors `manifest.json`'s
 * `id`: an internal identifier, not a user-configurable value (§1.4 no-hardcode
 * targets numbers/paths/URLs/thresholds/delays/labels, not this).
 */
export interface AppWithSettingDialog extends App {
	setting: { open(): void; openTabById(id: string): void };
}

export const VIEW_TYPE_TVS_SIDEBAR = "trello-vault-sync-sidebar";

type NavSection = "All" | CommandSection;

/**
 * Persistent sidebar command center: active-note status card, pinned quick
 * actions, compact filterable command directory with collapsible sections,
 * quick dry-run/auto-sync switches, and persistent activity log.
 */
export class SidebarView extends ItemView {
	/** Set by `render()` while the view is ready — null while `renderNotReady()` shows instead. */
	private journalEl: HTMLElement | null = null;
	private journalEmptyEl: HTMLElement | null = null;
	private journalCountBadgeEl: HTMLElement | null = null;
	private commandsListEl: HTMLElement | null = null;
	private noteCardEl: HTMLElement | null = null;
	private favoritesEl: HTMLElement | null = null;
	private activeTab: NavSection = "All";
	private searchQuery = "";
	private journalFilter: JournalFilter = "all";

	constructor(
		leaf: WorkspaceLeaf,
		private readonly ctx: CommandContext,
	) {
		super(leaf);
	}

	override getViewType(): string {
		return VIEW_TYPE_TVS_SIDEBAR;
	}

	override getDisplayText(): string {
		return "Trello Vault Sync";
	}

	override getIcon(): string {
		return "panel-right";
	}

	override async onOpen(): Promise<void> {
		this.render();
		const workspace = this.app?.workspace ?? this.ctx.app?.workspace;
		if (workspace && typeof this.registerEvent === "function") {
			this.registerEvent(
				workspace.on("layout-change", () => {
					if (!this.hasContent()) {
						this.render();
					}
				}),
			);
			this.registerEvent(
				workspace.on("active-leaf-change", (leaf) => {
					if (leaf === this.leaf && !this.hasContent()) {
						this.render();
						return;
					}
					this.refreshActiveNoteCard();
				}),
			);
			this.registerEvent(
				workspace.on("file-open", () => {
					this.refreshActiveNoteCard();
				}),
			);
		}
		const metadataCache = this.app?.metadataCache ?? this.ctx.app?.metadataCache;
		if (metadataCache && typeof metadataCache.on === "function" && typeof this.registerEvent === "function") {
			this.registerEvent(
				metadataCache.on("changed", (file) => {
					const activeFile = typeof workspace?.getActiveFile === "function" ? workspace.getActiveFile() : null;
					if (file && activeFile && file.path !== activeFile.path) return;
					this.refreshActiveNoteCard();
				}),
			);
			this.registerEvent(
				metadataCache.on("resolved", () => {
					this.refreshActiveNoteCard();
				}),
			);
		}
	}

	override onResize(): void {
		if (typeof (super.onResize as unknown) === "function") {
			super.onResize();
		}
		if (!this.hasContent()) {
			this.render();
		}
	}

	private hasContent(): boolean {
		if (typeof this.contentEl?.hasChildNodes === "function") {
			return this.contentEl.hasChildNodes();
		}
		return Boolean(this.contentEl?.children && this.contentEl.children.length > 0);
	}

	override async onClose(): Promise<void> {}

	/** Called after any settings save so a change made elsewhere (settings tab, palette toggle) shows up here. */
	refresh(): void {
		this.render();
	}

	/**
	 * Appends one journal row without rebuilding the whole view — `refresh()`
	 * would redraw all command buttons on every log line, which a large
	 * sync fires many times a second.
	 */
	appendJournalEntry(level: LogLevel, message: string, source?: string): void {
		if (!this.journalEl) return;
		if (!matchesJournalFilter(level, this.journalFilter)) return;
		if (this.journalEmptyEl) {
			this.journalEmptyEl.remove();
			this.journalEmptyEl = null;
		}
		renderLogRow(this.journalEl, level, message, this.ctx.settings.logMaxRows, source);
		this.updateJournalBadge();
	}

	private updateJournalBadge(): void {
		if (!this.journalCountBadgeEl) return;
		const count = this.journalEl ? this.journalEl.querySelectorAll(".tvs-panel__row").length : Math.min(this.ctx.journal.length, this.ctx.settings.logMaxRows);
		this.journalCountBadgeEl.setText(String(count));
	}

	/**
	 * Clears the activity log for real, not just its on-screen display — a plain
	 * `journalEl.empty()` looked like it worked but `ctx.journal` (persisted in
	 * `data.json`) stayed untouched, so the entries came back on the next
	 * `refresh()`/`appendJournalEntry()` (§C5 of `AUDIT_2026-09-25_ux-settings-features.md`).
	 */
	private async clearJournal(): Promise<void> {
		if (this.ctx.clearJournal) await this.ctx.clearJournal();
		if (this.journalEl) {
			this.journalEl.empty();
			this.journalEmptyEl = this.journalEl.createDiv({
				cls: "tvs-sidebar__journal-empty",
				text: "No recent activity.",
			});
			this.updateJournalBadge();
		}
	}

	private openSettingsTab(): void {
		const app = this.ctx.app as AppWithSettingDialog;
		app.setting.open();
		app.setting.openTabById("trello-vault-sync");
	}

	private runCommandById(id: string): void {
		const cmd = COMMANDS.find((entry) => entry.id === id);
		if (cmd) void cmd.run(this.ctx);
	}

	private toggleFavorite(id: string): void {
		const current = this.ctx.settings.sidebarFavoriteCommandIds ?? [];
		const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
		this.ctx.settings.sidebarFavoriteCommandIds = next;
		void this.ctx.saveSettings();
		this.renderFavorites();
		this.renderCommandList();
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("tvs-sidebar");
		this.journalEl = null;
		this.journalEmptyEl = null;
		this.journalCountBadgeEl = null;
		this.commandsListEl = null;
		this.noteCardEl = null;
		this.favoritesEl = null;

		// Same predicate ctx.ready() uses, called directly (not through ready()) to
		// avoid its Notice side effect firing on every render.
		if (!hasCredentials(this.ctx.settings)) {
			this.renderNotReady(contentEl);
			return;
		}

		this.renderHeader(contentEl);
		this.renderQuickControls(contentEl);
		this.noteCardEl = contentEl.createDiv({ cls: "tvs-sidebar__note-card" });
		this.refreshActiveNoteCard();
		this.favoritesEl = contentEl.createDiv({ cls: "tvs-sidebar__favorites" });
		this.renderFavorites();
		this.renderSearchAndNav(contentEl);
		this.renderCommandsContainer(contentEl);
		this.renderActivitySection(contentEl);
	}

	private renderHeader(root: HTMLElement): void {
		const header = root.createDiv({ cls: "tvs-sidebar__header" });

		const titleGroup = header.createDiv({ cls: "tvs-sidebar__title-group" });
		const iconEl = titleGroup.createSpan({ cls: "tvs-sidebar__title-icon" });
		setIcon(iconEl, "kanban-square");
		titleGroup.createEl("h3", { cls: "tvs-sidebar__title", text: "Trello Vault Sync" });

		const actions = header.createDiv({ cls: "tvs-sidebar__header-actions" });

		const refreshBtn = actions.createEl("button", {
			cls: "clickable-icon tvs-sidebar__icon-btn",
			attr: { "aria-label": "Refresh view", title: "Refresh", tabindex: "0" },
		});
		setIcon(refreshBtn, "rotate-cw");
		refreshBtn.addEventListener("click", () => this.render());

		const settingsBtn = actions.createEl("button", {
			cls: "clickable-icon tvs-sidebar__icon-btn",
			attr: { "aria-label": "Open settings", title: "Open settings", tabindex: "0" },
		});
		setIcon(settingsBtn, "settings");
		settingsBtn.addEventListener("click", () => this.openSettingsTab());
	}

	private renderQuickControls(root: HTMLElement): void {
		const card = root.createDiv({ cls: "tvs-sidebar__control-card" });

		const badgesRow = card.createDiv({ cls: "tvs-sidebar__status-row" });
		const readyBadge = badgesRow.createSpan({ cls: "tvs-badge tvs-badge--ok" });
		const readyIcon = readyBadge.createSpan({ cls: "tvs-badge__icon" });
		setIcon(readyIcon, "check-circle-2");
		readyBadge.createSpan({ text: "Ready" });

		const mappingsCount = this.ctx.settings.mappings.length;
		const mappingsBadge = badgesRow.createSpan({ cls: "tvs-badge tvs-badge--accent" });
		mappingsBadge.setText(`${mappingsCount} mapping${mappingsCount === 1 ? "" : "s"}`);

		if (typeof this.ctx.lastSyncAt === "number") {
			const timeStr = new Date(this.ctx.lastSyncAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
			const syncBadge = badgesRow.createSpan({ cls: "tvs-badge tvs-badge--muted" });
			syncBadge.setText(`Synced ${timeStr}`);
			setTooltip(syncBadge, `Last successful sync: ${new Date(this.ctx.lastSyncAt).toLocaleString()}`);
		}

		const conflictsCount = this.ctx.lastRunConflicts ?? 0;
		if (this.ctx.settings.showConflictIndicator && conflictsCount > 0) {
			const conflictsBadge = badgesRow.createSpan({
				cls: "tvs-badge tvs-badge--warn tvs-badge--clickable",
				attr: {
					role: "button",
					tabindex: "0",
					"aria-label": `${conflictsCount} unresolved conflict${conflictsCount === 1 ? "" : "s"} from the last sync run — click to review`,
				},
			});
			setTooltip(conflictsBadge, "Click to open and resolve the conflicted note(s) from the last sync run.");
			conflictsBadge.setText(`⚠ ${conflictsCount} conflict${conflictsCount === 1 ? "" : "s"}`);
			const openConflicts = () => this.runCommandById("review-conflicts");
			conflictsBadge.addEventListener("click", openConflicts);
			conflictsBadge.addEventListener("keydown", (e: KeyboardEvent) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					openConflicts();
				}
			});
		}

		const dryRunRow = card.createDiv({ cls: "tvs-sidebar__dryrun-row" });
		const labelGroup = dryRunRow.createDiv({ cls: "tvs-sidebar__dryrun-label-group" });
		labelGroup.createSpan({ cls: "tvs-sidebar__dryrun-label", text: "Dry run mode" });

		const modeBadge = labelGroup.createSpan({
			cls: `tvs-badge ${this.ctx.settings.dryRun ? "tvs-badge--warn" : ""}`,
			text: this.ctx.settings.dryRun ? "SIMULATION" : "LIVE",
		});

		new Setting(dryRunRow).addToggle((toggle) =>
			toggle.setValue(this.ctx.settings.dryRun).onChange((value) => {
				this.ctx.settings.dryRun = value;
				void this.ctx.saveSettings();
				modeBadge.setText(value ? "SIMULATION" : "LIVE");
				modeBadge.toggleClass("tvs-badge--warn", value);
			}),
		);

		this.renderAutoSyncRow(card);
	}

	/** Contextual status card for the currently active Obsidian note. */
	private refreshActiveNoteCard(): void {
		const card = this.noteCardEl;
		if (!card) return;
		card.empty();

		const workspace = this.app?.workspace ?? this.ctx.app?.workspace;
		const activeFile = typeof workspace?.getActiveFile === "function" ? workspace.getActiveFile() : null;
		const isMarkdown = activeFile?.extension === "md";
		const note = isMarkdown && typeof this.ctx.vault?.noteAt === "function" ? this.ctx.vault.noteAt(activeFile.path) : null;

		if (!note) {
			card.addClass("is-hidden");
			return;
		}
		card.removeClass("is-hidden");

		const ref = this.ctx.vault.getCardRef(note);
		const top = card.createDiv({ cls: "tvs-sidebar__note-head" });
		top.createSpan({ cls: "tvs-sidebar__note-title", text: note.basename });
		top.createSpan({
			cls: `tvs-badge ${ref ? "tvs-badge--ok" : ""}`,
			text: ref ? "Linked" : "Unlinked",
		});

		const actions = card.createDiv({ cls: "tvs-sidebar__note-actions" });
		if (ref) {
			const syncBtn = actions.createEl("button", { cls: "tvs-sidebar__mini-btn mod-cta", text: "Sync note" });
			syncBtn.addEventListener("click", () => this.runCommandById("sync-active-note"));
			const cardBtn = actions.createEl("button", { cls: "tvs-sidebar__mini-btn", text: "Card view" });
			cardBtn.addEventListener("click", () => this.runCommandById("open-card-view"));
			const openTrelloBtn = actions.createEl("button", {
				cls: "tvs-sidebar__mini-btn",
				attr: { "aria-label": "Open card on Trello", title: "Open card on Trello" },
				text: "Trello",
			});
			openTrelloBtn.addEventListener("click", () => {
				const url = trelloCardUrl(ref.cardId, this.ctx.settings.cardView.openLinksIn);
				window.open(url, "_blank", "noopener");
			});
		} else {
			const linkBtn = actions.createEl("button", { cls: "tvs-sidebar__mini-btn mod-cta", text: "Link to card" });
			linkBtn.addEventListener("click", () => this.runCommandById("link-active-note-pick"));
			const createBtn = actions.createEl("button", { cls: "tvs-sidebar__mini-btn", text: "Create card" });
			createBtn.addEventListener("click", () => this.runCommandById("create-card-from-active-note"));
		}
	}

	/** Pinned quick actions right above the full filterable directory. */
	private renderFavorites(): void {
		const container = this.favoritesEl;
		if (!container) return;
		container.empty();

		const ids = this.ctx.settings.sidebarFavoriteCommandIds ?? [];
		const favs = ids
			.map((id) => COMMANDS.find((cmd) => cmd.id === id))
			.filter((cmd): cmd is CommandDescriptor => cmd !== undefined);

		if (favs.length === 0) {
			container.addClass("is-hidden");
			return;
		}
		container.removeClass("is-hidden");

		container.createDiv({ cls: "tvs-sidebar__favorites-title", text: "Quick actions" });
		const grid = container.createDiv({ cls: "tvs-sidebar__favorites-grid" });
		for (const cmd of favs) {
			const btn = grid.createEl("button", {
				cls: `tvs-sidebar__fav-btn tvs-sidebar__fav-btn--${cmd.tone}`,
				attr: { "aria-label": `${cmd.name} — ${cmd.description}` },
			});
			setTooltip(btn, cmd.description);
			const iconEl = btn.createSpan({ cls: "tvs-sidebar__fav-icon" });
			setIcon(iconEl, cmd.icon);
			btn.createSpan({ cls: "tvs-sidebar__fav-label", text: cmd.name });
			btn.addEventListener("click", () => {
				void cmd.run(this.ctx);
			});
		}
	}

	/** Same look as the dry-run row: a quick on/off switch for auto-sync, with its state (ON / OFF / PAUSED after failures). */
	private renderAutoSyncRow(card: HTMLElement): void {
		const state = this.ctx.autoSyncState?.() ?? (this.ctx.settings.autoSyncEnabled ? "on" : "off");
		const row = card.createDiv({ cls: "tvs-sidebar__dryrun-row" });
		const labelGroup = row.createDiv({ cls: "tvs-sidebar__dryrun-label-group" });
		labelGroup.createSpan({ cls: "tvs-sidebar__dryrun-label", text: "Auto-sync" });
		const badge = labelGroup.createSpan({
			cls: `tvs-badge ${state === "on" ? "tvs-badge--accent" : state === "paused" ? "tvs-badge--warn" : ""}`,
			text: state.toUpperCase(),
		});
		if (state === "paused") {
			setTooltip(badge, "Paused after several failed auto-syncs in a row. Switch off and on, or run a manual sync, to resume.");
		}
		new Setting(row).addToggle((toggle) =>
			toggle.setValue(this.ctx.settings.autoSyncEnabled).onChange((value) => {
				if (this.ctx.setAutoSyncEnabled) void this.ctx.setAutoSyncEnabled(value);
				else {
					this.ctx.settings.autoSyncEnabled = value;
					void this.ctx.saveSettings();
				}
			}),
		);
	}

	private renderSearchAndNav(root: HTMLElement): void {
		const filterContainer = root.createDiv({ cls: "tvs-sidebar__filter-container" });

		const searchBox = filterContainer.createDiv({ cls: "tvs-sidebar__search-box" });
		const searchIcon = searchBox.createSpan({ cls: "tvs-sidebar__search-icon" });
		setIcon(searchIcon, "search");

		const inputEl = searchBox.createEl("input", {
			cls: "tvs-sidebar__search-input",
			type: "search",
			attr: { placeholder: "Filter actions...", spellcheck: "false" },
		});
		inputEl.value = this.searchQuery;

		const clearBtn = searchBox.createSpan({
			cls: `tvs-sidebar__search-clear ${this.searchQuery ? "" : "is-hidden"}`,
			attr: { "aria-label": "Clear search", title: "Clear", role: "button", tabindex: "0" },
		});
		setIcon(clearBtn, "x");

		const doClear = () => {
			inputEl.value = "";
			this.searchQuery = "";
			clearBtn.addClass("is-hidden");
			this.renderCommandList();
			inputEl.focus();
		};

		clearBtn.addEventListener("click", doClear);
		clearBtn.addEventListener("keydown", (e: KeyboardEvent) => {
			if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				doClear();
			}
		});

		inputEl.addEventListener("input", () => {
			this.searchQuery = inputEl.value.trim().toLowerCase();
			clearBtn.toggleClass("is-hidden", !this.searchQuery);
			this.renderCommandList();
		});

		const nav = filterContainer.createDiv({ cls: "tvs-sidebar__nav" });
		const categories: NavSection[] = ["All", ...ALL_SECTIONS];

		for (const cat of categories) {
			const count = cat === "All" ? COMMANDS.length : COMMANDS.filter((c) => c.section === cat).length;
			const btn = nav.createEl("button", {
				cls: `tvs-sidebar__tab-btn ${this.activeTab === cat ? "is-active" : ""}`,
				attr: { role: "tab", "aria-selected": String(this.activeTab === cat) },
			});
			btn.createSpan({ cls: "tvs-sidebar__tab-name", text: cat });
			btn.createSpan({ cls: "tvs-sidebar__tab-count", text: String(count) });

			btn.addEventListener("click", () => {
				this.activeTab = cat;
				nav.querySelectorAll(".tvs-sidebar__tab-btn").forEach((el) => {
					el.removeClass("is-active");
					el.setAttribute("aria-selected", "false");
				});
				btn.addClass("is-active");
				btn.setAttribute("aria-selected", "true");
				this.renderCommandList();
			});
		}
	}

	private renderCommandsContainer(root: HTMLElement): void {
		this.commandsListEl = root.createDiv({ cls: "tvs-sidebar__commands-container" });
		this.renderCommandList();
	}

	private renderCommandList(): void {
		if (!this.commandsListEl) return;
		this.commandsListEl.empty();

		const query = this.searchQuery;
		const activeTab = this.activeTab;

		const matches = COMMANDS.filter((cmd) => {
			const matchesCategory = activeTab === "All" || cmd.section === activeTab;
			if (!matchesCategory) return false;
			if (!query) return true;
			return (
				cmd.name.toLowerCase().includes(query) ||
				cmd.description.toLowerCase().includes(query) ||
				cmd.id.toLowerCase().includes(query) ||
				cmd.section.toLowerCase().includes(query)
			);
		});

		if (query) {
			const countBox = this.commandsListEl.createDiv({ cls: "tvs-sidebar__search-results-bar" });
			countBox.createSpan({
				cls: "tvs-sidebar__search-results-text",
				text: `Found ${matches.length} action${matches.length === 1 ? "" : "s"}`,
			});
		}

		if (matches.length === 0) {
			const emptyEl = this.commandsListEl.createDiv({ cls: "tvs-sidebar__empty-filter" });
			const iconEl = emptyEl.createSpan({ cls: "tvs-sidebar__empty-icon" });
			setIcon(iconEl, "search-x");
			emptyEl.createSpan({ cls: "tvs-sidebar__empty-text", text: "No actions match your filter." });
			const resetBtn = emptyEl.createEl("button", {
				cls: "tvs-sidebar__reset-btn",
				text: "Reset filters",
			});
			resetBtn.addEventListener("click", () => {
				this.searchQuery = "";
				this.activeTab = "All";
				this.render();
			});
			return;
		}

		if (activeTab === "All" && !query) {
			const collapse = this.ctx.settings.sidebarCollapseSections !== false;
			for (const section of ALL_SECTIONS) {
				const sectionCommands = matches.filter((c) => c.section === section);
				if (sectionCommands.length === 0) continue;

				const shouldOpen = !collapse || section === "Active note";
				const sectionBox = this.commandsListEl.createEl("details", {
					cls: "tvs-sidebar__section",
					...(shouldOpen ? { attr: { open: "" } } : {}),
				});
				const sectionHeader = sectionBox.createEl("summary", { cls: "tvs-sidebar__section-header" });
				sectionHeader.createSpan({ cls: "tvs-sidebar__section-title", text: section });
				sectionHeader.createSpan({ cls: "tvs-sidebar__section-count", text: String(sectionCommands.length) });

				const list = sectionBox.createDiv({ cls: "tvs-sidebar__action-list" });
				for (const cmd of sectionCommands) {
					this.renderActionItem(list, cmd);
				}
			}
		} else {
			const list = this.commandsListEl.createDiv({ cls: "tvs-sidebar__action-list" });
			for (const cmd of matches) {
				this.renderActionItem(list, cmd);
			}
		}
	}

	private renderActionItem(list: HTMLElement, cmd: CommandDescriptor): void {
		const actionEl = list.createDiv({
			cls: "tvs-sidebar__action",
			attr: {
				role: "button",
				tabindex: "0",
				"aria-label": `${cmd.name} — ${cmd.description}`,
			},
		});
		setTooltip(actionEl, cmd.description);

		const tone = cmd.tone;
		const iconHolder = actionEl.createSpan({
			cls: `tvs-sidebar__action-icon tvs-sidebar__action-icon--${tone}`,
			attr: { tabindex: "-1" },
		});
		setIcon(iconHolder, cmd.icon);

		const body = actionEl.createDiv({ cls: "tvs-sidebar__action-body" });
		body.createSpan({ cls: "tvs-sidebar__action-title", text: cmd.name });

		if (this.activeTab === "All" && this.searchQuery) {
			body.createSpan({ cls: "tvs-sidebar__action-badge", text: cmd.section });
		}

		const isPinned = (this.ctx.settings.sidebarFavoriteCommandIds ?? []).includes(cmd.id);
		const pinBtn = actionEl.createEl("button", {
			cls: `clickable-icon tvs-sidebar__pin-btn ${isPinned ? "is-pinned" : ""}`,
			attr: {
				"aria-label": isPinned ? "Unpin from quick actions" : "Pin to quick actions",
				title: isPinned ? "Unpin from quick actions" : "Pin to quick actions",
				tabindex: "-1",
			},
		});
		setIcon(pinBtn, "star");
		pinBtn.addEventListener("click", (e: MouseEvent) => {
			if (typeof e?.stopPropagation === "function") e.stopPropagation();
			this.toggleFavorite(cmd.id);
		});

		const arrow = actionEl.createSpan({ cls: "tvs-sidebar__action-arrow" });
		setIcon(arrow, "chevron-right");

		const triggerCmd = () => {
			void cmd.run(this.ctx);
		};

		actionEl.addEventListener("click", triggerCmd);
		actionEl.addEventListener("keydown", (e: KeyboardEvent) => {
			if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				triggerCmd();
			}
		});
	}

	private renderActivitySection(root: HTMLElement): void {
		const activity = root.createDiv({ cls: "tvs-sidebar__activity-card" });
		const header = activity.createDiv({ cls: "tvs-sidebar__activity-header" });

		const titleGroup = header.createDiv({ cls: "tvs-sidebar__activity-title-group" });
		const iconEl = titleGroup.createSpan({ cls: "tvs-sidebar__activity-icon" });
		setIcon(iconEl, "activity");
		titleGroup.createSpan({ cls: "tvs-sidebar__activity-title", text: "Activity log" });

		this.journalCountBadgeEl = titleGroup.createSpan({
			cls: "tvs-sidebar__journal-count-badge",
			text: String(Math.min(this.ctx.journal.length, this.ctx.settings.logMaxRows)),
		});

		const headerActions = header.createDiv({ cls: "tvs-sidebar__activity-actions" });

		const copyBtn = headerActions.createEl("button", {
			cls: "clickable-icon tvs-sidebar__copy-log-btn",
			attr: { "aria-label": "Copy activity log", title: "Copy log" },
		});
		setIcon(copyBtn, "copy");
		setTooltip(copyBtn, "Copy the visible activity log entries to clipboard.");
		copyBtn.addEventListener("click", () => {
			const visible = filterJournalEntries(this.ctx.journal, this.journalFilter);
			if (visible.length === 0) {
				new Notice("No activity log entries to copy.");
				return;
			}
			void navigator.clipboard?.writeText(formatJournalForCopy(visible)).then(
				() => new Notice(`Copied ${visible.length} log line(s) to clipboard.`),
				() => new Notice("Could not copy activity log to clipboard."),
			);
		});

		const clearBtn = headerActions.createEl("button", {
			cls: "clickable-icon tvs-sidebar__clear-btn",
			attr: { "aria-label": "Clear activity view", title: "Clear display" },
		});
		setIcon(clearBtn, "trash-2");
		setTooltip(clearBtn, "Permanently clear the activity log — entries won't come back on refresh.");
		clearBtn.addEventListener("click", () => {
			void this.clearJournal();
		});

		const filterRow = activity.createDiv({ cls: "tvs-sidebar__journal-filters" });
		const filters: Array<{ id: JournalFilter; label: string }> = [
			{ id: "all", label: "All" },
			{ id: "issues", label: "Issues" },
			{ id: "writes", label: "Writes" },
		];
		for (const filter of filters) {
			const btn = filterRow.createEl("button", {
				cls: `tvs-sidebar__journal-filter-btn ${this.journalFilter === filter.id ? "is-active" : ""}`,
				text: filter.label,
				attr: { "aria-pressed": String(this.journalFilter === filter.id) },
			});
			btn.addEventListener("click", () => {
				this.journalFilter = filter.id;
				filterRow.querySelectorAll(".tvs-sidebar__journal-filter-btn").forEach((el) => {
					el.removeClass("is-active");
					el.setAttribute("aria-pressed", "false");
				});
				btn.addClass("is-active");
				btn.setAttribute("aria-pressed", "true");
				this.renderJournalRows();
			});
		}

		this.journalEl = activity.createDiv({ cls: "tvs-sidebar__journal" });
		this.renderJournalRows();
	}

	private renderJournalRows(): void {
		if (!this.journalEl) return;
		this.journalEl.empty();
		const entries = filterJournalEntries(this.ctx.journal, this.journalFilter);
		if (entries.length === 0) {
			this.journalEmptyEl = this.journalEl.createDiv({
				cls: "tvs-sidebar__journal-empty",
				text:
					this.ctx.journal.length === 0
						? "No recent activity. Run an action to see output here."
						: "No entries match this filter.",
			});
		} else {
			this.journalEmptyEl = null;
			for (const entry of entries) {
				renderLogRow(this.journalEl, entry.level, entry.message, this.ctx.settings.logMaxRows, entry.source);
			}
		}
		this.updateJournalBadge();
	}

	private renderNotReady(root: HTMLElement): void {
		const box = root.createDiv({ cls: "tvs-sidebar__not-ready" });

		const iconEl = box.createDiv({ cls: "tvs-sidebar__not-ready-icon" });
		setIcon(iconEl, "key-round");

		box.createEl("h4", { cls: "tvs-sidebar__not-ready-title", text: "Trello Credentials Required" });
		box.createEl("p", {
			cls: "tvs-sidebar__not-ready-desc",
			text: "Connect your Trello account with the guided setup wizard or paste your API key and token in settings.",
		});

		const actions = box.createDiv({ cls: "tvs-sidebar__not-ready-actions" });

		if (this.ctx.openOnboarding) {
			const wizardBtn = actions.createEl("button", {
				cls: "mod-cta tvs-sidebar__not-ready-btn",
			});
			const wizardIcon = wizardBtn.createSpan({ cls: "tvs-sidebar__btn-icon" });
			setIcon(wizardIcon, "sparkles");
			wizardBtn.createSpan({ text: "Start setup wizard" });
			wizardBtn.addEventListener("click", () => this.ctx.openOnboarding?.());
		}

		const btn = actions.createEl("button", {
			cls: `${this.ctx.openOnboarding ? "" : "mod-cta "}tvs-sidebar__not-ready-btn`,
		});
		const btnIcon = btn.createSpan({ cls: "tvs-sidebar__btn-icon" });
		setIcon(btnIcon, "settings");
		btn.createSpan({ text: "Open settings" });

		btn.addEventListener("click", () => this.openSettingsTab());
	}
}
