import { describe, expect, test } from "vitest";
import { DEFAULT_LINKED_CARDS_KEY } from "../src/core/attachmentRef";
import { syncAllMappings, syncFolder, type FolderMapping, type FolderSyncOptions } from "../src/features/syncFolder";
import { silentReporter } from "../src/obsidian/gateway";
import { TrelloClient, type HttpRequest, type HttpResponse } from "../src/trello/client";
import { FATE_OPTIONS, FakeVault, at, card, recordingReporter, routedTransport } from "./fakes";
import type { CardFateRules } from "../src/core/cardFate";

const FOLDER = "WoT/85_Idées";
const MAPPING = { listId: "l1", folder: FOLDER, templateName: "idée (script)" };

const options: FolderSyncOptions = {
	policy: "newer-wins",
	marginMs: 0,
	syncTitle: true,
	dryRun: false,
	allowCreate: true,
	...FATE_OPTIONS,
	boardId: "board",
	// Off by default in this shared fixture — attachments/checklists/members syncing is
	// covered on its own in syncNote.test.ts (and the dedicated "syncFolder — members"
	// block below), and its extra Trello request would break request-count assertions
	// here that are about syncFolder's own list/board-fetch batching.
	syncAttachments: false,
	syncChecklists: false,
	syncMembers: false,
	syncCustomFields: false,
};

/** List cards, plus a board that holds exactly the same cards by default. */
function clientFor(cards: unknown[], boardCards: unknown[] = cards) {
	const { transport, requests } = routedTransport({
		"/lists/l1/cards": cards,
		"/boards/board/cards": boardCards,
	});
	return { client: new TrelloClient({ apiKey: "k", token: "t" }, transport), requests };
}

function clientWithCreation(listCards: unknown[], boardCards: unknown[] = listCards, actions: unknown[] = [], newCardId = "c-new", failingUrl?: string) {
	const requests: HttpRequest[] = [];
	const transport = async (req: HttpRequest): Promise<HttpResponse> => {
		requests.push(req);
		if (failingUrl && req.url.includes(failingUrl)) return { status: 400, text: "boom" };
		if (req.method === "POST" && req.url.includes("/cards")) {
			return {
				status: 200,
				text: JSON.stringify({
					id: newCardId,
					idBoard: "board",
					idList: "l1",
					name: "Fresh Note",
					desc: "Content",
					url: `https://trello.com/c/${newCardId}`,
					dateLastActivity: "2026-10-18T10:00:00.000Z",
				}),
			};
		}
		if (req.url.includes("/lists/l1/cards")) return { status: 200, text: JSON.stringify(listCards) };
		if (req.url.includes("/boards/board/cards")) return { status: 200, text: JSON.stringify(boardCards) };
		if (req.url.includes("/boards/board/actions")) return { status: 200, text: JSON.stringify(actions) };
		if (req.url.includes("/boards/board/labels")) return { status: 200, text: JSON.stringify([]) };
		if (req.method !== "GET") return { status: 200, text: "{}" };
		return { status: 404, text: "no route" };
	};
	return { client: new TrelloClient({ apiKey: "k", token: "t" }, transport), requests };
}

const linked = (cardId: string, body: string) =>
	`---\ntype: idée\ntrello_board_card_id: "board;${cardId}"\n---\n\n${body}`;

describe("syncFolder — a card copy older than the pair's last sync", () => {
	const run = async (recordedAt: number) => {
		const vault = new FakeVault({ [`${FOLDER}/Sagondo.md`]: { content: linked("c1", "old"), mtime: at("2026-01-01") } });
		const { client } = clientFor([card({ id: "c1", name: "Sagondo", desc: "new", dateLastActivity: "2026-03-01" })]);
		const syncBase = { get: () => ({ at: recordedAt }), set: () => {}, drop: () => {} };
		await syncFolder(vault, client, MAPPING, { ...options, syncBase });
		return vault.contentOf(`${FOLDER}/Sagondo.md`);
	};

	test("is not used: another operation synced the pair after the list was read, the pair is skipped", async () => {
		expect(await run(Date.now() + 60_000)).toContain("old");
	});

	test("a base recorded before the list was read changes nothing", async () => {
		expect(await run(1)).toContain("new");
	});
});

describe("syncFolder — creation", () => {
	test("creates a missing note from the template, placeholders filled", async () => {
		const vault = new FakeVault();
		vault.templates.set(
			"idée (script)",
			'---\ntype: idée\ntrello_board_card_id: "{{BOARD_ID}};{{CARD_ID}}"\n---\n{{DESCRIPTION}}',
		);
		const { client } = clientFor([card({ id: "c1", name: "Sagondo", desc: "Une cité." })]);

		const stats = await syncFolder(vault, client, MAPPING, options);

		expect(stats.created).toBe(1);
		expect(vault.contentOf(`${FOLDER}/Sagondo.md`)).toBe(
			'---\ntype: idée\ntrello_board_card_id: "board;c1"\n---\nUne cité.',
		);
	});

	test("uses defaultTemplateName when the mapping does not specify a template", async () => {
		const vault = new FakeVault();
		vault.templates.set(
			"global-fallback",
			'---\ntype: default\ntrello_board_card_id: "{{BOARD_ID}};{{CARD_ID}}"\n---\n{{DESCRIPTION}}',
		);
		const { client } = clientFor([card({ id: "c1", name: "Sagondo", desc: "Global content." })]);
		const mappingWithoutTemplate = { ...MAPPING, templateName: "" };

		await syncFolder(vault, client, mappingWithoutTemplate, { ...options, defaultTemplateName: "global-fallback" });

		expect(vault.contentOf(`${FOLDER}/Sagondo.md`)).toBe(
			'---\ntype: default\ntrello_board_card_id: "board;c1"\n---\nGlobal content.',
		);
	});

	test("a mapping override can force creation on even though the global setting is off", async () => {
		const vault = new FakeVault();
		const { client } = clientFor([card({ id: "c1", name: "Sagondo" })]);
		const mapping: FolderMapping = { ...MAPPING, allowCreateOverride: "on" };

		const stats = await syncFolder(vault, client, mapping, { ...options, allowCreate: false });

		expect(stats.created).toBe(1);
	});

	test("a mapping override can force creation off even though the global setting is on", async () => {
		const vault = new FakeVault();
		const { client } = clientFor([card({ id: "c1", name: "Sagondo" })]);
		const mapping: FolderMapping = { ...MAPPING, allowCreateOverride: "off" };

		const stats = await syncFolder(vault, client, mapping, { ...options, allowCreate: true });

		expect(stats.created).toBe(0);
	});

	test("warns once when the configured template has no card-ref key", async () => {
		const vault = new FakeVault();
		vault.templates.set("idée (script)", "---\ntype: idée\n---\n{{DESCRIPTION}}");
		const { client } = clientFor([
			card({ id: "c1", name: "Sagondo" }),
			card({ id: "c2", name: "Le monde" }),
		]);
		const reporter = recordingReporter();

		await syncFolder(vault, client, MAPPING, options, reporter);

		const warnings = reporter.logs.filter((entry) => entry.message.includes("trello_board_card_id"));
		expect(warnings).toHaveLength(1);
		expect(warnings[0]?.level).toBe("warn");
	});

	test("stops creating notes once the signal is aborted", async () => {
		const vault = new FakeVault();
		const { client } = clientFor([
			card({ id: "c1", name: "Sagondo" }),
			card({ id: "c2", name: "Le monde" }),
		]);
		const controller = new AbortController();
		controller.abort();

		const stats = await syncFolder(vault, client, MAPPING, options, undefined, undefined, controller.signal);

		expect(stats.created).toBe(0);
	});

	test("falls back to the bare description when the template is missing", async () => {
		const vault = new FakeVault();
		const { client } = clientFor([card({ id: "c1", name: "Sagondo", desc: "Une cité." })]);

		await syncFolder(vault, client, MAPPING, options);

		expect(vault.contentOf(`${FOLDER}/Sagondo.md`)).toContain("Une cité.");
		expect(vault.contentOf(`${FOLDER}/Sagondo.md`)).toContain("board;c1");
	});

	test("writes a new note's card link under a configured key instead of the default", async () => {
		const vault = new FakeVault();
		const { client } = clientFor([card({ id: "c1", name: "Sagondo", desc: "Une cité." })]);

		await syncFolder(vault, client, MAPPING, { ...options, cardRefFrontmatterKey: "card_link" });

		expect(vault.contentOf(`${FOLDER}/Sagondo.md`)).toContain("card_link:");
		expect(vault.contentOf(`${FOLDER}/Sagondo.md`)).not.toContain("trello_board_card_id");
	});

	test("warns using the configured key, not the hardcoded default, when a template omits it", async () => {
		const vault = new FakeVault();
		vault.templates.set("idée (script)", "---\ntype: idée\n---\n{{DESCRIPTION}}");
		const { client } = clientFor([card({ id: "c1", name: "Sagondo" })]);
		const reporter = recordingReporter();

		await syncFolder(vault, client, MAPPING, { ...options, cardRefFrontmatterKey: "card_link" }, reporter);

		const warnings = reporter.logs.filter((entry) => entry.message.includes("card_link"));
		expect(warnings).toHaveLength(1);
	});

	test("does not create anything when creation is disabled", async () => {
		const vault = new FakeVault();
		const { client } = clientFor([card({ id: "c1", name: "Sagondo" })]);

		const stats = await syncFolder(vault, client, MAPPING, { ...options, allowCreate: false });

		expect(stats.created).toBe(0);
		expect(vault.paths()).toEqual([]);
	});

	test("creates nothing in dry-run mode but still counts the work", async () => {
		const vault = new FakeVault();
		const { client } = clientFor([card({ id: "c1", name: "Sagondo" })]);

		const stats = await syncFolder(vault, client, MAPPING, { ...options, dryRun: true });

		expect(stats.created).toBe(1);
		expect(vault.paths()).toEqual([]);
	});
});

describe("syncFolder — adoption", () => {
	test("adopts a name-matching note and writes the card id into its frontmatter", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Sagondo.md`]: { content: "---\ntype: idée\n---\n\nlocal" },
		});
		const { client } = clientFor([card({ id: "c1", name: "Sagondo", desc: "remote" })]);

		const stats = await syncFolder(vault, client, MAPPING, options);

		expect(stats.adopted).toBe(1);
		expect(vault.contentOf(`${FOLDER}/Sagondo.md`)).toContain('trello_board_card_id: "board;c1"');
		expect(vault.contentOf(`${FOLDER}/Sagondo.md`)).toContain("remote");
	});

	test("never adopts a note that another card already owns", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Sagondo.md`]: { content: linked("c1", "local") },
		});
		const { client } = clientFor([card({ id: "c2", name: "Sagondo", desc: "remote" })]);

		const stats = await syncFolder(vault, client, MAPPING, options);

		expect(stats.adopted).toBe(0);
		expect(stats.created).toBe(1);
	});
});

describe("syncFolder — existing pairs", () => {
	test("pulls a pair whose card is the newer side", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Sagondo.md`]: { content: linked("c1", "old"), mtime: at("2026-01-01") },
		});
		const { client } = clientFor([
			card({ id: "c1", name: "Sagondo", desc: "new", dateLastActivity: "2026-02-01" }),
		]);

		const stats = await syncFolder(vault, client, MAPPING, options);

		expect(stats.pulled).toBe(1);
		expect(vault.contentOf(`${FOLDER}/Sagondo.md`)).toContain("new");
	});

	test("pushes a pair whose note is the newer side", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Sagondo.md`]: { content: linked("c1", "local"), mtime: at("2026-03-01") },
		});
		const { client, requests } = clientFor([
			card({ id: "c1", name: "Sagondo", desc: "remote", dateLastActivity: "2026-01-01" }),
		]);

		const stats = await syncFolder(vault, client, MAPPING, options);

		expect(stats.pushed).toBe(1);
		expect(requests.some((r) => r.method === "PUT")).toBe(true);
	});

	test("counts an untouched pair as skipped", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Sagondo.md`]: { content: linked("c1", "same"), mtime: at("2026-01-01") },
		});
		const { client } = clientFor([
			card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" }),
		]);

		expect((await syncFolder(vault, client, MAPPING, options)).skipped).toBe(1);
	});

	test("force propagates end to end: a forced pull overwrites the note even though it is the newer side", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Sagondo.md`]: { content: linked("c1", "local"), mtime: at("2026-03-01") },
		});
		const { client } = clientFor([
			card({ id: "c1", name: "Sagondo", desc: "remote", dateLastActivity: "2026-01-01" }),
		]);

		const stats = await syncFolder(vault, client, MAPPING, { ...options, force: "pull" });

		expect(stats.pulled).toBe(1);
		expect(vault.contentOf(`${FOLDER}/Sagondo.md`)).toContain("remote");
	});

	test("counts a simultaneous divergence as a conflict instead of guessing", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Sagondo.md`]: { content: linked("c1", "mine"), mtime: at("2026-01-01T00:00:00") },
		});
		const { client } = clientFor([
			card({ id: "c1", name: "Sagondo", desc: "theirs", dateLastActivity: "2026-01-01T00:00:10" }),
		]);

		const stats = await syncFolder(vault, client, MAPPING, { ...options, marginMs: 60_000 });

		expect(stats.conflicts).toBe(1);
		expect(vault.contentOf(`${FOLDER}/Sagondo.md`)).toContain("mine");
	});

	test("does not push a pair once the signal is aborted mid-note", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Sagondo.md`]: { content: linked("c1", "local"), mtime: at("2026-03-01") },
		});
		const controller = new AbortController();
		const requests: { method: string; url: string }[] = [];
		// The checklist fetch is the per-note request syncNoteWithCard makes before
		// pushing — aborting from inside it proves the signal reaches syncNoteWithCard
		// itself (not just the outer per-pair loop, which never sees this abort in time).
		const transport = async (request: { method: string; url: string }) => {
			requests.push(request);
			if (request.url.includes("/checklists")) {
				controller.abort();
				return { status: 200, text: "[]" };
			}
			if (request.url.includes("/lists/l1/cards")) {
				return {
					status: 200,
					text: JSON.stringify([
						card({ id: "c1", name: "Sagondo", desc: "remote", dateLastActivity: "2026-01-01" }),
					]),
				};
			}
			return { status: 200, text: "{}" };
		};
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);

		await syncFolder(
			vault,
			client,
			MAPPING,
			{ ...options, syncChecklists: true },
			undefined,
			undefined,
			controller.signal,
		);

		expect(requests.filter((r) => r.method === "PUT")).toHaveLength(0);
	});
});

const FATE: CardFateRules = { onCardMoved: "move-note", onCardArchived: "unlink", onCardDeleted: "unlink", archiveFolder: "" };
const withFate = (fate: Partial<CardFateRules>): FolderSyncOptions => ({
	...options,
	cardFate: { ...FATE, ...fate },
	trelloPropertyKeys: ["trello_board_card_id", "trello_due"],
});

/** A list holding no card, plus per-card lookups (`GET /cards/<id>`) for the cards that left it. */
function clientWithCards(lookups: Record<string, unknown>, extra: Record<string, unknown> = {}) {
	const { transport, requests } = routedTransport({ "/lists/l1/cards": [], ...lookups, ...extra });
	return { client: new TrelloClient({ apiKey: "k", token: "t" }, transport, { maxRetries: 0 }), requests };
}

describe("syncFolder — a card that left the list", () => {
	test("keeps a note whose card is gone when the rule says keep", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Fantôme.md`]: { content: linked("gone", "x") } });
		const { client } = clientWithCards({ "/cards/gone": card({ id: "gone", closed: true }) });

		const stats = await syncFolder(vault, client, MAPPING, withFate({ onCardArchived: "keep" }));

		expect(stats.phantoms).toBe(1);
		expect(stats.detached + stats.deleted + stats.relocated).toBe(0);
		expect(vault.contentOf(`${FOLDER}/Fantôme.md`)).toBe(linked("gone", "x"));
	});

	test("the base of a card whose note was unlinked by the fate rule is dropped", async () => {
		const run = async (rule: "unlink") => {
			const vault = new FakeVault({ [`${FOLDER}/Archivée.md`]: { content: linked("c9", "corps") } });
			const { client } = clientWithCards({ "/cards/c9": card({ id: "c9", closed: true }) });
			const dropped: string[] = [];
			await syncFolder(vault, client, MAPPING, { ...withFate({ onCardArchived: rule }), syncBase: { get: () => undefined, set: () => {}, drop: (id) => void dropped.push(id) } });
			return dropped;
		};
		expect(await run("unlink")).toEqual(["c9"]);
	});

	test("an archived card: Trello properties are removed, the body is untouched (default)", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Archivée.md`]: { content: linked("c9", "corps") } });
		const { client } = clientWithCards({ "/cards/c9": card({ id: "c9", closed: true }) });

		const stats = await syncFolder(vault, client, MAPPING, withFate({}));

		expect(stats.detached).toBe(1);
		const note = vault.note(`${FOLDER}/Archivée.md`);
		expect(vault.readFrontmatter(note)?.trello_board_card_id).toBeUndefined();
		expect(vault.readFrontmatter(note)?.type).toBe("idée");
		expect(vault.contentOf(note.path)).toContain("corps");
		expect(vault.trashed).toEqual([]);
	});

	test("an archived card with the archive-folder rule: note filed in the archive, still linked", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Archivée.md`]: { content: linked("c9", "x") } });
		const { client } = clientWithCards({ "/cards/c9": card({ id: "c9", closed: true }) });

		const stats = await syncFolder(vault, client, MAPPING, withFate({ onCardArchived: "archive-folder", archiveFolder: "Archive" }));

		expect(stats.relocated).toBe(1);
		expect(vault.paths()).toEqual(["Archive/Archivée.md"]);
		expect(vault.getCardRef(vault.note("Archive/Archivée.md"))?.cardId).toBe("c9");
	});

	test("archive-folder never overwrites: an existing note at the destination keeps the original in place", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Archivée.md`]: { content: linked("c9", "x") },
			"Archive/Archivée.md": { content: "autre" },
		});
		const { client } = clientWithCards({ "/cards/c9": card({ id: "c9", closed: true }) });
		const reporter = recordingReporter();

		const stats = await syncFolder(vault, client, MAPPING, withFate({ onCardArchived: "archive-folder", archiveFolder: "Archive" }), reporter);

		expect(stats.relocated).toBe(0);
		expect(vault.paths()).toContain(`${FOLDER}/Archivée.md`);
		expect(vault.contentOf("Archive/Archivée.md")).toBe("autre");
		expect(reporter.logs.some((entry) => entry.level === "warn" && entry.message.includes("already exists"))).toBe(true);
	});

	test("archive-folder with no folder set behaves as keep", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Archivée.md`]: { content: linked("c9", "x") } });
		const { client } = clientWithCards({ "/cards/c9": card({ id: "c9", closed: true }) });

		const stats = await syncFolder(vault, client, MAPPING, withFate({ onCardArchived: "archive-folder" }));

		expect(stats.relocated + stats.detached).toBe(0);
		expect(vault.paths()).toEqual([`${FOLDER}/Archivée.md`]);
	});

	test("a deleted card (404): unlinks by default, trashes only when asked", async () => {
		const unlinkVault = new FakeVault({ [`${FOLDER}/Disparue.md`]: { content: linked("c9", "x") } });
		const stats = await syncFolder(unlinkVault, clientWithCards({}).client, MAPPING, withFate({}));
		expect(stats.detached).toBe(1);
		expect(unlinkVault.trashed).toEqual([]);

		const trashVault = new FakeVault({ [`${FOLDER}/Disparue.md`]: { content: linked("c9", "x") } });
		const trashed = await syncFolder(trashVault, clientWithCards({}).client, MAPPING, withFate({ onCardDeleted: "trash" }));
		expect(trashed.deleted).toBe(1);
		expect(trashVault.trashed).toEqual([`${FOLDER}/Disparue.md`]);
	});

	test('"Never trash notes in this folder" turns a trash choice into keep', async () => {
		const vault = new FakeVault({ [`${FOLDER}/Disparue.md`]: { content: linked("c9", "x") } });
		const mapping: FolderMapping = { ...MAPPING, allowDeleteOverride: "off" };

		const stats = await syncFolder(vault, clientWithCards({}).client, mapping, withFate({ onCardDeleted: "trash" }));

		expect(stats.deleted).toBe(0);
		expect(vault.trashed).toEqual([]);
	});

	test("a card moved to a list that is not mapped: the note stays", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Déplacée.md`]: { content: linked("c9", "x") } });
		const { client } = clientWithCards({ "/cards/c9": card({ id: "c9", idList: "autre" }) });

		const stats = await syncFolder(vault, client, MAPPING, withFate({}));

		expect(stats.moved).toBe(1);
		expect(vault.paths()).toEqual([`${FOLDER}/Déplacée.md`]);
	});

	test("a card moved to a mapped list: the note follows it into that folder", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Déplacée.md`]: { content: linked("c9", "x") } });
		const { client } = clientWithCards({ "/cards/c9": card({ id: "c9", idList: "l2" }) });

		const stats = await syncFolder(vault, client, MAPPING, {
			...withFate({}),
			mappedFolderByListId: new Map([["l2", "WoT/B"]]),
		});

		expect(stats.relocated).toBe(1);
		expect(vault.paths()).toEqual(["WoT/B/Déplacée.md"]);
	});

	test("a moved card with the trash rule trashes the note", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Déplacée.md`]: { content: linked("c9", "x") } });
		const { client } = clientWithCards({ "/cards/c9": card({ id: "c9", idList: "autre" }) });

		const stats = await syncFolder(vault, client, MAPPING, withFate({ onCardMoved: "trash" }));

		expect(stats.deleted).toBe(1);
		expect(vault.trashed).toEqual([`${FOLDER}/Déplacée.md`]);
	});

	test("dry-run writes nothing but still reports", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Archivée.md`]: { content: linked("c9", "x") } });
		const { client } = clientWithCards({ "/cards/c9": card({ id: "c9", closed: true }) });
		const reporter = recordingReporter();

		const stats = await syncFolder(vault, client, MAPPING, { ...withFate({}), dryRun: true }, reporter);

		expect(stats.detached).toBe(1);
		expect(vault.contentOf(`${FOLDER}/Archivée.md`)).toBe(linked("c9", "x"));
		expect(reporter.logs.some((entry) => entry.message.includes("Trello properties removed"))).toBe(true);
	});

	test("a card whose state cannot be checked is left untouched and logged", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Inconnue.md`]: { content: linked("c9", "x") } });
		const { transport } = routedTransport({ "/lists/l1/cards": [] });
		const failing = async (request: Parameters<typeof transport>[0]) =>
			request.url.includes("/cards/c9") ? { status: 401, text: "unauthorized" } : transport(request);
		const client = new TrelloClient({ apiKey: "k", token: "t" }, failing, { maxRetries: 0 });
		const reporter = recordingReporter();

		const stats = await syncFolder(vault, client, MAPPING, withFate({}), reporter);

		expect(stats.detached + stats.deleted + stats.relocated).toBe(0);
		expect(vault.contentOf(`${FOLDER}/Inconnue.md`)).toBe(linked("c9", "x"));
		expect(reporter.logs.some((entry) => entry.level === "warn" && entry.message.includes("left untouched"))).toBe(true);
	});

	test("uses a pre-fetched board card list instead of one request per gone card", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Archivée.md`]: { content: linked("c9", "x") } });
		const { client, requests } = clientWithCards({});

		const stats = await syncFolder(vault, client, MAPPING, withFate({}), undefined, [card({ id: "c9", closed: true })]);

		expect(stats.detached).toBe(1);
		expect(requests.filter((request) => request.url.includes("/cards/c9"))).toHaveLength(0);
	});

	test("does not spend any extra request when no note lost its card", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Ok.md`]: { content: linked("c1", "x"), mtime: at("2026-03-01") } });
		const { client, requests } = clientWithCards({}, { "/lists/l1/cards": [card({ id: "c1", name: "Ok", desc: "x", dateLastActivity: "2026-01-01" })] });

		await syncFolder(vault, client, MAPPING, withFate({}));

		expect(requests.filter((request) => request.url.includes("/boards/") || /\/cards\/c1/.test(request.url))).toHaveLength(0);
	});
});

describe("syncFolder — a note that already exists elsewhere", () => {
	const MAP_A: FolderMapping = { listId: "l1", folder: "WoT/A", templateName: "" };
	const MAP_B: FolderMapping = { listId: "l2", folder: "WoT/B", templateName: "" };
	const mapped = new Map([["l1", "WoT/A"], ["l2", "WoT/B"]]);
	const moved = (order: FolderMapping[]) => ({
		vault: new FakeVault({ "WoT/A/Pj.md": { content: linked("c9", "x"), mtime: at("2026-03-01") } }),
		order,
	});

	test("a card moved from A to B is not duplicated whichever folder syncs first", async () => {
		for (const order of [[MAP_A, MAP_B], [MAP_B, MAP_A]]) {
			const { vault } = moved(order);
			const { transport } = routedTransport({
				"/lists/l1/cards": [],
				"/lists/l2/cards": [card({ id: "c9", name: "Pj", desc: "x", dateLastActivity: "2026-01-01", idList: "l2" })],
				"/cards/c9": card({ id: "c9", idList: "l2" }),
			});
			const client = new TrelloClient({ apiKey: "k", token: "t" }, transport, { maxRetries: 0 });

			const total = await syncAllMappings(vault, client, order, { ...withFate({}), mappedFolderByListId: mapped }, silentReporter);

			expect(vault.paths()).toEqual(["WoT/B/Pj.md"]);
			expect(total.created).toBe(0);
		}
	});

	test("a note in an unmapped place is left there and no second note is created", async () => {
		const vault = new FakeVault({ "Perso/Pj.md": { content: linked("c9", "x") } });
		const { transport } = routedTransport({
			"/lists/l1/cards": [card({ id: "c9", name: "Pj", desc: "x" })],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport, { maxRetries: 0 });

		const stats = await syncFolder(vault, client, MAP_A, { ...withFate({}), mappedFolderByListId: mapped });

		expect(stats.created).toBe(0);
		expect(vault.paths()).toEqual(["Perso/Pj.md"]);
	});

	test("a card taken out of the archive brings its note back, unless restoring is off", async () => {
		for (const [restore, expected] of [[true, ["WoT/A/Pj.md"]], [false, ["Archive/Pj.md"]]] as const) {
			const vault = new FakeVault({ "Archive/Pj.md": { content: linked("c9", "x"), mtime: at("2026-03-01") } });
			const { transport } = routedTransport({
				"/lists/l1/cards": [card({ id: "c9", name: "Pj", desc: "x", dateLastActivity: "2026-01-01" })],
			});
			const client = new TrelloClient({ apiKey: "k", token: "t" }, transport, { maxRetries: 0 });

			await syncFolder(vault, client, MAP_A, {
				...withFate({ onCardArchived: "archive-folder", archiveFolder: "Archive" }),
				mappedFolderByListId: mapped,
				archiveRestoreOnUnarchive: restore,
			});

			expect(vault.paths()).toEqual(expected);
		}
	});

	test("archived cards of mapped lists get a note in the archive folder when asked to", async () => {
		const vault = new FakeVault();
		const { transport } = routedTransport({
			"/lists/l1/cards": [],
			"/boards/board/cards": [card({ id: "z1", name: "Vieille", idList: "l1", closed: true })],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport, { maxRetries: 0 });

		const total = await syncAllMappings(
			vault,
			client,
			[MAP_A],
			{ ...withFate({ onCardArchived: "archive-folder", archiveFolder: "Archive" }), mappedFolderByListId: mapped, archiveCreateMissing: true },
			silentReporter,
		);

		expect(total.created).toBe(1);
		expect(vault.paths()).toEqual(["Archive/Vieille.md"]);
	});
});

describe("syncFolder — resilience", () => {
	test("keeps going and counts the error when one card fails", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Bad.md`]: { content: linked("c1", "x"), mtime: at("2026-03-01") },
			[`${FOLDER}/Good.md`]: { content: linked("c2", "y"), mtime: at("2026-03-01") },
		});
		const { transport } = routedTransport({
			"/lists/l1/cards": [
				card({ id: "c1", name: "Bad", desc: "z", dateLastActivity: "2026-01-01" }),
				card({ id: "c2", name: "Good", desc: "z", dateLastActivity: "2026-01-01" }),
			],
		});
		const failing = async (request: Parameters<typeof transport>[0]) =>
			request.method === "PUT" && request.url.includes("c1")
				? { status: 400, text: "bad request" }
				: transport(request);
		const client = new TrelloClient({ apiKey: "k", token: "t" }, failing);

		const stats = await syncFolder(vault, client, MAPPING, options);

		expect(stats.errors).toBe(1);
		expect(stats.pushed).toBe(1);
	});

	test("logs the sanitized file name actually written when it differs from the card title", async () => {
		const vault = new FakeVault();
		const { client } = clientFor([card({ id: "c1", name: "CON" })]);
		const creates: string[] = [];
		const reporter = {
			setTotal: () => {},
			step: () => {},
			count: () => {},
			log: (level: string, message: string) => {
				if (level === "create") creates.push(message);
			},
			finish: () => {},
		};

		await syncFolder(vault, client, MAPPING, options, reporter);

		expect(creates).toEqual(['CON → saved as "_CON"']);
	});

	test("a note outside the mapped folder is left alone and no second note is created for its card", async () => {
		const vault = new FakeVault({
			"WoT/90_Fins/Autre.md": { content: linked("c1", "x") },
		});
		const { client } = clientFor([card({ id: "c1", name: "Autre" })]);

		const stats = await syncFolder(vault, client, MAPPING, options);

		expect(stats.created).toBe(0);
		expect(stats.skipped).toBe(1);
		expect(vault.paths()).toEqual(["WoT/90_Fins/Autre.md"]);
	});
});

describe("syncFolder — duplicates & unlinked notes", () => {
	test("counts and warns about a duplicate note claiming an already-linked card", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/a.md`]: { content: linked("c1", "x") },
			[`${FOLDER}/b.md`]: { content: linked("c1", "y") },
		});
		const { client } = clientFor([card({ id: "c1", name: "a" })]);
		const warnings: string[] = [];
		const reporter = {
			setTotal: () => {},
			step: () => {},
			count: () => {},
			log: (level: string, message: string) => {
				if (level === "warn") warnings.push(message);
			},
			finish: () => {},
		};

		const stats = await syncFolder(vault, client, MAPPING, options, reporter);

		expect(stats.duplicates).toBe(1);
		expect(warnings.some((message) => message.includes("Duplicate note"))).toBe(true);
	});

	test("counts a note with no card id without touching it", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Libre.md`]: { content: "no frontmatter" } });
		const { client } = clientFor([]);

		const stats = await syncFolder(vault, client, MAPPING, options);

		expect(stats.unlinked).toBe(1);
		expect(vault.contentOf(`${FOLDER}/Libre.md`)).toBe("no frontmatter");
	});

	test("a forced resync still ignores an unlinked note instead of creating a link for it", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Libre.md`]: { content: "no frontmatter" } });
		const { client } = clientFor([]);

		const stats = await syncFolder(vault, client, MAPPING, { ...options, force: "pull" });

		expect(stats.unlinked).toBe(1);
		expect(vault.contentOf(`${FOLDER}/Libre.md`)).toBe("no frontmatter");
	});
});

describe("syncFolder — members", () => {
	test("fetches the board's member directory once per run, not once per note", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/a.md`]: { content: linked("c1", "same"), mtime: at("2026-01-01") },
			[`${FOLDER}/b.md`]: { content: linked("c2", "same"), mtime: at("2026-01-01") },
			[`${FOLDER}/c.md`]: { content: linked("c3", "same"), mtime: at("2026-01-01") },
		});
		const { transport, requests } = routedTransport({
			"/lists/l1/cards": [
				card({ id: "c1", name: "a", desc: "same" }),
				card({ id: "c2", name: "b", desc: "same" }),
				card({ id: "c3", name: "c", desc: "same" }),
			],
			"/boards/board/members": [{ id: "u1", fullName: "Alice", username: "alice" }],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);

		await syncFolder(vault, client, MAPPING, { ...options, syncMembers: true });

		expect(requests.filter((r) => r.url.includes("/members"))).toHaveLength(1);
	});

	test("makes zero member-directory requests when syncMembers is off", async () => {
		const vault = new FakeVault({ [`${FOLDER}/a.md`]: { content: linked("c1", "same"), mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({
			"/lists/l1/cards": [card({ id: "c1", name: "a", desc: "same" })],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);

		await syncFolder(vault, client, MAPPING, { ...options, syncMembers: false });

		expect(requests.filter((r) => r.url.includes("/members"))).toHaveLength(0);
	});
});

describe("syncFolder — custom fields", () => {
	test("fetches the board's custom-field definitions once per run, not once per note", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/a.md`]: { content: linked("c1", "same"), mtime: at("2026-01-01") },
			[`${FOLDER}/b.md`]: { content: linked("c2", "same"), mtime: at("2026-01-01") },
			[`${FOLDER}/c.md`]: { content: linked("c3", "same"), mtime: at("2026-01-01") },
		});
		const { transport, requests } = routedTransport({
			"/lists/l1/cards": [
				card({ id: "c1", name: "a", desc: "same" }),
				card({ id: "c2", name: "b", desc: "same" }),
				card({ id: "c3", name: "c", desc: "same" }),
			],
			"/boards/board/customFields": [{ id: "f1", name: "Notes", type: "text" }],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);

		await syncFolder(vault, client, MAPPING, { ...options, syncCustomFields: true });

		expect(requests.filter((r) => r.url.includes("/customFields"))).toHaveLength(1);
	});

	test("makes zero custom-field requests when syncCustomFields is off", async () => {
		const vault = new FakeVault({ [`${FOLDER}/a.md`]: { content: linked("c1", "same"), mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({
			"/lists/l1/cards": [card({ id: "c1", name: "a", desc: "same" })],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);

		await syncFolder(vault, client, MAPPING, { ...options, syncCustomFields: false });

		expect(requests.filter((r) => r.url.includes("/customFields"))).toHaveLength(0);
	});
});

describe("syncFolder — progress", () => {
	test("does not count creations it will not perform in the progress total", async () => {
		const vault = new FakeVault();
		const { client } = clientFor([card({ id: "c1", name: "A" }), card({ id: "c2", name: "B" })]);
		const totals: number[] = [];
		const reporter = {
			setTotal: (n: number) => totals.push(n),
			step: () => {},
			count: () => {},
			log: () => {},
			finish: () => {},
		};

		await syncFolder(vault, client, MAPPING, { ...options, allowCreate: false }, reporter);

		expect(totals).toEqual([0]);
	});
});

describe("syncAllMappings", () => {
	const MAPPING_A: FolderMapping = { listId: "l1", folder: "Folder/A", templateName: "" };
	const MAPPING_B: FolderMapping = { listId: "l2", folder: "Folder/B", templateName: "" };

	test("one mapping failing doesn't stop the others, and its error is counted in the total", async () => {
		const vault = new FakeVault();
		// No route for /lists/l1/cards -> mapping A's list fetch throws.
		const { transport } = routedTransport({ "/lists/l2/cards": [card({ id: "c2", name: "Good" })] });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);

		const total = await syncAllMappings(vault, client, [MAPPING_A, MAPPING_B], options, silentReporter);

		expect(total.errors).toBe(1);
		expect(total.created).toBe(1);
	});

	test("scans the vault once and reuses it across every mapping instead of one scan per folder", async () => {
		class CountingVault extends FakeVault {
			listCalls = 0;
			override listNotes(folder: string) {
				this.listCalls++;
				return super.listNotes(folder);
			}
		}
		const vault = new CountingVault();
		const { transport } = routedTransport({ "/lists/l1/cards": [], "/lists/l2/cards": [] });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);

		await syncAllMappings(vault, client, [MAPPING_A, MAPPING_B], options, silentReporter);

		expect(vault.listCalls).toBe(1);
	});
});

describe("syncFolder — attachments", () => {
	test("resolves a card-link attachment to a note living outside the synced folder", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Sagondo.md`]: { content: linked("c1", "same"), mtime: at("2026-01-01") },
			"Autre/Cible.md": { content: linked("c2", "cible"), mtime: at("2026-01-01") },
		});
		const { transport } = routedTransport({
			"/lists/l1/cards": [card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-01-01" })],
			"/cards/c1/attachments": [
				{ id: "a1", name: "Cible", url: "https://trello.com/c/AbC1/2-cible", isUpload: false },
			],
			"/cards/AbC1": { id: "c2", idBoard: "board", name: "Cible" },
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);

		await syncFolder(vault, client, MAPPING, { ...options, syncAttachments: true });

		expect(vault.readFrontmatter(vault.note(`${FOLDER}/Sagondo.md`))?.[DEFAULT_LINKED_CARDS_KEY]).toEqual([
			"[[Cible]]",
		]);
	});

	test("scans the vault only once for the card index, shared across every mapping", async () => {
		const mappingA: FolderMapping = { listId: "l1", folder: "Folder/A", templateName: "" };
		const mappingB: FolderMapping = { listId: "l2", folder: "Folder/B", templateName: "" };
		class CountingVault extends FakeVault {
			listCalls = 0;
			override listNotes(folder: string, excludedFolders?: string[]) {
				this.listCalls++;
				return super.listNotes(folder, excludedFolders);
			}
		}
		const vault = new CountingVault();
		const { transport } = routedTransport({ "/lists/l1/cards": [], "/lists/l2/cards": [] });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);

		await syncAllMappings(vault, client, [mappingA, mappingB], { ...options, syncAttachments: true }, silentReporter);

		// 1 scan for `allNotes` (folder-narrowing + card index), reused by both mappings —
		// not 2 (one extra full scan per mapping if the card index were rebuilt each time).
		expect(vault.listCalls).toBe(1);
	});
});

describe("syncFolder — embedded card details", () => {
	const stable = () =>
		new FakeVault({ [`${FOLDER}/Sagondo.md`]: { content: linked("c1", "same"), mtime: at("2026-01-01") } });

	test("gets attachments and checklists with the list's cards — no request per note", async () => {
		const vault = stable();
		const { transport, requests } = routedTransport({
			"/lists/l1/cards": [
				card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-01-01", attachments: [], checklists: [] }),
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);

		await syncFolder(vault, client, MAPPING, { ...options, syncAttachments: true, syncChecklists: true });

		expect(requests).toHaveLength(1);
		expect(decodeURIComponent(requests[0]?.url ?? "")).toContain("attachments=true");
		expect(decodeURIComponent(requests[0]?.url ?? "")).toContain("checklists=all");
	});

	test("with members and custom fields on too, only the run-level requests remain", async () => {
		const vault = stable();
		const { transport, requests } = routedTransport({
			"/lists/l1/cards": [
				card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-01-01", attachments: [], checklists: [] }),
			],
			"/boards/board/members": [],
			"/boards/board/customFields": [],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);

		await syncFolder(vault, client, MAPPING, {
			...options,
			syncAttachments: true,
			syncChecklists: true,
			syncMembers: true,
			syncCustomFields: true,
		});

		expect(requests).toHaveLength(3);
		expect(requests.filter((r) => r.url.includes("/cards/c1"))).toHaveLength(0);
		expect(decodeURIComponent(requests[0]?.url ?? "")).toContain("attachments=true");
		expect(decodeURIComponent(requests[0]?.url ?? "")).toContain("checklists=all");
	});

	test("off: one attachments and one checklists request per note, as before", async () => {
		const vault = stable();
		const { transport, requests } = routedTransport({
			"/lists/l1/cards": [card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-01-01" })],
			"/cards/c1/attachments": [],
			"/cards/c1/checklists": [],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);

		await syncFolder(vault, client, MAPPING, {
			...options,
			syncAttachments: true,
			syncChecklists: true,
			fetchCardDetailsWithCards: false,
		});

		expect(requests[0]?.url).not.toContain("attachments=");
		expect(requests.filter((r) => r.url.includes("/cards/c1/"))).toHaveLength(2);
	});
});

describe("syncFolder — a note the user deleted", () => {
	type Update = Parameters<NonNullable<FolderSyncOptions["deletedNotes"]>["record"]>[0];
	function run(
		rule: "ignore-card" | "archive-card" | "recreate",
		{ known = ["c1"], ignored = [] as string[], dryRun = false, notes = {} as Record<string, { content: string }> } = {},
	) {
		const vault = new FakeVault(notes);
		const updates: Update[] = [];
		const { transport, requests } = routedTransport({ "/lists/l1/cards": [card({ id: "c1", name: "Sagondo" })], "/boards/board/cards": [] });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const deletedNotes = { rule, knownLinks: () => new Set(known), ignoredIds: new Set(ignored), record: (u: Update) => updates.push(u) };
		const done = syncFolder(vault, client, MAPPING, { ...options, dryRun, deletedNotes });
		return { vault, updates, requests, done };
	}

	test("ignore-card: the note is not recreated and the card is remembered as ignored", async () => {
		const { vault, updates, done } = run("ignore-card");
		const stats = await done;
		expect(vault.paths()).toEqual([]);
		expect(stats.ignored).toBe(1);
		expect(updates[0]?.newlyIgnored).toEqual([{ id: "c1", name: "Sagondo" }]);
	});

	test("recreate: the note comes back", async () => {
		const { vault, done } = run("recreate");
		await done;
		expect(vault.paths()).toEqual([`${FOLDER}/Sagondo.md`]);
	});

	test("archive-card: the card is archived on Trello, no note", async () => {
		const { vault, requests, done } = run("archive-card");
		await done;
		expect(vault.paths()).toEqual([]);
		const put = requests.find((r) => r.method === "PUT");
		expect(put?.url).toContain("/cards/c1");
		expect(put?.url + String(put?.body)).toContain("closed=true");
	});

	test("a card never seen linked is created as usual", async () => {
		const { vault, done } = run("ignore-card", { known: [] });
		await done;
		expect(vault.paths()).toEqual([`${FOLDER}/Sagondo.md`]);
	});

	test("an ignored card gets no note, and is released once a note carries it again", async () => {
		const first = run("ignore-card", { known: [], ignored: ["c1"] });
		await first.done;
		expect(first.vault.paths()).toEqual([]);

		const second = run("ignore-card", { known: [], ignored: ["c1"], notes: { "Other/x.md": { content: linked("c1", "b") } } });
		await second.done;
		expect(second.updates[0]?.unignored).toEqual(["c1"]);
	});

	test("dry-run writes nothing and remembers nothing", async () => {
		const { vault, updates, requests, done } = run("ignore-card", { dryRun: true });
		await done;
		expect(vault.paths()).toEqual([]);
		expect(updates).toEqual([]);
		expect(requests.filter((r) => r.method !== "GET")).toEqual([]);
	});
});

describe("syncFolder — smart card creation for unlinked notes", () => {
	test("creates a Trello card when allowCreateCards is enabled and no match exists on board or in history", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Fresh Note.md`]: { content: "Unlinked content" },
		});
		const { client, requests } = clientWithCreation([], []);

		const stats = await syncFolder(vault, client, MAPPING, {
			...options,
			allowCreateCards: true,
		});

		expect(stats.createdCards).toBe(1);
		expect(stats.unlinked).toBe(0);
		expect(vault.contentOf(`${FOLDER}/Fresh Note.md`)).toContain('trello_board_card_id: "board;c-new"');
		const post = requests.find((r) => r.method === "POST" && r.url.includes("/cards"));
		expect(post).toBeDefined();
		expect(post?.body).toContain("name=Fresh+Note");
		expect(post?.body).toContain("idList=l1");
	});

	test("does not create a card when allowCreateCards is false", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Fresh Note.md`]: { content: "Unlinked content" },
		});
		const { client, requests } = clientWithCreation([], []);

		const stats = await syncFolder(vault, client, MAPPING, {
			...options,
			allowCreateCards: false,
		});

		expect(stats.createdCards).toBe(0);
		expect(stats.unlinked).toBe(1);
		expect(vault.contentOf(`${FOLDER}/Fresh Note.md`)).toBe("Unlinked content");
		const post = requests.find((r) => r.method === "POST" && r.url.includes("/cards"));
		expect(post).toBeUndefined();
	});

	test("does not create a card when a card of the same name exists on the board (active)", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Fresh Note.md`]: { content: "Unlinked content" },
		});
		const boardCard = card({ id: "c-other", name: "Fresh Note", idList: "l-other" });
		const { client, requests } = clientWithCreation([], [boardCard]);

		const stats = await syncFolder(vault, client, MAPPING, {
			...options,
			allowCreateCards: true,
		});

		expect(stats.createdCards).toBe(0);
		expect(stats.unlinked).toBe(1);
		const post = requests.find((r) => r.method === "POST" && r.url.includes("/cards"));
		expect(post).toBeUndefined();
	});

	test("does not create a card when a card of the same name exists on the board (archived / closed)", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Fresh Note.md`]: { content: "Unlinked content" },
		});
		const archivedCard = card({ id: "c-archived", name: "Fresh Note", closed: true });
		const { client, requests } = clientWithCreation([], [archivedCard]);

		const stats = await syncFolder(vault, client, MAPPING, {
			...options,
			allowCreateCards: true,
		});

		expect(stats.createdCards).toBe(0);
		expect(stats.unlinked).toBe(1);
		const post = requests.find((r) => r.method === "POST" && r.url.includes("/cards"));
		expect(post).toBeUndefined();
	});

	test("does not create a card when a card of the same name is in board action history", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Fresh Note.md`]: { content: "Unlinked content" },
		});
		const actions = [
			{
				id: "a1",
				type: "deleteCard",
				date: "2026-10-18T10:00:00Z",
				data: { card: { name: "Fresh Note" } },
			},
		];
		const { client, requests } = clientWithCreation([], [], actions);

		const stats = await syncFolder(vault, client, MAPPING, {
			...options,
			allowCreateCards: true,
		});

		expect(stats.createdCards).toBe(0);
		expect(stats.unlinked).toBe(1);
		const post = requests.find((r) => r.method === "POST" && r.url.includes("/cards"));
		expect(post).toBeUndefined();
	});

	test("does not create a card when a card of the same name is in historyCardNames", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Fresh Note.md`]: { content: "Unlinked content" },
		});
		const { client, requests } = clientWithCreation([], []);

		const stats = await syncFolder(vault, client, MAPPING, {
			...options,
			allowCreateCards: true,
			historyCardNames: new Set(["Fresh Note"]),
		});

		expect(stats.createdCards).toBe(0);
		expect(stats.unlinked).toBe(1);
		const post = requests.find((r) => r.method === "POST" && r.url.includes("/cards"));
		expect(post).toBeUndefined();
	});

	test("respects allowCreateCardOverride on mapping (on overrides global false, off overrides global true)", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Fresh Note.md`]: { content: "Unlinked content" },
		});

		// 1. Override ON with global false
		const { client: client1 } = clientWithCreation([], []);
		const stats1 = await syncFolder(vault, client1, { ...MAPPING, allowCreateCardOverride: "on" }, {
			...options,
			allowCreateCards: false,
		});
		expect(stats1.createdCards).toBe(1);

		// 2. Override OFF with global true
		const vault2 = new FakeVault({
			[`${FOLDER}/Fresh Note.md`]: { content: "Unlinked content" },
		});
		const { client: client2 } = clientWithCreation([], []);
		const stats2 = await syncFolder(vault2, client2, { ...MAPPING, allowCreateCardOverride: "off" }, {
			...options,
			allowCreateCards: true,
		});
		expect(stats2.createdCards).toBe(0);
		expect(stats2.unlinked).toBe(1);
	});

	test("dry-run simulates card creation without writing to Trello or vault", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Fresh Note.md`]: { content: "Unlinked content" },
		});
		const { client, requests } = clientWithCreation([], []);

		const stats = await syncFolder(vault, client, MAPPING, {
			...options,
			allowCreateCards: true,
			dryRun: true,
		});

		expect(stats.createdCards).toBe(1);
		expect(vault.contentOf(`${FOLDER}/Fresh Note.md`)).toBe("Unlinked content");
		const post = requests.find((r) => r.method === "POST");
		expect(post).toBeUndefined();
	});

	test("force pull never creates cards on Trello", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Fresh Note.md`]: { content: "Unlinked content" },
		});
		const { client, requests } = clientWithCreation([], []);

		const stats = await syncFolder(vault, client, MAPPING, {
			...options,
			allowCreateCards: true,
			force: "pull",
		});

		expect(stats.createdCards).toBe(0);
		expect(stats.unlinked).toBe(1);
		const post = requests.find((r) => r.method === "POST");
		expect(post).toBeUndefined();
	});

	// Grok #1: a failed read must never look like "no such card", or the duplicate check is blind.
	test.each([
		["the board's cards", "/boards/board/cards"],
		["the board's action history", "/boards/board/actions"],
	])("creates nothing, and says so, when reading %s fails", async (_what, failingUrl) => {
		const vault = new FakeVault({ [`${FOLDER}/Fresh Note.md`]: { content: "Unlinked content" } });
		const { client, requests } = clientWithCreation([], [], [], "c-new", failingUrl);
		const reporter = recordingReporter();

		const stats = await syncFolder(vault, client, MAPPING, { ...options, allowCreateCards: true }, reporter);

		expect(requests.find((r) => r.method === "POST")).toBeUndefined();
		expect(stats.createdCards).toBe(0);
		expect(stats.unlinked).toBe(1);
		expect(stats.errors).toBe(1);
		expect(reporter.logs.some((l) => l.level === "error" && l.message.includes("No card created"))).toBe(true);
		expect(vault.contentOf(`${FOLDER}/Fresh Note.md`)).toBe("Unlinked content");
	});

	test("a multi-folder run whose action history cannot be read creates nothing and reports each folder", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Fresh Note.md`]: { content: "Unlinked content" } });
		const { client, requests } = clientWithCreation([], [], [], "c-new", "/boards/board/actions");
		const reporter = recordingReporter();

		const total = await syncAllMappings(vault, client, [MAPPING], { ...options, allowCreateCards: true }, reporter);

		expect(requests.find((r) => r.method === "POST")).toBeUndefined();
		expect(total.createdCards).toBe(0);
		expect(total.errors).toBe(1);
		expect(reporter.logs.some((l) => l.level === "warn" && l.message.includes("action history"))).toBe(true);
	});

	test("cards are still created without labels, with a warning, when the board's labels cannot be read", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Fresh Note.md`]: { content: "Unlinked content" } });
		const { client } = clientWithCreation([], [], [], "c-new", "/boards/board/labels");
		const reporter = recordingReporter();

		const stats = await syncFolder(vault, client, MAPPING, { ...options, allowCreateCards: true }, reporter);

		expect(stats.createdCards).toBe(1);
		expect(reporter.logs.some((l) => l.level === "warn" && l.message.includes("labels"))).toBe(true);
	});
});

describe("syncFolder — what a pass remembers (Grok #2)", () => {
	type Update = Parameters<NonNullable<FolderSyncOptions["deletedNotes"]>["record"]>[0];
	const record = (updates: Update[]) => ({ rule: "ignore-card" as const, knownLinks: () => new Set<string>(), ignoredIds: new Set<string>(), record: (u: Update) => updates.push(u) });
	const notes = { [`${FOLDER}/Good.md`]: { content: linked("c1", "same") }, [`${FOLDER}/Bad.md`]: { content: linked("c2", "same") } };
	const cards = [
		card({ id: "c1", name: "Good", desc: "same", dateLastActivity: "2026-01-01T00:00:00.000Z" }),
		card({ id: "c2", name: "Bad", desc: "same", dateLastActivity: "not a date" }), // makes this pair's sync throw
	];

	test("one failing note does not stop the other cards from being remembered", async () => {
		const updates: Update[] = [];
		const { client } = clientFor(cards);

		const stats = await syncFolder(new FakeVault(notes), client, MAPPING, { ...options, deletedNotes: record(updates) });

		expect(stats.errors).toBe(1);
		expect(updates).toHaveLength(1);
		expect(updates[0]?.knownLinks.sort()).toEqual(["c1", "c2"]);
	});

	test("a cancelled pass remembers nothing", async () => {
		const updates: Update[] = [];
		const { client } = clientFor(cards);
		const controller = new AbortController();
		controller.abort();

		await syncFolder(new FakeVault(notes), client, MAPPING, { ...options, deletedNotes: record(updates) }, undefined, undefined, controller.signal);

		expect(updates).toEqual([]);
	});
});


describe("syncFolder — new cards go in their section (separator cards)", () => {
	const SECTIONS = { labelName: "Separator", placement: "last", source: "auto", frontmatterKey: "trello_section" } as const;
	const withLabel = (c: ReturnType<typeof card>) => ({ ...c, labels: [{ id: "x", name: "Separator", color: null }] });
	// Villes 🏙️ (100): a (200) | Races (300): b (400)
	const LIST_CARDS = [
		withLabel(card({ id: "s1", name: "Villes 🏙️", pos: 100, idList: "l1" })),
		card({ id: "a", name: "a", pos: 200, idList: "l1" }),
		withLabel(card({ id: "s2", name: "Races", pos: 300, idList: "l1" })),
		card({ id: "b", name: "b", pos: 400, idList: "l1" }),
	];

	/** The list's cards, the board's cards, and a POST /cards that echoes the requested pos — as Trello does. */
	function clientWithEcho() {
		const requests: HttpRequest[] = [];
		let created = 0;
		const transport = async (req: HttpRequest): Promise<HttpResponse> => {
			requests.push(req);
			if (req.method === "POST") {
				const body = new URLSearchParams(req.body);
				const pos = body.get("pos");
				const numericPos = pos === "bottom" ? 1e9 : pos === "top" ? 1 : Number(pos);
				const card = { id: `new-${++created}`, idBoard: "board", idList: "l1", name: body.get("name"), desc: "", url: "u", dateLastActivity: "2026-10-23T00:00:00.000Z", due: null, pos: numericPos };
				return { status: 200, text: JSON.stringify(card) };
			}
			if (req.url.includes("/lists/l1/cards")) return { status: 200, text: JSON.stringify(LIST_CARDS) };
			if (req.url.includes("/boards/board/cards")) return { status: 200, text: JSON.stringify(LIST_CARDS) };
			return { status: 200, text: "[]" };
		};
		const posted = () => requests.filter((r) => r.method === "POST").map((r) => [new URLSearchParams(r.body).get("name"), new URLSearchParams(r.body).get("pos")]);
		return { client: new TrelloClient({ apiKey: "k", token: "t" }, transport), posted };
	}
	const run = (vault: FakeVault, client: TrelloClient, sections: FolderSyncOptions["sections"], dryRun = false) => {
		const reporter = recordingReporter();
		return syncFolder(vault, client, MAPPING, { ...options, allowCreateCards: true, sections, dryRun }, reporter).then((stats) => ({ stats, logs: reporter.logs }));
	};

	test("two orphan notes of one subfolder, created in one pass, arrive in order between their separator and the next", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Villes 🏙️/Lyon.md`]: { content: "l" },
			[`${FOLDER}/Villes 🏙️/Paris.md`]: { content: "p" },
		});
		const { client, posted } = clientWithEcho();

		const { stats } = await run(vault, client, SECTIONS);

		expect(stats.createdCards).toBe(2);
		// The 2nd lands between the 1st (250, as Trello returned it) and the next separator (300), not at 250 again.
		expect(posted()).toEqual([["Lyon", "250"], ["Paris", "275"]]);
	});

	test("first placement: right after the separator", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Villes 🏙️/Lyon.md`]: { content: "l" } });
		const { client, posted } = clientWithEcho();

		await run(vault, client, { ...SECTIONS, placement: "first" });

		expect(posted()).toEqual([["Lyon", "150"]]);
	});

	test("the property wins over the subfolder; the last section takes the bottom", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Villes 🏙️/Elf.md`]: { content: '---\ntrello_section: "Races"\n---\n\nelf' } });
		const { client, posted } = clientWithEcho();

		await run(vault, client, SECTIONS);

		expect(posted()).toEqual([["Elf", "bottom"]]);
	});

	test("a section whose separator was renamed: end of the list, one warning, the note is still linked", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Cities/Lyon.md`]: { content: "l" } });
		const { client, posted } = clientWithEcho();

		const { stats, logs } = await run(vault, client, SECTIONS);

		expect(posted()).toEqual([["Lyon", "bottom"]]);
		expect(stats.createdCards).toBe(1);
		expect(logs.filter((l) => l.level === "warn").map((l) => l.message)).toEqual([expect.stringContaining('no separator named "Cities"')]);
		expect(vault.contentOf(`${FOLDER}/Cities/Lyon.md`)).toContain('trello_board_card_id: "board;new-1"');
	});

	test("sections off (null): every card at the bottom, no section in the journal", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Villes 🏙️/Lyon.md`]: { content: "l" } });
		const { client, posted } = clientWithEcho();

		const { logs } = await run(vault, client, null);

		expect(posted()).toEqual([["Lyon", "bottom"]]);
		expect(logs.find((l) => l.message.includes("Trello card"))?.message).toBe('Created Trello card "Lyon" in list and linked note');
	});

	test("dry run: the journal names the section, nothing is posted", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Villes 🏙️/Lyon.md`]: { content: "l" } });
		const { client, posted } = clientWithEcho();

		const { logs } = await run(vault, client, SECTIONS, true);

		expect(posted()).toEqual([]);
		expect(logs.find((l) => l.message.includes("Trello card"))?.message).toBe('[Dry-run] Would create Trello card "Lyon" in section "Villes 🏙️" of the list');
	});

	test("when Trello renumbers the list, the list is read again so the next note lands in the right place", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Villes 🏙️/Lyon.md`]: { content: "l" },
			[`${FOLDER}/Villes 🏙️/Paris.md`]: { content: "p" },
		});
		const requests: HttpRequest[] = [];
		let renumbered = false;
		const renumberedCards = [
			withLabel(card({ id: "s1", name: "Villes 🏙️", pos: 65536, idList: "l1" })),
			card({ id: "a", name: "a", pos: 131072, idList: "l1" }),
			card({ id: "new-1", name: "Lyon", pos: 196608, idList: "l1" }),
			withLabel(card({ id: "s2", name: "Races", pos: 262144, idList: "l1" })),
			card({ id: "b", name: "b", pos: 327680, idList: "l1" }),
		];
		const transport = async (req: HttpRequest): Promise<HttpResponse> => {
			requests.push(req);
			if (req.method === "POST") {
				renumbered = true;
				const name = new URLSearchParams(req.body).get("name");
				// Trello answers with the card's new number, not the one asked for.
				return { status: 200, text: JSON.stringify({ id: `new-${requests.filter((r) => r.method === "POST").length}`, idBoard: "board", idList: "l1", name, desc: "", url: "u", dateLastActivity: "2026-10-23T00:00:00.000Z", due: null, pos: 196608 }) };
			}
			if (req.url.includes("/lists/l1/cards")) return { status: 200, text: JSON.stringify(renumbered ? renumberedCards : LIST_CARDS) };
			if (req.url.includes("/boards/board/cards")) return { status: 200, text: JSON.stringify(LIST_CARDS) };
			return { status: 200, text: "[]" };
		};

		await run(vault, new TrelloClient({ apiKey: "k", token: "t" }, transport), SECTIONS);

		const posts = requests.filter((r) => r.method === "POST").map((r) => new URLSearchParams(r.body).get("pos"));
		expect(posts).toEqual(["250", "229376"]);
		expect(requests.filter((r) => r.method === "GET" && r.url.includes("/lists/l1/cards"))).toHaveLength(3); // first read, then one per creation (the mocked Trello renumbers every time)
	});

	test("subfolderDepth=deepest and unsectionedPlacement=before-first work together in a mixed folder sync", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Direct1.md`]: { content: "d1" },
			[`${FOLDER}/Direct2.md`]: { content: "d2" },
			[`${FOLDER}/Villes 🏙️/Sous/Note.md`]: { content: "n" },
		});
		const { client, posted } = clientWithEcho();

		const { stats } = await run(vault, client, {
			...SECTIONS,
			subfolderDepth: "deepest",
			unsectionedPlacement: "before-first",
		});

		expect(stats.createdCards).toBe(3);
		expect(posted()).toEqual([
			["Direct1", "top"],
			["Direct2", "50.5"],
			["Note", "250"],
		]);
	});
});

describe("syncFolder — several boards", () => {
	const BOARDS = [{ id: "board2", name: "Second" }];
	const MAPPING_B: FolderMapping = { listId: "l2", folder: "WoT/Second", templateName: "", boardId: "board2" };
	const multi = (extra: Partial<FolderSyncOptions> = {}): FolderSyncOptions => ({ ...options, boards: BOARDS, ...extra });
	const count = (requests: HttpRequest[], fragment: string, method = "GET") =>
		requests.filter((r) => r.method === method && r.url.includes(fragment)).length;

	/** Two boards, each with its own list, cards, labels, members, fields and history; a created card lands on the board of the list it was posted to. */
	function twoBoards() {
		const requests: HttpRequest[] = [];
		const transport = async (req: HttpRequest): Promise<HttpResponse> => {
			requests.push(req);
			if (req.method === "POST" && req.url.includes("/cards")) {
				const second = req.body?.includes("idList=l2") ?? false;
				return {
					status: 200,
					text: JSON.stringify(card({ id: second ? "n2" : "n1", idBoard: second ? "board2" : "board", idList: second ? "l2" : "l1", name: "x" })),
				};
			}
			if (req.method !== "GET") return { status: 200, text: "{}" };
			const routes: Array<[string, unknown]> = [
				["/lists/l1/cards", []],
				["/lists/l2/cards", []],
				["/boards/board/cards", []],
				["/boards/board2/cards", []],
				["/actions", []],
				["/labels", []],
				["/members", []],
				["/customFields", []],
			];
			const hit = routes.find(([fragment]) => req.url.includes(fragment));
			return hit ? { status: 200, text: JSON.stringify(hit[1]) } : { status: 404, text: "no route" };
		};
		return { client: new TrelloClient({ apiKey: "k", token: "t" }, transport), requests };
	}

	test("two mappings on two boards in one pass: each read and each created card targets its own board", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Fresh A.md`]: { content: "a" },
			"WoT/Second/Fresh B.md": { content: "b" },
		});
		const { client, requests } = twoBoards();

		const stats = await syncAllMappings(
			vault,
			client,
			[MAPPING, MAPPING_B],
			multi({ allowCreateCards: true, syncLabels: true, syncMembers: true, syncCustomFields: true }),
		);

		expect(stats.createdCards).toBe(2);
		expect(stats.errors).toBe(0);
		const posts = requests.filter((r) => r.method === "POST");
		expect(posts.map((r) => r.body?.match(/idList=(\w+)/)?.[1]).sort()).toEqual(["l1", "l2"]);
		for (const board of ["board", "board2"]) {
			expect(count(requests, `/boards/${board}/cards`)).toBe(1);
			expect(count(requests, `/boards/${board}/actions`)).toBe(1);
			expect(count(requests, `/boards/${board}/labels`)).toBe(1);
			expect(count(requests, `/boards/${board}/members`)).toBe(1);
			expect(count(requests, `/boards/${board}/customFields`)).toBe(1);
		}
		expect(vault.contentOf("WoT/Second/Fresh B.md")).toContain('"board2;n2"');
		expect(vault.contentOf(`${FOLDER}/Fresh A.md`)).toContain('"board;n1"');
	});

	test("a single-board pass reads the same as before: one series on the default board", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Fresh A.md`]: { content: "a" } });
		const { client, requests } = twoBoards();

		await syncAllMappings(vault, client, [MAPPING], { ...options, allowCreateCards: true, syncMembers: true });

		expect(requests.some((r) => r.url.includes("/boards/board2"))).toBe(false);
		expect(count(requests, "/boards/board/members")).toBe(1);
	});

	test("a mapping naming a board that is not registered is skipped: an error, no request, no note touched", async () => {
		const vault = new FakeVault({ "WoT/Second/Fresh B.md": { content: "b" } });
		const { client, requests } = twoBoards();
		const reporter = recordingReporter();

		const stats = await syncFolder(vault, client, { ...MAPPING_B, boardId: "removed" }, { ...options, allowCreateCards: true }, reporter);

		expect(requests).toEqual([]);
		expect(stats.errors).toBe(1);
		expect(stats.createdCards).toBe(0);
		expect(reporter.logs.some((l) => l.level === "error" && l.message.includes("removed") && l.message.includes("not registered"))).toBe(true);
		expect(vault.contentOf("WoT/Second/Fresh B.md")).toBe("b");
	});

	test("syncAllMappings skips the mapping of an unregistered board, counts it once, and still syncs the others", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Fresh A.md`]: { content: "a" }, "WoT/Second/Fresh B.md": { content: "b" } });
		const { client, requests } = twoBoards();

		const stats = await syncAllMappings(vault, client, [MAPPING, { ...MAPPING_B, boardId: "removed" }], multi({ allowCreateCards: true }));

		expect(stats.errors).toBe(1);
		expect(stats.createdCards).toBe(1);
		expect(requests.some((r) => r.url.includes("/lists/l2"))).toBe(false);
	});

	test("a list whose cards belong to another board than the mapping's is skipped with an error", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Fresh A.md`]: { content: "a" } });
		const { transport, requests } = routedTransport({ "/lists/l1/cards": [card({ id: "x1", idBoard: "board2", idList: "l1" })] });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport, { maxRetries: 0 });
		const reporter = recordingReporter();

		const stats = await syncFolder(vault, client, MAPPING, { ...options, boards: BOARDS, allowCreateCards: true }, reporter);

		expect(stats.errors).toBe(1);
		expect(requests).toHaveLength(1);
		expect(reporter.logs.some((l) => l.level === "error" && l.message.includes("board2"))).toBe(true);
		expect(vault.paths()).toEqual([`${FOLDER}/Fresh A.md`]);
	});

	test("an unreadable board is an error for its folders only with several boards, and fails the pass with one", async () => {
		const failing = (failId: string) => {
			const transport = async (req: HttpRequest): Promise<HttpResponse> =>
				req.url.includes(`/boards/${failId}/`) ? { status: 500, text: "boom" } : { status: 200, text: "[]" };
			return new TrelloClient({ apiKey: "k", token: "t" }, transport, { maxRetries: 0 });
		};
		const vault = new FakeVault({});
		const withAll = await syncAllMappings(vault, failing("board2"), [MAPPING, MAPPING_B], multi({ allowCreateCards: true }));
		expect(withAll.errors).toBe(1);
		await expect(syncAllMappings(vault, failing("board"), [MAPPING], { ...options, allowCreateCards: true })).rejects.toThrow();
	});

	test("an aborted board read is not counted as an error", async () => {
		const controller = new AbortController();
		const transport = async (): Promise<HttpResponse> => {
			controller.abort();
			throw new Error("aborted");
		};
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport, { maxRetries: 0 });
		const stats = await syncAllMappings(new FakeVault({}), client, [MAPPING, MAPPING_B], multi({ allowCreateCards: true }), silentReporter, controller.signal);
		expect(stats.errors).toBe(0);
	});

	test("a card moved from board A to a mapped list of board B: the note follows it", async () => {
		const vault = new FakeVault({ [`${FOLDER}/Voyageuse.md`]: { content: linked("c9", "x") } });
		const { client } = clientWithCards({ "/cards/c9": card({ id: "c9", idBoard: "board2", idList: "l2" }) });

		const stats = await syncFolder(vault, client, MAPPING, {
			...withFate({}),
			boards: BOARDS,
			mappedFolderByListId: new Map([["l2", "WoT/Second"]]),
		});

		expect(stats.relocated).toBe(1);
		expect(vault.paths()).toEqual(["WoT/Second/Voyageuse.md"]);
	});

	test("a card moved to a list of another board that is not mapped: the onCardMoved rule applies", async () => {
		const run = async (rule: "keep" | "trash") => {
			const vault = new FakeVault({ [`${FOLDER}/Voyageuse.md`]: { content: linked("c9", "x") } });
			const { client } = clientWithCards({ "/cards/c9": card({ id: "c9", idBoard: "board2", idList: "l9" }) });
			const stats = await syncFolder(vault, client, MAPPING, { ...withFate({ onCardMoved: rule }), boards: BOARDS });
			return { stats, vault };
		};
		const kept = await run("keep");
		expect(kept.stats.moved).toBe(1);
		expect(kept.vault.paths()).toEqual([`${FOLDER}/Voyageuse.md`]);
		const trashed = await run("trash");
		expect(trashed.stats.deleted).toBe(1);
	});

	test("the duplicate check of a mapping reads the history of its own board", async () => {
		const vault = new FakeVault({ "WoT/Second/Fresh B.md": { content: "b" } });
		const { client, requests } = twoBoards();

		await syncFolder(vault, client, MAPPING_B, multi({ allowCreateCards: true }));

		expect(count(requests, "/boards/board2/actions")).toBe(1);
		expect(count(requests, "/boards/board2/cards")).toBe(1);
		expect(requests.some((r) => r.url.includes("/boards/board/"))).toBe(false);
	});
});

describe("syncAllMappings — archived cards", () => {
	test("allowCreateCards alone does not give archived cards a note (that is the archive-folder option's job)", async () => {
		const vault = new FakeVault();
		const { client } = clientWithCreation(
			[],
			[card({ id: "gone", name: "Old", closed: true, idList: "l1" })],
		);

		await syncAllMappings(vault, client, [MAPPING], { ...options, allowCreateCards: true });

		expect(vault.paths()).toEqual([]);
	});

	test("archiveCreateMissing skips archived separator cards when separator exclusion is enabled", async () => {
		const vault = new FakeVault();
		const { client } = clientWithCreation(
			[],
			[
				card({ id: "sep-arch", name: "Old Divider", closed: true, idList: "l1", labels: [{ id: "x", name: "Separator", color: "purple" }] }),
				card({ id: "card-arch", name: "Old Card", closed: true, idList: "l1" }),
			],
		);

		await syncAllMappings(vault, client, [MAPPING], {
			...options,
			separatorLabelName: "Separator",
			archiveCreateMissing: true,
			cardFate: { ...options.cardFate, onCardArchived: "archive-folder", archiveFolder: "Archive" },
		});

		expect(vault.paths()).toEqual(["Archive/Old Card.md"]);
	});
});

describe("syncFolder — separator card exclusion", () => {
	const SEP = { id: "lbl-sep", name: "Séparateur", color: "purple" };

	test("skips separator cards when creating missing notes and adopting by name, while still counting non-separator cards", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Factions.md`]: { content: "unlinked note sharing separator name" },
		});
		const cards = [
			card({ id: "sep1", name: "Factions", pos: 100, idList: "l1", labels: [SEP] }),
			card({ id: "c1", name: "Normal Card", pos: 200, idList: "l1" }),
		];
		const { client } = clientFor(cards);
		const recorded: { knownLinks: string[] }[] = [];
		const reporter = recordingReporter();

		const stats = await syncFolder(
			vault,
			client,
			MAPPING,
			{
				...options,
				allowCreate: true,
				separatorLabelName: "Séparateur",
				deletedNotes: {
					rule: "ignore-card",
					knownLinks: () => new Set(),
					ignoredIds: new Set(),
					record: (update) => recorded.push({ knownLinks: update.knownLinks }),
				},
			},
			reporter,
		);

		expect(stats.created).toBe(1);
		expect(stats.adopted).toBe(0);
		expect(stats.unlinked).toBe(1);
		expect(vault.exists(`${FOLDER}/Normal Card.md`)).toBe(true);
		expect(vault.getCardRef(vault.note(`${FOLDER}/Factions.md`))).toBeNull();
		expect(recorded[0]?.knownLinks).toEqual(["c1"]);
		expect(reporter.logs.some((l) => l.level === "info" && l.message === "1 card(s) in the list")).toBe(true);
	});

	test("still uses separator cards for section placement when creating cards for unlinked notes", async () => {
		const vault = new FakeVault({
			[`${FOLDER}/Factions/Guild.md`]: { content: "guild" },
		});
		const cards = [
			card({ id: "sep1", name: "Factions", pos: 100, idList: "l1", labels: [SEP] }),
			card({ id: "c1", name: "Existing", pos: 200, idList: "l1" }),
			card({ id: "sep2", name: "Clans", pos: 300, idList: "l1", labels: [SEP] }),
		];
		const { client, requests } = clientWithCreation(cards);

		const stats = await syncFolder(vault, client, MAPPING, {
			...options,
			allowCreate: false,
			allowCreateCards: true,
			sections: { labelName: "Séparateur", placement: "last", source: "auto", frontmatterKey: "trello_section" },
		});

		expect(stats.created).toBe(0);
		expect(stats.createdCards).toBe(1);
		const post = requests.find((r) => r.method === "POST" && r.url.includes("/cards"));
		expect(new URLSearchParams(post?.body).get("pos")).toBe("250");
	});

	test("can be disabled with excludeSeparatorCards=false", async () => {
		const vault = new FakeVault();
		const cards = [card({ id: "sep1", name: "Factions", pos: 100, idList: "l1", labels: [SEP] })];
		const { client } = clientFor(cards);

		const stats = await syncFolder(vault, client, MAPPING, {
			...options,
			allowCreate: true,
			separatorLabelName: "Séparateur",
			excludeSeparatorCards: false,
		});

		expect(stats.created).toBe(1);
		expect(vault.exists(`${FOLDER}/Factions.md`)).toBe(true);
	});
});
