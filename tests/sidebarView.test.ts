import { describe, expect, test, vi } from "vitest";

// Lightweight in-memory DOM fake to exercise SidebarView in Node environment
class FakeElement {
	children: FakeElement[] = [];
	classList = new Set<string>();
	attributes: Record<string, string> = {};
	listeners: Record<string, ((e: unknown) => void)[]> = {};
	text = "";
	value = "";
	style: Record<string, string> = {};

	constructor(public tagName: string = "div") {}

	empty(): void {
		this.children = [];
		this.text = "";
	}

	addClass(...cls: string[]): this {
		for (const c of cls) for (const part of c.split(" ")) if (part) this.classList.add(part);
		return this;
	}

	removeClass(...cls: string[]): this {
		for (const c of cls) for (const part of c.split(" ")) if (part) this.classList.delete(part);
		return this;
	}

	toggleClass(cls: string, val: boolean): this {
		if (val) this.addClass(cls);
		else this.removeClass(cls);
		return this;
	}

	setAttribute(name: string, val: string): void {
		this.attributes[name] = val;
	}

	getAttribute(name: string): string | undefined {
		return this.attributes[name];
	}

	addEventListener(event: string, handler: (e: unknown) => void): void {
		this.listeners[event] = this.listeners[event] ?? [];
		this.listeners[event].push(handler);
	}

	trigger(event: string, payload: unknown = {}): void {
		for (const h of this.listeners[event] ?? []) h(payload);
	}

	createEl(tag: string, options?: { cls?: string; text?: string; type?: string; attr?: Record<string, string> }): FakeElement {
		const el = new FakeElement(tag);
		if (options?.cls) el.addClass(options.cls);
		if (options?.text) el.text = options.text;
		if (options?.attr) {
			for (const [k, v] of Object.entries(options.attr)) el.setAttribute(k, v);
		}
		this.children.push(el);
		return el;
	}

	createDiv(options?: { cls?: string; text?: string }): FakeElement {
		return this.createEl("div", options);
	}

	createSpan(options?: { cls?: string; text?: string }): FakeElement {
		return this.createEl("span", options);
	}

	setText(t: string): void {
		this.text = t;
	}

	querySelectorAll(selector: string): FakeElement[] {
		const result: FakeElement[] = [];
		const isClass = selector.startsWith(".");
		const target = isClass ? selector.slice(1) : selector;

		function walk(node: FakeElement) {
			for (const child of node.children) {
				if (isClass && child.classList.has(target)) result.push(child);
				else if (!isClass && child.tagName.toLowerCase() === target.toLowerCase()) result.push(child);
				walk(child);
			}
		}

		walk(this);
		return result;
	}

	querySelector(selector: string): FakeElement | null {
		return this.querySelectorAll(selector)[0] ?? null;
	}

	remove(): void {
		// detached
	}

	focus(): void {}

	prepend(child: FakeElement): void {
		this.children.unshift(child);
	}

	get lastElementChild(): FakeElement | null {
		return this.children[this.children.length - 1] ?? null;
	}
}

// Global factory mock for createDiv
(globalThis as unknown as { createDiv: (opts?: { cls?: string }) => FakeElement }).createDiv = (opts) => {
	const el = new FakeElement("div");
	if (opts?.cls) el.addClass(opts.cls);
	return el;
};

vi.mock("obsidian", () => ({
	ItemView: class ItemView {
		contentEl = new FakeElement("div");
		registerEvent = vi.fn();
		onResize(): void {}
		constructor(public leaf: unknown) {}
	},
	Setting: class Setting {
		settingEl = new FakeElement("div");
		constructor(container: FakeElement) {
			this.settingEl.addClass("setting-item");
			container.children.push(this.settingEl);
		}
		setName(_name: string): this {
			return this;
		}
		setDesc(_desc: string): this {
			return this;
		}
		setHeading(): this {
			return this;
		}
		addToggle(cb: (toggle: { setValue: (v: boolean) => { onChange: (cb: (v: boolean) => void) => void } }) => void): this {
			let changeHandler: (v: boolean) => void = () => {};
			cb({
				setValue: () => {
					return {
						onChange: (fn: (v: boolean) => void) => {
							changeHandler = fn;
						},
					};
				},
			});
			// Expose toggle control on settingEl for testing
			(this.settingEl as unknown as { triggerToggle: (v: boolean) => void }).triggerToggle = (v: boolean) => {
				changeHandler(v);
			};
			return this;
		}
		addButton(cb: (button: { setIcon: (icon: string) => void; setButtonText: (t: string) => { onClick: (fn: () => void) => void }; buttonEl: FakeElement }) => void): this {
			const btnEl = new FakeElement("button");
			cb({
				setIcon: () => {},
				setButtonText: (t: string) => {
					btnEl.text = t;
					return {
						onClick: (fn: () => void) => {
							btnEl.addEventListener("click", fn);
						},
					};
				},
				buttonEl: btnEl,
			});
			return this;
		}
	},
	setIcon: (_el: FakeElement, _icon: string) => {},
	setTooltip: (_el: FakeElement, _tooltip: string) => {},
	Notice: class Notice {
		constructor(_message?: string) {}
	},
	Modal: class Modal {
		constructor(_app: unknown) {}
	},
	FuzzySuggestModal: class FuzzySuggestModal {
		constructor(_app: unknown) {}
		setPlaceholder(_text: string): void {}
	},
	AbstractInputSuggest: class AbstractInputSuggest {
		constructor(_app: unknown, _inputEl?: unknown) {}
	},
	SuggestModal: class SuggestModal {
		constructor(_app: unknown) {}
	},
}));

import type { CommandContext } from "../src/commands/context";
import { COMMANDS } from "../src/commands/registry";
import { DEFAULT_SETTINGS } from "../src/settings/types";
import { SidebarView, VIEW_TYPE_TVS_SIDEBAR } from "../src/ui/SidebarView";
import { FakeVault, clientFor, FATE_OPTIONS } from "./fakes";

function fakeContext(overrides: Partial<CommandContext> = {}): CommandContext {
	const { client } = clientFor([], [], []);
	return {
		app: {
			setting: {
				open: vi.fn(),
				openTabById: vi.fn(),
			},
		} as unknown as CommandContext["app"],
		vault: new FakeVault(),
		settings: {
			...DEFAULT_SETTINGS,
			apiKey: "key",
			token: "token",
			boardId: "board",
			mappings: [{ folder: "Notes", listId: "l1", templateName: "" }],
		},
		journal: [],
		history: [],
		recordSyncRun: async () => {},
		setHistory: async () => {},
		client: () => client,
		fetchBinary: async () => null,
		run: async (_title, body) => {
			await body({ log: vi.fn() } as never, new AbortController().signal);
		},
		activeNote: () => null,
		isSyncing: () => false,
		ready: () => true,
		noteOptions: () => ({ policy: "newer-wins", marginMs: 0, syncTitle: true, dryRun: false }),
		folderOptions: () => ({
			policy: "newer-wins",
			marginMs: 0,
			syncTitle: true,
			dryRun: false,
			allowCreate: true,
			...FATE_OPTIONS,
			boardId: "board",
		}),
		auditOptions: () => ({ scope: "", boardId: "board", reportPath: "", timestamp: "t", excludedFolders: [] }),
		activateSidebarView: vi.fn().mockResolvedValue(undefined),
		saveSettings: vi.fn().mockResolvedValue(undefined),
		...overrides,
	};
}

describe("SidebarView", () => {
	test("defines the correct view type, text and icon", () => {
		const ctx = fakeContext();
		const view = new SidebarView({} as never, ctx);

		expect(VIEW_TYPE_TVS_SIDEBAR).toBe("trello-vault-sync-sidebar");
		expect(view.getViewType()).toBe("trello-vault-sync-sidebar");
		expect(view.getDisplayText()).toBe("Trello Vault Sync");
		expect(view.getIcon()).toBe("panel-right");
	});

	test("renders not-ready state when credentials are missing", async () => {
		const ctx = fakeContext({ settings: { ...DEFAULT_SETTINGS, apiKey: "", token: "" } });
		const view = new SidebarView({} as never, ctx);

		await view.onOpen();

		const notReady = (view as unknown as { contentEl: FakeElement }).contentEl.querySelector(".tvs-sidebar__not-ready");
		expect(notReady).not.toBeNull();
		expect(notReady?.querySelector(".tvs-sidebar__not-ready-title")?.text).toBe("Trello Credentials Required");
	});

	test("renders all commands and allows search filtering with dynamic counter", async () => {
		const ctx = fakeContext();
		const view = new SidebarView({} as never, ctx);

		await view.onOpen();

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		const actions = content.querySelectorAll(".tvs-sidebar__action");
		expect(actions.length).toBe(COMMANDS.length);

		// Verify header and controls are present
		expect(content.querySelector(".tvs-sidebar__title")?.text).toBe("Trello Vault Sync");
		expect(content.querySelector(".tvs-sidebar__dryrun-label")?.text).toBe("Dry run mode");

		// Test search filtering and results counter
		const searchInput = content.querySelector(".tvs-sidebar__search-input");
		expect(searchInput).not.toBeNull();
		if (searchInput) {
			searchInput.value = "vault";
			searchInput.trigger("input");

			const resultsBar = content.querySelector(".tvs-sidebar__search-results-bar");
			expect(resultsBar).not.toBeNull();
			expect(resultsBar?.querySelector(".tvs-sidebar__search-results-text")?.text).toContain("Found");

			const filteredActions = content.querySelectorAll(".tvs-sidebar__action");
			expect(filteredActions.length).toBeGreaterThan(0);
			expect(filteredActions.length).toBeLessThan(COMMANDS.length);

			// Test clear search button
			const clearBtn = content.querySelector(".tvs-sidebar__search-clear");
			clearBtn?.trigger("click");
			expect(content.querySelectorAll(".tvs-sidebar__action").length).toBe(COMMANDS.length);
		}
	});

	test("updates dry-run mode and saves settings when toggled", async () => {
		const ctx = fakeContext();
		const view = new SidebarView({} as never, ctx);

		await view.onOpen();

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		const dryRunRow = content.querySelector(".tvs-sidebar__dryrun-row");
		const toggleHolder = dryRunRow?.querySelector(".setting-item") as unknown as { triggerToggle: (v: boolean) => void };

		toggleHolder.triggerToggle(true);
		expect(ctx.settings.dryRun).toBe(true);
		expect(ctx.saveSettings).toHaveBeenCalled();
	});

	test("appends journal entries dynamically and updates badge", async () => {
		const ctx = fakeContext();
		const view = new SidebarView({} as never, ctx);

		await view.onOpen();

		view.appendJournalEntry("info", "Sync completed successfully");
		view.appendJournalEntry("warn", "Warning occurred");

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		const rows = content.querySelectorAll(".tvs-panel__row");
		expect(rows.length).toBe(2);

		const badge = content.querySelector(".tvs-sidebar__journal-count-badge");
		expect(badge?.text).toBe("2");
	});

	test("triggers command execution on action click and keyboard", async () => {
		const ctx = fakeContext();
		const view = new SidebarView({} as never, ctx);

		await view.onOpen();

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		const firstAction = content.querySelector(".tvs-sidebar__action");

		const firstCmd = COMMANDS[0];
		expect(firstCmd).toBeDefined();
		if (!firstCmd) return;

		const spyRun = vi.spyOn(firstCmd, "run").mockReturnValue(undefined);
		firstAction?.trigger("click");
		expect(spyRun).toHaveBeenCalledTimes(1);

		firstAction?.trigger("keydown", { key: "Enter", preventDefault: () => {} });
		expect(spyRun).toHaveBeenCalledTimes(2);
	});

	test("re-renders on onResize when contentEl has been emptied or unrendered", async () => {
		const ctx = fakeContext();
		const view = new SidebarView({} as never, ctx);

		await view.onOpen();
		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		expect(content.children.length).toBeGreaterThan(0);

		// Simulate empty state (e.g. initial detached state before layout settled)
		content.empty();
		expect(content.children.length).toBe(0);

		// onResize triggers auto-render
		view.onResize();
		expect(content.children.length).toBeGreaterThan(0);
	});

	test("each action button carries its registry description as aria-label (§C1)", async () => {
		const ctx = fakeContext();
		const view = new SidebarView({} as never, ctx);
		await view.onOpen();

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		const firstAction = content.querySelector(".tvs-sidebar__action");
		const firstCmd = COMMANDS[0];
		expect(firstCmd).toBeDefined();
		expect(firstAction?.getAttribute("aria-label")).toContain(firstCmd?.description);
	});

	test("clear-display button truly empties the journal, not just the DOM (§C5)", async () => {
		const clearJournal = vi.fn().mockResolvedValue(undefined);
		const ctx = fakeContext({
			journal: [{ level: "info", message: "did a thing" }],
			clearJournal,
		});
		const view = new SidebarView({} as never, ctx);
		await view.onOpen();

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		const clearBtn = content.querySelector(".tvs-sidebar__clear-btn");
		clearBtn?.trigger("click");
		await Promise.resolve();

		expect(clearJournal).toHaveBeenCalledTimes(1);
		expect(content.querySelector(".tvs-sidebar__journal-empty")).not.toBeNull();
	});

	test("falls back to a display-only clear when ctx.clearJournal is absent", async () => {
		const ctx = fakeContext({ journal: [{ level: "info", message: "did a thing" }], clearJournal: undefined });
		const view = new SidebarView({} as never, ctx);
		await view.onOpen();

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		const clearBtn = content.querySelector(".tvs-sidebar__clear-btn");
		clearBtn?.trigger("click");
		await Promise.resolve();

		expect(content.querySelector(".tvs-sidebar__journal-empty")).not.toBeNull();
	});

	test("shows a conflict badge when the last run had conflicts and the setting is on (§C6)", async () => {
		const ctx = fakeContext({ lastRunConflicts: 3 });
		const view = new SidebarView({} as never, ctx);
		await view.onOpen();

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		const badges = content.querySelectorAll(".tvs-badge--warn");
		expect(badges.some((b) => b.text.includes("3 conflict"))).toBe(true);
	});

	test("hides the conflict badge when showConflictIndicator is off", async () => {
		const ctx = fakeContext({
			lastRunConflicts: 3,
			settings: { ...DEFAULT_SETTINGS, apiKey: "key", token: "token", boardId: "board", showConflictIndicator: false },
		});
		const view = new SidebarView({} as never, ctx);
		await view.onOpen();

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		const badges = content.querySelectorAll(".tvs-badge--warn");
		expect(badges.some((b) => b.text.includes("conflict"))).toBe(false);
	});

	test("hides the conflict badge when there are no conflicts", async () => {
		const ctx = fakeContext({ lastRunConflicts: 0 });
		const view = new SidebarView({} as never, ctx);
		await view.onOpen();

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		const badges = content.querySelectorAll(".tvs-badge--warn");
		expect(badges.some((b) => b.text.includes("conflict"))).toBe(false);
	});

	test("open-sidebar command triggers activateSidebarView", async () => {
		const ctx = fakeContext();
		const openCmd = COMMANDS.find((c) => c.id === "open-sidebar");
		expect(openCmd).toBeDefined();
		expect(openCmd?.icon).toBe("panel-right");
		expect(openCmd?.section).toBe("Vault");

		await openCmd?.run(ctx);
		expect(ctx.activateSidebarView).toHaveBeenCalledTimes(1);
	});

	test("registers layout-change and active-leaf-change events and re-renders if empty", async () => {
		const listeners: Record<string, (arg?: unknown) => void> = {};
		const mockWorkspace = {
			on: vi.fn((event: string, cb: (arg?: unknown) => void) => {
				listeners[event] = cb;
				return {};
			}),
		};
		const leaf = { id: "my-leaf" };
		const ctx = fakeContext({ app: { workspace: mockWorkspace } as never });
		const view = new SidebarView(leaf as never, ctx);

		await view.onOpen();
		expect(mockWorkspace.on).toHaveBeenCalledWith("layout-change", expect.any(Function));
		expect(mockWorkspace.on).toHaveBeenCalledWith("active-leaf-change", expect.any(Function));

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		content.empty();
		expect(content.children.length).toBe(0);

		listeners["active-leaf-change"]?.(leaf);
		expect(content.children.length).toBeGreaterThan(0);
	});

	test("renders pinned quick actions and lets the user pin/unpin a command", async () => {
		const ctx = fakeContext();
		const view = new SidebarView({} as never, ctx);
		await view.onOpen();

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		const favBtns = content.querySelectorAll(".tvs-sidebar__fav-btn");
		expect(favBtns.length).toBe(ctx.settings.sidebarFavoriteCommandIds.length);

		const firstPin = content.querySelector(".tvs-sidebar__pin-btn");
		expect(firstPin).not.toBeNull();
		const beforeCount = ctx.settings.sidebarFavoriteCommandIds.length;
		firstPin?.trigger("click", { stopPropagation: vi.fn() });
		expect(ctx.settings.sidebarFavoriteCommandIds.length).not.toBe(beforeCount);
		expect(ctx.saveSettings).toHaveBeenCalled();
	});

	test("shows active-note status card for the open markdown file", async () => {
		const vault = new FakeVault();
		await vault.create("Notes/Hero.md", "---\ntrello_board_card_id: b1;c42\n---\nHello");
		const mockWorkspace = {
			on: vi.fn(() => ({})),
			getActiveFile: () => ({ path: "Notes/Hero.md", extension: "md" }),
		};
		const ctx = fakeContext({ vault, app: { workspace: mockWorkspace } as never });
		const view = new SidebarView({} as never, ctx);
		await view.onOpen();

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		const noteCard = content.querySelector(".tvs-sidebar__note-card");
		expect(noteCard?.classList.has("is-hidden")).toBe(false);
		expect(noteCard?.querySelector(".tvs-sidebar__note-title")?.text).toBe("Hero");
	});

	test("refreshes active-note card when metadataCache resolves or changes", async () => {
		const vault = new FakeVault();
		await vault.create("Notes/Hero.md", "No frontmatter yet");
		const metaListeners: Record<string, () => void> = {};
		const mockApp = {
			workspace: {
				on: vi.fn(() => ({})),
				getActiveFile: () => ({ path: "Notes/Hero.md", extension: "md" }),
			},
			metadataCache: {
				on: vi.fn((event: string, cb: () => void) => {
					metaListeners[event] = cb;
					return {};
				}),
			},
		};
		const ctx = fakeContext({ vault, app: mockApp as never });
		const view = new SidebarView({} as never, ctx);
		await view.onOpen();

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		const noteCard = content.querySelector(".tvs-sidebar__note-card");
		expect(noteCard?.querySelector(".tvs-badge")?.text).toBe("Unlinked");

		// Simulate linking the note, then metadataCache firing "changed"
		const note = vault.noteAt("Notes/Hero.md")!;
		await vault.setCardRef(note, { boardId: "b1", cardId: "c99" });
		metaListeners.changed?.();
		expect(noteCard?.querySelector(".tvs-badge")?.text).toBe("Linked");
	});

	test("offers setup wizard button in not-ready state when openOnboarding is provided", async () => {
		const openOnboarding = vi.fn();
		const ctx = fakeContext({
			settings: { ...DEFAULT_SETTINGS, apiKey: "", token: "" },
			openOnboarding,
		});
		const view = new SidebarView({} as never, ctx);
		await view.onOpen();

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		const wizardBtn = content.querySelectorAll("button").find((b) =>
			b.querySelectorAll("span").some((s) => s.text === "Start setup wizard"),
		);
		expect(wizardBtn).toBeDefined();
		wizardBtn?.trigger("click");
		expect(openOnboarding).toHaveBeenCalledTimes(1);
	});

	test("filters activity journal by All / Issues / Writes and shows last-sync badge", async () => {
		const ctx = fakeContext({
			lastSyncAt: new Date(2026, 11, 6, 14, 30, 0).getTime(),
			journal: [
				{ level: "info", message: "Started" },
				{ level: "pull", message: "Updated Hero" },
				{ level: "error", message: "Failed request" },
			],
		});
		const view = new SidebarView({} as never, ctx);
		await view.onOpen();

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		expect(content.querySelector(".tvs-badge--muted")?.text).toContain("Synced");
		expect(content.querySelectorAll(".tvs-panel__row")).toHaveLength(3);

		const filterBtns = content.querySelectorAll(".tvs-sidebar__journal-filter-btn");
		const issuesBtn = filterBtns.find((b) => b.text === "Issues");
		const writesBtn = filterBtns.find((b) => b.text === "Writes");
		issuesBtn?.trigger("click");
		expect(content.querySelectorAll(".tvs-panel__row")).toHaveLength(1);
		writesBtn?.trigger("click");
		expect(content.querySelectorAll(".tvs-panel__row")).toHaveLength(1);
	});

	test("search filter matches command descriptions as well as names and ids", async () => {
		const ctx = fakeContext();
		const view = new SidebarView({} as never, ctx);
		await view.onOpen();

		const content = (view as unknown as { contentEl: FakeElement }).contentEl;
		const searchInput = content.querySelector(".tvs-sidebar__search-input");
		expect(searchInput).not.toBeNull();
		if (!searchInput) return;

		// Phrase that appears only in copy-card-url's description, not its name or id.
		searchInput.value = "clipboard";
		searchInput.trigger("input");

		const filtered = content.querySelectorAll(".tvs-sidebar__action");
		expect(filtered.length).toBeGreaterThanOrEqual(1);
		expect(filtered.some((el) => el.getAttribute("aria-label")?.includes("clipboard"))).toBe(true);
	});

	test("metadataCache changed ignores unrelated files and refreshes only for the active note", async () => {
		const handlers = new Map<string, (file?: { path: string }) => void>();
		const vault = new FakeVault({ "Notes/Active.md": { content: "hi" } });
		const ctx = fakeContext({
			vault,
			app: {
				setting: { open: vi.fn(), openTabById: vi.fn() },
				workspace: {
					on: vi.fn(),
					getActiveFile: () => ({ path: "Notes/Active.md", extension: "md" }),
				},
				metadataCache: {
					on: vi.fn((event: string, cb: (file?: { path: string }) => void) => {
						handlers.set(event, cb);
						return {};
					}),
				},
			} as unknown as CommandContext["app"],
		});
		const view = new SidebarView({} as never, ctx);
		await view.onOpen();

		const noteSpy = vi.spyOn(vault, "noteAt");
		const onChanged = handlers.get("changed");
		expect(onChanged).toBeDefined();
		onChanged?.({ path: "Notes/Other.md" });
		expect(noteSpy).not.toHaveBeenCalled();

		onChanged?.({ path: "Notes/Active.md" });
		expect(noteSpy).toHaveBeenCalledWith("Notes/Active.md");
	});
});
