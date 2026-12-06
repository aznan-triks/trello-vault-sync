import { Modal, type App } from "obsidian";
import { describeSyncAction, type SyncRun } from "../core/syncHistory";
import { renderConfirmActions } from "./confirmActions";
import { renderFilterableSelectionList } from "./MultiSelectPickerModal";

/**
 * Lets the user check which of one run's actions to undo, leaving the rest in
 * place — lists what each action touched (kind + path/card), never its content.
 * Nothing checked and "Undo selected" clicked → `onConfirm` is still called,
 * with an empty set; the caller decides how to report that.
 */
export class SyncActionPickerModal extends Modal {
	private readonly selected = new Set<number>();

	constructor(
		app: App,
		private readonly run: SyncRun,
		private readonly onConfirm: (selectedIndices: ReadonlySet<number>) => void,
	) {
		super(app);
	}

	override onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("tvs-action-picker");
		contentEl.createEl("h3", { text: `Undo — ${this.run.scope || "(vault)"}` });
		contentEl.createEl("p", {
			cls: "tvs-action-picker__hint",
			text: "Check the writes to undo. Anything left unchecked stays in history, still undoable later.",
		});

		renderFilterableSelectionList({
			container: contentEl,
			items: this.run.actions,
			labelFor: describeSyncAction,
			selected: this.selected,
			listCls: "tvs-action-picker__list",
			placeholder: "Filter writes by path or kind...",
		});

		renderConfirmActions(
			contentEl,
			{
				label: "Undo selected",
				cls: "mod-warning",
				onClick: () => {
					this.onConfirm(new Set(this.selected));
					this.close();
				},
			},
			() => this.close(),
			// Destructive action (reverts writes) — Cancel gets initial focus (§C4).
			"cancel",
		);
	}

	override onClose(): void {
		this.contentEl.empty();
	}
}
