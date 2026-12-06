import { describe, expect, test, vi } from "vitest";

// `linkActivePick` opens a modal and gets the chosen card back through its callback: capture that callback.
const picker = vi.hoisted(() => ({ pick: null as null | ((card: unknown) => void) }));
vi.mock("../src/ui/CardPickerModal", () => ({
	CardPickerModal: class CardPickerModal {
		constructor(_app: unknown, _cards: unknown, onPick: (card: unknown) => void) {
			picker.pick = onPick;
		}
		open(): void {}
	},
}));

// `noteCommands.ts` pulls in `obsidian` (for `Notice`) and, transitively via
// `CardPickerModal`/`ConflictModal`, `FuzzySuggestModal`/`Modal` — none of
// which resolve to a real module under vitest (the "obsidian" package ships
// type declarations only). `syncActive` itself never instantiates either
// modal, so a bare stub that only needs to satisfy `extends` is enough.
vi.mock("obsidian", () => ({
	Notice: class Notice {
		constructor(_message?: string) {}
	},
	Modal: class Modal {
		constructor(_app: unknown) {}
		open(): void {}
		close(): void {}
	},
	FuzzySuggestModal: class FuzzySuggestModal {
		constructor(_app: unknown) {}
		setPlaceholder(_text: string): void {}
		open(): void {}
	},
}));

import { linkActive, linkActivePick, openActiveCardOnTrello, resolveConflictForNote, reviewConflicts, syncActive, unlinkActive } from "../src/commands/noteCommands";
import { ConflictModal, type ConflictSides } from "../src/ui/ConflictModal";
import { ListPickerModal } from "../src/ui/ListPickerModal";
import type { CommandContext } from "../src/commands/context";
import { silentReporter } from "../src/obsidian/gateway";
import { DEFAULT_SETTINGS } from "../src/settings/types";
import { TrelloClient } from "../src/trello/client";
import { at, card, FakeVault, routedTransport, FATE_OPTIONS } from "./fakes";

const PATH = "note.md";
const FRONTMATTER = '---\ntrello_board_card_id: "board;c1"\n---\n\nold body';

/** Just enough of `CommandContext` for `syncActive` to run — `run()` invokes the body directly, no panel. */
function fakeContext(overrides: Partial<CommandContext> = {}): CommandContext {
	const { transport } = routedTransport({ "/cards/c1": card({ id: "c1", name: "Card", desc: "remote body" }) });
	const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
	return {
		app: {} as CommandContext["app"],
		vault: new FakeVault({ [PATH]: { content: FRONTMATTER } }),
		settings: { ...DEFAULT_SETTINGS, boardId: "board" },
		journal: [],
		history: [],
		recordSyncRun: async () => {},
		setHistory: async () => {},
		client: () => client,
		fetchBinary: async () => null,
		run: async (_title, body) => {
			await body(silentReporter, new AbortController().signal);
		},
		activeNote: () => ({ path: PATH, basename: "note", folder: "", mtime: 0 }),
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
		activateSidebarView: async () => {},
		saveSettings: async () => {},
		...overrides,
	};
}

describe("syncActive", () => {
	test("with an already-aborted signal, forwards it into syncNote and makes no Trello request", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER } });
		const { transport, requests } = routedTransport({
			"/cards/c1": card({ id: "c1", name: "Card", desc: "remote body" }),
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const ctx = fakeContext({
			vault,
			client: () => client,
			run: async (_title, body) => {
				const controller = new AbortController();
				controller.abort();
				await body(silentReporter, controller.signal);
			},
		});

		await syncActive(ctx);

		expect(requests).toHaveLength(0);
		expect(vault.contentOf(PATH)).toBe(FRONTMATTER);
	});

	test("with a live signal, syncs as usual and reaches the Trello card", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER } });
		const { transport, requests } = routedTransport({
			"/cards/c1": card({ id: "c1", name: "Card", desc: "remote body" }),
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const ctx = fakeContext({ vault, client: () => client });

		await syncActive(ctx);

		expect(requests.length).toBeGreaterThan(0);
	});
});

describe("unlinkActive", () => {
	const keys = ["trello_board_card_id"];
	const linked = () => fakeContext({ noteOptions: () => ({ policy: "newer-wins", marginMs: 0, syncTitle: true, dryRun: false, trelloPropertyKeys: keys }) });

	test("removes the Trello properties and keeps the body", async () => {
		const ctx = linked();
		await unlinkActive({ ...ctx, settings: { ...ctx.settings, confirmUnlink: false } });
		const vault = ctx.vault as FakeVault;
		expect(vault.readFrontmatter(vault.note(PATH))?.trello_board_card_id).toBeUndefined();
		expect(vault.contentOf(PATH)).toContain("old body");
	});

	test("the card's per-card view sections are dropped with the link", async () => {
		const ctx = linked();
		const vault = ctx.vault as FakeVault;
		const cardId = vault.getCardRef(vault.note(PATH))!.cardId;
		const settings = { ...ctx.settings, confirmUnlink: false, cardView: { ...ctx.settings.cardView, perCard: { [cardId]: { comments: false }, other: { cover: true } } } };
		await unlinkActive({ ...ctx, settings });
		expect(settings.cardView.perCard).toEqual({ other: { cover: true } });
	});

	test("the pair's sync base is dropped with the link, but not in a dry run", async () => {
		const bases = new Map([["c1", { at: 1 }], ["other", { at: 2 }]]);
		const syncBase = { get: (id: string) => bases.get(id), set: () => {}, drop: (id: string) => void bases.delete(id) };
		const withBase = (dryRun: boolean) =>
			fakeContext({ noteOptions: () => ({ policy: "newer-wins", marginMs: 0, syncTitle: true, dryRun, trelloPropertyKeys: keys, syncBase }), settings: { ...DEFAULT_SETTINGS, boardId: "board", confirmUnlink: false, dryRun } });
		await unlinkActive(withBase(true));
		expect([...bases.keys()]).toEqual(["c1", "other"]);
		await unlinkActive(withBase(false));
		expect([...bases.keys()]).toEqual(["other"]);
	});

	test("a note that is not linked is left alone", async () => {
		const ctx = fakeContext({ vault: new FakeVault({ [PATH]: { content: "no link" } }) });
		await unlinkActive({ ...ctx, settings: { ...ctx.settings, confirmUnlink: false } });
		expect((ctx.vault as FakeVault).contentOf(PATH)).toBe("no link");
	});
});

describe("linking a note by hand (F13)", () => {
	const CARD = card({ id: "c1", name: "note", desc: "remote body", dateLastActivity: "2026-08-01T00:00:00.000Z" });
	/** A note edited after the card's last activity: left to newer-wins, its text would overwrite the card. */
	const linkContext = (manualLinkCardWins: boolean) => {
		const vault = new FakeVault({ [PATH]: { content: "---\ntype: x\n---\n\nnote text", mtime: at("2026-09-01T00:00:00.000Z") } });
		const { transport } = routedTransport({ "/boards/board/cards": [CARD], "/cards/c1": CARD });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const ctx = fakeContext({
			vault,
			client: () => client,
			settings: { ...DEFAULT_SETTINGS, boardId: "board", manualLinkCardWins },
			activeNote: () => vault.note(PATH),
			noteOptions: (force) => ({ policy: "newer-wins", marginMs: 0, syncTitle: true, dryRun: false, ...(force ? { force } : {}) }),
		});
		return { vault, ctx };
	};

	test("linking by name pulls the card's content into the note when the card wins", async () => {
		const { vault, ctx } = linkContext(true);
		await linkActive(ctx);
		expect(vault.getCardRef(vault.note(PATH))?.cardId).toBe("c1");
		expect(vault.contentOf(PATH)).toContain("remote body");
		expect(vault.contentOf(PATH)).not.toContain("note text");
	});

	test("linking by name leaves the note's text alone when the setting is off", async () => {
		const { vault, ctx } = linkContext(false);
		await linkActive(ctx);
		expect(vault.getCardRef(vault.note(PATH))?.cardId).toBe("c1");
		expect(vault.contentOf(PATH)).toContain("note text");
	});

	test("linking by name pulls nothing when no card matches", async () => {
		const { vault, ctx } = linkContext(true);
		await linkActive({ ...ctx, activeNote: () => ({ ...vault.note(PATH), basename: "zzz" }) });
		expect(vault.getCardRef(vault.note(PATH))).toBeNull();
		expect(vault.contentOf(PATH)).toContain("note text");
	});

	test("picking a card pulls its content into the note when the card wins", async () => {
		const { vault, ctx } = linkContext(true);
		await linkActivePick(ctx);
		picker.pick?.(CARD);
		await vi.waitFor(() => expect(vault.contentOf(PATH)).toContain("remote body"));
		expect(vault.contentOf(PATH)).not.toContain("note text");
	});

	test("linking forgets what was recorded for the card, so an old base is not reused", async () => {
		const bases = new Set(["c1", "other"]);
		const syncBase = { get: () => undefined, set: () => {}, drop: (id: string) => void bases.delete(id) };
		const { ctx } = linkContext(false);
		await linkActive({ ...ctx, noteOptions: () => ({ ...ctx.noteOptions(), syncBase }) });
		expect([...bases]).toEqual(["other"]);
	});

	test("picking another card forgets the base of the card the note was linked to, and of the new one", async () => {
		const bases = new Set(["old", "c1", "other"]);
		const syncBase = { get: () => undefined, set: () => {}, drop: (id: string) => void bases.delete(id) };
		const { vault, ctx } = linkContext(false);
		await vault.setCardRef(vault.note(PATH), { boardId: "board", cardId: "old" });
		await linkActivePick({ ...ctx, noteOptions: () => ({ ...ctx.noteOptions(), syncBase }) });
		picker.pick?.(CARD);
		await vi.waitFor(() => expect(vault.getCardRef(vault.note(PATH))?.cardId).toBe("c1"));
		await vi.waitFor(() => expect([...bases]).toEqual(["other"]));
	});

	test("picking a card leaves the note's text alone when the setting is off", async () => {
		const { vault, ctx } = linkContext(false);
		await linkActivePick(ctx);
		picker.pick?.(CARD);
		await vi.waitFor(() => expect(vault.getCardRef(vault.note(PATH))?.cardId).toBe("c1"));
		await Promise.resolve();
		expect(vault.contentOf(PATH)).toContain("note text");
	});
});

describe("conflict review, metadata diffs & Trello link shortcuts", () => {
	test("resolveConflictForNote passes title/due/label metadata diffs to ConflictModal", async () => {
		const now = at("2026-12-06T12:00:00.000Z");
		const vault = new FakeVault({
			"Spec.md": {
				content: '---\ntrello_board_card_id: "board;c1"\ntrello_due: 2026-12-06\ntrello_labels:\n  - LocalTag\n---\n\nsame body',
				mtime: now,
			},
		});
		const remote = card({
			id: "c1",
			name: "Spec Renamed",
			desc: "same body",
			due: "2026-12-07T12:00:00.000Z",
			labels: [{ id: "l1", name: "RemoteTag", color: "blue" }],
			dateLastActivity: "2026-12-06T12:00:10.000Z",
		});
		const { transport } = routedTransport({ "/cards/c1": remote });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);

		let capturedSides: ConflictSides | undefined;
		const spy = vi.spyOn(ConflictModal.prototype, "open").mockImplementation(function (this: ConflictModal) {
			capturedSides = (this as unknown as { sides: ConflictSides }).sides;
		});

		const ctx = fakeContext({
			vault,
			client: () => client,
			noteOptions: () => ({ policy: "newer-wins", marginMs: 60_000, syncTitle: true, syncDue: true, syncLabels: true, dryRun: false }),
		});

		await resolveConflictForNote(ctx, vault.note("Spec.md"));
		spy.mockRestore();

		expect(capturedSides?.metadataDiffs?.map((d) => d.label)).toEqual(["Title", "Due date", "Labels"]);
	});

	test("reviewConflicts opens a picker when multiple notes conflicted and tracks conflict clearing on clean sync", async () => {
		const vault = new FakeVault({
			"A.md": { content: '---\ntrello_board_card_id: "board;c1"\n---\n\nbody' },
			"B.md": { content: '---\ntrello_board_card_id: "board;c2"\n---\n\nbody' },
		});
		let pickerItems: Array<{ id: string; name: string }> | undefined;
		const spy = vi.spyOn(ListPickerModal.prototype, "open").mockImplementation(function (this: ListPickerModal) {
			pickerItems = (this as unknown as { lists: Array<{ id: string; name: string }> }).lists;
		});

		const ctx = fakeContext({
			vault,
			lastRunConflictPaths: ["A.md", "B.md"],
		});

		await reviewConflicts(ctx);
		spy.mockRestore();
		expect(pickerItems?.map((item) => item.id)).toEqual(["A.md", "B.md"]);
	});

	test("openActiveCardOnTrello uses trello:// when openLinksIn is desktop-app", () => {
		const opened: string[] = [];
		const prevWindow = (globalThis as unknown as { window?: unknown }).window;
		(globalThis as unknown as { window: { open: (u: string) => void } }).window = {
			open: (url: string) => opened.push(url),
		};
		try {
			const ctx = fakeContext({
				settings: {
					...DEFAULT_SETTINGS,
					boardId: "board",
					cardView: { ...DEFAULT_SETTINGS.cardView, openLinksIn: "desktop-app" },
				},
			});
			openActiveCardOnTrello(ctx);
			expect(opened).toEqual(["trello://trello.com/c/c1"]);
		} finally {
			(globalThis as unknown as { window?: unknown }).window = prevWindow;
		}
	});
});
