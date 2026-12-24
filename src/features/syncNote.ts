import {
	DEFAULT_ATTACHMENTS_KEY,
	DEFAULT_ATTACHMENTS_LOCAL_FORMAT,
	DEFAULT_COVER_KEY,
	DEFAULT_COVER_LOCAL_FORMAT,
	DEFAULT_LINKED_CARDS_KEY,
	DEFAULT_PREFER_LOCAL_ATTACHMENTS,
	DEFAULT_PREFER_LOCAL_COVER,
	DEFAULT_SYNC_ATTACHMENTS,
	DEFAULT_SYNC_CARD_COVER,
	DEFAULT_SYNC_LINKED_CARDS,
	coverImageUrl,
	formatAttachmentsRef,
	formatLinkedCardsRef,
	formatLocalLink,
	parseAttachmentsRef,
	parseLinkedCardsRef,
	type CoverLocalFormat,
} from "../core/attachmentRef";
import {
	planCardAttachmentPaths,
	type AttachmentsDestination,
	type AttachmentsDownloadScope,
} from "../core/attachmentPath";
import { DEFAULT_CHECKLIST_HEADING, DEFAULT_SYNC_CHECKLISTS } from "../core/checklistRef";
import { DEFAULT_DUE_KEY, formatDueRef, parseDueRef } from "../core/dueRef";
import { errorMessage } from "../core/errorMessage";
import type { OperationGuard } from "../core/operationGuard";
import { sanitizeFileName, uniqueNotePath } from "../core/fileName";
import { DEFAULT_LABELS_KEY, formatLabelsRef, normalizeLabelName, parseLabelsRef, sameLabelSet } from "../core/labelRef";
import { DEFAULT_LABELS_SYNC_MODE, resolveLabelSync, type LabelSyncMode } from "../core/labelMerge";
import {
	DEFAULT_CUSTOM_FIELDS_KEY,
	DEFAULT_SYNC_CUSTOM_FIELDS,
	formatCustomFieldsRef,
	parseCustomFieldsRef,
	resolveCustomFields,
	type CustomFieldDefinitionLike,
} from "../core/customFieldRef";
import {
	DEFAULT_MEMBERS_KEY,
	DEFAULT_SYNC_MEMBERS,
	formatMembersRef,
	parseMembersRef,
	resolveMemberNames,
} from "../core/memberRef";
import { extractBody, insertChecklistSection, rawBody, replaceBody, splitChecklistSection } from "../core/noteBody";
import type { CardFateRules } from "../core/cardFate";
import { baseFromState, decideWithBase, type SyncBaseStore } from "../core/syncBase";
import { sidesFor, type ConflictPolicy, type SyncDecision, type SyncDirection } from "../core/syncDecision";
import type { TrelloCardUpdateAction, TrelloCheckItemAction } from "../core/syncHistory";
import { buildCardIndex, resolveAttachments } from "./attachmentSync";
import { downloadAttachments } from "./attachmentDownload";
import { checklistStates, checklistsDiffer, resolveChecklists, type ChecklistWinner } from "./checklistSync";
import { SAFE_ALIGN_CATEGORIES, conflictingMigrations, migrationConflictMessage, type AlignSettings } from "../core/staleProperties";
import { alignNote } from "./alignNotes";
import type { CardRefStore, NoteHandle, VaultGateway, WriteOptions } from "../obsidian/gateway";
import { applyNoteFate, isUnderAny } from "./noteFate";
import { decideNoteFate, type CardChange } from "../core/cardFate";
import {
	applyLabelsToProperties,
	labelsFromProperties,
	mappedLabelIds,
	type LabelPropertyDirection,
	type LabelPropertyMapping,
} from "../core/labelProperty";
import { NO_CARD_REASON } from "../core/syncTally";
import {
	TrelloError,
	type CardIncludes,
	type TrelloAttachment,
	type TrelloCard,
	type TrelloChecklist,
	type TrelloClient,
	type TrelloCustomFieldDefinition,
	type TrelloLabel,
	type TrelloMember,
} from "../trello/client";

export interface NoteSyncOptions {
	/** Longest note base name produced from a card title (setting `noteNameMaxLength`). */
	maxNameLength?: number;
	policy: ConflictPolicy;
	marginMs: number;
	/** Whether the note file name and the card title follow each other. */
	syncTitle: boolean;
	/** Whether the note body and the card description follow each other. Defaults to true. */
	syncDescription?: boolean;
	/** Whether the note frontmatter due date and the card due follow each other. Defaults to true. */
	syncDue?: boolean;
	/** Whether labels are synchronized. Defaults to true. */
	syncLabels?: boolean;
	dryRun: boolean;
	/** Explicit user choice, bypassing timestamps entirely. */
	force?: "pull" | "push";
	/**
	 * What genuinely distinguishes "Overwrite this note with its card / Overwrite the card with this note" from the
	 * plain "Pull/Push (active note)" commands — both pass `force`, but only
	 * the "Force" ones also pass `bypassConflict: true`. Without it, `force`
	 * still picks the direction whenever `decideSync` found a one-directional
	 * change, but a genuine `"conflict"` (both sides changed within the margin)
	 * is left as `"conflict"` rather than silently overwritten. `undefined`
	 * behaves as `false`.
	 */
	bypassConflict?: boolean;
	/** `undefined` behaves as `"merge"` — the non-destructive default. */
	labelsSyncMode?: LabelSyncMode;
	/** `undefined` behaves as `DEFAULT_DUE_KEY`. */
	dueFrontmatterKey?: string;
	/** `undefined` behaves as `DEFAULT_LABELS_KEY`. */
	labelsFrontmatterKey?: string;
	/** Label -> property mappings (already narrowed to the active rows); absent = the feature is off. */
	labelProperties?: { direction: LabelPropertyDirection; removeValues: boolean; mappings: LabelPropertyMapping[]; /** The board the label ids belong to (the default board): a card of another board is left out. Absent = every card. */ boardId?: string };
	/** Pull-only, on by default (`undefined` behaves as `true`) — see `DEFAULT_SYNC_ATTACHMENTS` for its request cost. */
	syncAttachments?: boolean;
	/** `undefined` behaves as `DEFAULT_ATTACHMENTS_KEY`. */
	attachmentsFrontmatterKey?: string;
	/** `undefined` behaves as `DEFAULT_LINKED_CARDS_KEY`. */
	linkedCardsFrontmatterKey?: string;
	/** Only meaningful when `syncAttachments` is on — resolves a card-link attachment to a wikilink. `undefined` behaves as `DEFAULT_SYNC_LINKED_CARDS`. */
	syncLinkedCards?: boolean;
	/** See `DEFAULT_SYNC_CHECKLISTS` for its request cost. `undefined` behaves as `true`. */
	syncChecklists?: boolean;
	/** `undefined` behaves as `DEFAULT_CHECKLIST_HEADING`. */
	checklistHeading?: string;
	/** Pull-only, no extra Trello request (`cover` rides the already-fetched card). `undefined` behaves as `DEFAULT_SYNC_CARD_COVER`. */
	syncCardCover?: boolean;
	/** `undefined` behaves as `DEFAULT_COVER_KEY`. */
	coverFrontmatterKey?: string;
	/** `undefined` behaves as `DEFAULT_PREFER_LOCAL_COVER` (false). */
	preferLocalCover?: boolean;
	/** `undefined` behaves as `DEFAULT_COVER_LOCAL_FORMAT` ("vault-path"). */
	coverLocalFormat?: CoverLocalFormat;
	/** Off by default — downloads uploaded (non-link) attachments into the vault. */
	downloadAttachments?: boolean;
	/** On by default when `downloadAttachments` is enabled — replaces remote Trello URLs in `attachmentsFrontmatterKey` with local vault links once present on disk. */
	preferLocalAttachments?: boolean;
	/** `undefined` behaves as `DEFAULT_ATTACHMENTS_LOCAL_FORMAT` ("vault-path"). */
	attachmentsLocalFormat?: CoverLocalFormat;
	/** `undefined` behaves as `"note-folder"`. */
	attachmentsDestination?: AttachmentsDestination;
	/** Required (non-empty) only when `attachmentsDestination` is `"global-folder"`. */
	attachmentsFolder?: string;
	/** `"cover-only"` restricts a download run to the card's cover attachment. `undefined` behaves as `"all"`. */
	attachmentsDownloadScope?: AttachmentsDownloadScope;
	/** Optional per-run cache mapping card-link shortLinks to full Trello card ids. */
	shortLinkCache?: Map<string, string>;
	/** `undefined` behaves as `DEFAULT_CARD_REF_KEY`. */
	cardRefFrontmatterKey?: string;
	/**
	 * Fetches a url's bytes, `null` on failure — only consulted when
	 * `downloadAttachments` is on. Bundled into options rather than threaded as
	 * its own parameter through `syncFolder`/`syncVault`: it's off by default,
	 * so every other caller of those two engines is unaffected by its absence.
	 */
	fetchBinary?: (url: string, signal?: AbortSignal) => Promise<ArrayBuffer | null>;
	/**
	 * Called once per Trello write this sync performs, with everything needed to
	 * invert it later. Bundled into options like `fetchBinary` above: history
	 * recording is opt-in, so every other caller is unaffected by its absence.
	 */
	onTrelloWrite?: (action: TrelloCardUpdateAction | TrelloCheckItemAction) => void;
	/** No extra Trello request per note — the board's member directory is fetched once per run, see `cardIndex`'s own pattern. `undefined` behaves as `DEFAULT_SYNC_MEMBERS`. */
	syncMembers?: boolean;
	/** `undefined` behaves as `DEFAULT_MEMBERS_KEY`. */
	membersFrontmatterKey?: string;
	/** No extra Trello request per note — custom-field values ride the already-fetched card, and the board's field-definition directory is fetched once per run, see `cardIndex`'s own pattern. `undefined` behaves as `DEFAULT_SYNC_CUSTOM_FIELDS`. */
	syncCustomFields?: boolean;
	/** `undefined` behaves as `DEFAULT_CUSTOM_FIELDS_KEY`. */
	customFieldsFrontmatterKey?: string;
	/**
	 * Asks for attachments/checklists inside the card request itself instead of one
	 * extra request per card. `undefined` behaves as `true`; `false` restores the
	 * per-card requests. A card fetched without them always falls back to its own request.
	 */
	fetchCardDetailsWithCards?: boolean;
	/**
	 * Shared by every operation running at the same time: two of them reaching the same
	 * card take turns instead of overwriting each other. Absent (tests, headless callers):
	 * no locking, exactly as before.
	 */
	guard?: OperationGuard;
	/** What to do with a note whose card was archived or deleted. Absent: the note is left alone, as before the rules existed. */
	cardFate?: CardFateRules;
	/** Every frontmatter key an "unlink" removes — see `core/trelloProperties.ts`. */
	trelloPropertyKeys?: readonly string[];
	/** List id → folder it is mapped to; where a note follows its card when the card changes list. */
	mappedFolderByListId?: ReadonlyMap<string, string>;
	/** Folders whose notes must never be trashed, whatever the global choice ("Never trash notes in this folder"). */
	trashBlockedFolders?: string[];
	/** A card taken out of the archive brings its note back from the archive folder into its list's folder. */
	archiveRestoreOnUnarchive?: boolean;
	/** On by default — prunes safe stale frontmatter properties during card syncs with 0 additional Trello requests. */
	cleanUpDuringSync?: boolean;
	writeTrelloPluginNoteId?: boolean;
	labelPropertySync?: boolean;
	labelPropertyMappings?: readonly { key: string; values: readonly string[] }[];
	obsoleteLabelPropertyKeys?: readonly string[];
	keyMigrations?: Record<string, string>;
	/**
	 * What each linked pair looked like after its last successful sync — with it, every field is decided from what
	 * changed since, not from the two modification times. Absent (setting off, tests, headless callers): the
	 * modification-time rule alone, exactly as before the bases existed.
	 */
	syncBase?: SyncBaseStore;
	/** Optional hook called whenever a note sync ends in a conflict, reporting the note's vault path. */
	onConflict?: (notePath: string) => void;
	/**
	 * When a folder or vault pass started reading its cards (epoch ms). A pair whose base was recorded after that was
	 * synced by another operation meanwhile: the card copy in hand is stale, so the pair is left for the next pass.
	 */
	cardsFetchedAt?: number;
}

/**
 * Which card details the card request should carry for these options — `undefined`
 * when none is needed (feature off, dry run, or `fetchCardDetailsWithCards: false`).
 * Shared by `syncNote`, `syncFolder` and `syncVault` so the rule lives once.
 */
export function cardIncludesFor(options: NoteSyncOptions): CardIncludes | undefined {
	if (options.fetchCardDetailsWithCards === false || options.dryRun) return undefined;
	const attachments = (options.syncAttachments ?? DEFAULT_SYNC_ATTACHMENTS) || options.downloadAttachments === true;
	const checklists = options.syncChecklists ?? DEFAULT_SYNC_CHECKLISTS;
	return attachments || checklists ? { attachments, checklists } : undefined;
}

/** Checklists and their items in Trello's own order — an embedded list is not guaranteed to come back sorted. */
function orderedChecklists(checklists: TrelloChecklist[]): TrelloChecklist[] {
	const byPos = <T extends { pos?: number }>(a: T, b: T) => (a.pos ?? 0) - (b.pos ?? 0);
	return [...checklists]
		.sort(byPos)
		.map((checklist) => ({ ...checklist, checkItems: [...checklist.checkItems].sort(byPos) }));
}

export interface NoteSyncResult {
	direction: SyncDirection | "unlinked";
	renamed: boolean;
	/** The note after the operation — the path changes on rename. */
	note: NoteHandle;
	reason: string;
	/** Stale property keys pruned or migrated during in-stream alignment. */
	cleaned?: string[];
	/** Things the run's report should say about this note without it being an error (an old key left alone by the cleanup, say). */
	warnings?: string[];
}

/**
 * What a note and its already-fetched card need, without touching either side.
 * Shared by the sync engines and by the "resolve conflict" UI, which needs the
 * same decision just to know whether there is a conflict to show at all.
 */
/** The card's own label names — a nameless (color-only) label is never surfaced. */
function remoteLabelsOf(card: TrelloCard): string[] {
	return (card.labels ?? []).map((label) => label.name).filter((name) => name.trim() !== "");
}

export function decideForCard(
	note: Pick<NoteHandle, "basename" | "mtime">,
	card: TrelloCard,
	localBody: string,
	options: Pick<
		NoteSyncOptions,
		"policy" | "marginMs" | "labelsSyncMode" | "syncTitle" | "maxNameLength" | "syncDescription" | "syncDue" | "syncLabels" | "syncBase" | "force"
	>,
	localDue: string | null,
	localLabels: string[] = [],
	checklistsChanged = false,
): SyncDecision {
	const remoteMtime = new Date(card.dateLastActivity).getTime();
	if (!Number.isFinite(remoteMtime)) {
		throw new Error(
			`Card "${card.name}" (${card.id}) has an unreadable dateLastActivity: "${card.dateLastActivity}" — refusing to guess a sync direction.`,
		);
	}
	const input = {
		localTitle: note.basename,
		localBody,
		localMtime: note.mtime,
		localDue,
		localLabels,
		remoteTitle: card.name,
		remoteBody: card.desc ?? "",
		remoteMtime,
		remoteDue: card.due,
		remoteLabels: remoteLabelsOf(card),
		labelsSyncMode: options.labelsSyncMode,
		syncTitle: options.syncTitle,
		maxNameLength: options.maxNameLength,
		syncDescription: options.syncDescription,
		syncDue: options.syncDue,
		syncLabels: options.syncLabels,
		checklistsChanged,
		policy: options.policy,
		marginMs: options.marginMs,
	};
	const base = options.syncBase?.get(card.id);
	// A forced pull/push overwrites the checklists as a whole, whatever the items' own base says.
	return decideWithBase({ ...input, checklistsByItem: !options.force && base?.checkItems !== undefined }, base);
}

/**
 * Resolve label names to board ids, logging (not throwing) on a name with no match. The ids go out as the
 * card's FULL label set, so what the card already carries (`held`) must survive: a label it holds keeps its id
 * when two board labels share a name, and a nameless (color-only) one, which no list of names can mention, is kept.
 */
function resolveLabelIds(names: string[], boardLabels: TrelloLabel[], held: TrelloLabel[] = []): string[] {
	const ids: string[] = [];
	for (const name of names) {
		const sameName = (label: TrelloLabel) => normalizeLabelName(label.name) === normalizeLabelName(name);
		const match = held.find(sameName) ?? boardLabels.find(sameName);
		if (match) ids.push(match.id);
		else console.warn(`[trello-vault-sync] Label "${name}" has no match on the Trello board — left unassigned.`);
	}
	for (const label of held) if (label.name.trim() === "") ids.push(label.id);
	return [...new Set(ids)];
}

/**
 * A note write that only copies Trello data into the note. It is not a local edit, so it must not move the
 * note's mtime: the next cycle would read it as "the note is newer" and push a stale body over the card.
 */
const COPY_FROM_TRELLO: WriteOptions = { keepMtime: true };

/** Write a resolved label list into a note's frontmatter, deleting the key when empty. */
async function writeLocalLabels(
	vault: VaultGateway,
	note: NoteHandle,
	labels: string[],
	labelsKey: string,
): Promise<void> {
	await vault.writeFrontmatter(
		note,
		(frontmatter) => {
			const formatted = formatLabelsRef(labels);
			if (formatted === null) delete frontmatter[labelsKey];
			else frontmatter[labelsKey] = formatted;
		},
		COPY_FROM_TRELLO,
	);
}

/**
 * Keeps mapped note properties and the card's labels in step. The decided direction says who wins removals
 * (pull: the card, push: the note); otherwise - skip, conflict - the two only ever grow towards each other.
 * Writes the note's frontmatter itself; the card's label set is only computed, from `labelIds` (the set the
 * earlier label step left), and returned for the caller to write once. `ids` is null when nothing changes.
 */
async function convergeLabelProperties(
	vault: VaultGateway,
	note: NoteHandle,
	card: TrelloCard,
	config: NonNullable<NoteSyncOptions["labelProperties"]>,
	direction: string,
	labelIds: string[],
	signal?: AbortSignal,
): Promise<{ wroteNote: boolean; ids: string[] | null }> {
	const { mappings, removeValues } = config;
	if (card.labels === undefined) return { wroteNote: false, ids: null }; // labels not fetched: absent is not the same as empty
	const cardIds = new Set(card.labels.map((label) => label.id));
	const frontmatter = { ...(vault.readFrontmatter(note) ?? {}) };
	const toNote = config.direction !== "to-trello";
	const toTrello = config.direction !== "to-note";
	let wroteNote = false;

	if (toNote && direction !== "push") {
		const next = { ...frontmatter };
		if (applyLabelsToProperties(next, cardIds, mappings, removeValues && direction === "pull")) {
			await vault.writeFrontmatter(
				note,
				(fm) => {
					applyLabelsToProperties(fm, cardIds, mappings, removeValues && direction === "pull");
				},
				COPY_FROM_TRELLO,
			);
			wroteNote = true;
		}
	}
	let ids: string[] | null = null;
	if (toTrello && direction !== "pull" && !signal?.aborted) {
		const wanted = labelsFromProperties(frontmatter, mappings);
		const mapped = mappedLabelIds(mappings);
		const nextIds = labelIds.filter((id) => !mapped.has(id) || wanted.has(id) || !(removeValues && direction === "push"));
		for (const id of wanted) if (!nextIds.includes(id)) nextIds.push(id);
		if (nextIds.length !== labelIds.length || nextIds.some((id) => !labelIds.includes(id))) ids = nextIds;
	}
	return { wroteNote, ids };
}

/** Resolve a label list to the card's board's ids — one `getBoardLabels` call, shared by every push path. */
async function resolveLabelIdsForCard(
	client: TrelloClient,
	card: TrelloCard,
	labels: string[],
	signal?: AbortSignal,
): Promise<string[]> {
	const boardLabels = await client.getBoardLabels(card.idBoard, signal);
	return resolveLabelIds(labels, boardLabels, card.labels);
}

/**
 * The ids to write for these names, or `null` when the card already carries exactly that set: no write, no new activity on the card.
 * `propertyOwned` are the labels a mapped property owns: a name left in the list never adds one the card does not hold.
 */
async function labelIdsToWrite(
	client: TrelloClient,
	card: TrelloCard,
	labels: string[],
	signal?: AbortSignal,
	propertyOwned: ReadonlySet<string> = new Set(),
): Promise<string[] | null> {
	const heldIds = (card.labels ?? []).map((label) => label.id);
	const ids = (await resolveLabelIdsForCard(client, card, labels, signal)).filter((id) => !propertyOwned.has(id) || heldIds.includes(id));
	// Ids are lowercase hex, so the name comparison is exact for them too.
	return sameLabelSet(ids, heldIds) ? null : ids;
}

/**
 * Converges labels in `merge` mode: both sides move to their union, independently
 * of whatever direction was decided for title/body/due — a name typed on either
 * side is never lost. No-op under `overwrite` mode, where labels instead ride
 * the pull/push branches below like `due` does. Writes the note's side itself; the
 * card's side is only resolved to ids (null when nothing to send), for the caller to write once.
 * `propertyOwned`: see `labelIdsToWrite` - without it, the name `trello_labels` keeps after a property removal put the label back.
 */
async function convergeLabelsOnMerge(
	vault: VaultGateway,
	client: TrelloClient,
	note: NoteHandle,
	card: TrelloCard,
	localLabels: string[],
	remoteLabels: string[],
	labelsKey: string,
	propertyOwned: ReadonlySet<string>,
	signal?: AbortSignal,
): Promise<{ wroteLocal: boolean; ids: string[] | null }> {
	const { nextLocal, nextRemote } = resolveLabelSync(localLabels, remoteLabels, "merge", "pull");
	const wroteLocal = nextLocal !== null && !signal?.aborted;
	if (wroteLocal) await writeLocalLabels(vault, note, nextLocal, labelsKey);
	const ids = nextRemote !== null && !signal?.aborted ? await labelIdsToWrite(client, card, nextRemote, signal, propertyOwned) : null;
	return { wroteLocal, ids };
}

/** The fields one `updateCard` call can carry. */
type CardFieldUpdate = { name?: string; desc?: string; due?: string | null; idLabels?: string[] };

/** One `updateCard` call, recorded for the sync history with what it replaced. */
async function writeCardFields(
	client: TrelloClient,
	note: NoteHandle,
	card: TrelloCard,
	fields: CardFieldUpdate,
	onTrelloWrite: NoteSyncOptions["onTrelloWrite"],
	signal?: AbortSignal,
): Promise<void> {
	if (Object.keys(fields).length === 0) return;
	await client.updateCard(card.id, fields, signal);
	if (!onTrelloWrite) return;
	const previous: TrelloCardUpdateAction["previous"] = {};
	if (fields.name !== undefined) previous.name = card.name;
	if (fields.desc !== undefined) previous.desc = card.desc;
	if (fields.due !== undefined) previous.due = card.due;
	if (fields.idLabels !== undefined) previous.idLabels = (card.labels ?? []).map((label) => label.id);
	onTrelloWrite({ kind: "trello-card", path: note.path, cardId: card.id, previous, written: fields });
}

/** Order-sensitive equality — attachment/linked-card lists follow Trello's own order, never sorted. */
function sameOrderedList(a: string[], b: string[]): boolean {
	return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * Logs a best-effort failure from a `converge*` step, unless it was the
 * aborting signal itself that caused the failure — a cancelled undo/sync is
 * not an error, and warning about it would be misleading (constat 5 of the
 * 2026-09-14 manual test).
 */
function warnUnlessAborted(signal: AbortSignal | undefined, message: string): void {
	if (!signal?.aborted) console.warn(message);
}

/** Returns the card's attachments, fetching them once and caching them on the card object. */
async function ensureCardAttachments(
	client: TrelloClient,
	card: TrelloCard,
	signal?: AbortSignal,
): Promise<TrelloAttachment[]> {
	if (card.attachments) return card.attachments;
	const attachments = await client.getCardAttachments(card.id, signal);
	card.attachments = attachments;
	return attachments;
}

/**
 * Converges a note's attachment-derived frontmatter (plain urls or local vault
 * links + linked-card wikilinks) from the card's current attachments. Pull-only,
 * independent of whatever direction was decided for title/body/due — same hook
 * point as `convergeLabelsOnMerge`, runs even when that direction is "skip"/"conflict".
 * The attachment list rides the card when it was fetched with them
 * (`cardIncludesFor`) or cached by an earlier download/cover step, otherwise it
 * costs its own Trello request; either way a failure is treated as best-effort.
 */
async function convergeAttachments(
	vault: VaultGateway,
	client: TrelloClient,
	note: NoteHandle,
	card: TrelloCard,
	cardIndex: Map<string, NoteHandle>,
	attachmentsKey: string,
	linkedCardsKey: string,
	syncLinkedCards: boolean,
	localAttachments?: {
		enabled: boolean;
		format: CoverLocalFormat;
		destination: AttachmentsDestination;
		globalFolder: string;
	},
	shortLinkCache?: Map<string, string>,
	signal?: AbortSignal,
): Promise<boolean> {
	try {
		if (signal?.aborted) return false;
		const attachments = await ensureCardAttachments(client, card, signal);
		const localOptions = localAttachments?.enabled
			? {
					format: localAttachments.format,
					plannedPaths: planCardAttachmentPaths(attachments, {
						destination: localAttachments.destination,
						noteFolder: note.folder,
						globalFolder: localAttachments.globalFolder,
					}),
					exists: (path: string) => vault.binarySize(path) !== null,
				}
			: undefined;
		const { urls, linkedCards } = await resolveAttachments(
			client,
			card.id,
			cardIndex,
			signal,
			attachments,
			localOptions,
			shortLinkCache,
		);
		const frontmatter = vault.readFrontmatter(note);
		const currentUrls = parseAttachmentsRef(frontmatter?.[attachmentsKey]);
		const currentLinkedCards = syncLinkedCards ? parseLinkedCardsRef(frontmatter?.[linkedCardsKey]) : [];
		const nextLinkedCards = syncLinkedCards ? linkedCards : [];
		if (sameOrderedList(currentUrls, urls) && sameOrderedList(currentLinkedCards, nextLinkedCards)) return false;
		if (signal?.aborted) return false;

		await vault.writeFrontmatter(
			note,
			(fm) => {
				const formattedUrls = formatAttachmentsRef(urls);
				if (formattedUrls === null) delete fm[attachmentsKey];
				else fm[attachmentsKey] = formattedUrls;

				if (syncLinkedCards) {
					const formattedLinkedCards = formatLinkedCardsRef(linkedCards);
					if (formattedLinkedCards === null) delete fm[linkedCardsKey];
					else fm[linkedCardsKey] = formattedLinkedCards;
				}
			},
			COPY_FROM_TRELLO,
		);
		return true;
	} catch (error) {
		warnUnlessAborted(
			signal,
			`[trello-vault-sync] Could not sync attachments for card "${card.name}" (${card.id}): ${errorMessage(error)}`,
		);
		// A write interrupted by the failure may still have landed — never trust the caller's snapshot then.
		return true;
	}
}

/**
 * The card's checklists in Trello's order — from the card request when it carried them, otherwise one request.
 * `null` when there is none to read (dry run: no request is made) or the request fails: best-effort, logged
 * like every other step, never throws.
 */
async function loadChecklists(
	client: TrelloClient,
	card: TrelloCard,
	dryRun: boolean,
	signal?: AbortSignal,
): Promise<TrelloChecklist[] | null> {
	try {
		if (card.checklists) return orderedChecklists(card.checklists);
		if (dryRun || signal?.aborted) return null;
		return orderedChecklists(await client.getCardChecklists(card.id, signal));
	} catch (error) {
		warnUnlessAborted(
			signal,
			`[trello-vault-sync] Could not sync checklists for card "${card.name}" (${card.id}): ${errorMessage(error)}`,
		);
		return null;
	}
}

interface ChecklistStep {
	/** The note may have changed (it is re-read before its next use). */
	stale: boolean;
	/** The check-item writes to Trello; resolves to whether every one of them went out. */
	pushCheckItems: () => Promise<boolean>;
	/** Every item's checked state as both sides show it once the step and its pushes are done — absent when the step failed or was cut short. */
	states?: Record<string, boolean>;
	/** The note's checklist section was rewritten. */
	wroteNote: boolean;
	/** How many check-item writes `pushCheckItems` will send. */
	pushCount: number;
}

/**
 * Converges a note's checklist section from the card's current checklists.
 * Same hook point and failure handling as `convergeAttachments` — never throws.
 * Runs on a pull or a push, and — when the pair has item states in its base — whenever the checklists differ:
 * a checklist-only difference is then settled item by item, not by a direction.
 *
 * `winner` says whose checked state an item known to both sides takes: the note's
 * on a push (sent to Trello via `resolveChecklists`'s `pushes`), the card's on a pull. `itemBase` (see
 * `SyncBase.checkItems`), when given, settles each item it knows by which side moved away from it instead.
 * Trello always wins which items/checklists exist, so the section is rewritten to
 * Trello's own structure — see `resolveChecklists` for the full reconciliation rule. `content` is the note's
 * current text, already read by the caller. Returns whether the note may have changed, and the
 * check-item writes to Trello as a step of their own: the caller decides when they go out.
 */
async function convergeChecklists(
	vault: VaultGateway,
	client: TrelloClient,
	note: NoteHandle,
	card: TrelloCard,
	remoteChecklists: TrelloChecklist[],
	winner: ChecklistWinner,
	itemBase: Record<string, boolean> | undefined,
	heading: string,
	content: string,
	onTrelloWrite: NoteSyncOptions["onTrelloWrite"],
	signal?: AbortSignal,
): Promise<ChecklistStep> {
	const failure = (error: unknown) =>
		warnUnlessAborted(
			signal,
			`[trello-vault-sync] Could not sync checklists for card "${card.name}" (${card.id}): ${errorMessage(error)}`,
		);
	let pushCheckItems = async (): Promise<boolean> => true;
	let pushCount = 0;
	try {
		if (signal?.aborted) return { stale: false, pushCheckItems, wroteNote: false, pushCount };
		const fullBody = rawBody(content);
		const { rest, checklistBlock, after } = splitChecklistSection(fullBody, heading);

		const { markdown, pushes } = resolveChecklists(remoteChecklists, checklistBlock, heading, winner, itemBase);
		const states = checklistStates(remoteChecklists, pushes);
		pushCount = pushes.length;
		const remoteStateById = new Map(
			remoteChecklists.flatMap((group) => group.checkItems.map((item) => [item.id, item.state] as const)),
		);

		pushCheckItems = async () => {
			try {
				for (const push of pushes) {
					if (signal?.aborted) return false;
					await client.updateCheckItemState(card.id, push.checkItemId, push.state, signal);
					const previousState = remoteStateById.get(push.checkItemId) ?? (push.state === "complete" ? "incomplete" : "complete");
					onTrelloWrite?.({
						kind: "trello-checkitem",
						path: note.path,
						cardId: card.id,
						checkItemId: push.checkItemId,
						previousState,
						writtenState: push.state,
					});
				}
				return true;
			} catch (error) {
				failure(error);
				return false;
			}
		};

		if (signal?.aborted) return { stale: false, pushCheckItems, wroteNote: false, pushCount };
		if (markdown === checklistBlock) return { stale: false, pushCheckItems, states, wroteNote: false, pushCount };
		const nextContent = replaceBody(content, insertChecklistSection(rest, markdown, after));
		if (nextContent === content) return { stale: false, pushCheckItems, states, wroteNote: false, pushCount };
		await vault.write(note, nextContent, COPY_FROM_TRELLO);
		return { stale: true, pushCheckItems, states, wroteNote: true, pushCount };
	} catch (error) {
		failure(error);
		return { stale: true, pushCheckItems, wroteNote: false, pushCount };
	}
}

/**
 * Converges a note's cover-image frontmatter key from the card's own cover —
 * pull-only, no network call of its own (`cover` rides the already-fetched
 * card), so unlike `convergeAttachments`/`convergeChecklists` this never needs
 * a try/catch around it. Deletes the key when the card has no image cover
 * (a plain color, or nothing set) instead of leaving a stale url behind.
 * When `preferLocalCover` is enabled and a matching downloaded cover exists in the
 * vault, writes its local link (vault path or wikilink) instead of the remote url.
 */
async function convergeCover(
	vault: VaultGateway,
	client: TrelloClient,
	note: NoteHandle,
	card: TrelloCard,
	coverKey: string,
	options?: {
		preferLocalCover?: boolean;
		coverLocalFormat?: CoverLocalFormat;
		attachmentsDestination?: AttachmentsDestination;
		attachmentsFolder?: string;
	},
	signal?: AbortSignal,
): Promise<boolean> {
	let desired: string | null = null;
	if (options?.preferLocalCover && card.cover?.idAttachment) {
		let attachments: TrelloAttachment[] | undefined;
		try {
			attachments = await ensureCardAttachments(client, card, signal);
		} catch (error) {
			warnUnlessAborted(
				signal,
				`[trello-vault-sync] Could not load attachments for cover of card "${card.name}" (${card.id}): ${client.redactOwnSecrets(errorMessage(error))}`,
			);
			attachments = undefined;
		}
		if (attachments) {
			const planned = planCardAttachmentPaths(attachments, {
				destination: options.attachmentsDestination ?? "note-folder",
				noteFolder: note.folder,
				globalFolder: options.attachmentsFolder ?? "",
			}).get(card.cover.idAttachment);
			if (planned?.ok && vault.binarySize(planned.path) !== null) {
				desired = formatLocalLink(planned.path, options.coverLocalFormat ?? DEFAULT_COVER_LOCAL_FORMAT);
			}
		}
	}
	if (desired === null) {
		desired = coverImageUrl(card.cover);
	}
	const current = vault.readFrontmatter(note)?.[coverKey];
	if (current === desired || (desired === null && current === undefined)) return false;
	if (signal?.aborted) return false;
	await vault.writeFrontmatter(
		note,
		(frontmatter) => {
			if (desired === null) delete frontmatter[coverKey];
			else frontmatter[coverKey] = desired;
		},
		COPY_FROM_TRELLO,
	);
	return true;
}

/** id → display name, preferring the full name (a member with none set falls back to their username). Exported so `syncFolder`/`syncVault` can build it once per run, the same way `attachmentSync.ts::buildCardIndex` is shared. */
export function buildMemberDirectory(members: readonly TrelloMember[]): Map<string, string> {
	return new Map(members.map((member) => [member.id, member.fullName.trim() || member.username]));
}

/**
 * Converges a note's assigned-members frontmatter key from the card's
 * `idMembers`, resolved against the board's member directory — pull-only,
 * like `convergeAttachments`. The directory is fetched once per run by the
 * caller (`syncFolder`/`syncVault`) and passed in; built lazily here (one
 * extra `getBoardMembers` call) only when omitted, e.g. a lone `syncNote`
 * call for a single note. Never throws.
 */
async function convergeMembers(
	vault: VaultGateway,
	client: TrelloClient,
	note: NoteHandle,
	card: TrelloCard,
	membersKey: string,
	directory?: Map<string, string>,
	signal?: AbortSignal,
): Promise<boolean> {
	try {
		if (signal?.aborted) return false;
		const table = directory ?? buildMemberDirectory(await client.getBoardMembers(card.idBoard, signal));
		const names = resolveMemberNames(card.idMembers ?? [], table, (id) =>
			console.warn(
				`[trello-vault-sync] Member "${id}" on card "${card.name}" (${card.id}) is no longer on the board — omitted.`,
			),
		);
		const current = parseMembersRef(vault.readFrontmatter(note)?.[membersKey]);
		if (sameOrderedList(current, names)) return false;
		if (signal?.aborted) return false;

		await vault.writeFrontmatter(
			note,
			(frontmatter) => {
				const formatted = formatMembersRef(names);
				if (formatted === null) delete frontmatter[membersKey];
				else frontmatter[membersKey] = formatted;
			},
			COPY_FROM_TRELLO,
		);
		return true;
	} catch (error) {
		warnUnlessAborted(
			signal,
			`[trello-vault-sync] Could not sync members for card "${card.name}" (${card.id}): ${errorMessage(error)}`,
		);
		return true;
	}
}

/** id → definition, with a "list" field's options pre-resolved to id→text — exported so `syncFolder`/`syncVault` can build it once per run, the same way `buildMemberDirectory` is shared. */
export function buildCustomFieldDefinitions(
	definitions: readonly TrelloCustomFieldDefinition[],
): Map<string, CustomFieldDefinitionLike> {
	return new Map(
		definitions.map((def) => [
			def.id,
			{
				id: def.id,
				name: def.name,
				type: def.type,
				options: def.options ? new Map(def.options.map((option) => [option.id, option.value.text])) : undefined,
			},
		]),
	);
}

/** Shallow key/value equality on a flat record — the custom-fields object never nests. */
function sameRecord(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
	const aKeys = Object.keys(a);
	const bKeys = Object.keys(b);
	return aKeys.length === bKeys.length && aKeys.every((key) => a[key] === b[key]);
}

/**
 * Converges a note's custom-fields frontmatter key from the card's
 * `customFieldItems`, resolved against the board's field-definition
 * directory — pull-only, like `convergeMembers`. No extra Trello request for
 * the values themselves (they ride the already-fetched card); only the
 * definition directory costs one request, fetched once per run by the caller
 * and passed in, or built lazily here when omitted. Never throws.
 */
async function convergeCustomFields(
	vault: VaultGateway,
	client: TrelloClient,
	note: NoteHandle,
	card: TrelloCard,
	customFieldsKey: string,
	definitions?: Map<string, CustomFieldDefinitionLike>,
	signal?: AbortSignal,
): Promise<boolean> {
	try {
		if (signal?.aborted) return false;
		const table = definitions ?? buildCustomFieldDefinitions(await client.getBoardCustomFields(card.idBoard, signal));
		const resolved = resolveCustomFields(card.customFieldItems ?? [], table, (id) =>
			console.warn(
				`[trello-vault-sync] Custom field "${id}" on card "${card.name}" (${card.id}) is no longer on the board — omitted.`,
			),
		);
		const current = parseCustomFieldsRef(vault.readFrontmatter(note)?.[customFieldsKey]);
		if (sameRecord(current, resolved)) return false;
		if (signal?.aborted) return false;

		await vault.writeFrontmatter(
			note,
			(frontmatter) => {
				const formatted = formatCustomFieldsRef(resolved);
				if (formatted === null) delete frontmatter[customFieldsKey];
				else frontmatter[customFieldsKey] = formatted;
			},
			COPY_FROM_TRELLO,
		);
		return true;
	} catch (error) {
		warnUnlessAborted(
			signal,
			`[trello-vault-sync] Could not sync custom fields for card "${card.name}" (${card.id}): ${errorMessage(error)}`,
		);
		return true;
	}
}

/**
 * Downloads the card's uploaded attachments into the vault — off by default.
 * Reuses the attachment list embedded in the card when present; otherwise its
 * own `getCardAttachments` call, independent of `syncAttachments`'s own fetch of
 * the same endpoint (two calls with both on, only when embedding is off).
 * Never throws — a failure here must not fail the rest of the note's sync.
 */
async function convergeAttachmentDownloads(
	vault: VaultGateway,
	client: TrelloClient,
	note: NoteHandle,
	card: TrelloCard,
	destination: AttachmentsDestination,
	globalFolder: string,
	scope: AttachmentsDownloadScope,
	fetchBinary: (url: string, signal?: AbortSignal) => Promise<ArrayBuffer | null>,
	signal?: AbortSignal,
): Promise<void> {
	try {
		if (signal?.aborted) return;
		// No image cover at all — nothing a "cover-only" run could ever download,
		// so skip the attachments fetch entirely rather than spending a Trello
		// request just to filter its result down to nothing.
		if (scope === "cover-only" && !card.cover?.idAttachment) return;
		const attachments = await ensureCardAttachments(client, card, signal);
		if (signal?.aborted) return;
		const dest = { destination, noteFolder: note.folder, globalFolder };
		const plannedPaths = planCardAttachmentPaths(attachments, dest);
		const toDownload =
			scope === "cover-only" ? attachments.filter((a) => a.id === card.cover?.idAttachment) : attachments;
		const result = await downloadAttachments(
			toDownload,
			dest,
			{
				binarySize: (path) => vault.binarySize(path),
				writeBinary: (path, data) => vault.writeBinary(path, data),
				fetchBinary: (url) => fetchBinary(url, signal),
				redact: (text) => client.redactOwnSecrets(text),
			},
			signal,
			plannedPaths,
		);
		for (const message of result.errors) {
			console.warn(`[trello-vault-sync] ${message}`);
		}
	} catch (error) {
		warnUnlessAborted(
			signal,
			`[trello-vault-sync] Could not download attachments for card "${card.name}" (${card.id}): ${client.redactOwnSecrets(errorMessage(error))}`,
		);
	}
}

/**
 * Sync one note against a card that has already been fetched. When another
 * operation is already syncing the same card, waits for it, then re-reads the
 * note's handle (its modification time — and maybe its path — changed meanwhile).
 */
export async function syncNoteWithCard(
	vault: VaultGateway & CardRefStore,
	client: TrelloClient,
	note: NoteHandle,
	card: TrelloCard,
	options: NoteSyncOptions,
	cardIndex?: Map<string, NoteHandle>,
	memberDirectory?: Map<string, string>,
	customFieldDefinitions?: Map<string, CustomFieldDefinitionLike>,
	signal?: AbortSignal,
): Promise<NoteSyncResult> {
	const { guard } = options;
	const changedMeanwhile = (): NoteSyncResult | null =>
		options.cardsFetchedAt !== undefined && (options.syncBase?.get(card.id)?.at ?? 0) > options.cardsFetchedAt
			? { direction: "skip", renamed: false, note, reason: "changed by another operation" }
			: null;
	if (!guard) {
		return changedMeanwhile() ?? syncNoteWithCardUnguarded(vault, client, note, card, options, cardIndex, memberDirectory, customFieldDefinitions, signal);
	}
	return guard.withKey(`card:${card.id}`, async () => {
		const current = vault.noteAt(note.path);
		// Renamed or removed by the operation that held the turn before us: nothing left to sync at this path.
		if (!current) return { direction: "skip" as const, renamed: false, note, reason: "changed by another operation" };
		const stale = changedMeanwhile();
		if (stale) return stale;
		return syncNoteWithCardUnguarded(vault, client, current, card, options, cardIndex, memberDirectory, customFieldDefinitions, signal);
	});
}

async function syncNoteWithCardUnguarded(
	vault: VaultGateway & CardRefStore,
	client: TrelloClient,
	note: NoteHandle,
	card: TrelloCard,
	options: NoteSyncOptions,
	/** Pre-built vault-wide card index for resolving card-link attachments — built lazily (one extra vault scan) when omitted. */
	cardIndex?: Map<string, NoteHandle>,
	/** Pre-built board member id→name directory — built lazily (one extra `getBoardMembers` call) when omitted. Shared by a run's every note, exactly like `cardIndex`. */
	memberDirectory?: Map<string, string>,
	/** Pre-built board custom-field definition directory — built lazily (one extra `getBoardCustomFields` call) when omitted. Shared by a run's every note, exactly like `memberDirectory`. */
	customFieldDefinitions?: Map<string, CustomFieldDefinitionLike>,
	signal?: AbortSignal,
): Promise<NoteSyncResult> {
	if (signal?.aborted) {
		return { direction: "skip", renamed: false, note, reason: "aborted" };
	}
	const dueKey = options.dueFrontmatterKey ?? DEFAULT_DUE_KEY;
	const labelsKey = options.labelsFrontmatterKey ?? DEFAULT_LABELS_KEY;
	const syncChecklists = options.syncChecklists ?? DEFAULT_SYNC_CHECKLISTS;
	const checklistHeading = options.checklistHeading ?? DEFAULT_CHECKLIST_HEADING;
	let content = await vault.read(note);
	// Always split off the checklist section, whether or not `syncChecklists` is
	// currently on: the heading marks plugin-managed content that was never part
	// of the Trello description, and a note can carry a leftover section from
	// when the toggle was on. Only the active reconciliation against Trello's
	// own checklists (below) is gated by the setting.
	const localBody = extractBody(content, checklistHeading);
	const localDue = parseDueRef(vault.readFrontmatter(note)?.[dueKey]);
	const localLabels = parseLabelsRef(vault.readFrontmatter(note)?.[labelsKey]);
	const remoteLabels = remoteLabelsOf(card);
	const labelsSyncMode = options.labelsSyncMode ?? DEFAULT_LABELS_SYNC_MODE;

	// Read before deciding: a checklist that differs is a change like any other, and it picks the direction.
	const remoteChecklists = syncChecklists ? await loadChecklists(client, card, options.dryRun, signal) : null;
	const checklistsChanged =
		remoteChecklists !== null &&
		checklistsDiffer(remoteChecklists, splitChecklistSection(rawBody(content), checklistHeading).checklistBlock, checklistHeading);

	const decision = decideForCard(note, card, localBody, options, localDue, localLabels, checklistsChanged);
	// `decision.direction === "skip"` only ever means "identical" (see
	// `core/syncDecision.ts`) — even a forced pull/push must not overwrite
	// either side, or bump a note's mtime, when there is genuinely nothing to
	// change (the "identical = no-op" guarantee force pull/push relies on).
	// A genuine `"conflict"` (both sides changed within the margin) is only
	// overridden by `force` when `bypassConflict` is also set — that's the one
	// real difference between "Overwrite this note with its card / Overwrite the card with this note" and the plain
	// "Pull/Push (active note)" commands (both pass `force`).
	const direction =
		decision.direction === "skip"
			? "skip"
			: decision.direction === "conflict" && !options.bypassConflict
				? "conflict"
				: (options.force ?? decision.direction);

	// A forced direction takes every field that differs, as it always did; otherwise each field goes the way the decision says (a `merge` has both).
	const sides = options.force && direction !== "skip" && direction !== "conflict" ? sidesFor(direction, decision) : decision.fields;
	const pulling = direction === "pull" || direction === "merge";
	const pushing = direction === "push" || direction === "merge";

	const syncDescription = options.syncDescription !== false;
	const syncDue = options.syncDue !== false;
	const syncLabels = options.syncLabels !== false;

	/**
	 * Labels-to-properties honours an explicit Pull/Push even when nothing else differs. `direction` is
	 * "skip" as soon as title, body and due date are identical, and a removal only travels on a push:
	 * without this, taking a mapped value out of the note was re-added from the card and the label never
	 * left it, whatever command was run.
	 */
	// The label ids of the rules are the default board's: another board's cards (whose ids differ) are left out.
	const labelRules =
		options.labelProperties && (options.labelProperties.boardId === undefined || card.idBoard === options.labelProperties.boardId)
			? options.labelProperties
			: undefined;
	const labelDirection = direction === "skip" ? (options.force ?? "skip") : direction;

	// Independent of the direction decided above for title/body/due — each step
	// below can write the note, and runs even when that direction ends up "skip"
	// — but never during a "conflict": a write from here moves one side's clock, and
	// the next cycle would read that as a win and overwrite the other side unasked.
	// `stale` tracks whether `content` may no longer match the file:
	// the checklist step and the pull branch rebuild the whole file from `content`,
	// and a stale snapshot would silently undo a write made before them. The note
	// is re-read only then — never after a step that wrote nothing.
	const writesAllowed = !options.dryRun && direction !== "conflict";
	let stale = false;
	// The card's label set once both label steps are done: they edit one list, written once, not two requests off the same snapshot.
	let nextLabelIds: string[] | null = null;
	if (syncLabels && writesAllowed && !signal?.aborted) {
		if (labelsSyncMode === "merge") {
			// Properties that flow to Trello own their mapped labels; with "to-note" only, the merge is still the way in.
			const propertyOwned = labelRules && labelRules.direction !== "to-note" ? mappedLabelIds(labelRules.mappings) : new Set<string>();
			const merged = await convergeLabelsOnMerge(vault, client, note, card, localLabels, remoteLabels, labelsKey, propertyOwned, signal);
			stale = stale || merged.wroteLocal;
			nextLabelIds = merged.ids;
		} else if (sides.labels === "push") {
			const { nextRemote } = resolveLabelSync(localLabels, remoteLabels, "overwrite", "push");
			if (nextRemote !== null) nextLabelIds = await labelIdsToWrite(client, card, nextRemote, signal);
		}
	}

	// shortcut: on a merge (some fields pulled, others pushed) mapped properties and the card's labels only grow towards each other, as on a skip; a removal travels on a plain pull or push, upgrade by taking the labels' own side.
	if (labelRules && writesAllowed && !signal?.aborted) {
		const currentIds = (card.labels ?? []).map((label) => label.id);
		const props = await convergeLabelProperties(vault, note, card, labelRules, labelDirection, nextLabelIds ?? currentIds, signal);
		stale = stale || props.wroteNote;
		nextLabelIds = props.ids ?? nextLabelIds;
	}

	// On a push the labels ride the card write below, and the check items go after it: if that write fails,
	// the card has not been touched, so the next cycle does not mistake it for the newer side and pull over the local edit.
	let pushCheckItems = async (): Promise<boolean> => true;
	if (nextLabelIds && !pushing && !signal?.aborted) {
		await writeCardFields(client, note, card, { idLabels: nextLabelIds }, options.onTrelloWrite, signal);
	}

	// Download binaries before syncing attachment/cover frontmatter so freshly fetched files replace remote URLs on the first pass.
	if (options.downloadAttachments && writesAllowed && !signal?.aborted) {
		if (options.fetchBinary) {
			await convergeAttachmentDownloads(
				vault,
				client,
				note,
				card,
				options.attachmentsDestination ?? "note-folder",
				options.attachmentsFolder ?? "",
				options.attachmentsDownloadScope ?? "all",
				options.fetchBinary,
				signal,
			);
		} else {
			console.warn(
				`[trello-vault-sync] Attachment download is enabled but no downloader was wired — skipped for "${card.name}".`,
			);
		}
	}

	const syncAttachments = options.syncAttachments ?? DEFAULT_SYNC_ATTACHMENTS;
	if (syncAttachments && writesAllowed && !signal?.aborted) {
		const attachmentsKey = options.attachmentsFrontmatterKey ?? DEFAULT_ATTACHMENTS_KEY;
		const linkedCardsKey = options.linkedCardsFrontmatterKey ?? DEFAULT_LINKED_CARDS_KEY;
		const syncLinkedCards = options.syncLinkedCards ?? DEFAULT_SYNC_LINKED_CARDS;
		const localEnabled =
			options.downloadAttachments === true && (options.preferLocalAttachments ?? DEFAULT_PREFER_LOCAL_ATTACHMENTS);
		const wrote = await convergeAttachments(
			vault,
			client,
			note,
			card,
			cardIndex ?? buildCardIndex(vault, vault.listNotes("")),
			attachmentsKey,
			linkedCardsKey,
			syncLinkedCards,
			{
				enabled: localEnabled,
				format: options.attachmentsLocalFormat ?? DEFAULT_ATTACHMENTS_LOCAL_FORMAT,
				destination: options.attachmentsDestination ?? "note-folder",
				globalFolder: options.attachmentsFolder ?? "",
			},
			options.shortLinkCache,
			signal,
		);
		stale = stale || wrote;
	}

	// Item states recorded after the last clean sync settle each item by the side that moved it; a forced pull/push overwrites the checklists as a whole.
	const itemBase = options.force ? undefined : options.syncBase?.get(card.id)?.checkItems;
	// Identical checklists: both sides agree on every item already. Otherwise the step below says what they end up as.
	let checkItems = remoteChecklists && !checklistsChanged ? checklistStates(remoteChecklists) : undefined;
	let checklistStep: Pick<ChecklistStep, "wroteNote" | "pushCount"> = { wroteNote: false, pushCount: 0 };
	if (remoteChecklists && (pulling || pushing || (itemBase !== undefined && checklistsChanged)) && writesAllowed && !signal?.aborted) {
		if (stale) {
			content = await vault.read(note);
			stale = false;
		}
		// shortcut: a merge has no single winner, so Trello's checked states win (nothing of the note's is pushed), until the items have a base to be decided on.
		const winner = direction === "push" ? "local" : "remote";
		const checklists = await convergeChecklists(vault, client, note, card, remoteChecklists, winner, itemBase, checklistHeading, content, options.onTrelloWrite, signal);
		stale = checklists.stale;
		pushCheckItems = checklists.pushCheckItems;
		checkItems = checklists.states;
		checklistStep = checklists;
	}

	const syncCardCover = options.syncCardCover ?? DEFAULT_SYNC_CARD_COVER;
	if (syncCardCover && writesAllowed && !signal?.aborted) {
		const wrote = await convergeCover(
			vault,
			client,
			note,
			card,
			options.coverFrontmatterKey ?? DEFAULT_COVER_KEY,
			{
				preferLocalCover: options.preferLocalCover ?? DEFAULT_PREFER_LOCAL_COVER,
				coverLocalFormat: options.coverLocalFormat ?? DEFAULT_COVER_LOCAL_FORMAT,
				attachmentsDestination: options.attachmentsDestination,
				attachmentsFolder: options.attachmentsFolder,
			},
			signal,
		);
		stale = stale || wrote;
	}

	const syncMembers = options.syncMembers ?? DEFAULT_SYNC_MEMBERS;
	if (syncMembers && writesAllowed && !signal?.aborted) {
		const wrote = await convergeMembers(
			vault,
			client,
			note,
			card,
			options.membersFrontmatterKey ?? DEFAULT_MEMBERS_KEY,
			memberDirectory,
			signal,
		);
		stale = stale || wrote;
	}

	const syncCustomFields = options.syncCustomFields ?? DEFAULT_SYNC_CUSTOM_FIELDS;
	if (syncCustomFields && writesAllowed && !signal?.aborted) {
		const wrote = await convergeCustomFields(
			vault,
			client,
			note,
			card,
			options.customFieldsFrontmatterKey ?? DEFAULT_CUSTOM_FIELDS_KEY,
			customFieldDefinitions,
			signal,
		);
		stale = stale || wrote;
	}

	let cleaned: string[] | undefined;
	let warnings: string[] | undefined;
	const shouldCleanUp = options.cleanUpDuringSync === true;
	if (shouldCleanUp && !signal?.aborted) {
		const alignSettings: AlignSettings = {
			cardRefFrontmatterKey: options.cardRefFrontmatterKey,
			syncDue,
			dueFrontmatterKey: dueKey,
			syncLabels,
			labelsFrontmatterKey: labelsKey,
			syncMembers: options.syncMembers ?? DEFAULT_SYNC_MEMBERS,
			membersFrontmatterKey: options.membersFrontmatterKey ?? DEFAULT_MEMBERS_KEY,
			syncCustomFields: options.syncCustomFields ?? DEFAULT_SYNC_CUSTOM_FIELDS,
			customFieldsFrontmatterKey: options.customFieldsFrontmatterKey ?? DEFAULT_CUSTOM_FIELDS_KEY,
			syncAttachments: options.syncAttachments ?? DEFAULT_SYNC_ATTACHMENTS,
			attachmentsFrontmatterKey: options.attachmentsFrontmatterKey ?? DEFAULT_ATTACHMENTS_KEY,
			syncLinkedCards: options.syncLinkedCards ?? DEFAULT_SYNC_LINKED_CARDS,
			linkedCardsFrontmatterKey: options.linkedCardsFrontmatterKey ?? DEFAULT_LINKED_CARDS_KEY,
			syncCardCover: options.syncCardCover ?? DEFAULT_SYNC_CARD_COVER,
			coverFrontmatterKey: options.coverFrontmatterKey ?? DEFAULT_COVER_KEY,
			writeTrelloPluginNoteId: options.writeTrelloPluginNoteId ?? false,
			syncChecklists,
			checklistHeading,
			labelPropertySync: options.labelPropertySync ?? false,
			labelPropertyMappings: options.labelPropertyMappings ?? [],
			obsoleteLabelPropertyKeys: options.obsoleteLabelPropertyKeys,
			keyMigrations: options.keyMigrations,
		};
		try {
			const changes = await alignNote(vault, note, SAFE_ALIGN_CATEGORIES, alignSettings, {
				dryRun: options.dryRun,
				keepMtime: true,
			});
			if (changes.length > 0) {
				cleaned = changes.flatMap((c) => c.keys);
				if (!options.dryRun) {
					stale = true;
				}
			}
			// Same wording as the batch cleanup: a migration the note's own value blocks is reported, not dropped in silence.
			const migrations = options.keyMigrations ?? {};
			const blocked = conflictingMigrations(vault.readFrontmatter(note) ?? {}, migrations);
			if (blocked.length > 0) warnings = blocked.map((oldKey) => migrationConflictMessage(oldKey, migrations[oldKey] ?? ""));
		} catch (error) {
			if (!signal?.aborted) {
				console.warn(`[trello-vault-sync] Could not clean up note "${note.path}": ${errorMessage(error)}`);
			}
		}
	}

	if (stale) content = await vault.read(note);

	const extra = {
		...(cleaned && cleaned.length > 0 ? { cleaned } : {}),
		...(warnings ? { warnings } : {}),
	};
	if (direction === "conflict") return { direction, renamed: false, note, reason: decision.reason, ...extra };

	if (options.dryRun) {
		// A checklist-only difference has no direction of its own: say what the boxes would do, not "up to date".
		let simulated: SyncDirection = direction;
		if (direction === "skip" && remoteChecklists && checklistsChanged) {
			const block = splitChecklistSection(rawBody(content), checklistHeading).checklistBlock;
			const { markdown, pushes } = resolveChecklists(remoteChecklists, block, checklistHeading, "remote", options.force ? undefined : options.syncBase?.get(card.id)?.checkItems);
			const wouldPull = markdown !== block;
			simulated = wouldPull && pushes.length > 0 ? "merge" : wouldPull ? "pull" : pushes.length > 0 ? "push" : "skip";
		}
		return { direction: simulated, renamed: false, note, reason: simulated === "skip" ? decision.reason : `${decision.reason} (simulation)`, ...extra };
	}

	if (signal?.aborted) {
		return { direction, renamed: false, note, reason: direction === "skip" ? decision.reason : `${decision.reason} (aborted)`, ...extra };
	}

	// On a merge the card write goes first: if it fails nothing in the note has been touched yet.
	if (pushing) {
		const fields: CardFieldUpdate = {};
		if (syncDescription && sides.body === "push") fields.desc = localBody;
		if (options.syncTitle && sides.title === "push") fields.name = note.basename;
		if (syncDue && sides.due === "push") fields.due = localDue;
		if (nextLabelIds) fields.idLabels = nextLabelIds;
		await writeCardFields(client, note, card, fields, options.onTrelloWrite, signal);
	}

	let current = note;
	let renamed = false;
	if (pulling) {
		if (syncDescription && sides.body === "pull") {
			// Same reasoning as `localBody` above: preserve a leftover checklist
			// section on pull regardless of `syncChecklists`, so turning the toggle
			// off never destroys it.
			const nextContent = replaceBody(content, card.desc ?? "", checklistHeading);
			if (nextContent !== content && !signal?.aborted) await vault.write(current, nextContent);
		}

		if (syncDue && sides.due === "pull" && !signal?.aborted) {
			await vault.writeFrontmatter(current, (frontmatter) => {
				const formatted = formatDueRef(card.due);
				if (formatted === null) delete frontmatter[dueKey];
				else frontmatter[dueKey] = formatted;
			});
		}

		if (syncLabels && labelsSyncMode === "overwrite" && sides.labels === "pull" && !signal?.aborted) {
			const { nextLocal } = resolveLabelSync(localLabels, remoteLabels, "overwrite", "pull");
			if (nextLocal !== null) await writeLocalLabels(vault, current, nextLocal, labelsKey);
		}

		// A merge renames only on a pulled title; a plain pull keeps its own rule (the note's name follows the card's).
		if (
			options.syncTitle &&
			(direction === "pull" || sides.title === "pull") &&
			sanitizeFileName(card.name, options.maxNameLength) !== current.basename &&
			!signal?.aborted
		) {
			const target = uniqueNotePath(
				current.folder,
				sanitizeFileName(card.name, options.maxNameLength),
				(path) => vault.exists(path),
				current.path,
			);
			if (target !== current.path) {
				current = await vault.rename(current, target);
				renamed = true;
			}
		}
	}

	// The check items go last: if the card write or the note write failed above, none of them has left yet.
	if (!(await pushCheckItems())) checkItems = undefined;

	// The one place a base is recorded: the pair was fully handled (not a conflict, a simulation, an abort or a failure,
	// all of which left above or threw), so what each side holds now is what was written, not what was read.
	// shortcut: the base is keyed by card, so two notes linked to the same card share one — the second's sync reads what the first recorded; upgrade by keying on the note path if such pairs prove common.
	if (options.syncBase && !signal?.aborted) {
		options.syncBase.set(
			card.id,
			baseFromState(
				{
					localTitle: sides.title === "pull" ? current.basename : note.basename,
					remoteTitle: sides.title === "push" ? note.basename : card.name,
					maxNameLength: options.maxNameLength,
					localBody: sides.body === "pull" ? (card.desc ?? "") : localBody,
					remoteBody: sides.body === "push" ? localBody : (card.desc ?? ""),
					localDue: sides.due === "pull" ? card.due : localDue,
					remoteDue: sides.due === "push" ? localDue : card.due,
					syncTitle: options.syncTitle,
					syncDescription,
					syncDue,
					// A checklist read that failed says nothing about the items: what was recorded stays true until a read succeeds.
					checkItems: checkItems ?? (syncChecklists && remoteChecklists === null ? options.syncBase.get(card.id)?.checkItems : undefined),
				},
				Date.now(),
			),
		);
	}
	// A checklist-only difference settled item by item has no direction of its own: report what actually travelled.
	const wentIn = pulling || (direction === "skip" && checklistStep.wroteNote);
	const wentOut = pushing || checklistStep.pushCount > 0;
	const reported = wentIn && wentOut ? "merge" : wentIn ? "pull" : wentOut ? "push" : direction;
	return { direction: reported, renamed, note: current, reason: decision.reason, ...extra };
}

/**
 * Applies the "card archived / deleted" rule to the open note instead of syncing it.
 * Reported as `direction: "unlinked"` with the reason, so the caller can tell the user what was done.
 */
async function noteWithGoneCard(
	vault: VaultGateway & CardRefStore,
	note: NoteHandle,
	cardId: string,
	change: CardChange,
	options: NoteSyncOptions,
): Promise<NoteSyncResult> {
	const rules = options.cardFate;
	if (!rules) return { direction: "skip", renamed: false, note, reason: `card ${change}` };
	const fate = decideNoteFate(change, rules, {
		mappedFolderOfNewList: null,
		trashAllowed: !isUnderAny(note, options.trashBlockedFolders ?? []),
	});
	const outcome = await applyNoteFate(vault, note, fate, {
		change,
		propertyKeys: options.trelloPropertyKeys ?? [],
		dryRun: options.dryRun,
		reporter: { log: () => {} }, // the caller reports `reason`
	});
	if (!options.dryRun) options.syncBase?.drop(cardId);
	return { direction: "unlinked", renamed: false, note: outcome.note, reason: outcome.message };
}

/** Sync one note, fetching its card first. */
export async function syncNote(
	vault: VaultGateway & CardRefStore,
	client: TrelloClient,
	note: NoteHandle,
	options: NoteSyncOptions,
	signal?: AbortSignal,
): Promise<NoteSyncResult> {
	// "skip", never "unlinked": a cancelled run has not established anything
	// about the note's card link, and `noteCommands.syncActive` reports
	// "unlinked" to the user as "Not linked to a Trello card."
	if (signal?.aborted) {
		return { direction: "skip", renamed: false, note, reason: "aborted" };
	}
	const ref = vault.getCardRef(note);
	if (!ref) {
		return { direction: "unlinked", renamed: false, note, reason: NO_CARD_REASON };
	}
	let card: TrelloCard;
	try {
		card = await client.getCard(ref.cardId, signal, cardIncludesFor(options));
	} catch (error) {
		if (options.cardFate && error instanceof TrelloError && error.status === 404) {
			return noteWithGoneCard(vault, note, ref.cardId, "deleted", options);
		}
		throw error;
	}
	if (card.closed === true && options.cardFate) return noteWithGoneCard(vault, note, ref.cardId, "archived", options);
	return syncNoteWithCard(vault, client, note, card, options, undefined, undefined, undefined, signal);
}
