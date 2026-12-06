/**
 * Reads a link report back into actionable groups — pure, so "which items did
 * the user leave unchecked, in which Trello list / folder" is a plain unit
 * test, independent of the command that acts on it.
 *
 * Phantom notes (🏚️, broken card link) are deliberately not returned: they
 * already carry a card id, and recreating their card belongs to "Create Trello
 * cards from phantom notes", which handles that existing link.
 */

import {
	DEFAULT_REPORT_LABELS,
	type ReportLabels,
	reportItemKeys,
} from "./auditReport";
import { DEFAULT_CONTAINMENT_SCORE, scoreTitleMatch } from "./similarity";

/** Orphan cards (key = card url) become notes; unlinked notes (key = note path) become cards. */
export type ReportGroupKind = "orphan-cards" | "unlinked-notes";

export interface ReportGroup {
	kind: ReportGroupKind;
	/** Trello list name for orphan cards, folder ("Root" for the vault root) for unlinked notes. */
	name: string;
	/** Keys of the items left unchecked, in report order. */
	unchecked: string[];
	/** How many items of the group the user ticked — shown so the picker explains the counts. */
	checked: number;
}

export type ReportGroupSelection = "all" | { kind: ReportGroupKind; name: string };

const ITEM_LINE = /^[-*]\s\[([ xX])\]\s(.*)$/;

/** Groups of the link report found in `markdown`, or `null` when the note holds no link report at all. */
export function parseLinkReportGroups(markdown: string, labels: ReportLabels = DEFAULT_REPORT_LABELS): ReportGroup[] | null {
	const start = markdown.indexOf(labels.linkHeading);
	if (start === -1) return null;

	const groups: ReportGroup[] = [];
	let current: ReportGroup | null = null;
	const open = (kind: ReportGroupKind, name: string): ReportGroup => {
		const existing = groups.find((group) => group.kind === kind && group.name === name);
		if (existing) return existing;
		const created: ReportGroup = { kind, name, unchecked: [], checked: 0 };
		groups.push(created);
		return created;
	};

	for (const rawLine of markdown.slice(start).split(/\r?\n/)) {
		const line = rawLine.trimEnd();
		if (line.startsWith(labels.orphanCardPrefix)) {
			current = open("orphan-cards", line.slice(labels.orphanCardPrefix.length).trim());
		} else if (line.startsWith(labels.unlinkedNotePrefix)) {
			current = open("unlinked-notes", line.slice(labels.unlinkedNotePrefix.length).trim());
		} else if (line.startsWith(labels.phantomNotePrefix) || line.startsWith("#")) {
			current = null;
		} else if (current) {
			const item = line.match(ITEM_LINE);
			if (!item) continue;
			const key = reportItemKeys(item[2] ?? "")[0];
			if (key === undefined) continue;
			if (item[1] === " ") current.unchecked.push(key);
			else current.checked++;
		}
	}
	return groups;
}

/** Unchecked keys of the chosen group (or of every group), split by direction. */
export function selectUncheckedKeys(
	groups: readonly ReportGroup[],
	selection: ReportGroupSelection,
): { cardKeys: string[]; noteKeys: string[] } {
	const chosen =
		selection === "all"
			? groups
			: groups.filter((group) => group.kind === selection.kind && group.name === selection.name);
	return {
		cardKeys: chosen.filter((group) => group.kind === "orphan-cards").flatMap((group) => group.unchecked),
		noteKeys: chosen.filter((group) => group.kind === "unlinked-notes").flatMap((group) => group.unchecked),
	};
}

/**
 * Resolves report keys against live data — a key missing from `live` (card
 * since linked or deleted, note since linked, moved or deleted) is skipped,
 * never acted on from the stale report alone.
 */
export function matchReportKeys<T>(keys: readonly string[], live: ReadonlyMap<string, T>): { matched: T[]; skipped: string[] } {
	const matched: T[] = [];
	const skipped: string[] = [];
	for (const key of keys) {
		const item = live.get(key);
		if (item === undefined) skipped.push(key);
		else matched.push(item);
	}
	return { matched, skipped };
}

const UNCHECKED_ITEM_LINE = /^([-*]\s)\[ \](\s.*)$/;

/**
 * Ticks `[ ]` to `[x]` on every unchecked task line inside the link report whose
 * key (card URL or note path) belongs to `keys`. Leaves content before the link
 * report heading, after a following level-1 heading, and already-checked lines untouched.
 */
export function checkReportKeys(
	markdown: string,
	keys: ReadonlySet<string>,
	labels: ReportLabels = DEFAULT_REPORT_LABELS,
): { markdown: string; checkedCount: number } {
	if (keys.size === 0) return { markdown, checkedCount: 0 };
	const start = markdown.indexOf(labels.linkHeading);
	if (start === -1) return { markdown, checkedCount: 0 };

	const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
	const before = markdown.slice(0, start);
	const lines = markdown.slice(start).split(/\r?\n/);
	let checkedCount = 0;
	let inReport = true;

	const updated = lines.map((line, index) => {
		if (index > 0 && /^#\s/.test(line)) inReport = false;
		if (!inReport) return line;
		const match = line.match(UNCHECKED_ITEM_LINE);
		if (!match) return line;
		const itemKeys = reportItemKeys(match[2] ?? "");
		if (!itemKeys.some((key) => keys.has(key))) return line;
		checkedCount++;
		return `${match[1]}[x]${match[2]}`;
	});

	return {
		markdown: checkedCount === 0 ? markdown : before + updated.join(eol),
		checkedCount,
	};
}

export interface ReportPairMatch<TCard, TNote> {
	card: TCard;
	note: TNote;
	score: number;
}

/**
 * Greedy one-to-one pairing between orphan cards and unlinked notes whose titles
 * score at or above `threshold`. Highest-scoring pairs are chosen first so each
 * card and each note is matched at most once.
 */
export function matchReportOrphansAndNotes<TCard, TNote>(
	cards: readonly TCard[],
	notes: readonly TNote[],
	cardTitle: (card: TCard) => string,
	noteTitle: (note: TNote) => string,
	threshold: number,
	containmentScore = DEFAULT_CONTAINMENT_SCORE,
): ReportPairMatch<TCard, TNote>[] {
	const candidates: Array<{ cardIndex: number; noteIndex: number; score: number }> = [];
	for (let c = 0; c < cards.length; c++) {
		const card = cards[c];
		if (!card) continue;
		const cTitle = cardTitle(card);
		for (let n = 0; n < notes.length; n++) {
			const note = notes[n];
			if (!note) continue;
			const score = scoreTitleMatch(noteTitle(note), cTitle, containmentScore);
			if (score >= threshold) candidates.push({ cardIndex: c, noteIndex: n, score });
		}
	}

	candidates.sort((a, b) => b.score - a.score || a.cardIndex - b.cardIndex || a.noteIndex - b.noteIndex);

	const usedCards = new Set<number>();
	const usedNotes = new Set<number>();
	const pairs: ReportPairMatch<TCard, TNote>[] = [];
	for (const candidate of candidates) {
		if (usedCards.has(candidate.cardIndex) || usedNotes.has(candidate.noteIndex)) continue;
		const card = cards[candidate.cardIndex];
		const note = notes[candidate.noteIndex];
		if (!card || !note) continue;
		usedCards.add(candidate.cardIndex);
		usedNotes.add(candidate.noteIndex);
		pairs.push({ card, note, score: candidate.score });
	}
	return pairs;
}
