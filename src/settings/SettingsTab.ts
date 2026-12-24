import { Notice, PluginSettingTab, Setting, TFile, type App, type ButtonComponent } from "obsidian";
import type TrelloVaultSyncPlugin from "../main";
import { DEFAULT_COVER_KEY } from "../core/attachmentRef";
import { DEFAULT_CUSTOM_FIELDS_KEY } from "../core/customFieldRef";
import { DEFAULT_MEMBERS_KEY } from "../core/memberRef";
import { DEFAULT_TRELLO_PLUGIN_NOTE_ID_KEY, parseCardRef } from "../core/cardRef";
import { DEFAULT_BOARD_LABEL, registeredBoards } from "../core/boardResolve";
import { DEFAULT_CHECKLIST_HEADING } from "../core/checklistRef";
import { errorMessage } from "../core/errorMessage";
import { ALIGN_CATEGORIES, detectStaleChanges, type AlignCategory } from "../core/staleProperties";
import { alignNotesWithSettings, ALIGN_CATEGORY_LABELS } from "../commands/alignCommand";
import type { CardRefStore } from "../obsidian/gateway";
import { mergeScannedLabels, type LabelPropertyDirection } from "../core/labelProperty";
import { sameSettingValue, setSettingAt, settingAt } from "../core/settingValue";
import type { OnLinkedNoteDeleted } from "../core/deletedNotes";
import type { OnCardArchived, OnCardDeleted, OnCardMoved } from "../core/cardFate";
import type { LabelSyncMode } from "../core/labelMerge";
import type { ConflictPolicy } from "../core/syncDecision";
import { ChangelogTabRenderer } from "./ChangelogTabRenderer";
import type { SettingsTabHost } from "./host";
import { renderAdvancedTab } from "./tabs/advancedTab";
import { renderAutomationTab } from "./tabs/automationTab";
import { renderCardViewTab } from "./tabs/cardViewTab";
import { renderCreationTab } from "./tabs/creationTab";
import { renderMappingsTab } from "./tabs/mappingsTab";
import { renderRibbonSection } from "./tabs/ribbonSection";
import { TRELLO_APP_KEY_URL, TRELLO_POWERUP_ADMIN_URL, type TrelloTokenExpiration } from "../core/trelloAuth";
import { TrelloPickerSuggest, type IdName } from "../ui/TrelloPickerSuggest";
import { VaultPathSuggest } from "../ui/VaultPathSuggest";
import {
	normalizeVaultPath,
	safeFrontmatterKey,
	safeNonNegativeNumber,
	DEFAULT_SETTINGS,
} from "./types";

const POLICY_LABELS: Record<ConflictPolicy, string> = {
	"newer-wins": "Newer side wins",
	"prefer-local": "Obsidian always wins",
	"prefer-remote": "Trello always wins",
};

const LABELS_SYNC_MODE_LABELS: Record<LabelSyncMode, string> = {
	merge: "Merge (never lose a label)",
	overwrite: "Overwrite (the losing side's labels are dropped, decided by \"Arbitration\" above)",
};

const ON_CARD_MOVED_LABELS: Record<OnCardMoved, string> = {
	"move-note": "Move the note to the folder of the card's new list (kept if that list has no folder)",
	keep: "Keep the note where it is",
	trash: "Move the note to the trash",
};

const ON_CARD_ARCHIVED_LABELS: Record<OnCardArchived, string> = {
	unlink: "Remove the Trello properties (the note becomes a plain note)",
	keep: "Keep the note as it is",
	"archive-folder": "Move the note to the archive folder (stays linked)",
	trash: "Move the note to the trash",
};

const ON_CARD_DELETED_LABELS: Record<OnCardDeleted, string> = {
	unlink: "Remove the Trello properties (the note becomes a plain note)",
	keep: "Keep the note as it is",
	trash: "Move the note to the trash",
};

const ON_LINKED_NOTE_DELETED_LABELS: Record<OnLinkedNoteDeleted, string> = {
	"ignore-card": "Stop creating a note for the card (it moves to the ignored list below)",
	"archive-card": "Archive the card on Trello (recoverable from Trello's archive)",
	recreate: "Create the note again",
};

const LABEL_PROPERTY_DIRECTION_LABELS: Record<LabelPropertyDirection, string> = {
	both: "Both ways",
	"to-note": "Trello labels to note properties only",
	"to-trello": "Note properties to Trello labels only",
};

/** Trello's fixed label palette (the part before any "_dark"/"_light" suffix) as CSS colors. */
const TRELLO_LABEL_COLORS: Record<string, string> = {
	green: "#4bce97",
	yellow: "#e2b203",
	orange: "#fea362",
	red: "#f87168",
	purple: "#9f8fef",
	blue: "#579dff",
	sky: "#6cc3e0",
	lime: "#94c748",
	pink: "#e774bb",
	black: "#8590a2",
};

const TOKEN_EXPIRATION_LABELS: Record<TrelloTokenExpiration, string> = {
	"1hour": "1 hour",
	"1day": "1 day",
	"30days": "30 days",
	never: "Never expires",
};

type SettingsTabId = "general" | "sync-rules" | "mappings" | "creation" | "card-view" | "automation" | "advanced" | "changelog";

interface TabDefinition {
	id: SettingsTabId;
	label: string;
}

/** One or two lines at the top of each tab: what it controls. */
const TAB_INTROS: Partial<Record<SettingsTabId, string>> = {
	general: "Connect to Trello, choose which part of the vault the plugin works on, and where the reports go.",
	"sync-rules": "How a note and its card are kept equal: who wins, what is copied, and what happens when a card moves, is archived or deleted.",
	mappings: "Which Trello list fills which vault folder.",
	creation: "How notes are made from cards that have none, and cards from notes that have none.",
	"card-view": "The side panel that shows, and can edit, the Trello card of the open note.",
	automation: "Syncs that run without you clicking, and the history that lets you undo a sync.",
	advanced: "Matching tolerance, the progress panel and the property names written into notes. Rarely needed.",
};

const SETTINGS_TABS: TabDefinition[] = [
	{ id: "general", label: "General & Scope" },
	{ id: "sync-rules", label: "Sync Rules" },
	{ id: "mappings", label: "Mappings" },
	{ id: "creation", label: "Creation" },
	{ id: "card-view", label: "Card view" },
	{ id: "automation", label: "Automation & History" },
	{ id: "advanced", label: "Advanced" },
	{ id: "changelog", label: "Changelog" },
];

export class TrelloVaultSyncSettingsTab extends PluginSettingTab implements SettingsTabHost {
	readonly listNames = new Map<string, string>();
	/** Label ids the last scan found deleted on Trello (rows kept for the user to remove). */
	private goneLabels = new Set<string>();
	private boardName: string | null = null;
	private activeTab: SettingsTabId = "general";
	private searchQuery = "";
	/** "Show only changed": display filter, not saved. */
	private onlyChanged = false;
	private summaryEl: HTMLElement | null = null;
	private tokenRevealed = false;
	private searchCountEl: HTMLElement | null = null;
	private navEl: HTMLElement | null = null;

	// Changelog viewer delegated to ChangelogTabRenderer
	private readonly changelogTab: ChangelogTabRenderer;
	private staleCounts: Record<AlignCategory, number> | null = null;

	constructor(
		app: App,
		readonly plugin: TrelloVaultSyncPlugin,
	) {
		super(app, plugin);
		this.changelogTab = new ChangelogTabRenderer(() => this.display());
	}

	override display(): void {
		this.staleCounts = null;
		const { containerEl } = this;
		containerEl.addClass("tvs-settings");
		// Every action that changes a setting (picking a board/list, adding or
		// removing a mapping, testing the connection) rebuilds the whole tab from
		// scratch, which would otherwise reset the scroll position to the top —
		// jarring once there are enough mappings to scroll at all.
		const scrollTop = containerEl.scrollTop;
		containerEl.empty();

		this.renderHeader(containerEl);
		this.renderSearchBar(containerEl);
		this.renderSummary(containerEl);
		this.renderNav(containerEl);

		const contentContainer = containerEl.createDiv({ cls: "tvs-settings__content" });
		this.renderAllSections(contentContainer);

		this.updateVisibility();

		containerEl.scrollTop = scrollTop;
	}

	private renderHeader(root: HTMLElement): void {
		const header = root.createDiv({ cls: "tvs-settings__header" });
		const title = header.createDiv({ cls: "tvs-settings__header-title" });
		title.createSpan({ text: "Trello Vault Sync" });

		const badges = header.createDiv({ cls: "tvs-settings__badges" });

		// 1. Connection status badge (100% computed locally without network request, Directive R3)
		const hasCreds = Boolean(
			this.plugin.settings.apiKey.trim() &&
			this.plugin.settings.token.trim() &&
			this.plugin.settings.boardId.trim(),
		);
		if (hasCreds) {
			const boardLabel = this.boardName ? `Board: ${this.boardName}` : "Board configured";
			badges.createSpan({
				cls: "tvs-badge tvs-badge--ok",
				text: `Connected (${boardLabel})`,
			});
		} else {
			badges.createSpan({
				cls: "tvs-badge tvs-badge--warn",
				text: "Connection incomplete",
			});
		}

		// 2. Mappings count badge
		const mappingCount = this.plugin.settings.mappings.length;
		badges.createSpan({
			cls: "tvs-badge",
			text: `${mappingCount} mapping${mappingCount === 1 ? "" : "s"}`,
		});

		// 3. Auto-sync status badge
		if (this.plugin.settings.autoSyncEnabled) {
			badges.createSpan({
				cls: "tvs-badge tvs-badge--accent",
				text: "Auto-sync: ON",
			});
		}

		// 4. Dry run badge
		if (this.plugin.settings.dryRun) {
			badges.createSpan({
				cls: "tvs-badge tvs-badge--warn",
				text: "Dry run: ON",
			});
		}
	}

	private renderSearchBar(root: HTMLElement): void {
		const searchContainer = root.createDiv({ cls: "tvs-settings__search-container" });
		new Setting(searchContainer)
			.setClass("tvs-settings__search-setting")
			.addSearch((search) => {
				search
					.setPlaceholder("Search all settings...")
					.setValue(this.searchQuery)
					.onChange((value) => {
						this.searchQuery = value.trim().toLowerCase();
						this.updateVisibility();
					});
			});

		this.searchCountEl = searchContainer.createDiv({ cls: "tvs-settings__search-count is-hidden" });
	}

	/** "N settings changed from default" with a filter that shows only those. */
	private renderSummary(root: HTMLElement): void {
		this.summaryEl = root.createDiv({ cls: "tvs-settings__summary" });
	}

	private updateSummary(): void {
		const bar = this.summaryEl;
		if (!bar) return;
		const count = this.containerEl.querySelectorAll(".tvs-setting--modified").length;
		bar.empty();
		bar.createSpan({ text: count === 0 ? "Every setting has its default value." : `${count} setting${count === 1 ? "" : "s"} changed from default.` });
		if (count === 0 && !this.onlyChanged) return;
		const toggle = bar.createEl("button", { text: this.onlyChanged ? "Show all settings" : "Show only changed" });
		toggle.addEventListener("click", () => {
			this.onlyChanged = !this.onlyChanged;
			this.updateVisibility();
		});
	}

	private renderNav(root: HTMLElement): void {
		this.navEl = root.createDiv({ cls: "tvs-settings__nav" });
		for (const tab of SETTINGS_TABS) {
			const btn = this.navEl.createEl("button", {
				cls: `tvs-settings__tab-btn ${this.activeTab === tab.id ? "is-active" : ""}`,
				text: tab.label,
			});
			if (tab.id === "mappings") {
				const count = this.plugin.settings.mappings.length;
				btn.createSpan({ cls: "tvs-settings__tab-count", text: String(count) });
			}
			btn.addEventListener("click", () => {
				this.activeTab = tab.id;
				this.navEl?.querySelectorAll(".tvs-settings__tab-btn").forEach((b) => b.removeClass("is-active"));
				btn.addClass("is-active");
				this.updateVisibility();
			});
		}
	}

	private renderAllSections(container: HTMLElement): void {
		const sections: Array<{ id: string; tab: SettingsTabId; render: (root: HTMLElement) => void }> = [
			// Tab 1: General & Scope
			{ id: "credentials", tab: "general", render: (el) => this.renderCredentials(el) },
			{ id: "interface", tab: "general", render: (el) => this.renderInterfaceOptions(el) },
			{ id: "scope", tab: "general", render: (el) => this.renderScope(el) },
			{ id: "ribbon", tab: "general", render: (el) => renderRibbonSection(this, el) },
			{ id: "audit-output", tab: "general", render: (el) => this.renderAuditOutput(el) },
			// Tab 2: Sync Rules
			{ id: "arbitration", tab: "sync-rules", render: (el) => this.renderArbitration(el) },
			{ id: "card-lifecycle", tab: "sync-rules", render: (el) => this.renderCardLifecycle(el) },
			{ id: "labels", tab: "sync-rules", render: (el) => this.renderLabels(el) },
			{ id: "attachments", tab: "sync-rules", render: (el) => this.renderAttachments(el) },
			{ id: "checklists", tab: "sync-rules", render: (el) => this.renderChecklists(el) },
			{ id: "members", tab: "sync-rules", render: (el) => this.renderMembers(el) },
			{ id: "custom-fields", tab: "sync-rules", render: (el) => this.renderCustomFields(el) },
			{ id: "sync-history", tab: "sync-rules", render: (el) => this.renderSyncHistory(el) },
			// Tab 3: Mappings
			{ id: "mappings", tab: "mappings", render: (el) => renderMappingsTab(this, el) },
			// Tab 4: Creation (note-from-card, card-from-note)
			{ id: "orphan-cards", tab: "creation", render: (el) => renderCreationTab(this, el) },
			// Tab 5: Card View & Automation
			{ id: "card-view", tab: "card-view", render: (el) => renderCardViewTab(this, el) },
			{ id: "auto-sync", tab: "automation", render: (el) => renderAutomationTab(this, el) },
			// Tab 6: Advanced
			{ id: "advanced", tab: "advanced", render: (el) => renderAdvancedTab(this, el) },
			// Tab 7: Changelog
			{ id: "changelog", tab: "changelog", render: (el) => this.renderChangelog(el) },
		];

		const introduced = new Set<SettingsTabId>();
		for (const sec of sections) {
			const intro = TAB_INTROS[sec.tab];
			if (intro && !introduced.has(sec.tab)) {
				introduced.add(sec.tab);
				const introEl = container.createDiv({ cls: "tvs-settings__section" });
				introEl.dataset.tab = sec.tab;
				introEl.createEl("p", { cls: "tvs-settings__intro", text: intro });
			}
			const secEl = container.createDiv({
				cls: `tvs-settings__section tvs-settings__section--${sec.id}`,
			});
			secEl.dataset.tab = sec.tab;
			// Shown only while searching: names the tab a match lives in and jumps
			// there, so the next visit doesn't need a search at all.
			const tabLabel = SETTINGS_TABS.find((t) => t.id === sec.tab)?.label ?? sec.tab;
			const jump = secEl.createEl("button", {
				cls: "tvs-settings__search-jump",
				text: `In tab: ${tabLabel} — go there →`,
			});
			jump.addEventListener("click", () => {
				this.searchQuery = "";
				this.activeTab = sec.tab;
				this.display();
				this.containerEl.querySelector(`.tvs-settings__section--${sec.id}`)?.scrollIntoView({ block: "start" });
			});
			sec.render(secEl);
		}
	}

	private updateVisibility(): void {
		const isSearching = this.searchQuery.length > 0 || this.onlyChanged;
		this.containerEl.toggleClass("tvs-settings--searching", isSearching);
		const allSections = this.containerEl.querySelectorAll<HTMLElement>(".tvs-settings__section");
		let matchCount = 0;

		allSections.forEach((sectionEl) => {
			const tab = sectionEl.dataset.tab;
			if (!isSearching) {
				const isCurrentTab = tab === this.activeTab;
				sectionEl.toggleClass("is-hidden", !isCurrentTab);
				sectionEl.querySelectorAll<HTMLElement>(".setting-item").forEach((item) => {
					item.removeClass("tvs-setting--hidden");
				});
			} else {
				let sectionHasMatch = false;
				if (
					tab === "changelog" &&
					!this.onlyChanged &&
					this.changelogTab.matchesQuery(this.searchQuery)
				) {
					sectionHasMatch = true;
					matchCount++;
				}
				const items = sectionEl.querySelectorAll<HTMLElement>(".setting-item");
				items.forEach((item) => {
					const text = (item.textContent || "").toLowerCase();
					// "Show only changed" is a display filter on the same code path as the search: with an
					// empty query every row matched, so the filter used to show the whole tab instead of
					// the changed settings.
					const matches =
						(this.searchQuery === "" || text.includes(this.searchQuery)) &&
						(!this.onlyChanged || item.classList.contains("tvs-setting--modified"));
					if (matches) {
						item.removeClass("tvs-setting--hidden");
						sectionHasMatch = true;
						matchCount++;
					} else {
						item.addClass("tvs-setting--hidden");
					}
				});
				sectionEl.toggleClass("is-hidden", !sectionHasMatch);
			}
			sectionEl.querySelector(".tvs-settings__search-jump")?.toggleClass("is-hidden", !isSearching);
		});

		if (this.searchCountEl) {
			if (isSearching) {
				this.searchCountEl.setText(`Found ${matchCount} setting(s) matching "${this.searchQuery}"`);
				this.searchCountEl.removeClass("is-hidden");
			} else {
				this.searchCountEl.setText("");
				this.searchCountEl.addClass("is-hidden");
			}
		}

		if (this.navEl) {
			this.navEl.toggleClass("is-hidden", isSearching);
		}
		this.updateSummary();
	}

	save(): Promise<void> {
		return this.plugin.saveSettings();
	}

	/**
	 * The picker's callback is synchronous by contract (`onPick: (item) => void`),
	 * so the write is fired and forgotten here rather than returning a promise the
	 * suggester would drop — same shape as `void runMapping(...)` in the commands layer.
	 */
	private applyPickedBoard(board: IdName): void {
		this.plugin.settings.boardId = board.id;
		this.boardName = board.name;
		void this.save();
		this.display();
	}

	applyPickedList(mapping: { listId: string }, list: IdName): void {
		mapping.listId = list.id;
		void this.save();
		this.display();
	}

	/** `onClick` expects a synchronous handler, so the round trip lives here and is fired with `void`. */
	private async testConnection(button: ButtonComponent): Promise<void> {
		button.setDisabled(true);
		try {
			const lists = await this.plugin.client().getBoardLists(this.plugin.settings.boardId);
			for (const list of lists) this.listNames.set(list.id, list.name);
			new Notice(`✅ Connected — ${lists.length} list(s) on the board.`);
			this.display();
		} catch (error) {
			new Notice(`❌ ${errorMessage(error)}`);
			console.error("[trello-vault-sync]", error);
		} finally {
			button.setDisabled(false);
		}
	}

	folderCandidates(): string[] {
		return this.app.vault.getAllFolders(false).map((folder) => folder.path);
	}

	private renderCredentials(root: HTMLElement): void {
		new Setting(root).setName("Trello connection").setHeading();

		root.createEl("p", {
			cls: "setting-item-description",
			text:
				"A single key/token pair for every command. It is stored in the plugin's own " +
				"settings (data.json) — never copy it into a vault note, and avoid committing data.json to Git.",
		});

		new Setting(root)
			.setName("Guided setup wizard")
			.setDesc("Step-by-step assistant to connect your Trello account, authorize with OAuth, and pick your board.")
			.addButton((button) =>
				button
					.setButtonText("Launch setup wizard")
					.setCta()
					.onClick(() => {
						this.plugin.openOnboarding();
					}),
			);

		new Setting(root)
			.setName("API key")
			.setDesc(
				createFragment((el) => {
					el.createEl("a", {
						text: TRELLO_APP_KEY_URL,
						href: TRELLO_APP_KEY_URL,
						attr: { target: "_blank", rel: "noopener" },
					});
					el.createSpan({ text: " · " });
					el.createEl("a", {
						text: "Power-Up Admin",
						href: TRELLO_POWERUP_ADMIN_URL,
						attr: { target: "_blank", rel: "noopener" },
					});
				}),
			)
			.setClass("tvs-secret")
			.addText((text) =>
				text
					.setPlaceholder("API key")
					.setValue(this.plugin.settings.apiKey)
					.onChange((value) => {
						this.plugin.settings.apiKey = value.trim();
						void this.save();
					}),
			);

		new Setting(root)
			.setName("Authorize with Trello (OAuth)")
			.setDesc(
				this.plugin.settings.oauthReturnUrl
					? "Opens Trello in your browser and returns the token directly to Obsidian via your OAuth bridge URL."
					: "Opens Trello's authorization screen with your API key pre-filled. Approve access, then paste the token below (or configure an OAuth return URL in Advanced for automatic return).",
			)
			.addDropdown((dropdown) => {
				for (const [value, label] of Object.entries(TOKEN_EXPIRATION_LABELS)) {
					dropdown.addOption(value, label);
				}
				dropdown.setValue(this.plugin.settings.oauthExpiration).onChange((value) => {
					this.plugin.settings.oauthExpiration = value as TrelloTokenExpiration;
					void this.save();
				});
			})
			.addButton((button) =>
				button
					.setButtonText("Authorize")
					.setCta()
					.onClick(() => {
						this.plugin.startTrelloOAuth();
					}),
			);

		const tokenSetting = new Setting(root)
			.setName("Token")
			.setDesc("Personal token generated via OAuth above (stored locally in data.json — keep out of public repositories).")
			.setClass("tvs-secret");

		tokenSetting.addText((text) => {
			text.inputEl.type = this.tokenRevealed ? "text" : "password";
			text
				.setPlaceholder("token")
				.setValue(this.plugin.settings.token)
				.onChange((value) => {
					this.plugin.settings.token = value.trim();
					void this.save();
				});
		});

		tokenSetting.addExtraButton((button) =>
			button
				.setIcon(this.tokenRevealed ? "eye-off" : "eye")
				.setTooltip(this.tokenRevealed ? "Hide token" : "Show token")
				.onClick(() => {
					this.tokenRevealed = !this.tokenRevealed;
					this.display();
				}),
		);

		new Setting(root)
			.setName("Board id")
			.setDesc(
				this.boardName
					? `→ ${this.boardName}`
					: "The id that appears in the Trello board's URL. Start typing to see your boards by name.",
			)
			.addText((text) => {
				text
					.setPlaceholder("idBoard")
					.setValue(this.plugin.settings.boardId)
					.onChange((value) => {
						this.plugin.settings.boardId = value.trim();
						this.boardName = null;
						void this.save();
					});
				new TrelloPickerSuggest(
					this.app,
					text.inputEl,
					() => this.plugin.client().getMyBoards(),
					(board) => {
						this.applyPickedBoard(board);
					},
				);
			});

		this.renderAdditionalBoards(root);

		new Setting(root)
			.setName("Test connection")
			.setDesc("Checks the key, the token, and access to the board.")
			.addButton((button) =>
				button.setButtonText("Test").onClick(() => {
					void this.testConnection(button);
				}),
			);
	}

	private renderAdditionalBoards(root: HTMLElement): void {
		const settings = this.plugin.settings;
		new Setting(root)
			.setName("Additional boards")
			.setDesc(
				"Other boards you sync with. The board above stays the default: every note, folder or command that names no board uses it. " +
					"A folder mapping picks one of these boards below.",
			);

		settings.boards.forEach((board, index) => {
			new Setting(root)
				.setClass("tvs-mapping")
				.setName(board.name || board.id)
				.setDesc(board.id)
				.addExtraButton((button) =>
					button.setIcon("trash").setTooltip("Remove this board").onClick(() => {
						settings.boards.splice(index, 1);
						void this.save();
						this.display();
					}),
				);
		});

		new Setting(root)
			.setName("Add a board")
			.setDesc("Start typing to see your Trello boards by name.")
			.addText((text) => {
				text.setPlaceholder("Board name");
				new TrelloPickerSuggest(
					this.app,
					text.inputEl,
					async () => {
						const taken = new Set(registeredBoards(settings).map((board) => board.id));
						return (await this.plugin.client().getMyBoards()).filter((board) => !taken.has(board.id));
					},
					(board) => {
						settings.boards.push({ id: board.id, name: board.name });
						void this.save();
						this.display();
					},
				);
			});
	}

	private renderInterfaceOptions(root: HTMLElement): void {
		new Setting(root).setName("Interface & navigation").setHeading();
		root.createEl("p", {
			cls: "setting-item-description",
			text: "Controls for the sidebar layout, Obsidian right-click menus, status bar indicator, and first-run wizard.",
		});

		this.track(
			new Setting(root)
				.setName("Show status bar indicator")
				.setDesc("Displays a compact Trello sync status badge in Obsidian's bottom status bar.")
				.addToggle((toggle) =>
					toggle.setValue(this.plugin.settings.showStatusBar).onChange((value) => {
						this.plugin.settings.showStatusBar = value;
						void this.save();
					}),
				),
			"showStatusBar",
		);

		this.track(
			new Setting(root)
				.setName("Show right-click menu actions")
				.setDesc("Adds Trello sync, link, create, and open actions to Obsidian's right-click menu on notes and mapped folders.")
				.addToggle((toggle) =>
					toggle.setValue(this.plugin.settings.showContextMenu).onChange((value) => {
						this.plugin.settings.showContextMenu = value;
						void this.save();
					}),
				),
			"showContextMenu",
		);

		this.track(
			new Setting(root)
				.setName("Collapse sidebar command sections")
				.setDesc("On: secondary command groups start collapsed in the sidebar so Quick actions stay prominent. Off: every section starts expanded.")
				.addToggle((toggle) =>
					toggle.setValue(this.plugin.settings.sidebarCollapseSections).onChange((value) => {
						this.plugin.settings.sidebarCollapseSections = value;
						void this.save();
					}),
				),
			"sidebarCollapseSections",
		);

		this.track(
			new Setting(root)
				.setName("Offer setup wizard on first launch")
				.setDesc("Opens the guided setup wizard once when Obsidian starts with no Trello credentials configured.")
				.addToggle((toggle) =>
					toggle.setValue(this.plugin.settings.showOnboardingOnFirstRun).onChange((value) => {
						this.plugin.settings.showOnboardingOnFirstRun = value;
						void this.save();
					}),
				),
			"showOnboardingOnFirstRun",
		);

		new Setting(root)
			.setName("Pinned sidebar quick actions")
			.setDesc(
				`Currently ${this.plugin.settings.sidebarFavoriteCommandIds.length} command(s) pinned. Click the star icon next to any action in the sidebar to pin or unpin it.`,
			)
			.addButton((button) =>
				button.setButtonText("Reset to defaults").onClick(() => {
					this.plugin.settings.sidebarFavoriteCommandIds = [...DEFAULT_SETTINGS.sidebarFavoriteCommandIds];
					void this.save();
					this.display();
				}),
			);
	}

	private renderScope(root: HTMLElement): void {
		new Setting(root).setName("Scope").setHeading();
		root.createEl("p", {
			cls: "setting-item-description",
			text: "Which part of the vault the vault-wide commands (\"Sync all linked notes\", the audits) touch, and what's always left alone regardless of link state.",
		});

		this.track(new Setting(root)
			.setName("Synced folder")
			.setDesc("Restricts the vault-wide commands to this folder. Empty = the whole vault.")
			.addText((text) => {
				text
					.setPlaceholder("Projects")
					.setValue(this.plugin.settings.scope)
					.onChange((value) => {
						this.plugin.settings.scope = normalizeVaultPath(value.trim());
						void this.save();
					});
				new VaultPathSuggest(this.app, text.inputEl, () => this.folderCandidates());
			}), "scope");

		new Setting(root)
			.setName("Excluded folders")
			.setDesc(
				"Folders skipped by vault-wide sync and audits — even a linked note under one of them is left alone.",
			);

		this.plugin.settings.excludedFolders.forEach((folder, index) => {
			new Setting(root)
				.setClass("tvs-mapping")
				.addText((text) => {
					text
						.setPlaceholder("Archive")
						.setValue(folder)
						.onChange((value) => {
							this.plugin.settings.excludedFolders[index] = normalizeVaultPath(value.trim());
							void this.save();
						});
					new VaultPathSuggest(this.app, text.inputEl, () => this.folderCandidates());
				})
				.addExtraButton((button) =>
					button
						.setIcon("trash")
						.setTooltip("Remove")
						.onClick(() => {
							this.plugin.settings.excludedFolders.splice(index, 1);
							void this.save();
							this.display();
						}),
				);
		});

		new Setting(root).addButton((button) =>
			button
				.setButtonText("Add a folder")
				.setCta()
				.onClick(() => {
					this.plugin.settings.excludedFolders.push("");
					void this.save();
					this.display();
				}),
		);

	}

	/**
	 * Adds, under a setting's description, its default value, and - once the value differs from it - a marker
	 * and a reset button. `path` is the key in the settings ("a.b" for a nested one). Stays in step as the
	 * control changes, without redrawing the tab.
	 */
	track(setting: Setting, path: string): Setting {
		const settings = this.plugin.settings as unknown as Record<string, unknown>;
		const initial = settingAt(DEFAULT_SETTINGS, path);
		const select = setting.controlEl.querySelector("select");
		const option = select ? Array.from(select.options).find((candidate) => candidate.value === String(initial)) : undefined;
		const shown = option?.text ?? (typeof initial === "boolean" ? (initial ? "on" : "off") : initial === "" ? "empty" : String(initial));
		setting.descEl.createDiv({ cls: "tvs-setting__default", text: `Default: ${shown}` });
		let reset: HTMLElement | null = null;
		setting.addExtraButton((button) => {
			button.setIcon("rotate-ccw").setTooltip("Reset to default").onClick(() => {
				setSettingAt(settings, path, structuredClone(initial));
				void this.save();
				this.display();
			});
			reset = button.extraSettingsEl;
		});
		const refresh = (notify = true) => {
			const modified = !sameSettingValue(settingAt(settings, path), initial);
			setting.settingEl.toggleClass("tvs-setting--modified", modified);
			reset?.toggleClass("is-hidden", !modified);
			if (notify) this.updateSummary();
		};
		for (const event of ["click", "input", "change"]) setting.controlEl.addEventListener(event, () => refresh());
		refresh(false);
		return setting;
	}

	private getStaleCategoryCounts(): Record<AlignCategory, number> {
		if (this.staleCounts) return this.staleCounts;
		const counts = Object.fromEntries(ALIGN_CATEGORIES.map((c) => [c, 0])) as Record<AlignCategory, number>;

		const notes = this.plugin.vault.listNotes(this.plugin.settings.scope, this.plugin.settings.excludedFolders);
		const shouldCheckChecklist = !this.plugin.settings.syncChecklists && Boolean(this.plugin.settings.checklistHeading);
		const normChecklistHeading = this.plugin.settings.checklistHeading.replace(/^#+\s*/, "").trim().toLowerCase();

		for (const note of notes) {
			const frontmatter = this.plugin.vault.readFrontmatter(note);
			let hasCardRef = false;
			if ("getCardRef" in this.plugin.vault && typeof (this.plugin.vault as unknown as CardRefStore).getCardRef === "function") {
				try {
					hasCardRef = (this.plugin.vault as unknown as CardRefStore).getCardRef(note) !== null;
				} catch {
					hasCardRef = false;
				}
			}
			if (!hasCardRef && frontmatter) {
				hasCardRef = parseCardRef(frontmatter[this.plugin.settings.cardRefFrontmatterKey]) !== null;
			}

			let hasChecklist = false;
			if (shouldCheckChecklist) {
				const file = this.app.vault.getAbstractFileByPath(note.path);
				if (file instanceof TFile) {
					const cache = this.app.metadataCache.getFileCache(file);
					if (cache?.headings) {
						hasChecklist = cache.headings.some(
							(h) => h.heading.trim().toLowerCase() === normChecklistHeading,
						);
					}
				}
			}

			const changes = detectStaleChanges({
				frontmatter,
				hasCardRef,
				hasChecklistSection: hasChecklist,
				settings: this.plugin.settings,
			});

			const seen = new Set<AlignCategory>();
			for (const change of changes) seen.add(change.category);
			for (const cat of seen) counts[cat] = (counts[cat] ?? 0) + 1;
		}

		this.staleCounts = counts;
		return counts;
	}

	private getCleanupBannerInfo(category: AlignCategory, count: number): { name: string; desc: string } | null {
		const s = this.plugin.settings;
		const prefix = count === 1 ? "1 note still has" : `${count} notes still have`;
		switch (category) {
			case "due":
				if (s.syncDue) return null;
				return {
					name: `${prefix} ${s.dueFrontmatterKey}`,
					desc: "Due date sync is disabled, but existing notes retain their due dates until cleaned up.",
				};
			case "labels":
				if (s.syncLabels) return null;
				return {
					name: `${prefix} ${s.labelsFrontmatterKey}`,
					desc: "Label sync is disabled, but existing notes retain their label properties until cleaned up.",
				};
			case "members":
				if (s.syncMembers) return null;
				return {
					name: `${prefix} ${s.membersFrontmatterKey}`,
					desc: "Member sync is disabled, but existing notes retain their member properties until cleaned up.",
				};
			case "custom-fields":
				if (s.syncCustomFields) return null;
				return {
					name: `${prefix} ${s.customFieldsFrontmatterKey}`,
					desc: "Custom field sync is disabled, but existing notes retain their custom field properties.",
				};
			case "attachments":
				if (s.syncAttachments) return null;
				return {
					name: `${prefix} attachment properties`,
					desc: `Attachment sync is disabled, but existing notes retain ${s.attachmentsFrontmatterKey} or ${s.linkedCardsFrontmatterKey}.`,
				};
			case "linked-cards":
				if (!s.syncAttachments || s.syncLinkedCards) return null;
				return {
					name: `${prefix} ${s.linkedCardsFrontmatterKey}`,
					desc: "Linked card sync is disabled, but existing notes retain linked card properties.",
				};
			case "cover":
				if (s.syncCardCover) return null;
				return {
					name: `${prefix} remote Trello cover URLs`,
					desc: `Card cover sync is disabled. Cleaning up removes remote Trello URLs in ${s.coverFrontmatterKey} while preserving local banners.`,
				};
			case "checklist-section":
				if (s.syncChecklists) return null;
				return {
					name: `${prefix} checklist sections`,
					desc: "Checklist sync is disabled. Note markdown body sections can only be removed through manual clean-up.",
				};
			case "plugin-note-id":
				if (s.writeTrelloPluginNoteId) return null;
				return {
					name: `${prefix} ${DEFAULT_TRELLO_PLUGIN_NOTE_ID_KEY}`,
					desc: "Plugin note ID writing is disabled. Clean up notes if you no longer use the third-party Trello plugin.",
				};
			default:
				return null;
		}
	}

	renderCleanupHelper(root: HTMLElement, category: AlignCategory): void {
		const count = this.getStaleCategoryCounts()[category] ?? 0;
		if (count <= 0) return;

		const info = this.getCleanupBannerInfo(category, count);
		if (!info) return;

		new Setting(root)
			.setClass("tvs-settings__cleanup-banner")
			.setName(info.name)
			.setDesc(info.desc)
			.addButton((button) => {
				const catLabel = ALIGN_CATEGORY_LABELS[category] ?? "properties";
				button
					.setButtonText("Clean up...")
					.setTooltip(`Clean up ${catLabel} across ${count} note${count === 1 ? "" : "s"}`)
					.onClick(() => {
						void alignNotesWithSettings(this.plugin, category);
					});
			});
	}

	/** A block of settings that only apply while a parent switch is on: hidden when it is off (still found by the search). */
	group(root: HTMLElement, on: boolean): HTMLElement {
		return root.createDiv({ cls: on ? "tvs-settings__dependent" : "tvs-settings__dependent is-off" });
	}

	/** Under a hidden group: says how many settings the parent switch would reveal. */
	groupHint(root: HTMLElement, holder: HTMLElement): void {
		if (!holder.hasClass("is-off")) return;
		const count = holder.querySelectorAll(".setting-item:not(.setting-item-heading)").length;
		if (count > 0) root.createDiv({ cls: "tvs-settings__more", text: `${count} more setting${count === 1 ? "" : "s"} when this is on.` });
	}

	toggleField(root: HTMLElement, name: string, desc: string, get: () => boolean, set: (value: boolean) => void): Setting {
		return new Setting(root)
			.setName(name)
			.setDesc(desc)
			.addToggle((toggle) =>
				toggle.setValue(get()).onChange((value) => {
					set(value);
					void this.save();
				}),
			);
	}

	/** A whole-number field; an unusable entry is ignored until it parses, then clamped to `min`..`max`. */
	numberField(
		root: HTMLElement,
		name: string,
		desc: string,
		get: () => number,
		set: (value: number) => void,
		min: number,
		max = Number.POSITIVE_INFINITY,
	): Setting {
		return new Setting(root)
			.setName(name)
			.setDesc(desc)
			.addText((text) =>
				text.setValue(String(get())).onChange((value) => {
					const parsed = Number(value);
					if (value.trim() === "" || !Number.isFinite(parsed)) return;
					set(Math.min(max, Math.max(min, parsed)));
					void this.save();
				}),
			);
	}

	textField(
		root: HTMLElement,
		name: string,
		desc: string,
		get: () => string,
		set: (value: string) => void,
		placeholder = "",
	): Setting {
		return new Setting(root)
			.setName(name)
			.setDesc(desc)
			.addText((text) =>
				text.setPlaceholder(placeholder).setValue(get()).onChange((value) => {
					set(value);
					void this.save();
				}),
			);
	}

	private renderAuditOutput(root: HTMLElement): void {
		new Setting(root).setName("Audit output").setHeading();
		root.createEl("p", {
			cls: "setting-item-description",
			text: "Where the report-producing commands write their results.",
		});

		if (this.plugin.settings.boards.length > 0) {
			const boards = registeredBoards(this.plugin.settings);
			this.track(new Setting(root)
				.setName("Audit one board only")
				.setDesc(
					"Link and location reports, and the change log, cover every registered board by default, each list or card named after its board. " +
						"Pick one board to report on it alone (a broken link is still judged against all of them).",
				)
				.addDropdown((dropdown) => {
					dropdown.addOption("", "All boards");
					for (const board of boards) dropdown.addOption(board.id, board.name || DEFAULT_BOARD_LABEL);
					dropdown.setValue(this.plugin.settings.auditBoardFilter).onChange((value) => {
						this.plugin.settings.auditBoardFilter = value;
						void this.save();
					});
				}), "auditBoardFilter");

			this.track(new Setting(root)
				.setName("Ask which board to audit")
				.setDesc("Each audit starts by asking for a board (or all of them), instead of using the choice above.")
				.addToggle((toggle) =>
					toggle.setValue(this.plugin.settings.auditAskBoard).onChange((value) => {
						this.plugin.settings.auditAskBoard = value;
						void this.save();
					}),
				), "auditAskBoard");
		}

		this.track(new Setting(root)
			.setName("Treat subfolders as well-placed")
			.setDesc(
				'Used by "Move misplaced notes to their card\'s folder": on keeps notes organized in subfolders under their card\'s mapped folder; off expects every note directly inside the mapped folder.',
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.locationAllowSubfolders).onChange((value) => {
					this.plugin.settings.locationAllowSubfolders = value;
					void this.save();
				}),
			), "locationAllowSubfolders");

		this.track(new Setting(root)
			.setName("Auto-create report notes")
			.setDesc(
				"Create the report note below when it doesn't exist yet, instead of blocking the audit with an error.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.autoCreateReportNote).onChange((value) => {
					this.plugin.settings.autoCreateReportNote = value;
					void this.save();
				}),
			), "autoCreateReportNote");

		this.track(new Setting(root)
			.setName("Link audit report note")
			.setDesc('Path of the note "Report unlinked cards and notes" writes its report into.')
			.addText((text) => {
				text
					.setPlaceholder("Projects/Trello Link Report.md")
					.setValue(this.plugin.settings.linkAuditReportPath)
					.onChange((value) => {
						this.plugin.settings.linkAuditReportPath = normalizeVaultPath(value.trim());
						void this.save();
					});
				new VaultPathSuggest(this.app, text.inputEl, () =>
					this.app.vault.getMarkdownFiles().map((file) => file.path),
				);
			}), "linkAuditReportPath");

		this.track(new Setting(root)
			.setName("Location audit report note")
			.setDesc('Path of the note "Report notes in the wrong folder" writes its report into.')
			.addText((text) => {
				text
					.setPlaceholder("Projects/Trello Location Report.md")
					.setValue(this.plugin.settings.locationAuditReportPath)
					.onChange((value) => {
						this.plugin.settings.locationAuditReportPath = normalizeVaultPath(value.trim());
						void this.save();
					});
				new VaultPathSuggest(this.app, text.inputEl, () =>
					this.app.vault.getMarkdownFiles().map((file) => file.path),
				);
			}), "locationAuditReportPath");

		this.track(new Setting(root)
			.setName("Change log report note")
			.setDesc('Path of the markdown note "Audit changes" writes its log into.')
			.addText((text) => {
				text
					.setPlaceholder("Projects/Trello Change Log.md")
					.setValue(this.plugin.settings.changesReportPath)
					.onChange((value) => {
						this.plugin.settings.changesReportPath = normalizeVaultPath(value.trim());
						void this.save();
					});
				new VaultPathSuggest(this.app, text.inputEl, () =>
					this.app.vault.getMarkdownFiles().map((file) => file.path),
				);
			}), "changesReportPath");

		this.track(new Setting(root)
			.setName("Change log HTML page")
			.setDesc(
				'Path of the standalone HTML page "Export change log as HTML" writes into — ' +
					"created if missing, overwritten if it already exists.",
			)
			.addText((text) => {
				text
					.setPlaceholder("Projects/Trello Changes.html")
					.setValue(this.plugin.settings.changesHtmlPath)
					.onChange((value) => {
						this.plugin.settings.changesHtmlPath = normalizeVaultPath(value.trim());
						void this.save();
					});
				// Suggests folders, not markdown-file list above — this page
				// is machine-generated and usually doesn't exist yet on first setup.
				new VaultPathSuggest(this.app, text.inputEl, () => this.folderCandidates());
			}), "changesHtmlPath");
	}

	private renderArbitration(root: HTMLElement): void {
		new Setting(root).setName("Arbitration & safety").setHeading();
		root.createEl("p", {
			cls: "setting-item-description",
			text: "Core rules every sync respects: who wins when both sides changed, and the switches that guard against an unwanted write or deletion.",
		});

		this.track(new Setting(root)
			.setName("Arbitration")
			.setDesc("Who wins when both the note and the card changed.")
			.addDropdown((dropdown) => {
				for (const [value, label] of Object.entries(POLICY_LABELS)) dropdown.addOption(value, label);
				dropdown.setValue(this.plugin.settings.policy).onChange((value) => {
					this.plugin.settings.policy = value as ConflictPolicy;
					void this.save();
				});
			}), "policy");

		this.track(new Setting(root)
			.setName("Clock margin (seconds)")
			.setDesc(
				"Below this gap, both sides are considered simultaneous: the divergence is " +
					"reported as a conflict instead of being resolved by a coin flip.",
			)
			.addText((text) =>
				text.setValue(String(this.plugin.settings.marginSeconds)).onChange((value) => {
					const parsed = Number.parseInt(value, 10);
					this.plugin.settings.marginSeconds = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
					void this.save();
				}),
			), "marginSeconds");

		this.track(new Setting(root)
			.setName("Sync titles")
			.setDesc("Renames the note from the card's title, and vice versa.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.syncTitle).onChange((value) => {
					this.plugin.settings.syncTitle = value;
					void this.save();
				}),
			), "syncTitle");

		this.track(new Setting(root)
			.setName("Sync descriptions")
			.setDesc("Synchronizes the note body and the card description. Off keeps both sides intact and syncs only metadata.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.syncDescription).onChange((value) => {
					this.plugin.settings.syncDescription = value;
					void this.save();
				}),
			), "syncDescription");

		this.track(new Setting(root)
			.setName("Sync due dates")
			.setDesc("Synchronizes the card due date with the note frontmatter (Due date key, in Frontmatter keys below).")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.syncDue).onChange((value) => {
					this.plugin.settings.syncDue = value;
					void this.save();
					this.display();
				}),
			), "syncDue");
		this.renderCleanupHelper(root, "due");

		this.track(new Setting(root)
			.setName("Dry run")
			.setDesc("Computes and shows everything that would be done, without writing anything.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.dryRun).onChange((value) => {
					this.plugin.settings.dryRun = value;
					void this.save();
				}),
			), "dryRun");

		this.track(new Setting(root)
			.setName("Clean up notes during sync")
			.setDesc("Automatically prune stale frontmatter properties when syncing cards according to active settings.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.cleanUpDuringSync).onChange((value) => {
					this.plugin.settings.cleanUpDuringSync = value;
					void this.save();
				}),
			), "cleanUpDuringSync");

		this.track(new Setting(root)
			.setName("Create missing notes")
			.setDesc("Creates a note for every card with no local match, during a list sync.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.allowCreate).onChange((value) => {
					this.plugin.settings.allowCreate = value;
					void this.save();
					this.display();
				}),
			), "allowCreate");

		this.track(new Setting(root)
			.setName("Create missing cards")
			.setDesc("Creates a card on Trello in the mapped list for every unlinked note, provided no card of the same name exists on the board or in its history.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.allowCreateCards).onChange((value) => {
					this.plugin.settings.allowCreateCards = value;
					void this.save();
					this.display();
				}),
			), "allowCreateCards");

		this.track(new Setting(root)
			.setName("Confirm before a forced sync")
			.setDesc(
				"Shows a confirmation dialog before a force pull/push at folder or vault scope (destructive by " +
					"nature: it overwrites the older side even when nothing else changed). Off for repeated use.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.confirmForceSync).onChange((value) => {
					this.plugin.settings.confirmForceSync = value;
					void this.save();
				}),
			), "confirmForceSync");

		this.track(this.toggleField(
			root,
			"Adopt a note named like a card",
			"During a folder sync, an unlinked note whose file name is exactly a card's title takes that card as its own instead of the card getting a second note. Off: such a note is only reported as unlinked.",
			() => this.plugin.settings.adoptUnlinkedNotesByName,
			(value) => (this.plugin.settings.adoptUnlinkedNotesByName = value),
		), "adoptUnlinkedNotesByName");
	}

	private renderCardLifecycle(root: HTMLElement): void {
		new Setting(root).setName("When a card changes on Trello").setHeading();
		root.createEl("p", {
			cls: "setting-item-description",
			text: "What a sync does with a note when its card was moved, archived or deleted on Trello. Every change can be undone from the sync history.",
		});

		this.track(new Setting(root)
			.setName("Card moved to another list or board")
			.setDesc("A list sync notices the card is no longer in the list. Moving a note follows the card to the folder mapped to its new list.")
			.addDropdown((dropdown) => {
				for (const [value, label] of Object.entries(ON_CARD_MOVED_LABELS)) dropdown.addOption(value, label);
				dropdown.setValue(this.plugin.settings.onCardMoved).onChange((value) => {
					this.plugin.settings.onCardMoved = value as OnCardMoved;
					void this.save();
				});
			}), "onCardMoved");

		this.track(new Setting(root)
			.setName("Card archived")
			.setDesc("The note's own text is never touched. Keeping the link means later syncs keep failing to find the card, so the default removes it.")
			.addDropdown((dropdown) => {
				for (const [value, label] of Object.entries(ON_CARD_ARCHIVED_LABELS)) dropdown.addOption(value, label);
				dropdown.setValue(this.plugin.settings.onCardArchived).onChange((value) => {
					this.plugin.settings.onCardArchived = value as OnCardArchived;
					void this.save();
					this.display();
				});
			}), "onCardArchived");

		if (this.plugin.settings.onCardArchived === "archive-folder") {
			this.track(new Setting(root)
				.setName("Archive folder")
				.setDesc("Where the notes of archived cards go. Empty keeps them where they are (and says so in the log).")
				.addText((text) => {
					text
						.setPlaceholder("Archive")
						.setValue(this.plugin.settings.archiveFolder)
						.onChange((value) => {
							this.plugin.settings.archiveFolder = normalizeVaultPath(value.trim());
							void this.save();
						});
					new VaultPathSuggest(this.app, text.inputEl, () => this.folderCandidates());
				}), "archiveFolder");

			this.track(new Setting(root)
				.setName("Also create notes for archived cards")
				.setDesc("A list-to-folder sync creates, in the archive folder, a note for every archived card of a mapped list that has none. Costs one board-wide request per run.")
				.addToggle((toggle) =>
					toggle.setValue(this.plugin.settings.archiveFolderCreateMissing).onChange((value) => {
						this.plugin.settings.archiveFolderCreateMissing = value;
						void this.save();
					}),
				), "archiveFolderCreateMissing");

			this.track(new Setting(root)
				.setName("Bring a note back when its card is unarchived")
				.setDesc("A card taken out of the archive sends its note from the archive folder back to the folder of its list.")
				.addToggle((toggle) =>
					toggle.setValue(this.plugin.settings.archiveFolderRestoreOnUnarchive).onChange((value) => {
						this.plugin.settings.archiveFolderRestoreOnUnarchive = value;
						void this.save();
					}),
				), "archiveFolderRestoreOnUnarchive");
		}

		this.track(new Setting(root)
			.setName("Card deleted")
			.setDesc("A deleted card cannot be recovered on Trello; the note is what is left.")
			.addDropdown((dropdown) => {
				for (const [value, label] of Object.entries(ON_CARD_DELETED_LABELS)) dropdown.addOption(value, label);
				dropdown.setValue(this.plugin.settings.onCardDeleted).onChange((value) => {
					this.plugin.settings.onCardDeleted = value as OnCardDeleted;
					void this.save();
				});
			}), "onCardDeleted");

		new Setting(root).setName("When you delete a synced note").setHeading();
		this.track(new Setting(root)
			.setName("Note deleted, card still on Trello")
			.setDesc("Told apart from a new card by remembering which cards had a note at the previous sync, so nothing is detected on the very first sync after updating.")
			.addDropdown((dropdown) => {
				for (const [value, label] of Object.entries(ON_LINKED_NOTE_DELETED_LABELS)) dropdown.addOption(value, label);
				dropdown.setValue(this.plugin.settings.onLinkedNoteDeleted).onChange((value) => {
					this.plugin.settings.onLinkedNoteDeleted = value as OnLinkedNoteDeleted;
					void this.save();
					this.display();
				});
			}), "onLinkedNoteDeleted");
		if (this.plugin.settings.onLinkedNoteDeleted === "ignore-card") this.renderIgnoredCards(root);

		this.track(new Setting(root)
			.setName("Confirm before unlinking a note")
			.setDesc("Asks before the command \"Unlink active note from its card\" removes the card link and every Trello property from the open note.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.confirmUnlink).onChange((value) => {
					this.plugin.settings.confirmUnlink = value;
					void this.save();
				}),
			), "confirmUnlink");

		this.track(new Setting(root)
			.setName("Card wins after a manual link")
			.setDesc("Linking a note to a card by hand (\"Link this note to the card with the same name\" or \"…to a card I choose\") pulls the card's content into the note right away, the way a note adopted by a folder sync does. Off: the first sync goes by whichever side was edited last.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.manualLinkCardWins).onChange((value) => {
					this.plugin.settings.manualLinkCardWins = value;
					void this.save();
				}),
			), "manualLinkCardWins");
	}

	private renderIgnoredCards(root: HTMLElement): void {
		const entries = Object.entries(this.plugin.ignoredCards);
		new Setting(root)
			.setName("Ignored cards")
			.setDesc(entries.length === 0 ? "None. A card lands here when you delete its note." : "These cards never get a note again. A note linked to one of them brings it back automatically.");
		for (const [cardId, { name, since }] of entries) {
			new Setting(root)
				.setName(name)
				.setDesc(`Ignored since ${since}`)
				.addButton((button) =>
					button.setButtonText("Stop ignoring").onClick(() => {
						Reflect.deleteProperty(this.plugin.ignoredCards, cardId);
						void this.save();
						this.display();
					}),
				);
		}
	}

	private renderLabels(root: HTMLElement): void {
		new Setting(root).setName("Labels").setHeading();

		this.track(new Setting(root)
			.setName("Sync labels")
			.setDesc("Whether labels are synchronized between Trello cards and notes.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.syncLabels).onChange((value) => {
					this.plugin.settings.syncLabels = value;
					void this.save();
					this.display();
				}),
			), "syncLabels");
		this.renderCleanupHelper(root, "labels");

		this.track(new Setting(root)
			.setName("Labels sync")
			.setDesc("How the note's labels (Labels key, below) and the card's assigned labels reconcile when they diverge.")
			.addDropdown((dropdown) => {
				for (const [value, label] of Object.entries(LABELS_SYNC_MODE_LABELS)) dropdown.addOption(value, label);
				dropdown.setValue(this.plugin.settings.labelsSyncMode).onChange((value) => {
					this.plugin.settings.labelsSyncMode = value as LabelSyncMode;
					void this.save();
				});
			}), "labelsSyncMode");

		this.renderLabelProperties(root);
	}

	/** Property names already used in the vault's notes, for the key field's suggestions - computed once per render. */
	private propertyKeyCandidates(): string[] {
		const keys = new Set<string>();
		for (const file of this.app.vault.getMarkdownFiles()) {
			for (const key of Object.keys(this.app.metadataCache.getFileCache(file)?.frontmatter ?? {})) keys.add(key);
		}
		keys.delete("position");
		return [...keys].sort();
	}

	private renderLabelProperties(root: HTMLElement): void {
		const settings = this.plugin.settings;
		new Setting(root).setName("Labels to properties").setHeading();
		root.createEl("p", {
			cls: "setting-item-description",
			text: "Turn a Trello label into a note property: label \"NPC\" can write type: npc, label \"Urgent\" priority: high. A label counts as present on the note when all its values are in the property. Rows with an empty key or no value do nothing.",
		});

		new Setting(root)
			.setName("Sync labels to properties")
			.setDesc("Master switch. Without a filled-in row below nothing changes.")
			.addToggle((toggle) =>
				toggle.setValue(settings.labelPropertySync).onChange((value) => {
					settings.labelPropertySync = value;
					void this.save();
					this.display();
				}),
			);

		const holder = this.group(root, settings.labelPropertySync);
				new Setting(holder)
			.setName("Direction")
			.setDesc("Both ways, only from Trello into the notes, or only from the notes onto the cards.")
			.addDropdown((dropdown) => {
				for (const [value, label] of Object.entries(LABEL_PROPERTY_DIRECTION_LABELS)) dropdown.addOption(value, label);
				dropdown.setValue(settings.labelPropertyDirection).onChange((value) => {
					settings.labelPropertyDirection = value as LabelPropertyDirection;
					void this.save();
				});
			});

		new Setting(holder)
			.setName("Propagate removals")
			.setDesc("When a pull takes a label off the card, its values leave the property; when a push finds a mapped value missing, the label leaves the card. Off: values and labels are only ever added.")
			.addToggle((toggle) =>
				toggle.setValue(settings.labelPropertyRemoveValues).onChange((value) => {
					settings.labelPropertyRemoveValues = value;
					void this.save();
				}),
			);

		new Setting(holder)
			.setName("Scan board labels")
			.setDesc("Adds a row for every label of the board that has none, and refreshes the names and colors of the others.")
			.addButton((button) =>
				button.setButtonText("Scan board labels").onClick(() => void this.scanLabels(button)),
			);

		const keys = this.propertyKeyCandidates();
		for (const row of settings.labelPropertyMappings) {
			const setting = new Setting(holder);
			const dot = setting.nameEl.createSpan({ cls: "tvs-label-dot" });
			dot.setCssProps({ "--tvs-label-color": TRELLO_LABEL_COLORS[(row.labelColor ?? "").split("_")[0] ?? ""] ?? "var(--text-faint)" });
			setting.nameEl.appendText(row.labelName === "" ? "(no name)" : row.labelName);
			if (this.goneLabels.has(row.labelId)) setting.setDesc("Deleted on Trello - remove this row.");
			setting
				.addText((text) => {
					text.setPlaceholder("Property").setValue(row.key).onChange((value) => {
						row.key = value.trim();
						void this.save();
					});
					new VaultPathSuggest(this.app, text.inputEl, () => keys);
				})
				.addText((text) =>
					text.setPlaceholder("Value, value...").setValue(row.values.join(", ")).onChange((value) => {
						row.values = value.split(",").map((v) => v.trim()).filter((v) => v !== "");
						void this.save();
					}),
				)
				.addExtraButton((button) =>
					button.setIcon("trash").setTooltip("Remove this row").onClick(() => {
						settings.labelPropertyMappings = settings.labelPropertyMappings.filter((r) => r !== row);
						void this.save();
						this.display();
					}),
				);
		}
		this.groupHint(root, holder);
	}

	private async scanLabels(button: ButtonComponent): Promise<void> {
		button.setDisabled(true);
		try {
			const labels = await this.plugin.client().getBoardLabels(this.plugin.settings.boardId);
			const { mappings, gone } = mergeScannedLabels(this.plugin.settings.labelPropertyMappings, labels);
			this.plugin.settings.labelPropertyMappings = mappings;
			this.goneLabels = gone;
			await this.save();
			new Notice(`${labels.length} label(s) on the board.`);
			this.display();
		} catch (error) {
			new Notice(`❌ ${errorMessage(error)}`);
			console.error("[trello-vault-sync]", error);
		} finally {
			button.setDisabled(false);
		}
	}

	private renderAttachments(root: HTMLElement): void {
		new Setting(root).setName("Attachments").setHeading();
		root.createEl("p", {
			cls: "setting-item-description",
			text: "Whether a card's attachments show up as frontmatter links, whether the files themselves get downloaded into the vault, and whether the card's cover becomes the note's banner image.",
		});

		// Topic 1: attachments as frontmatter links (no download).
		new Setting(root).setName("As frontmatter links").setHeading();

		this.track(new Setting(root)
			.setName("Sync attachments")
			.setDesc(
				"Pulls the card's attachments into the note's frontmatter (Attachments key/Linked cards key, " +
					"below) — a plain url in one, a wikilink to the linked card's own note (or a placeholder " +
					"by name) in the other. Pull-only. Costs one extra Trello request per note synced.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.syncAttachments).onChange((value) => {
					this.plugin.settings.syncAttachments = value;
					void this.save();
					this.display();
				}),
			), "syncAttachments");
		this.renderCleanupHelper(root, "attachments");

		if (this.plugin.settings.syncAttachments) {
			this.track(new Setting(root)
				.setName("Sync linked cards")
				.setDesc(
					"Resolves a card-link attachment to a wikilink in the Linked cards key (below). Off writes " +
						"plain attachment urls as usual but leaves this key untouched — no extra Trello request " +
						"either way, it rides the same attachment list.",
				)
				.addToggle((toggle) =>
					toggle.setValue(this.plugin.settings.syncLinkedCards).onChange((value) => {
						this.plugin.settings.syncLinkedCards = value;
						void this.save();
						this.display();
					}),
				), "syncLinkedCards");
			this.renderCleanupHelper(root, "linked-cards");
		}

		// Topic 2: downloading the files themselves into the vault.
		new Setting(root).setName("Download to vault").setHeading();

		this.track(new Setting(root)
			.setName("Download attachments")
			.setDesc(
				"⚠️ Writes binary files into the vault: downloads each uploaded (non-link) attachment to the " +
					"chosen destination below. Off by default. An attachment already present under the same name " +
					"and byte size is never re-downloaded. Downloaded binary files are not tracked in Sync history " +
					"and are not removed by \"Undo the last sync\".",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.downloadAttachments).onChange((value) => {
					this.plugin.settings.downloadAttachments = value;
					void this.save();
					this.display();
				}),
			), "downloadAttachments");

		if (this.plugin.settings.downloadAttachments) {
			this.track(new Setting(root)
				.setName("Attachment download scope")
				.setDesc('What "Download attachments" (above) actually fetches — every uploaded attachment, or just the one set as the card\'s cover.')
				.addDropdown((dropdown) => {
					dropdown.addOption("all", "All attachments");
					dropdown.addOption("cover-only", "Cover image only");
					dropdown.setValue(this.plugin.settings.attachmentsDownloadScope).onChange((value) => {
						this.plugin.settings.attachmentsDownloadScope = value === "cover-only" ? "cover-only" : "all";
						void this.save();
					});
				}), "attachmentsDownloadScope");

			this.track(new Setting(root)
				.setName("Attachment download destination")
				.setDesc("Where a downloaded attachment is written.")
				.addDropdown((dropdown) => {
					dropdown.addOption("note-folder", "Same folder as the note");
					dropdown.addOption("global-folder", "One shared folder (below)");
					dropdown.setValue(this.plugin.settings.attachmentsDestination).onChange((value) => {
						this.plugin.settings.attachmentsDestination = value === "global-folder" ? "global-folder" : "note-folder";
						void this.save();
						this.display();
					});
				}), "attachmentsDestination");

			if (this.plugin.settings.attachmentsDestination === "global-folder") {
				this.track(new Setting(root)
					.setName("Attachment download folder")
					.setDesc(
						"Required in this mode — left empty, every download is skipped and reported as an " +
							"error instead of failing silently.",
					)
					.addText((text) => {
						text
							.setPlaceholder("Attachments")
							.setValue(this.plugin.settings.attachmentsFolder)
							.onChange((value) => {
								this.plugin.settings.attachmentsFolder = normalizeVaultPath(value.trim());
								void this.save();
							});
						new VaultPathSuggest(this.app, text.inputEl, () => this.folderCandidates());
					}), "attachmentsFolder");
			}

			this.track(new Setting(root)
				.setName("Replace attachment links with local files")
				.setDesc(
					"On by default while downloads are enabled — replaces remote Trello URLs in the Attachments " +
						"frontmatter key with the downloaded file's local link. Falls back to the remote URL when a file is not present locally.",
				)
				.addToggle((toggle) =>
					toggle.setValue(this.plugin.settings.preferLocalAttachments).onChange((value) => {
						this.plugin.settings.preferLocalAttachments = value;
						void this.save();
						this.display();
					}),
				), "preferLocalAttachments");

			if (this.plugin.settings.preferLocalAttachments) {
				this.track(new Setting(root)
					.setName("Local attachment format")
					.setDesc("Link format written into the Attachments frontmatter key when using a local downloaded file.")
					.addDropdown((dropdown) => {
						dropdown.addOption("vault-path", "Vault path (e.g. Attachments/spec.pdf)");
						dropdown.addOption("wikilink", "Wikilink (e.g. [[Attachments/spec.pdf]])");
						dropdown.setValue(this.plugin.settings.attachmentsLocalFormat).onChange((value) => {
							this.plugin.settings.attachmentsLocalFormat = value === "wikilink" ? "wikilink" : "vault-path";
							void this.save();
						});
					}), "attachmentsLocalFormat");
			}
		}

		// Topic 3: the card's cover as the note's banner image.
		new Setting(root).setName("Cover image").setHeading();

		this.track(new Setting(root)
			.setName("Sync card cover")
			.setDesc(
				"Writes the card's cover image url into the note's frontmatter (Cover key, below) — readable by " +
					"Pixelbanner or any other banner plugin that reads the same key. Pull-only, no extra Trello request.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.syncCardCover).onChange((value) => {
					this.plugin.settings.syncCardCover = value;
					void this.save();
					this.display();
				}),
			), "syncCardCover");
		this.renderCleanupHelper(root, "cover");

		if (this.plugin.settings.syncCardCover) {
			this.track(new Setting(root)
				.setName("Cover key")
				.setDesc(
					'The frontmatter key holding the cover image url — "banner" is what Pixelbanner itself reads. ' +
						"Empty resets it to the default key.",
				)
				.addText((text) =>
					text.setValue(this.plugin.settings.coverFrontmatterKey).onChange((value) => {
						this.plugin.settings.coverFrontmatterKey = safeFrontmatterKey(value, DEFAULT_COVER_KEY);
						void this.save();
					}),
				), "coverFrontmatterKey");

			this.track(new Setting(root)
				.setName("Prefer local cover")
				.setDesc(
					"When a downloaded cover image exists in the vault (needs \"Download attachments\" above), " +
						"write its local link into the cover frontmatter key instead of the remote Trello url. " +
						"Falls back to the remote url if not downloaded.",
				)
				.addToggle((toggle) =>
					toggle.setValue(this.plugin.settings.preferLocalCover).onChange((value) => {
						this.plugin.settings.preferLocalCover = value;
						void this.save();
						this.display();
					}),
				), "preferLocalCover");

			if (this.plugin.settings.preferLocalCover) {
				this.track(new Setting(root)
					.setName("Local cover format")
					.setDesc("Link format written into the frontmatter when using a local cover.")
					.addDropdown((dropdown) => {
						dropdown.addOption("vault-path", "Vault path (e.g. Attachments/cover.jpg)");
						dropdown.addOption("wikilink", "Wikilink (e.g. [[Attachments/cover.jpg]])");
						dropdown.setValue(this.plugin.settings.coverLocalFormat).onChange((value) => {
							this.plugin.settings.coverLocalFormat = value === "wikilink" ? "wikilink" : "vault-path";
							void this.save();
						});
					}), "coverLocalFormat");
			}
		}
	}

	private renderChecklists(root: HTMLElement): void {
		new Setting(root).setName("Checklists").setHeading();
		root.createEl("p", {
			cls: "setting-item-description",
			text: "Whether a card's checklists mirror into the note's body as Markdown tasks.",
		});

		this.track(new Setting(root)
			.setName("Sync checklists")
			.setDesc(
				"Mirrors the card's checklists as Markdown tasks under the checklist section (Checklist section " +
					"heading, below), always the last thing in the note. Checking a box in Obsidian pushes that " +
					"state to Trello even when nothing else changed; which items/checklists exist always follows " +
					"Trello — an item typed by hand with no match on the card is dropped, never created there. " +
					"Costs one extra Trello request per note synced.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.syncChecklists).onChange((value) => {
					this.plugin.settings.syncChecklists = value;
					void this.save();
					this.display();
				}),
			), "syncChecklists");
		this.renderCleanupHelper(root, "checklist-section");

		const holder = this.group(root, this.plugin.settings.syncChecklists);
				this.track(new Setting(holder)
			.setName("Checklist section heading")
			.setDesc(
				"The exact line marking where the checklist section starts in a note's body — must be the last " +
					"thing in the body. ⚠️ The section under this heading is rebuilt from Trello on every sync; " +
					"changing this key doesn't move an existing section written under the old heading. Empty " +
					"resets it to the default heading.",
			)
			.addText((text) =>
				text.setValue(this.plugin.settings.checklistHeading).onChange((value) => {
					this.plugin.settings.checklistHeading = safeFrontmatterKey(value, DEFAULT_CHECKLIST_HEADING);
					void this.save();
				}),
			), "checklistHeading");
		this.groupHint(root, holder);
	}

	private renderMembers(root: HTMLElement): void {
		new Setting(root).setName("Members").setHeading();
		root.createEl("p", {
			cls: "setting-item-description",
			text: "Whether a card's assigned people show up in the note's frontmatter, as readable names.",
		});

		this.track(new Setting(root)
			.setName("Sync members")
			.setDesc(
				"Writes the card's assigned members as readable names into the note's frontmatter (Members key, " +
					"below) — removed when they leave the card. Pull-only. Costs one extra Trello request per " +
					"sync run (the board's member directory), not per note.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.syncMembers).onChange((value) => {
					this.plugin.settings.syncMembers = value;
					void this.save();
					this.display();
				}),
			), "syncMembers");
		this.renderCleanupHelper(root, "members");

		const holder = this.group(root, this.plugin.settings.syncMembers);
				this.track(new Setting(holder)
			.setName("Members key")
			.setDesc("The frontmatter key holding the card's assigned members. Empty resets it to the default key.")
			.addText((text) =>
				text.setValue(this.plugin.settings.membersFrontmatterKey).onChange((value) => {
					this.plugin.settings.membersFrontmatterKey = safeFrontmatterKey(value, DEFAULT_MEMBERS_KEY);
					void this.save();
				}),
			), "membersFrontmatterKey");
		this.groupHint(root, holder);
	}

	private renderCustomFields(root: HTMLElement): void {
		new Setting(root).setName("Custom fields").setHeading();
		root.createEl("p", {
			cls: "setting-item-description",
			text: "Whether a card's custom fields (text, number, date, checkbox, dropdown) show up in the note's frontmatter.",
		});

		this.track(new Setting(root)
			.setName("Sync custom fields")
			.setDesc(
				"Writes the card's custom fields into a single frontmatter object (Custom fields key, below), " +
					"keyed by each field's own label. Pull-only. No extra Trello request per note (values ride the " +
					"card already fetched); the board's field-definition directory costs one request per sync run.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.syncCustomFields).onChange((value) => {
					this.plugin.settings.syncCustomFields = value;
					void this.save();
					this.display();
				}),
			), "syncCustomFields");
		this.renderCleanupHelper(root, "custom-fields");

		const holder = this.group(root, this.plugin.settings.syncCustomFields);
				this.track(new Setting(holder)
			.setName("Custom fields key")
			.setDesc(
				"The frontmatter key holding the card's custom fields, grouped under one object. Empty resets " +
					"it to the default key.",
			)
			.addText((text) =>
				text.setValue(this.plugin.settings.customFieldsFrontmatterKey).onChange((value) => {
					this.plugin.settings.customFieldsFrontmatterKey = safeFrontmatterKey(value, DEFAULT_CUSTOM_FIELDS_KEY);
					void this.save();
				}),
			), "customFieldsFrontmatterKey");
		this.groupHint(root, holder);
	}

	private renderSyncHistory(root: HTMLElement): void {
		new Setting(root).setName("Sync history").setHeading();
		root.createEl("p", {
			cls: "setting-item-description",
			text: "Keeps a record of what each sync changed, so a bad run can be undone from the sidebar or command palette.",
		});

		this.track(new Setting(root)
			.setName("Sync history")
			.setDesc(
				"Records every write a sync makes — in the vault and on Trello — so it can be undone from " +
					"\"Undo the last sync\" / \"Undo the last sync of this note\". Neither side is ever " +
					"overwritten blindly: a note, card field or checklist item that changed since the run is " +
					"skipped and reported. Cancelling a running sync cannot recall a request already sent to " +
					"Trello, but undo can put it back.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.historyEnabled).onChange((value) => {
					this.plugin.settings.historyEnabled = value;
					void this.save();
					this.display();
				}),
			), "historyEnabled");

		const holder = this.group(root, this.plugin.settings.historyEnabled);
				this.track(new Setting(holder)
			.setName("Revert Trello writes on undo")
			.setDesc(
				"On: undoing a run also reverts the Trello-side writes it made (a card's fields, a checklist " +
					"item's state). Off: only vault writes are reverted — Trello actions are skipped and reported " +
					"as disabled in settings.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.historyRevertTrelloWrites).onChange((value) => {
					this.plugin.settings.historyRevertTrelloWrites = value;
					void this.save();
				}),
			), "historyRevertTrelloWrites");

		this.track(new Setting(holder)
			.setName("Confirm before undoing")
			.setDesc(
				'On: "Undo the last sync" and "Undo the last sync of this note" ask for confirmation before ' +
					'writing anything. Off disables the modal for repeated use. "Undo a sync run (pick what to ' +
					'undo)" already ends on its own explicit confirm button and is unaffected by this setting.',
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.confirmUndo).onChange((value) => {
					this.plugin.settings.confirmUndo = value;
					void this.save();
				}),
			), "confirmUndo");

		this.track(new Setting(holder)
			.setName("Sync history — runs kept")
			.setDesc(
				"Oldest run is dropped once this many are recorded. Minimum 0 (a very large value makes data.json heavy). 0 keeps no history " +
					"at all — every run is dropped right after it completes, and undo has nothing to work with.",
			)
			.addText((text) =>
				text.setValue(String(this.plugin.settings.historyMaxRuns)).onChange((value) => {
					const parsed = Number.parseInt(value, 10);
					this.plugin.settings.historyMaxRuns = safeNonNegativeNumber(parsed, 0);
					void this.save();
				}),
			), "historyMaxRuns");
		this.groupHint(root, holder);
	}

	private renderChangelog(root: HTMLElement): void {
		this.changelogTab.render(root);
	}
}

