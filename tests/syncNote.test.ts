import { describe, expect, test, vi } from "vitest";
import { DEFAULT_ATTACHMENTS_KEY, DEFAULT_LINKED_CARDS_KEY } from "../src/core/attachmentRef";
import { OperationGuard } from "../src/core/operationGuard";
import { DEFAULT_CHECKLIST_HEADING } from "../src/core/checklistRef";
import { DEFAULT_DUE_KEY as DUE_KEY } from "../src/core/dueRef";
import { DEFAULT_LABELS_KEY as LABELS_KEY } from "../src/core/labelRef";
import { syncNote, syncNoteWithCard, type NoteSyncOptions } from "../src/features/syncNote";
import type { SyncAction } from "../src/core/syncHistory";
import { TrelloClient } from "../src/trello/client";
import { FakeVault, at, card, routedTransport } from "./fakes";

const PATH = "WoT/85_Idées/Sagondo.md";
const FRONTMATTER = '---\ntype: idée\ntrello_board_card_id: "board;c1"\n---\n\n';

const options: NoteSyncOptions = {
	policy: "newer-wins",
	marginMs: 0,
	syncTitle: true,
	dryRun: false,
	// Off by default in this shared fixture so tests unrelated to attachments/checklists/
	// members keep their existing "zero Trello requests on skip/conflict" guarantees — see
	// the dedicated describe blocks below for coverage of each feature itself.
	syncAttachments: false,
	syncChecklists: false,
	syncMembers: false,
	syncCustomFields: false,
};

function setup(noteBody: string, noteMtime: number) {
	const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + noteBody, mtime: noteMtime } });
	const { transport, requests } = routedTransport({});
	const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
	return { vault, client, requests };
}

describe("syncNoteWithCard", () => {
	test("pulls the card description into the body, leaving the frontmatter intact", async () => {
		const { vault, client } = setup("old", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "new text", dateLastActivity: "2026-02-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(result.direction).toBe("pull");
		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "new text");
	});

	test("renames the note when the card title changed", async () => {
		const { vault, client } = setup("same", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo v2", desc: "same", dateLastActivity: "2026-02-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(result.renamed).toBe(true);
		expect(vault.paths()).toContain("WoT/85_Idées/Sagondo v2.md");
	});

	test("sanitises an illegal character in the card title before renaming", async () => {
		const { vault, client } = setup("same", at("2026-01-01"));
		const remote = card({ id: "c1", name: "A/B", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(vault.paths()).toContain("WoT/85_Idées/A-B.md");
	});

	test("suffixes the rename when another note already holds the target name", async () => {
		const { vault, client } = setup("same", at("2026-01-01"));
		await vault.create("WoT/85_Idées/Occupé.md", "autre");
		const remote = card({ id: "c1", name: "Occupé", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(vault.paths()).toContain("WoT/85_Idées/Occupé (2).md");
	});

	test("leaves the file name alone when title syncing is off", async () => {
		const { vault, client } = setup("old", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo v2", desc: "new", dateLastActivity: "2026-02-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncTitle: false,
		});

		expect(result.renamed).toBe(false);
		expect(vault.paths()).toEqual([PATH]);
	});

	test("pushes the local body and title when the note is newer", async () => {
		const { vault, client, requests } = setup("local text", at("2026-03-01"));
		const remote = card({ id: "c1", name: "Ancien titre", desc: "remote", dateLastActivity: "2026-01-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(result.direction).toBe("push");
		expect(requests[0]?.method).toBe("PUT");
		expect(requests[0]?.body).toContain("desc=local+text");
		expect(requests[0]?.body).toContain("name=Sagondo");
	});

	test("strips Templater tags out of the body it pushes", async () => {
		const { vault, client, requests } = setup("<%* tp.user.x() %>\nreal", at("2026-03-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "remote", dateLastActivity: "2026-01-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(requests[0]?.body).not.toContain("tp.user");
		expect(requests[0]?.body).toContain("desc=real");
	});

	test("does nothing at all when both sides already agree", async () => {
		const { vault, client, requests } = setup("same", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(result.direction).toBe("skip");
		expect(requests).toHaveLength(0);
		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "same");
	});

	test("obeys a forced pull even though the note is the newer side", async () => {
		const { vault, client } = setup("local", at("2026-03-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "remote", dateLastActivity: "2026-01-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			force: "pull",
		});

		expect(result.direction).toBe("pull");
		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "remote");
	});

	test("obeys a forced push even though the card is the newer side", async () => {
		const { vault, client, requests } = setup("local", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "remote", dateLastActivity: "2026-03-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			force: "push",
		});

		expect(result.direction).toBe("push");
		expect(requests[0]?.method).toBe("PUT");
	});

	test("a forced pull/push is still a no-op when both sides already agree — never bumps mtime for nothing", async () => {
		const { vault, client, requests } = setup("same", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		const pulled = await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, force: "pull" });
		expect(pulled.direction).toBe("skip");

		const pushed = await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, force: "push" });
		expect(pushed.direction).toBe("skip");

		expect(requests).toHaveLength(0);
		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "same");
	});

	test("a forced pull/push with dryRun plans the (would-be) direction and writes nothing", async () => {
		const { vault, client, requests } = setup("local", at("2026-03-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "remote", dateLastActivity: "2026-01-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			force: "pull",
			dryRun: true,
		});

		expect(result.direction).toBe("pull");
		expect(requests).toHaveLength(0);
		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "local");
	});

	test("reports a conflict and touches nothing when both sides moved together", async () => {
		const { vault, client, requests } = setup("local", at("2026-01-01T00:00:00"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "remote", dateLastActivity: "2026-01-01T00:00:30" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			marginMs: 60_000,
		});

		expect(result.direction).toBe("conflict");
		expect(requests).toHaveLength(0);
		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "local");
	});

	test("a plain force ('pull-active-note') does NOT bypass a genuine conflict — reports conflict, writes nothing", async () => {
		const { vault, client, requests } = setup("local", at("2026-01-01T00:00:00"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "remote", dateLastActivity: "2026-01-01T00:00:30" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			marginMs: 60_000,
			force: "pull",
		});

		expect(result.direction).toBe("conflict");
		expect(requests).toHaveLength(0);
		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "local");
	});

	test("bypassConflict makes 'Overwrite this note with its card' genuinely different: overwrites even a real conflict", async () => {
		const { vault, client } = setup("local", at("2026-01-01T00:00:00"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "remote", dateLastActivity: "2026-01-01T00:00:30" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			marginMs: 60_000,
			force: "pull",
			bypassConflict: true,
		});

		expect(result.direction).toBe("pull");
		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "remote");
	});

	test("bypassConflict without force changes nothing — force still decides the direction", async () => {
		const { vault, client, requests } = setup("local", at("2026-01-01T00:00:00"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "remote", dateLastActivity: "2026-01-01T00:00:30" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			marginMs: 60_000,
			bypassConflict: true,
		});

		expect(result.direction).toBe("conflict");
		expect(requests).toHaveLength(0);
	});

	test("fails loudly instead of guessing when the card has no readable timestamp", async () => {
		const { vault, client } = setup("old", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "new", dateLastActivity: "" });

		await expect(syncNoteWithCard(vault, client, vault.note(PATH), remote, options)).rejects.toThrow(
			/dateLastActivity/,
		);
		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "old");
	});

	test("reports the direction but writes nothing in dry-run mode", async () => {
		const { vault, client, requests } = setup("old", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo v2", desc: "new", dateLastActivity: "2026-02-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			dryRun: true,
		});

		expect(result.direction).toBe("pull");
		expect(requests).toHaveLength(0);
		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "old");
		expect(vault.paths()).toEqual([PATH]);
	});
});

describe("syncNoteWithCard — due date", () => {
	test("pulls the card's due date into the frontmatter", async () => {
		const { vault, client } = setup("same", at("2026-01-01"));
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			due: "2026-09-10T12:00:00.000Z",
		});

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(result.direction).toBe("pull");
		expect(vault.readFrontmatter(vault.note(PATH))?.[DUE_KEY]).toBe("2026-09-10T12:00:00.000Z");
	});

	test("reads and writes the due date under a configured key instead of the default", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER, mtime: at("2026-01-01") } });
		const { transport } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			due: "2026-09-10T12:00:00.000Z",
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			dueFrontmatterKey: "deadline",
		});

		expect(vault.readFrontmatter(vault.note(PATH))?.deadline).toBe("2026-09-10T12:00:00.000Z");
		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty(DUE_KEY);
	});

	test("clears a stale due date when the card no longer has one", async () => {
		const withDue = FRONTMATTER.replace("---\n\n", `${DUE_KEY}: "2026-01-01T00:00:00.000Z"\n---\n\n`);
		const vault = new FakeVault({ [PATH]: { content: withDue, mtime: at("2026-01-01") } });
		const { transport } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01", due: null });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(result.direction).toBe("pull");
		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty(DUE_KEY);
	});

	test("leaves the frontmatter untouched on pull when the due date already agrees", async () => {
		const { vault, client } = setup("old", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "new text", dateLastActivity: "2026-02-01", due: null });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "new text");
	});

	test("pushes the local due date when it changed and the note is newer", async () => {
		const withDue = FRONTMATTER.replace("---\n\n", `${DUE_KEY}: "2026-09-10T12:00:00.000Z"\n---\n\n`);
		const vault = new FakeVault({ [PATH]: { content: withDue, mtime: at("2026-03-01") } });
		const { transport, requests } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-01-01", due: null });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(result.direction).toBe("push");
		expect(requests[0]?.body).toContain("due=2026-09-10T12%3A00%3A00.000Z");
	});

	test("does not send a due field when it did not change", async () => {
		const { vault, client, requests } = setup("local text", at("2026-03-01"));
		const remote = card({ id: "c1", name: "Ancien titre", desc: "remote", dateLastActivity: "2026-01-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(requests[0]?.body).not.toContain("due=");
	});

	test("reports a conflict when only the due date diverged on both sides within the margin", async () => {
		const withDue = FRONTMATTER.replace("---\n\n", `${DUE_KEY}: "2026-01-01T00:00:00.000Z"\n---\n\n`);
		const vault = new FakeVault({ [PATH]: { content: withDue, mtime: at("2026-01-01T00:00:00") } });
		const { transport, requests } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-01-01T00:00:30",
			due: "2026-09-11T00:00:00.000Z",
		});

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, marginMs: 60_000 });

		expect(result.direction).toBe("conflict");
		expect(requests).toHaveLength(0);
		expect(vault.readFrontmatter(vault.note(PATH))?.[DUE_KEY]).toBe("2026-01-01T00:00:00.000Z");
	});
});

describe("syncNoteWithCard — labels, merge mode (default)", () => {
	test("adds a remote label missing from the frontmatter, even when nothing else changed", async () => {
		const { vault, client } = setup("same", at("2026-01-01"));
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			labels: [{ id: "b1", name: "Bug", color: "red" }],
		});

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(result.direction).toBe("skip");
		expect(vault.readFrontmatter(vault.note(PATH))?.[LABELS_KEY]).toEqual(["Bug"]);
	});

	test("reads and writes labels under a configured key instead of the default", async () => {
		const { vault, client } = setup("same", at("2026-01-01"));
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			labels: [{ id: "b1", name: "Bug", color: "red" }],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			labelsFrontmatterKey: "tags_trello",
		});

		expect(vault.readFrontmatter(vault.note(PATH))?.tags_trello).toEqual(["Bug"]);
		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty(LABELS_KEY);
	});

	test("keeps an existing local-only label when pulling a new remote one", async () => {
		const withLabels = FRONTMATTER.replace("---\n\n", `${LABELS_KEY}:\n  - "Perso"\n---\n\n`);
		const vault = new FakeVault({ [PATH]: { content: withLabels, mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/boards/board/labels": [
				{ id: "b1", name: "Bug", color: "red" },
				{ id: "p1", name: "Perso", color: "purple" },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			labels: [{ id: "b1", name: "Bug", color: "red" }],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(vault.readFrontmatter(vault.note(PATH))?.[LABELS_KEY]).toEqual(["Bug", "Perso"]);
	});

	test("pushes a local-only name that matches a board label, without dropping the card's existing labels", async () => {
		const withLabels = FRONTMATTER.replace("---\n\n", `${LABELS_KEY}:\n  - "Idée"\n---\n\n`);
		const vault = new FakeVault({ [PATH]: { content: withLabels, mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({ "/boards/board/labels": [
			{ id: "b1", name: "Bug", color: "red" },
			{ id: "i1", name: "Idée", color: "green" },
		] });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			labels: [{ id: "b1", name: "Bug", color: "red" }],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		const update = requests.find((r) => r.method === "PUT");
		expect(update?.body).toBe("idLabels=b1%2Ci1");
	});

	test("ignores a local name with no match on the board, without throwing, and leaves it in the frontmatter", async () => {
		const withLabels = FRONTMATTER.replace("---\n\n", `${LABELS_KEY}:\n  - "Zzz"\n---\n\n`);
		const vault = new FakeVault({ [PATH]: { content: withLabels, mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({ "/boards/board/labels": [] });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await expect(syncNoteWithCard(vault, client, vault.note(PATH), remote, options)).resolves.toBeDefined();

		expect(vault.readFrontmatter(vault.note(PATH))?.[LABELS_KEY]).toEqual(["Zzz"]);
		// the card already carries the (empty) set the name resolves to: nothing to write
		expect(requests.filter((r) => r.method === "PUT")).toHaveLength(0);
	});

	test("drops only the unmatched name when pushing a mix of a valid and an invalid local label", async () => {
		const withLabels = FRONTMATTER.replace("---\n\n", `${LABELS_KEY}:\n  - "Bug"\n  - "Zzz"\n---\n\n`);
		const vault = new FakeVault({ [PATH]: { content: withLabels, mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({
			"/boards/board/labels": [{ id: "b1", name: "Bug", color: "red" }],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		const update = requests.find((r) => r.method === "PUT");
		expect(update?.body).toBe("idLabels=b1");
		expect(vault.readFrontmatter(vault.note(PATH))?.[LABELS_KEY]).toEqual(["Bug", "Zzz"]);
	});

	test("never turns a color-only (nameless) Trello label into a frontmatter entry", async () => {
		const { vault, client } = setup("same", at("2026-01-01"));
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			labels: [{ id: "x1", name: "", color: "green" }],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty(LABELS_KEY);
	});

	test("writes nothing and calls nothing in dry-run mode, even when labels diverge", async () => {
		const { vault, client, requests } = setup("same", at("2026-01-01"));
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			labels: [{ id: "b1", name: "Bug", color: "red" }],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, dryRun: true });

		expect(requests).toHaveLength(0);
		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty(LABELS_KEY);
	});
});

describe("syncNoteWithCard — labels, overwrite mode", () => {
	test("pull: the card's labels replace the local list entirely when the card is newer", async () => {
		const withLabels = FRONTMATTER.replace("---\n\n", `${LABELS_KEY}:\n  - "Old"\n---\n\n`);
		const vault = new FakeVault({ [PATH]: { content: withLabels, mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			labels: [
				{ id: "b1", name: "Bug", color: "red" },
				{ id: "i1", name: "Idée", color: "green" },
			],
		});

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			labelsSyncMode: "overwrite",
		});

		expect(result.direction).toBe("pull");
		expect(vault.readFrontmatter(vault.note(PATH))?.[LABELS_KEY]).toEqual(["Bug", "Idée"]);
		expect(requests.filter((r) => r.method === "PUT")).toHaveLength(0);
	});

	test("push: the local list replaces the card's labels entirely when the note is newer", async () => {
		const withLabels = FRONTMATTER.replace("---\n\n", `${LABELS_KEY}:\n  - "Bug"\n  - "Idée"\n---\n\n`);
		const vault = new FakeVault({ [PATH]: { content: withLabels, mtime: at("2026-03-01") } });
		const { transport, requests } = routedTransport({
			"/boards/board/labels": [
				{ id: "b1", name: "Bug", color: "red" },
				{ id: "i1", name: "Idée", color: "green" },
				{ id: "o1", name: "Old", color: "blue" },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-01-01",
			labels: [{ id: "o1", name: "Old", color: "blue" }],
		});

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			labelsSyncMode: "overwrite",
		});

		expect(result.direction).toBe("push");
		const update = requests.find((r) => r.method === "PUT");
		expect(update?.body).toContain("idLabels=b1%2Ci1");
	});
});

describe("syncNoteWithCard — attachments (opt-in via syncAttachments)", () => {
	test("does nothing when syncAttachments is off, even with attachments on the card", async () => {
		const { vault, client, requests } = setup("same", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(requests).toHaveLength(0);
		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty(DEFAULT_ATTACHMENTS_KEY);
	});

	test("adds a plain url attachment to trello_attachments, even when the sync direction is skip", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/attachments": [{ id: "a1", name: "spec.pdf", url: "https://example.com/spec.pdf", isUpload: true }],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncAttachments: true,
		});

		expect(result.direction).toBe("skip");
		expect(vault.readFrontmatter(vault.note(PATH))?.[DEFAULT_ATTACHMENTS_KEY]).toEqual([
			"https://example.com/spec.pdf",
		]);
	});

	test("resolves a card-link attachment to the matching note's wikilink, via the given card index", async () => {
		const vault = new FakeVault({
			[PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") },
			"WoT/85_Idées/Idée business X.md": { content: '---\ntrello_board_card_id: "board;real1"\n---\n\n' },
		});
		const { transport } = routedTransport({
			"/cards/c1/attachments": [
				{ id: "a1", name: "Idée business X", url: "https://trello.com/c/AbC123/9-idee", isUpload: false },
			],
			"/cards/AbC123": { id: "real1", idBoard: "board", name: "Idée business X" },
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });
		const cardIndex = new Map([["real1", vault.note("WoT/85_Idées/Idée business X.md")]]);

		await syncNoteWithCard(
			vault,
			client,
			vault.note(PATH),
			remote,
			{ ...options, syncAttachments: true },
			cardIndex,
		);

		expect(vault.readFrontmatter(vault.note(PATH))?.[DEFAULT_LINKED_CARDS_KEY]).toEqual(["[[Idée business X]]"]);
	});

	test("falls back to a placeholder wikilink when the linked card has no note in the index", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/attachments": [
				{ id: "a1", name: "Idée business X", url: "https://trello.com/c/AbC123/9-idee", isUpload: false },
			],
			"/cards/AbC123": { id: "real1", idBoard: "board", name: "Idée business X" },
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(
			vault,
			client,
			vault.note(PATH),
			remote,
			{ ...options, syncAttachments: true },
			new Map(),
		);

		expect(vault.readFrontmatter(vault.note(PATH))?.[DEFAULT_LINKED_CARDS_KEY]).toEqual(["[[Idée business X]]"]);
	});

	test("skips linked-card wikilinks when syncLinkedCards is off, but still writes plain attachment urls", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/attachments": [
				{ id: "a1", name: "spec.pdf", url: "https://example.com/spec.pdf", isUpload: true },
				{ id: "a2", name: "Idée business X", url: "https://trello.com/c/AbC123/9-idee", isUpload: false },
			],
			"/cards/AbC123": { id: "real1", idBoard: "board", name: "Idée business X" },
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncAttachments: true,
			syncLinkedCards: false,
		});

		expect(vault.readFrontmatter(vault.note(PATH))?.[DEFAULT_ATTACHMENTS_KEY]).toEqual([
			"https://example.com/spec.pdf",
		]);
		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty(DEFAULT_LINKED_CARDS_KEY);
	});

	test("leaves a stale linked-card key untouched when syncLinkedCards is off — same as syncAttachments off does for its own keys", async () => {
		const withLinkedCard = FRONTMATTER.replace(
			"---\n\n",
			`${DEFAULT_LINKED_CARDS_KEY}:\n  - "[[Old Link]]"\n---\n\n`,
		);
		const vault = new FakeVault({ [PATH]: { content: withLinkedCard, mtime: at("2026-01-01") } });
		const { transport } = routedTransport({ "/cards/c1/attachments": [] });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncAttachments: true,
			syncLinkedCards: false,
		});

		expect(vault.readFrontmatter(vault.note(PATH))?.[DEFAULT_LINKED_CARDS_KEY]).toEqual(["[[Old Link]]"]);
	});

	test("clears stale attachment keys when the card no longer has any attachments", async () => {
		const withAttachments = FRONTMATTER.replace(
			"---\n\n",
			`${DEFAULT_ATTACHMENTS_KEY}:\n  - "https://old.example.com"\n---\n\n`,
		);
		const vault = new FakeVault({ [PATH]: { content: withAttachments, mtime: at("2026-01-01") } });
		const { transport } = routedTransport({ "/cards/c1/attachments": [] });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncAttachments: true });

		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty(DEFAULT_ATTACHMENTS_KEY);
	});

	test("reads and writes attachment keys under configured names instead of the defaults", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/attachments": [{ id: "a1", name: "spec.pdf", url: "https://example.com/spec.pdf", isUpload: true }],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncAttachments: true,
			attachmentsFrontmatterKey: "pj",
		});

		expect(vault.readFrontmatter(vault.note(PATH))?.pj).toEqual(["https://example.com/spec.pdf"]);
		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty(DEFAULT_ATTACHMENTS_KEY);
	});

	test("does not throw and leaves attachment keys untouched when the attachments endpoint fails", async () => {
		const { vault, client } = setup("same", at("2026-01-01")); // no attachments route configured
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await expect(
			syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncAttachments: true }),
		).resolves.toBeDefined();
		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty(DEFAULT_ATTACHMENTS_KEY);
	});

	test("writes nothing and calls nothing in dry-run mode, even with attachments enabled", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({
			"/cards/c1/attachments": [{ id: "a1", name: "spec.pdf", url: "https://example.com/spec.pdf", isUpload: true }],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncAttachments: true,
			dryRun: true,
		});

		expect(requests).toHaveLength(0);
		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty(DEFAULT_ATTACHMENTS_KEY);
	});
});

describe("syncNoteWithCard — checklists (opt-in via syncChecklists)", () => {
	test("does not leak a leftover checklist section into card.desc when syncChecklists is turned back off", async () => {
		const noteBody = `same\n\n${DEFAULT_CHECKLIST_HEADING}\n### Prep\n- [x] Réserver`;
		const { vault, client, requests } = setup(noteBody, at("2026-03-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-01-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(result.direction).toBe("skip");
		expect(requests).toHaveLength(0);
	});

	test("does nothing when syncChecklists is off, even with a checklist on the card", async () => {
		const { vault, client, requests } = setup("same", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(requests).toHaveLength(0);
		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "same");
	});

	test("adds a checklist section from the card's checklist, leaving the description untouched", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/checklists": [
				{ id: "cl1", name: "Prep", checkItems: [{ id: "i1", name: "Réserver", state: "complete" }] },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncChecklists: true,
		});

		// the checklist is the only difference, and the card is the newer side
		expect(result.direction).toBe("pull");
		expect(vault.contentOf(PATH)).toBe(
			FRONTMATTER + "same\n\n" + DEFAULT_CHECKLIST_HEADING + "\n### Prep\n- [x] Réserver",
		);
	});

	test("pushes a local checkbox toggle when the note is the newer side", async () => {
		const withChecklist =
			FRONTMATTER + `same\n\n${DEFAULT_CHECKLIST_HEADING}\n### Prep\n- [x] Réserver`;
		const vault = new FakeVault({ [PATH]: { content: withChecklist, mtime: at("2026-03-01") } });
		const { transport, requests } = routedTransport({
			"/cards/c1/checklists": [
				{ id: "cl1", name: "Prep", checkItems: [{ id: "i1", name: "Réserver", state: "incomplete" }] },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncChecklists: true,
		});

		expect(result.direction).toBe("push");
		const update = requests.find((r) => r.method === "PUT" && r.url.includes("/checkItem/"));
		expect(update?.url).toContain("/cards/c1/checkItem/i1");
		expect(update?.body).toBe("state=complete");
	});

	test("takes the card's state for a box ticked on Trello when the card is the newer side, and pushes nothing", async () => {
		const withChecklist =
			FRONTMATTER + `same\n\n${DEFAULT_CHECKLIST_HEADING}\n### Prep\n- [ ] Réserver`;
		const vault = new FakeVault({ [PATH]: { content: withChecklist, mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({
			"/cards/c1/checklists": [
				{ id: "cl1", name: "Prep", checkItems: [{ id: "i1", name: "Réserver", state: "complete" }] },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncChecklists: true,
		});

		expect(result.direction).toBe("pull");
		expect(requests.filter((r) => r.method === "PUT")).toHaveLength(0);
		expect(vault.contentOf(PATH)).toContain("- [x] Réserver");
	});

	test("picks up an item added on the remote checklist", async () => {
		const withChecklist =
			FRONTMATTER + `same\n\n${DEFAULT_CHECKLIST_HEADING}\n### Prep\n- [ ] Réserver`;
		const vault = new FakeVault({ [PATH]: { content: withChecklist, mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/checklists": [
				{
					id: "cl1",
					name: "Prep",
					checkItems: [
						{ id: "i1", name: "Réserver", state: "incomplete" },
						{ id: "i2", name: "Inviter", state: "incomplete" },
					],
				},
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncChecklists: true });

		expect(vault.contentOf(PATH)).toContain("- [ ] Inviter");
	});

	test("drops a locally-typed item with no matching name on the remote checklist", async () => {
		const withChecklist =
			FRONTMATTER +
			`same\n\n${DEFAULT_CHECKLIST_HEADING}\n### Prep\n- [ ] Réserver\n- [ ] Acheter des fleurs`;
		const vault = new FakeVault({ [PATH]: { content: withChecklist, mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/checklists": [
				{ id: "cl1", name: "Prep", checkItems: [{ id: "i1", name: "Réserver", state: "incomplete" }] },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncChecklists: true });

		expect(vault.contentOf(PATH)).not.toContain("Acheter des fleurs");
	});

	test("removes the checklist section entirely once the card has no checklists left", async () => {
		const withChecklist =
			FRONTMATTER + `same\n\n${DEFAULT_CHECKLIST_HEADING}\n### Prep\n- [ ] Réserver`;
		const vault = new FakeVault({ [PATH]: { content: withChecklist, mtime: at("2026-01-01") } });
		const { transport } = routedTransport({ "/cards/c1/checklists": [] });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncChecklists: true });

		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "same");
	});

	test("does not treat the checklist section as part of the description pushed to Trello", async () => {
		const withChecklist =
			FRONTMATTER + `local text\n\n${DEFAULT_CHECKLIST_HEADING}\n### Prep\n- [ ] Réserver`;
		const vault = new FakeVault({ [PATH]: { content: withChecklist, mtime: at("2026-03-01") } });
		const { transport, requests } = routedTransport({
			"/cards/c1/checklists": [
				{ id: "cl1", name: "Prep", checkItems: [{ id: "i1", name: "Réserver", state: "incomplete" }] },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "remote", dateLastActivity: "2026-01-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncChecklists: true,
		});

		expect(result.direction).toBe("push");
		const updateCard = requests.find((r) => r.method === "PUT" && r.url.includes("/cards/c1?"));
		expect(updateCard?.body).toContain("desc=local+text");
		expect(updateCard?.body).not.toContain("Checklist");
		expect(vault.contentOf(PATH)).toContain(DEFAULT_CHECKLIST_HEADING);
	});

	test("preserves the checklist section across a pull that also changes the description", async () => {
		const withChecklist =
			FRONTMATTER + `old\n\n${DEFAULT_CHECKLIST_HEADING}\n### Prep\n- [ ] Réserver`;
		const vault = new FakeVault({ [PATH]: { content: withChecklist, mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/checklists": [
				{ id: "cl1", name: "Prep", checkItems: [{ id: "i1", name: "Réserver", state: "incomplete" }] },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "new text", dateLastActivity: "2026-02-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncChecklists: true,
		});

		expect(result.direction).toBe("pull");
		expect(vault.contentOf(PATH)).toBe(
			FRONTMATTER + `new text\n\n${DEFAULT_CHECKLIST_HEADING}\n### Prep\n- [ ] Réserver`,
		);
	});

	test("writes nothing and calls nothing in dry-run mode, even with a checklist on the card", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({
			"/cards/c1/checklists": [
				{ id: "cl1", name: "Prep", checkItems: [{ id: "i1", name: "Réserver", state: "complete" }] },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncChecklists: true,
			dryRun: true,
		});

		expect(requests).toHaveLength(0);
		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "same");
	});

	test("reads and writes the checklist section under a configured heading instead of the default", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/checklists": [
				{ id: "cl1", name: "Prep", checkItems: [{ id: "i1", name: "Réserver", state: "complete" }] },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncChecklists: true,
			checklistHeading: "## Tâches",
		});

		expect(vault.contentOf(PATH)).toContain("## Tâches");
		expect(vault.contentOf(PATH)).not.toContain(DEFAULT_CHECKLIST_HEADING);
	});

	test("does not throw and leaves the note untouched when the checklists endpoint fails", async () => {
		const { vault, client } = setup("same", at("2026-01-01")); // no checklists route configured
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await expect(
			syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncChecklists: true }),
		).resolves.toBeDefined();
		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "same");
	});
});

describe("syncNoteWithCard — forced push", () => {
	test("sends the note title too, since the user asked for the note to win", async () => {
		const { vault, client, requests } = setup("same", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Ancien titre", desc: "same", dateLastActivity: "2026-03-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, force: "push" });

		expect(requests[0]?.body).toContain("name=Sagondo");
	});
});

describe("syncNoteWithCard — card cover (on by default via syncCardCover)", () => {
	test("writes the largest scaled cover image url to the banner key", async () => {
		const { vault, client } = setup("same", at("2026-01-01"));
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			cover: { idAttachment: "a1", scaled: [{ url: "small.jpg", width: 100 }, { url: "big.jpg", width: 800 }] },
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(vault.readFrontmatter(vault.note(PATH))?.banner).toBe("big.jpg");
	});

	test("never creates the key when the card has no image cover", async () => {
		const { vault, client } = setup("same", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty("banner");
	});

	test("removes an existing banner key once the card loses its cover", async () => {
		const vault = new FakeVault({ [PATH]: { content: '---\ntrello_board_card_id: "board;c1"\nbanner: "old.jpg"\n---\n\nsame', mtime: at("2026-01-01") } });
		const { transport } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty("banner");
	});

	test("does nothing when syncCardCover is off", async () => {
		const { vault, client } = setup("same", at("2026-01-01"));
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			cover: { idAttachment: "a1", scaled: [{ url: "big.jpg", width: 800 }] },
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncCardCover: false });

		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty("banner");
	});

	test("writes local vault path when preferLocalCover is true and file exists in vault", async () => {
		const { vault, client } = setup("same", at("2026-01-01"));
		await vault.writeBinary("WoT/85_Idées/cover.jpg", new ArrayBuffer(8));
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			cover: { idAttachment: "a1", scaled: [{ url: "big.jpg", width: 800 }] },
			attachments: [{ id: "a1", name: "cover.jpg", url: "https://trello.com/a1", isUpload: true, bytes: 8 }],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			preferLocalCover: true,
			coverLocalFormat: "vault-path",
		});

		expect(vault.readFrontmatter(vault.note(PATH))?.banner).toBe("WoT/85_Idées/cover.jpg");
	});

	test("writes wikilink when preferLocalCover is true and coverLocalFormat is wikilink", async () => {
		const { vault, client } = setup("same", at("2026-01-01"));
		await vault.writeBinary("WoT/85_Idées/cover.jpg", new ArrayBuffer(8));
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			cover: { idAttachment: "a1", scaled: [{ url: "big.jpg", width: 800 }] },
			attachments: [{ id: "a1", name: "cover.jpg", url: "https://trello.com/a1", isUpload: true, bytes: 8 }],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			preferLocalCover: true,
			coverLocalFormat: "wikilink",
		});

		expect(vault.readFrontmatter(vault.note(PATH))?.banner).toBe("[[WoT/85_Idées/cover.jpg]]");
	});

	test("falls back to remote url when preferLocalCover is true but file does not exist locally", async () => {
		const { vault, client } = setup("same", at("2026-01-01"));
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			cover: { idAttachment: "a1", scaled: [{ url: "big.jpg", width: 800 }] },
			attachments: [{ id: "a1", name: "cover.jpg", url: "https://trello.com/a1", isUpload: true, bytes: 8 }],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			preferLocalCover: true,
		});

		expect(vault.readFrontmatter(vault.note(PATH))?.banner).toBe("big.jpg");
	});

	test("downloads cover and links locally in the same sync run", async () => {
		const { vault, client } = setup("same", at("2026-01-01"));
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			cover: { idAttachment: "a1", scaled: [{ url: "big.jpg", width: 800 }] },
			attachments: [{ id: "a1", name: "cover.jpg", url: "https://trello.com/a1", isUpload: true, bytes: 10 }],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			downloadAttachments: true,
			attachmentsDownloadScope: "cover-only",
			preferLocalCover: true,
			coverLocalFormat: "vault-path",
			fetchBinary: async () => new ArrayBuffer(10),
		});

		expect(vault.binarySize("WoT/85_Idées/cover.jpg")).toBe(10);
		expect(vault.readFrontmatter(vault.note(PATH))?.banner).toBe("WoT/85_Idées/cover.jpg");
	});

	test("logs a redacted warning when loading attachments for local cover fails", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const failing = async (req: { url: string }) => {
			throw new Error(`network down for ${req.url}`);
		};
		const client = new TrelloClient({ apiKey: "secret-key-123", token: "secret-token-456" }, failing as never, { maxRetries: 0 });
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			cover: { idAttachment: "a1", scaled: [{ url: "big.jpg", width: 800 }] },
		});
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			preferLocalCover: true,
		});

		expect(warnSpy).toHaveBeenCalledTimes(1);
		const message = String(warnSpy.mock.calls[0]?.[0] ?? "");
		expect(message).toContain("Could not load attachments for cover");
		expect(message).not.toContain("secret-key-123");
		expect(message).not.toContain("secret-token-456");
		expect(vault.readFrontmatter(vault.note(PATH))?.banner).toBe("big.jpg");
		warnSpy.mockRestore();
	});
});

describe("syncNoteWithCard — attachment downloads (opt-in via downloadAttachments)", () => {
	test("does nothing when downloadAttachments is off, even with attachments on the card", async () => {
		const { vault, client, requests } = setup("same", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(requests).toHaveLength(0);
	});

	test("downloads an uploaded attachment to the note's own folder by default", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/attachments": [
				{ id: "a1", name: "spec.pdf", url: "https://trello.com/1/cards/c1/attachments/a1/download/spec.pdf", isUpload: true },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			downloadAttachments: true,
			fetchBinary: async () => new ArrayBuffer(42),
		});

		expect(vault.binarySize("WoT/85_Idées/spec.pdf")).toBe(42);
	});

	test("downloads to the configured global folder instead, when chosen", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/attachments": [
				{ id: "a1", name: "spec.pdf", url: "https://trello.com/1/cards/c1/attachments/a1/download/spec.pdf", isUpload: true },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			downloadAttachments: true,
			attachmentsDestination: "global-folder",
			attachmentsFolder: "SharedAttachments",
			fetchBinary: async () => new ArrayBuffer(7),
		});

		expect(vault.binarySize("SharedAttachments/spec.pdf")).toBe(7);
		expect(vault.exists("WoT/85_Idées/spec.pdf")).toBe(false);
	});

	test("does not re-fetch an attachment already present with the same byte size", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		await vault.writeBinary("WoT/85_Idées/spec.pdf", new ArrayBuffer(42));
		const { transport } = routedTransport({
			"/cards/c1/attachments": [
				{
					id: "a1",
					name: "spec.pdf",
					url: "https://trello.com/1/cards/c1/attachments/a1/download/spec.pdf",
					isUpload: true,
					bytes: 42,
				},
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });
		let calls = 0;

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			downloadAttachments: true,
			fetchBinary: async () => {
				calls++;
				return new ArrayBuffer(42);
			},
		});

		expect(calls).toBe(0);
	});

	test("passes the attachment's own url to fetchBinary unmodified — authentication is the caller's closure, not a query string (see audits/AUDIT_attachment-download.md)", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/attachments": [
				{ id: "a1", name: "spec.pdf", url: "https://trello.com/1/cards/c1/attachments/a1/download/spec.pdf", isUpload: true },
			],
		});
		const client = new TrelloClient({ apiKey: "my-key", token: "my-token" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });
		const seenUrls: string[] = [];

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			downloadAttachments: true,
			fetchBinary: async (url) => {
				seenUrls.push(url);
				return new ArrayBuffer(1);
			},
		});

		expect(seenUrls[0]).toBe("https://trello.com/1/cards/c1/attachments/a1/download/spec.pdf");
	});

	test("skips a download-folder note-vs-global mismatch explicitly instead of writing to the vault root", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/attachments": [
				{ id: "a1", name: "spec.pdf", url: "https://trello.com/1/cards/c1/attachments/a1/download/spec.pdf", isUpload: true },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await expect(
			syncNoteWithCard(vault, client, vault.note(PATH), remote, {
				...options,
				downloadAttachments: true,
				attachmentsDestination: "global-folder",
				attachmentsFolder: "",
				fetchBinary: async () => new ArrayBuffer(1),
			}),
		).resolves.toBeDefined();
		expect(vault.exists("spec.pdf")).toBe(false);
	});

	test("attachmentsDownloadScope 'cover-only' downloads just the cover attachment, skips the rest", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/attachments": [
				{ id: "a1", name: "cover.jpg", url: "https://trello.com/1/cards/c1/attachments/a1/download/cover.jpg", isUpload: true },
				{ id: "a2", name: "spec.pdf", url: "https://trello.com/1/cards/c1/attachments/a2/download/spec.pdf", isUpload: true },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			cover: { idAttachment: "a1", scaled: [{ url: "https://trello.com/cover.jpg", width: 800 }] },
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			downloadAttachments: true,
			attachmentsDownloadScope: "cover-only",
			fetchBinary: async () => new ArrayBuffer(1),
		});

		expect(vault.binarySize("WoT/85_Idées/cover.jpg")).not.toBeNull();
		expect(vault.binarySize("WoT/85_Idées/spec.pdf")).toBeNull();
	});

	test("attachmentsDownloadScope 'cover-only' with a stale idAttachment (deleted on Trello since) downloads nothing, no error", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/attachments": [
				{ id: "a2", name: "spec.pdf", url: "https://trello.com/1/cards/c1/attachments/a2/download/spec.pdf", isUpload: true },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			cover: { idAttachment: "a1-deleted", scaled: [{ url: "https://trello.com/cover.jpg", width: 800 }] },
		});

		await expect(
			syncNoteWithCard(vault, client, vault.note(PATH), remote, {
				...options,
				downloadAttachments: true,
				attachmentsDownloadScope: "cover-only",
				fetchBinary: async () => new ArrayBuffer(1),
			}),
		).resolves.toBeDefined();

		expect(vault.binarySize("WoT/85_Idées/spec.pdf")).toBeNull();
	});

	test("attachmentsDownloadScope 'cover-only' with no image cover makes no attachments request at all", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({
			"/cards/c1/attachments": [
				{ id: "a1", name: "spec.pdf", url: "https://trello.com/1/cards/c1/attachments/a1/download/spec.pdf", isUpload: true },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			downloadAttachments: true,
			attachmentsDownloadScope: "cover-only",
			fetchBinary: async () => new ArrayBuffer(1),
		});

		expect(requests.some((r) => r.url.includes("/attachments"))).toBe(false);
		expect(vault.binarySize("WoT/85_Idées/spec.pdf")).toBeNull();
	});

	test("attachmentsDownloadScope 'all' (default) keeps downloading every uploaded attachment — no regression", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/attachments": [
				{ id: "a1", name: "cover.jpg", url: "https://trello.com/1/cards/c1/attachments/a1/download/cover.jpg", isUpload: true },
				{ id: "a2", name: "spec.pdf", url: "https://trello.com/1/cards/c1/attachments/a2/download/spec.pdf", isUpload: true },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			cover: { idAttachment: "a1", scaled: [{ url: "https://trello.com/cover.jpg", width: 800 }] },
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			downloadAttachments: true,
			fetchBinary: async () => new ArrayBuffer(1),
		});

		expect(vault.binarySize("WoT/85_Idées/cover.jpg")).not.toBeNull();
		expect(vault.binarySize("WoT/85_Idées/spec.pdf")).not.toBeNull();
	});

	test("downloads before syncing frontmatter so trello_attachments holds local vault paths on the first pass with one attachments fetch", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({
			"/cards/c1/attachments": [
				{ id: "a1", name: "spec.pdf", url: "https://trello.com/1/cards/c1/attachments/a1/download/spec.pdf", isUpload: true },
				{ id: "a2", name: "external", url: "https://example.com/page", isUpload: false },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncAttachments: true,
			downloadAttachments: true,
			fetchBinary: async () => new ArrayBuffer(12),
		});

		expect(requests.filter((r) => r.url.includes("/attachments"))).toHaveLength(1);
		expect(vault.binarySize("WoT/85_Idées/spec.pdf")).toBe(12);
		expect(vault.readFrontmatter(vault.note(PATH))?.[DEFAULT_ATTACHMENTS_KEY]).toEqual([
			"WoT/85_Idées/spec.pdf",
			"https://example.com/page",
		]);
	});

	test("writes wikilinks in trello_attachments when attachmentsLocalFormat is wikilink", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			attachments: [{ id: "a1", name: "doc.pdf", url: "https://trello.com/a1/doc.pdf", isUpload: true }],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncAttachments: true,
			downloadAttachments: true,
			attachmentsLocalFormat: "wikilink",
			fetchBinary: async () => new ArrayBuffer(8),
		});

		expect(vault.readFrontmatter(vault.note(PATH))?.[DEFAULT_ATTACHMENTS_KEY]).toEqual([
			"[[WoT/85_Idées/doc.pdf]]",
		]);
	});

	test("keeps remote attachment URLs when preferLocalAttachments is false", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			attachments: [{ id: "a1", name: "doc.pdf", url: "https://trello.com/a1/doc.pdf", isUpload: true }],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncAttachments: true,
			downloadAttachments: true,
			preferLocalAttachments: false,
			fetchBinary: async () => new ArrayBuffer(8),
		});

		expect(vault.binarySize("WoT/85_Idées/doc.pdf")).toBe(8);
		expect(vault.readFrontmatter(vault.note(PATH))?.[DEFAULT_ATTACHMENTS_KEY]).toEqual([
			"https://trello.com/a1/doc.pdf",
		]);
	});

	test("falls back to remote URL when upload download fails", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			attachments: [{ id: "a1", name: "missing.pdf", url: "https://trello.com/a1/missing.pdf", isUpload: true }],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncAttachments: true,
			downloadAttachments: true,
			fetchBinary: async () => null,
		});

		expect(vault.readFrontmatter(vault.note(PATH))?.[DEFAULT_ATTACHMENTS_KEY]).toEqual([
			"https://trello.com/a1/missing.pdf",
		]);
		warnSpy.mockRestore();
	});

	test("deduplicates two same-named uploads on one card and links both distinct local files", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			attachments: [
				{ id: "a1", name: "image.png", url: "https://trello.com/a1/image.png", isUpload: true },
				{ id: "a2", name: "Image.png", url: "https://trello.com/a2/image.png", isUpload: true },
			],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncAttachments: true,
			downloadAttachments: true,
			fetchBinary: async () => new ArrayBuffer(5),
		});

		expect(vault.binarySize("WoT/85_Idées/image.png")).toBe(5);
		expect(vault.binarySize("WoT/85_Idées/Image (2).png")).toBe(5);
		expect(vault.readFrontmatter(vault.note(PATH))?.[DEFAULT_ATTACHMENTS_KEY]).toEqual([
			"WoT/85_Idées/image.png",
			"WoT/85_Idées/Image (2).png",
		]);
	});
});

describe("syncNoteWithCard — members (opt-in via syncMembers)", () => {
	test("writes assigned members as readable names, not raw ids", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/boards/board/members": [{ id: "u1", fullName: "Alice", username: "alice" }, { id: "u2", fullName: "Bob", username: "bob" }],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01", idMembers: ["u2", "u1"] });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncMembers: true });

		expect(vault.readFrontmatter(vault.note(PATH))?.trello_members).toEqual(["Bob", "Alice"]);
	});

	test("removes the members key once the card loses every member", async () => {
		const vault = new FakeVault({
			[PATH]: { content: '---\ntrello_board_card_id: "board;c1"\ntrello_members:\n  - "Alice"\n---\n\nsame', mtime: at("2026-01-01") },
		});
		const { transport } = routedTransport({ "/boards/board/members": [{ id: "u1", fullName: "Alice", username: "alice" }] });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01", idMembers: [] });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncMembers: true });

		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty("trello_members");
	});

	test("omits a member id no longer on the board instead of writing it raw", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/boards/board/members": [{ id: "u1", fullName: "Alice", username: "alice" }],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01", idMembers: ["u1", "gone"] });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncMembers: true });

		expect(vault.readFrontmatter(vault.note(PATH))?.trello_members).toEqual(["Alice"]);
	});

	test("logs the unresolved id instead of failing or writing it silently", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/boards/board/members": [{ id: "u1", fullName: "Alice", username: "alice" }],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01", idMembers: ["gone"] });
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

		try {
			await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncMembers: true });
			expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("gone"));
		} finally {
			warnSpy.mockRestore();
		}
	});

	test("makes zero requests when syncMembers is off", async () => {
		const { vault, client, requests } = setup("same", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01", idMembers: ["u1"] });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncMembers: false });

		expect(requests).toHaveLength(0);
		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty("trello_members");
	});

	test("reuses a pre-built member directory instead of fetching its own", async () => {
		const { vault, client, requests } = setup("same", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01", idMembers: ["u1"] });
		const directory = new Map([["u1", "Alice"]]);

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncMembers: true }, undefined, directory);

		expect(requests).toHaveLength(0);
		expect(vault.readFrontmatter(vault.note(PATH))?.trello_members).toEqual(["Alice"]);
	});
});

describe("syncNoteWithCard — custom fields (opt-in via syncCustomFields)", () => {
	test("writes every field type into a single object, keyed by the field's own label", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/boards/board/customFields": [
				{ id: "f1", name: "Notes", type: "text" },
				{ id: "f2", name: "Estimate", type: "number" },
				{
					id: "f3",
					name: "Priority",
					type: "list",
					options: [{ id: "opt-high", value: { text: "High" } }],
				},
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			customFieldItems: [
				{ idCustomField: "f1", value: { text: "some notes" } },
				{ idCustomField: "f2", value: { number: "8" } },
				{ idCustomField: "f3", idValue: "opt-high" },
			],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncCustomFields: true });

		expect(vault.readFrontmatter(vault.note(PATH))?.trello_custom_fields).toEqual({
			Notes: "some notes",
			Estimate: 8,
			Priority: "High",
		});
	});

	test("never creates an empty key when the board has no custom fields", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({ "/boards/board/customFields": [] });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncCustomFields: true });

		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty("trello_custom_fields");
		expect(requests.filter((r) => r.url.includes("/customFields"))).toHaveLength(1);
	});

	test("omits a list field whose option was removed from the board, without throwing", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/boards/board/customFields": [{ id: "f3", name: "Priority", type: "list", options: [] }],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			customFieldItems: [{ idCustomField: "f3", idValue: "opt-removed" }],
		});

		await expect(
			syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncCustomFields: true }),
		).resolves.toBeDefined();
		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty("trello_custom_fields");
	});

	test("makes zero requests when syncCustomFields is off", async () => {
		const { vault, client, requests } = setup("same", at("2026-01-01"));
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			customFieldItems: [{ idCustomField: "f1", value: { text: "x" } }],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncCustomFields: false });

		expect(requests).toHaveLength(0);
		expect(vault.readFrontmatter(vault.note(PATH))).not.toHaveProperty("trello_custom_fields");
	});

	test("reuses a pre-built definition directory instead of fetching its own", async () => {
		const { vault, client, requests } = setup("same", at("2026-01-01"));
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			customFieldItems: [{ idCustomField: "f1", value: { text: "x" } }],
		});
		const definitions = new Map([["f1", { id: "f1", name: "Notes", type: "text" as const }]]);

		await syncNoteWithCard(
			vault,
			client,
			vault.note(PATH),
			remote,
			{ ...options, syncCustomFields: true },
			undefined,
			undefined,
			definitions,
		);

		expect(requests).toHaveLength(0);
		expect(vault.readFrontmatter(vault.note(PATH))?.trello_custom_fields).toEqual({ Notes: "x" });
	});
});

describe("cancellation — no misleading console.warn", () => {
	test("aborting mid-flight during convergeAttachments logs nothing to the console", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const controller = new AbortController();
		const transport = async () => {
			// Simulates the abort happening mid-flight, inside the attachments network call itself.
			controller.abort();
			throw new DOMException("Aborted", "AbortError");
		};
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

		await syncNoteWithCard(
			vault,
			client,
			vault.note(PATH),
			remote,
			{ ...options, syncAttachments: true },
			undefined,
			undefined,
			undefined,
			controller.signal,
		);

		expect(warnSpy).not.toHaveBeenCalled();
		warnSpy.mockRestore();
	});

	test("aborting mid-flight during convergeChecklists logs nothing to the console", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const controller = new AbortController();
		const transport = async () => {
			controller.abort();
			throw new DOMException("Aborted", "AbortError");
		};
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

		await syncNoteWithCard(
			vault,
			client,
			vault.note(PATH),
			remote,
			{ ...options, syncChecklists: true },
			undefined,
			undefined,
			undefined,
			controller.signal,
		);

		expect(warnSpy).not.toHaveBeenCalled();
		warnSpy.mockRestore();
	});

	test("aborting mid-flight during convergeMembers logs nothing to the console", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const controller = new AbortController();
		const transport = async () => {
			controller.abort();
			throw new DOMException("Aborted", "AbortError");
		};
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01", idMembers: ["u1"] });
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

		await syncNoteWithCard(
			vault,
			client,
			vault.note(PATH),
			remote,
			{ ...options, syncMembers: true },
			undefined,
			undefined,
			undefined,
			controller.signal,
		);

		expect(warnSpy).not.toHaveBeenCalled();
		warnSpy.mockRestore();
	});

	test("aborting mid-flight during convergeCustomFields logs nothing to the console", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const controller = new AbortController();
		const transport = async () => {
			controller.abort();
			throw new DOMException("Aborted", "AbortError");
		};
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

		await syncNoteWithCard(
			vault,
			client,
			vault.note(PATH),
			remote,
			{ ...options, syncCustomFields: true },
			undefined,
			undefined,
			undefined,
			controller.signal,
		);

		expect(warnSpy).not.toHaveBeenCalled();
		warnSpy.mockRestore();
	});

	test("aborting mid-flight during convergeAttachmentDownloads logs nothing to the console", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const controller = new AbortController();
		const transport = async () => {
			controller.abort();
			throw new DOMException("Aborted", "AbortError");
		};
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

		await syncNoteWithCard(
			vault,
			client,
			vault.note(PATH),
			remote,
			{ ...options, downloadAttachments: true, fetchBinary: async () => new ArrayBuffer(1) },
			undefined,
			undefined,
			undefined,
			controller.signal,
		);

		expect(warnSpy).not.toHaveBeenCalled();
		warnSpy.mockRestore();
	});
});

describe("cancellation", () => {
	test("syncNoteWithCard makes no Trello request and does not touch the note when the signal is already aborted", async () => {
		const { vault, client, requests } = setup("old", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo v2", desc: "new text", dateLastActivity: "2026-02-01" });
		const controller = new AbortController();
		controller.abort();

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, options, undefined, undefined, undefined, controller.signal);

		expect(requests).toHaveLength(0);
		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "old");
		expect(vault.paths()).toEqual([PATH]);
	});

	test("syncNote does not even call getCard when the signal is already aborted", async () => {
		const { vault, client, requests } = setup("old", at("2026-01-01"));
		const controller = new AbortController();
		controller.abort();

		const result = await syncNote(vault, client, vault.note(PATH), options, controller.signal);

		expect(requests).toHaveLength(0);
		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "old");
		// "skip", not "unlinked": the command layer turns "unlinked" into a
		// "Not linked to a Trello card." warning, which a cancelled run has
		// established nothing about.
		expect(result.direction).toBe("skip");
		expect(result.reason).toBe("aborted");
	});

	test("a normal run with an un-aborted signal still makes every Trello request it would otherwise make", async () => {
		const { vault, client, requests } = setup("local text", at("2026-03-01"));
		const remote = card({ id: "c1", name: "Ancien titre", desc: "remote", dateLastActivity: "2026-01-01" });
		const controller = new AbortController();

		const result = await syncNoteWithCard(
			vault,
			client,
			vault.note(PATH),
			remote,
			options,
			undefined,
			undefined,
			undefined,
			controller.signal,
		);

		expect(result.direction).toBe("push");
		expect(requests[0]?.method).toBe("PUT");
		expect(requests[0]?.body).toContain("desc=local+text");
		expect(requests[0]?.body).toContain("name=Sagondo");
	});
});

describe("Trello write recording", () => {
	test("a card push records one trello-card action matching what was sent and the card's prior values", async () => {
		const { vault, client } = setup("local text", at("2026-03-01"));
		const remote = card({
			id: "c1",
			name: "Ancien titre",
			desc: "remote",
			dateLastActivity: "2026-01-01",
		});
		const actions: SyncAction[] = [];

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			onTrelloWrite: (action) => actions.push(action),
		});

		expect(result.direction).toBe("push");
		expect(actions).toHaveLength(1);
		const [action] = actions;
		expect(action?.kind).toBe("trello-card");
		if (action?.kind !== "trello-card") throw new Error("expected trello-card action");
		expect(action.path).toBe(PATH);
		expect(action.cardId).toBe("c1");
		expect(action.written).toEqual({ desc: "local text", name: "Sagondo" });
		expect(action.previous).toEqual({ desc: "remote", name: "Ancien titre" });
	});

	test("a merge-mode label push records a trello-card action carrying previous and written idLabels", async () => {
		const withLabels = FRONTMATTER.replace("---\n\n", `${LABELS_KEY}:\n  - "Idée"\n---\n\n`);
		const vault = new FakeVault({ [PATH]: { content: withLabels, mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/boards/board/labels": [
				{ id: "b1", name: "Bug", color: "red" },
				{ id: "i1", name: "Idée", color: "green" },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			labels: [{ id: "b1", name: "Bug", color: "red" }],
		});
		const actions: SyncAction[] = [];

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			onTrelloWrite: (action) => actions.push(action),
		});

		const labelAction = actions.find((a) => a.kind === "trello-card" && a.written.idLabels !== undefined);
		expect(labelAction).toBeDefined();
		if (labelAction?.kind !== "trello-card") throw new Error("expected trello-card action");
		expect(labelAction.path).toBe(PATH);
		expect(labelAction.cardId).toBe("c1");
		expect(labelAction.previous.idLabels).toEqual(["b1"]);
		expect(labelAction.written.idLabels).toEqual(["b1", "i1"]);
	});

	test("a checklist item flip records a trello-checkitem action with the right previous/written state", async () => {
		const withChecklist =
			FRONTMATTER + `same\n\n${DEFAULT_CHECKLIST_HEADING}\n### Prep\n- [x] Réserver`;
		const vault = new FakeVault({ [PATH]: { content: withChecklist, mtime: at("2026-03-01") } });
		const { transport } = routedTransport({
			"/cards/c1/checklists": [
				{ id: "cl1", name: "Prep", checkItems: [{ id: "i1", name: "Réserver", state: "incomplete" }] },
			],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01" });
		const actions: SyncAction[] = [];

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncChecklists: true,
			onTrelloWrite: (action) => actions.push(action),
		});

		const checkAction = actions.find((a) => a.kind === "trello-checkitem");
		expect(checkAction).toBeDefined();
		if (checkAction?.kind !== "trello-checkitem") throw new Error("expected trello-checkitem action");
		expect(checkAction.path).toBe(PATH);
		expect(checkAction.cardId).toBe("c1");
		expect(checkAction.checkItemId).toBe("i1");
		expect(checkAction.previousState).toBe("incomplete");
		expect(checkAction.writtenState).toBe("complete");
	});

	test("dry-run records nothing even though the sides diverge on every axis", async () => {
		const { vault, client } = setup("local text", at("2026-03-01"));
		const remote = card({ id: "c1", name: "Ancien titre", desc: "remote", dateLastActivity: "2026-01-01" });
		const actions: SyncAction[] = [];

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			dryRun: true,
			onTrelloWrite: (action) => actions.push(action),
		});

		expect(actions).toHaveLength(0);
	});

	test("omitting onTrelloWrite behaves exactly like today — no crash, same push result", async () => {
		const { vault, client, requests } = setup("local text", at("2026-03-01"));
		const remote = card({ id: "c1", name: "Ancien titre", desc: "remote", dateLastActivity: "2026-01-01" });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(result.direction).toBe("push");
		expect(requests[0]?.method).toBe("PUT");
	});
});

describe("embedded card details (fetchCardDetailsWithCards)", () => {
	const upload = { id: "a1", name: "spec.pdf", url: "https://example.com/spec.pdf", isUpload: true };

	test("uses attachments and checklists already on the card — no per-card request", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			attachments: [upload],
			checklists: [{ id: "cl1", name: "Prep", checkItems: [{ id: "i1", name: "Book", state: "complete" }] }],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			syncAttachments: true,
			syncChecklists: true,
			downloadAttachments: true,
			fetchBinary: async () => new ArrayBuffer(3),
		});

		expect(requests).toHaveLength(0);
		expect(vault.readFrontmatter(vault.note(PATH))?.[DEFAULT_ATTACHMENTS_KEY]).toEqual(["WoT/85_Idées/spec.pdf"]);
		expect(vault.contentOf(PATH)).toContain("- [x] Book");
		expect(vault.binarySize("WoT/85_Idées/spec.pdf")).toBe(3);
	});

	test("keeps Trello's own order for embedded checklists and items, by position", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "same",
			dateLastActivity: "2026-02-01",
			checklists: [
				{ id: "cl2", name: "Second", pos: 200, checkItems: [] },
				{
					id: "cl1",
					name: "First",
					pos: 100,
					checkItems: [
						{ id: "i2", name: "B", state: "incomplete", pos: 20 },
						{ id: "i1", name: "A", state: "incomplete", pos: 10 },
					],
				},
			],
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, syncChecklists: true });

		const content = vault.contentOf(PATH);
		expect(content.indexOf("### First")).toBeLessThan(content.indexOf("### Second"));
		expect(content.indexOf("- [ ] A")).toBeLessThan(content.indexOf("- [ ] B"));
	});

	test("syncNote fetches the card with its details in one request", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({
			"/cards/c1": card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-01-01", attachments: [], checklists: [] }),
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);

		await syncNote(vault, client, vault.note(PATH), { ...options, syncAttachments: true, syncChecklists: true });

		expect(requests).toHaveLength(1);
		expect(decodeURIComponent(requests[0]?.url ?? "")).toContain("checklists=all");
	});

	test("off: syncNote asks for no embedded details, and each feature pays its own request", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({
			"/cards/c1/attachments": [],
			"/cards/c1/checklists": [],
			"/cards/c1": card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-01-01" }),
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);

		await syncNote(vault, client, vault.note(PATH), {
			...options,
			syncAttachments: true,
			syncChecklists: true,
			fetchCardDetailsWithCards: false,
		});

		expect(requests[0]?.url).not.toContain("checklists=");
		expect(requests.filter((r) => r.url.includes("/cards/c1/attachments"))).toHaveLength(1);
		expect(requests.filter((r) => r.url.includes("/cards/c1/checklists"))).toHaveLength(1);
	});

	test("asks for no embedded details when every feature needing them is off", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({
			"/cards/c1": card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-01-01" }),
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);

		await syncNote(vault, client, vault.note(PATH), options);

		expect(requests[0]?.url).not.toContain("attachments=");
		expect(requests[0]?.url).not.toContain("checklists=");
	});
});

describe("note re-reads", () => {
	class CountingVault extends FakeVault {
		reads = 0;
		override async read(note: Parameters<FakeVault["read"]>[0]) {
			this.reads++;
			return super.read(note);
		}
	}

	test("reads the note once when no step writes anything", async () => {
		const vault = new CountingVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01", attachments: [], checklists: [] });

		const result = await syncNoteWithCard(
			vault,
			client,
			vault.note(PATH),
			remote,
			{ ...options, syncAttachments: true, syncChecklists: true, syncMembers: true, syncCustomFields: true },
			new Map(),
			new Map(),
			new Map(),
		);

		expect(result.direction).toBe("skip");
		expect(requests).toHaveLength(0);
		expect(vault.reads).toBe(1);
	});

	test("a pull after a frontmatter write keeps that write", async () => {
		const vault = new CountingVault({ [PATH]: { content: FRONTMATTER + "old", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "new",
			dateLastActivity: "2026-02-01",
			cover: { idAttachment: "a1", scaled: [{ url: "big.jpg", width: 800 }] },
		});

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, options);

		expect(result.direction).toBe("pull");
		expect(vault.readFrontmatter(vault.note(PATH))?.banner).toBe("big.jpg");
		expect(vault.contentOf(PATH)).toContain("new");
	});
});

describe("frontmatter key order — stable regardless of fetchCardDetailsWithCards", () => {
	const attachments = [{ id: "a1", name: "spec.pdf", url: "https://example.com/spec.pdf", isUpload: true }];
	const checklists = [
		{ id: "cl1", name: "Steps", checkItems: [{ id: "i1", name: "Step 1", state: "incomplete" as const }] },
	];
	const cover = { idAttachment: "a1", scaled: [{ url: "https://example.com/cover.png", width: 500 }] };

	function makeRemote(embedded: boolean) {
		return card({
			id: "c1",
			name: "Sagondo",
			desc: "new-body",
			dateLastActivity: "2026-02-01",
			due: "2026-10-01T12:00:00.000Z",
			idMembers: ["u1"],
			cover,
			attachments: embedded ? attachments : undefined,
			checklists: embedded ? checklists : undefined,
		});
	}

	class WriteCountingVault extends FakeVault {
		writes = 0;
		override async write(note: Parameters<FakeVault["write"]>[0], content: string) {
			this.writes++;
			return super.write(note, content);
		}
	}

	async function syncTwice(embedded: boolean): Promise<{ firstPass: string; secondWriteCount: number }> {
		const vault = new WriteCountingVault({ [PATH]: { content: FRONTMATTER + "old-body", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({
			"/cards/c1/attachments": attachments,
			"/cards/c1/checklists": checklists,
			"/boards/board/members": [{ id: "u1", fullName: "Alice", username: "alice" }],
		});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const syncOptions: NoteSyncOptions = { ...options, syncAttachments: true, syncChecklists: true, syncMembers: true };

		await syncNoteWithCard(vault, client, vault.note(PATH), makeRemote(embedded), syncOptions);
		const firstPass = vault.contentOf(PATH);

		const writesBefore = vault.writes;
		await syncNoteWithCard(vault, client, vault.note(PATH), makeRemote(embedded), syncOptions);
		const secondWriteCount = vault.writes - writesBefore;

		return { firstPass, secondWriteCount };
	}

	test("produces the exact same note text whether attachments/checklists ride the card or are fetched separately, and a second pass writes nothing more", async () => {
		const withEmbedded = await syncTwice(true);
		const withoutEmbedded = await syncTwice(false);

		expect(withEmbedded.firstPass).toBe(withoutEmbedded.firstPass);
		expect(withEmbedded.secondWriteCount).toBe(0);
		expect(withoutEmbedded.secondWriteCount).toBe(0);
	});

	test("toggling fetchCardDetailsWithCards between two syncs of the same note does not reorder unchanged keys", async () => {
		function makeSetup() {
			const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "old-body", mtime: at("2026-01-01") } });
			const { transport } = routedTransport({
				"/cards/c1/attachments": attachments,
				"/cards/c1/checklists": checklists,
				"/boards/board/members": [{ id: "u1", fullName: "Alice", username: "alice" }],
			});
			const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
			return { vault, client };
		}
		const syncOptions: NoteSyncOptions = { ...options, syncAttachments: true, syncChecklists: true, syncMembers: true };

		// Baseline: two syncs, both with the setting off.
		const baseline = makeSetup();
		await syncNoteWithCard(baseline.vault, baseline.client, baseline.vault.note(PATH), makeRemote(false), syncOptions);
		await syncNoteWithCard(baseline.vault, baseline.client, baseline.vault.note(PATH), makeRemote(false), syncOptions);
		const baselineContent = baseline.vault.contentOf(PATH);

		// Toggled: first sync with the setting on, second with it off — same final field values.
		const toggled = makeSetup();
		await syncNoteWithCard(toggled.vault, toggled.client, toggled.vault.note(PATH), makeRemote(true), syncOptions);
		await syncNoteWithCard(toggled.vault, toggled.client, toggled.vault.note(PATH), makeRemote(false), syncOptions);
		const toggledContent = toggled.vault.contentOf(PATH);

		expect(toggledContent).toBe(baselineContent);
	});
});

describe("granular sync switches (syncDescription, syncDue, syncLabels)", () => {
	test("syncDescription: false leaves note body intact on pull and does not push body to Trello", async () => {
		const { vault, client, requests } = setup("local body untouched", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "remote text from Trello", dateLastActivity: "2026-03-01" });

		// Forced pull with syncDescription: false
		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			force: "pull",
			syncDescription: false,
		});
		expect(vault.contentOf(PATH)).toContain("local body untouched");
		expect(vault.contentOf(PATH)).not.toContain("remote text from Trello");

		// Forced push with syncDescription: false and no title change -> 0 requests
		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			force: "push",
			syncDescription: false,
		});
		expect(requests).toHaveLength(0);

		// If title changed too, title is pushed but desc is excluded
		const noteWithNewTitle = await vault.rename(vault.note(PATH), "WoT/NewTitle.md");
		await syncNoteWithCard(vault, client, noteWithNewTitle, remote, {
			...options,
			force: "push",
			syncDescription: false,
		});
		expect(requests).toHaveLength(1);
		expect(requests[0]?.body).toContain("name=NewTitle");
		expect(requests[0]?.body).not.toContain("desc=");
	});

	test("syncDue: false leaves note due date frontmatter intact on pull and does not push due to Trello", async () => {
		const { vault, client, requests } = setup("body", at("2026-01-01"));
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "body",
			due: "2026-12-31T12:00:00.000Z",
			dateLastActivity: "2026-03-01",
		});

		// Pull with syncDue: false
		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			force: "pull",
			syncDue: false,
		});
		expect(vault.readFrontmatter(vault.note(PATH))?.trello_due).toBeUndefined();

		// Push with local due set and syncDue: false (no other fields changed -> 0 requests)
		await vault.writeFrontmatter(vault.note(PATH), (fm) => {
			fm.trello_due = "2026-05-01";
		});
		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			force: "push",
			syncDue: false,
		});
		expect(requests).toHaveLength(0);

		// If title also changed, title is pushed but due is excluded
		const noteWithNewTitle = await vault.rename(vault.note(PATH), "WoT/DueTitle.md");
		await syncNoteWithCard(vault, client, noteWithNewTitle, remote, {
			...options,
			force: "push",
			syncDue: false,
		});
		expect(requests).toHaveLength(1);
		expect(requests[0]?.body).toContain("name=DueTitle");
		expect(requests[0]?.body).not.toContain("due=");
	});

	test("syncLabels: false does not merge or overwrite labels on pull or push", async () => {
		const { vault, client, requests } = setup("body", at("2026-01-01"));
		const remote = card({
			id: "c1",
			name: "Sagondo",
			desc: "body",
			labels: [{ id: "l1", name: "TrelloLabel", color: "blue" }],
			dateLastActivity: "2026-03-01",
		});

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, {
			...options,
			force: "pull",
			labelsSyncMode: "merge",
			syncLabels: false,
		});
		expect(vault.readFrontmatter(vault.note(PATH))?.trello_labels).toBeUndefined();
		expect(requests).toHaveLength(0);
	});
});

describe("syncNoteWithCard with a guard (operations running at the same time)", () => {
	test("two operations on the same card take turns; the second finds the note already renamed and skips it", async () => {
		const { vault, client } = setup("same", at("2026-01-01"));
		const guard = new OperationGuard();
		const remote = card({ id: "c1", name: "Sagondo v2", desc: "same", dateLastActivity: "2026-02-01" });
		const guarded = { ...options, guard };
		const handle = vault.note(PATH);

		const [first, second] = await Promise.all([
			syncNoteWithCard(vault, client, handle, remote, guarded),
			syncNoteWithCard(vault, client, handle, remote, guarded),
		]);

		expect(first.renamed).toBe(true);
		expect(second.direction).toBe("skip");
		expect(second.reason).toBe("changed by another operation");
		expect(vault.paths().filter((p) => p.startsWith("WoT/85_Idées/Sagondo"))).toEqual(["WoT/85_Idées/Sagondo v2.md"]);
	});
});

describe("syncNote — the card is archived or deleted", () => {
	const fate = {
		cardFate: { onCardMoved: "move-note", onCardArchived: "unlink", onCardDeleted: "unlink", archiveFolder: "Archive" },
		trelloPropertyKeys: ["trello_board_card_id", "trello_due"],
	} as const;

	test("an archived card: the Trello properties are removed instead of syncing", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "corps", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({ "/cards/c1": card({ id: "c1", closed: true }) });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport, { maxRetries: 0 });

		const result = await syncNote(vault, client, vault.note(PATH), { ...options, ...fate });

		expect(result.direction).toBe("unlinked");
		expect(result.reason).toContain("Card archived");
		expect(vault.getCardRef(vault.note(PATH))).toBeNull();
		expect(vault.contentOf(PATH)).toContain("corps");
	});

	test("a deleted card (404) goes through the deleted rule", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "corps", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport, { maxRetries: 0 });

		const result = await syncNote(vault, client, vault.note(PATH), { ...options, ...fate, cardFate: { ...fate.cardFate, onCardDeleted: "keep" } });

		expect(result.direction).toBe("unlinked");
		expect(result.reason).toContain("Card deleted");
		expect(vault.getCardRef(vault.note(PATH))?.cardId).toBe("c1");
	});

	test("archive-folder moves the note and returns its new handle", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "corps", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({ "/cards/c1": card({ id: "c1", closed: true }) });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport, { maxRetries: 0 });

		const result = await syncNote(vault, client, vault.note(PATH), {
			...options,
			...fate,
			cardFate: { ...fate.cardFate, onCardArchived: "archive-folder" },
		});

		expect(result.note.path).toBe("Archive/Sagondo.md");
		expect(vault.paths()).toEqual(["Archive/Sagondo.md"]);
	});

	test("dry-run reports without writing", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "corps", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({ "/cards/c1": card({ id: "c1", closed: true }) });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport, { maxRetries: 0 });

		await syncNote(vault, client, vault.note(PATH), { ...options, ...fate, dryRun: true });

		expect(vault.contentOf(PATH)).toBe(FRONTMATTER + "corps");
	});

	test("the pair's sync base is dropped with the link, but not in a dry run", async () => {
		const run = async (dryRun: boolean) => {
			const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "corps", mtime: at("2026-01-01") } });
			const { transport } = routedTransport({ "/cards/c1": card({ id: "c1", closed: true }) });
			const client = new TrelloClient({ apiKey: "k", token: "t" }, transport, { maxRetries: 0 });
			const drop = vi.fn();
			await syncNote(vault, client, vault.note(PATH), { ...options, ...fate, dryRun, syncBase: { get: () => undefined, set: () => {}, drop } });
			return drop;
		};
		expect(await run(false)).toHaveBeenCalledWith("c1");
		expect(await run(true)).not.toHaveBeenCalled();
	});

	test("without rules an archived card keeps syncing like any other", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "old", mtime: at("2026-01-01") } });
		const { transport } = routedTransport({ "/cards/c1": card({ id: "c1", name: "Sagondo", desc: "new", closed: true, dateLastActivity: "2026-02-01" }) });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport, { maxRetries: 0 });

		const result = await syncNote(vault, client, vault.note(PATH), options);

		expect(result.direction).toBe("pull");
	});
});

describe("syncNoteWithCard — labels to properties", () => {
	const npc = { labelId: "L1", labelName: "NPC", labelColor: "green", key: "kind", values: ["npc"] };
	const lp = (direction: "both" | "to-note" | "to-trello" = "both") => ({
		labelProperties: { direction, removeValues: true, mappings: [npc] },
		syncLabels: false,
	});
	const npcLabel = { id: "L1", name: "NPC", color: "green" };

	test("pull: a label added on Trello writes its property", async () => {
		const { vault, client, requests } = setup("same", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01", labels: [npcLabel] });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, ...lp() });

		expect(vault.readFrontmatter(vault.note(PATH))?.kind).toBe("npc");
		expect(requests.filter((r) => r.method !== "GET")).toEqual([]);
	});

	test("push: a property added in the note puts the label on the card", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER.replace("---\n\n", "kind: npc\n---\n\n") + "same", mtime: at("2026-03-01") } });
		const { transport, requests } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-01-01", labels: [] });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, ...lp() });

		const put = requests.find((r) => r.method === "PUT");
		expect(decodeURIComponent(put?.url ?? "") + String(put?.body)).toContain("L1");
	});

	test("a forced push propagates a removal even when nothing else differs", async () => {
		// The note dropped its mapped value while title, body and due date stayed identical: the decision
		// is "skip". The removal used to be ignored there, and the value was written back from the card.
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER + "same", mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-01-01", labels: [npcLabel] });

		const result = await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, ...lp(), force: "push" });

		expect(result.direction).toBe("skip");
		const put = requests.find((r) => r.method === "PUT");
		expect(decodeURIComponent(put?.url ?? "") + String(put?.body)).not.toContain("L1");
		expect(vault.readFrontmatter(vault.note(PATH))?.kind).toBeUndefined();
	});

	test("to-note: nothing is ever sent to Trello", async () => {
		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER.replace("---\n\n", "kind: npc\n---\n\n") + "same", mtime: at("2026-03-01") } });
		const { transport, requests } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-01-01", labels: [] });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, ...lp("to-note") });

		expect(requests.filter((r) => r.method !== "GET")).toEqual([]);
	});

	test("the rules belong to the default board: a card of another board neither writes a property nor gets a label", async () => {
		const onDefault = { ...options, ...lp(), labelProperties: { ...lp().labelProperties, boardId: "board" } };
		const pull = setup("same", at("2026-01-01"));
		const foreign = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01", idBoard: "board2", labels: [npcLabel] });
		await syncNoteWithCard(pull.vault, pull.client, pull.vault.note(PATH), foreign, onDefault);
		expect(pull.vault.readFrontmatter(pull.vault.note(PATH))?.kind).toBeUndefined();

		const vault = new FakeVault({ [PATH]: { content: FRONTMATTER.replace("---\n\n", "kind: npc\n---\n\n") + "same", mtime: at("2026-03-01") } });
		const { transport, requests } = routedTransport({});
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-01-01", idBoard: "board2", labels: [] });
		await syncNoteWithCard(vault, client, vault.note(PATH), remote, onDefault);
		const put = requests.find((r) => r.method === "PUT");
		expect(decodeURIComponent(put?.url ?? "") + String(put?.body)).not.toContain("L1");
	});

	test("dry-run writes nothing", async () => {
		const { vault, client, requests } = setup("same", at("2026-01-01"));
		const remote = card({ id: "c1", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01", labels: [npcLabel] });

		await syncNoteWithCard(vault, client, vault.note(PATH), remote, { ...options, ...lp(), dryRun: true });

		expect(vault.readFrontmatter(vault.note(PATH))?.kind).toBeUndefined();
		expect(requests).toEqual([]);
	});
});

describe("a card moved to another board (labels do not flap)", () => {
	test("a note label the target board does not have is neither pushed nor lost, and a second pass writes nothing", async () => {
		const vault = new FakeVault({ [PATH]: { content: '---\ntrello_board_card_id: "board;c1"\ntrello_labels:\n  - Hot\n---\n\nsame', mtime: at("2026-01-01") } });
		const { transport, requests } = routedTransport({ "/boards/board2/labels": [{ id: "other", name: "Cold", color: "blue" }] });
		const client = new TrelloClient({ apiKey: "k", token: "t" }, transport);
		const moved = card({ id: "c1", idBoard: "board2", name: "Sagondo", desc: "same", dateLastActivity: "2026-02-01", labels: [] });

		for (let pass = 0; pass < 2; pass++) {
			await syncNoteWithCard(vault, client, vault.note(PATH), moved, { ...options, syncLabels: true, labelsSyncMode: "merge" });
		}

		expect(requests.filter((r) => r.method !== "GET")).toEqual([]);
		expect(vault.contentOf(PATH)).toContain("Hot");
	});
});
