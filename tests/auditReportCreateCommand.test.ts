import { afterEach, describe, expect, test, vi } from "vitest";

// Same obsidian stub as tests/createNoteCommand.test.ts — the command pulls in
// modals that only need to satisfy `extends` under vitest.
vi.mock("obsidian", () => ({
	Notice: class Notice {
		static messages: string[] = [];
		constructor(message?: string) {
			Notice.messages.push(message ?? "");
		}
	},
	Modal: class Modal {
		contentEl = { empty: () => {}, addClass: () => {}, createEl: () => ({}), createDiv: () => ({}) };
		constructor(_app: unknown) {}
		open(): void {}
		close(): void {}
	},
	FuzzySuggestModal: class FuzzySuggestModal {
		constructor(_app: unknown) {}
		setPlaceholder(_text: string): void {}
		open(): void {}
	},
	AbstractInputSuggest: class AbstractInputSuggest {
		constructor(_app: unknown, _inputEl: unknown) {}
	},
}));

import { Notice } from "obsidian";
import { createFromAuditReport, linkMatchesFromAuditReport } from "../src/commands/auditReportCreateCommand";
import type { CommandContext } from "../src/commands/context";
import { buildLinkReport } from "../src/core/auditReport";
import { DEFAULT_SETTINGS, type TrelloVaultSyncSettings } from "../src/settings/types";
import { TrelloClient } from "../src/trello/client";
import { AuditReportGroupPickerModal, type AuditReportGroupChoice } from "../src/ui/AuditReportGroupPickerModal";
import { ConfirmModal } from "../src/ui/ConfirmModal";
import { MultiSelectPickerModal } from "../src/ui/MultiSelectPickerModal";
import { card, FakeVault, recordingReporter, routedTransport, FATE_OPTIONS } from "./fakes";

const REPORT_PATH = "Reports/Links.md";
const linked = (cardId: string) => `---\ntrello_board_card_id: "board;${cardId}"\n---\n\nbody`;

const report = buildLinkReport({
	scope: "",
	timestamp: "t",
	listNames: new Map([
		["l1", "To do"],
		["l2", "Done"],
	]),
	orphanCards: [
		{ id: "c1", name: "Card One", url: "https://trello.com/c/c1", idList: "l1" },
		{ id: "c2", name: "Card Two", url: "https://trello.com/c/c2", idList: "l1" },
		{ id: "c3", name: "Card Three", url: "https://trello.com/c/c3", idList: "l2" },
		{ id: "c4", name: "Since linked", url: "https://trello.com/c/c4", idList: "l1" },
	],
	phantomNotes: [{ path: "Ideas/ghost.md", basename: "ghost", folder: "Ideas", cardId: "gone" }],
	unlinkedNotes: [
		{ path: "Ideas/free.md", basename: "free", folder: "Ideas", cardId: null },
		{ path: "Ideas/ticked.md", basename: "ticked", folder: "Ideas", cardId: null },
	],
	checked: new Set(["https://trello.com/c/c2", "Ideas/ticked.md"]),
});

function setup(settings: Partial<TrelloVaultSyncSettings> = {}, reportContent: string | null = report) {
	const vault = new FakeVault({
		"Ideas/free.md": { content: "free body" },
		"Ideas/ticked.md": { content: "ticked body" },
		"Ideas/ghost.md": { content: linked("gone") },
		"Done/linked.md": { content: linked("c4") },
		...(reportContent === null ? {} : { [REPORT_PATH]: { content: reportContent } }),
	});
	const routed = routedTransport({
		"/boards/board/cards": [
			card({ id: "c1", idList: "l1", name: "Card One" }),
			card({ id: "c2", idList: "l1", name: "Card Two" }),
			card({ id: "c3", idList: "l2", name: "Card Three" }),
			card({ id: "c4", idList: "l1", name: "Since linked" }),
		],
		"/boards/board/lists": [
			{ id: "l1", name: "To do" },
			{ id: "l2", name: "Done" },
		],
		"/boards/board/labels": [],
	});
	const reporter = recordingReporter();
	const ctx: CommandContext = {
		app: {} as CommandContext["app"],
		vault,
		settings: {
			...DEFAULT_SETTINGS,
			boardId: "board",
			mappings: [
				{ listId: "l1", folder: "Projects", templateName: "" },
				{ listId: "l2", folder: "Archive", templateName: "" },
			],
			phantomCardListId: "l1",
			confirmBatchCreate: false,
			...settings,
		},
		journal: [],
		history: [],
		recordSyncRun: async () => {},
		setHistory: async () => {},
		client: () => new TrelloClient({ apiKey: "k", token: "t" }, routed.transport),
		fetchBinary: async () => null,
		run: async (_title, body) => {
			await body(reporter, new AbortController().signal);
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
		auditOptions: () => ({ scope: "", boardId: "board", reportPath: REPORT_PATH, timestamp: "t", excludedFolders: [] }),
		activateSidebarView: async () => {},
		saveSettings: async () => {},
	};
	const cardPosts = () => routed.requests.filter((r) => r.method === "POST" && r.url.includes("/cards"));
	return { vault, ctx, reporter, cardPosts };
}

function capturePicker() {
	const captured: { choices?: AuditReportGroupChoice[]; onPick?: (choice: AuditReportGroupChoice) => void } = {};
	vi.spyOn(AuditReportGroupPickerModal.prototype, "open").mockImplementation(function (this: AuditReportGroupPickerModal) {
		const self = this as unknown as { choices: AuditReportGroupChoice[]; onPick: (choice: AuditReportGroupChoice) => void };
		captured.choices = self.choices;
		captured.onPick = self.onPick;
	});
	return captured;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const pick = (captured: ReturnType<typeof capturePicker>, label: string) => {
	const choice = captured.choices?.find((c) => c.label.startsWith(label));
	if (!choice) throw new Error(`no choice ${label} in ${captured.choices?.map((c) => c.label).join(" / ")}`);
	captured.onPick!(choice);
};

afterEach(() => {
	vi.restoreAllMocks();
	(Notice as unknown as { messages: string[] }).messages.length = 0;
});

describe("createFromAuditReport", () => {
	test("offers 'All groups' first, then each group with unchecked items and its counts", async () => {
		const captured = capturePicker();
		const { ctx } = setup();
		await createFromAuditReport(ctx);
		expect(captured.choices?.map((c) => c.label)).toEqual([
			"All groups — 3 card(s) → notes · 1 note(s) → cards",
			"📋 To do — 2 unchecked card(s) (1 checked)",
			"📋 Done — 1 unchecked card(s)",
			"📁 Ideas — 1 unchecked note(s) (1 checked)",
		]);
	});

	test("all groups: creates notes for unchecked cards and cards for unchecked notes, skipping stale items", async () => {
		const captured = capturePicker();
		const { ctx, vault, reporter, cardPosts } = setup();
		await createFromAuditReport(ctx);
		pick(captured, "All groups");
		await flush();
		await flush();

		expect(vault.exists("Projects/Card One.md")).toBe(true);
		expect(vault.exists("Projects/Card Two.md")).toBe(false); // checked
		expect(vault.exists("Archive/Card Three.md")).toBe(true);
		expect(vault.exists("Projects/Since linked.md")).toBe(false); // no longer orphan
		expect(cardPosts()).toHaveLength(1); // Ideas/free.md only — ticked and phantom notes excluded
		expect(reporter.logs.some((l) => l.level === "skip" && l.message.includes("https://trello.com/c/c4"))).toBe(true);
	});

	test("cancelling the notes step does not start the cards step", async () => {
		const captured = capturePicker();
		const { ctx, cardPosts, reporter } = setup();
		ctx.run = async (title, body) => {
			const controller = new AbortController();
			if (title.startsWith("Create notes")) controller.abort(); // user hits Cancel during the notes batch
			await body(reporter, controller.signal).catch(() => undefined);
		};
		await createFromAuditReport(ctx);
		pick(captured, "All groups");
		await flush();
		await flush();

		expect(cardPosts()).toHaveLength(0);
	});

	test("one group: only that Trello list's unchecked cards", async () => {
		const captured = capturePicker();
		const { ctx, vault, cardPosts } = setup();
		await createFromAuditReport(ctx);
		pick(captured, "📋 Done");
		await flush();
		await flush();

		expect(vault.exists("Archive/Card Three.md")).toBe(true);
		expect(vault.exists("Projects/Card One.md")).toBe(false);
		expect(cardPosts()).toHaveLength(0);
	});

	test("waits for confirmation when confirmBatchCreate is on", async () => {
		const captured = capturePicker();
		let message = "";
		let confirm: (() => void) | undefined;
		vi.spyOn(ConfirmModal.prototype, "open").mockImplementation(function (this: ConfirmModal) {
			const self = this as unknown as { message: string; onConfirm: () => void };
			message = self.message;
			confirm = self.onConfirm;
		});
		const { ctx, vault } = setup({ confirmBatchCreate: true });
		await createFromAuditReport(ctx);
		pick(captured, "All groups");
		await flush();

		expect(message).toContain("2 note(s)");
		expect(message).toContain("1 card(s)");
		expect(message).toContain("1 item(s) skipped");
		expect(vault.exists("Projects/Card One.md")).toBe(false);

		confirm!();
		await flush();
		await flush();
		expect(vault.exists("Projects/Card One.md")).toBe(true);
	});

	test("a disabled direction hides its groups and creates nothing for it", async () => {
		const captured = capturePicker();
		const { ctx, cardPosts } = setup({ auditReportCreateCards: false });
		await createFromAuditReport(ctx);
		expect(captured.choices?.some((c) => c.label.includes("📁"))).toBe(false);
		pick(captured, "All groups");
		await flush();
		await flush();
		expect(cardPosts()).toHaveLength(0);
	});

	test("both directions disabled: says so, opens nothing", async () => {
		const captured = capturePicker();
		const { ctx } = setup({ auditReportCreateNotes: false, auditReportCreateCards: false });
		await createFromAuditReport(ctx);
		expect(captured.choices).toBeUndefined();
		expect((Notice as unknown as { messages: string[] }).messages.join(" ")).toContain("disabled");
	});

	test("no link report in the note: asks to run the link audit first", async () => {
		const captured = capturePicker();
		const { ctx } = setup({}, "just notes");
		await createFromAuditReport(ctx);
		expect(captured.choices).toBeUndefined();
		expect((Notice as unknown as { messages: string[] }).messages.join(" ")).toMatch(/Run "Report unlinked cards and notes/);
	});

	test("dry-run creates nothing", async () => {
		const captured = capturePicker();
		const { ctx, vault, cardPosts } = setup({ dryRun: true });
		await createFromAuditReport(ctx);
		pick(captured, "All groups");
		await flush();
		await flush();
		expect(vault.exists("Projects/Card One.md")).toBe(false);
		expect(cardPosts()).toHaveLength(0);
	});

	test("auto-checks processed items in the link report when auditReportAutoCheck is enabled", async () => {
		const captured = capturePicker();
		const { ctx, vault } = setup({ auditReportAutoCheck: true });
		await createFromAuditReport(ctx);
		pick(captured, "All groups");
		await flush();
		await flush();

		const updatedReport = vault.contentOf(REPORT_PATH);
		expect(updatedReport).toContain("- [x] [Card One](https://trello.com/c/c1)");
		expect(updatedReport).toContain("- [x] [Card Three](https://trello.com/c/c3)");
		expect(updatedReport).toContain("- [x] [[Ideas/free.md|free]]");
	});

	test("linkMatchesFromAuditReport pairs matching orphan cards and unlinked notes and links them", async () => {
		let capturedItems: unknown[] | undefined;
		let capturedOnConfirm: ((selected: unknown[]) => void) | undefined;
		vi.spyOn(MultiSelectPickerModal.prototype, "open").mockImplementation(function (this: MultiSelectPickerModal<unknown>) {
			const self = this as unknown as { items: unknown[]; onConfirm: (selected: unknown[]) => void };
			capturedItems = self.items;
			capturedOnConfirm = self.onConfirm;
		});

		const matchReport = buildLinkReport({
			scope: "",
			timestamp: "t",
			listNames: new Map([["l1", "To do"]]),
			orphanCards: [{ id: "c1", name: "Card One", url: "https://trello.com/c/c1", idList: "l1" }],
			phantomNotes: [],
			unlinkedNotes: [{ path: "Ideas/Card One.md", basename: "Card One", folder: "Ideas", cardId: null }],
			checked: new Set(),
		});
		const { ctx, vault } = setup({ manualLinkCardWins: false, auditReportAutoCheck: true }, matchReport);
		await vault.create("Ideas/Card One.md", "local body");

		await linkMatchesFromAuditReport(ctx);
		expect(capturedItems).toHaveLength(1);
		capturedOnConfirm!(capturedItems!);
		await flush();
		await flush();

		const linkedNote = vault.noteAt("Ideas/Card One.md");
		expect(linkedNote && vault.getCardRef(linkedNote)?.cardId).toBe("c1");
		expect(vault.contentOf(REPORT_PATH)).toContain("- [x] [Card One](https://trello.com/c/c1)");
		expect(vault.contentOf(REPORT_PATH)).toContain("- [x] [[Ideas/Card One.md|Card One]]");
	});

	test("creates cards for subfolder unlinked notes in their mapped ancestor list and section when phantomNotePreferFolderMapping is true", async () => {
		const subfolderReport = buildLinkReport({
			scope: "",
			timestamp: "t",
			listNames: new Map([
				["l-chars", "Characters"],
				["l-ideas", "Ideas"],
			]),
			orphanCards: [],
			phantomNotes: [],
			unlinkedNotes: [
				{
					path: "WoT/30_Personnages/Troistagonistes/Zoom.md",
					basename: "Zoom",
					folder: "WoT/30_Personnages/Troistagonistes",
					cardId: null,
				},
			],
			checked: new Set(),
		});
		const vault = new FakeVault({
			"WoT/30_Personnages/Troistagonistes/Zoom.md": { content: "hero body" },
			[REPORT_PATH]: { content: subfolderReport },
		});
		const routed = routedTransport({
			"/boards/board/cards": [],
			"/boards/board/lists": [
				{ id: "l-chars", name: "Characters" },
				{ id: "l-ideas", name: "Ideas" },
			],
			"/lists/l-chars/cards": [
				card({ id: "sep1", idList: "l-chars", name: "Troistagonistes", pos: 100, labels: [{ id: "s", name: "Separator", color: "purple" }] }),
				card({ id: "c-end", idList: "l-chars", name: "Existing", pos: 200 }),
			],
			"/boards/board/labels": [],
		});
		const reporter = recordingReporter();
		const captured = capturePicker();
		const ctx: CommandContext = {
			app: {} as CommandContext["app"],
			vault,
			settings: {
				...DEFAULT_SETTINGS,
				boardId: "board",
				mappings: [
					{ listId: "l-chars", folder: "WoT/30_Personnages", templateName: "" },
					{ listId: "l-ideas", folder: "WoT/85_Ideas", templateName: "" },
				],
				phantomCardListId: "l-ideas",
				phantomNotePreferFolderMapping: true,
				locationAllowSubfolders: true,
				separatorLabelName: "Separator",
				sectionSource: "auto",
				sectionSubfolderDepth: "deepest",
				confirmBatchCreate: false,
			},
			journal: [],
			history: [],
			recordSyncRun: async () => {},
			setHistory: async () => {},
			client: () => new TrelloClient({ apiKey: "k", token: "t" }, routed.transport),
			fetchBinary: async () => null,
			run: async (_title, body) => {
				await body(reporter, new AbortController().signal);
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
			auditOptions: () => ({ scope: "", boardId: "board", reportPath: REPORT_PATH, timestamp: "t", excludedFolders: [] }),
			activateSidebarView: async () => {},
			saveSettings: async () => {},
		};

		await createFromAuditReport(ctx, "cards");
		pick(captured, "All folders");
		await flush();
		await flush();

		const posts = routed.requests.filter((r) => r.method === "POST" && r.url.includes("/cards"));
		expect(posts).toHaveLength(1);
		const params = new URLSearchParams(posts[0]!.body);
		expect(params.get("idList")).toBe("l-chars");
		expect(params.get("name")).toBe("Zoom");
		expect(params.get("pos")).toBe("bottom");
	});

	test("filters separator cards out of resolveAgainstLiveData when auditExcludeSeparatorCards is enabled", async () => {
		const sepCard = card({
			id: "sep1",
			idList: "l1",
			name: "Section Header",
			labels: [{ id: "s", name: "Separator", color: "purple" }],
		});
		const normalCard = card({ id: "c1", idList: "l1", name: "Card One" });
		const sepReport = buildLinkReport({
			scope: "",
			timestamp: "t",
			listNames: new Map([["l1", "To do"]]),
			orphanCards: [
				{ id: sepCard.id, name: sepCard.name, url: sepCard.url, idList: "l1" },
				{ id: normalCard.id, name: normalCard.name, url: normalCard.url, idList: "l1" },
			],
			phantomNotes: [],
			unlinkedNotes: [],
			checked: new Set(),
		});
		const vault = new FakeVault({ [REPORT_PATH]: { content: sepReport } });
		const routed = routedTransport({
			"/boards/board/cards": [sepCard, normalCard],
			"/boards/board/lists": [{ id: "l1", name: "To do" }],
			"/boards/board/labels": [],
		});
		const makeCtx = (exclude: boolean): CommandContext => ({
			app: {} as CommandContext["app"],
			vault,
			settings: {
				...DEFAULT_SETTINGS,
				boardId: "board",
				mappings: [{ listId: "l1", folder: "Projects", templateName: "" }],
				separatorLabelName: "Separator",
				auditExcludeSeparatorCards: exclude,
				confirmBatchCreate: false,
			},
			journal: [],
			history: [],
			recordSyncRun: async () => {},
			setHistory: async () => {},
			client: () => new TrelloClient({ apiKey: "k", token: "t" }, routed.transport),
			fetchBinary: async () => null,
			run: async (_title, body) => {
				await body(recordingReporter(), new AbortController().signal);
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
			auditOptions: () => ({ scope: "", boardId: "board", reportPath: REPORT_PATH, timestamp: "t", excludedFolders: [] }),
			activateSidebarView: async () => {},
			saveSettings: async () => {},
		});

		const capturedExcluded = capturePicker();
		await createFromAuditReport(makeCtx(true), "notes");
		pick(capturedExcluded, "All lists");
		await flush();
		await flush();
		expect(vault.exists("Projects/Card One.md")).toBe(true);
		expect(vault.exists("Projects/Section Header.md")).toBe(false);

		const capturedIncluded = capturePicker();
		await createFromAuditReport(makeCtx(false), "notes");
		pick(capturedIncluded, "All lists");
		await flush();
		await flush();
		expect(vault.exists("Projects/Section Header.md")).toBe(true);
	});
});
