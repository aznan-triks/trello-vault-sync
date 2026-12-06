import { Setting } from "obsidian";
import { DEFAULT_ATTACHMENTS_KEY, DEFAULT_LINKED_CARDS_KEY } from "../../core/attachmentRef";
import { DEFAULT_CARD_REF_KEY } from "../../core/cardRef";
import { DEFAULT_DUE_KEY } from "../../core/dueRef";
import { DEFAULT_DRY_RUN_PREFIX } from "../../core/journal";
import { DEFAULT_LABELS_KEY } from "../../core/labelRef";
import { DEFAULT_ACTIONS_PAGE_LIMIT, DEFAULT_RETRYABLE_STATUS_CODES } from "../../trello/client";
import { SettingsTransferModal } from "../../ui/SettingsTransferModal";
import type { SettingsTabHost } from "../host";
import {
	CHANGE_LOG_AVATAR_SIZES,
	DEFAULT_SETTINGS,
	LOG_MAX_ROWS_FLOOR,
	MAX_CONCURRENT_OPERATIONS_FLOOR,
	NOTE_NAME_MAX_LENGTH_CEILING,
	NOTE_NAME_MAX_LENGTH_FLOOR,
	safeFrontmatterKey,
	safeNonNegativeNumber,
	type ChangeLogAvatarSize,
} from "../types";

function renderTuning(host: SettingsTabHost, root: HTMLElement): void {
	const s = host.plugin.settings;
	new Setting(root).setName("Tuning").setHeading();
	host.track(
		host.numberField(
			root,
			"Auto-sync check every (seconds)",
			"How often auto-sync looks at whether it is time to sync. The interval above still decides when it actually syncs. Minimum 1.",
			() => s.autoSyncCheckSeconds,
			(v) => (s.autoSyncCheckSeconds = Math.round(v)),
			1,
		),
		"autoSyncCheckSeconds",
	);
	host.track(
		host.numberField(
			root,
			"Own-write grace (ms)",
			"After a sync, note edits within this time count as the sync's own writes and do not trigger a sync. Minimum 0.",
			() => s.ownWriteGraceMs,
			(v) => (s.ownWriteGraceMs = v),
			0,
		),
		"ownWriteGraceMs",
	);
	host.textField(
		root,
		"Retry on these HTTP statuses",
		"Comma-separated codes (100-599) that a failed request is retried on.",
		() => s.retryableStatusCodes.join(", "),
		(value) => {
			s.retryableStatusCodes = [
				...new Set(
					value
						.split(",")
						.map((part) => Number(part.trim()))
						.filter((code) => Number.isInteger(code) && code >= 100 && code <= 599),
				),
			];
		},
		DEFAULT_RETRYABLE_STATUS_CODES.join(", "),
	);
	host.track(
		host.numberField(
			root,
			"Change log page size",
			`Actions requested per Trello call by the change log. 1 to ${DEFAULT_ACTIONS_PAGE_LIMIT} (Trello's own maximum).`,
			() => s.changeLogPageSize,
			(v) => (s.changeLogPageSize = Math.round(v)),
			1,
			DEFAULT_ACTIONS_PAGE_LIMIT,
		),
		"changeLogPageSize",
	);
	host.track(
		host.numberField(
			root,
			"Change log max pages",
			"Maximum pages fetched when a board has more activity than one page (used by the change log and card-creation duplicate check). Minimum 1.",
			() => s.changeLogMaxPages,
			(v) => (s.changeLogMaxPages = Math.round(v)),
			1,
		),
		"changeLogMaxPages",
	);
	host.track(
		host.numberField(
			root,
			"Notes between UI pauses",
			"A scan over many notes pauses once every this many notes so Obsidian can repaint. Minimum 1.",
			() => s.yieldEveryNotes,
			(v) => (s.yieldEveryNotes = Math.round(v)),
			1,
		),
		"yieldEveryNotes",
	);
	host.track(
		host.numberField(
			root,
			"Title containment score",
			"Score (0 to 1) given when a note's name appears whole inside a card's title, or the reverse, when linking by name.",
			() => s.nameContainmentScore,
			(v) => (s.nameContainmentScore = v),
			0,
			1,
		),
		"nameContainmentScore",
	);
	host.track(
		host.textField(
			root,
			"Dry-run log prefix",
			"Put before every journal line of a dry run. Empty for none.",
			() => s.dryRunLogPrefix,
			(v) => (s.dryRunLogPrefix = v),
			DEFAULT_DRY_RUN_PREFIX,
		),
		"dryRunLogPrefix",
	);
	host.track(
		host.toggleField(
			root,
			"Success notices",
			"Show a notice when an operation finishes well. Errors are always shown.",
			() => s.showSuccessNotices,
			(v) => (s.showSuccessNotices = v),
		),
		"showSuccessNotices",
	);
	host.track(
		host.toggleField(
			root,
			"Queue notices",
			"Show a notice when an operation waits behind others or is already running.",
			() => s.showQueueNotices,
			(v) => (s.showQueueNotices = v),
		),
		"showQueueNotices",
	);
}

function renderReportLabels(host: SettingsTabHost, root: HTMLElement): void {
	const s = host.plugin.settings;
	new Setting(root).setName("Report wording and change log page").setHeading();
	root.createEl("p", {
		cls: "setting-item-description",
		text: "Reports are rewritten at every audit, so changing a heading takes effect on the next one (an old report keeps its old heading until then). A heading or group prefix must start with #.",
	});
	const heading = (
		name: string,
		key:
			| "linkReportHeading"
			| "locationReportHeading"
			| "changesReportHeading"
			| "orphanCardGroupPrefix"
			| "phantomNoteGroupPrefix"
			| "unlinkedNoteGroupPrefix",
		desc: string,
	) =>
		host.textField(
			root,
			name,
			desc,
			() => s[key],
			(value) => {
				s[key] = value.trim() === "" || !value.trimStart().startsWith("#") ? DEFAULT_SETTINGS[key] : value;
			},
			DEFAULT_SETTINGS[key],
		);
	heading("Link report heading", "linkReportHeading", "Title line of the link report.");
	heading("Location report heading", "locationReportHeading", "Title line of the location report.");
	heading("Change log report heading", "changesReportHeading", "Title line of the change log report.");
	heading("Heading prefix: cards without a note", "orphanCardGroupPrefix", "Starts each list's group of cards without a note, in the link report.");
	heading("Heading prefix: notes whose card is gone", "phantomNoteGroupPrefix", "Starts each folder's group of notes whose card is gone.");
	heading("Heading prefix: notes without a card", "unlinkedNoteGroupPrefix", "Starts each folder's group of notes with no card.");

	host.track(
		new Setting(root)
			.setName("Change log avatar size")
			.setDesc("Size of the avatars embedded in the HTML change log. Trello serves these sizes only; a larger one makes the page heavier.")
			.addDropdown((dropdown) => {
				for (const size of CHANGE_LOG_AVATAR_SIZES) dropdown.addOption(size, size === "original" ? "Original" : `${size} px`);
				dropdown.setValue(s.changeLogAvatarSize).onChange((value) => {
					s.changeLogAvatarSize = value as ChangeLogAvatarSize;
					void host.save();
				});
			}),
		"changeLogAvatarSize",
	);
	host.track(
		new Setting(root)
			.setName("Change log extra CSS")
			.setDesc("Appended to the HTML change log's own style, after it, so your rules win. Applied the next time the page is exported.")
			.addTextArea((area) =>
				area.setValue(s.changeLogHtmlExtraCss).onChange((value) => {
					s.changeLogHtmlExtraCss = value;
					void host.save();
				}),
			),
		"changeLogHtmlExtraCss",
	);
}

export function renderAdvancedTab(host: SettingsTabHost, root: HTMLElement): void {
	new Setting(root).setName("Advanced").setHeading();
	root.createEl("p", {
		cls: "setting-item-description",
		text: 'Matching tolerance, the progress panel, frontmatter key names. Rarely changed values (network retries, timings, report wording) are in "Expert settings" at the bottom.',
	});
	// Built here, shown last (moved to the end below): the settings that only matter when something needs adjusting.
	const expert = root.createEl("details", { cls: "tvs-settings__expert" });
	expert.createEl("summary", { text: "Expert settings - network retries, timings, report wording" });

	host.track(
		new Setting(expert)
			.setName("Decide from what changed since the last sync")
			.setDesc(
				"Decide each field from what changed since the last sync, instead of comparing modification times. A comment on a card or an unrelated edit then no longer makes the older text win. Off: the previous rule, which compares the note's and the card's last-modified times for the whole note; the remembered state of each pair is dropped.",
			)
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.useSyncBase).onChange((value) => {
					host.plugin.settings.useSyncBase = value;
					void host.save();
				}),
			),
		"useSyncBase",
	);

	host.track(
		new Setting(root)
			.setName("Similarity threshold")
			.setDesc("Minimum score (0 to 1) to automatically match a note to a card.")
			.addSlider((slider) =>
				slider
					.setLimits(0.1, 1, 0.05)
					.setValue(host.plugin.settings.similarityThreshold)
					.onChange((value) => {
						host.plugin.settings.similarityThreshold = value;
						void host.save();
					}),
			),
		"similarityThreshold",
	);

	host.track(
		new Setting(expert)
			.setName("Retries")
			.setDesc("Number of retries after a 429 response or a server error.")
			.addText((text) =>
				text.setValue(String(host.plugin.settings.maxRetries)).onChange((value) => {
					const parsed = Number.parseInt(value, 10);
					host.plugin.settings.maxRetries = safeNonNegativeNumber(parsed, 0);
					void host.save();
				}),
			),
		"maxRetries",
	);

	host.track(
		new Setting(expert)
			.setName("Initial delay (ms)")
			.setDesc("Wait before the first retry; it doubles on every subsequent attempt.")
			.addText((text) =>
				text.setValue(String(host.plugin.settings.baseDelayMs)).onChange((value) => {
					const parsed = Number.parseInt(value, 10);
					host.plugin.settings.baseDelayMs = safeNonNegativeNumber(parsed, 0);
					void host.save();
				}),
			),
		"baseDelayMs",
	);

	host.track(
		new Setting(expert)
			.setName("Request timeout (ms)")
			.setDesc("How long to wait for a single Trello response before treating it as a failed attempt.")
			.addText((text) =>
				text.setValue(String(host.plugin.settings.requestTimeoutMs)).onChange((value) => {
					const parsed = Number.parseInt(value, 10);
					host.plugin.settings.requestTimeoutMs = safeNonNegativeNumber(parsed, 0);
					void host.save();
				}),
			),
		"requestTimeoutMs",
	);

	host.track(
		new Setting(expert)
			.setName("Max retry wait (ms)")
			.setDesc("Ceiling on a single retry wait, regardless of how many attempts have already doubled the delay.")
			.addText((text) =>
				text.setValue(String(host.plugin.settings.maxBackoffDelayMs)).onChange((value) => {
					const parsed = Number.parseInt(value, 10);
					host.plugin.settings.maxBackoffDelayMs = safeNonNegativeNumber(parsed, 0);
					void host.save();
				}),
			),
		"maxBackoffDelayMs",
	);

	host.track(
		new Setting(root)
			.setName("Fetch attachments and checklists with the cards")
			.setDesc(
				"Gets every card's attachments and checklists in the same request as the cards — much faster. Off: one extra request per note for each, which keeps each response smaller on very heavy boards.",
			)
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.fetchCardDetailsWithCards).onChange((value) => {
					host.plugin.settings.fetchCardDetailsWithCards = value;
					void host.save();
				}),
			),
		"fetchCardDetailsWithCards",
	);

	host.track(
		new Setting(root)
			.setName("Show the progress panel")
			.setDesc("Floating panel with live progress while a sync runs. Off: the sync still runs, just silently.")
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.showPanel).onChange((value) => {
					host.plugin.settings.showPanel = value;
					void host.save();
					host.display();
				}),
			),
		"showPanel",
	);

	const holder = host.group(root, host.plugin.settings.showPanel);
	host.track(
		new Setting(holder)
			.setName("Auto-close (seconds)")
			.setDesc("0 keeps the panel open until closed manually.")
			.addText((text) =>
				text.setValue(String(host.plugin.settings.panelAutoCloseSeconds)).onChange((value) => {
					const parsed = Number.parseInt(value, 10);
					host.plugin.settings.panelAutoCloseSeconds = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
					void host.save();
				}),
			),
		"panelAutoCloseSeconds",
	);

	host.track(
		new Setting(holder)
			.setName("Keep panel open on error")
			.setDesc("A run that logged at least one error never auto-closes, even when auto-close above is > 0. Off: auto-close always applies, errors included.")
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.keepPanelOpenOnError).onChange((value) => {
					host.plugin.settings.keepPanelOpenOnError = value;
					void host.save();
				}),
			),
		"keepPanelOpenOnError",
	);
	host.groupHint(root, holder);

	host.track(
		new Setting(root)
			.setName("Journal lines kept")
			.setDesc(
				`Lines shown in the progress panel and the sidebar journal before the oldest is dropped. ` +
					`Minimum ${LOG_MAX_ROWS_FLOOR}. Every line is kept in data.json, so a very large value makes it heavy.`,
			)
			.addText((text) =>
				text.setValue(String(host.plugin.settings.logMaxRows)).onChange((value) => {
					const parsed = Number.parseInt(value, 10);
					if (!Number.isFinite(parsed)) return;
					host.plugin.settings.logMaxRows = Math.max(LOG_MAX_ROWS_FLOOR, parsed);
					void host.save();
				}),
			),
		"logMaxRows",
	);

	host.track(
		new Setting(root)
			.setName("Operations at the same time")
			.setDesc(
				`How many operations (syncs, audits, creations…) may run together, each with its own progress panel. ` +
					`One more waits for a free slot. 1 = one at a time. ` +
					`Minimum ${MAX_CONCURRENT_OPERATIONS_FLOOR}. A high value can hit Trello's rate limits.`,
			)
			.addText((text) =>
				text.setValue(String(host.plugin.settings.maxConcurrentOperations)).onChange((value) => {
					const parsed = Number.parseInt(value, 10);
					if (!Number.isFinite(parsed)) return;
					host.plugin.settings.maxConcurrentOperations = Math.max(MAX_CONCURRENT_OPERATIONS_FLOOR, parsed);
					void host.save();
				}),
			),
		"maxConcurrentOperations",
	);

	host.track(
		new Setting(root)
			.setName("Note name max length")
			.setDesc(
				`Longest note file name (without ".md") made from a card title — longer titles are cut. Applies to ` +
					`new notes and to renames when titles sync. Range ${NOTE_NAME_MAX_LENGTH_FLOOR}-` +
					`${NOTE_NAME_MAX_LENGTH_CEILING}. Changing it renames already-cut notes on their next sync.`,
			)
			.addText((text) =>
				text.setValue(String(host.plugin.settings.noteNameMaxLength)).onChange((value) => {
					const parsed = Number.parseInt(value, 10);
					if (!Number.isFinite(parsed)) return;
					host.plugin.settings.noteNameMaxLength = Math.max(
						NOTE_NAME_MAX_LENGTH_FLOOR,
						Math.min(parsed, NOTE_NAME_MAX_LENGTH_CEILING),
					);
					void host.save();
				}),
			),
		"noteNameMaxLength",
	);

	new Setting(root).setName("Frontmatter keys").setHeading();
	root.createEl("p", {
		cls: "setting-item-description",
		text: "The property name each synced value is written under. Change one only if it collides with something else already in your notes — the note that already exists under the old key needs updating by hand, this plugin never renames it for you. Leaving any of these fields empty resets it to its built-in default name on save.",
	});

	host.track(
		new Setting(root)
			.setName("Due date key")
			.setDesc("Frontmatter property that carries the card's due date.")
			.addText((text) =>
				text.setValue(host.plugin.settings.dueFrontmatterKey).onChange((value) => {
					host.plugin.settings.dueFrontmatterKey = safeFrontmatterKey(value, DEFAULT_DUE_KEY);
					void host.save();
				}),
			),
		"dueFrontmatterKey",
	);

	host.track(
		new Setting(root)
			.setName("Labels key")
			.setDesc("Frontmatter property that carries the card's labels.")
			.addText((text) =>
				text.setValue(host.plugin.settings.labelsFrontmatterKey).onChange((value) => {
					host.plugin.settings.labelsFrontmatterKey = safeFrontmatterKey(value, DEFAULT_LABELS_KEY);
					void host.save();
				}),
			),
		"labelsFrontmatterKey",
	);

	host.track(
		new Setting(root)
			.setName("Attachments key")
			.setDesc("Frontmatter property that carries the card's plain attachment urls.")
			.addText((text) =>
				text.setValue(host.plugin.settings.attachmentsFrontmatterKey).onChange((value) => {
					host.plugin.settings.attachmentsFrontmatterKey = safeFrontmatterKey(value, DEFAULT_ATTACHMENTS_KEY);
					void host.save();
				}),
			),
		"attachmentsFrontmatterKey",
	);

	host.track(
		new Setting(root)
			.setName("Linked cards key")
			.setDesc("Frontmatter property that carries a wikilink for each attachment pointing to another Trello card.")
			.addText((text) =>
				text.setValue(host.plugin.settings.linkedCardsFrontmatterKey).onChange((value) => {
					host.plugin.settings.linkedCardsFrontmatterKey = safeFrontmatterKey(value, DEFAULT_LINKED_CARDS_KEY);
					void host.save();
				}),
			),
		"linkedCardsFrontmatterKey",
	);

	host.track(
		new Setting(root)
			.setName("Card link key")
			.setDesc(
				"Frontmatter property that links a note to its card — every command depends on it. " +
					"⚠️ Changing this on a vault that already has linked notes orphans every one of them " +
					"until their frontmatter is updated to the new key too.",
			)
			.addText((text) =>
				text.setValue(host.plugin.settings.cardRefFrontmatterKey).onChange((value) => {
					host.plugin.settings.cardRefFrontmatterKey = safeFrontmatterKey(value, DEFAULT_CARD_REF_KEY);
					void host.save();
				}),
			),
		"cardRefFrontmatterKey",
	);

	host.track(
		new Setting(root)
			.setName('Write the "Trello" plugin\'s note id')
			.setDesc(
				'Also adds trello_plugin_note_id to every note this plugin links or creates, for people who still use the "Trello" plugin by nathonius alongside this one (the card link itself is already compatible).',
			)
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.writeTrelloPluginNoteId).onChange((value) => {
					host.plugin.settings.writeTrelloPluginNoteId = value;
					void host.save();
					host.display();
				}),
			),
		"writeTrelloPluginNoteId",
	);
	host.renderCleanupHelper(root, "plugin-note-id");

	new Setting(root).setName("Backup & restore settings").setHeading();
	new Setting(root)
		.setName("Export or import configuration (JSON)")
		.setDesc(
			"Back up your mappings, sync rules, and preferences to JSON, or restore them on another vault. API key and token are stripped by default on export and preserved on import when omitted.",
		)
		.addButton((button) =>
			button.setButtonText("Export JSON").onClick(() => {
				new SettingsTransferModal(host.app, "export", host.plugin.settings).open();
			}),
		)
		.addButton((button) =>
			button.setButtonText("Import JSON").onClick(() => {
				new SettingsTransferModal(host.app, "import", host.plugin.settings, async (next) => {
					host.plugin.settings = next;
					await host.save();
					host.display();
				}).open();
			}),
		);

	host.track(
		new Setting(expert)
			.setName("OAuth return bridge URL")
			.setDesc(
				"Optional HTTPS page (such as docs/auth.html hosted on GitHub Pages and added to your Trello Power-Up's Allowed Origins) that forwards Trello's #token fragment to obsidian://trello-vault-sync-auth. Empty = manual copy-paste after browser authorization.",
			)
			.addText((text) =>
				text
					.setPlaceholder("https://your-user.github.io/trello-vault-sync/auth.html")
					.setValue(host.plugin.settings.oauthReturnUrl)
					.onChange((value) => {
						host.plugin.settings.oauthReturnUrl = value.trim();
						void host.save();
					}),
			),
		"oauthReturnUrl",
	);

	renderTuning(host, expert);
	renderReportLabels(host, expert);
	root.appendChild(expert);
}
