import { isSameCardName } from "./cardHistoryMatch";
import { notesInFolder } from "./fileName";
import { normalizeLabelName } from "./labelRef";

/**
 * Sections of a Trello list. A "separator" card (one carrying the configured label) heads a section;
 * the cards after it, up to the next separator, belong to it. Pure: no network, no vault.
 */

/** Default frontmatter key naming the section a note's card goes in — configurable via `sectionFrontmatterKey`. */
export const DEFAULT_SECTION_KEY = "trello_section";

export type SectionPlacement = "first" | "last";
export const SECTION_PLACEMENTS: readonly SectionPlacement[] = ["first", "last"];
export const DEFAULT_SECTION_PLACEMENT: SectionPlacement = "last";

/** Where a note names its section: its property, its subfolder under the mapped folder, or the property first and the subfolder otherwise. */
export type SectionSource = "auto" | "frontmatter" | "subfolder";
export const SECTION_SOURCES: readonly SectionSource[] = ["auto", "frontmatter", "subfolder"];
export const DEFAULT_SECTION_SOURCE: SectionSource = "auto";

/** How subfolder names are matched against separators: only the first-level subfolder, or deepest-to-shallowest fallback. */
export type SectionSubfolderDepth = "first" | "deepest";
export const SECTION_SUBFOLDER_DEPTHS: readonly SectionSubfolderDepth[] = ["first", "deepest"];
export const DEFAULT_SECTION_SUBFOLDER_DEPTH: SectionSubfolderDepth = "first";

/** Where an unsectioned note goes in a list with separators: at the bottom of the list, or before the first separator. */
export type UnsectionedPlacement = "bottom" | "before-first";
export const UNSECTIONED_PLACEMENTS: readonly UnsectionedPlacement[] = ["bottom", "before-first"];
export const DEFAULT_UNSECTIONED_PLACEMENT: UnsectionedPlacement = "bottom";

export interface SectionRules {
	labelName: string;
	placement: SectionPlacement;
	source: SectionSource;
	frontmatterKey: string;
	/** Defaults to `"first"` when omitted. */
	subfolderDepth?: SectionSubfolderDepth;
	/** Defaults to `"bottom"` when omitted. */
	unsectionedPlacement?: UnsectionedPlacement;
}

/** The rules the settings describe, or `null` while the separator label is empty: the feature is off. */
export function sectionRulesFrom(settings: {
	separatorLabelName: string;
	separatorPlacement: SectionPlacement;
	sectionSource: SectionSource;
	sectionFrontmatterKey: string;
	sectionSubfolderDepth?: SectionSubfolderDepth;
	sectionUnsectionedPlacement?: UnsectionedPlacement;
}): SectionRules | null {
	const labelName = settings.separatorLabelName.trim();
	return labelName === ""
		? null
		: {
				labelName,
				placement: settings.separatorPlacement,
				source: settings.sectionSource,
				frontmatterKey: settings.sectionFrontmatterKey,
				...(settings.sectionSubfolderDepth !== undefined && { subfolderDepth: settings.sectionSubfolderDepth }),
				...(settings.sectionUnsectionedPlacement !== undefined && {
					unsectionedPlacement: settings.sectionUnsectionedPlacement,
				}),
			};
}

/** The part of a card this module reads — `TrelloCard` satisfies it. */
export interface SectionCard {
	name: string;
	/** Trello's ordering key; absent sorts last. */
	pos?: number;
	labels?: readonly { name: string }[];
}

export interface Section<T extends SectionCard = SectionCard> {
	/** `null` only for the cards that sit before the first separator: that section is never targeted. */
	separator: T | null;
	/** In list order. */
	cards: T[];
}

export function isSeparatorCard(card: SectionCard, labelName: string): boolean {
	const wanted = normalizeLabelName(labelName);
	return wanted !== "" && (card.labels ?? []).some((label) => normalizeLabelName(label.name) === wanted);
}

function byPos(a: SectionCard, b: SectionCard): number {
	const left = a.pos ?? Number.POSITIVE_INFINITY;
	const right = b.pos ?? Number.POSITIVE_INFINITY;
	return left < right ? -1 : left > right ? 1 : 0;
}

/** Cuts a list into sections, in list order. No cards at all gives no sections. */
export function splitSections<T extends SectionCard>(cards: readonly T[], isSeparator: (card: T) => boolean): Section<T>[] {
	const sections: Section<T>[] = [];
	for (const card of [...cards].sort(byPos)) {
		if (isSeparator(card)) {
			sections.push({ separator: card, cards: [] });
			continue;
		}
		let current = sections.at(-1);
		if (!current) {
			current = { separator: null, cards: [] };
			sections.push(current);
		}
		current.cards.push(card);
	}
	return sections;
}

function propertySection(raw: unknown): string | null {
	// A list property holding one item (`[Cities]`) names that item; a section named "2024" is read by YAML as a number.
	const value: unknown = Array.isArray(raw) && raw.length === 1 ? (raw as unknown[])[0] : raw;
	const text = typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
	return text.trim() === "" ? null : text.trim();
}

/** The deepest of `folders` that holds the note, or `undefined` when none does: the folder a note's subfolder section is read under. */
export function mappingFolderFor(path: string, folders: readonly string[]): string | undefined {
	return folders.filter((folder) => notesInFolder([{ path }], folder).length > 0).sort((a, b) => b.length - a.length)[0];
}

/** Subfolder names from shallowest to deepest under the mapped folder; empty when the note sits directly in it or outside it. */
function subfolderChain(path: string, mappingFolder: string | undefined): string[] {
	if (mappingFolder === undefined) return [];
	const root = mappingFolder.replace(/^\/+|\/+$/g, "");
	const prefix = root === "" ? "" : `${root}/`;
	if (!path.startsWith(prefix)) return [];
	const segments = path.slice(prefix.length).split("/");
	return segments.length > 1 ? segments.slice(0, -1).filter((segment) => segment !== "") : [];
}

/** Ordered candidate section names for a note: frontmatter wins if configured and present; else subfolder(s) per `subfolderDepth`. */
function sectionCandidates(
	path: string,
	mappingFolder: string | undefined,
	frontmatter: Record<string, unknown> | null,
	rules: Pick<SectionRules, "source" | "frontmatterKey" | "subfolderDepth">,
): string[] {
	const property = rules.source === "subfolder" ? null : propertySection(frontmatter?.[rules.frontmatterKey]);
	if (property !== null) return [property];
	if (rules.source === "frontmatter") return [];
	const chain = subfolderChain(path, mappingFolder);
	if (chain.length === 0) return [];
	return rules.subfolderDepth === "deepest" ? [...chain].reverse() : [chain[0]!];
}

/** The primary section name a note asks for, or `null` when it names none. */
export function sectionOfNote(
	path: string,
	mappingFolder: string | undefined,
	frontmatter: Record<string, unknown> | null,
	rules: Pick<SectionRules, "source" | "frontmatterKey" | "subfolderDepth">,
): string | null {
	return sectionCandidates(path, mappingFolder, frontmatter, rules)[0] ?? null;
}

/** Halfway between two positions; `"bottom"` when either is unknown, so a card never gets a NaN position. */
function middle(left: number | undefined, right: number | undefined): number | "bottom" {
	return left !== undefined && right !== undefined && Number.isFinite(left) && Number.isFinite(right) ? (left + right) / 2 : "bottom";
}

/** A name as the filesystem and Trello may each have spelled it: composed accents, and no emoji variation selector (Trello may add or drop it). */
const foldName = (name: string): string => name.normalize("NFC").replace(/️/g, "");

/**
 * The `pos` that puts a card first or last in the section headed by a separator named `sectionName`
 * (compared like a note name, see `isSameCardName`). `"bottom"` when that section is the last one and
 * the card goes last (or it is empty and goes first); `null` when no separator carries that name.
 */
export function positionInSection(
	sections: readonly Section[],
	sectionName: string,
	placement: SectionPlacement,
	maxNameLength?: number,
): number | "bottom" | null {
	const index = sections.findIndex(
		(section) => section.separator !== null && isSameCardName(foldName(section.separator.name), foldName(sectionName), maxNameLength),
	);
	const section = sections[index];
	if (!section?.separator) return null;
	const next = sections[index + 1]?.separator ?? undefined;
	if (placement === "first") {
		const after = section.cards[0] ?? next;
		return after ? middle(section.separator.pos, after.pos) : "bottom";
	}
	const before = section.cards.at(-1) ?? section.separator;
	return next ? middle(before.pos, next.pos) : "bottom";
}

/**
 * The `pos` that puts an unsectioned card before the list's first separator,
 * or `"bottom"` when the list contains no separators at all.
 */
function positionBeforeFirstSeparator(sections: readonly Section[], placement: SectionPlacement): number | "top" | "bottom" {
	const firstSep = sections.find((section) => section.separator !== null)?.separator;
	if (!firstSep) return "bottom";
	const lead = sections[0]?.separator === null ? sections[0] : null;
	if (placement === "last" && lead && lead.cards.length > 0) {
		const pos = middle(lead.cards.at(-1)?.pos, firstSep.pos);
		if (pos !== "bottom") return pos;
	}
	return "top";
}

export interface SectionTarget {
	pos: number | "top" | "bottom";
	/** The section the card goes in; `null` when the note names none, or none exists. */
	section: string | null;
	/** The section the note names although no separator carries that name: the card goes to the end of the list. */
	missing: string | null;
}

/** Where the card of one note goes: its section if it names one that exists, or unsectioned placement / end of the list otherwise. */
export function sectionTarget(
	sections: readonly Section[],
	path: string,
	mappingFolder: string | undefined,
	frontmatter: Record<string, unknown> | null,
	rules: SectionRules,
	maxNameLength?: number,
): SectionTarget {
	const candidates = sectionCandidates(path, mappingFolder, frontmatter, rules);
	if (candidates.length === 0) {
		const pos =
			rules.unsectionedPlacement === "before-first"
				? positionBeforeFirstSeparator(sections, rules.placement)
				: "bottom";
		return { pos, section: null, missing: null };
	}
	for (const name of candidates) {
		const pos = positionInSection(sections, name, rules.placement, maxNameLength);
		if (pos !== null) return { pos, section: name, missing: null };
	}
	return { pos: "bottom", section: null, missing: candidates[0]! };
}

/** The journal line (after the note's name) for a note whose section no separator carries. */
export function missingSectionMessage(section: string): string {
	return `no separator named "${section}" in the list, the card goes to the end of the list`;
}

/**
 * Files a created card into the section its returned `pos` falls in, so the next placement of the same pass counts it.
 * A card that is itself a separator (its note carries the separator label) opens a section instead: the cards after it move into it.
 */
export function insertCard<T extends SectionCard>(sections: Section<T>[], card: T, isSeparator: (card: T) => boolean): void {
	const { pos } = card;
	let index = sections.length - 1;
	if (pos !== undefined) {
		index = -1;
		sections.forEach((section, i) => {
			if (section.separator === null || (section.separator.pos ?? Number.POSITIVE_INFINITY) < pos) index = i;
		});
	}
	const target = sections[index];
	if (isSeparator(card)) {
		const later = target ? target.cards.filter((other) => byPos(other, card) > 0) : [];
		if (target) target.cards = target.cards.filter((other) => !later.includes(other));
		sections.splice(index + 1, 0, { separator: card, cards: later });
		return;
	}
	if (!target) {
		// Before the first separator of the list (or no section yet): the section of cards nobody targets.
		sections.unshift({ separator: null, cards: [card] });
		return;
	}
	target.cards.push(card);
	target.cards.sort(byPos);
}
