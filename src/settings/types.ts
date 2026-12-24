import {
	LABEL_PROPERTY_DIRECTIONS,
	type LabelPropertyDirection,
	type LabelPropertyMapping,
} from "../core/labelProperty";
import { ON_LINKED_NOTE_DELETED, type OnLinkedNoteDeleted } from "../core/deletedNotes";
import {
	DEFAULT_SECTION_KEY,
	DEFAULT_SECTION_PLACEMENT,
	DEFAULT_SECTION_SOURCE,
	DEFAULT_SECTION_SUBFOLDER_DEPTH,
	DEFAULT_UNSECTIONED_PLACEMENT,
	SECTION_PLACEMENTS,
	SECTION_SOURCES,
	SECTION_SUBFOLDER_DEPTHS,
	UNSECTIONED_PLACEMENTS,
	type SectionPlacement,
	type SectionSource,
	type SectionSubfolderDepth,
	type UnsectionedPlacement,
} from "../core/sections";
import {
	DEFAULT_ATTACHMENTS_KEY,
	DEFAULT_ATTACHMENTS_LOCAL_FORMAT,
	DEFAULT_COVER_KEY,
	DEFAULT_COVER_LOCAL_FORMAT,
	DEFAULT_LINKED_CARDS_KEY,
	DEFAULT_PREFER_LOCAL_ATTACHMENTS,
	DEFAULT_PREFER_LOCAL_COVER,
	DEFAULT_SYNC_ATTACHMENTS,
	DEFAULT_SYNC_CARD_COVER,
	DEFAULT_SYNC_LINKED_CARDS,
	type CoverLocalFormat,
} from "../core/attachmentRef";
import type { AttachmentsDestination, AttachmentsDownloadScope } from "../core/attachmentPath";
import {
	DEFAULT_CARD_FATE_RULES,
	migrateCardFateSettings,
	normalizeCardFateRules,
	type OnCardArchived,
	type OnCardDeleted,
	type OnCardMoved,
} from "../core/cardFate";
import { DEFAULT_ACTIONS_MAX_PAGES, DEFAULT_ACTIONS_PAGE_LIMIT, DEFAULT_RETRYABLE_STATUS_CODES } from "../trello/client";
import { DEFAULT_YIELD_EVERY } from "../core/asyncUtil";
import { DEFAULT_REPORT_LABELS } from "../core/auditReport";
import { DEFAULT_CONTAINMENT_SCORE } from "../core/similarity";
import { DEFAULT_DRY_RUN_PREFIX } from "../core/journal";
import { DEFAULT_MAX_BASENAME_LENGTH } from "../core/fileName";
import { DEFAULT_CARD_VIEW_SETTINGS, normalizeCardViewSettings, type CardViewSettings } from "../core/cardViewModel";
import { DEFAULT_CARD_REF_KEY } from "../core/cardRef";
import { DEFAULT_CUSTOM_FIELDS_KEY, DEFAULT_SYNC_CUSTOM_FIELDS } from "../core/customFieldRef";
import { DEFAULT_MEMBERS_KEY, DEFAULT_SYNC_MEMBERS } from "../core/memberRef";
import { DEFAULT_CHECKLIST_HEADING, DEFAULT_SYNC_CHECKLISTS } from "../core/checklistRef";
import { DEFAULT_DUE_KEY } from "../core/dueRef";
import { DEFAULT_LABELS_KEY } from "../core/labelRef";
import { DEFAULT_LABELS_SYNC_MODE, type LabelSyncMode } from "../core/labelMerge";
import { safeOverrideMode } from "../core/mappingOverride";
import type { OrphanCardScope } from "../core/orphanCardDestination";
import type { PhantomNoteScope } from "../core/phantomCardDestination";
import type { ConflictPolicy } from "../core/syncDecision";
import type { FolderMapping } from "../features/syncFolder";
import type { BoardRef } from "../core/boardResolve";
import {
	DEFAULT_OAUTH_EXPIRATION,
	DEFAULT_OAUTH_RETURN_URL,
	normalizeOAuthReturnUrl,
	normalizeTokenExpiration,
	type TrelloTokenExpiration,
} from "../core/trelloAuth";

export type { CoverLocalFormat, OrphanCardScope, PhantomNoteScope, TrelloTokenExpiration };

export type ChangeLogAvatarSize = "30" | "50" | "170" | "original";
export const CHANGE_LOG_AVATAR_SIZES: readonly ChangeLogAvatarSize[] = ["30", "50", "170", "original"];

export interface TrelloVaultSyncSettings {
	/** The single Trello credential pair used by every command. */
	apiKey: string;
	token: string;
	/** The default board: used by every note, mapping and command that names no board. */
	boardId: string;
	/** Other boards the user works with (the default board needs no entry here). */
	boards: BoardRef[];

	/** Folder the vault-wide commands walk; "" means the whole vault. */
	scope: string;
	/** Folders ignored by vault-wide sync and audits, regardless of link state. */
	excludedFolders: string[];
	/** Note the audit reports are written into. Legacy fallback for link/location/changes report paths. */
	reportPath: string;
	/** Note the link audit report is written into. */
	linkAuditReportPath: string;
	/** Note the location comparison report is written into. */
	locationAuditReportPath: string;
	/** Note the change log markdown report is written into. */
	changesReportPath: string;
	/** Page the "Export change log as HTML" command writes into — created if missing, overwritten if present. */
	changesHtmlPath: string;

	policy: ConflictPolicy;
	/** Timestamp tolerance, in seconds, below which a divergence is a conflict. */
	marginSeconds: number;
	/** "merge" (default) unions both sides non-destructively; "overwrite" behaves like `policy` for labels. */
	labelsSyncMode: LabelSyncMode;
	/** Turns Trello labels into note properties (and back) according to `labelPropertyMappings`. No row filled in = no effect. */
	labelPropertySync: boolean;
	/** Which way label-property changes travel. */
	labelPropertyDirection: LabelPropertyDirection;
	/** A label taken off the card (or a value taken out of the note) is removed on the other side too. */
	labelPropertyRemoveValues: boolean;
	labelPropertyMappings: LabelPropertyMapping[];
	syncTitle: boolean;
	syncDescription: boolean;
	syncDue: boolean;
	syncLabels: boolean;
	/** Global safety switch: plan everything, write nothing. */
	dryRun: boolean;

	allowCreate: boolean;
	/** Creates a card on Trello for an unlinked note in a mapped folder when no matching card is on the board or in history. Off by default. */
	allowCreateCards: boolean;
	/** What a sync does with a note whose card was moved to another list or board. */
	onCardMoved: OnCardMoved;
	/** What a sync does with a note whose card was archived. Default: remove the Trello properties. */
	onCardArchived: OnCardArchived;
	/** What a sync does with a note whose card was deleted on Trello. Default: remove the Trello properties. */
	onCardDeleted: OnCardDeleted;
	/** Where notes of archived cards go when `onCardArchived` is `"archive-folder"`. */
	archiveFolder: string;
	/** With the archive folder: also creates a note there for every archived card of a mapped list that has none. */
	archiveFolderCreateMissing: boolean;
	/** With the archive folder: a card taken out of the archive brings its note back into its list's folder. On by default. */
	archiveFolderRestoreOnUnarchive: boolean;
	/** A synced note you delete: `ignore-card` (default) stops the card getting a new one, `archive-card` archives it on Trello, `recreate` brings the note back. */
	onLinkedNoteDeleted: OnLinkedNoteDeleted;
	/** On by default — asks before "Unlink this note from its card" removes the Trello properties. */
	confirmUnlink: boolean;
	/** On by default - linking a note to a card by hand pulls the card's content into the note right away, as an adopted note in a folder sync does. Off: the first sync goes by whichever side is newer. */
	manualLinkCardWins: boolean;
	/** On by default - each field is decided from what changed since the last successful sync (the "sync base"), not from the two modification times. Off: the 1.25.1 rule, the base is dropped. */
	useSyncBase: boolean;
	/** Name of the Trello label that marks a separator card (a section heading in a long list). Empty = sections are off and every new card goes to the end of its list. */
	separatorLabelName: string;
	/** Where a new card goes in its section: right after the separator, or right before the next one. */
	separatorPlacement: SectionPlacement;
	/** Where a note names its section: its property, its subfolder under the mapped folder, or the property first and the subfolder otherwise. */
	sectionSource: SectionSource;
	/** How subfolder sections resolve nested folders: only the first-level subfolder, or deepest-to-shallowest against existing separators. */
	sectionSubfolderDepth: SectionSubfolderDepth;
	/** Where a note without a named section goes in a list with separators: at the bottom of the list, or before the first separator. */
	sectionUnsectionedPlacement: UnsectionedPlacement;
	/** Property naming the section of a note. */
	sectionFrontmatterKey: string;

	/** Minimum title similarity accepted when linking a note to a card. */
	similarityThreshold: number;
	maxRetries: number;
	baseDelayMs: number;
	/** Per-attempt network timeout, in ms — a request that outlives this is treated as a transport-level failure (retryable), same path as a 5xx. */
	requestTimeoutMs: number;
	/** Ceiling on a single retry wait, in ms — independent of maxRetries/baseDelayMs or a Retry-After header. */
	maxBackoffDelayMs: number;
	/** On by default — attachments and checklists ride the card request itself instead of one extra request per note. Off: one request per note per feature (heavy boards may prefer smaller responses). */
	fetchCardDetailsWithCards: boolean;

	/** Trello list ↔ vault folder pairs, replacing the per-folder scripts. */
	mappings: FolderMapping[];

	showPanel: boolean;
	panelAutoCloseSeconds: number;
	/** Sidebar badge showing the last sync run's unresolved-conflict count — on by default, no stored history across reloads (§C6 of `AUDIT_2026-09-25_ux-settings-features.md`). */
	showConflictIndicator: boolean;
	/** On by default — a run that logged ≥ 1 error never auto-closes the panel, even when `panelAutoCloseSeconds > 0`, so errors aren't missed by a panel that vanished on its own. */
	keepPanelOpenOnError: boolean;

	/** Ids (from `commands/registry.ts`) of the commands shown as ribbon icons, in registry order. */
	ribbonCommandIds: string[];
	/** Custom hex colors for ribbon icons, keyed by command id. Missing or empty means default theme color. */
	ribbonIconColors: Record<string, string>;

	/** "Audit changes" cursor: id of the last processed Trello action, "" before a first run. No settings-tab field — internal bookkeeping. */
	auditChangesCursor: string;
	/** The same cursor for each board other than the default one, by board id. Internal bookkeeping. */
	auditChangesCursors: Record<string, string>;
	/** Audits report this board only ("" = every registered board). Only matters once a second board is registered. */
	auditBoardFilter: string;
	/** Ask which board to audit each time an audit starts (several boards only). */
	auditAskBoard: boolean;

	/**
	 * Frontmatter keys — every one is user-editable, none is a hidden constant
	 * in the sync logic (§1.4, no-hardcode). Changing one on a vault with
	 * already-linked notes orphans them until their frontmatter is updated to
	 * match; `cardRefFrontmatterKey` carries the biggest blast radius since
	 * every command depends on it to find a note's card.
	 */
	cardRefFrontmatterKey: string;
	dueFrontmatterKey: string;
	labelsFrontmatterKey: string;
	attachmentsFrontmatterKey: string;
	linkedCardsFrontmatterKey: string;
	/** Off by default — also writes the "Trello" plugin's `trello_plugin_note_id` on every note this plugin links or creates. */
	writeTrelloPluginNoteId: boolean;

	/** Pull-only, on by default — costs one extra Trello request per note synced (attachments aren't embedded in the card object). */
	syncAttachments: boolean;
	/** Only meaningful when `syncAttachments` is on — resolves a card-link attachment to a wikilink. On by default (matches the historical, un-toggleable behavior). No extra Trello request. */
	syncLinkedCards: boolean;

	/** On by default — costs one extra Trello request per note synced (checklists aren't embedded in the card object either). */
	syncChecklists: boolean;
	/** On by default — an audit creates its report note instead of throwing "Report note not found" when it doesn't exist yet. */
	autoCreateReportNote: boolean;
	/** Heading marking the checklist section — always the last thing in a note's body, not a frontmatter key. */
	checklistHeading: string;

	/** On by default — records every vault write a sync makes so it can be undone later ("Show the sync history" / "Undo the last sync"). */
	historyEnabled: boolean;
	/** Oldest run is dropped once this many are recorded. */
	historyMaxRuns: number;
	/** Longest note file name (without ".md") created from a card title; longer titles are cut. */
	noteNameMaxLength: number;
	/** The card side panel (Settings -> Card view). */
	cardView: CardViewSettings;
	/** Seconds between two auto-sync checks. The interval setting decides when a check actually syncs. */
	autoSyncCheckSeconds: number;
	/** Milliseconds after a sync during which note edits count as the sync's own writes. */
	ownWriteGraceMs: number;
	/** HTTP statuses a request is retried on. */
	retryableStatusCodes: number[];
	/** Actions asked per Trello call by the change log (1-1000, Trello's own maximum). */
	changeLogPageSize: number;
	/** Maximum number of action pages fetched when a board exceeds `changeLogPageSize` actions. */
	changeLogMaxPages: number;
	/** Notes scanned between two pauses that let Obsidian repaint. */
	yieldEveryNotes: number;
	/** Score given to a note title that appears whole inside a card title (or the reverse) when linking by name. */
	nameContainmentScore: number;
	/** Text put before every journal line of a dry run. Empty = no prefix. */
	dryRunLogPrefix: string;
	/** Avatar size of the HTML change log: Trello serves 30, 50, 170 or the original. */
	changeLogAvatarSize: ChangeLogAvatarSize;
	/** CSS appended to the HTML change log's built-in style. */
	changeLogHtmlExtraCss: string;
	/** Headings and group prefixes of the three audit reports. A prefix must start with `#`. */
	linkReportHeading: string;
	locationReportHeading: string;
	changesReportHeading: string;
	orphanCardGroupPrefix: string;
	phantomNoteGroupPrefix: string;
	unlinkedNoteGroupPrefix: string;
	/** An unlinked note named exactly like a card is adopted by that card during a folder sync. */
	adoptUnlinkedNotesByName: boolean;
	/** Shows a notice when an operation finishes well (errors are always shown). */
	showSuccessNotices: boolean;
	/** Shows a notice when an operation is queued behind others or already running. */
	showQueueNotices: boolean;
	/** Lines kept in the progress panel and the sidebar journal before the oldest is dropped. */
	logMaxRows: number;
	/** How many operations (syncs, audits, creations…) may run at the same time; one more waits for a free slot. 1 = one at a time. */
	maxConcurrentOperations: number;
	/** On by default — an undo also reverts the Trello-side writes a run made. Off: only vault writes are reverted; Trello actions are skipped and reported as disabled in settings, not attempted. */
	historyRevertTrelloWrites: boolean;
	/** On by default — shows a confirmation modal before "Undo the last sync" / "Undo the last sync of this note" (the picker command already ends on its own explicit "Undo selected" button, so it never goes through this gate). Off disables the modal for repeated use. */
	confirmUndo: boolean;

	/** Pull-only, no extra Trello request. */
	syncCardCover: boolean;
	coverFrontmatterKey: string;
	/** Off by default — when enabled, writes the local path or wikilink of the downloaded cover image into the cover key instead of Trello's remote url. */
	preferLocalCover: boolean;
	/** Link format written into the frontmatter when a local cover image is used. */
	coverLocalFormat: CoverLocalFormat;
	/** Off by default — writes binary files into the vault, unlike every other sync feature here. */
	downloadAttachments: boolean;
	/** On by default when `downloadAttachments` is enabled — replaces remote Trello URLs in `attachmentsFrontmatterKey` with local vault links once downloaded. */
	preferLocalAttachments: boolean;
	/** Link format written into `attachmentsFrontmatterKey` when a local downloaded file is used. */
	attachmentsLocalFormat: CoverLocalFormat;
	attachmentsDestination: AttachmentsDestination;
	/** Required (non-empty) only when `attachmentsDestination` is `"global-folder"`. */
	attachmentsFolder: string;
	/** `"cover-only"` restricts a download run to the card's cover attachment (via `TrelloCardCover.idAttachment`) — everything else stays a frontmatter link, never downloaded. */
	attachmentsDownloadScope: AttachmentsDownloadScope;

	/** On by default — shows a confirmation modal before a force pull/push at folder or vault scope (destructive by nature). Off disables the modal for repeated use. */
	confirmForceSync: boolean;

	/** On by default — shows a confirmation modal (with the count) before "Create for ALL" in the orphan-card / phantom-note pickers, so a single wrong click can't kick off a large batch. Off disables the modal for repeated use. */
	confirmBatchCreate: boolean;

	/** Fallback folder for "Create a note from an unlinked card" when the card's list isn't mapped to one. Empty means the user is prompted at creation time instead of a silent guess. */
	orphanCardFolder: string;
	/** When true, "Create a note from an unlinked card" offers a batch create option for all orphan cards. Default is true. */
	orphanCardBatchCreate: boolean;
	/** Scope of orphan cards to consider for note creation: "all" or "mapped-lists-only". Default is "all". */
	orphanCardScope: OrphanCardScope;
	/** Fallback note template used when creating a new note if the mapping doesn't specify one. */
	defaultTemplateName: string;
	/** Destination Trello list id where cards created from phantom/unlinked notes should go. Empty means the user is prompted each time. */
	phantomCardListId: string;
	/** When true, notes located in a mapped folder are created in that folder's mapped list rather than phantomCardListId. Default is false. */
	phantomNotePreferFolderMapping: boolean;
	/** Scope of notes to consider when creating cards from phantom notes. Default is "all-unlinked". */
	phantomNoteScope: PhantomNoteScope;

	/** "Create from audit report (unchecked items)": unchecked orphan cards of the link report become notes. On by default. */
	auditReportCreateNotes: boolean;
	/** "Create from audit report (unchecked items)": unchecked unlinked notes of the link report become Trello cards. On by default. Both off = the command does nothing but say so. */
	auditReportCreateCards: boolean;
	/** On by default — the link audit report lists only the orphan cards / unlinked notes allowed by `orphanCardScope` / `phantomNoteScope`, so its counts match the creation pickers. */
	auditReportApplyCreationScopes: boolean;
	/** On by default — automatically ticks `[x]` in the link report note for every item successfully created or linked from the report. */
	auditReportAutoCheck: boolean;
	/** On by default — excludes Trello separator cards (carrying `separatorLabelName`) from orphan cards in the link audit report. */
	auditExcludeSeparatorCards: boolean;
	/** On by default — excludes Trello separator cards from folder sync matching and note creation. */
	syncExcludeSeparatorCards: boolean;
	/** On by default — when checking or fixing misplaced notes, a note living in a subfolder of its card's mapped folder is treated as well-placed. */
	locationAllowSubfolders: boolean;

	/** Off by default — an unsolicited sync writes to the vault. */
	autoSyncEnabled: boolean;
	/** Show the progress panel and the success notice for automatic syncs (errors always notify). */
	autoSyncShowPanel: boolean;
	/** Consecutive failed auto-syncs before auto-sync pauses itself; 0 = never pause. */
	autoSyncPauseAfterFailures: number;
	/** Skip timer-triggered auto-syncs while Obsidian's window is hidden or minimized. */
	autoSyncOnlyWhenVisible: boolean;
	/** Sync a linked note by itself a few seconds after it is edited. */
	autoSyncOnNoteChange: boolean;
	/** Quiet time after the last edit before the note-change sync runs. */
	autoSyncNoteChangeDelaySeconds: number;
	/** Independent toggles (not an either/or) — any combination triggers an auto-sync check on that event. */
	autoSyncOnInterval: boolean;
	autoSyncOnFocus: boolean;
	autoSyncOnStartup: boolean;
	autoSyncIntervalMinutes: number;
	/** Independent toggles — an auto-sync run does every scope turned on, in this order (mapped folders first, since that's the one that can create notes). */
	autoSyncScopeMappings: boolean;
	autoSyncScopeVault: boolean;
	/** Anti-burst floor, in seconds, between two auto-sync attempts regardless of what triggered either. */
	autoSyncMinIdleSeconds: number;

	/** Pull-only — costs one extra Trello request per *run* (the board's member directory), not per note. */
	syncMembers: boolean;
	membersFrontmatterKey: string;

	/** Pull-only — no extra request per note (values ride the card); one extra request per *run* for the field-definition directory. */
	syncCustomFields: boolean;
	customFieldsFrontmatterKey: string;

	/** On by default — prunes safe stale frontmatter properties during card syncs with 0 additional Trello requests. */
	cleanUpDuringSync: boolean;
	/** Stale property keys left over from removed or disabled labelPropertySync rules. */
	obsoleteLabelPropertyKeys: string[];
	/** Configurable key renames/migrations (old frontmatter key -> new target key). */
	keyMigrations: Record<string, string>;

	/** Token lifetime requested during 1-click Trello OAuth authorization. */
	oauthExpiration: TrelloTokenExpiration;
	/** Optional HTTPS callback bridge URL (registered in the Trello Power-Up's Allowed Origins) that forwards `#token=` back to `obsidian://trello-vault-sync-auth`. Empty = manual token copy after Trello authorization. */
	oauthReturnUrl: string;
	/** Offer the guided setup wizard once when Obsidian opens with no Trello credentials configured. */
	showOnboardingOnFirstRun: boolean;
	/** Command ids pinned to the top "Quick actions" block in the sidebar. */
	sidebarFavoriteCommandIds: string[];
	/** Collapse command-directory sections by default in the sidebar so the view stays compact. */
	sidebarCollapseSections: boolean;
	/** Show a compact Trello status indicator in Obsidian's bottom status bar. */
	showStatusBar: boolean;
	/** Add Trello quick actions to Obsidian's right-click menu on notes and mapped folders. */
	showContextMenu: boolean;
}

export const DEFAULT_CLEAN_UP_DURING_SYNC = true;

export const DEFAULT_SETTINGS: TrelloVaultSyncSettings = {
	apiKey: "",
	token: "",
	boardId: "",
	boards: [],
	scope: "",
	excludedFolders: [],
	reportPath: "",
	linkAuditReportPath: "",
	locationAuditReportPath: "",
	changesReportPath: "",
	changesHtmlPath: "",
	policy: "newer-wins",
	marginSeconds: 60,
	labelsSyncMode: DEFAULT_LABELS_SYNC_MODE,
	labelPropertySync: true,
	labelPropertyDirection: "both",
	labelPropertyRemoveValues: true,
	labelPropertyMappings: [],
	syncTitle: true,
	syncDescription: true,
	syncDue: true,
	syncLabels: true,
	dryRun: false,
	allowCreate: true,
	allowCreateCards: false,
	onCardMoved: DEFAULT_CARD_FATE_RULES.onCardMoved,
	onCardArchived: DEFAULT_CARD_FATE_RULES.onCardArchived,
	onCardDeleted: DEFAULT_CARD_FATE_RULES.onCardDeleted,
	archiveFolder: DEFAULT_CARD_FATE_RULES.archiveFolder,
	archiveFolderCreateMissing: false,
	archiveFolderRestoreOnUnarchive: true,
	confirmUnlink: true,
	manualLinkCardWins: true,
	useSyncBase: true,
	separatorLabelName: "",
	separatorPlacement: DEFAULT_SECTION_PLACEMENT,
	sectionSource: DEFAULT_SECTION_SOURCE,
	sectionSubfolderDepth: DEFAULT_SECTION_SUBFOLDER_DEPTH,
	sectionUnsectionedPlacement: DEFAULT_UNSECTIONED_PLACEMENT,
	sectionFrontmatterKey: DEFAULT_SECTION_KEY,
	onLinkedNoteDeleted: "ignore-card",
	similarityThreshold: 0.45,
	maxRetries: 3,
	baseDelayMs: 800,
	requestTimeoutMs: 30_000,
	maxBackoffDelayMs: 30_000,
	fetchCardDetailsWithCards: true,
	mappings: [],
	showPanel: true,
	panelAutoCloseSeconds: 8,
	showConflictIndicator: true,
	keepPanelOpenOnError: true,
	ribbonCommandIds: ["open-sidebar", "sync-active-note", "sync-vault", "sync-all-mappings", "audit-links"],
	ribbonIconColors: {},
	auditChangesCursor: "",
	auditChangesCursors: {},
	auditBoardFilter: "",
	auditAskBoard: false,
	cardRefFrontmatterKey: DEFAULT_CARD_REF_KEY,
	dueFrontmatterKey: DEFAULT_DUE_KEY,
	labelsFrontmatterKey: DEFAULT_LABELS_KEY,
	attachmentsFrontmatterKey: DEFAULT_ATTACHMENTS_KEY,
	linkedCardsFrontmatterKey: DEFAULT_LINKED_CARDS_KEY,
	writeTrelloPluginNoteId: false,
	syncAttachments: DEFAULT_SYNC_ATTACHMENTS,
	syncLinkedCards: DEFAULT_SYNC_LINKED_CARDS,
	syncChecklists: DEFAULT_SYNC_CHECKLISTS,
	autoCreateReportNote: true,
	checklistHeading: DEFAULT_CHECKLIST_HEADING,
	historyEnabled: true,
	historyMaxRuns: 20,
	noteNameMaxLength: DEFAULT_MAX_BASENAME_LENGTH,
	cardView: DEFAULT_CARD_VIEW_SETTINGS,
	autoSyncCheckSeconds: 30,
	ownWriteGraceMs: 1500,
	retryableStatusCodes: [...DEFAULT_RETRYABLE_STATUS_CODES],
	changeLogPageSize: DEFAULT_ACTIONS_PAGE_LIMIT,
	changeLogMaxPages: DEFAULT_ACTIONS_MAX_PAGES,
	yieldEveryNotes: DEFAULT_YIELD_EVERY,
	nameContainmentScore: DEFAULT_CONTAINMENT_SCORE,
	dryRunLogPrefix: DEFAULT_DRY_RUN_PREFIX,
	changeLogAvatarSize: "50",
	changeLogHtmlExtraCss: "",
	linkReportHeading: DEFAULT_REPORT_LABELS.linkHeading,
	locationReportHeading: DEFAULT_REPORT_LABELS.locationHeading,
	changesReportHeading: DEFAULT_REPORT_LABELS.changesHeading,
	orphanCardGroupPrefix: DEFAULT_REPORT_LABELS.orphanCardPrefix,
	phantomNoteGroupPrefix: DEFAULT_REPORT_LABELS.phantomNotePrefix,
	unlinkedNoteGroupPrefix: DEFAULT_REPORT_LABELS.unlinkedNotePrefix,
	adoptUnlinkedNotesByName: true,
	showSuccessNotices: true,
	showQueueNotices: true,
	logMaxRows: 60,
	maxConcurrentOperations: 3,
	historyRevertTrelloWrites: true,
	confirmUndo: true,
	syncCardCover: DEFAULT_SYNC_CARD_COVER,
	coverFrontmatterKey: DEFAULT_COVER_KEY,
	preferLocalCover: DEFAULT_PREFER_LOCAL_COVER,
	coverLocalFormat: DEFAULT_COVER_LOCAL_FORMAT,
	downloadAttachments: false,
	preferLocalAttachments: DEFAULT_PREFER_LOCAL_ATTACHMENTS,
	attachmentsLocalFormat: DEFAULT_ATTACHMENTS_LOCAL_FORMAT,
	attachmentsDestination: "note-folder",
	attachmentsDownloadScope: "all",
	attachmentsFolder: "",
	confirmForceSync: true,
	confirmBatchCreate: true,
	orphanCardFolder: "",
	orphanCardBatchCreate: true,
	orphanCardScope: "all",
	defaultTemplateName: "",
	phantomCardListId: "",
	phantomNotePreferFolderMapping: false,
	phantomNoteScope: "all-unlinked",
	auditReportCreateNotes: true,
	auditReportCreateCards: true,
	auditReportApplyCreationScopes: true,
	auditReportAutoCheck: true,
	auditExcludeSeparatorCards: true,
	syncExcludeSeparatorCards: true,
	locationAllowSubfolders: true,
	autoSyncEnabled: false,
	autoSyncShowPanel: false,
	autoSyncPauseAfterFailures: 3,
	autoSyncOnlyWhenVisible: false,
	autoSyncOnNoteChange: false,
	autoSyncNoteChangeDelaySeconds: 10,
	autoSyncOnInterval: true,
	autoSyncOnFocus: false,
	autoSyncOnStartup: false,
	autoSyncIntervalMinutes: 15,
	autoSyncScopeMappings: true,
	autoSyncScopeVault: false,
	autoSyncMinIdleSeconds: 60,
	syncMembers: DEFAULT_SYNC_MEMBERS,
	membersFrontmatterKey: DEFAULT_MEMBERS_KEY,
	syncCustomFields: DEFAULT_SYNC_CUSTOM_FIELDS,
	customFieldsFrontmatterKey: DEFAULT_CUSTOM_FIELDS_KEY,
	cleanUpDuringSync: DEFAULT_CLEAN_UP_DURING_SYNC,
	obsoleteLabelPropertyKeys: [],
	keyMigrations: {},
	oauthExpiration: DEFAULT_OAUTH_EXPIRATION,
	oauthReturnUrl: DEFAULT_OAUTH_RETURN_URL,
	showOnboardingOnFirstRun: true,
	sidebarFavoriteCommandIds: ["sync-active-note", "open-card-view", "sync-mapping", "undo-last-sync-run"],
	sidebarCollapseSections: true,
	showStatusBar: true,
	showContextMenu: true,
};

/** Bounds for `autoSyncNoteChangeDelaySeconds` — under 2 s every keystroke pause would hit Trello. */
export const AUTO_SYNC_NOTE_CHANGE_DELAY_FLOOR = 2;

/** Bounds for `noteNameMaxLength` — below the floor names become unreadable, 255 is the file-name limit of common file systems. */
export const NOTE_NAME_MAX_LENGTH_FLOOR = 20;
export const NOTE_NAME_MAX_LENGTH_CEILING = 255;
/** Bounds for `logMaxRows` — the journal is persisted in data.json, so it must stay bounded. */
export const LOG_MAX_ROWS_FLOOR = 10;
/** Bounds for `maxConcurrentOperations` — the floor is "one at a time"; the ceiling keeps a typo from flooding Trello with parallel requests. */
export const MAX_CONCURRENT_OPERATIONS_FLOOR = 1;

/** A similarity score never exceeds 1 (100% match). */
const SIMILARITY_THRESHOLD_CEILING = 1;

/**
 * A non-negative, finite number, or `fallback` when the raw value is not usable.
 * `ceiling`, when given, caps the result so a corrupted setting cannot turn into
 * an unbounded retry loop or a permanently-disabled safety margin.
 */
export function safeNonNegativeNumber(value: unknown, fallback: number, ceiling?: number): number {
	const usable = typeof value === "number" && Number.isFinite(value) ? value : fallback;
	const nonNegative = Math.max(0, usable);
	return ceiling === undefined ? nonNegative : Math.min(nonNegative, ceiling);
}

/** HTTP status codes (100-599, whole numbers, no duplicates) from a persisted list; the defaults when it is not a list. */
function normalizeStatusCodes(value: unknown): number[] {
	if (!Array.isArray(value)) return [...DEFAULT_RETRYABLE_STATUS_CODES];
	return [...new Set(value.filter((code): code is number => Number.isInteger(code) && code >= 100 && code <= 599))];
}

/** A report heading or group prefix: must start with `#` (the parser ends a group at the next `#` line), else `fallback`. */
function safeHeading(value: unknown, fallback: string): string {
	return typeof value === "string" && value.trimStart().startsWith("#") ? value : fallback;
}

/** A string, or `fallback` when the raw value is not a string. */
function safeString(value: unknown, fallback = ""): string {
	return typeof value === "string" ? value : fallback;
}

/**
 * A trimmed, non-empty frontmatter key, or `fallback` — a blank key would
 * silently break every read/write through it. Shared by `normalizeSettings`
 * (persisted data) and `SettingsTab.ts` (live user input) — the same
 * unknown-input-to-safe-string concern at both boundaries.
 */
export function safeFrontmatterKey(value: unknown, fallback: string): string {
	const trimmed = safeString(value).trim();
	return trimmed === "" ? fallback : trimmed;
}

/** True once the single Trello key/token pair is filled in — the minimum every command needs. */
export function hasCredentials(settings: Pick<TrelloVaultSyncSettings, "apiKey" | "token">): boolean {
	return settings.apiKey.trim() !== "" && settings.token.trim() !== "";
}

/**
 * Normalizes a user-typed vault-relative path: backslashes become forward
 * slashes, duplicate/leading/trailing slashes are collapsed. A leading slash
 * in particular is easy to paste in by accident and otherwise makes
 * `VaultGateway.listNotes` silently match zero notes instead of failing fast.
 * A local reimplementation rather than Obsidian's own `normalizePath`: this
 * file is unit-tested in plain Node, and the `obsidian` package ships no
 * runtime code outside the real app.
 */
export function normalizeVaultPath(value: string): string {
	return value
		.replace(/\\/g, "/")
		.replace(/\/{2,}/g, "/")
		.replace(/^\/+/, "")
		.replace(/\/+$/, "");
}

export function normalizeRibbonIconColors(raw: unknown): Record<string, string> {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return {};
	}
	const result: Record<string, string> = {};
	for (const [key, val] of Object.entries(raw)) {
		if (typeof key === "string" && typeof val === "string" && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(val.trim())) {
			result[key] = val.trim();
		}
	}
	return result;
}

function normalizeLabelMappings(raw: unknown): LabelPropertyMapping[] {
	if (!Array.isArray(raw)) return [];
	return raw.flatMap((row: Partial<LabelPropertyMapping> | null) => {
		if (typeof row?.labelId !== "string" || row.labelId === "") return [];
		return [
			{
				labelId: row.labelId,
				labelName: safeString(row.labelName),
				labelColor: typeof row.labelColor === "string" ? row.labelColor : null,
				key: safeString(row.key).trim(),
				values: Array.isArray(row.values) ? row.values.filter((v): v is string => typeof v === "string" && v.trim() !== "").map((v) => v.trim()) : [],
			},
		];
	});
}

function normalizeKeyMigrations(raw: unknown): Record<string, string> {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
	const result: Record<string, string> = {};
	for (const [key, val] of Object.entries(raw)) {
		if (typeof key === "string" && typeof val === "string") {
			const trimmedKey = key.trim();
			const trimmedVal = val.trim();
			if (trimmedKey !== "" && trimmedVal !== "") {
				result[trimmedKey] = trimmedVal;
			}
		}
	}
	return result;
}

function normalizeObsoleteLabelPropertyKeys(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [];
	return raw
		.filter((k): k is string => typeof k === "string")
		.map((k) => k.trim())
		.filter((k) => k !== "");
}

function normalizeBoards(raw: unknown): BoardRef[] {
	const seen = new Set<string>();
	const boards: BoardRef[] = [];
	const list: unknown[] = Array.isArray(raw) ? raw : [];
	for (const entry of list) {
		if (typeof entry !== "object" || entry === null) continue;
		const rec = entry as Record<string, unknown>;
		const id = safeString(rec.id).trim();
		if (id === "" || seen.has(id)) continue;
		seen.add(id);
		boards.push({ id, name: safeString(rec.name).trim() });
	}
	return boards;
}

/** Settings merged over the defaults, tolerating a partial or legacy payload. */
export function normalizeSettings(raw: unknown): TrelloVaultSyncSettings {
	const input = { ...((raw ?? {}) as Partial<TrelloVaultSyncSettings>) };
	// Settings saved before the three card-change choices existed: map allowDelete / protectMovedOrArchivedCards onto them.
	Object.assign(input, migrateCardFateSettings(input as Record<string, unknown>));
	const mappings = Array.isArray(input.mappings) ? input.mappings : [];
	const normalized: TrelloVaultSyncSettings = {
		...DEFAULT_SETTINGS,
		...input,
		...normalizeCardFateRules(input),
		archiveFolder: normalizeVaultPath(safeString(input.archiveFolder, DEFAULT_SETTINGS.archiveFolder)),
		allowCreateCards: input.allowCreateCards === true,
		archiveFolderCreateMissing: input.archiveFolderCreateMissing === true,
		archiveFolderRestoreOnUnarchive: input.archiveFolderRestoreOnUnarchive !== false,
		confirmUnlink: input.confirmUnlink !== false,
		manualLinkCardWins: input.manualLinkCardWins !== false,
		useSyncBase: input.useSyncBase !== false,
		separatorLabelName: safeString(input.separatorLabelName, DEFAULT_SETTINGS.separatorLabelName).trim(),
		separatorPlacement: SECTION_PLACEMENTS.includes(input.separatorPlacement as SectionPlacement)
			? (input.separatorPlacement as SectionPlacement)
			: DEFAULT_SETTINGS.separatorPlacement,
		sectionSource: SECTION_SOURCES.includes(input.sectionSource as SectionSource)
			? (input.sectionSource as SectionSource)
			: DEFAULT_SETTINGS.sectionSource,
		sectionSubfolderDepth: SECTION_SUBFOLDER_DEPTHS.includes(input.sectionSubfolderDepth as SectionSubfolderDepth)
			? (input.sectionSubfolderDepth as SectionSubfolderDepth)
			: DEFAULT_SETTINGS.sectionSubfolderDepth,
		sectionUnsectionedPlacement: UNSECTIONED_PLACEMENTS.includes(
			input.sectionUnsectionedPlacement as UnsectionedPlacement,
		)
			? (input.sectionUnsectionedPlacement as UnsectionedPlacement)
			: DEFAULT_SETTINGS.sectionUnsectionedPlacement,
		sectionFrontmatterKey: safeFrontmatterKey(input.sectionFrontmatterKey, DEFAULT_SETTINGS.sectionFrontmatterKey),
		onLinkedNoteDeleted: ON_LINKED_NOTE_DELETED.includes(input.onLinkedNoteDeleted as OnLinkedNoteDeleted)
			? (input.onLinkedNoteDeleted as OnLinkedNoteDeleted)
			: DEFAULT_SETTINGS.onLinkedNoteDeleted,
		apiKey: safeString(input.apiKey, DEFAULT_SETTINGS.apiKey),
		token: safeString(input.token, DEFAULT_SETTINGS.token),
		boardId: safeString(input.boardId, DEFAULT_SETTINGS.boardId),
		boards: normalizeBoards(input.boards),
		scope: normalizeVaultPath(safeString(input.scope, DEFAULT_SETTINGS.scope)),
		excludedFolders: (Array.isArray(input.excludedFolders) ? input.excludedFolders : [])
			.map((folder) => normalizeVaultPath(safeString(folder)))
			.filter((folder) => folder !== ""),
		reportPath: normalizeVaultPath(safeString(input.reportPath, DEFAULT_SETTINGS.reportPath)),
		linkAuditReportPath: normalizeVaultPath(
			safeString(input.linkAuditReportPath ?? input.reportPath, DEFAULT_SETTINGS.linkAuditReportPath),
		),
		locationAuditReportPath: normalizeVaultPath(
			safeString(input.locationAuditReportPath ?? input.reportPath, DEFAULT_SETTINGS.locationAuditReportPath),
		),
		changesReportPath: normalizeVaultPath(
			safeString(input.changesReportPath ?? input.reportPath, DEFAULT_SETTINGS.changesReportPath),
		),
		changesHtmlPath: normalizeVaultPath(safeString(input.changesHtmlPath, DEFAULT_SETTINGS.changesHtmlPath)),
		auditChangesCursor: safeString(input.auditChangesCursor, DEFAULT_SETTINGS.auditChangesCursor),
		auditChangesCursors: Object.fromEntries(
			Object.entries(input.auditChangesCursors && typeof input.auditChangesCursors === "object" ? input.auditChangesCursors : {}).filter(
				([id, cursor]) => id !== "" && typeof cursor === "string",
			),
		),
		auditBoardFilter: safeString(input.auditBoardFilter, DEFAULT_SETTINGS.auditBoardFilter).trim(),
		auditAskBoard: input.auditAskBoard === true,
		marginSeconds: safeNonNegativeNumber(input.marginSeconds, DEFAULT_SETTINGS.marginSeconds),
		labelPropertySync: input.labelPropertySync !== false,
		labelPropertyDirection: LABEL_PROPERTY_DIRECTIONS.includes(input.labelPropertyDirection as LabelPropertyDirection)
			? (input.labelPropertyDirection as LabelPropertyDirection)
			: DEFAULT_SETTINGS.labelPropertyDirection,
		labelPropertyRemoveValues: input.labelPropertyRemoveValues !== false,
		labelPropertyMappings: normalizeLabelMappings(input.labelPropertyMappings),
		labelsSyncMode: input.labelsSyncMode === "overwrite" ? "overwrite" : DEFAULT_SETTINGS.labelsSyncMode,
		syncDescription: input.syncDescription !== false,
		syncDue: input.syncDue !== false,
		syncLabels: input.syncLabels !== false,
		showConflictIndicator: input.showConflictIndicator !== false,
		maxRetries: safeNonNegativeNumber(
			input.maxRetries,
			DEFAULT_SETTINGS.maxRetries,
		),
		baseDelayMs: safeNonNegativeNumber(
			input.baseDelayMs,
			DEFAULT_SETTINGS.baseDelayMs,
		),
		requestTimeoutMs: safeNonNegativeNumber(
			input.requestTimeoutMs,
			DEFAULT_SETTINGS.requestTimeoutMs,
		),
		maxBackoffDelayMs: safeNonNegativeNumber(
			input.maxBackoffDelayMs,
			DEFAULT_SETTINGS.maxBackoffDelayMs,
		),
		panelAutoCloseSeconds: safeNonNegativeNumber(
			input.panelAutoCloseSeconds,
			DEFAULT_SETTINGS.panelAutoCloseSeconds,
		),
		keepPanelOpenOnError: input.keepPanelOpenOnError !== false,
		confirmBatchCreate: input.confirmBatchCreate !== false,
		similarityThreshold: safeNonNegativeNumber(
			input.similarityThreshold,
			DEFAULT_SETTINGS.similarityThreshold,
			SIMILARITY_THRESHOLD_CEILING,
		),
		historyMaxRuns: safeNonNegativeNumber(
			input.historyMaxRuns,
			DEFAULT_SETTINGS.historyMaxRuns,
		),
		cardView: normalizeCardViewSettings(input.cardView),
		autoSyncCheckSeconds: Math.max(1, Math.round(safeNonNegativeNumber(input.autoSyncCheckSeconds, DEFAULT_SETTINGS.autoSyncCheckSeconds))),
		ownWriteGraceMs: safeNonNegativeNumber(input.ownWriteGraceMs, DEFAULT_SETTINGS.ownWriteGraceMs),
		retryableStatusCodes: normalizeStatusCodes(input.retryableStatusCodes),
		changeLogPageSize: Math.min(
			DEFAULT_ACTIONS_PAGE_LIMIT,
			Math.max(1, Math.round(safeNonNegativeNumber(input.changeLogPageSize, DEFAULT_SETTINGS.changeLogPageSize))),
		),
		changeLogMaxPages: Math.max(1, Math.round(safeNonNegativeNumber(input.changeLogMaxPages, DEFAULT_SETTINGS.changeLogMaxPages))),
		yieldEveryNotes: Math.max(1, Math.round(safeNonNegativeNumber(input.yieldEveryNotes, DEFAULT_SETTINGS.yieldEveryNotes))),
		nameContainmentScore: safeNonNegativeNumber(input.nameContainmentScore, DEFAULT_SETTINGS.nameContainmentScore, 1),
		dryRunLogPrefix: safeString(input.dryRunLogPrefix, DEFAULT_SETTINGS.dryRunLogPrefix),
		changeLogAvatarSize: CHANGE_LOG_AVATAR_SIZES.includes(input.changeLogAvatarSize as ChangeLogAvatarSize)
			? (input.changeLogAvatarSize as ChangeLogAvatarSize)
			: DEFAULT_SETTINGS.changeLogAvatarSize,
		changeLogHtmlExtraCss: safeString(input.changeLogHtmlExtraCss),
		linkReportHeading: safeHeading(input.linkReportHeading, DEFAULT_SETTINGS.linkReportHeading),
		locationReportHeading: safeHeading(input.locationReportHeading, DEFAULT_SETTINGS.locationReportHeading),
		changesReportHeading: safeHeading(input.changesReportHeading, DEFAULT_SETTINGS.changesReportHeading),
		orphanCardGroupPrefix: safeHeading(input.orphanCardGroupPrefix, DEFAULT_SETTINGS.orphanCardGroupPrefix),
		phantomNoteGroupPrefix: safeHeading(input.phantomNoteGroupPrefix, DEFAULT_SETTINGS.phantomNoteGroupPrefix),
		unlinkedNoteGroupPrefix: safeHeading(input.unlinkedNoteGroupPrefix, DEFAULT_SETTINGS.unlinkedNoteGroupPrefix),
		adoptUnlinkedNotesByName: input.adoptUnlinkedNotesByName !== false,
		showSuccessNotices: input.showSuccessNotices !== false,
		showQueueNotices: input.showQueueNotices !== false,
		noteNameMaxLength: Math.max(
			NOTE_NAME_MAX_LENGTH_FLOOR,
			Math.round(safeNonNegativeNumber(input.noteNameMaxLength, DEFAULT_SETTINGS.noteNameMaxLength, NOTE_NAME_MAX_LENGTH_CEILING)),
		),
		logMaxRows: Math.max(
			LOG_MAX_ROWS_FLOOR,
			Math.round(safeNonNegativeNumber(input.logMaxRows, DEFAULT_SETTINGS.logMaxRows)),
		),
		maxConcurrentOperations: Math.max(
			MAX_CONCURRENT_OPERATIONS_FLOOR,
			Math.round(
				safeNonNegativeNumber(
					input.maxConcurrentOperations,
					DEFAULT_SETTINGS.maxConcurrentOperations,
				),
			),
		),
		ribbonCommandIds: (() => {
			const rawIds = (Array.isArray(input.ribbonCommandIds) ? input.ribbonCommandIds : DEFAULT_SETTINGS.ribbonCommandIds)
				.filter((id): id is string => typeof id === "string");
			// Migration from pre-1.18 versions where "open-sidebar" was permanently hardcoded in the ribbon:
			// If settings have the exact 4 default ribbon commands from older versions and ribbonIconColors was
			// undefined (never saved on 1.18+), upgrade to the new 5-command default including "open-sidebar".
			const OLD_DEFAULT_RIBBON_IDS = ["sync-active-note", "sync-vault", "sync-all-mappings", "audit-links"];
			const isOldDefault =
				rawIds.length === OLD_DEFAULT_RIBBON_IDS.length &&
				rawIds.every((id, idx) => id === OLD_DEFAULT_RIBBON_IDS[idx]);
			if (input.ribbonIconColors === undefined && isOldDefault) {
				return DEFAULT_SETTINGS.ribbonCommandIds;
			}
			return rawIds;
		})(),
		ribbonIconColors: normalizeRibbonIconColors(input.ribbonIconColors),
		mappings: mappings.map((mapping) => ({
			listId: safeString(mapping?.listId),
			// Written only when set: a vault saved before multi-board reloads byte for byte.
			...(safeString(mapping?.boardId).trim() !== "" && { boardId: safeString(mapping?.boardId).trim() }),
			folder: normalizeVaultPath(safeString(mapping?.folder)),
			templateName: safeString(mapping?.templateName),
			allowCreateOverride: safeOverrideMode(mapping?.allowCreateOverride),
			allowCreateCardOverride: safeOverrideMode(mapping?.allowCreateCardOverride),
			// Only "never trash here" survives: the old "always delete" has no meaning once the global choice has three outcomes.
			allowDeleteOverride: safeOverrideMode(mapping?.allowDeleteOverride) === "off" ? ("off" as const) : ("inherit" as const),
		})),
		cardRefFrontmatterKey: safeFrontmatterKey(input.cardRefFrontmatterKey, DEFAULT_SETTINGS.cardRefFrontmatterKey),
		dueFrontmatterKey: safeFrontmatterKey(input.dueFrontmatterKey, DEFAULT_SETTINGS.dueFrontmatterKey),
		labelsFrontmatterKey: safeFrontmatterKey(input.labelsFrontmatterKey, DEFAULT_SETTINGS.labelsFrontmatterKey),
		attachmentsFrontmatterKey: safeFrontmatterKey(
			input.attachmentsFrontmatterKey,
			DEFAULT_SETTINGS.attachmentsFrontmatterKey,
		),
		linkedCardsFrontmatterKey: safeFrontmatterKey(
			input.linkedCardsFrontmatterKey,
			DEFAULT_SETTINGS.linkedCardsFrontmatterKey,
		),
		checklistHeading: safeFrontmatterKey(input.checklistHeading, DEFAULT_SETTINGS.checklistHeading),
		coverFrontmatterKey: safeFrontmatterKey(input.coverFrontmatterKey, DEFAULT_SETTINGS.coverFrontmatterKey),
		preferLocalCover: input.preferLocalCover === true,
		coverLocalFormat: input.coverLocalFormat === "wikilink" ? "wikilink" : "vault-path",
		downloadAttachments: input.downloadAttachments === true,
		preferLocalAttachments: input.preferLocalAttachments !== false,
		attachmentsLocalFormat: input.attachmentsLocalFormat === "wikilink" ? "wikilink" : "vault-path",
		attachmentsDestination: input.attachmentsDestination === "global-folder" ? "global-folder" : "note-folder",
		attachmentsDownloadScope: input.attachmentsDownloadScope === "cover-only" ? "cover-only" : "all",
		attachmentsFolder: normalizeVaultPath(safeString(input.attachmentsFolder, DEFAULT_SETTINGS.attachmentsFolder)),
		orphanCardFolder: normalizeVaultPath(safeString(input.orphanCardFolder, DEFAULT_SETTINGS.orphanCardFolder)),
		orphanCardBatchCreate: input.orphanCardBatchCreate !== false,
		orphanCardScope: input.orphanCardScope === "mapped-lists-only" ? "mapped-lists-only" : "all",
		defaultTemplateName: safeString(input.defaultTemplateName, DEFAULT_SETTINGS.defaultTemplateName).trim(),
		phantomCardListId: safeString(input.phantomCardListId, DEFAULT_SETTINGS.phantomCardListId).trim(),
		phantomNotePreferFolderMapping: input.phantomNotePreferFolderMapping === true,
		phantomNoteScope:
			input.phantomNoteScope === "phantom-only" || input.phantomNoteScope === "mapped-folders-only"
				? input.phantomNoteScope
				: "all-unlinked",
		auditReportCreateNotes: input.auditReportCreateNotes !== false,
		auditReportCreateCards: input.auditReportCreateCards !== false,
		auditReportApplyCreationScopes: input.auditReportApplyCreationScopes !== false,
		auditReportAutoCheck: input.auditReportAutoCheck !== false,
		auditExcludeSeparatorCards: input.auditExcludeSeparatorCards !== false,
		syncExcludeSeparatorCards: input.syncExcludeSeparatorCards !== false,
		locationAllowSubfolders: input.locationAllowSubfolders !== false,
		autoSyncIntervalMinutes: safeNonNegativeNumber(
			input.autoSyncIntervalMinutes,
			DEFAULT_SETTINGS.autoSyncIntervalMinutes,
		),
		autoSyncMinIdleSeconds: safeNonNegativeNumber(
			input.autoSyncMinIdleSeconds,
			DEFAULT_SETTINGS.autoSyncMinIdleSeconds,
		),
		autoSyncPauseAfterFailures: Math.round(
			safeNonNegativeNumber(
				input.autoSyncPauseAfterFailures,
				DEFAULT_SETTINGS.autoSyncPauseAfterFailures,
			),
		),
		autoSyncNoteChangeDelaySeconds: Math.max(
			AUTO_SYNC_NOTE_CHANGE_DELAY_FLOOR,
			safeNonNegativeNumber(
				input.autoSyncNoteChangeDelaySeconds,
				DEFAULT_SETTINGS.autoSyncNoteChangeDelaySeconds,
			),
		),
		membersFrontmatterKey: safeFrontmatterKey(input.membersFrontmatterKey, DEFAULT_SETTINGS.membersFrontmatterKey),
		customFieldsFrontmatterKey: safeFrontmatterKey(
			input.customFieldsFrontmatterKey,
			DEFAULT_SETTINGS.customFieldsFrontmatterKey,
		),
		cleanUpDuringSync: input.cleanUpDuringSync !== false,
		obsoleteLabelPropertyKeys: normalizeObsoleteLabelPropertyKeys(input.obsoleteLabelPropertyKeys),
		keyMigrations: normalizeKeyMigrations(input.keyMigrations),
		oauthExpiration: normalizeTokenExpiration(input.oauthExpiration),
		oauthReturnUrl: normalizeOAuthReturnUrl(input.oauthReturnUrl),
		showOnboardingOnFirstRun: input.showOnboardingOnFirstRun !== false,
		sidebarFavoriteCommandIds: Array.isArray(input.sidebarFavoriteCommandIds)
			? [...new Set(input.sidebarFavoriteCommandIds.filter((id): id is string => typeof id === "string" && id.trim() !== ""))]
			: [...DEFAULT_SETTINGS.sidebarFavoriteCommandIds],
		sidebarCollapseSections: input.sidebarCollapseSections !== false,
		showStatusBar: input.showStatusBar !== false,
		showContextMenu: input.showContextMenu !== false,
	};
	// Retired fields (replaced by the card-change choices) must not linger in data.json.
	Reflect.deleteProperty(normalized, "allowDelete");
	Reflect.deleteProperty(normalized, "protectMovedOrArchivedCards");
	return normalized;
}
