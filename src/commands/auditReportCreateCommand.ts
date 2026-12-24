import { Notice } from "obsidian";
import { listChoices, registeredBoardIds } from "./boardPick";
import { confirmIfEnabled } from "./confirmAction";
import type { CommandContext } from "./context";
import { batchCreateCardsFromNotesAction } from "./createCardCommand";
import { batchCreateNotesFromCardsAction, folderCandidates } from "./createNoteCommand";
import { withHistoryRecording } from "./syncHistoryHelper";
import {
	checkReportKeys,
	matchReportKeys,
	matchReportOrphansAndNotes,
	parseLinkReportGroups,
	selectUncheckedKeys,
	type ReportGroup,
	type ReportGroupSelection,
} from "../core/auditReportSelection";
import { errorMessage } from "../core/errorMessage";
import { resolveOrphanCardDestination } from "../core/orphanCardDestination";
import { resolvePhantomCardDestination, type PhantomCandidate } from "../core/phantomCardDestination";
import { isSeparatorCard } from "../core/sections";
import { buildCardIndex } from "../features/attachmentSync";
import { fetchBoardIndexes } from "../features/boardIndex";
import { unlinkedCards } from "../features/createNoteFromCard";
import { linkNoteToCard } from "../features/linkNote";
import { syncNote } from "../features/syncNote";
import type { NoteHandle } from "../obsidian/gateway";
import type { TrelloCard } from "../trello/client";
import { AuditReportGroupPickerModal, type AuditReportGroupChoice } from "../ui/AuditReportGroupPickerModal";
import { FolderPickerModal } from "../ui/FolderPickerModal";
import { ListPickerModal } from "../ui/ListPickerModal";
import { MultiSelectPickerModal } from "../ui/MultiSelectPickerModal";

interface ResolvedSelection {
	cards: TrelloCard[];
	notes: PhantomCandidate<NoteHandle>[];
	skipped: number;
	listNames: Map<string, string>;
	listBoards?: Map<string, string>;
}

function groupLabel(group: ReportGroup): string {
	const checked = group.checked > 0 ? ` (${group.checked} checked)` : "";
	return group.kind === "orphan-cards"
		? `📋 ${group.name} — ${group.unchecked.length} unchecked card(s)${checked}`
		: `📁 ${group.name} — ${group.unchecked.length} unchecked note(s)${checked}`;
}

/** Which side(s) of the link report a command acts on: both, only orphan cards → notes, or only unlinked notes → cards. */
export type AuditReportDirection = "both" | "notes" | "cards";

function allLabel(direction: AuditReportDirection, cardCount: number, noteCount: number): string {
	if (direction === "notes") return `All lists — ${cardCount} card(s) → notes`;
	if (direction === "cards") return `All folders — ${noteCount} note(s) → cards`;
	return `All groups — ${cardCount} card(s) → notes · ${noteCount} note(s) → cards`;
}

function groupChoices(groups: readonly ReportGroup[], direction: AuditReportDirection): AuditReportGroupChoice[] {
	const all = selectUncheckedKeys(groups, "all");
	return [
		{
			label: allLabel(direction, all.cardKeys.length, all.noteKeys.length),
			selection: "all",
		},
		...groups.map((group) => ({ label: groupLabel(group), selection: { kind: group.kind, name: group.name } })),
	];
}

/**
 * Re-reads the board and the vault so the report is never trusted blindly: an
 * unchecked card that got a note since the audit, or an unchecked note that got
 * a card (or moved, or was deleted), is skipped and logged — never recreated.
 */
async function resolveAgainstLiveData(
	ctx: CommandContext,
	groups: readonly ReportGroup[],
	selection: ReportGroupSelection,
): Promise<ResolvedSelection | null> {
	let resolved: ResolvedSelection | null = null;
	await ctx.run("Check audit report items", async (reporter, signal) => {
		const { cardKeys, noteKeys } = selectUncheckedKeys(groups, selection);
		const { cards, listNames, listBoards } = await fetchBoardIndexes(ctx.client(reporter), registeredBoardIds(ctx), signal);
		const linkedCardIds = new Set(buildCardIndex(ctx.vault, ctx.vault.listNotes("")).keys());
		const separatorLabel = ctx.settings.separatorLabelName.trim();
		const skipSeparators = separatorLabel !== "" && ctx.settings.auditExcludeSeparatorCards;
		const orphanByUrl = new Map(
			unlinkedCards(
				cards.filter((card) => !card.closed && !(skipSeparators && isSeparatorCard(card, separatorLabel))),
				linkedCardIds,
			).map((card) => [card.url, card]),
		);
		const unlinkedByPath = new Map(
			ctx.vault
				.listNotes(ctx.settings.scope, ctx.settings.excludedFolders)
				.filter((note) => !ctx.vault.getCardRef(note))
				.map((note) => [note.path, note]),
		);

		const cardMatch = matchReportKeys(cardKeys, orphanByUrl);
		const noteMatch = matchReportKeys(noteKeys, unlinkedByPath);
		for (const key of cardMatch.skipped) reporter.log("skip", `${key} — no longer an orphan card`);
		for (const key of noteMatch.skipped) reporter.log("skip", `${key} — no longer an unlinked note`);

		const skipped = cardMatch.skipped.length + noteMatch.skipped.length;
		resolved = {
			cards: cardMatch.matched,
			notes: noteMatch.matched.map((note) => ({ note, kind: "unlinked" as const })),
			skipped,
			listNames,
			listBoards,
		};
		return `${cardMatch.matched.length} card(s) and ${noteMatch.matched.length} note(s) still to create from · ${skipped} skipped`;
	});
	return resolved;
}

/** Ticks `[x]` in the link report note for every processed card URL / note path when `auditReportAutoCheck` is on. */
async function autoCheckProcessedReportKeys(ctx: CommandContext, keys: ReadonlySet<string>): Promise<number> {
	if (ctx.settings.dryRun || !ctx.settings.auditReportAutoCheck || keys.size === 0) return 0;
	const { reportPath, reportLabels } = ctx.auditOptions("links");
	const reportNote = reportPath.trim() === "" ? null : ctx.vault.noteAt(reportPath);
	if (!reportNote) return 0;
	const current = await ctx.vault.read(reportNote);
	const { markdown, checkedCount } = checkReportKeys(current, keys, reportLabels);
	if (checkedCount > 0) await ctx.vault.write(reportNote, markdown);
	return checkedCount;
}

/** Runs both batches one after the other (one sync at a time) — the notes batch first, then the cards batch. */
async function createBoth(
	ctx: CommandContext,
	resolved: ResolvedSelection,
	promptedFolder: string | undefined,
	listId: string,
	listName: string | undefined,
	boardId?: string,
): Promise<void> {
	// A cancelled (or refused) notes batch stops here — Cancel means stop everything, not skip to the cards batch.
	if (resolved.cards.length > 0 && !(await batchCreateNotesFromCardsAction(ctx, resolved.cards, promptedFolder))) return;
	if (resolved.notes.length > 0) await batchCreateCardsFromNotesAction(ctx, resolved.notes, listId, listName, boardId);

	if (!ctx.settings.dryRun && ctx.settings.auditReportAutoCheck) {
		const processed = new Set<string>();
		if (resolved.cards.length > 0) {
			const linkedIds = new Set(buildCardIndex(ctx.vault, ctx.vault.listNotes("")).keys());
			for (const card of resolved.cards) {
				if (linkedIds.has(card.id)) processed.add(card.url);
			}
		}
		for (const candidate of resolved.notes) {
			const live = ctx.vault.noteAt(candidate.note.path);
			if (live && ctx.vault.getCardRef(live)) processed.add(candidate.note.path);
		}
		await autoCheckProcessedReportKeys(ctx, processed);
	}
}

/** Asks for a fallback folder / list only when some item has no configured destination — same rule as the individual pickers. */
function promptThenCreate(ctx: CommandContext, resolved: ResolvedSelection): void {
	const { settings } = ctx;
	const needsFolder = resolved.cards.some(
		(card) => resolveOrphanCardDestination(card.idList, settings.mappings, settings.orphanCardFolder).needsPrompt,
	);
	const needsList = resolved.notes.some(
		(candidate) =>
			resolvePhantomCardDestination(
				candidate.note.folder,
				settings.mappings,
				settings.phantomCardListId,
				settings.phantomNotePreferFolderMapping,
				settings.locationAllowSubfolders,
			).needsPrompt,
	);

	const withList = (folder: string | undefined): void => {
		if (!needsList) {
			void createBoth(ctx, resolved, folder, settings.phantomCardListId, resolved.listNames.get(settings.phantomCardListId));
			return;
		}
		const choices = listChoices(ctx, resolved.listNames, resolved.listBoards);
		const { lists } = choices;
		if (lists.length === 0) {
			new Notice("No lists found on the Trello board.");
			return;
		}
		new ListPickerModal(ctx.app, lists, (list) => void createBoth(ctx, resolved, folder, list.id, list.name, choices.boardOf(list.id))).open();
	};

	if (needsFolder) {
		new FolderPickerModal(ctx.app, () => folderCandidates(ctx), "", (folder) => withList(folder)).open();
	} else {
		withList(undefined);
	}
}

async function createFromSelection(
	ctx: CommandContext,
	groups: readonly ReportGroup[],
	selection: ReportGroupSelection,
): Promise<void> {
	const resolved = await resolveAgainstLiveData(ctx, groups, selection);
	if (!resolved) return;
	const { cards, notes, skipped } = resolved;
	const skippedText = skipped > 0 ? ` ${skipped} item(s) skipped (no longer orphan or unlinked).` : "";
	if (cards.length === 0 && notes.length === 0) {
		new Notice(`Nothing left to create from the audit report.${skippedText}`);
		return;
	}
	const dryRun = ctx.settings.dryRun ? "[Dry-run] " : "";
	await confirmIfEnabled(
		ctx,
		ctx.settings.confirmBatchCreate,
		`${dryRun}Create ${cards.length} note(s) from orphan cards and ${notes.length} card(s) from unlinked notes?${skippedText}`,
		"Create",
		() => promptThenCreate(ctx, resolved),
	);
}

/**
 * "Create from audit report (unchecked items)": acts on the link report's
 * checkboxes — unchecked orphan cards become notes, unchecked unlinked notes
 * become cards (each direction behind its own setting). Checked items are the
 * user's "leave this alone" triage and are never touched.
 */
export async function createFromAuditReport(ctx: CommandContext, direction: AuditReportDirection = "both"): Promise<void> {
	if (!ctx.ready(true)) return;
	const createNotes = ctx.settings.auditReportCreateNotes && direction !== "cards";
	const createCards = ctx.settings.auditReportCreateCards && direction !== "notes";
	if (!createNotes && !createCards) {
		new Notice(
			`Creating ${direction === "notes" ? "notes" : direction === "cards" ? "cards" : "anything"} from the audit report is disabled — turn it on under Settings → Creation → Create from audit report.`,
		);
		return;
	}

	const reportPath = ctx.auditOptions("links").reportPath;
	const reportNote = reportPath.trim() === "" ? null : ctx.vault.noteAt(reportPath);
	const groups = reportNote ? parseLinkReportGroups(await ctx.vault.read(reportNote), ctx.auditOptions("links").reportLabels) : null;
	if (!groups) {
		new Notice(
			`No link report found${reportPath.trim() ? ` in ${reportPath}` : ""}. Run "Report unlinked cards and notes" first.`,
		);
		return;
	}

	const usable = groups.filter(
		(group) =>
			group.unchecked.length > 0 && (group.kind === "orphan-cards" ? createNotes : createCards),
	);
	if (usable.length === 0) {
		new Notice("Nothing is left unchecked in the link report.");
		return;
	}

	new AuditReportGroupPickerModal(ctx.app, groupChoices(usable, direction), (choice) => {
		void createFromSelection(ctx, usable, choice.selection);
	}).open();
}

/**
 * Finds unchecked orphan cards and unlinked notes in the link report that share
 * a similar title, lets the user pick which pairs to link, and links them instead
 * of creating duplicate notes or cards.
 */
export async function linkMatchesFromAuditReport(ctx: CommandContext): Promise<void> {
	if (!ctx.ready(true)) return;

	const { reportPath, reportLabels } = ctx.auditOptions("links");
	const reportNote = reportPath.trim() === "" ? null : ctx.vault.noteAt(reportPath);
	const groups = reportNote ? parseLinkReportGroups(await ctx.vault.read(reportNote), reportLabels) : null;
	if (!groups) {
		new Notice(
			`No link report found${reportPath.trim() ? ` in ${reportPath}` : ""}. Run "Report unlinked cards and notes" first.`,
		);
		return;
	}

	const resolved = await resolveAgainstLiveData(ctx, groups, "all");
	if (!resolved) return;

	const pairs = matchReportOrphansAndNotes(
		resolved.cards,
		resolved.notes.map((candidate) => candidate.note),
		(card) => card.name,
		(note) => note.basename,
		ctx.settings.similarityThreshold,
		ctx.settings.nameContainmentScore,
	);
	if (pairs.length === 0) {
		new Notice("No matching orphan card / unlinked note pairs found in the link report.");
		return;
	}

	new MultiSelectPickerModal(
		ctx.app,
		"Link matching cards and notes",
		pairs,
		(pair) =>
			`"${pair.note.basename}" ↔ "${pair.card.name}" (${Math.round(pair.score * 100)}%) — ${pair.note.folder || "root"}`,
		"Link selected",
		(chosen) => {
			if (chosen.length === 0) return;
			void ctx.run("Link matches from link report", async (reporter, signal) => {
				return withHistoryRecording(ctx, "", async (vault, onTrelloWrite) => {
					reporter.setTotal(chosen.length);
					let linked = 0;
					let errors = 0;
					const processedKeys = new Set<string>();

					for (const pair of chosen) {
						if (signal?.aborted) break;
						reporter.step(pair.note.basename);
						if (ctx.settings.dryRun) {
							linked++;
							reporter.log("adopt", `${pair.note.basename} ↔ ${pair.card.name}`);
							continue;
						}
						try {
							const liveNote = vault.noteAt(pair.note.path);
							if (!liveNote) {
								reporter.log("skip", `${pair.note.path} — note no longer exists`);
								continue;
							}
							await linkNoteToCard(vault, liveNote, pair.card);
							ctx.noteOptions().syncBase?.drop(pair.card.id);
							if (ctx.settings.manualLinkCardWins) {
								await syncNote(
									vault,
									ctx.client(reporter),
									liveNote,
									{ ...ctx.noteOptions("pull"), onTrelloWrite },
									signal,
								);
							}
							linked++;
							processedKeys.add(pair.card.url);
							processedKeys.add(pair.note.path);
							reporter.log("adopt", `${pair.note.basename} ↔ ${pair.card.name}`);
						} catch (error) {
							if (signal?.aborted) break;
							errors++;
							reporter.log("error", `${pair.note.basename} — ${errorMessage(error)}`);
						}
					}

					const ticked = await autoCheckProcessedReportKeys(ctx, processedKeys);
					const tickedText = ticked > 0 ? ` · ${ticked} report line(s) checked` : "";
					return ctx.settings.dryRun
						? `[Dry-run] Would link ${linked} pair(s).`
						: `Linked ${linked} pair(s) · ${errors} error(s)${tickedText}`;
				});
			});
		},
		() => true,
	).open();
}
