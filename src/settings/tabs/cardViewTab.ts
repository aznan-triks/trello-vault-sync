import { Setting } from "obsidian";
import {
	ALL_CARD_VIEW_EDITABLE_FIELDS,
	CARD_VIEW_SECTION_LABELS,
	COMMENTS_LIMIT_CEILING,
	type CardViewEditableField,
} from "../../core/cardViewModel";
import type { SettingsTabHost } from "../host";

const CARD_VIEW_EDITABLE_LABELS: Record<CardViewEditableField, string> = {
	title: "the title",
	description: "the description",
	due: "the due date",
	labels: "the labels",
	members: "the members",
	list: "the list (move the card)",
	board: "the board (move the card to another board; Trello may drop labels and custom fields the board lacks)",
	checklists: "the checklists",
	comments: "the comments",
	customFields: "the custom fields",
	attachments: "the attachments (add a link)",
	archive: "archiving the card",
};

function moveCardViewSection(host: SettingsTabHost, index: number, delta: number): void {
	const order = host.plugin.settings.cardView.sectionOrder;
	const target = index + delta;
	const moved = order[index];
	const other = order[target];
	if (moved === undefined || other === undefined) return;
	order[index] = other;
	order[target] = moved;
	void host.save();
	host.display();
}

export function renderCardViewTab(host: SettingsTabHost, root: HTMLElement): void {
	const v = host.plugin.settings.cardView;
	new Setting(root).setName("Card view").setHeading();
	root.createEl("p", {
		cls: "setting-item-description",
		text: "A side panel that shows the Trello card of the open note, loaded with a single request, and lets you edit it. Each part below can be hidden or made read-only.",
	});
	host.track(
		host.toggleField(
			root,
			"Enable the card view",
			"Off: the card view stays disabled and makes no Trello requests. Takes effect immediately.",
			() => v.enabled,
			(x) => (v.enabled = x),
		),
		"cardView.enabled",
	);
	host.track(
		host.toggleField(root, "Open at startup", "Open the card view when Obsidian starts.", () => v.openOnStartup, (x) => (v.openOnStartup = x)),
		"cardView.openOnStartup",
	);
	host.track(
		new Setting(root)
			.setName("Side")
			.setDesc("Which side panel the view opens in.")
			.addDropdown((d) =>
				d.addOption("right", "Right").addOption("left", "Left").setValue(v.side).onChange((x) => {
					v.side = x as "left" | "right";
					void host.save();
				}),
			),
		"cardView.side",
	);
	host.track(
		host.toggleField(
			root,
			"Refresh while hidden",
			"Off: no request is made while the view is not visible; it reloads when shown.",
			() => v.refreshWhenHidden,
			(x) => (v.refreshWhenHidden = x),
		),
		"cardView.refreshWhenHidden",
	);
	host.track(
		host.numberField(
			root,
			"Follow delay (ms)",
			"Wait after you switch note before the view follows. Minimum 0.",
			() => v.followDelayMs,
			(x) => (v.followDelayMs = x),
			0,
		),
		"cardView.followDelayMs",
	);

	new Setting(root).setName("What the view shows").setHeading();
	root.createEl("p", {
		cls: "setting-item-description",
		text: "Order and visibility, for every card. A single card can differ: use the gear in the view's header.",
	});
	v.sectionOrder.forEach((section, index) => {
		new Setting(root)
			.setName(CARD_VIEW_SECTION_LABELS[section])
			.addToggle((toggle) =>
				toggle.setValue(v.sections[section]).onChange((x) => {
					v.sections[section] = x;
					void host.save();
				}),
			)
			.addExtraButton((b) =>
				b
					.setIcon("arrow-up")
					.setTooltip("Move up")
					.setDisabled(index === 0)
					.onClick(() => moveCardViewSection(host, index, -1)),
			)
			.addExtraButton((b) =>
				b
					.setIcon("arrow-down")
					.setTooltip("Move down")
					.setDisabled(index === v.sectionOrder.length - 1)
					.onClick(() => moveCardViewSection(host, index, 1)),
			);
	});
	host.track(
		host.toggleField(
			root,
			"Show empty sections",
			'On: a section with nothing in it says so ("No labels"). Off: it is hidden.',
			() => v.showEmptySections,
			(x) => (v.showEmptySections = x),
		),
		"cardView.showEmptySections",
	);
	host.track(
		host.toggleField(
			root,
			"Render Markdown",
			"Show the description and the comments as formatted Markdown.",
			() => v.renderMarkdown,
			(x) => (v.renderMarkdown = x),
		),
		"cardView.renderMarkdown",
	);
	host.track(
		host.textField(
			root,
			"Date format",
			"A moment.js format such as DD/MM/YYYY HH:mm. Empty uses your system's format.",
			() => v.dateFormat,
			(x) => (v.dateFormat = x),
			"DD/MM/YYYY HH:mm",
		),
		"cardView.dateFormat",
	);
	host.track(
		host.numberField(
			root,
			"Due soon within (hours)",
			"A due date closer than this is highlighted as soon. Minimum 0.",
			() => v.dueSoonHours,
			(x) => (v.dueSoonHours = x),
			0,
		),
		"cardView.dueSoonHours",
	);
	host.track(
		new Setting(root)
			.setName("Open links in")
			.setDesc('Where "Open on Trello" and card links go.')
			.addDropdown((d) =>
				d.addOption("browser", "Browser").addOption("desktop-app", "Trello desktop app").setValue(v.openLinksIn).onChange((x) => {
					v.openLinksIn = x as "browser" | "desktop-app";
					void host.save();
				}),
			),
		"cardView.openLinksIn",
	);

	new Setting(root).setName("Loading").setHeading();
	host.track(
		host.numberField(
			root,
			"Card cache (seconds)",
			"A loaded card is reused for this long. 0 reloads at every display.",
			() => v.cacheSeconds,
			(x) => (v.cacheSeconds = x),
			0,
		),
		"cardView.cacheSeconds",
	);
	host.track(
		host.numberField(
			root,
			"Board data cache (seconds)",
			"The board's lists, labels, members and field definitions, loaded when you first edit.",
			() => v.boardCacheSeconds,
			(x) => (v.boardCacheSeconds = x),
			0,
		),
		"cardView.boardCacheSeconds",
	);
	host.track(
		host.numberField(
			root,
			"Comments loaded",
			`Comments fetched with the card. 0 loads none. At most ${COMMENTS_LIMIT_CEILING} (Trello's own limit).`,
			() => v.commentsLimit,
			(x) => (v.commentsLimit = Math.round(x)),
			0,
			COMMENTS_LIMIT_CEILING,
		),
		"cardView.commentsLimit",
	);

	new Setting(root).setName("Editing").setHeading();
	host.track(
		host.toggleField(
			root,
			"Allow editing",
			"Off: the view is read-only whatever the switches below say.",
			() => v.allowEditing,
			(x) => {
				v.allowEditing = x;
				host.display();
			},
		),
		"cardView.allowEditing",
	);
	const holder = host.group(root, v.allowEditing);
	for (const field of ALL_CARD_VIEW_EDITABLE_FIELDS) {
		host.toggleField(holder, `Edit ${CARD_VIEW_EDITABLE_LABELS[field]}`, "", () => v.editable[field], (x) => (v.editable[field] = x));
	}
	host.track(
		new Setting(holder)
			.setName("Moved card goes to")
			.setDesc("Where a card lands in its new list.")
			.addDropdown((d) =>
				d.addOption("top", "Top").addOption("bottom", "Bottom").setValue(v.movedCardPosition).onChange((x) => {
					v.movedCardPosition = x as "top" | "bottom";
					void host.save();
				}),
			),
		"cardView.movedCardPosition",
	);
	host.track(
		host.toggleField(
			holder,
			"Confirm before archiving",
			"Ask before the Archive button archives the card.",
			() => v.confirmArchive,
			(x) => (v.confirmArchive = x),
		),
		"cardView.confirmArchive",
	);
	host.track(
		host.toggleField(
			holder,
			"Update the note after an edit",
			'After an edit, run "Update this note from its card" so the note follows.',
			() => v.pullAfterEdit,
			(x) => (v.pullAfterEdit = x),
		),
		"cardView.pullAfterEdit",
	);
	host.track(
		host.numberField(
			holder,
			"Quick due-date preset hour (0-23)",
			'Local hour used by the "Today", "Tomorrow", and "+1 week" buttons in the due-date editor.',
			() => v.quickDueHour,
			(x) => (v.quickDueHour = Math.round(x)),
			0,
			23,
		),
		"cardView.quickDueHour",
	);
	host.groupHint(root, holder);
	root.createEl("p", {
		cls: "setting-item-description",
		text: "Deleting a comment, a checklist item, an attachment or the card is deliberately not offered: those cannot be undone on Trello.",
	});
}
