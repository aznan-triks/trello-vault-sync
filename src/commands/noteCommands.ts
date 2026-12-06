import { Notice } from "obsidian";
import type { NoteHandle } from "../obsidian/gateway";
import type { CommandContext } from "./context";
import { boardIdsForNote } from "./boardPick";
import { withHistoryRecording } from "./syncHistoryHelper";
import { cardLink } from "../core/cardViewModel";
import { formatDueRef, parseDueRef } from "../core/dueRef";
import { errorMessage } from "../core/errorMessage";
import { parseLabelsRef, sameLabelSet } from "../core/labelRef";
import { extractBody } from "../core/noteBody";
import { describeSyncOutcome, tallyNoteResult } from "../core/syncTally";
import { fetchBoardsCards } from "../features/boardIndex";
import { linkActiveNote, linkNoteToCard } from "../features/linkNote";
import { unlinkNote } from "../features/unlinkNote";
import { confirmIfEnabled } from "./confirmAction";
import { decideForCard, syncNote } from "../features/syncNote";
import { CardPickerModal } from "../ui/CardPickerModal";
import { ConflictModal, type ConflictMetadataDiff } from "../ui/ConflictModal";
import { ListPickerModal } from "../ui/ListPickerModal";

/**
 * `bypassConflict` is the one real difference between "Force pull/push
 * (active note)" (`forceSyncCommands.ts`, passes `true`) and the plain
 * "Pull/Push (active note)" commands (`registry.ts`, leave it `undefined` —
 * `syncNote.ts` treats that as `false`): both pass the same `force` direction,
 * but only the "Force" ones also overwrite a genuine conflict (both sides
 * changed within the margin) instead of reporting it. "Resolve conflict"
 * also passes `true` — the user already saw the conflict and picked a side,
 * so re-running the same `decideSync` conflict check would just report the
 * same conflict again instead of applying their choice.
 */
export async function syncActive(ctx: CommandContext, force?: "pull" | "push", bypassConflict?: boolean): Promise<void> {
	const note = ctx.activeNote();
	if (!ctx.ready() || !note) return;
	await syncNoteAt(ctx, note, force, bypassConflict);
}

/** Syncs one given note — the active-note commands and the "note changed" auto-sync trigger share it. */
export async function syncNoteAt(
	ctx: CommandContext,
	note: NoteHandle,
	force?: "pull" | "push",
	bypassConflict?: boolean,
): Promise<void> {
	await ctx.run(`Sync — ${note.basename}`, async (reporter, signal) => {
		reporter.setTotal(1);
		reporter.step(note.basename);
		return withHistoryRecording(ctx, note.path, async (vault, onTrelloWrite) => {
			const result = await syncNote(
				vault,
				ctx.client(reporter),
				note,
				{ ...ctx.noteOptions(force, bypassConflict), onTrelloWrite },
				signal,
			);
			tallyNoteResult(
				{ pulled: 0, pushed: 0, skipped: 0, renamed: 0, conflicts: 0 },
				result,
				(level, message) => reporter.log(level, message),
				note.basename,
			);
			if (result.direction === "unlinked") reporter.log("warn", "Not linked to a Trello card.");
			if (result.direction === "conflict") ctx.addConflictPath?.(note.path);
			else if (result.direction !== "unlinked") ctx.clearConflictPath?.(note.path);

			return describeSyncOutcome(result);
		});
	});
}

/** A link made by hand is not an edit: with `manualLinkCardWins` the card's content is pulled into the note, like an adopted note in a folder sync. */
async function pullAfterManualLink(ctx: CommandContext, note: NoteHandle): Promise<void> {
	// A base left from an earlier link of this card describes a pair that no longer exists: decide by the clocks until a sync records a fresh one.
	const cardId = ctx.vault.getCardRef(note)?.cardId;
	if (cardId) ctx.noteOptions().syncBase?.drop(cardId);
	if (ctx.settings.manualLinkCardWins) await syncNoteAt(ctx, note, "pull");
}

export async function linkActive(ctx: CommandContext): Promise<void> {
	const note = ctx.activeNote();
	if (!ctx.ready(true) || !note) return;

	let linked = false;
	await ctx.run(`Link — ${note.basename}`, async (reporter, signal) => {
		const result = await linkActiveNote(
			ctx.vault,
			ctx.client(reporter),
			note,
			{
				boardIds: boardIdsForNote(ctx, note),
				threshold: ctx.settings.similarityThreshold,
				containmentScore: ctx.settings.nameContainmentScore,
			},
			signal,
		);
		if (result.reason === "already-linked") return "This note is already linked to a card.";
		if (!result.linked) return "No card close enough to the note's title.";
		linked = true;
		return `Linked to "${result.card?.name}" (${Math.round(result.score * 100)}%).`;
	});
	if (linked) await pullAfterManualLink(ctx, note);
}

export async function unlinkActive(ctx: CommandContext): Promise<void> {
	const note = ctx.activeNote();
	if (!ctx.ready() || !note) return;
	const cardId = ctx.vault.getCardRef(note)?.cardId;
	if (!cardId) {
		new Notice("Not linked to a Trello card.");
		return;
	}
	await confirmIfEnabled(
		ctx,
		ctx.settings.confirmUnlink,
		`Remove the Trello properties from "${note.basename}"? The card is not touched.`,
		"Unlink",
		() =>
			ctx.run(`Unlink — ${note.basename}`, async () => {
				const keys = ctx.noteOptions().trelloPropertyKeys ?? [];
				const removed = await withHistoryRecording(ctx, note.path, (vault) => unlinkNote(vault, note, keys, ctx.settings.dryRun));
				// Nothing links the note to the card any more: what was recorded about the pair no longer describes anything.
				if (!ctx.settings.dryRun) ctx.noteOptions().syncBase?.drop(cardId);
				if (!ctx.settings.dryRun && cardId in ctx.settings.cardView.perCard) {
					// The card is no longer shown for this note: its per-card sections go with the link.
					Reflect.deleteProperty(ctx.settings.cardView.perCard, cardId);
					await ctx.saveSettings();
				}
				return `${ctx.settings.dryRun ? "[dry-run] " : ""}Removed ${removed.length} Trello propert${removed.length === 1 ? "y" : "ies"}.`;
			}),
	);
}

export async function linkActivePick(ctx: CommandContext): Promise<void> {
	const note = ctx.activeNote();
	if (!ctx.ready(true) || !note) return;

	await ctx.run(`Pick a card — ${note.basename}`, async (reporter, signal) => {
		const cards = await fetchBoardsCards(ctx.client(reporter), boardIdsForNote(ctx, note), signal);
		new CardPickerModal(ctx.app, cards, (card) => {
			const previous = ctx.vault.getCardRef(note)?.cardId;
			void linkNoteToCard(ctx.vault, note, card).then(
				async () => {
					if (previous && previous !== card.id) ctx.noteOptions().syncBase?.drop(previous);
					if (ctx.settings.showSuccessNotices) new Notice(`Linked to "${card.name}".`);
					await pullAfterManualLink(ctx, note);
				},
				(error) => {
					new Notice(`❌ ${errorMessage(error)}`);
					console.error("[trello-vault-sync]", error);
				},
			);
		}).open();
		return `${cards.length} card(s) loaded — pick one from the list.`;
	});
}

export async function resolveConflict(ctx: CommandContext): Promise<void> {
	const note = ctx.activeNote();
	if (!ctx.ready() || !note) return;
	await resolveConflictForNote(ctx, note);
}

/** Checks and opens the side-by-side comparison modal for one specific note. */
export async function resolveConflictForNote(ctx: CommandContext, note: NoteHandle): Promise<void> {
	if (!ctx.ready()) return;

	const ref = ctx.vault.getCardRef(note);
	if (!ref) {
		new Notice("Not linked to a Trello card.");
		return;
	}

	await ctx.run(`Check conflict — ${note.basename}`, async (reporter, signal) => {
		const card = await ctx.client(reporter).getCard(ref.cardId, signal);
		const localBody = extractBody(
			await ctx.vault.read(note),
			ctx.settings.checklistHeading,
		);
		const localDue = parseDueRef(ctx.vault.readFrontmatter(note)?.[ctx.settings.dueFrontmatterKey]);
		const localLabels = parseLabelsRef(ctx.vault.readFrontmatter(note)?.[ctx.settings.labelsFrontmatterKey]);
		const decision = decideForCard(
			note,
			card,
			localBody,
			ctx.noteOptions(),
			localDue,
			localLabels,
		);
		if (decision.direction !== "conflict") {
			ctx.clearConflictPath?.(note.path);
			return "No conflict on this note — nothing to resolve.";
		}

		const metadataDiffs: ConflictMetadataDiff[] = [];
		if (ctx.settings.syncTitle && note.basename !== card.name) {
			metadataDiffs.push({ label: "Title", localValue: note.basename, remoteValue: card.name });
		}
		if (ctx.settings.syncDue) {
			const localDueText = formatDueRef(localDue) ?? "";
			const remoteDueText = formatDueRef(card.due) ?? "";
			if (localDueText !== remoteDueText) {
				metadataDiffs.push({ label: "Due date", localValue: localDueText, remoteValue: remoteDueText });
			}
		}
		if (ctx.settings.syncLabels) {
			const remoteLabels = (card.labels ?? [])
				.map((label) => label.name.trim())
				.filter((name) => name !== "");
			if (!sameLabelSet(localLabels, remoteLabels)) {
				metadataDiffs.push({
					label: "Labels",
					localValue: localLabels.join(", "),
					remoteValue: remoteLabels.join(", "),
				});
			}
		}

		new ConflictModal(
			ctx.app,
			{ noteTitle: note.basename, localBody, remoteBody: card.desc ?? "", metadataDiffs },
			// The user just saw the conflict and picked a side — apply it, don't
			// report the same conflict back.
			(direction) => void syncNoteAt(ctx, note, direction, true),
		).open();
		return "Conflict found — resolve it in the dialog.";
	});
}

/** Opens a picker (or goes straight to the modal when only one) for notes that conflicted in the last sync. */
export async function reviewConflicts(ctx: CommandContext): Promise<void> {
	if (!ctx.ready()) return;
	const paths = ctx.lastRunConflictPaths ?? [];
	const liveNotes = paths
		.map((path) => ctx.vault.noteAt(path))
		.filter((note): note is NoteHandle => note !== null);

	if (liveNotes.length === 0) {
		new Notice("No unresolved conflicts recorded from recent syncs.");
		return;
	}

	const openAndResolve = async (note: NoteHandle): Promise<void> => {
		if (typeof ctx.app?.workspace?.openLinkText === "function") {
			await ctx.app.workspace.openLinkText(note.path, "", false);
		}
		await resolveConflictForNote(ctx, note);
	};

	if (liveNotes.length === 1 && liveNotes[0]) {
		await openAndResolve(liveNotes[0]);
		return;
	}

	new ListPickerModal(
		ctx.app,
		liveNotes.map((note) => ({ id: note.path, name: note.path })),
		(choice) => {
			const picked = liveNotes.find((note) => note.path === choice.id);
			if (picked) void openAndResolve(picked);
		},
		"Choose a conflicted note to resolve…",
	).open();
}

/** Opens the active note's linked Trello card in the browser or Trello desktop app (following `cardView.openLinksIn`). */
export function openActiveCardOnTrello(ctx: CommandContext): void {
	const note = ctx.activeNote();
	if (!note) return;
	const ref = ctx.vault.getCardRef(note);
	if (!ref) {
		new Notice("Not linked to a Trello card.");
		return;
	}
	const url = cardLink(`https://trello.com/c/${encodeURIComponent(ref.cardId)}`, ctx.settings.cardView.openLinksIn);
	window.open(url, "_blank", "noopener");
}

/** Copies the active note's linked Trello card HTTPS URL to the system clipboard. */
export function copyActiveCardUrl(ctx: CommandContext): void {
	const note = ctx.activeNote();
	if (!note) return;
	const ref = ctx.vault.getCardRef(note);
	if (!ref) {
		new Notice("Not linked to a Trello card.");
		return;
	}
	const url = `https://trello.com/c/${encodeURIComponent(ref.cardId)}`;
	void navigator.clipboard?.writeText(url).then(
		() => new Notice("Trello card URL copied to clipboard."),
		() => new Notice("Could not copy Trello card URL to clipboard."),
	);
}

export async function toggleDryRun(ctx: CommandContext): Promise<void> {
	ctx.settings.dryRun = !ctx.settings.dryRun;
	await ctx.saveSettings();
	new Notice(`Dry-run mode ${ctx.settings.dryRun ? "enabled" : "disabled"}.`);
}
