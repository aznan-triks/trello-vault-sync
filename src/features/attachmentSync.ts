import type { AttachmentPathResult } from "../core/attachmentPath";
import { extractCardShortLink, formatLocalLink, formatWikilink, type CoverLocalFormat } from "../core/attachmentRef";
import type { CardRefStore, NoteHandle } from "../obsidian/gateway";
import type { TrelloAttachment, TrelloClient } from "../trello/client";

/**
 * Vault-wide index of card id → note, so a card-link attachment on ANY card can
 * be resolved to its note regardless of which folder/scope is being synced.
 * Built once per run by the caller (from a vault scan it usually already did
 * for its own purposes) rather than once per note.
 */
export function buildCardIndex(vault: CardRefStore, notes: NoteHandle[]): Map<string, NoteHandle> {
	const index = new Map<string, NoteHandle>();
	for (const note of notes) {
		const ref = vault.getCardRef(note);
		if (ref) index.set(ref.cardId, note);
	}
	return index;
}

export interface ResolvedAttachments {
	/** Plain attachment urls, excluding card-link attachments. */
	urls: string[];
	/** Wikilinks for card-link attachments — the linked card's own note if found, else a placeholder by card name. */
	linkedCards: string[];
}

/** Appends `value` unless it's already present — exact-match dedup, preserving first-seen order (Trello's own). */
function pushUnique(list: string[], value: string): void {
	if (!list.includes(value)) list.push(value);
}

export interface LocalAttachmentLinkOptions {
	format: CoverLocalFormat;
	plannedPaths: ReadonlyMap<string, AttachmentPathResult>;
	exists: (path: string) => boolean;
}

/**
 * Fetches a card's attachments and splits them into plain urls (or local vault
 * links when `localOptions` is given and the file exists locally) and card-link
 * wikilinks, each deduplicated by exact match (a card can carry the same
 * attachment or the same linked card more than once). A card-link
 * attachment's url only carries the linked card's shortLink, not its real id,
 * so resolving it against `cardIndex` costs one extra `getCard` call per
 * uncached shortLink. `known` is the card's attachment list when it was already
 * fetched with the card (see `TrelloClient` `CardIncludes`) — no request for it then.
 */
export async function resolveAttachments(
	client: TrelloClient,
	cardId: string,
	cardIndex: Map<string, NoteHandle>,
	signal?: AbortSignal,
	known?: TrelloAttachment[],
	localOptions?: LocalAttachmentLinkOptions,
	shortLinkCache?: Map<string, string>,
): Promise<ResolvedAttachments> {
	const attachments = known ?? (await client.getCardAttachments(cardId, signal));
	const urls: string[] = [];
	const linkedCards: string[] = [];
	for (const attachment of attachments) {
		const shortLink = extractCardShortLink(attachment.url);
		if (shortLink === null) {
			if (localOptions && attachment.isUpload) {
				const planned = localOptions.plannedPaths.get(attachment.id);
				if (planned?.ok && localOptions.exists(planned.path)) {
					pushUnique(urls, formatLocalLink(planned.path, localOptions.format));
					continue;
				}
			}
			pushUnique(urls, attachment.url);
			continue;
		}
		let linkedCardId = shortLinkCache?.get(shortLink);
		if (linkedCardId === undefined) {
			const linkedCard = await client.getCard(shortLink, signal);
			linkedCardId = linkedCard.id;
			shortLinkCache?.set(shortLink, linkedCardId);
		}
		const note = cardIndex.get(linkedCardId);
		pushUnique(linkedCards, formatWikilink(note ? note.basename : attachment.name));
	}
	return { urls, linkedCards };
}
