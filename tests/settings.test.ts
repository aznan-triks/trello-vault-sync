import { describe, expect, test } from "vitest";
import { DEFAULT_SETTINGS, normalizeSettings, type PhantomNoteScope } from "../src/settings/types";

describe("normalizeSettings", () => {
	test("keeps a well-formed payload as is", () => {
		const settings = normalizeSettings({ ...DEFAULT_SETTINGS, marginSeconds: 30, maxRetries: 5 });
		expect(settings.marginSeconds).toBe(30);
		expect(settings.maxRetries).toBe(5);
	});

	test("falls back to the default when a numeric field is corrupted", () => {
		const settings = normalizeSettings({ marginSeconds: "soon" as unknown as number });
		expect(settings.marginSeconds).toBe(DEFAULT_SETTINGS.marginSeconds);
	});

	test("falls back to the default when a numeric field is NaN or non-finite", () => {
		expect(normalizeSettings({ marginSeconds: Number.NaN }).marginSeconds).toBe(
			DEFAULT_SETTINGS.marginSeconds,
		);
		expect(normalizeSettings({ baseDelayMs: Number.POSITIVE_INFINITY }).baseDelayMs).toBe(
			DEFAULT_SETTINGS.baseDelayMs,
		);
	});

	test("clamps a negative numeric field to zero instead of disabling the feature it guards", () => {
		expect(normalizeSettings({ marginSeconds: -30 }).marginSeconds).toBe(0);
	});

	test("no arbitrary ceiling on retries or delays: the user's value is kept", () => {
		expect(normalizeSettings({ maxRetries: 9999 }).maxRetries).toBe(9999);
		expect(normalizeSettings({ baseDelayMs: 10_000_000 }).baseDelayMs).toBe(10_000_000);
		expect(normalizeSettings({ maxBackoffDelayMs: 10_000_000 }).maxBackoffDelayMs).toBe(10_000_000);
	});

	test("falls back to the default when a string field is not a string", () => {
		const settings = normalizeSettings({ apiKey: 12345 as unknown as string });
		expect(settings.apiKey).toBe(DEFAULT_SETTINGS.apiKey);
	});

	test("falls back a mapping's non-string fields individually", () => {
		const settings = normalizeSettings({
			mappings: [{ listId: 42, folder: null, templateName: {} } as never],
		});
		expect(settings.mappings[0]).toEqual({
			listId: "",
			folder: "",
			templateName: "",
			allowCreateOverride: "inherit",
			allowCreateCardOverride: "inherit",
			allowDeleteOverride: "inherit",
		});
	});

	test("falls back a mapping's corrupted or missing override fields to inherit", () => {
		const settings = normalizeSettings({
			mappings: [{ listId: "l1", folder: "F", templateName: "", allowCreateOverride: "maybe" } as never],
		});
		expect(settings.mappings[0]?.allowCreateOverride).toBe("inherit");
		expect(settings.mappings[0]?.allowCreateCardOverride).toBe("inherit");
		expect(settings.mappings[0]?.allowDeleteOverride).toBe("inherit");
	});

	test("defaults allowCreateCards to false and normalizes boolean", () => {
		expect(normalizeSettings({}).allowCreateCards).toBe(false);
		expect(normalizeSettings({ allowCreateCards: true }).allowCreateCards).toBe(true);
		expect(normalizeSettings({ allowCreateCards: "true" as never }).allowCreateCards).toBe(false);
	});

	test("strips a leading slash from scope/reportPath so a folder match is never silently empty", () => {
		const settings = normalizeSettings({ scope: "/WoT", reportPath: "/WoT/Report.md" });
		expect(settings.scope).toBe("WoT");
		expect(settings.reportPath).toBe("WoT/Report.md");
	});

	test("normalizes changesHtmlPath the same way as reportPath", () => {
		const settings = normalizeSettings({ changesHtmlPath: "\\WoT\\Changes.html" });
		expect(settings.changesHtmlPath).toBe("WoT/Changes.html");
	});

	test("normalizes a mapping's folder the same way", () => {
		const settings = normalizeSettings({
			mappings: [{ listId: "l1", folder: "\\WoT\\85_Idées\\", templateName: "" }],
		});
		expect(settings.mappings[0]?.folder).toBe("WoT/85_Idées");
	});

	test("defaults excludedFolders to an empty list", () => {
		expect(normalizeSettings({}).excludedFolders).toEqual([]);
	});

	test("normalizes each excluded folder and drops empty entries", () => {
		const settings = normalizeSettings({ excludedFolders: ["\\Archive\\", "", "WoT/90_Fins/"] });
		expect(settings.excludedFolders).toEqual(["Archive", "WoT/90_Fins"]);
	});

	test("falls back to an empty list when excludedFolders is not an array", () => {
		expect(normalizeSettings({ excludedFolders: "Archive" as unknown as string[] }).excludedFolders).toEqual([]);
	});

	test("defaults ribbonCommandIds to the 5 built-in ribbon buttons", () => {
		expect(normalizeSettings({}).ribbonCommandIds).toEqual(DEFAULT_SETTINGS.ribbonCommandIds);
	});

	test("keeps an empty ribbonCommandIds as is — the user unchecked every ribbon button", () => {
		expect(normalizeSettings({ ribbonCommandIds: [] }).ribbonCommandIds).toEqual([]);
	});

	test("keeps a stale ribbonCommandIds entry — filtering an id no longer in COMMANDS happens at ribbon-build time, not here", () => {
		expect(normalizeSettings({ ribbonCommandIds: ["a-removed-command"] }).ribbonCommandIds).toEqual([
			"a-removed-command",
		]);
	});

	test("falls back to the default when ribbonCommandIds is not an array", () => {
		expect(normalizeSettings({ ribbonCommandIds: "sync-vault" as unknown as string[] }).ribbonCommandIds).toEqual(
			DEFAULT_SETTINGS.ribbonCommandIds,
		);
	});

	test("drops non-string entries from a corrupted ribbonCommandIds array", () => {
		expect(normalizeSettings({ ribbonCommandIds: ["sync-vault", 42, null] as never }).ribbonCommandIds).toEqual([
			"sync-vault",
		]);
	});

	test("defaults ribbonIconColors to empty object", () => {
		expect(normalizeSettings({}).ribbonIconColors).toEqual({});
	});

	test("normalizes ribbonIconColors and preserves valid hex colors", () => {
		const raw = {
			"sync-active-note": "#7c3aed",
			"open-sidebar": "#ff0000",
			"invalid-color": "not-a-color",
			"non-hex": "red",
		};
		expect(normalizeSettings({ ribbonIconColors: raw }).ribbonIconColors).toEqual({
			"sync-active-note": "#7c3aed",
			"open-sidebar": "#ff0000",
		});
	});

	test("falls back to empty object when ribbonIconColors is not an object", () => {
		expect(normalizeSettings({ ribbonIconColors: "invalid" as never }).ribbonIconColors).toEqual({});
		expect(normalizeSettings({ ribbonIconColors: [1, 2, 3] as never }).ribbonIconColors).toEqual({});
		expect(normalizeSettings({ ribbonIconColors: null as never }).ribbonIconColors).toEqual({});
	});

	test("migrates legacy settings by prepending open-sidebar when upgrading from older version", () => {
		// Older payload without ribbonIconColors and without open-sidebar in ribbonCommandIds
		const legacy = {
			ribbonCommandIds: ["sync-active-note", "sync-vault", "sync-all-mappings", "audit-links"],
		};
		const normalized = normalizeSettings(legacy);
		expect(normalized.ribbonCommandIds).toEqual([
			"open-sidebar",
			"sync-active-note",
			"sync-vault",
			"sync-all-mappings",
			"audit-links",
		]);
	});

	test("preserves customized ribbonCommandIds without open-sidebar when ribbonIconColors is present", () => {
		// New payload where user intentionally removed open-sidebar
		const current = {
			ribbonCommandIds: ["sync-active-note", "sync-vault"],
			ribbonIconColors: {},
		};
		const normalized = normalizeSettings(current);
		expect(normalized.ribbonCommandIds).toEqual(["sync-active-note", "sync-vault"]);
	});

	test("defaults labelsSyncMode to merge — the non-destructive choice", () => {
		expect(normalizeSettings({}).labelsSyncMode).toBe("merge");
	});

	test("keeps an explicit overwrite choice for labelsSyncMode", () => {
		expect(normalizeSettings({ labelsSyncMode: "overwrite" }).labelsSyncMode).toBe("overwrite");
	});

	test("falls back to merge when labelsSyncMode is corrupted", () => {
		expect(normalizeSettings({ labelsSyncMode: "delete-everything" as never }).labelsSyncMode).toBe("merge");
	});

	test("defaults every frontmatter key to its historical value", () => {
		const settings = normalizeSettings({});
		expect(settings.cardRefFrontmatterKey).toBe("trello_board_card_id");
		expect(settings.dueFrontmatterKey).toBe("trello_due");
		expect(settings.labelsFrontmatterKey).toBe("trello_labels");
	});

	test("keeps a trimmed custom frontmatter key", () => {
		const settings = normalizeSettings({
			cardRefFrontmatterKey: "  card_link  ",
			dueFrontmatterKey: "deadline",
			labelsFrontmatterKey: "tags_trello",
		});
		expect(settings.cardRefFrontmatterKey).toBe("card_link");
		expect(settings.dueFrontmatterKey).toBe("deadline");
		expect(settings.labelsFrontmatterKey).toBe("tags_trello");
	});

	test("falls back to the default when a frontmatter key is blank or not a string", () => {
		const settings = normalizeSettings({
			cardRefFrontmatterKey: "   ",
			dueFrontmatterKey: 42 as unknown as string,
		});
		expect(settings.cardRefFrontmatterKey).toBe("trello_board_card_id");
		expect(settings.dueFrontmatterKey).toBe("trello_due");
	});

	test("defaults syncAttachments to on", () => {
		expect(normalizeSettings({}).syncAttachments).toBe(true);
	});

	test("keeps an explicit syncAttachments: false", () => {
		expect(normalizeSettings({ syncAttachments: false }).syncAttachments).toBe(false);
	});

	test("defaults syncLinkedCards to on and keeps an explicit false", () => {
		expect(normalizeSettings({}).syncLinkedCards).toBe(true);
		expect(normalizeSettings({ syncLinkedCards: false }).syncLinkedCards).toBe(false);
	});

	test("defaults the attachment frontmatter keys to their historical values", () => {
		const settings = normalizeSettings({});
		expect(settings.attachmentsFrontmatterKey).toBe("trello_attachments");
		expect(settings.linkedCardsFrontmatterKey).toBe("trello_linked_cards");
	});

	test("keeps trimmed custom attachment frontmatter keys", () => {
		const settings = normalizeSettings({
			attachmentsFrontmatterKey: "  pj  ",
			linkedCardsFrontmatterKey: "cartes_liees",
		});
		expect(settings.attachmentsFrontmatterKey).toBe("pj");
		expect(settings.linkedCardsFrontmatterKey).toBe("cartes_liees");
	});

	test("falls back to the default when an attachment frontmatter key is blank or not a string", () => {
		const settings = normalizeSettings({
			attachmentsFrontmatterKey: "   ",
			linkedCardsFrontmatterKey: 42 as unknown as string,
		});
		expect(settings.attachmentsFrontmatterKey).toBe("trello_attachments");
		expect(settings.linkedCardsFrontmatterKey).toBe("trello_linked_cards");
	});

	test("defaults syncChecklists to on", () => {
		expect(normalizeSettings({}).syncChecklists).toBe(true);
	});

	test("keeps an explicit syncChecklists: false", () => {
		expect(normalizeSettings({ syncChecklists: false }).syncChecklists).toBe(false);
	});

	test("defaults checklistHeading to its historical value", () => {
		expect(normalizeSettings({}).checklistHeading).toBe("## Checklist");
	});

	test("keeps a trimmed custom checklistHeading", () => {
		expect(normalizeSettings({ checklistHeading: "  ## Tâches  " }).checklistHeading).toBe("## Tâches");
	});

	test("falls back to the default when checklistHeading is blank or not a string", () => {
		expect(normalizeSettings({ checklistHeading: "   " }).checklistHeading).toBe("## Checklist");
		expect(normalizeSettings({ checklistHeading: 42 as unknown as string }).checklistHeading).toBe(
			"## Checklist",
		);
	});

	test("defaults historyEnabled to on and historyMaxRuns to 20", () => {
		const settings = normalizeSettings({});
		expect(settings.historyEnabled).toBe(true);
		expect(settings.historyMaxRuns).toBe(20);
	});

	test("keeps an explicit historyEnabled: false", () => {
		expect(normalizeSettings({ historyEnabled: false }).historyMaxRuns).toBe(20);
		expect(normalizeSettings({ historyEnabled: false }).historyEnabled).toBe(false);
	});

	test("historyMaxRuns has no ceiling, only a floor of zero", () => {
		expect(normalizeSettings({ historyMaxRuns: 999_999 }).historyMaxRuns).toBe(999_999);
		expect(normalizeSettings({ historyMaxRuns: -3 }).historyMaxRuns).toBe(0);
	});

	test("maxConcurrentOperations defaults to 3 and has a floor of 1 and no ceiling, with the default when corrupted", () => {
		expect(normalizeSettings({}).maxConcurrentOperations).toBe(3);
		expect(normalizeSettings({ maxConcurrentOperations: 0 }).maxConcurrentOperations).toBe(1);
		expect(normalizeSettings({ maxConcurrentOperations: 99 }).maxConcurrentOperations).toBe(99);
		expect(normalizeSettings({ maxConcurrentOperations: "x" as unknown as number }).maxConcurrentOperations).toBe(3);
	});

	test("clamps noteNameMaxLength and logMaxRows into their ranges, with defaults when corrupted", () => {
		expect(normalizeSettings({}).noteNameMaxLength).toBe(120);
		expect(normalizeSettings({ noteNameMaxLength: 5 }).noteNameMaxLength).toBe(20);
		expect(normalizeSettings({ noteNameMaxLength: 9999 }).noteNameMaxLength).toBe(255);
		expect(normalizeSettings({}).logMaxRows).toBe(60);
		expect(normalizeSettings({ logMaxRows: 1 }).logMaxRows).toBe(10);
		expect(normalizeSettings({ logMaxRows: "x" as unknown as number }).logMaxRows).toBe(60);
	});

	test("falls back historyMaxRuns to the default when corrupted", () => {
		expect(normalizeSettings({ historyMaxRuns: "lots" as unknown as number }).historyMaxRuns).toBe(20);
	});

	test("fetches attachments and checklists together with the cards by default", () => {
		expect(normalizeSettings({}).fetchCardDetailsWithCards).toBe(true);
		expect(normalizeSettings({ fetchCardDetailsWithCards: false }).fetchCardDetailsWithCards).toBe(false);
	});

	test("defaults the cover/attachment-download settings", () => {
		const settings = normalizeSettings({});
		expect(settings.syncCardCover).toBe(true);
		expect(settings.coverFrontmatterKey).toBe("banner");
		expect(settings.downloadAttachments).toBe(false);
		expect(settings.attachmentsDestination).toBe("note-folder");
		expect(settings.attachmentsFolder).toBe("");
	});

	test("keeps an explicit global-folder destination and normalizes its folder", () => {
		const settings = normalizeSettings({ attachmentsDestination: "global-folder", attachmentsFolder: "\\Attachments\\" });
		expect(settings.attachmentsDestination).toBe("global-folder");
		expect(settings.attachmentsFolder).toBe("Attachments");
	});

	test("falls back attachmentsDestination to note-folder when corrupted", () => {
		expect(normalizeSettings({ attachmentsDestination: "somewhere-else" as never }).attachmentsDestination).toBe(
			"note-folder",
		);
	});

	test("falls back coverFrontmatterKey to the default when blank or not a string", () => {
		expect(normalizeSettings({ coverFrontmatterKey: "   " }).coverFrontmatterKey).toBe("banner");
		expect(normalizeSettings({ coverFrontmatterKey: 42 as unknown as string }).coverFrontmatterKey).toBe("banner");
	});

	test("defaults confirmForceSync to on", () => {
		expect(normalizeSettings({}).confirmForceSync).toBe(true);
	});

	test("keeps an explicit confirmForceSync: false", () => {
		expect(normalizeSettings({ confirmForceSync: false }).confirmForceSync).toBe(false);
	});

	test("defaults confirmBatchCreate to on", () => {
		expect(normalizeSettings({}).confirmBatchCreate).toBe(true);
	});

	test("keeps an explicit confirmBatchCreate: false", () => {
		expect(normalizeSettings({ confirmBatchCreate: false }).confirmBatchCreate).toBe(false);
	});

	test.each(["auditReportCreateNotes", "auditReportCreateCards", "auditReportApplyCreationScopes"] as const)(
		"defaults %s to on, keeps an explicit false, and treats garbage as on",
		(key) => {
			expect(normalizeSettings({})[key]).toBe(true);
			expect(normalizeSettings({ [key]: false })[key]).toBe(false);
			expect(normalizeSettings({ [key]: "nope" as unknown as boolean })[key]).toBe(true);
		},
	);

	test("defaults keepPanelOpenOnError to on", () => {
		expect(normalizeSettings({}).keepPanelOpenOnError).toBe(true);
	});

	test("keeps an explicit keepPanelOpenOnError: false", () => {
		expect(normalizeSettings({ keepPanelOpenOnError: false }).keepPanelOpenOnError).toBe(false);
	});

	test("defaults orphanCardFolder to empty and normalizes an explicit value", () => {
		expect(normalizeSettings({}).orphanCardFolder).toBe("");
		expect(normalizeSettings({ orphanCardFolder: "\\Projects\\" }).orphanCardFolder).toBe("Projects");
	});

	test("defaults phantomCardListId to empty and trims explicit value", () => {
		expect(normalizeSettings({}).phantomCardListId).toBe("");
		expect(normalizeSettings({ phantomCardListId: "  list-inbox  " }).phantomCardListId).toBe("list-inbox");
	});

	test("defaults phantomNotePreferFolderMapping to false and preserves explicit boolean", () => {
		expect(normalizeSettings({}).phantomNotePreferFolderMapping).toBe(false);
		expect(normalizeSettings({ phantomNotePreferFolderMapping: true }).phantomNotePreferFolderMapping).toBe(true);
	});

	test("defaults phantomNoteScope to all-unlinked and validates allowed values", () => {
		expect(normalizeSettings({}).phantomNoteScope).toBe("all-unlinked");
		expect(normalizeSettings({ phantomNoteScope: "phantom-only" }).phantomNoteScope).toBe("phantom-only");
		expect(normalizeSettings({ phantomNoteScope: "mapped-folders-only" }).phantomNoteScope).toBe("mapped-folders-only");
		expect(normalizeSettings({ phantomNoteScope: "invalid" as unknown as PhantomNoteScope }).phantomNoteScope).toBe("all-unlinked");
	});

	test("defaults every auto-sync setting", () => {
		const settings = normalizeSettings({});
		expect(settings.autoSyncEnabled).toBe(false);
		expect(settings.autoSyncOnInterval).toBe(true);
		expect(settings.autoSyncOnFocus).toBe(false);
		expect(settings.autoSyncOnStartup).toBe(false);
		expect(settings.autoSyncIntervalMinutes).toBe(15);
		expect(settings.autoSyncScopeMappings).toBe(true);
		expect(settings.autoSyncScopeVault).toBe(false);
		expect(settings.autoSyncMinIdleSeconds).toBe(60);
	});

	test("keeps an explicit autoSyncEnabled: true", () => {
		expect(normalizeSettings({ autoSyncEnabled: true }).autoSyncEnabled).toBe(true);
	});

	test("keeps every trigger toggle independent — any combination is valid, not an either/or", () => {
		const settings = normalizeSettings({ autoSyncOnInterval: false, autoSyncOnFocus: true, autoSyncOnStartup: true });
		expect(settings.autoSyncOnInterval).toBe(false);
		expect(settings.autoSyncOnFocus).toBe(true);
		expect(settings.autoSyncOnStartup).toBe(true);
	});

	test("keeps every scope toggle independent — both mapped folders and the whole vault can run in the same auto-sync", () => {
		const settings = normalizeSettings({ autoSyncScopeMappings: true, autoSyncScopeVault: true });
		expect(settings.autoSyncScopeMappings).toBe(true);
		expect(settings.autoSyncScopeVault).toBe(true);
	});

	test("autoSyncIntervalMinutes and autoSyncMinIdleSeconds have no ceiling", () => {
		expect(normalizeSettings({ autoSyncIntervalMinutes: 999_999 }).autoSyncIntervalMinutes).toBe(999_999);
		expect(normalizeSettings({ autoSyncMinIdleSeconds: 999_999 }).autoSyncMinIdleSeconds).toBe(999_999);
	});

	test("defaults syncMembers to on and membersFrontmatterKey to its historical value", () => {
		const settings = normalizeSettings({});
		expect(settings.syncMembers).toBe(true);
		expect(settings.membersFrontmatterKey).toBe("trello_members");
	});

	test("keeps an explicit syncMembers: false", () => {
		expect(normalizeSettings({ syncMembers: false }).syncMembers).toBe(false);
	});

	test("falls back membersFrontmatterKey to the default when blank or not a string", () => {
		expect(normalizeSettings({ membersFrontmatterKey: "   " }).membersFrontmatterKey).toBe("trello_members");
		expect(normalizeSettings({ membersFrontmatterKey: 42 as unknown as string }).membersFrontmatterKey).toBe(
			"trello_members",
		);
	});

	test("defaults syncCustomFields to on and customFieldsFrontmatterKey to its historical value", () => {
		const settings = normalizeSettings({});
		expect(settings.syncCustomFields).toBe(true);
		expect(settings.customFieldsFrontmatterKey).toBe("trello_custom_fields");
	});

	test("keeps an explicit syncCustomFields: false", () => {
		expect(normalizeSettings({ syncCustomFields: false }).syncCustomFields).toBe(false);
	});

	test("falls back customFieldsFrontmatterKey to the default when blank or not a string", () => {
		expect(normalizeSettings({ customFieldsFrontmatterKey: "   " }).customFieldsFrontmatterKey).toBe(
			"trello_custom_fields",
		);
		expect(
			normalizeSettings({ customFieldsFrontmatterKey: 42 as unknown as string }).customFieldsFrontmatterKey,
		).toBe("trello_custom_fields");
	});

	test("defaults historyRevertTrelloWrites and confirmUndo to on", () => {
		const settings = normalizeSettings({});
		expect(settings.historyRevertTrelloWrites).toBe(true);
		expect(settings.confirmUndo).toBe(true);
	});

	test("keeps an explicit historyRevertTrelloWrites: false and confirmUndo: false", () => {
		expect(normalizeSettings({ historyRevertTrelloWrites: false }).historyRevertTrelloWrites).toBe(false);
		expect(normalizeSettings({ confirmUndo: false }).confirmUndo).toBe(false);
	});

	test("defaults maxBackoffDelayMs to 30000", () => {
		expect(normalizeSettings({}).maxBackoffDelayMs).toBe(30_000);
	});

	test("keeps an explicit maxBackoffDelayMs", () => {
		expect(normalizeSettings({ maxBackoffDelayMs: 5_000 }).maxBackoffDelayMs).toBe(5_000);
	});

	test("falls back maxBackoffDelayMs to the default when corrupted", () => {
		expect(normalizeSettings({ maxBackoffDelayMs: "slow" as unknown as number }).maxBackoffDelayMs).toBe(30_000);
	});

	test("defaults linkAuditReportPath, locationAuditReportPath and changesReportPath to empty", () => {
		const settings = normalizeSettings({});
		expect(settings.linkAuditReportPath).toBe("");
		expect(settings.locationAuditReportPath).toBe("");
		expect(settings.changesReportPath).toBe("");
	});

	test("normalizes audit report paths the same way as reportPath", () => {
		const settings = normalizeSettings({
			linkAuditReportPath: "\\Reports\\Links.md",
			locationAuditReportPath: "/Reports/Locations.md",
			changesReportPath: "\\Reports\\Changes.md",
		});
		expect(settings.linkAuditReportPath).toBe("Reports/Links.md");
		expect(settings.locationAuditReportPath).toBe("Reports/Locations.md");
		expect(settings.changesReportPath).toBe("Reports/Changes.md");
	});

	test("inherits legacy reportPath for linkAuditReportPath, locationAuditReportPath and changesReportPath when they are absent", () => {
		const settings = normalizeSettings({
			reportPath: "/WoT/LegacyReport.md",
		});
		expect(settings.linkAuditReportPath).toBe("WoT/LegacyReport.md");
		expect(settings.locationAuditReportPath).toBe("WoT/LegacyReport.md");
		expect(settings.changesReportPath).toBe("WoT/LegacyReport.md");
	});

	test("prefers explicit audit report paths over legacy reportPath", () => {
		const settings = normalizeSettings({
			reportPath: "Legacy.md",
			linkAuditReportPath: "ExplicitLinks.md",
			locationAuditReportPath: "ExplicitLocations.md",
			changesReportPath: "ExplicitChanges.md",
		});
		expect(settings.linkAuditReportPath).toBe("ExplicitLinks.md");
		expect(settings.locationAuditReportPath).toBe("ExplicitLocations.md");
		expect(settings.changesReportPath).toBe("ExplicitChanges.md");
	});

	test("defaults syncDescription, syncDue and syncLabels to true", () => {
		const settings = normalizeSettings({});
		expect(settings.syncDescription).toBe(true);
		expect(settings.syncDue).toBe(true);
		expect(settings.syncLabels).toBe(true);
	});

	test("keeps explicit false for syncDescription, syncDue and syncLabels", () => {
		const settings = normalizeSettings({
			syncDescription: false,
			syncDue: false,
			syncLabels: false,
		});
		expect(settings.syncDescription).toBe(false);
		expect(settings.syncDue).toBe(false);
		expect(settings.syncLabels).toBe(false);
	});

	test("defaults showConflictIndicator to true, keeps explicit false", () => {
		expect(normalizeSettings({}).showConflictIndicator).toBe(true);
		expect(normalizeSettings({ showConflictIndicator: false }).showConflictIndicator).toBe(false);
	});

	test("defaults defaultTemplateName to empty and keeps a trimmed custom value", () => {
		expect(normalizeSettings({}).defaultTemplateName).toBe("");
		expect(normalizeSettings({ defaultTemplateName: "  Template Card  " }).defaultTemplateName).toBe(
			"Template Card",
		);
	});

	test("defaults preferLocalCover to false and keeps explicit boolean", () => {
		expect(normalizeSettings({}).preferLocalCover).toBe(false);
		expect(normalizeSettings({ preferLocalCover: true }).preferLocalCover).toBe(true);
		expect(normalizeSettings({ preferLocalCover: "true" as unknown as boolean }).preferLocalCover).toBe(false);
	});

	test("defaults coverLocalFormat to vault-path and accepts wikilink", () => {
		expect(normalizeSettings({}).coverLocalFormat).toBe("vault-path");
		expect(normalizeSettings({ coverLocalFormat: "wikilink" }).coverLocalFormat).toBe("wikilink");
		expect(normalizeSettings({ coverLocalFormat: "invalid" as unknown as "wikilink" }).coverLocalFormat).toBe(
			"vault-path",
		);
	});

	test("normalizes downloadAttachments, preferLocalAttachments, and attachmentsLocalFormat defensively", () => {
		const defaults = normalizeSettings({});
		expect(defaults.downloadAttachments).toBe(false);
		expect(defaults.preferLocalAttachments).toBe(true);
		expect(defaults.attachmentsLocalFormat).toBe("vault-path");

		expect(normalizeSettings({ downloadAttachments: "true" as unknown as boolean }).downloadAttachments).toBe(false);
		expect(normalizeSettings({ downloadAttachments: true }).downloadAttachments).toBe(true);

		expect(normalizeSettings({ preferLocalAttachments: false }).preferLocalAttachments).toBe(false);
		expect(normalizeSettings({ preferLocalAttachments: "false" as unknown as boolean }).preferLocalAttachments).toBe(true);

		expect(normalizeSettings({ attachmentsLocalFormat: "wikilink" }).attachmentsLocalFormat).toBe("wikilink");
		expect(normalizeSettings({ attachmentsLocalFormat: "invalid" as unknown as "wikilink" }).attachmentsLocalFormat).toBe(
			"vault-path",
		);
	});

	test("defaults orphanCardBatchCreate to true and keeps explicit false", () => {
		expect(normalizeSettings({}).orphanCardBatchCreate).toBe(true);
		expect(normalizeSettings({ orphanCardBatchCreate: false }).orphanCardBatchCreate).toBe(false);
		expect(normalizeSettings({ orphanCardBatchCreate: true }).orphanCardBatchCreate).toBe(true);
	});

	test("defaults orphanCardScope to 'all' and accepts 'mapped-lists-only', falling back defensively on unknown value", () => {
		expect(normalizeSettings({}).orphanCardScope).toBe("all");
		expect(normalizeSettings({ orphanCardScope: "mapped-lists-only" }).orphanCardScope).toBe("mapped-lists-only");
		expect(normalizeSettings({ orphanCardScope: "invalid" as unknown as "all" }).orphanCardScope).toBe("all");
	});
});



describe("normalizeSettings — onLinkedNoteDeleted", () => {
	test("defaults to ignore-card and rejects unknown values", () => {
		expect(normalizeSettings({}).onLinkedNoteDeleted).toBe("ignore-card");
		expect(normalizeSettings({ onLinkedNoteDeleted: "bogus" }).onLinkedNoteDeleted).toBe("ignore-card");
		expect(normalizeSettings({ onLinkedNoteDeleted: "recreate" }).onLinkedNoteDeleted).toBe("recreate");
	});
});

describe("normalizeSettings — separator cards", () => {
	test("off by default (no label), last in the section, property then subfolder", () => {
		const s = normalizeSettings({});
		expect([
			s.separatorLabelName,
			s.separatorPlacement,
			s.sectionSource,
			s.sectionSubfolderDepth,
			s.sectionUnsectionedPlacement,
			s.sectionFrontmatterKey,
		]).toEqual(["", "last", "auto", "first", "bottom", "trello_section"]);
	});

	test("keeps good values, trims the label, falls back on bad ones", () => {
		const good = normalizeSettings({
			separatorLabelName: " Separator ",
			separatorPlacement: "first",
			sectionSource: "subfolder",
			sectionSubfolderDepth: "deepest",
			sectionUnsectionedPlacement: "before-first",
			sectionFrontmatterKey: "part",
		});
		expect([
			good.separatorLabelName,
			good.separatorPlacement,
			good.sectionSource,
			good.sectionSubfolderDepth,
			good.sectionUnsectionedPlacement,
			good.sectionFrontmatterKey,
		]).toEqual(["Separator", "first", "subfolder", "deepest", "before-first", "part"]);
		const bad = normalizeSettings({
			separatorLabelName: 3,
			separatorPlacement: "middle",
			sectionSource: "path",
			sectionSubfolderDepth: "all",
			sectionUnsectionedPlacement: "middle",
			sectionFrontmatterKey: "  ",
		} as never);
		expect([
			bad.separatorLabelName,
			bad.separatorPlacement,
			bad.sectionSource,
			bad.sectionSubfolderDepth,
			bad.sectionUnsectionedPlacement,
			bad.sectionFrontmatterKey,
		]).toEqual(["", "last", "auto", "first", "bottom", "trello_section"]);
		expect(normalizeSettings({}).auditExcludeSeparatorCards).toBe(true);
		expect(normalizeSettings({ auditExcludeSeparatorCards: false }).auditExcludeSeparatorCards).toBe(false);
		expect(normalizeSettings({ auditExcludeSeparatorCards: "yes" } as never).auditExcludeSeparatorCards).toBe(true);
		expect(normalizeSettings({}).syncExcludeSeparatorCards).toBe(true);
		expect(normalizeSettings({ syncExcludeSeparatorCards: false }).syncExcludeSeparatorCards).toBe(false);
		expect(normalizeSettings({ syncExcludeSeparatorCards: "yes" } as never).syncExcludeSeparatorCards).toBe(true);
	});
});

describe("normalizeSettings — label properties", () => {
	test("keeps well-formed rows, cleans values, drops rows without a label id", () => {
		const s = normalizeSettings({
			labelPropertyDirection: "sideways",
			labelPropertyMappings: [{ labelId: "L1", labelName: "A", key: " type ", values: [" x ", "", 3] }, { key: "k" }, null],
		});
		expect(s.labelPropertyDirection).toBe("both");
		expect(s.labelPropertyMappings).toEqual([{ labelId: "L1", labelName: "A", labelColor: null, key: "type", values: ["x"] }]);
	});
});

describe("normalizeSettings — formerly hard-coded values", () => {
	test("defaults equal the old constants", () => {
		const s = normalizeSettings({});
		expect([s.autoSyncCheckSeconds, s.ownWriteGraceMs, s.changeLogPageSize, s.yieldEveryNotes, s.nameContainmentScore]).toEqual([30, 1500, 1000, 200, 0.9]);
		expect(s.retryableStatusCodes).toEqual([408, 429, 500, 502, 503, 504]);
		expect(s.dryRunLogPrefix).toBe("[Dry-run] ");
		expect(s.changeLogAvatarSize).toBe("50");
		expect(s.adoptUnlinkedNotesByName && s.showSuccessNotices && s.showQueueNotices).toBe(true);
	});
	test("invalid input is normalized", () => {
		const s = normalizeSettings({
			autoSyncCheckSeconds: 0,
			changeLogPageSize: 99999,
			nameContainmentScore: 7,
			retryableStatusCodes: [418, 418, 42, "x", 503.5] as unknown as number[],
			changeLogAvatarSize: "huge" as never,
			linkReportHeading: "no hash",
			orphanCardGroupPrefix: "## X ",
		});
		expect(s.autoSyncCheckSeconds).toBe(1);
		expect(s.changeLogPageSize).toBe(1000);
		expect(s.nameContainmentScore).toBe(1);
		expect(s.retryableStatusCodes).toEqual([418]);
		expect(s.changeLogAvatarSize).toBe("50");
		expect(s.linkReportHeading).toBe("# 📊 Trello Link Report");
		expect(s.orphanCardGroupPrefix).toBe("## X ");
	});
});

describe("normalizeSettings — Milestone 5 settings alignment", () => {
	test("useSyncBase defaults to true, a 1.25.1 settings object keeps loading, and an explicit false is kept", () => {
		expect(DEFAULT_SETTINGS.useSyncBase).toBe(true);
		expect(normalizeSettings({}).useSyncBase).toBe(true);
		expect(normalizeSettings({ useSyncBase: false }).useSyncBase).toBe(false);
		expect(normalizeSettings({ useSyncBase: "no" as unknown as boolean }).useSyncBase).toBe(true);
	});

	test("cleanUpDuringSync defaults to true and preserves explicit false", () => {
		expect(normalizeSettings({}).cleanUpDuringSync).toBe(true);
		expect(normalizeSettings({ cleanUpDuringSync: false }).cleanUpDuringSync).toBe(false);
		expect(normalizeSettings({ cleanUpDuringSync: true }).cleanUpDuringSync).toBe(true);
	});

	test("cleanUpDuringSync falls back to true when corrupted or non-boolean", () => {
		expect(normalizeSettings({ cleanUpDuringSync: "invalid" as unknown as boolean }).cleanUpDuringSync).toBe(true);
		expect(normalizeSettings({ cleanUpDuringSync: null as unknown as boolean }).cleanUpDuringSync).toBe(true);
		expect(normalizeSettings({ cleanUpDuringSync: 42 as unknown as boolean }).cleanUpDuringSync).toBe(true);
	});

	test("keyMigrations defaults to empty record and preserves valid dictionary", () => {
		expect(normalizeSettings({}).keyMigrations).toEqual({});
		expect(
			normalizeSettings({
				keyMigrations: {
					old_due: "trello_due",
					legacy_labels: "trello_labels",
				},
			}).keyMigrations,
		).toEqual({
			old_due: "trello_due",
			legacy_labels: "trello_labels",
		});
	});

	test("keyMigrations trims keys/values and drops corrupted or empty entries", () => {
		const raw = {
			"  old_key  ": "  new_key  ",
			"": "empty_source",
			"empty_target": "",
			invalid_val: 123 as unknown as string,
		};
		expect(normalizeSettings({ keyMigrations: raw }).keyMigrations).toEqual({
			old_key: "new_key",
		});
	});

	test("keyMigrations falls back to empty record when input is not an object", () => {
		expect(normalizeSettings({ keyMigrations: "not-an-object" as unknown as Record<string, string> }).keyMigrations).toEqual({});
		expect(normalizeSettings({ keyMigrations: [1, 2, 3] as unknown as Record<string, string> }).keyMigrations).toEqual({});
		expect(normalizeSettings({ keyMigrations: null as unknown as Record<string, string> }).keyMigrations).toEqual({});
	});

	test("obsoleteLabelPropertyKeys defaults to empty array and preserves valid string array", () => {
		expect(normalizeSettings({}).obsoleteLabelPropertyKeys).toEqual([]);
		expect(
			normalizeSettings({
				obsoleteLabelPropertyKeys: ["old_label_prop", "legacy_status"],
			}).obsoleteLabelPropertyKeys,
		).toEqual(["old_label_prop", "legacy_status"]);
	});

	test("obsoleteLabelPropertyKeys trims entries and filters out empty or non-string items", () => {
		const raw = ["  valid_key  ", "", "   ", 42 as unknown as string, null as unknown as string];
		expect(normalizeSettings({ obsoleteLabelPropertyKeys: raw }).obsoleteLabelPropertyKeys).toEqual(["valid_key"]);
	});

	test("obsoleteLabelPropertyKeys falls back to empty array when input is not an array", () => {
		expect(
			normalizeSettings({ obsoleteLabelPropertyKeys: "single_key" as unknown as string[] }).obsoleteLabelPropertyKeys,
		).toEqual([]);
		expect(
			normalizeSettings({ obsoleteLabelPropertyKeys: null as unknown as string[] }).obsoleteLabelPropertyKeys,
		).toEqual([]);
	});
});

describe("normalizeSettings: boards (multi-board)", () => {
	test("a 1.25 payload reloads unchanged: no boards, no board on mappings", () => {
		const legacy = {
			boardId: "b1",
			mappings: [{ listId: "l1", folder: "Projects", templateName: "T" }],
		};
		const settings = normalizeSettings(legacy);
		expect(settings.boards).toEqual([]);
		expect(settings.boardId).toBe("b1");
		expect("boardId" in (settings.mappings[0] ?? {})).toBe(false);
		expect(normalizeSettings(JSON.parse(JSON.stringify(settings)))).toEqual(settings);
	});

	test("keeps a mapping's board and the registered boards, dropping unusable entries and duplicates", () => {
		const settings = normalizeSettings({
			boards: [{ id: " b2 ", name: "Second" }, { id: "b2", name: "dup" }, { id: "", name: "x" }, 7, null, { id: 9 }],
			mappings: [{ listId: "l", folder: "F", templateName: "", boardId: " b2 " }],
		} as never);
		expect(settings.boards).toEqual([{ id: "b2", name: "Second" }]);
		expect(settings.mappings[0]?.boardId).toBe("b2");
	});

	test("a corrupted boards field falls back to none", () => {
		expect(normalizeSettings({ boards: "nope" } as never).boards).toEqual([]);
	});
});

describe("normalizeSettings: multi-board audits", () => {
	test("defaults: every board, no prompt, no extra cursors; a 1.25 payload reloads the same", () => {
		const settings = normalizeSettings({ auditChangesCursor: "a9" });
		expect(settings.auditBoardFilter).toBe("");
		expect(settings.auditAskBoard).toBe(false);
		expect(settings.auditChangesCursors).toEqual({});
		expect(settings.auditChangesCursor).toBe("a9");
	});

	test("keeps a board filter, the prompt choice and string cursors, drops anything else", () => {
		const settings = normalizeSettings({
			auditBoardFilter: " b2 ",
			auditAskBoard: true,
			auditChangesCursors: { b2: "x1", b3: 7, "": "y" },
		} as never);
		expect(settings.auditBoardFilter).toBe("b2");
		expect(settings.auditAskBoard).toBe(true);
		expect(settings.auditChangesCursors).toEqual({ b2: "x1" });
		expect(normalizeSettings({ auditChangesCursors: "nope" } as never).auditChangesCursors).toEqual({});
	});

	test("QoL settings default to on and normalize explicit false safely", () => {
		const defaults = normalizeSettings({});
		expect(defaults.auditReportAutoCheck).toBe(true);
		expect(defaults.locationAllowSubfolders).toBe(true);
		expect(defaults.cardView.quickDueHour).toBe(18);

		const custom = normalizeSettings({
			auditReportAutoCheck: false,
			locationAllowSubfolders: false,
			cardView: { quickDueHour: 9 },
		});
		expect(custom.auditReportAutoCheck).toBe(false);
		expect(custom.locationAllowSubfolders).toBe(false);
		expect(custom.cardView.quickDueHour).toBe(9);
	});
});
