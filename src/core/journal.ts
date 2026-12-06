/** Single source for every log level a `Reporter` can emit — `Reporter.log` in `obsidian/gateway.ts` references this instead of an inline union. */
export type LogLevel = "info" | "pull" | "push" | "create" | "adopt" | "rename" | "skip" | "delete" | "warn" | "error";

export interface JournalEntry {
	level: LogLevel;
	message: string;
	/** Title of the operation that wrote the line — set only while several operations run at once, so their lines can be told apart in the shared journal. */
	source?: string;
}

/**
 * Appends an entry to a journal kept oldest-first, dropping the oldest
 * entries once `maxEntries` is exceeded. Rendering prepends each entry, so
 * an oldest-first store still displays newest-first, matching `ProgressPanel`.
 */
export function appendJournalEntry(entries: readonly JournalEntry[], entry: JournalEntry, maxEntries: number): JournalEntry[] {
	const next = [...entries, entry];
	return next.length > maxEntries ? next.slice(next.length - maxEntries) : next;
}

export const DEFAULT_DRY_RUN_PREFIX = "[Dry-run] ";

/**
 * The single place that prefixes a log line with `[Dry-run]` — called once,
 * from `main.ts::withJournal`, for every `Reporter.log()` call made while
 * `settings.dryRun` is on, so the panel/journal/sidebar never need their own
 * copy of this rule (DRY). Idempotent: a message a command already prefixed
 * itself (e.g. a batch action's own summary text) is never double-prefixed.
 */
export function prefixDryRunMessage(message: string, dryRun: boolean, prefix = DEFAULT_DRY_RUN_PREFIX): string {
	if (!dryRun || prefix === "" || message.startsWith(prefix)) return message;
	return `${prefix}${message}`;
}

export type JournalFilter = "all" | "issues" | "writes";

const ISSUE_LEVELS: ReadonlySet<LogLevel> = new Set(["warn", "error"]);
const WRITE_LEVELS: ReadonlySet<LogLevel> = new Set(["pull", "push", "create", "adopt", "rename", "delete"]);

/** Whether a log level belongs to the selected sidebar activity filter. */
export function matchesJournalFilter(level: LogLevel, filter: JournalFilter): boolean {
	if (filter === "all") return true;
	if (filter === "issues") return ISSUE_LEVELS.has(level);
	return WRITE_LEVELS.has(level);
}

/** Returns only the entries matching `filter`, preserving order. */
export function filterJournalEntries(entries: readonly JournalEntry[], filter: JournalFilter): JournalEntry[] {
	if (filter === "all") return [...entries];
	return entries.filter((entry) => matchesJournalFilter(entry.level, filter));
}

/** Plain-text representation of journal entries (newest first) ready for clipboard copy or bug reports. */
export function formatJournalForCopy(entries: readonly JournalEntry[]): string {
	return [...entries]
		.reverse()
		.map((entry) => {
			const src = entry.source ? ` [${entry.source}]` : "";
			return `[${entry.level.toUpperCase()}]${src} ${entry.message}`;
		})
		.join("\n");
}
