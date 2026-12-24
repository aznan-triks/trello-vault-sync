import type { PlannedNote } from "./folderPlan";
import { isFolderAligned } from "./locationPlan";
import type { MappingLookup } from "./orphanCardDestination";

export type PhantomCardDestination =
	| { needsPrompt: false; listId: string }
	| { needsPrompt: true };

const trimSlashes = (folder: string): string => folder.replace(/^\/+|\/+$/g, "");

/**
 * Returns the mapping covering `folder`: an exact match, or the longest mapped
 * ancestor folder when `allowSubfolders` is enabled.
 */
export function findMappingForFolder<T extends { folder: string }>(
	folder: string,
	mappings: readonly T[],
	allowSubfolders = true,
): T | undefined {
	const normalizedFolder = trimSlashes(folder);
	let best: T | undefined;
	let bestLength = -1;
	for (const candidate of mappings) {
		const normalizedCandidate = trimSlashes(candidate.folder);
		if (!isFolderAligned(normalizedFolder, normalizedCandidate, allowSubfolders)) continue;
		if (normalizedCandidate.length > bestLength) {
			best = candidate;
			bestLength = normalizedCandidate.length;
		}
	}
	return best;
}

/**
 * Resolves the destination Trello list for a phantom or unlinked note.
 *
 * Rules:
 * - If `preferFolderMapping` is true and a mapping covers the note's folder, that list is used.
 * - Otherwise, if `fallbackListId` is set, it is used directly (e.g. the "unorganized" list).
 * - If `fallbackListId` is not set, but a mapping covers the folder, that list is used.
 * - If neither is available, the user needs to be prompted.
 */
export function resolvePhantomCardDestination(
	noteFolder: string | undefined,
	mappings: readonly MappingLookup[],
	fallbackListId: string,
	preferFolderMapping = false,
	allowSubfolders = true,
): PhantomCardDestination {
	const folder = noteFolder ?? "";
	const usableMappings = mappings.filter((candidate) => candidate.listId.trim() !== "");
	if (preferFolderMapping) {
		const mapping = findMappingForFolder(folder, usableMappings, allowSubfolders);
		if (mapping) {
			return { needsPrompt: false, listId: mapping.listId };
		}
	}
	if (fallbackListId.trim() !== "") {
		return { needsPrompt: false, listId: fallbackListId };
	}
	const mapping = findMappingForFolder(folder, usableMappings, allowSubfolders);
	if (mapping) {
		return { needsPrompt: false, listId: mapping.listId };
	}
	return { needsPrompt: true };
}

export type PhantomNoteScope = "all-unlinked" | "mapped-folders-only" | "phantom-only";

/**
 * Whether an unlinked note (no card id at all) in `folder` is a candidate under
 * `scope` — shared by the phantom-note picker and the link audit report so both
 * count the same notes. Phantom notes (broken card id) are always candidates.
 */
export function isUnlinkedNoteInScope(
	folder: string,
	scope: PhantomNoteScope,
	mappedFolders?: ReadonlySet<string>,
	allowSubfolders = true,
): boolean {
	if (scope === "phantom-only") return false;
	if (scope === "mapped-folders-only" && mappedFolders) {
		const normalizedFolder = trimSlashes(folder);
		for (const mapped of mappedFolders) {
			if (isFolderAligned(normalizedFolder, trimSlashes(mapped), allowSubfolders)) return true;
		}
		return false;
	}
	return true;
}

export interface PhantomCandidate<T = PlannedNote> {
	note: T;
	kind: "phantom" | "unlinked";
}

/**
 * Filter notes down to phantom candidates:
 * - "phantom": has a card id in frontmatter, but the card no longer exists on the board.
 * - "unlinked": has no card id in frontmatter (subject to scope filter).
 */
export function findPhantomNoteCandidates<T extends { folder: string; cardId: string | null }>(
	notes: readonly T[],
	aliveCardIds: ReadonlySet<string>,
	scope: PhantomNoteScope = "all-unlinked",
	mappedFolders?: ReadonlySet<string>,
	allowSubfolders = true,
): PhantomCandidate<T>[] {
	const candidates: PhantomCandidate<T>[] = [];
	for (const note of notes) {
		if (note.cardId === null) {
			if (!isUnlinkedNoteInScope(note.folder, scope, mappedFolders, allowSubfolders)) continue;
			candidates.push({ note, kind: "unlinked" });
		} else if (!aliveCardIds.has(note.cardId)) {
			candidates.push({ note, kind: "phantom" });
		}
	}
	return candidates;
}
