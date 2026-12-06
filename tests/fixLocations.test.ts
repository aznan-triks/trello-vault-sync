import { describe, expect, test } from "vitest";
import { moveMisplacedNotes, scanMisplacedNotes } from "../src/features/fixLocations";
import { undoRunForFolder } from "../src/features/rollback";
import { wrapWithHistoryRecorder } from "../src/features/syncHistoryRecorder";
import type { SyncAction, SyncRun } from "../src/core/syncHistory";
import { FakeVault, card, clientFor, recordingReporter } from "./fakes";

const linked = (cardId: string) => `---\ntrello_board_card_id: "board;${cardId}"\n---\n\nbody`;

describe("fixLocations feature", () => {
	test("scans misplaced notes and moves them with history recording (undoable)", async () => {
		const vault = new FakeVault({
			"Inbox/Alpha.md": { content: linked("c1") },
			"Done/Sub/Beta.md": { content: linked("c2") },
			"Done/Collision.md": { content: "existing note" },
			"Inbox/Collision.md": { content: linked("c3") },
		});
		const { client } = clientFor(
			[
				card({ id: "c1", idList: "l-done", name: "Alpha" }),
				card({ id: "c2", idList: "l-done", name: "Beta" }),
				card({ id: "c3", idList: "l-done", name: "Collision" }),
			],
			[{ id: "l-done", name: "Done" }],
		);

		const misplaced = await scanMisplacedNotes(vault, client, {
			scope: "",
			boardId: "board",
			excludedFolders: [],
			mappedFolderByListId: new Map([["l-done", "Done"]]),
			allowSubfolders: true,
		});

		expect(misplaced.map((m) => m.note.path)).toEqual(["Inbox/Alpha.md", "Inbox/Collision.md"]);

		const actions: SyncAction[] = [];
		const recordedVault = wrapWithHistoryRecorder(vault, (action) => actions.push(action));
		const reporter = recordingReporter();

		const stats = await moveMisplacedNotes(recordedVault, misplaced, { dryRun: false }, reporter);
		expect(stats).toEqual({ moved: 1, skipped: 1, errors: 0 });
		expect(vault.exists("Done/Alpha.md")).toBe(true);
		expect(vault.exists("Inbox/Alpha.md")).toBe(false);
		expect(vault.exists("Inbox/Collision.md")).toBe(true);
		expect(actions).toHaveLength(1);
	});

	test("dry-run logs planned moves without renaming any note", async () => {
		const vault = new FakeVault({ "Inbox/Alpha.md": { content: linked("c1") } });
		const { client } = clientFor(
			[card({ id: "c1", idList: "l-done", name: "Alpha" })],
			[{ id: "l-done", name: "Done" }],
		);

		const misplaced = await scanMisplacedNotes(vault, client, {
			scope: "",
			boardId: "board",
			excludedFolders: [],
			mappedFolderByListId: new Map([["l-done", "Done"]]),
			allowSubfolders: true,
		});
		const stats = await moveMisplacedNotes(vault, misplaced, { dryRun: true });
		expect(stats).toEqual({ moved: 1, skipped: 0, errors: 0 });
		expect(vault.exists("Inbox/Alpha.md")).toBe(true);
		expect(vault.exists("Done/Alpha.md")).toBe(false);
	});
});

describe("undoRunForFolder", () => {
	test("reverts only writes inside the target folder and preserves other folders in remainingRun", async () => {
		const vault = new FakeVault({
			"Projects/A.md": { content: "a-orig" },
			"Notes/B.md": { content: "b-orig" },
		});
		const actions: SyncAction[] = [];
		const wrapped = wrapWithHistoryRecorder(vault, (action) => actions.push(action));
		await wrapped.write(vault.note("Projects/A.md"), "a-synced");
		await wrapped.write(vault.note("Notes/B.md"), "b-synced");

		const run: SyncRun = { timestamp: "t", scope: "", actions };
		const result = await undoRunForFolder(vault, run, "Projects");

		expect(result.stats).toEqual({ reverted: 1, revertedRemote: 0, skipped: 0 });
		expect(vault.contentOf("Projects/A.md")).toBe("a-orig");
		expect(vault.contentOf("Notes/B.md")).toBe("b-synced");
		expect(result.remainingRun.actions).toHaveLength(1);
		expect(result.remainingRun.actions[0]?.path).toBe("Notes/B.md");
	});
});
