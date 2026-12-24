import { Setting } from "obsidian";
import { TrelloPickerSuggest } from "../../ui/TrelloPickerSuggest";
import { VaultPathSuggest } from "../../ui/VaultPathSuggest";
import type { SettingsTabHost } from "../host";
import { normalizeVaultPath, type OrphanCardScope, type PhantomNoteScope } from "../types";

export function renderCreationTab(host: SettingsTabHost, root: HTMLElement): void {
	root.createEl("p", {
		cls: "setting-item-description",
		text:
			"Three terms used throughout this tab and in audit reports — an orphan card is a Trello card " +
			"(not archived) that no note links to; a phantom note is a note whose card link points to a card " +
			"that no longer exists (deleted or archived); an unlinked note is a note with no card link at all.",
	});

	new Setting(root).setName("Note creation from a card").setHeading();
	root.createEl("p", {
		cls: "setting-item-description",
		text: "Fallback settings when creating a note from a card — fallback destination folder for unmapped lists, and fallback note template when no mapping template is specified.",
	});

	host.track(
		new Setting(root)
			.setName("Folder for cards without a note (fallback)")
			.setDesc(
				'Destination for "Create a note from an unlinked card" — checked in this order: (1) the folder mapped ' +
					"to the card's list, if any (Mappings tab), (2) this fallback folder, used directly with no " +
					"prompt, (3) if this is left empty, you're asked for a folder each time instead.",
			)
			.addText((text) => {
				text
					.setPlaceholder("Projects")
					.setValue(host.plugin.settings.orphanCardFolder)
					.onChange((value) => {
						host.plugin.settings.orphanCardFolder = normalizeVaultPath(value.trim());
						void host.save();
					});
				new VaultPathSuggest(host.app, text.inputEl, () => host.folderCandidates());
			}),
		"orphanCardFolder",
	);

	host.track(
		new Setting(root)
			.setName("Default note template")
			.setDesc(
				"Fallback note template when creating a note from a card whose list has no mapping template. " +
					"Empty creates a bare note with only the card-link frontmatter, no template content.",
			)
			.addText((text) => {
				text
					.setPlaceholder("Trello Card")
					.setValue(host.plugin.settings.defaultTemplateName)
					.onChange((value) => {
						host.plugin.settings.defaultTemplateName = value.trim();
						void host.save();
					});
				new VaultPathSuggest(host.app, text.inputEl, () =>
					host.app.vault.getMarkdownFiles().map((file) => file.basename),
				);
			}),
		"defaultTemplateName",
	);

	host.track(
		new Setting(root)
			.setName('Offer "create all" for cards without a note')
			.setDesc("When multiple orphan cards are detected, show an option at the top of the picker to create notes for all of them at once.")
			.addToggle((toggle) => {
				toggle.setValue(host.plugin.settings.orphanCardBatchCreate).onChange((value) => {
					host.plugin.settings.orphanCardBatchCreate = value;
					void host.save();
				});
			}),
		"orphanCardBatchCreate",
	);

	host.track(
		new Setting(root)
			.setName('Confirm "create all"')
			.setDesc(
				'On by default — shows a confirmation dialog with the count before "Create for ALL" runs, in both the orphan-card and phantom-note pickers. Off skips straight to creating.',
			)
			.addToggle((toggle) => {
				toggle.setValue(host.plugin.settings.confirmBatchCreate).onChange((value) => {
					host.plugin.settings.confirmBatchCreate = value;
					void host.save();
				});
			}),
		"confirmBatchCreate",
	);

	host.track(
		new Setting(root)
			.setName("Where to look for cards without a note")
			.setDesc("Which orphan cards are considered candidates when creating notes.")
			.addDropdown((dropdown) => {
				dropdown
					.addOption("all", "All unlinked cards on the board")
					.addOption("mapped-lists-only", "Only cards in mapped Trello lists")
					.setValue(host.plugin.settings.orphanCardScope)
					.onChange((value) => {
						host.plugin.settings.orphanCardScope = value as OrphanCardScope;
						void host.save();
					});
			}),
		"orphanCardScope",
	);

	new Setting(root).setName("Cards for notes whose card is gone").setHeading();
	root.createEl("p", {
		cls: "setting-item-description",
		text: "Destination list and options when creating Trello cards from phantom or unlinked notes.",
	});

	const phantomListName = host.listNames.get(host.plugin.settings.phantomCardListId);
	new Setting(root)
		.setName("List for the recreated cards")
		.setDesc(
			(phantomListName ? `→ ${phantomListName}. ` : "") +
				'Default Trello list where phantom and unlinked notes are created as cards (e.g. "Inbox" or ' +
				'"Unorganized"). Order of priority: see "Prefer folder mapping" below for how this list and a ' +
				"folder's mapped list are chosen between. Leave empty to be prompted each time, unless a " +
				"folder mapping applies.",
		)
		.addText((text) => {
			text
				.setPlaceholder("idList")
				.setValue(host.plugin.settings.phantomCardListId)
				.onChange((value) => {
					host.plugin.settings.phantomCardListId = value.trim();
					void host.save();
				});
			new TrelloPickerSuggest(
				host.app,
				text.inputEl,
				async () => {
					if (host.plugin.settings.boardId.trim() === "") {
						throw new Error("Set the board id above first.");
					}
					const lists = await host.plugin.client().getBoardLists(host.plugin.settings.boardId);
					for (const list of lists) host.listNames.set(list.id, list.name);
					return lists;
				},
				(list) => {
					host.plugin.settings.phantomCardListId = list.id;
					text.setValue(list.id);
					void host.save();
					host.display();
				},
			);
		});

	host.track(
		new Setting(root)
			.setName("Prefer folder mapping")
			.setDesc(
				'Decides the order of priority for the destination list above. On: (1) the note\'s folder mapped ' +
					"list, if any, (2) the destination list above, (3) ask. Off (default): (1) the destination " +
					"list above, if set, (2) the note's folder mapped list, if any, (3) ask.",
			)
			.addToggle((toggle) => {
				toggle.setValue(host.plugin.settings.phantomNotePreferFolderMapping).onChange((value) => {
					host.plugin.settings.phantomNotePreferFolderMapping = value;
					void host.save();
				});
			}),
		"phantomNotePreferFolderMapping",
	);

	host.track(
		new Setting(root)
			.setName("Where to look for notes whose card is gone")
			.setDesc(
				"Which notes are considered candidates when scanning for phantom and unlinked notes " +
					"(see the definitions above).",
			)
			.addDropdown((dropdown) => {
				dropdown
					.addOption("all-unlinked", "All unlinked & phantom notes in vault scope")
					.addOption("mapped-folders-only", "Phantom notes + unlinked notes in mapped folders")
					.addOption("phantom-only", "Only phantom notes (broken card links)")
					.setValue(host.plugin.settings.phantomNoteScope)
					.onChange((value) => {
						host.plugin.settings.phantomNoteScope = value as PhantomNoteScope;
						void host.save();
					});
			}),
		"phantomNoteScope",
	);

	new Setting(root).setName("Create from audit report").setHeading();
	root.createEl("p", {
		cls: "setting-item-description",
		text:
			'What "Create from audit report (unchecked items)" does with the link audit report: items you ticked are left ' +
			"alone, unchecked ones are created (after a preview). Broken-link notes are never included — use " +
			'"Recreate the missing cards of notes" for those.',
	});

	host.track(
		new Setting(root)
			.setName("Unchecked cards without a note → notes")
			.setDesc("Create a note for each orphan card left unchecked in the report (same folder rules as above).")
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.auditReportCreateNotes).onChange((value) => {
					host.plugin.settings.auditReportCreateNotes = value;
					void host.save();
				}),
			),
		"auditReportCreateNotes",
	);

	host.track(
		new Setting(root)
			.setName("Unchecked notes without a card → cards")
			.setDesc(
				"Create a Trello card for each unlinked note left unchecked in the report (same list rules as above). " +
					"With both toggles off, the command does nothing.",
			)
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.auditReportCreateCards).onChange((value) => {
					host.plugin.settings.auditReportCreateCards = value;
					void host.save();
				}),
			),
		"auditReportCreateCards",
	);

	host.track(
		new Setting(root)
			.setName("Apply creation scopes to the audit report")
			.setDesc(
				'On by default — the link audit report lists only the orphan cards and unlinked notes allowed by the two ' +
					'"detection scope" settings above, so its counts match the creation pickers. Off lists every one.',
			)
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.auditReportApplyCreationScopes).onChange((value) => {
					host.plugin.settings.auditReportApplyCreationScopes = value;
					void host.save();
				}),
			),
		"auditReportApplyCreationScopes",
	);

	host.track(
		new Setting(root)
			.setName("Auto-check processed items in the link report")
			.setDesc(
				'On by default — automatically ticks [x] in the link report note for every item created or linked by "Create from the link report" and "Link matching cards and notes from the link report".',
			)
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.auditReportAutoCheck).onChange((value) => {
					host.plugin.settings.auditReportAutoCheck = value;
					void host.save();
				}),
			),
		"auditReportAutoCheck",
	);

	host.track(
		new Setting(root)
			.setName("Exclude separator cards from orphan audit")
			.setDesc(
				"On by default — when a separator label is configured in Mappings, separator cards are not reported as orphan cards in the link audit report or orphan-card picker.",
			)
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.auditExcludeSeparatorCards).onChange((value) => {
					host.plugin.settings.auditExcludeSeparatorCards = value;
					void host.save();
				}),
			),
		"auditExcludeSeparatorCards",
	);
}
