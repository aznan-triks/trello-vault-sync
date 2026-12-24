import { Notice } from "obsidian";
import type { CommandContext } from "./context";
import { withHistoryRecording } from "./syncHistoryHelper";
import { auditChanges } from "../features/auditChanges";
import { auditLinks } from "../features/auditLinks";
import { auditLocations } from "../features/auditLocations";
import { exportChangesHtml } from "../features/exportChangesHtml";
import { moveMisplacedNotes, scanMisplacedNotes } from "../features/fixLocations";
import { DEFAULT_BOARD_LABEL, registeredBoards } from "../core/boardResolve";
import type { ChangesSource } from "../features/auditShared";
import { ListPickerModal } from "../ui/ListPickerModal";
import { MultiSelectPickerModal } from "../ui/MultiSelectPickerModal";

/**
 * Runs an audit on the board the user chose: asked at launch when "Ask which board to audit" is on (several boards only),
 * otherwise the board filter of the settings. "" means every registered board.
 */
async function forAuditBoard(ctx: CommandContext, run: (onlyBoardId: string) => Promise<void>): Promise<void> {
	const boards = registeredBoards(ctx.settings);
	if (boards.length > 1 && ctx.settings.auditAskBoard) {
		const choices = [{ id: "", name: "All boards" }, ...boards.map((board) => ({ id: board.id, name: board.name || DEFAULT_BOARD_LABEL }))];
		new ListPickerModal(ctx.app, choices, (choice) => void run(choice.id), "Choose a board to audit…").open();
		return;
	}
	await run(boards.some((board) => board.id === ctx.settings.auditBoardFilter) ? ctx.settings.auditBoardFilter : "");
}

/** The boards whose change log is read, each with its own cursor: all the registered ones, or just `only`. */
function changesSource(ctx: CommandContext, only: string): ChangesSource {
	const { settings } = ctx;
	const cursorOf = (boardId: string) => (boardId === settings.boardId ? settings.auditChangesCursor : (settings.auditChangesCursors[boardId] ?? ""));
	const boards = registeredBoards(settings).filter((board) => only === "" || board.id === only);
	const [first, ...others] = boards;
	if (!first) return { boardId: settings.boardId, since: settings.auditChangesCursor };
	return {
		boardId: first.id,
		since: cursorOf(first.id),
		extraBoards: others.map((board) => ({ id: board.id, name: board.name, since: cursorOf(board.id) })),
	};
}

export async function runLinkAudit(ctx: CommandContext): Promise<void> {
	if (!ctx.ready(true)) return;
	await forAuditBoard(ctx, (only) => linkAudit(ctx, only));
}

async function linkAudit(ctx: CommandContext, onlyBoardId: string): Promise<void> {
	await ctx.run("Link audit", async (reporter, signal) => {
		const { settings } = ctx;
		const creationScopes = settings.auditReportApplyCreationScopes
			? {
					mappings: settings.mappings,
					orphanCardScope: settings.orphanCardScope,
					phantomNoteScope: settings.phantomNoteScope,
					allowSubfolders: settings.locationAllowSubfolders,
				}
			: undefined;
		const result = await auditLinks(
			ctx.vault,
			ctx.client(reporter),
			{
				...ctx.auditOptions("links"),
				onlyBoardId,
				creationScopes,
				mappings: settings.mappings,
				allowSubfolders: settings.locationAllowSubfolders,
				separatorLabelName: settings.separatorLabelName,
				excludeSeparatorCards: settings.auditExcludeSeparatorCards,
			},
			reporter,
			signal,
		);
		reporter.count("orphanCards", result.orphanCards);
		reporter.count("phantoms", result.phantomNotes);
		reporter.count("unlinkedNotes", result.unlinkedNotes);
		return `${result.orphanCards} orphan card(s) · ${result.phantomNotes} phantom note(s) · ${result.unlinkedNotes} unlinked note(s)`;
	});
}

export async function runLocationAudit(ctx: CommandContext): Promise<void> {
	if (!ctx.ready(true)) return;
	await forAuditBoard(ctx, (only) => locationAudit(ctx, only));
}

async function locationAudit(ctx: CommandContext, onlyBoardId: string): Promise<void> {
	await ctx.run("Location audit", async (reporter, signal) => {
		const result = await auditLocations(ctx.vault, ctx.client(reporter), { ...ctx.auditOptions("locations"), onlyBoardId }, reporter, signal);
		reporter.count("comparedNotes", result.rows);
		return `${result.rows} note(s) compared`;
	});
}

export async function runChangesAudit(ctx: CommandContext): Promise<void> {
	if (!ctx.ready(true)) return;
	await forAuditBoard(ctx, (only) => changesAudit(ctx, only));
}

async function changesAudit(ctx: CommandContext, onlyBoardId: string): Promise<void> {
	await ctx.run("Audit changes", async (reporter, signal) => {
		const { reportPath, timestamp, reportLabels } = ctx.auditOptions("changes");
		const result = await auditChanges(
			ctx.vault,
			ctx.client(reporter),
			{ ...changesSource(ctx, onlyBoardId), reportPath, timestamp, reportLabels },
			reporter,
			signal,
		);
		// Dry run plans/reports but never advances state — same rule as every write path.
		if (!ctx.settings.dryRun && Object.keys(result.cursors).length > 0) {
			for (const [boardId, cursor] of Object.entries(result.cursors)) {
				if (boardId === ctx.settings.boardId) ctx.settings.auditChangesCursor = cursor;
				else ctx.settings.auditChangesCursors[boardId] = cursor;
			}
			await ctx.saveSettings();
		}
		reporter.count("changes", result.entries);
		return `${result.entries} change(s) logged`;
	});
}

export async function runChangesHtmlExport(ctx: CommandContext): Promise<void> {
	if (!ctx.ready(true)) return;
	await forAuditBoard(ctx, (only) => changesHtmlExport(ctx, only));
}

async function changesHtmlExport(ctx: CommandContext, onlyBoardId: string): Promise<void> {
	await ctx.run("Export change log as HTML", async (reporter, signal) => {
		const { timestamp } = ctx.auditOptions();
		const result = await exportChangesHtml(
			ctx.vault,
			ctx.client(reporter),
			{
				...changesSource(ctx, onlyBoardId),
				htmlPath: ctx.settings.changesHtmlPath,
				timestamp,
				avatarSize: ctx.settings.changeLogAvatarSize,
				extraCss: ctx.settings.changeLogHtmlExtraCss,
			},
			(url, avatarSignal) => ctx.fetchBinary(url, avatarSignal),
			reporter,
			signal,
		);
		reporter.count("changes", result.entries);
		return `${result.entries} change(s) exported to ${ctx.settings.changesHtmlPath}`;
	});
}

/** Opens the link report note, so its checkboxes can be triaged without hunting for the file. */
export async function openLinkReport(ctx: CommandContext): Promise<void> {
	const reportPath = ctx.auditOptions("links").reportPath.trim();
	if (reportPath === "" || !ctx.vault.noteAt(reportPath)) {
		new Notice(`No link report found${reportPath ? ` in ${reportPath}` : ""}. Run "Report unlinked cards and notes" first.`);
		return;
	}
	await ctx.app.workspace.openLinkText(reportPath, "", false);
}

/** Scans linked notes outside their card's mapped folder and lets the user move chosen notes (undoable via history). */
export async function fixMisplacedNotes(ctx: CommandContext): Promise<void> {
	if (!ctx.ready(true)) return;
	const mappedFolderByListId = new Map(
		ctx.settings.mappings
			.filter((mapping) => mapping.listId.trim() !== "")
			.map((mapping) => [mapping.listId, mapping.folder]),
	);
	if (mappedFolderByListId.size === 0) {
		new Notice("No list ↔ folder mapping defined in the plugin settings.");
		return;
	}
	await forAuditBoard(ctx, (only) => scanAndMoveMisplacedNotes(ctx, only, mappedFolderByListId));
}

async function scanAndMoveMisplacedNotes(
	ctx: CommandContext,
	onlyBoardId: string,
	mappedFolderByListId: ReadonlyMap<string, string>,
): Promise<void> {
	let misplaced: Awaited<ReturnType<typeof scanMisplacedNotes>> = [];
	await ctx.run("Scan misplaced notes", async (reporter, signal) => {
		const opts = ctx.auditOptions("locations");
		misplaced = await scanMisplacedNotes(
			ctx.vault,
			ctx.client(reporter),
			{
				scope: opts.scope,
				boardId: opts.boardId,
				boards: opts.boards,
				onlyBoardId,
				excludedFolders: opts.excludedFolders,
				ignoredCardIds: opts.ignoredCardIds,
				mappedFolderByListId,
				allowSubfolders: ctx.settings.locationAllowSubfolders,
			},
			reporter,
			signal,
		);
		return misplaced.length === 0
			? "Every mapped linked note is already in the right folder."
			: `${misplaced.length} misplaced note(s) found — choose which to move.`;
	});

	if (misplaced.length === 0) return;

	new MultiSelectPickerModal(
		ctx.app,
		"Move misplaced notes",
		misplaced,
		(item) =>
			`${item.note.basename}: ${item.currentFolder || "(vault root)"} → ${item.expectedFolder || "(vault root)"} (${item.listName})`,
		"Move selected",
		(chosen) => {
			if (chosen.length === 0) return;
			void ctx.run("Move misplaced notes", async (reporter, signal) => {
				return withHistoryRecording(ctx, ctx.settings.scope, async (vault) => {
					const stats = await moveMisplacedNotes(vault, chosen, { dryRun: ctx.settings.dryRun }, reporter, signal);
					reporter.count("moved", stats.moved);
					reporter.count("skipped", stats.skipped);
					reporter.count("errors", stats.errors);
					return ctx.settings.dryRun
						? `[Dry-run] Would move ${stats.moved} note(s).`
						: `Moved ${stats.moved} note(s) · ${stats.skipped} skipped · ${stats.errors} error(s)`;
				});
			});
		},
		() => true,
	).open();
}
