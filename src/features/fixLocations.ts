import { yieldPeriodically } from "../core/asyncUtil";
import { errorMessage } from "../core/errorMessage";
import { findMisplacedNotes, type MisplacedNote } from "../core/locationPlan";
import { silentReporter, type CardRefStore, type NoteHandle, type Reporter, type VaultGateway } from "../obsidian/gateway";
import type { TrelloClient } from "../trello/client";
import { auditBoards, boardQualifier, type AuditOptions } from "./auditShared";
import { fetchBoardIndexes } from "./boardIndex";
import { moveNoteToFolder } from "./noteFate";

export interface FixLocationsScanOptions extends Omit<AuditOptions, "reportPath" | "timestamp" | "reportLabels" | "autoCreateReportNote"> {
	mappedFolderByListId: ReadonlyMap<string, string>;
	allowSubfolders: boolean;
}

export interface MoveMisplacedStats {
	moved: number;
	skipped: number;
	errors: number;
}

/** Scans linked notes in scope and returns every note sitting outside the folder mapped to its card's list. */
export async function scanMisplacedNotes(
	vault: VaultGateway & CardRefStore,
	client: TrelloClient,
	options: FixLocationsScanOptions,
	reporter: Reporter = silentReporter,
	signal?: AbortSignal,
): Promise<MisplacedNote<NoteHandle>[]> {
	const boards = auditBoards(options);
	const qualify = boardQualifier(boards);
	const { cards, listNames } = await fetchBoardIndexes(client, boards.map((board) => board.id), signal);
	const cardsById = new Map(cards.map((card) => [card.id, card]));
	const qualifiedListNames = new Map<string, string>();
	for (const card of cards) {
		if (!card.idList || qualifiedListNames.has(card.idList)) continue;
		qualifiedListNames.set(card.idList, qualify(card.idBoard, listNames.get(card.idList) ?? "Unknown list"));
	}

	const allNotes = vault.listNotes(options.scope, options.excludedFolders);
	reporter.setTotal(allNotes.length);
	const linked: { note: NoteHandle; cardId: string }[] = [];
	for (const [i, note] of allNotes.entries()) {
		if (signal?.aborted) break;
		reporter.step(note.basename);
		const ref = vault.getCardRef(note);
		if (ref) linked.push({ note, cardId: ref.cardId });
		await yieldPeriodically(i);
	}

	return findMisplacedNotes({
		notes: linked,
		cardsById,
		mappedFolderByListId: options.mappedFolderByListId,
		listNames: qualifiedListNames,
		onlyBoardId: options.onlyBoardId,
		allowSubfolders: options.allowSubfolders,
	});
}

/** Moves each chosen misplaced note into its card's mapped folder (respecting dry-run and name collisions). */
export async function moveMisplacedNotes(
	vault: VaultGateway,
	items: readonly MisplacedNote<NoteHandle>[],
	options: { dryRun: boolean },
	reporter: Reporter = silentReporter,
	signal?: AbortSignal,
): Promise<MoveMisplacedStats> {
	const stats: MoveMisplacedStats = { moved: 0, skipped: 0, errors: 0 };
	reporter.setTotal(items.length);

	for (const item of items) {
		if (signal?.aborted) break;
		reporter.step(item.note.basename);
		const targetLabel = item.expectedFolder || "(vault root)";
		if (options.dryRun) {
			stats.moved++;
			reporter.log("rename", `${item.note.basename} → ${targetLabel}`);
			continue;
		}
		try {
			const liveNote = vault.noteAt(item.note.path);
			if (!liveNote) {
				stats.skipped++;
				reporter.log("skip", `${item.note.basename} — note no longer exists`);
				continue;
			}
			const outcome = await moveNoteToFolder(vault, liveNote, item.expectedFolder);
			if (outcome.moved) {
				stats.moved++;
				reporter.log("rename", `${item.note.basename} → ${targetLabel}`);
			} else {
				stats.skipped++;
				reporter.log("warn", `${item.note.basename} — kept (${outcome.reason})`);
			}
		} catch (error) {
			stats.errors++;
			reporter.log("error", `${item.note.basename} — ${errorMessage(error)}`);
		}
	}

	return stats;
}
