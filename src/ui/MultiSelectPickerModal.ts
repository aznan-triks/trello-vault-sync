import { Modal, Setting, type App } from "obsidian";
import { renderConfirmActions } from "./confirmActions";

export interface SelectionListOptions<T> {
	container: HTMLElement;
	items: readonly T[];
	labelFor: (item: T) => string;
	selected: Set<number>;
	listCls: string;
	placeholder?: string;
}

/**
 * Shared filterable toggle-list with live count and Select all / Deselect all
 * buttons (operating on currently visible items). Used by both
 * `MultiSelectPickerModal` and `SyncActionPickerModal` so bulk selection UX
 * stays identical everywhere.
 */
export function renderFilterableSelectionList<T>(options: SelectionListOptions<T>): void {
	const { container, items, labelFor, selected, listCls, placeholder = "Filter items..." } = options;
	const entries = items.map((item, index) => ({ item, index, label: labelFor(item) }));
	let query = "";

	const toolbar = container.createDiv({ cls: "tvs-multi-select__toolbar" });
	const searchInput = toolbar.createEl("input", {
		cls: "tvs-multi-select__search",
		type: "search",
		attr: { placeholder, spellcheck: "false" },
	});
	const controls = toolbar.createDiv({ cls: "tvs-multi-select__controls" });
	const countEl = controls.createSpan({ cls: "tvs-multi-select__count" });
	const selectAllBtn = controls.createEl("button", { cls: "tvs-multi-select__bulk-btn", text: "Select all" });
	const clearBtn = controls.createEl("button", { cls: "tvs-multi-select__bulk-btn", text: "Deselect all" });

	const list = container.createDiv({ cls: listCls });

	const visibleEntries = () => {
		if (!query) return entries;
		return entries.filter((entry) => entry.label.toLowerCase().includes(query));
	};

	const updateCount = () => {
		const text = `${selected.size} / ${entries.length} selected`;
		if (typeof countEl.setText === "function") countEl.setText(text);
		else countEl.textContent = text;
	};

	const renderList = () => {
		list.empty();
		const visible = visibleEntries();
		if (visible.length === 0) {
			list.createDiv({ cls: "tvs-multi-select__empty", text: "No items match your filter." });
			updateCount();
			return;
		}
		for (const entry of visible) {
			new Setting(list).setName(entry.label).addToggle((toggle) =>
				toggle.setValue(selected.has(entry.index)).onChange((value) => {
					if (value) selected.add(entry.index);
					else selected.delete(entry.index);
					updateCount();
				}),
			);
		}
		updateCount();
	};

	searchInput.addEventListener("input", () => {
		query = searchInput.value.trim().toLowerCase();
		renderList();
	});

	selectAllBtn.addEventListener("click", () => {
		for (const entry of visibleEntries()) selected.add(entry.index);
		renderList();
	});

	clearBtn.addEventListener("click", () => {
		for (const entry of visibleEntries()) selected.delete(entry.index);
		renderList();
	});

	renderList();
}

/**
 * Generic checkbox picker for "act on a chosen subset" — the "Select
 * several…" entry in `OrphanCardPickerModal`/`PhantomNotePickerModal` opens
 * this instead of a bespoke modal per item type, same reasoning as
 * `SyncActionPickerModal`: one implementation, parameterized by a label
 * function, rather than one copy per T. Nothing checked and the confirm button
 * clicked → `onConfirm` is still called, with an empty array; the caller
 * decides how to report that.
 */
export class MultiSelectPickerModal<T> extends Modal {
	private readonly selected = new Set<number>();

	constructor(
		app: App,
		private readonly title: string,
		private readonly items: readonly T[],
		private readonly labelFor: (item: T) => string,
		private readonly confirmLabel: string,
		private readonly onConfirm: (selected: T[]) => void,
		/** Items checked when the modal opens - default none. */
		initiallySelected: (item: T) => boolean = () => false,
	) {
		super(app);
		items.forEach((item, index) => {
			if (initiallySelected(item)) this.selected.add(index);
		});
	}

	override onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("tvs-multi-select");
		contentEl.createEl("h3", { text: this.title });
		contentEl.createEl("p", {
			cls: "tvs-multi-select__hint",
			text: "Check the items to include. Nothing checked means nothing happens.",
		});

		renderFilterableSelectionList({
			container: contentEl,
			items: this.items,
			labelFor: this.labelFor,
			selected: this.selected,
			listCls: "tvs-multi-select__list",
		});

		renderConfirmActions(
			contentEl,
			{
				label: this.confirmLabel,
				cls: "mod-cta",
				onClick: () => {
					const chosen = this.items.filter((_, index) => this.selected.has(index));
					this.onConfirm(chosen);
					this.close();
				},
			},
			() => this.close(),
		);
	}

	override onClose(): void {
		this.contentEl.empty();
	}
}
