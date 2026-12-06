/**
 * Pure JSON export and import for plugin settings.
 *
 * By default exports strip credentials (`apiKey`, `token`) and transient audit
 * cursors so settings can be backed up or shared safely across vaults without
 * leaking secrets. Imports always preserve the user's current credentials when
 * the imported payload omits or blanks them.
 */

export const SETTINGS_EXPORT_SCHEMA_VERSION = 1;

export interface SettingsCredentials {
	apiKey: string;
	token: string;
}

export interface SettingsExportBundle<T extends SettingsCredentials> {
	schemaVersion: typeof SETTINGS_EXPORT_SCHEMA_VERSION;
	exportedAt: string;
	includesCredentials: boolean;
	settings: Partial<T>;
}

export type SettingsImportResult<T> =
	| { ok: true; settings: T; preservedCredentials: boolean; keysApplied: number }
	| { ok: false; error: string };

const TRANSIENT_KEYS = new Set(["auditChangesCursor", "auditChangesCursors"]);
const CREDENTIAL_KEYS = new Set(["apiKey", "token"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Serializes settings to formatted JSON, omitting credentials unless explicitly opted in. */
export function serializeSettingsExport<T extends SettingsCredentials>(
	settings: T,
	options: { includeCredentials: boolean; exportedAt: string },
): string {
	const clone: Record<string, unknown> = structuredClone(settings) as unknown as Record<string, unknown>;
	for (const key of TRANSIENT_KEYS) Reflect.deleteProperty(clone, key);
	if (!options.includeCredentials) {
		for (const key of CREDENTIAL_KEYS) Reflect.deleteProperty(clone, key);
	}
	const bundle: SettingsExportBundle<T> = {
		schemaVersion: SETTINGS_EXPORT_SCHEMA_VERSION,
		exportedAt: options.exportedAt,
		includesCredentials: options.includeCredentials,
		settings: clone as Partial<T>,
	};
	return JSON.stringify(bundle, null, 2);
}

/**
 * Parses an exported bundle (or raw settings object) and normalizes it with `normalize`.
 * Existing credentials are kept when the payload omits or blanks `apiKey` / `token`.
 */
export function parseSettingsImport<T extends SettingsCredentials>(
	rawJson: string,
	currentSettings: T,
	normalize: (raw: unknown) => T,
): SettingsImportResult<T> {
	const trimmed = rawJson.trim();
	if (trimmed === "") return { ok: false, error: "Paste or load a JSON settings backup first." };

	let parsed: unknown;
	try {
		parsed = JSON.parse(trimmed);
	} catch {
		return { ok: false, error: "Invalid JSON — check that the full export was pasted cleanly." };
	}

	if (!isPlainRecord(parsed)) {
		return { ok: false, error: "Expected a JSON object containing Trello Vault Sync settings." };
	}

	let candidate: Record<string, unknown>;
	if ("settings" in parsed && isPlainRecord(parsed.settings)) {
		candidate = { ...parsed.settings };
	} else {
		candidate = { ...parsed };
	}

	for (const key of TRANSIENT_KEYS) Reflect.deleteProperty(candidate, key);

	const keysApplied = Object.keys(candidate).length;
	if (keysApplied === 0) {
		return { ok: false, error: "The JSON contains no settings fields to import." };
	}

	let preservedCredentials = false;
	const importedApiKey = typeof candidate.apiKey === "string" ? candidate.apiKey.trim() : "";
	const importedToken = typeof candidate.token === "string" ? candidate.token.trim() : "";
	if (importedApiKey === "" && currentSettings.apiKey.trim() !== "") {
		candidate.apiKey = currentSettings.apiKey;
		preservedCredentials = true;
	}
	if (importedToken === "" && currentSettings.token.trim() !== "") {
		candidate.token = currentSettings.token;
		preservedCredentials = true;
	}

	// Preserve existing audit cursors so importing settings does not replay old Trello history.
	const currentRecord = currentSettings as unknown as Record<string, unknown>;
	for (const key of TRANSIENT_KEYS) {
		if (key in currentRecord) candidate[key] = structuredClone(currentRecord[key]);
	}

	return {
		ok: true,
		settings: normalize(candidate),
		preservedCredentials,
		keysApplied,
	};
}
