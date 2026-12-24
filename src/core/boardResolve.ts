import type { CardRef } from "./cardRef";
import { findMappingForFolder } from "./phantomCardDestination";

/** Label for the default board, whose name the settings do not keep. */
export const DEFAULT_BOARD_LABEL = "Default board";

/** "Board › text": how a list, card or entry says which board it belongs to once several are in play. */
export function qualifyWithBoard(boardName: string, text: string): string {
	return `${boardName || DEFAULT_BOARD_LABEL} › ${text}`;
}

/** A Trello board the user registered in the settings. */
export interface BoardRef {
	id: string;
	name: string;
}

/** The slice of the settings the resolvers read. */
export interface BoardSettings {
	/** The default board: used by anything that names no board. */
	boardId: string;
	boards: readonly BoardRef[];
}

export interface BoardResolution {
	boardId: string;
	/** The mapping named a board that is no longer registered, so the default board stands in. */
	fellBack: boolean;
}

/** The default board first, then the registered ones, each id once (first name wins). Empty ids are skipped. */
export function registeredBoards(settings: BoardSettings): BoardRef[] {
	const byId = new Map<string, BoardRef>();
	for (const board of settings.boards) if (!byId.has(board.id)) byId.set(board.id, board);
	const defaultId = settings.boardId.trim();
	const ordered: BoardRef[] = [];
	if (defaultId !== "") ordered.push(byId.get(defaultId) ?? { id: defaultId, name: "" });
	for (const board of byId.values()) if (board.id !== defaultId) ordered.push(board);
	return ordered;
}

/** The board a folder mapping works on: its own when registered, otherwise the default board. */
export function boardForMapping(mapping: { boardId?: string }, settings: BoardSettings): BoardResolution {
	const own = mapping.boardId?.trim() ?? "";
	const defaultBoard = { boardId: settings.boardId, fellBack: false };
	if (own === "" || own === settings.boardId) return defaultBoard;
	if (settings.boards.some((board) => board.id === own)) return { boardId: own, fellBack: false };
	return { boardId: settings.boardId, fellBack: true };
}

/** The board a note's card is read from: the one in its reference when registered, otherwise the default board (as before multi-board). */
export function boardForRef(ref: CardRef, settings: BoardSettings): string {
	const own = ref.boardId;
	return own !== null && settings.boards.some((board) => board.id === own) ? own : settings.boardId;
}

/** The board a list belongs to: the board of the mapping on that list, otherwise the default board. */
export function boardForList(
	listId: string,
	settings: BoardSettings & { mappings: readonly { listId: string; boardId?: string }[] },
): string {
	const mapping = settings.mappings.find((candidate) => candidate.listId === listId);
	return mapping ? boardForMapping(mapping, settings).boardId : settings.boardId;
}

/** The board of the mapping covering this folder (including mapped ancestors when `allowSubfolders` is enabled), or `null` when no mapping covers it. */
export function boardForFolder(
	folder: string,
	settings: BoardSettings & { mappings: readonly { folder: string; boardId?: string }[] },
	allowSubfolders = true,
): string | null {
	const mapping = findMappingForFolder(folder, settings.mappings, allowSubfolders);
	return mapping ? boardForMapping(mapping, settings).boardId : null;
}

/**
 * Point a mapping at a board (empty or the default board = no own board). A list belongs to one board, so when the board
 * really changes the list is emptied. Returns whether it changed.
 */
export function setMappingBoard(mapping: { listId: string; boardId?: string }, boardId: string, defaultBoardId: string): boolean {
	const effective = (id: string | undefined) => (id?.trim() ? id.trim() : defaultBoardId);
	const next = effective(boardId);
	const changed = effective(mapping.boardId) !== next;
	if (next === defaultBoardId) delete mapping.boardId;
	else mapping.boardId = next;
	if (changed) mapping.listId = "";
	return changed;
}
