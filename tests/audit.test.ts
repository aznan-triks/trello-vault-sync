import { describe, expect, test } from "vitest";
import { auditLinks } from "../src/features/auditLinks";
import { auditLocations } from "../src/features/auditLocations";
import { FakeVault, card, clientFor } from "./fakes";

const linked = (cardId: string) => `---\ntrello_board_card_id: "board;${cardId}"\n---\n\nbody`;

const REPORT = "WoT/00_Metatrois/Synchro.md";

describe("auditLinks", () => {
	test("classifies cards without notes, broken links and unlinked notes", async () => {
		const vault = new FakeVault({
			[REPORT]: { content: "" },
			"WoT/lié.md": { content: linked("c1") },
			"WoT/fantôme.md": { content: linked("disparue") },
			"WoT/libre.md": { content: "rien" },
		});
		const { client } = clientFor([
			card({ id: "c1", name: "Lié", idList: "l1" }),
			card({ id: "c2", name: "Orpheline", idList: "l1" }),
		]);

		const result = await auditLinks(vault, client, {
			scope: "WoT",
			boardId: "board",
			reportPath: REPORT,
			timestamp: "27/08/2026 20:00",
		});

		expect(result.orphanCards).toBe(1);
		expect(result.phantomNotes).toBe(1);
		// The report note itself has no card id either.
		expect(result.unlinkedNotes).toBe(2);
	});

	test("writes the report into the configured note", async () => {
		const vault = new FakeVault({ [REPORT]: { content: "My notes" } });
		const { client } = clientFor([card({ id: "c2", name: "Orpheline", idList: "l1" })]);

		await auditLinks(vault, client, {
			scope: "WoT",
			boardId: "board",
			reportPath: REPORT,
			timestamp: "t",
		});

		expect(vault.contentOf(REPORT)).toContain("My notes");
		expect(vault.contentOf(REPORT)).toContain("Orpheline");
	});

	test("keeps the boxes the user had ticked in the previous report", async () => {
		const previous =
			"# 📊 Trello Link Report\n> old\n\n- [x] [Orpheline](https://trello.com/c/c2)\n";
		const vault = new FakeVault({ [REPORT]: { content: previous } });
		const { client } = clientFor([card({ id: "c2", name: "Orpheline", idList: "l1" })]);

		await auditLinks(vault, client, {
			scope: "WoT",
			boardId: "board",
			reportPath: REPORT,
			timestamp: "t",
		});

		expect(vault.contentOf(REPORT)).toContain("- [x] [Orpheline](https://trello.com/c/c2)");
	});

	test("ignores an archived card when listing orphans", async () => {
		const vault = new FakeVault({ [REPORT]: { content: "" } });
		const { client } = clientFor([card({ id: "c2", name: "Archivée", idList: "l1", closed: true })]);

		const result = await auditLinks(vault, client, {
			scope: "WoT",
			boardId: "board",
			reportPath: REPORT,
			timestamp: "t",
		});

		expect(result.orphanCards).toBe(0);
	});

	test("does not count a linked note under an excluded folder", async () => {
		const vault = new FakeVault({
			[REPORT]: { content: "" },
			"WoT/lié.md": { content: linked("c1") },
			"WoT/Archive/ancien.md": { content: linked("c2") },
		});
		const { client } = clientFor([
			card({ id: "c1", name: "Lié", idList: "l1" }),
			card({ id: "c2", name: "Ancien", idList: "l1" }),
		]);

		const result = await auditLinks(vault, client, {
			scope: "WoT",
			boardId: "board",
			reportPath: REPORT,
			timestamp: "t",
			excludedFolders: ["WoT/Archive"],
		});

		expect(result.orphanCards).toBe(1);
		expect(result.unlinkedNotes).toBe(1);
	});

	test("fails clearly when the report note does not exist", async () => {
		const vault = new FakeVault();
		const { client } = clientFor([]);

		await expect(
			auditLinks(vault, client, {
				scope: "WoT",
				boardId: "board",
				reportPath: "absent.md",
				timestamp: "t",
			}),
		).rejects.toThrow(/absent\.md/);
	});

	test("creates the report note automatically when autoCreateReportNote is enabled", async () => {
		const vault = new FakeVault();
		const { client } = clientFor([]);

		await auditLinks(vault, client, {
			scope: "WoT",
			boardId: "board",
			reportPath: "WoT/00_Metatrois/New.md",
			timestamp: "t",
			autoCreateReportNote: true,
		});

		expect(vault.contentOf("WoT/00_Metatrois/New.md")).toContain("Trello Link Report");
	});

	describe("creation scopes", () => {
		const setup = () => {
			const vault = new FakeVault({
				[REPORT]: { content: "" },
				"WoT/Mapped/free.md": { content: "rien" },
				"WoT/Other/free.md": { content: "rien" },
				"WoT/Mapped/ghost.md": { content: linked("gone") },
			});
			const { client } = clientFor(
				[card({ id: "c1", name: "In mapped", idList: "l1" }), card({ id: "c2", name: "Elsewhere", idList: "l2" })],
				[
					{ id: "l1", name: "Mapped" },
					{ id: "l2", name: "Other" },
				],
			);
			return { vault, client };
		};
		const options = { scope: "WoT", boardId: "board", reportPath: REPORT, timestamp: "t" };
		const mappings = [{ listId: "l1", folder: "WoT/Mapped" }];

		test("counts every orphan and unlinked note when no scope is passed", async () => {
			const { vault, client } = setup();
			const result = await auditLinks(vault, client, options);
			expect([result.orphanCards, result.phantomNotes, result.unlinkedNotes]).toEqual([2, 1, 3]);
			expect(result.markdown).not.toContain("filtered by the detection scopes");
		});

		test("applies the orphan card and phantom note scopes the pickers use", async () => {
			const { vault, client } = setup();
			const result = await auditLinks(vault, client, {
				...options,
				creationScopes: { mappings, orphanCardScope: "mapped-lists-only", phantomNoteScope: "mapped-folders-only" },
			});
			expect([result.orphanCards, result.phantomNotes, result.unlinkedNotes]).toEqual([1, 1, 1]);
			expect(result.markdown).toContain("In mapped");
			expect(result.markdown).not.toContain("Elsewhere");
			expect(result.markdown).toContain("[[WoT/Mapped/free.md|free]]");
			expect(result.markdown).not.toContain("[[WoT/Other/free.md|free]]");
			expect(result.markdown).toContain("filtered by the detection scopes");
		});

		test("phantom-only scope empties the unlinked section but keeps broken links", async () => {
			const { vault, client } = setup();
			const result = await auditLinks(vault, client, {
				...options,
				creationScopes: { mappings, orphanCardScope: "all", phantomNoteScope: "phantom-only" },
			});
			expect([result.orphanCards, result.phantomNotes, result.unlinkedNotes]).toEqual([2, 1, 0]);
		});

		test("mapped-folders-only scope includes unlinked notes nested inside subfolders of a mapped folder", async () => {
			const vault = new FakeVault({
				[REPORT]: { content: "" },
				"WoT/Mapped/Sub/Nested.md": { content: "body" },
				"WoT/Mapped_Extra/Sibling.md": { content: "body" },
			});
			const { client } = clientFor([], [{ id: "l1", name: "Mapped" }]);
			const result = await auditLinks(vault, client, {
				...options,
				creationScopes: { mappings, orphanCardScope: "mapped-lists-only", phantomNoteScope: "mapped-folders-only" },
			});
			expect(result.unlinkedNotes).toBe(1);
			expect(result.markdown).toContain("[[WoT/Mapped/Sub/Nested.md|Nested]]");
			expect(result.markdown).not.toContain("Sibling");
		});

		test("excludes separator cards from orphan cards when separatorLabelName is set and excludeSeparatorCards is enabled", async () => {
			const vault = new FakeVault({ [REPORT]: { content: "" } });
			const { client } = clientFor(
				[
					card({ id: "sep1", name: "Section Header", idList: "l1", labels: [{ id: "lbl", name: "Separator", color: "purple" }] }),
					card({ id: "c1", name: "Real Orphan", idList: "l1" }),
				],
				[{ id: "l1", name: "Mapped" }],
			);
			const excluded = await auditLinks(vault, client, {
				...options,
				separatorLabelName: "Separator",
			});
			expect(excluded.orphanCards).toBe(1);
			expect(excluded.markdown).toContain("Real Orphan");
			expect(excluded.markdown).not.toContain("Section Header");

			const included = await auditLinks(vault, client, {
				...options,
				separatorLabelName: "Separator",
				excludeSeparatorCards: false,
			});
			expect(included.orphanCards).toBe(2);
			expect(included.markdown).toContain("Section Header");
		});
	});
});

describe("auditLocations", () => {
	test("tabulates where each linked card's note actually lives", async () => {
		const vault = new FakeVault({
			[REPORT]: { content: "" },
			"WoT/85_Idées/Sagondo.md": { content: linked("c1") },
		});
		const { client } = clientFor([card({ id: "c1", name: "Sagondo", idList: "l1" })]);

		const result = await auditLocations(vault, client, {
			scope: "WoT",
			boardId: "board",
			reportPath: REPORT,
			timestamp: "t",
		});

		expect(result.rows).toBe(1);
		expect(vault.contentOf(REPORT)).toContain("| Sagondo | 📂 WoT/85_Idées |");
	});

	test("produces a row for a note even if its folder name does not match its list name", async () => {
		const vault = new FakeVault({
			[REPORT]: { content: "" },
			"WoT/90_Fins/Sagondo.md": { content: linked("c1") },
		});
		const { client } = clientFor([card({ id: "c1", name: "Sagondo", idList: "l1" })]);
		const reporter = {
			log: () => {},
			setTotal: () => {},
			step: () => {},
			count: () => {},
			finish: () => {},
		};

		const result = await auditLocations(vault, client, {
			scope: "WoT",
			boardId: "board",
			reportPath: REPORT,
			timestamp: "t",
		}, reporter);

		expect(result.rows).toBe(1);
		expect(vault.contentOf(REPORT)).toContain("| Sagondo | 📂 WoT/90_Fins |");
	});

	test("does not emit warn logs for location mismatches", async () => {
		const vault = new FakeVault({
			[REPORT]: { content: "" },
			"WoT/90_Fins/Sagondo.md": { content: linked("c1") },
		});
		const { client } = clientFor([card({ id: "c1", name: "Sagondo", idList: "l1" })]);
		const warnLogs: string[] = [];
		const reporter = {
			log: (level: string, message: string) => {
				if (level === "warn") warnLogs.push(message);
			},
			setTotal: () => {},
			step: () => {},
			count: () => {},
			finish: () => {},
		};

		await auditLocations(vault, client, {
			scope: "WoT",
			boardId: "board",
			reportPath: REPORT,
			timestamp: "t",
		}, reporter);

		expect(warnLogs).toHaveLength(0);
	});

	test("does not expose a misplaced field on the result", async () => {
		const vault = new FakeVault({
			[REPORT]: { content: "" },
			"WoT/85_Idées/Sagondo.md": { content: linked("c1") },
		});
		const { client } = clientFor([card({ id: "c1", name: "Sagondo", idList: "l1" })]);

		const result = await auditLocations(vault, client, {
			scope: "WoT",
			boardId: "board",
			reportPath: REPORT,
			timestamp: "t",
		});

		expect(result).not.toHaveProperty("misplaced");
	});

	test("skips a linked note under an excluded folder", async () => {
		const vault = new FakeVault({
			[REPORT]: { content: "" },
			"WoT/85_Idées/Sagondo.md": { content: linked("c1") },
			"WoT/Archive/Vieux.md": { content: linked("c2") },
		});
		const { client } = clientFor([
			card({ id: "c1", name: "Sagondo", idList: "l1" }),
			card({ id: "c2", name: "Vieux", idList: "l1" }),
		]);

		const result = await auditLocations(vault, client, {
			scope: "WoT",
			boardId: "board",
			reportPath: REPORT,
			timestamp: "t",
			excludedFolders: ["WoT/Archive"],
		});

		expect(result.rows).toBe(1);
	});
});

describe("auditLinks — configuration", () => {
	test("says the report note is not configured rather than naming an empty path", async () => {
		const vault = new FakeVault();
		const { client } = clientFor([]);

		await expect(
			auditLinks(vault, client, { scope: "", boardId: "board", reportPath: "", timestamp: "t" }),
		).rejects.toThrow(/not configured/i);
	});
});

describe("cancellation", () => {
	const options = { scope: "WoT", boardId: "board", reportPath: REPORT, timestamp: "t" };

	test("auditLinks stops classifying notes once the signal is aborted", async () => {
		const vault = new FakeVault({ [REPORT]: { content: "" }, "WoT/a.md": { content: "rien" } });
		const { client } = clientFor([card({ id: "c1", name: "A", idList: "l1" })]);
		const controller = new AbortController();
		controller.abort();

		const result = await auditLinks(vault, client, options, undefined, controller.signal);

		expect(result.unlinkedNotes).toBe(0);
		expect(result.orphanCards).toBe(1); // board-side classification is unaffected, only the note scan is skipped
	});

	test("auditLocations stops comparing folders once the signal is aborted", async () => {
		const vault = new FakeVault({
			[REPORT]: { content: "" },
			"WoT/90_Fins/Sagondo.md": { content: linked("c1") },
		});
		const { client } = clientFor([card({ id: "c1", name: "Sagondo", idList: "l1" })]);
		const controller = new AbortController();
		controller.abort();

		const result = await auditLocations(vault, client, options, undefined, controller.signal);

		expect(result.rows).toBe(0);
	});
});
