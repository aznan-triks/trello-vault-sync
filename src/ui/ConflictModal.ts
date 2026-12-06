import { Modal, type App } from "obsidian";
import { computeSideBySideDiff, type SideBySideRow } from "../core/lineDiff";

export interface ConflictMetadataDiff {
	label: string;
	localValue: string;
	remoteValue: string;
}

export interface ConflictSides {
	noteTitle: string;
	localBody: string;
	remoteBody: string;
	/** Optional differing metadata fields (title, due date, labels) shown above the body diff. */
	metadataDiffs?: readonly ConflictMetadataDiff[];
}

/**
 * Side-by-side visual diff of a note and its card when both changed since the
 * last sync. Neither side is touched until the user picks a winner.
 */
export class ConflictModal extends Modal {
	private onlyChanges = false;
	private diffBodyEl: HTMLElement | null = null;
	private filterBtn: HTMLButtonElement | null = null;

	constructor(
		app: App,
		private readonly sides: ConflictSides,
		private readonly onResolve: (direction: "pull" | "push") => void,
	) {
		super(app);
	}

	override onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("tvs-conflict");
		contentEl.createEl("h3", { text: `Conflict — ${this.sides.noteTitle}` });
		contentEl.createEl("p", {
			cls: "tvs-conflict__hint",
			text: "Both the note and the card changed since the last sync. Pick which side to keep — the other is overwritten.",
		});

		const diff = computeSideBySideDiff(this.sides.localBody, this.sides.remoteBody);

		const metaDiffs = this.sides.metadataDiffs ?? [];
		if (metaDiffs.length > 0) {
			const metaBox = contentEl.createDiv({ cls: "tvs-conflict__meta" });
			metaBox.createDiv({ cls: "tvs-conflict__meta-title", text: "Metadata differences" });
			for (const entry of metaDiffs) {
				const row = metaBox.createDiv({ cls: "tvs-conflict__meta-row" });
				row.createSpan({ cls: "tvs-conflict__meta-label", text: entry.label });
				row.createSpan({ cls: "tvs-conflict__meta-val tvs-conflict__meta-val--local", text: entry.localValue || "(empty)" });
				row.createSpan({ cls: "tvs-conflict__meta-val tvs-conflict__meta-val--remote", text: entry.remoteValue || "(empty)" });
			}
		}

		const toolbar = contentEl.createDiv({ cls: "tvs-conflict__toolbar" });
		const summary = toolbar.createDiv({ cls: "tvs-conflict__summary" });
		const parts: string[] = [];
		if (diff.stats.changed > 0) parts.push(`${diff.stats.changed} changed`);
		if (diff.stats.removed > 0) parts.push(`${diff.stats.removed} note-only`);
		if (diff.stats.added > 0) parts.push(`${diff.stats.added} card-only`);
		summary.createSpan({
			cls: "tvs-conflict__stats",
			text: parts.length > 0 ? parts.join(" · ") : "Text bodies are identical (metadata or title differs).",
		});
		if (diff.truncated) {
			summary.createSpan({
				cls: "tvs-conflict__truncated",
				text: " (simplified diff for a very long note)",
			});
		}

		const hasUnchanged = diff.stats.unchanged > 0;
		const hasDiff = diff.stats.added + diff.stats.removed + diff.stats.changed > 0;
		if (hasUnchanged && hasDiff) {
			this.filterBtn = toolbar.createEl("button", {
				cls: "tvs-conflict__filter-btn",
				text: "Show only differences",
			});
			this.filterBtn.addEventListener("click", () => {
				this.onlyChanges = !this.onlyChanges;
				if (this.filterBtn) {
					this.filterBtn.textContent = this.onlyChanges ? "Show full text" : "Show only differences";
				}
				this.renderDiffRows(diff.rows);
			});
		}

		const header = contentEl.createDiv({ cls: "tvs-conflict__col-headers" });
		header.createEl("h4", { text: "This note (Obsidian)" });
		header.createEl("h4", { text: "Trello card" });

		this.diffBodyEl = contentEl.createDiv({ cls: "tvs-conflict__diff" });
		this.renderDiffRows(diff.rows);

		const actions = contentEl.createDiv({ cls: "tvs-conflict__actions" });
		const keepLocal = actions.createEl("button", { cls: "mod-cta", text: "Keep this note" });
		keepLocal.addEventListener("click", () => {
			this.onResolve("push");
			this.close();
		});
		const keepRemote = actions.createEl("button", { text: "Keep the Trello card" });
		keepRemote.addEventListener("click", () => {
			this.onResolve("pull");
			this.close();
		});

		// Initial focus on the safe/default action (§C4 of AUDIT_2026-09-25_ux-settings-features.md),
		// same "mod-cta = default choice" convention as the rest of the plugin's modals.
		keepLocal.focus();
	}

	private renderDiffRows(rows: readonly SideBySideRow[]): void {
		const container = this.diffBodyEl;
		if (!container) return;
		container.empty();

		const visible = this.onlyChanges ? rows.filter((row) => row.kind !== "same") : rows;
		if (visible.length === 0) {
			container.createDiv({ cls: "tvs-conflict__empty", text: "(empty)" });
			return;
		}

		for (const row of visible) {
			const rowEl = container.createDiv({ cls: `tvs-conflict__row tvs-conflict__row--${row.kind}` });
			this.renderCell(rowEl, "left", row.leftLine, row.leftText);
			this.renderCell(rowEl, "right", row.rightLine, row.rightText);
		}
	}

	private renderCell(parent: HTMLElement, side: "left" | "right", lineNumber: number | null, text: string): void {
		const cell = parent.createDiv({ cls: `tvs-conflict__cell tvs-conflict__cell--${side}` });
		cell.createSpan({
			cls: "tvs-conflict__lineno",
			text: lineNumber === null ? "" : String(lineNumber),
		});
		cell.createEl("code", {
			cls: "tvs-conflict__text",
			text: text === "" ? " " : text,
		});
	}

	override onClose(): void {
		this.diffBodyEl = null;
		this.filterBtn = null;
		this.contentEl.empty();
	}
}
