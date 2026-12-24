import { Setting } from "obsidian";
import { boardForMapping, registeredBoards, setMappingBoard } from "../../core/boardResolve";
import type { MappingOverride } from "../../core/mappingOverride";
import {
	DEFAULT_SECTION_KEY,
	type SectionPlacement,
	type SectionSource,
	type SectionSubfolderDepth,
	type UnsectionedPlacement,
} from "../../core/sections";
import { TrelloPickerSuggest } from "../../ui/TrelloPickerSuggest";
import { VaultPathSuggest } from "../../ui/VaultPathSuggest";
import type { SettingsTabHost } from "../host";
import { normalizeVaultPath, safeFrontmatterKey } from "../types";

const SEPARATOR_PLACEMENT_LABELS: Record<SectionPlacement, string> = {
	first: "Right after the separator",
	last: "Right before the next separator",
};

const SECTION_SOURCE_LABELS: Record<SectionSource, string> = {
	auto: "The property, else the subfolder",
	frontmatter: "The property only",
	subfolder: "The subfolder only",
};

const SECTION_SUBFOLDER_DEPTH_LABELS: Record<SectionSubfolderDepth, string> = {
	first: "First subfolder only",
	deepest: "Deepest matching subfolder (fall back to parent)",
};

const UNSECTIONED_PLACEMENT_LABELS: Record<UnsectionedPlacement, string> = {
	bottom: "At the bottom of the list",
	"before-first": "Before the first separator",
};

function renderMappingOverride(
	host: SettingsTabHost,
	row: HTMLElement,
	options: {
		name: string;
		globalName: string;
		globalEnabled: boolean;
		descriptionPrefix: string;
		alwaysLabel: string;
		neverLabel: string;
		value: MappingOverride;
		onChange: (mode: MappingOverride) => void;
	},
): void {
	const globalState = options.globalEnabled ? "on" : "off";
	new Setting(row)
		.setName(options.name)
		.setDesc(
			`${options.descriptionPrefix} the global "${options.globalName}" setting (in Arbitration & safety, currently ${globalState}) for this mapping only.`,
		)
		.addDropdown((dropdown) => {
			dropdown.addOption("inherit", `Inherit global setting (currently ${globalState})`);
			dropdown.addOption("on", options.alwaysLabel);
			dropdown.addOption("off", options.neverLabel);
			dropdown.setValue(options.value).onChange((value) => {
				options.onChange(value as MappingOverride);
				void host.save();
			});
		});
}

function renderSeparators(host: SettingsTabHost, root: HTMLElement): void {
	const settings = host.plugin.settings;
	const on = settings.separatorLabelName !== "";
	new Setting(root).setName("Separator cards").setHeading();
	root.createEl("p", {
		cls: "setting-item-description",
		text: "In a long Trello list organised with heading cards (separators), a card created from a note goes into its section instead of the end of the list.",
	});

	host.track(
		new Setting(root)
			.setName("Separator label")
			.setDesc(
				"The Trello label that marks a separator card. Empty turns this off: every new card goes to the end of its list. " +
					"A note names its section with the name of a separator (same spelling as a note name: case and forbidden characters do not matter).",
			)
			.addText((text) => {
				text.setPlaceholder("Label name").setValue(settings.separatorLabelName).onChange((value) => {
					settings.separatorLabelName = value.trim();
					void host.save();
				});
				// Not on every keystroke: redrawing would take the focus away while typing.
				text.inputEl.addEventListener("blur", () => {
					if ((settings.separatorLabelName !== "") !== on) host.display();
				});
				new TrelloPickerSuggest(
					host.app,
					text.inputEl,
					async () => {
						if (settings.boardId.trim() === "") throw new Error("Set the board id above first.");
						const labels = await host.plugin.client().getBoardLabels(settings.boardId);
						return labels.filter((label) => label.name.trim() !== "").map((label) => ({ id: label.id, name: label.name }));
					},
					(label) => {
						settings.separatorLabelName = label.name;
						text.setValue(label.name);
						void host.save();
						host.display();
					},
				);
			}),
		"separatorLabelName",
	);

	const holder = host.group(root, on);
	host.track(
		new Setting(holder)
			.setName("Place the card")
			.setDesc("Where a new card goes in its section.")
			.addDropdown((dropdown) => {
				for (const [value, label] of Object.entries(SEPARATOR_PLACEMENT_LABELS)) dropdown.addOption(value, label);
				dropdown.setValue(settings.separatorPlacement).onChange((value) => {
					settings.separatorPlacement = value as SectionPlacement;
					void host.save();
				});
			}),
		"separatorPlacement",
	);

	host.track(
		new Setting(holder)
			.setName("Section of a note")
			.setDesc(
				"Where a note names its section: its frontmatter property, its subfolder under the mapped folder, or the property first and the subfolder otherwise.",
			)
			.addDropdown((dropdown) => {
				for (const [value, label] of Object.entries(SECTION_SOURCE_LABELS)) dropdown.addOption(value, label);
				dropdown.setValue(settings.sectionSource).onChange((value) => {
					settings.sectionSource = value as SectionSource;
					void host.save();
				});
			}),
		"sectionSource",
	);

	host.track(
		new Setting(holder)
			.setName("Subfolder resolution")
			.setDesc(
				"For nested subfolders under a mapped folder (e.g. World/Cities/Paris/x.md): match only the first-level subfolder (Cities), " +
					"or check from deepest to shallowest against existing separators (Paris first, falling back to Cities).",
			)
			.addDropdown((dropdown) => {
				for (const [value, label] of Object.entries(SECTION_SUBFOLDER_DEPTH_LABELS)) dropdown.addOption(value, label);
				dropdown.setValue(settings.sectionSubfolderDepth).onChange((value) => {
					settings.sectionSubfolderDepth = value as SectionSubfolderDepth;
					void host.save();
				});
			}),
		"sectionSubfolderDepth",
	);

	host.track(
		new Setting(holder)
			.setName("Notes without a section")
			.setDesc(
				"Where a new card goes when its note names no section (for example, a note directly inside a mapped folder that also has subfolders).",
			)
			.addDropdown((dropdown) => {
				for (const [value, label] of Object.entries(UNSECTIONED_PLACEMENT_LABELS)) dropdown.addOption(value, label);
				dropdown.setValue(settings.sectionUnsectionedPlacement).onChange((value) => {
					settings.sectionUnsectionedPlacement = value as UnsectionedPlacement;
					void host.save();
				});
			}),
		"sectionUnsectionedPlacement",
	);

	host.track(
		new Setting(holder)
			.setName("Section property")
			.setDesc("The property holding the section name. Empty resets it to the default key.")
			.addText((text) =>
				text.setValue(settings.sectionFrontmatterKey).onChange((value) => {
					settings.sectionFrontmatterKey = safeFrontmatterKey(value, DEFAULT_SECTION_KEY);
					void host.save();
				}),
			),
		"sectionFrontmatterKey",
	);

	host.track(
		new Setting(holder)
			.setName("Skip separator cards during folder sync")
			.setDesc(
				"On by default — separator cards are never turned into notes or matched by name during folder syncs.",
			)
			.addToggle((toggle) => {
				toggle.setValue(settings.syncExcludeSeparatorCards).onChange((value) => {
					settings.syncExcludeSeparatorCards = value;
					void host.save();
				});
			}),
		"syncExcludeSeparatorCards",
	);
	host.groupHint(root, holder);
}

export function renderMappingsTab(host: SettingsTabHost, root: HTMLElement): void {
	new Setting(root).setName("Trello list ↔ folder").setHeading();

	root.createEl("p", {
		cls: "setting-item-description",
		text:
			"Each row pairs a board list with a vault folder, and the note template used for " +
			"creations. Replaces the dedicated per-folder scripts.",
	});

	host.plugin.settings.mappings.forEach((mapping, index) => {
		const card = root.createDiv({ cls: "tvs-mapping-card" });
		const cardHeader = card.createDiv({ cls: "tvs-mapping-card__header" });
		const titleDiv = cardHeader.createDiv({ cls: "tvs-mapping-card__title" });
		titleDiv.createSpan({ text: `Mapping #${index + 1}` });

		const resolvedName = host.listNames.get(mapping.listId);
		if (resolvedName) {
			titleDiv.createSpan({ cls: "tvs-badge tvs-badge--ok", text: resolvedName });
		}

		const hasOverride =
			(mapping.allowCreateOverride && mapping.allowCreateOverride !== "inherit") ||
			(mapping.allowCreateCardOverride && mapping.allowCreateCardOverride !== "inherit") ||
			(mapping.allowDeleteOverride && mapping.allowDeleteOverride !== "inherit");
		if (hasOverride) {
			titleDiv.createSpan({ cls: "tvs-badge tvs-badge--warn", text: "Custom overrides" });
		}

		new Setting(cardHeader).addExtraButton((button) =>
			button
				.setIcon("trash")
				.setTooltip("Remove mapping")
				.onClick(() => {
					host.plugin.settings.mappings.splice(index, 1);
					void host.save();
					host.display();
				}),
		);

		const cardBody = card.createDiv({ cls: "tvs-mapping-card__body" });

		const settings = host.plugin.settings;
		const resolution = boardForMapping(mapping, settings);
		const ownBoard = registeredBoards(settings).find((board) => board.id === resolution.boardId);
		new Setting(cardBody)
			.setName("Trello board")
			.setDesc(
				resolution.fellBack
					? `⚠ This board is no longer registered under "Additional boards": this folder is skipped by every sync until you register it again or pick another board.`
					: mapping.boardId
						? `→ ${ownBoard?.name || mapping.boardId}`
						: "Empty = the default board. Start typing to pick one of your registered boards.",
			)
			.addText((text) => {
				text
					.setPlaceholder("Default board")
					.setValue(mapping.boardId ?? "")
					.onChange((value) => {
						setMappingBoard(mapping, value, settings.boardId);
						void host.save();
					});
				new TrelloPickerSuggest(
					host.app,
					text.inputEl,
					() => Promise.resolve(registeredBoards(settings).map((board) => ({ id: board.id, name: board.name || board.id }))),
					(board) => {
						setMappingBoard(mapping, board.id, settings.boardId);
						void host.save();
						host.display();
					},
				);
			});

		new Setting(cardBody)
			.setName("Trello list")
			.setDesc(
				resolvedName
					? `→ ${resolvedName}`
					: "Paste the list id from the Trello board URL. Start typing to see this board's lists by name.",
			)
			.addText((text) => {
				text
					.setPlaceholder("idList")
					.setValue(mapping.listId)
					.onChange((value) => {
						mapping.listId = value.trim();
						void host.save();
					});
				new TrelloPickerSuggest(
					host.app,
					text.inputEl,
					async () => {
						const { boardId } = boardForMapping(mapping, settings);
						if (boardId.trim() === "") {
							throw new Error("Set the board id above first.");
						}
						const lists = await host.plugin.client().getBoardLists(boardId);
						for (const list of lists) host.listNames.set(list.id, list.name);
						return lists;
					},
					(list) => {
						host.applyPickedList(mapping, list);
					},
				);
			});

		new Setting(cardBody)
			.setName("Folder")
			.setDesc("Vault folder synced with this Trello list.")
			.addText((text) => {
				text
					.setPlaceholder("Projects/Ideas")
					.setValue(mapping.folder)
					.onChange((value) => {
						mapping.folder = normalizeVaultPath(value.trim());
						void host.save();
					});
				new VaultPathSuggest(host.app, text.inputEl, () => host.folderCandidates());
			});

		new Setting(cardBody)
			.setName("Note template")
			.setDesc("Note used as the template for new notes created from this list; empty = a plain description.")
			.addText((text) => {
				text
					.setPlaceholder("Trello Card")
					.setValue(mapping.templateName)
					.onChange((value) => {
						mapping.templateName = value.trim();
						void host.save();
					});
				new VaultPathSuggest(host.app, text.inputEl, () =>
					host.app.vault.getMarkdownFiles().map((file) => file.basename),
				);
			});

		// Collapsible folder overrides (Directive R2)
		const details = cardBody.createEl("details", { cls: "tvs-mapping-card__details" });
		if (hasOverride) {
			details.open = true;
		}
		const summary = details.createEl("summary", { cls: "tvs-mapping-card__summary" });
		summary.createSpan({ text: "Folder overrides (create / delete)" });
		if (hasOverride) {
			summary.createSpan({ cls: "tvs-badge tvs-badge--warn", text: "Active" });
		}

		const detailsContent = details.createDiv({ cls: "tvs-mapping-card__details-content" });

		renderMappingOverride(host, detailsContent, {
			name: "Create missing notes (this folder)",
			globalName: "Create missing notes",
			globalEnabled: host.plugin.settings.allowCreate,
			descriptionPrefix: "Overrides",
			alwaysLabel: "Always create",
			neverLabel: "Never create",
			value: mapping.allowCreateOverride ?? "inherit",
			onChange: (mode) => {
				mapping.allowCreateOverride = mode;
			},
		});

		renderMappingOverride(host, detailsContent, {
			name: "Create missing cards (this folder)",
			globalName: "Create missing cards",
			globalEnabled: host.plugin.settings.allowCreateCards,
			descriptionPrefix: "Overrides",
			alwaysLabel: "Always create",
			neverLabel: "Never create",
			value: mapping.allowCreateCardOverride ?? "inherit",
			onChange: (mode) => {
				mapping.allowCreateCardOverride = mode;
			},
		});

		new Setting(detailsContent)
			.setName("Never trash notes in this folder")
			.setDesc(
				'Whatever the choices in "When a card changes on Trello" say, a note of this folder is kept instead of being moved to the trash.',
			)
			.addToggle((toggle) =>
				toggle.setValue(mapping.allowDeleteOverride === "off").onChange((value) => {
					mapping.allowDeleteOverride = value ? "off" : "inherit";
					void host.save();
				}),
			);
	});

	new Setting(root).addButton((button) =>
		button
			.setButtonText("Add a mapping")
			.setCta()
			.onClick(() => {
				host.plugin.settings.mappings.push({
					listId: "",
					folder: "",
					templateName: "",
					allowCreateOverride: "inherit",
					allowCreateCardOverride: "inherit",
					allowDeleteOverride: "inherit",
				});
				void host.save();
				host.display();
			}),
	);

	renderSeparators(host, root);
}
