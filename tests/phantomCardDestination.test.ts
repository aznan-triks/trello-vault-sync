import { describe, expect, test } from "vitest";
import {
	findMappingForFolder,
	findPhantomNoteCandidates,
	isUnlinkedNoteInScope,
	resolvePhantomCardDestination,
} from "../src/core/phantomCardDestination";
import type { PlannedNote } from "../src/core/folderPlan";

describe("resolvePhantomCardDestination", () => {
	const mappings = [
		{ folder: "Projects/Work", listId: "list-work" },
		{ folder: "Ideas", listId: "list-ideas" },
	];

	test("returns fallback list when configured and preferFolderMapping is false", () => {
		const dest = resolvePhantomCardDestination("Projects/Work", mappings, "list-inbox", false);
		expect(dest).toEqual({ needsPrompt: false, listId: "list-inbox" });
	});

	test("prefers mapped folder list when preferFolderMapping is true and mapping exists", () => {
		const dest = resolvePhantomCardDestination("Projects/Work", mappings, "list-inbox", true);
		expect(dest).toEqual({ needsPrompt: false, listId: "list-work" });
	});

	test("falls back to fallbackListId when preferFolderMapping is true but folder is unmapped", () => {
		const dest = resolvePhantomCardDestination("Unmapped/Folder", mappings, "list-inbox", true);
		expect(dest).toEqual({ needsPrompt: false, listId: "list-inbox" });
	});

	test("uses mapped folder list when fallbackListId is empty", () => {
		const dest = resolvePhantomCardDestination("Ideas", mappings, "", false);
		expect(dest).toEqual({ needsPrompt: false, listId: "list-ideas" });
	});

	test("returns needsPrompt: true when neither fallbackListId nor folder mapping is available", () => {
		const dest = resolvePhantomCardDestination("Unmapped", mappings, "", false);
		expect(dest).toEqual({ needsPrompt: true });
	});

	test("handles undefined folder gracefully", () => {
		const dest = resolvePhantomCardDestination(undefined, mappings, "list-inbox", false);
		expect(dest).toEqual({ needsPrompt: false, listId: "list-inbox" });

		const destNoFallback = resolvePhantomCardDestination(undefined, mappings, "", false);
		expect(destNoFallback).toEqual({ needsPrompt: true });
	});

	test("matches ancestor mapped folders for subfolder notes when allowSubfolders is true", () => {
		const wotMappings = [
			{ folder: "WoT/30_Personnages", listId: "list-chars" },
			{ folder: "WoT/20_Monde", listId: "list-world" },
			{ folder: "WoT/20_Monde/Villes", listId: "list-cities" },
		];
		// 1-level subfolder under mapped folder
		expect(resolvePhantomCardDestination("WoT/30_Personnages/Troistagonistes", wotMappings, "list-ideas", true)).toEqual({
			needsPrompt: false,
			listId: "list-chars",
		});
		// 2-level nested subfolder under mapped folder
		expect(resolvePhantomCardDestination("WoT/20_Monde/Lieux/Emplacements", wotMappings, "list-ideas", true)).toEqual({
			needsPrompt: false,
			listId: "list-world",
		});
		// Longest mapped ancestor wins when nested mappings overlap
		expect(resolvePhantomCardDestination("WoT/20_Monde/Villes/Capitale", wotMappings, "list-ideas", true)).toEqual({
			needsPrompt: false,
			listId: "list-cities",
		});
		// Sibling folder sharing a prefix does NOT falsely match
		expect(resolvePhantomCardDestination("WoT/30_Personnages_Extra/Other", wotMappings, "list-ideas", true)).toEqual({
			needsPrompt: false,
			listId: "list-ideas",
		});
		// Works when fallbackListId is empty too
		expect(resolvePhantomCardDestination("WoT/30_Personnages/Troistagonistes", wotMappings, "", false)).toEqual({
			needsPrompt: false,
			listId: "list-chars",
		});
		// Exact match only when allowSubfolders is false
		expect(resolvePhantomCardDestination("WoT/30_Personnages/Troistagonistes", wotMappings, "list-ideas", true, false)).toEqual({
			needsPrompt: false,
			listId: "list-ideas",
		});
	});
});

describe("findMappingForFolder", () => {
	test("ignores trailing slashes and chooses deepest matching ancestor", () => {
		const mappings = [
			{ folder: "", listId: "root" },
			{ folder: "WoT/", listId: "wot" },
			{ folder: "WoT/20_Monde", listId: "world" },
		];
		expect(findMappingForFolder("WoT/20_Monde/Lieux/Pays", mappings)?.listId).toBe("world");
		expect(findMappingForFolder("WoT/Other", mappings)?.listId).toBe("wot");
		expect(findMappingForFolder("Outside", mappings)?.listId).toBe("root");
	});
});

describe("findPhantomNoteCandidates", () => {
	const aliveCardIds = new Set(["c1", "c2"]);
	const mappedFolders = new Set(["Projects/Work"]);

	const notes: PlannedNote[] = [
		{ path: "note1.md", basename: "note1", folder: "", mtime: 0, cardId: "c1" }, // active linked
		{ path: "note2.md", basename: "note2", folder: "", mtime: 0, cardId: "c-dead" }, // phantom (broken link)
		{ path: "note3.md", basename: "note3", folder: "", mtime: 0, cardId: null }, // unlinked in root
		{ path: "Projects/Work/note4.md", basename: "note4", folder: "Projects/Work", mtime: 0, cardId: null }, // unlinked in mapped
	];

	test("with scope 'all-unlinked', includes broken links (phantom) and all unlinked notes", () => {
		const candidates = findPhantomNoteCandidates(notes, aliveCardIds, "all-unlinked", mappedFolders);
		expect(candidates).toEqual([
			{ note: notes[1], kind: "phantom" },
			{ note: notes[2], kind: "unlinked" },
			{ note: notes[3], kind: "unlinked" },
		]);
	});

	test("with scope 'mapped-folders-only', includes broken links and unlinked notes in mapped folders", () => {
		const candidates = findPhantomNoteCandidates(notes, aliveCardIds, "mapped-folders-only", mappedFolders);
		expect(candidates).toEqual([
			{ note: notes[1], kind: "phantom" },
			{ note: notes[3], kind: "unlinked" },
		]);
	});

	test("with scope 'phantom-only', includes only broken links", () => {
		const candidates = findPhantomNoteCandidates(notes, aliveCardIds, "phantom-only", mappedFolders);
		expect(candidates).toEqual([
			{ note: notes[1], kind: "phantom" },
		]);
	});

	test("handles empty notes or empty aliveCardIds correctly", () => {
		expect(findPhantomNoteCandidates([], aliveCardIds)).toEqual([]);
		expect(findPhantomNoteCandidates(notes, new Set())).toEqual([
			{ note: notes[0], kind: "phantom" }, // c1 is now dead
			{ note: notes[1], kind: "phantom" },
			{ note: notes[2], kind: "unlinked" },
			{ note: notes[3], kind: "unlinked" },
		]);
	});

	test("handles mapped-folders-only when mappedFolders is undefined", () => {
		const candidates = findPhantomNoteCandidates(notes, aliveCardIds, "mapped-folders-only", undefined);
		expect(candidates).toEqual([
			{ note: notes[1], kind: "phantom" },
			{ note: notes[2], kind: "unlinked" },
			{ note: notes[3], kind: "unlinked" },
		]);
	});

	test("with scope 'mapped-folders-only', includes notes inside subfolders of mapped folders when allowSubfolders is true", () => {
		const wotMapped = new Set(["WoT/30_Personnages", "WoT/20_Monde"]);
		const wotNotes: PlannedNote[] = [
			{ path: "WoT/30_Personnages/Troistagonistes/Zoom.md", basename: "Zoom", folder: "WoT/30_Personnages/Troistagonistes", mtime: 0, cardId: null },
			{ path: "WoT/20_Monde/Lieux/Emplacements/Marais.md", basename: "Marais", folder: "WoT/20_Monde/Lieux/Emplacements", mtime: 0, cardId: null },
			{ path: "WoT/30_Personnages_Old/Other.md", basename: "Other", folder: "WoT/30_Personnages_Old", mtime: 0, cardId: null },
		];
		expect(findPhantomNoteCandidates(wotNotes, aliveCardIds, "mapped-folders-only", wotMapped)).toEqual([
			{ note: wotNotes[0], kind: "unlinked" },
			{ note: wotNotes[1], kind: "unlinked" },
		]);
		expect(findPhantomNoteCandidates(wotNotes, aliveCardIds, "mapped-folders-only", wotMapped, false)).toEqual([]);
		expect(isUnlinkedNoteInScope("WoT/20_Monde/Lieux/Emplacements", "mapped-folders-only", wotMapped, true)).toBe(true);
		expect(isUnlinkedNoteInScope("WoT/20_Monde/Lieux/Emplacements", "mapped-folders-only", wotMapped, false)).toBe(false);
	});
});
