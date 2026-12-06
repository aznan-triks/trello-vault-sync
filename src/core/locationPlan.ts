/**
 * Pure detection of linked notes sitting outside the folder mapped to their
 * Trello card's current list.
 */

export interface LocationNoteLike {
	path: string;
	basename: string;
	folder: string;
}

export interface LocationCardLike {
	id: string;
	idBoard: string;
	idList?: string;
	name: string;
	closed?: boolean;
}

export interface MisplacedNote<TNote extends LocationNoteLike = LocationNoteLike> {
	note: TNote;
	cardId: string;
	cardName: string;
	listId: string;
	listName: string;
	currentFolder: string;
	expectedFolder: string;
}

export interface MisplacedScanInput<TNote extends LocationNoteLike> {
	notes: readonly { note: TNote; cardId: string }[];
	cardsById: ReadonlyMap<string, LocationCardLike>;
	mappedFolderByListId: ReadonlyMap<string, string>;
	listNames: ReadonlyMap<string, string>;
	/** When set, only cards on this board are considered. */
	onlyBoardId?: string;
	/** When true, a note living in a subfolder of the mapped folder is treated as well-placed. */
	allowSubfolders: boolean;
}

/** True when `currentFolder` matches `expectedFolder` (or sits inside it when `allowSubfolders` is on). */
export function isFolderAligned(currentFolder: string, expectedFolder: string, allowSubfolders: boolean): boolean {
	if (currentFolder === expectedFolder) return true;
	if (!allowSubfolders) return false;
	if (expectedFolder === "") return true;
	return currentFolder.startsWith(`${expectedFolder}/`);
}

/** Returns linked notes whose active card belongs to a mapped Trello list, yet the note sits in another folder. */
export function findMisplacedNotes<TNote extends LocationNoteLike>(
	input: MisplacedScanInput<TNote>,
): MisplacedNote<TNote>[] {
	const misplaced: MisplacedNote<TNote>[] = [];
	const only = input.onlyBoardId || undefined;

	for (const { note, cardId } of input.notes) {
		const card = input.cardsById.get(cardId);
		if (!card || card.closed) continue;
		if (only !== undefined && card.idBoard !== only) continue;
		const listId = card.idList ?? "";
		const expectedFolder = input.mappedFolderByListId.get(listId);
		if (expectedFolder === undefined) continue;
		if (isFolderAligned(note.folder, expectedFolder, input.allowSubfolders)) continue;

		misplaced.push({
			note,
			cardId: card.id,
			cardName: card.name,
			listId,
			listName: input.listNames.get(listId) ?? "Unknown list",
			currentFolder: note.folder,
			expectedFolder,
		});
	}

	return misplaced;
}
