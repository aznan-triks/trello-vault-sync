import { describe, expect, test, vi } from "vitest";

// `main.ts` pulls in every UI module; each needs only a constructible class from
// "obsidian" to load, so any export name resolves to an empty class here.
vi.mock("obsidian", () => {
	const stub = class {};
	return new Proxy({}, { get: (_target, key) => (key === "then" ? undefined : stub), has: () => true });
});

import TrelloVaultSyncPlugin from "../src/main";
import { DEFAULT_SETTINGS } from "../src/settings/types";

function plugin() {
	const instance = new (TrelloVaultSyncPlugin as unknown as new () => TrelloVaultSyncPlugin)();
	const saveData = vi.fn(async () => {});
	Object.assign(instance, {
		saveData,
		app: { workspace: { getLeavesOfType: () => [] } },
		settings: { ...DEFAULT_SETTINGS, showPanel: false },
	});
	return { instance, saveData };
}

describe("data.json persistence", () => {
	test("a sync command that records a run writes data.json once, not twice", async () => {
		const { instance, saveData } = plugin();

		await instance.run("Sync", async () => {
			await instance.recordSyncRun("scope", [{ kind: "create", path: "a.md", fingerprint: "f" }]);
			return "done";
		});

		expect(saveData).toHaveBeenCalledTimes(1);
		expect(instance.history).toHaveLength(1);
	});
});

describe("sync bases", () => {
	test("are written to data.json with the rest", async () => {
		const { instance, saveData } = plugin();
		instance.syncBases = { c1: { body: "0a1b2c3d:4", at: 1 } };
		await instance.run("Sync", async () => "done");
		expect(saveData).toHaveBeenCalledWith(expect.objectContaining({ syncBases: { c1: { body: "0a1b2c3d:4", at: 1 } } }));
	});

	test("the engines read and write them while the setting is on", () => {
		const { instance } = plugin();
		const store = instance.noteOptions().syncBase;
		store?.set("c1", { at: 1 });
		expect(store?.get("c1")).toEqual({ at: 1, env: expect.any(String) });
		expect(instance.syncBases.c1).toEqual({ at: 1, env: expect.any(String) });
		store?.drop("c1");
		expect(instance.syncBases.c1).toBeUndefined();
	});

	test("with the setting off nothing is read, and a write drops the pair's base", () => {
		const { instance } = plugin();
		instance.syncBases = { c1: { at: 1 } };
		instance.settings.useSyncBase = false;
		const store = instance.noteOptions().syncBase;
		expect(store?.get("c1")).toBeUndefined();
		store?.set("c1", { at: 2 });
		expect(instance.syncBases.c1).toBeUndefined();
	});
});

describe("sync bases and the settings the compared values depend on", () => {
	test.each([
		["dueFrontmatterKey", "my_due"],
		["checklistHeading", "## Tasks"],
		["noteNameMaxLength", 40],
	] as const)("changing %s makes the recorded bases unreadable (clock fallback), until the next sync records them again", (key, value) => {
		const { instance } = plugin();
		instance.noteOptions().syncBase?.set("c1", { title: "A", at: 1 });
		expect(instance.noteOptions().syncBase?.get("c1")).toEqual(expect.objectContaining({ title: "A" }));

		Object.assign(instance.settings, { [key]: value });
		const store = instance.noteOptions().syncBase;
		expect(store?.get("c1")).toBeUndefined();
		store?.set("c1", { title: "A", at: 2 });
		expect(store?.get("c1")).toEqual(expect.objectContaining({ at: 2 }));
	});
});

describe("rebuildRibbon", () => {
	test("creates ribbon icons for configured commands, applies custom colors, and removes previous icons on rebuild", () => {
		const { instance } = plugin();
		const addedIcons: Array<{ icon: string; title: string; el: { style: { color: string; setProperty: ReturnType<typeof vi.fn> }; remove: ReturnType<typeof vi.fn> } }> = [];
		(instance as unknown as { addRibbonIcon: unknown }).addRibbonIcon = vi.fn(
			(icon: string, title: string, _cb: () => void) => {
				const el = {
					style: {
						color: "",
						setProperty: vi.fn(),
					},
					remove: vi.fn(),
				};
				addedIcons.push({ icon, title, el });
				return el;
			},
		);

		instance.settings.ribbonCommandIds = ["open-sidebar", "sync-active-note"];
		instance.settings.ribbonIconColors = { "open-sidebar": "#ff0000" };

		(instance as unknown as { rebuildRibbon: () => void }).rebuildRibbon();

		expect(addedIcons).toHaveLength(2);
		expect(addedIcons[0]?.title).toBe("Open the sidebar");
		expect(addedIcons[0]?.el.style.color).toBe("#ff0000");
		expect(addedIcons[0]?.el.style.setProperty).toHaveBeenCalledWith("--icon-color", "#ff0000");
		expect(addedIcons[0]?.el.style.setProperty).toHaveBeenCalledWith("--ribbon-icon-color", "#ff0000");
		expect(addedIcons[1]?.title).toBe("Sync this note with its card");
		expect(addedIcons[1]?.el.style.color).toBe("");

		(instance as unknown as { rebuildRibbon: () => void }).rebuildRibbon();
		expect(addedIcons[0]?.el.remove).toHaveBeenCalledTimes(1);
		expect(addedIcons[1]?.el.remove).toHaveBeenCalledTimes(1);
	});

	test("styles child svg element when present", () => {
		const { instance } = plugin();
		const svgEl = {
			style: {
				color: "",
				setProperty: vi.fn(),
			},
		};
		(instance as unknown as { addRibbonIcon: unknown }).addRibbonIcon = vi.fn(
			() => ({
				style: { color: "", setProperty: vi.fn() },
				querySelector: vi.fn((selector: string) => (selector === "svg" ? svgEl : null)),
				remove: vi.fn(),
			}),
		);

		instance.settings.ribbonCommandIds = ["open-sidebar"];
		instance.settings.ribbonIconColors = { "open-sidebar": "#00ff00" };

		(instance as unknown as { rebuildRibbon: () => void }).rebuildRibbon();

		expect(svgEl.style.color).toBe("#00ff00");
		expect(svgEl.style.setProperty).toHaveBeenCalledWith("stroke", "#00ff00");
	});
});

describe("ensureSidebarViewsLoaded", () => {
	test("wakes up deferred leaves, re-sets view state for unrecognized views, and refreshes SidebarView instances", async () => {
		const { instance } = plugin();
		const mockDeferredLeaf = {
			loadIfDeferred: vi.fn().mockResolvedValue(undefined),
			view: { refresh: vi.fn() },
			getViewState: vi.fn().mockReturnValue({ type: "trello-vault-sync-sidebar" }),
			setViewState: vi.fn().mockResolvedValue(undefined),
		};
		const mockForeignLeaf = {
			view: {},
			getViewState: vi.fn().mockReturnValue({ type: "trello-vault-sync-sidebar" }),
			setViewState: vi.fn().mockResolvedValue(undefined),
		};

		// Mock SidebarView import
		const { SidebarView } = await import("../src/ui/SidebarView");
		const mockSidebarView = Object.create(SidebarView.prototype);
		mockSidebarView.refresh = vi.fn();
		const mockSidebarLeaf = {
			view: mockSidebarView,
			getViewState: vi.fn(),
			setViewState: vi.fn(),
		};

		(instance as unknown as { app: { workspace: { getLeavesOfType: unknown } } }).app.workspace.getLeavesOfType = vi.fn(
			() => [mockDeferredLeaf, mockForeignLeaf, mockSidebarLeaf],
		);

		await instance.ensureSidebarViewsLoaded();

		expect(mockDeferredLeaf.loadIfDeferred).toHaveBeenCalledTimes(1);
		expect(mockForeignLeaf.setViewState).toHaveBeenCalledWith({ type: "trello-vault-sync-sidebar" });
		expect(mockSidebarView.refresh).toHaveBeenCalledTimes(1);
	});
});

describe("onload synchronous view registration", () => {
	test("registers VIEW_TYPE_TVS_SIDEBAR synchronously before loadData completes", async () => {
		const { instance } = plugin();
		(instance as unknown as { app: unknown }).app = { workspace: { onLayoutReady: vi.fn(), getLeavesOfType: () => [] } };
		const registeredViews: string[] = [];
		(instance as unknown as { registerView: unknown }).registerView = vi.fn((type: string) => {
			registeredViews.push(type);
		});

		let resolveLoadData: (val: unknown) => void;
		const loadDataPromise = new Promise((resolve) => {
			resolveLoadData = resolve;
		});
		(instance as unknown as { loadData: unknown }).loadData = vi.fn(() => loadDataPromise);
		(instance as unknown as { addSettingTab: unknown }).addSettingTab = vi.fn();
		(instance as unknown as { registerCommands: unknown }).registerCommands = vi.fn();
		(instance as unknown as { registerRibbon: unknown }).registerRibbon = vi.fn();
		(instance as unknown as { registerAutoSync: unknown }).registerAutoSync = vi.fn();

		const onloadPromise = instance.onload();

		// Check immediately before loadData completes
		expect(registeredViews).toContain("trello-vault-sync-sidebar");

		// Complete loadData
		resolveLoadData!({});
		await onloadPromise;
		expect(registeredViews).toContain("trello-vault-sync-card-view");
	});
});

describe("auto-sync bookkeeping", () => {
	type Internals = {
		lastSyncAt: number | null;
		inBackground: (body: (ctx: TrelloVaultSyncPlugin) => Promise<void>) => Promise<void>;
		autoSyncState: () => string;
		refreshSidebarViews: () => void;
	};

	test("a full sync that finishes cleanly is persisted as the timer's start", async () => {
		const { instance, saveData } = plugin();
		await instance.run("Sync", async () => "ok", { countsAsSync: true });
		const saved = (saveData.mock.calls.at(-1) as unknown[] | undefined)?.[0] as { lastSyncAt: number | null };
		expect(typeof saved.lastSyncAt).toBe("number");
	});

	test("a dry run, or a run that doesn't count as a sync, leaves the timer alone", async () => {
		const { instance } = plugin();
		instance.settings.dryRun = true;
		await instance.run("Sync", async () => "ok", { countsAsSync: true });
		instance.settings.dryRun = false;
		await instance.run("Audit", async () => "ok");
		expect((instance as unknown as Internals).lastSyncAt).toBeNull();
	});

	test("auto-sync pauses after the configured number of failures in a row, and re-enabling resumes it", async () => {
		const { instance } = plugin();
		const internals = instance as unknown as Internals;
		internals.refreshSidebarViews = () => {};
		(instance as unknown as { rebuildRibbon: () => void }).rebuildRibbon = () => {};
		instance.settings.autoSyncEnabled = true;
		instance.settings.autoSyncPauseAfterFailures = 2;
		const failing = () =>
			internals.inBackground((ctx) =>
				ctx.run("Sync", async () => {
					throw new Error("boom");
				}),
			);
		await failing();
		expect(internals.autoSyncState()).toBe("on");
		await failing();
		expect(internals.autoSyncState()).toBe("paused");
		await instance.setAutoSyncEnabled(true);
		expect(internals.autoSyncState()).toBe("on");
	});
});

describe("operations running at the same time", () => {
	const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

	test("a second operation starts while the first is still running, and does not cancel it", async () => {
		const { instance } = plugin();
		let finishFirst: () => void = () => {};
		let firstSignal: AbortSignal | undefined;
		const log: string[] = [];
		const first = instance.run("Vault sync", async (_reporter, signal) => {
			firstSignal = signal;
			log.push("first:start");
			await new Promise<void>((resolve) => (finishFirst = resolve));
			log.push("first:end");
			return "ok";
		});
		await tick();
		const second = instance.run("Location audit", async () => {
			log.push("second:start");
			return "ok";
		});
		await second;
		expect(log).toEqual(["first:start", "second:start"]);
		expect(firstSignal?.aborted).toBe(false);
		expect(instance.isSyncing()).toBe(true);
		finishFirst();
		await first;
		expect(log).toEqual(["first:start", "second:start", "first:end"]);
		expect(instance.isSyncing()).toBe(false);
	});

	test("launching the very same operation again is refused instead of stacked", async () => {
		const { instance } = plugin();
		let finishFirst: () => void = () => {};
		let runs = 0;
		const body = async () => {
			runs++;
			await new Promise<void>((resolve) => (finishFirst = resolve));
			return "ok";
		};
		const first = instance.run("Sync — a", body);
		await tick();
		await instance.run("Sync — a", body);
		expect(runs).toBe(1);
		finishFirst();
		await first;
	});

	test("beyond maxConcurrentOperations, the next operation waits for a free slot", async () => {
		const { instance } = plugin();
		instance.settings.maxConcurrentOperations = 1;
		const log: string[] = [];
		let finishFirst: () => void = () => {};
		const first = instance.run("A", async () => {
			log.push("A:start");
			await new Promise<void>((resolve) => (finishFirst = resolve));
			return "ok";
		});
		await tick();
		const second = instance.run("B", async () => {
			log.push("B:start");
			return "ok";
		});
		await tick();
		expect(log).toEqual(["A:start"]);
		finishFirst();
		await Promise.all([first, second]);
		expect(log).toEqual(["A:start", "B:start"]);
	});

	test("journal lines name their operation only while several run together", async () => {
		const { instance } = plugin();
		let finishFirst: () => void = () => {};
		const first = instance.run("Vault sync", async (reporter) => {
			reporter.log("info", "alone");
			await new Promise<void>((resolve) => (finishFirst = resolve));
			reporter.log("info", "with company");
			return "ok";
		});
		await tick();
		await instance.run("Location audit", async (reporter) => {
			reporter.log("info", "audit line");
			return "ok";
		});
		finishFirst();
		await first;
		expect(instance.journal.map((entry) => [entry.message, entry.source])).toEqual([
			["alone", undefined],
			["audit line", "Location audit"],
			["with company", undefined],
		]);
	});
});

describe("OAuth callback handling & orphan syncBase pruning", () => {
	test("handleOAuthCallback saves a valid token when CSRF state matches", async () => {
		const { instance, saveData } = plugin();
		(instance as unknown as { rebuildRibbon: () => void }).rebuildRibbon = () => {};
		(instance as unknown as { pendingOAuthState: string | null }).pendingOAuthState = "state-123";

		await instance.handleOAuthCallback({
			token: "ATTA1234567890abcdef1234567890abcdef",
			state: "state-123",
		});

		expect(instance.settings.token).toBe("ATTA1234567890abcdef1234567890abcdef");
		expect(saveData).toHaveBeenCalledTimes(1);
	});

	test("handleOAuthCallback rejects a mismatched CSRF state without overwriting the token", async () => {
		const { instance, saveData } = plugin();
		instance.settings.token = "existing-token-value";
		(instance as unknown as { pendingOAuthState: string | null }).pendingOAuthState = "expected-state";

		await instance.handleOAuthCallback({
			token: "ATTA9999999999abcdef9999999999abcdef",
			state: "wrong-state",
		});

		expect(instance.settings.token).toBe("existing-token-value");
		expect(saveData).not.toHaveBeenCalled();
	});

	test("pruneOrphanSyncBases removes stale card bases no longer referenced in the vault", () => {
		const { instance } = plugin();
		instance.syncBases = { c1: { at: 1 }, c2: { at: 2 }, c3: { at: 3 } };
		instance.vault = {
			listNotes: () => [{ path: "A.md", basename: "A", folder: "", mtime: 0 }],
			getCardRef: () => ({ cardId: "c2" }),
		} as never;

		const removed = instance.pruneOrphanSyncBases();
		expect(removed).toBe(2);
		expect(Object.keys(instance.syncBases)).toEqual(["c2"]);
	});

	test("conflict path helpers deduplicate, clear individually, and reset cleanly", () => {
		const { instance } = plugin();
		instance.setLastRunConflicts(2, ["A.md", "B.md", "A.md"]);
		expect(instance.lastRunConflicts).toBe(2);
		expect(instance.lastRunConflictPaths).toEqual(["A.md", "B.md"]);

		instance.addConflictPath("C.md");
		expect(instance.lastRunConflicts).toBe(3);
		expect(instance.lastRunConflictPaths).toEqual(["A.md", "B.md", "C.md"]);

		instance.clearConflictPath("B.md");
		expect(instance.lastRunConflicts).toBe(2);
		expect(instance.lastRunConflictPaths).toEqual(["A.md", "C.md"]);

		instance.setLastRunConflicts(0);
		expect(instance.lastRunConflicts).toBe(0);
		expect(instance.lastRunConflictPaths).toEqual([]);
	});
});
