import { Notice } from "obsidian";
import { listChoices, registeredBoardIds, registeredListChoices, type ListChoices } from "./boardPick";
import { confirmIfEnabled } from "./confirmAction";
import type { CommandContext } from "./context";
import { withHistoryRecording } from "./syncHistoryHelper";
import { yieldPeriodically } from "../core/asyncUtil";
import { errorMessage } from "../core/errorMessage";
import {
	findPhantomNoteCandidates,
	resolvePhantomCardDestination,
	type PhantomCandidate,
} from "../core/phantomCardDestination";
import {
	mappingFolderFor,
	missingSectionMessage,
	sectionOfNote,
	sectionRulesFrom,
	sectionTarget,
	type Section,
	type SectionTarget,
} from "../core/sections";
import { boardForList } from "../core/boardResolve";
import { fetchBoardIndexes } from "../features/boardIndex";
import { createCardFromNote } from "../features/createCardFromNote";
import { fileCreatedCard, readSections } from "../features/listSections";
import type { NoteHandle, Reporter } from "../obsidian/gateway";
import { TrelloError, type TrelloCard, type TrelloLabel } from "../trello/client";
import { ListPickerModal } from "../ui/ListPickerModal";
import { MultiSelectPickerModal } from "../ui/MultiSelectPickerModal";
import { PhantomNotePickerModal } from "../ui/PhantomNotePickerModal";

/** A list's cards cut into sections, per list: the read is started on first use and shared, so a run reads each list once, and a failed read fails every note that needs it without a new request. */
type ListSections = Map<string, Promise<Section<TrelloCard>[]>>;

/**
 * Where the card of `note` goes in `listId`; `null` while the separator label is empty (no request, the card goes to the end of the list).
 * A note naming no section never reads the list (`sections` is then absent). A failed read fails the note rather than misplacing its card.
 */
async function sectionTargetFor(
	ctx: CommandContext,
	reporter: Reporter,
	signal: AbortSignal | undefined,
	lists: ListSections,
	note: NoteHandle,
	listId: string,
): Promise<{ target: SectionTarget; sections?: Section<TrelloCard>[] } | null> {
	const rules = sectionRulesFrom(ctx.settings);
	if (!rules) return null;
	const mappingFolder = mappingFolderFor(
		note.path,
		ctx.settings.mappings.filter((mapping) => mapping.listId === listId).map((mapping) => mapping.folder),
	);
	const frontmatter = ctx.vault.readFrontmatter(note);
	if (sectionOfNote(note.path, mappingFolder, frontmatter, rules) === null && rules.unsectionedPlacement !== "before-first") {
		return { target: { pos: "bottom", section: null, missing: null } };
	}
	let pending = lists.get(listId);
	if (!pending) {
		pending = readSections(ctx.client(reporter), listId, rules, signal);
		lists.set(listId, pending);
	}
	const sections = await pending;
	const target = sectionTarget(sections, note.path, mappingFolder, frontmatter, rules, ctx.settings.noteNameMaxLength);
	if (target.missing) reporter.log("warn", `${note.basename} — ${missingSectionMessage(target.missing)}`);
	return { target, sections };
}

export async function createCardFromNoteAction(
	ctx: CommandContext,
	note: NoteHandle,
	listId: string,
	listName?: string,
	/** The list's board when the caller picked it; otherwise the board of the mapping on that list, else the default board. */
	boardId: string = boardForList(listId, ctx.settings),
): Promise<void> {
	await ctx.run(
		`Create card — ${note.basename}`,
		async (reporter, signal) => {
			const boardLabels: TrelloLabel[] = ctx.settings.syncLabels
				? await ctx.client(reporter).getBoardLabels(boardId, signal)
				: [];
			const target = (await sectionTargetFor(ctx, reporter, signal, new Map(), note, listId))?.target;
			const result = await createCardFromNote(
				ctx.vault,
				ctx.client(reporter),
				note,
				listId,
				boardLabels,
				{
					syncDue: ctx.settings.syncDue,
					syncLabels: ctx.settings.syncLabels,
					syncChecklists: ctx.settings.syncChecklists,
					checklistHeading: ctx.settings.checklistHeading,
					dueFrontmatterKey: ctx.settings.dueFrontmatterKey,
					labelsFrontmatterKey: ctx.settings.labelsFrontmatterKey,
					cardRefFrontmatterKey: ctx.settings.cardRefFrontmatterKey,
					dryRun: ctx.settings.dryRun,
					pos: target?.pos,
				},
				signal,
			);
			const targetDesc = (listName ? ` in list "${listName}"` : "") + (target?.section ? ` in section "${target.section}"` : "");
			return ctx.settings.dryRun
				? `[Dry-run] Would create Trello card "${result.card.name}"${targetDesc}.`
				: `Created Trello card "${result.card.name}"${targetDesc} and linked note.`;
		},
	);
}

export async function batchCreateCardsFromNotesAction(
	ctx: CommandContext,
	candidates: readonly PhantomCandidate<NoteHandle>[],
	fallbackListId: string,
	listName?: string,
	/** Board of `fallbackListId` when the caller picked it. */
	fallbackBoardId?: string,
): Promise<void> {
	await ctx.run("Recreate the missing cards of notes", async (reporter, signal) => {
		// Wrapped so every card this batch creates on Trello — and the note-side
		// link it writes — lands in sync history and can be undone (an undone
		// card creation is archived, never deleted — see `core/syncHistory.ts`'s
		// "trello-card-create" kind).
		return withHistoryRecording(ctx, "", async (vault, onTrelloWrite) => {
			reporter.setTotal(candidates.length);
			// Labels are read once per board the batch creates cards on.
			const labelsByBoard = new Map<string, Promise<TrelloLabel[]>>();
			const labelsOf = (boardId: string): Promise<TrelloLabel[]> => {
				if (!ctx.settings.syncLabels) return Promise.resolve([]);
				let pending = labelsByBoard.get(boardId);
				if (!pending) {
					pending = ctx.client(reporter).getBoardLabels(boardId, signal);
					labelsByBoard.set(boardId, pending);
				}
				return pending;
			};
			let created = 0;
			let errors = 0;
			const lists: ListSections = new Map();

			for (const candidate of candidates) {
				if (signal?.aborted) break;
				reporter.step(candidate.note.basename);

				const dest = resolvePhantomCardDestination(
					candidate.note.folder,
					ctx.settings.mappings,
					fallbackListId,
					ctx.settings.phantomNotePreferFolderMapping,
					ctx.settings.locationAllowSubfolders,
				);
				if (dest.needsPrompt || dest.listId.trim() === "") {
					errors++;
					reporter.log("error", `${candidate.note.basename} — No destination list configured.`);
					continue;
				}

				try {
					const boardId = dest.listId === fallbackListId && fallbackBoardId ? fallbackBoardId : boardForList(dest.listId, ctx.settings);
					const boardLabels = await labelsOf(boardId);
					const placed = await sectionTargetFor(ctx, reporter, signal, lists, candidate.note, dest.listId);
					const target = placed?.target;
					const { card } = await createCardFromNote(
						vault,
						ctx.client(reporter),
						candidate.note,
						dest.listId,
						boardLabels,
						{
							syncDue: ctx.settings.syncDue,
							syncLabels: ctx.settings.syncLabels,
							syncChecklists: ctx.settings.syncChecklists,
							checklistHeading: ctx.settings.checklistHeading,
							dueFrontmatterKey: ctx.settings.dueFrontmatterKey,
							labelsFrontmatterKey: ctx.settings.labelsFrontmatterKey,
							cardRefFrontmatterKey: ctx.settings.cardRefFrontmatterKey,
							dryRun: ctx.settings.dryRun,
							pos: target?.pos,
							onCardCreate: onTrelloWrite,
						},
						signal,
					);
					// The next note of the batch counts this card, by the pos Trello returned.
					const rules = sectionRulesFrom(ctx.settings);
					if (rules && placed?.sections && !ctx.settings.dryRun) {
						lists.set(dest.listId, Promise.resolve(await fileCreatedCard(ctx.client(reporter), dest.listId, rules, placed.sections, card, target?.pos, reporter, signal)));
					}
					created++;
					reporter.log("create", target?.section ? `${candidate.note.basename} — section "${target.section}"` : candidate.note.basename);
				} catch (error) {
					if (signal?.aborted) break;
					errors++;
					reporter.log("error", `${candidate.note.basename} — ${errorMessage(error)}`);
				}
			}

			const desc = listName ? ` in list "${listName}"` : "";
			return ctx.settings.dryRun
				? `[Dry-run] Would create ${created} card(s)${desc} (${errors} error(s)).`
				: `Created ${created} card(s)${desc} on Trello (${errors} error(s)).`;
		});
	});
}

/** "Create a card from this note": turns the active note into a card on Trello and links them. */
export async function createCardFromActiveNote(ctx: CommandContext): Promise<void> {
	if (!ctx.ready(true)) return;
	const note = ctx.activeNote();
	if (!note) return;

	const ref = ctx.vault.getCardRef(note);
	if (ref) {
		try {
			const existingCard = await ctx.client().getCard(ref.cardId);
			if (existingCard) {
				new Notice("Active note is already linked to a card on Trello.");
				return;
			}
		} catch (error) {
			if (!(error instanceof TrelloError && error.status === 404)) {
				new Notice(`❌ ${errorMessage(error)}`);
				return;
			}
			// 404: card was deleted on Trello (true phantom note) — proceed to recreate it.
		}
	}

	const dest = resolvePhantomCardDestination(
		note.folder,
		ctx.settings.mappings,
		ctx.settings.phantomCardListId,
		ctx.settings.phantomNotePreferFolderMapping,
		ctx.settings.locationAllowSubfolders,
	);

	if (!dest.needsPrompt) {
		await createCardFromNoteAction(ctx, note, dest.listId);
		return;
	}

	let choices: ListChoices;
	try {
		choices = await registeredListChoices(ctx, ctx.client());
	} catch (error) {
		new Notice(`❌ ${errorMessage(error)}`);
		return;
	}

	if (choices.lists.length === 0) {
		new Notice("No lists found on the Trello board.");
		return;
	}

	new ListPickerModal(ctx.app, choices.lists, (list) => {
		void createCardFromNoteAction(ctx, note, list.id, list.name, choices.boardOf(list.id));
	}).open();
}

/** "Recreate the missing cards of notes": scans for phantom/unlinked notes and creates cards for them. */
export async function createCardsFromPhantomNotes(ctx: CommandContext): Promise<void> {
	if (!ctx.ready(true)) return;

	await ctx.run("Scan for phantom notes", async (reporter, signal) => {
		const { cards, listNames, listBoards } = await fetchBoardIndexes(ctx.client(reporter), registeredBoardIds(ctx), signal);
		const aliveCardIds = new Set(cards.map((c) => c.id));
		const notes = ctx.vault.listNotes(ctx.settings.scope, ctx.settings.excludedFolders);
		const mappedFolders = new Set(ctx.settings.mappings.map((m) => m.folder));

		reporter.setTotal(notes.length);
		const plannedNotes: { path: string; basename: string; folder: string; mtime: number; cardId: string | null }[] = [];
		for (const [i, note] of notes.entries()) {
			if (signal?.aborted) break;
			reporter.step(note.basename);
			plannedNotes.push({
				path: note.path,
				basename: note.basename,
				folder: note.folder,
				mtime: note.mtime,
				cardId: ctx.vault.getCardRef(note)?.cardId ?? null,
			});
			await yieldPeriodically(i);
		}

		if (signal?.aborted) return "Scanning cancelled.";

		const candidates = findPhantomNoteCandidates(
			plannedNotes,
			aliveCardIds,
			ctx.settings.phantomNoteScope,
			mappedFolders,
			ctx.settings.locationAllowSubfolders,
		);

		if (candidates.length === 0) {
			return "No phantom or unlinked notes found in the vault.";
		}

		const noteHandleMap = new Map(notes.map((n) => [n.path, n]));
		const candidateHandles = candidates
			.map((c) => {
				const handle = noteHandleMap.get(c.note.path);
				return handle ? { note: handle, kind: c.kind } : null;
			})
			.filter((c): c is PhantomCandidate<NoteHandle> => c !== null);

		const choices = listChoices(ctx, listNames, listBoards);
		const { lists } = choices;

		/** Runs the batch card-creation for exactly `chosen` — prompting for a destination list first when at least one of them needs it. Shared by "Create for ALL" and "Select several…". */
		const runBatchCreateCards = (chosen: readonly PhantomCandidate<NoteHandle>[]): void => {
			const anyNeedsPrompt = chosen.some((c) =>
				resolvePhantomCardDestination(
					c.note.folder,
					ctx.settings.mappings,
					ctx.settings.phantomCardListId,
					ctx.settings.phantomNotePreferFolderMapping,
					ctx.settings.locationAllowSubfolders,
				).needsPrompt,
			);

			if (!anyNeedsPrompt) {
				void batchCreateCardsFromNotesAction(
					ctx,
					chosen,
					ctx.settings.phantomCardListId,
					listNames.get(ctx.settings.phantomCardListId),
				);
			} else {
				if (lists.length === 0) {
					new Notice("No lists found on the Trello board.");
					return;
				}
				new ListPickerModal(ctx.app, lists, (list) => {
					void batchCreateCardsFromNotesAction(ctx, chosen, list.id, list.name, choices.boardOf(list.id));
				}).open();
			}
		};

		new PhantomNotePickerModal(ctx.app, candidateHandles, (choice) => {
			if (choice.type === "all") {
				void confirmIfEnabled(
					ctx,
					ctx.settings.confirmBatchCreate,
					`Create Trello cards for ALL ${choice.count} phantom note(s)?`,
					"Create all",
					() => runBatchCreateCards(candidateHandles),
				);
			} else if (choice.type === "select") {
				new MultiSelectPickerModal(
					ctx.app,
					"Create cards — select notes",
					candidateHandles,
					(c) => `${c.note.basename} (${c.note.folder || "root"}) [${c.kind}]`,
					"Create selected",
					(selected) => {
						if (selected.length > 0) runBatchCreateCards(selected);
					},
				).open();
			} else {
				const single = choice.candidate;
				const dest = resolvePhantomCardDestination(
					single.note.folder,
					ctx.settings.mappings,
					ctx.settings.phantomCardListId,
					ctx.settings.phantomNotePreferFolderMapping,
					ctx.settings.locationAllowSubfolders,
				);
				if (!dest.needsPrompt) {
					void createCardFromNoteAction(ctx, single.note, dest.listId, listNames.get(dest.listId));
				} else {
					if (lists.length === 0) {
						new Notice("No lists found on the Trello board.");
						return;
					}
					new ListPickerModal(ctx.app, lists, (list) => {
						void createCardFromNoteAction(ctx, single.note, list.id, list.name, choices.boardOf(list.id));
					}).open();
				}
			}
		}).open();

		return `Found ${candidates.length} phantom note(s) — choose an action in the dialog.`;
	});
}
