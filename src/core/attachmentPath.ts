import { sanitizeFileName } from "./fileName";

/** Where a downloaded attachment file is written — mirrors the two-mode choice already used elsewhere in the settings (e.g. `scope`). */
export type AttachmentsDestination = "note-folder" | "global-folder";

/** Which attachments a download run fetches — the two values are mutually exclusive (a run either takes everything or restricts to the card's cover), never cumulative. */
export type AttachmentsDownloadScope = "all" | "cover-only";

export interface AttachmentPathOptions {
	destination: AttachmentsDestination;
	/** The syncing note's own folder — used only when `destination` is "note-folder". */
	noteFolder: string;
	/** Required (non-empty) only when `destination` is "global-folder". */
	globalFolder: string;
}

export type AttachmentPathResult = { ok: true; path: string } | { ok: false; reason: string };

/** Minimal attachment shape needed to assign collision-free local paths within one card. */
export interface AttachmentLike {
	id: string;
	name: string;
	isUpload: boolean;
}

/** Appends ` (n)` before the file extension (keeping leading-dot dotfiles intact). */
function suffixFileName(safeName: string, index: number): string {
	const dot = safeName.lastIndexOf(".");
	if (dot <= 0) return `${safeName} (${index})`;
	return `${safeName.slice(0, dot)} (${index})${safeName.slice(dot)}`;
}

/**
 * Resolves where one downloaded attachment should live, sanitizing its file
 * name the same way a note's own name is sanitized (`sanitizeFileName`) — a
 * name with `/`, `:`, or a reserved Windows device name never escapes the
 * chosen folder. Refuses (never falls back to the vault root) when
 * "global-folder" is chosen with no folder set — Fail Fast over guessing.
 */
export function resolveAttachmentPath(fileName: string, options: AttachmentPathOptions): AttachmentPathResult {
	const safeName = sanitizeFileName(fileName);
	if (options.destination === "global-folder") {
		const folder = options.globalFolder.trim();
		if (folder === "") return { ok: false, reason: "Attachment download folder is not set." };
		return { ok: true, path: `${folder}/${safeName}` };
	}
	return { ok: true, path: options.noteFolder ? `${options.noteFolder}/${safeName}` : safeName };
}

/**
 * Plans local vault paths for every uploaded attachment of a single card,
 * adding ` (2)`, ` (3)`... only when two uploads on the same card share the
 * same sanitized path (case-insensitive, matching Windows/macOS filesystems).
 */
export function planCardAttachmentPaths(
	attachments: readonly AttachmentLike[],
	options: AttachmentPathOptions,
): Map<string, AttachmentPathResult> {
	const planned = new Map<string, AttachmentPathResult>();
	const used = new Set<string>();
	for (const attachment of attachments) {
		if (!attachment.isUpload) continue;
		const base = resolveAttachmentPath(attachment.name, options);
		if (!base.ok) {
			planned.set(attachment.id, base);
			continue;
		}
		if (!used.has(base.path.toLowerCase())) {
			used.add(base.path.toLowerCase());
			planned.set(attachment.id, base);
			continue;
		}
		const slash = base.path.lastIndexOf("/");
		const folder = slash === -1 ? "" : base.path.slice(0, slash);
		const safeName = slash === -1 ? base.path : base.path.slice(slash + 1);
		for (let i = 2; ; i++) {
			const candidateName = suffixFileName(safeName, i);
			const candidatePath = folder ? `${folder}/${candidateName}` : candidateName;
			const key = candidatePath.toLowerCase();
			if (!used.has(key)) {
				used.add(key);
				planned.set(attachment.id, { ok: true, path: candidatePath });
				break;
			}
		}
	}
	return planned;
}
