import { Notice, Setting, requestUrl } from "obsidian";
import { BUNDLED_CHANGELOG, BUNDLED_CHANGELOG_TRUNCATED } from "../core/bundledChangelog";
import {
	buildChangelogVersionCard,
	filterAndGroupChangelog,
	parseRawChangelogMarkdown,
	type ChangelogViewMode,
	type RawChangelogItem,
} from "../core/changelog";
import { errorMessage } from "../core/errorMessage";

const CHANGELOG_RAW_URL = "https://raw.githubusercontent.com/aznan-triks/trello-vault-sync/master/CHANGELOG.md";
const CHANGELOG_REPO_URL = "https://github.com/aznan-triks/trello-vault-sync/blob/master/CHANGELOG.md";

/**
 * Self-contained Changelog tab renderer extracted from `SettingsTab.ts`.
 * Ships only the latest releases offline (`BUNDLED_CHANGELOG`) to keep
 * `main.js` lean and loads full history on demand from GitHub.
 */
export class ChangelogTabRenderer {
	private rawMarkdown: string = BUNDLED_CHANGELOG;
	private isTruncatedOffline: boolean = BUNDLED_CHANGELOG_TRUNCATED;
	private loading = false;
	private fetchedAt: Date | null = null;
	private searchQuery = "";
	private sortOrder: "desc" | "asc" = "desc";
	private viewMode: ChangelogViewMode = "plain";
	private activeCats = new Set<string>(["Added", "Changed", "Fixed", "Removed", "Security"]);
	private versionFrom = "all";
	private versionTo = "all";
	private contentContainer: HTMLElement | null = null;
	private counterEl: HTMLElement | null = null;
	private timeEl: HTMLElement | null = null;
	private versionFromSelect: HTMLSelectElement | null = null;
	private versionToSelect: HTMLSelectElement | null = null;

	constructor(private readonly onResetDisplay: () => void) {}

	matchesQuery(query: string): boolean {
		return "changelog".includes(query) || this.rawMarkdown.toLowerCase().includes(query);
	}

	render(root: HTMLElement): void {
		const container = root.createDiv({ cls: "tvs-cl" });

		// 1) Header card
		const headerCard = container.createDiv({ cls: "tvs-cl-header-card" });
		const info = headerCard.createDiv({ cls: "tvs-cl-header-card__info" });
		new Setting(info).setName("Changelog & Version History").setHeading();
		const subtitle = info.createEl("p");
		subtitle.createSpan({ text: "Fetched live from Git repository (" });
		subtitle.createEl("a", {
			text: "aznan-triks/trello-vault-sync",
			href: CHANGELOG_REPO_URL,
			cls: "tvs-cl-repo-link",
		});
		subtitle.createSpan({ text: ")" });

		const actions = headerCard.createDiv({ cls: "tvs-cl-header-card__actions" });
		this.timeEl = actions.createSpan({
			cls: "tvs-cl-time",
			text: this.fetchedAt
				? `Last Git sync: ${this.fetchedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
				: this.isTruncatedOffline
					? "Recent releases (offline)"
					: "Bundled release notes",
		});

		const refreshBtn = actions.createEl("button", {
			cls: "mod-cta",
			text: this.isTruncatedOffline ? "Load full history" : "Refresh",
		});
		refreshBtn.addEventListener("click", () => {
			void this.loadFromGitHub(true);
		});

		// 2) Filter Card
		const filterCard = container.createDiv({ cls: "tvs-cl-filter-card" });

		// Row 1: Search, View Mode, Sort
		const row1 = filterCard.createDiv({ cls: "tvs-cl-filter-row" });

		const searchWrap = row1.createDiv({ cls: "tvs-cl-search-wrap" });
		const searchInput = searchWrap.createEl("input", {
			type: "text",
			cls: "tvs-cl-search-input",
			placeholder: "Search version, keyword, fix...",
			value: this.searchQuery,
		});
		searchInput.addEventListener("input", (e) => {
			const target = e.target as HTMLInputElement;
			this.searchQuery = target.value.trim().toLowerCase();
			this.renderView();
		});

		this.counterEl = searchWrap.createSpan({ cls: "tvs-cl-counter" });

		const controlGroup = row1.createDiv({ cls: "tvs-cl-control-group" });

		// Segmented View Mode
		const segmented = controlGroup.createDiv({ cls: "tvs-cl-segmented" });
		const viewModes: Array<{ mode: ChangelogViewMode; label: string }> = [
			{ mode: "all", label: "All" },
			{ mode: "plain", label: "Plain" },
			{ mode: "tech", label: "Technical" },
		];
		for (const vm of viewModes) {
			const btn = segmented.createEl("button", {
				cls: `tvs-cl-view-btn ${this.viewMode === vm.mode ? "is-active" : ""}`,
				text: vm.label,
			});
			btn.addEventListener("click", () => {
				segmented.querySelectorAll(".tvs-cl-view-btn").forEach((b) => b.removeClass("is-active"));
				btn.addClass("is-active");
				this.viewMode = vm.mode;
				this.renderView();
			});
		}

		// Sort Order Select
		const sortSelect = controlGroup.createEl("select", { cls: "tvs-cl-select" });
		const optDesc = sortSelect.createEl("option", { value: "desc", text: "Newest first" });
		const optAsc = sortSelect.createEl("option", { value: "asc", text: "Oldest first" });
		if (this.sortOrder === "asc") optAsc.selected = true;
		else optDesc.selected = true;
		sortSelect.addEventListener("change", (e) => {
			this.sortOrder = (e.target as HTMLSelectElement).value as "desc" | "asc";
			this.renderView();
		});

		// Row 2: Categories & Version Range
		const row2 = filterCard.createDiv({ cls: "tvs-cl-filter-row tvs-cl-filter-row--border" });

		const catGroup = row2.createDiv({ cls: "tvs-cl-cat-group" });
		catGroup.createSpan({ cls: "tvs-cl-cat-label", text: "Categories:" });
		const categories = [
			{ name: "Added", icon: "✨" },
			{ name: "Changed", icon: "⚡" },
			{ name: "Fixed", icon: "🐛" },
			{ name: "Removed", icon: "🗑️" },
			{ name: "Security", icon: "🛡️" },
		];
		for (const cat of categories) {
			const chip = catGroup.createEl("button", {
				cls: `tvs-cl-cat-chip ${this.activeCats.has(cat.name) ? "is-active" : ""}`,
				text: `${cat.icon} ${cat.name}`,
			});
			chip.setAttribute("data-cat", cat.name);
			chip.addEventListener("click", () => {
				if (this.activeCats.has(cat.name)) {
					if (this.activeCats.size > 1) {
						this.activeCats.delete(cat.name);
						chip.removeClass("is-active");
					}
				} else {
					this.activeCats.add(cat.name);
					chip.addClass("is-active");
				}
				this.renderView();
			});
		}

		// Version Range
		const rangeGroup = row2.createDiv({ cls: "tvs-cl-control-group" });
		rangeGroup.createSpan({ cls: "tvs-cl-cat-label", text: "Range:" });

		this.versionFromSelect = rangeGroup.createEl("select", { cls: "tvs-cl-select" });
		rangeGroup.createSpan({ text: "to", cls: "tvs-cl-range-to" });
		this.versionToSelect = rangeGroup.createEl("select", { cls: "tvs-cl-select" });

		this.versionFromSelect.addEventListener("change", (e) => {
			this.versionFrom = (e.target as HTMLSelectElement).value;
			this.renderView();
		});
		this.versionToSelect.addEventListener("change", (e) => {
			this.versionTo = (e.target as HTMLSelectElement).value;
			this.renderView();
		});

		// 3) Content Container
		this.contentContainer = container.createDiv({ cls: "tvs-cl-content" });
		this.renderView();
	}

	/** `buildChangelogVersionCard`/`parseRawChangelogMarkdown` escape all raw text before emitting their whitelisted tags. */
	private renderSafeHtml(container: HTMLElement, html: string): void {
		const parsed = new DOMParser().parseFromString(html, "text/html");
		container.append(...Array.from(parsed.body.childNodes));
	}

	private renderView(): void {
		if (!this.contentContainer) return;
		const container = this.contentContainer;
		container.empty();

		const { introHtml, rawItems } = parseRawChangelogMarkdown(this.rawMarkdown);
		this.populateVersionSelects(rawItems);

		const result = filterAndGroupChangelog(rawItems, {
			searchQuery: this.searchQuery,
			viewMode: this.viewMode,
			activeCats: this.activeCats,
			sortOrder: this.sortOrder,
			versionFrom: this.versionFrom,
			versionTo: this.versionTo,
		});

		if (this.counterEl) {
			this.counterEl.setText(
				`${result.processedItems.length} / ${rawItems.length} version${rawItems.length > 1 ? "s" : ""}`,
			);
		}

		if (result.processedItems.length === 0) {
			const empty = container.createDiv({ cls: "tvs-cl-empty" });
			empty.createDiv({ cls: "tvs-cl-empty__title", text: "No results found" });
			empty.createDiv({
				cls: "tvs-cl-empty__desc",
				text: "No updates match your current filters.",
			});
			const resetBtn = empty.createEl("button", {
				cls: "mod-cta",
				text: "Reset filters",
			});
			resetBtn.addEventListener("click", () => this.resetFilters());
			return;
		}

		if (introHtml) {
			const introEl = container.createDiv();
			this.renderSafeHtml(introEl, introHtml);
		}

		for (const group of result.dateGroups) {
			const isHistorical =
				group.date.toLowerCase().includes("history") ||
				group.date.toLowerCase().includes("historique");
			const groupEl = container.createDiv({ cls: "tvs-cl-date-group" });

			const headerEl = groupEl.createDiv({ cls: "tvs-cl-date-header" });
			headerEl.createSpan({
				cls: "tvs-cl-date-header__title",
				text: group.date,
			});
			if (!isHistorical) {
				headerEl.createSpan({
					cls: "tvs-cl-counter",
					text: `${group.versions.length} version${group.versions.length > 1 ? "s" : ""}`,
				});
			}

			const listEl = groupEl.createDiv({ cls: "tvs-cl-versions-list" });
			for (const item of group.versions) {
				const cardWrapper = listEl.createDiv();
				this.renderSafeHtml(cardWrapper, buildChangelogVersionCard(item));
			}
		}

		if (this.isTruncatedOffline) {
			const banner = container.createDiv({ cls: "tvs-cl-offline-banner" });
			banner.createSpan({
				text: "Only the latest releases are bundled offline to keep the plugin lightweight.",
			});
			const loadBtn = banner.createEl("button", { text: "Load full history from GitHub" });
			loadBtn.addEventListener("click", () => void this.loadFromGitHub(true));
		}
	}

	private populateVersionSelects(rawItems: RawChangelogItem[]): void {
		if (!this.versionFromSelect || !this.versionToSelect) return;
		const uniqueVers = rawItems.map((i) => i.ver).filter((v, idx, a) => v && a.indexOf(v) === idx);
		const currentFrom = this.versionFrom;
		const currentTo = this.versionTo;

		this.versionFromSelect.empty();
		this.versionToSelect.empty();

		this.versionFromSelect.createEl("option", { value: "all", text: "All versions" });
		this.versionToSelect.createEl("option", { value: "all", text: "Latest version" });

		for (const v of uniqueVers) {
			this.versionFromSelect.createEl("option", { value: v, text: v });
			this.versionToSelect.createEl("option", { value: v, text: v });
		}

		this.versionFromSelect.value = currentFrom;
		this.versionToSelect.value = currentTo;
	}

	private resetFilters(): void {
		this.searchQuery = "";
		this.sortOrder = "desc";
		this.viewMode = "plain";
		this.activeCats = new Set(["Added", "Changed", "Fixed", "Removed", "Security"]);
		this.versionFrom = "all";
		this.versionTo = "all";
		this.onResetDisplay();
	}

	private async loadFromGitHub(forceRefresh = false): Promise<void> {
		if (this.loading) return;
		this.loading = true;
		if (this.timeEl) {
			this.timeEl.setText("Fetching changelog from GitHub...");
		}

		try {
			const headers = forceRefresh ? { "Cache-Control": "no-cache" } : undefined;
			const res = await requestUrl({
				url: CHANGELOG_RAW_URL,
				method: "GET",
				headers,
				throw: false,
			});
			this.loading = false;
			if (res.status >= 200 && res.status < 300 && res.text) {
				this.rawMarkdown = res.text;
				this.isTruncatedOffline = false;
				this.fetchedAt = new Date();
				if (this.timeEl) {
					this.timeEl.setText(
						`Last Git sync: ${this.fetchedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
					);
				}
				new Notice("Changelog updated from GitHub.");
				this.renderView();
			} else {
				if (this.timeEl) {
					this.timeEl.setText("Git sync failed (using bundled changelog)");
				}
				new Notice(`Could not fetch changelog from GitHub (HTTP ${res.status}).`);
			}
		} catch (err) {
			this.loading = false;
			if (this.timeEl) {
				this.timeEl.setText("Git sync error (using bundled changelog)");
			}
			new Notice(`Could not fetch changelog from GitHub: ${errorMessage(err)}`);
		}
	}
}
