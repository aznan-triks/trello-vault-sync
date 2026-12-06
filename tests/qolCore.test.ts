import { describe, expect, test } from "vitest";
import { buildLinkReport } from "../src/core/auditReport";
import { checkReportKeys, matchReportOrphansAndNotes } from "../src/core/auditReportSelection";
import { duePresetInputValue, normalizeCardViewSettings } from "../src/core/cardViewModel";
import { filterJournalEntries, formatJournalForCopy, matchesJournalFilter, type JournalEntry } from "../src/core/journal";
import { findMisplacedNotes, isFolderAligned } from "../src/core/locationPlan";
import { parseSettingsImport, serializeSettingsExport } from "../src/core/settingsTransfer";
import { actionMatchesFolder, folderOfPath, foldersInRun, type SyncAction, type SyncRun } from "../src/core/syncHistory";
import { DEFAULT_SETTINGS, normalizeSettings } from "../src/settings/types";

describe("checkReportKeys", () => {
	const report = buildLinkReport({
		scope: "",
		timestamp: "t",
		listNames: new Map([["l1", "To do"]]),
		orphanCards: [
			{ id: "c1", name: "Alpha", url: "https://trello.com/c/c1", idList: "l1" },
			{ id: "c2", name: "Beta", url: "https://trello.com/c/c2", idList: "l1" },
		],
		phantomNotes: [],
		unlinkedNotes: [
			{ path: "Ideas/One.md", basename: "One", folder: "Ideas", cardId: null },
			{ path: "Ideas/Two.md", basename: "Two", folder: "Ideas", cardId: null },
		],
		checked: new Set(),
	});

	test("ticks matching unchecked card URLs and note paths while leaving others untouched", () => {
		const res = checkReportKeys(report, new Set(["https://trello.com/c/c1", "Ideas/One.md"]));
		expect(res.checkedCount).toBe(2);
		expect(res.markdown).toContain("- [x] [Alpha](https://trello.com/c/c1)");
		expect(res.markdown).toContain("- [ ] [Beta](https://trello.com/c/c2)");
		expect(res.markdown).toContain("- [x] [[Ideas/One.md|One]]");
		expect(res.markdown).toContain("- [ ] [[Ideas/Two.md|Two]]");
	});

	test("never ticks content outside the link report heading section", () => {
		const doc = `Intro\n- [ ] [[Ideas/One.md|One]]\n\n${report}\n# Other Section\n- [ ] [[Ideas/Two.md|Two]]\n`;
		const res = checkReportKeys(doc, new Set(["Ideas/One.md", "Ideas/Two.md"]));
		expect(res.checkedCount).toBe(2);
		expect(res.markdown.startsWith("Intro\n- [ ] [[Ideas/One.md|One]]")).toBe(true);
		expect(res.markdown.endsWith("# Other Section\n- [ ] [[Ideas/Two.md|Two]]\n")).toBe(true);
	});
});

describe("matchReportOrphansAndNotes", () => {
	test("pairs highest-scoring cards and notes one-to-one without reusing either side", () => {
		const cards = [
			{ id: "c1", name: "Sagondo" },
			{ id: "c2", name: "Sagondo Capital" },
			{ id: "c3", name: "Unrelated" },
		];
		const notes = [
			{ path: "a.md", basename: "Sagondo" },
			{ path: "b.md", basename: "Sagondo Capital (draft)" },
		];

		const pairs = matchReportOrphansAndNotes(
			cards,
			notes,
			(c) => c.name,
			(n) => n.basename,
			0.5,
		);

		expect(pairs).toHaveLength(2);
		expect(pairs[0]?.card.id).toBe("c1");
		expect(pairs[0]?.note.path).toBe("a.md");
		expect(pairs[0]?.score).toBe(1);
		expect(pairs[1]?.card.id).toBe("c2");
		expect(pairs[1]?.note.path).toBe("b.md");
	});
});

describe("locationPlan", () => {
	test("isFolderAligned respects allowSubfolders", () => {
		expect(isFolderAligned("Projects", "Projects", false)).toBe(true);
		expect(isFolderAligned("Projects/Sub", "Projects", false)).toBe(false);
		expect(isFolderAligned("Projects/Sub", "Projects", true)).toBe(true);
		expect(isFolderAligned("Projects2", "Projects", true)).toBe(false);
	});

	test("findMisplacedNotes ignores archived cards, unmapped lists, and well-placed notes", () => {
		const cardsById = new Map([
			["c1", { id: "c1", idBoard: "b1", idList: "l1", name: "One", closed: false }],
			["c2", { id: "c2", idBoard: "b1", idList: "l1", name: "Sub", closed: false }],
			["c3", { id: "c3", idBoard: "b1", idList: "l1", name: "Archived", closed: true }],
			["c4", { id: "c4", idBoard: "b1", idList: "unmapped", name: "Free", closed: false }],
		]);
		const mapped = new Map([["l1", "Mapped"]]);
		const listNames = new Map([["l1", "Doing"]]);
		const notes = [
			{ note: { path: "Other/One.md", basename: "One", folder: "Other" }, cardId: "c1" },
			{ note: { path: "Mapped/Nested/Sub.md", basename: "Sub", folder: "Mapped/Nested" }, cardId: "c2" },
			{ note: { path: "Other/Archived.md", basename: "Archived", folder: "Other" }, cardId: "c3" },
			{ note: { path: "Other/Free.md", basename: "Free", folder: "Other" }, cardId: "c4" },
		];

		const withSub = findMisplacedNotes({
			notes,
			cardsById,
			mappedFolderByListId: mapped,
			listNames,
			allowSubfolders: true,
		});
		expect(withSub.map((m) => m.cardId)).toEqual(["c1"]);

		const strict = findMisplacedNotes({
			notes,
			cardsById,
			mappedFolderByListId: mapped,
			listNames,
			allowSubfolders: false,
		});
		expect(strict.map((m) => m.cardId)).toEqual(["c1", "c2"]);
	});
});

describe("syncHistory folder helpers", () => {
	test("extracts folders and matches actions including nested paths and renames", () => {
		const actions: SyncAction[] = [
			{ kind: "body", path: "Projects/A.md", fingerprint: "1", previousContent: "" },
			{ kind: "body", path: "Projects/Sub/B.md", fingerprint: "2", previousContent: "" },
			{ kind: "rename", path: "Archive/C.md", previousPath: "Projects/C.md", fingerprint: "3" },
			{ kind: "create", path: "Root.md", fingerprint: "4" },
		];
		const run: SyncRun = { timestamp: "t", scope: "", actions };

		expect(folderOfPath("Projects/A.md")).toBe("Projects");
		expect(folderOfPath("Root.md")).toBe("");
		expect(actions.filter((a) => actionMatchesFolder(a, "Projects"))).toHaveLength(3);
		expect(actions.filter((a) => actionMatchesFolder(a, "Archive"))).toHaveLength(1);
		expect(foldersInRun(run)).toEqual([
			{ folder: "", count: 1 },
			{ folder: "Archive", count: 1 },
			{ folder: "Projects", count: 2 },
			{ folder: "Projects/Sub", count: 1 },
		]);
	});
});

describe("journal filters & copy formatter", () => {
	const entries: JournalEntry[] = [
		{ level: "info", message: "Started" },
		{ level: "pull", message: "Note A" },
		{ level: "warn", message: "Conflict: Note B" },
		{ level: "error", message: "Network down", source: "Vault sync" },
	];

	test("filters by issues and writes cleanly", () => {
		expect(matchesJournalFilter("warn", "issues")).toBe(true);
		expect(matchesJournalFilter("pull", "issues")).toBe(false);
		expect(filterJournalEntries(entries, "issues")).toHaveLength(2);
		expect(filterJournalEntries(entries, "writes")).toHaveLength(1);
		expect(filterJournalEntries(entries, "all")).toHaveLength(4);
	});

	test("formats newest-first plain text for clipboard copy", () => {
		const text = formatJournalForCopy(entries);
		const lines = text.split("\n");
		expect(lines[0]).toBe("[ERROR] [Vault sync] Network down");
		expect(lines[3]).toBe("[INFO] Started");
	});
});

describe("cardViewModel quick due presets", () => {
	test("computes today, tomorrow, and +1 week at configured hour and normalizes quickDueHour", () => {
		const now = new Date(2026, 11, 6, 10, 15, 0); // Dec 6 2026 local
		expect(duePresetInputValue("today", now, 18)).toBe("2026-12-06T18:00");
		expect(duePresetInputValue("tomorrow", now, 9)).toBe("2026-12-07T09:00");
		expect(duePresetInputValue("next-week", now, 14)).toBe("2026-12-13T14:00");
		expect(normalizeCardViewSettings({ quickDueHour: 29 }).quickDueHour).toBe(23);
		expect(normalizeCardViewSettings({ quickDueHour: -4 }).quickDueHour).toBe(0);
	});
});

describe("settingsTransfer export/import", () => {
	const current = {
		...DEFAULT_SETTINGS,
		apiKey: "secret-key",
		token: "secret-token",
		boardId: "board-1",
		marginSeconds: 45,
		auditChangesCursor: "cursor-keep",
	};

	test("strips credentials and transient cursors by default on export, and preserves current credentials on import", () => {
		const exported = serializeSettingsExport(current, {
			includeCredentials: false,
			exportedAt: "2026-12-06T00:00:00.000Z",
		});
		expect(exported).not.toContain("secret-key");
		expect(exported).not.toContain("secret-token");
		expect(exported).not.toContain("cursor-keep");

		const parsed = parseSettingsImport(
			exported.replace('"marginSeconds": 45', '"marginSeconds": 120'),
			current,
			normalizeSettings,
		);
		expect(parsed.ok).toBe(true);
		if (parsed.ok) {
			expect(parsed.preservedCredentials).toBe(true);
			expect(parsed.settings.apiKey).toBe("secret-key");
			expect(parsed.settings.token).toBe("secret-token");
			expect(parsed.settings.marginSeconds).toBe(120);
			expect(parsed.settings.auditChangesCursor).toBe("cursor-keep");
		}
	});

	test("includes credentials when explicitly opted in and rejects invalid JSON", () => {
		const exported = serializeSettingsExport(current, {
			includeCredentials: true,
			exportedAt: "2026-12-06T00:00:00.000Z",
		});
		expect(exported).toContain("secret-key");
		expect(exported).toContain("secret-token");

		const bad = parseSettingsImport("{not json", current, normalizeSettings);
		expect(bad.ok).toBe(false);
		expect(parseSettingsImport("[]", current, normalizeSettings).ok).toBe(false);
		expect(parseSettingsImport("{}", current, normalizeSettings).ok).toBe(false);
	});

	test("accepts raw settings objects and applies explicit non-empty credentials while keeping blanks safe", () => {
		const raw = JSON.stringify({ apiKey: "new-key", token: "", marginSeconds: 15 });
		const parsed = parseSettingsImport(raw, current, normalizeSettings);
		expect(parsed.ok).toBe(true);
		if (parsed.ok) {
			expect(parsed.settings.apiKey).toBe("new-key");
			expect(parsed.settings.token).toBe("secret-token");
			expect(parsed.preservedCredentials).toBe(true);
			expect(parsed.settings.marginSeconds).toBe(15);
		}
	});
});
