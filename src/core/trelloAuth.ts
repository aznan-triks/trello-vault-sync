/**
 * Pure Trello OAuth authorization helpers (no Obsidian or network imports).
 *
 * Trello's client-side authorization flow directs the user to
 * `https://trello.com/1/authorize` with `response_type=token`. When a return URL
 * is configured (for example a static GitHub Pages bridge that forwards the URL
 * fragment to `obsidian://trello-vault-sync-auth`), Trello redirects back with
 * `#token=...` and the plugin captures the token automatically with CSRF state
 * verification. Without a return URL, Trello displays the token on screen for
 * one-step copy-paste.
 */

export type TrelloTokenExpiration = "1hour" | "1day" | "30days" | "never";

export const TRELLO_TOKEN_EXPIRATIONS: readonly TrelloTokenExpiration[] = ["1hour", "1day", "30days", "never"];

export const DEFAULT_OAUTH_EXPIRATION: TrelloTokenExpiration = "never";
export const DEFAULT_OAUTH_APP_NAME = "Trello Vault Sync";
export const DEFAULT_OAUTH_RETURN_URL = "";
export const TRELLO_AUTHORIZE_URL = "https://trello.com/1/authorize";
export const TRELLO_POWERUP_ADMIN_URL = "https://trello.com/power-ups/admin";
export const TRELLO_APP_KEY_URL = "https://trello.com/app-key";
export const OBSIDIAN_AUTH_PROTOCOL_ACTION = "trello-vault-sync-auth";

export interface AuthorizeUrlOptions {
	apiKey: string;
	appName?: string;
	expiration?: TrelloTokenExpiration;
	scope?: string;
	/** Optional HTTPS callback page registered in the Trello Power-Up's Allowed Origins. */
	returnUrl?: string;
	/** Random CSRF state token appended to `returnUrl` when `returnUrl` is set. */
	state?: string;
}

export function normalizeTokenExpiration(value: unknown): TrelloTokenExpiration {
	if (typeof value === "string" && (TRELLO_TOKEN_EXPIRATIONS as readonly string[]).includes(value)) {
		return value as TrelloTokenExpiration;
	}
	return DEFAULT_OAUTH_EXPIRATION;
}

/** Validates that a return URL is empty (manual token display) or an http(s) URL. */
export function normalizeOAuthReturnUrl(value: unknown): string {
	if (typeof value !== "string") return DEFAULT_OAUTH_RETURN_URL;
	const trimmed = value.trim();
	if (!trimmed) return "";
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	return "";
}

/** Generates a random hex nonce for CSRF state verification during OAuth redirects. */
export function generateOAuthState(): string {
	const bytes = new Uint8Array(16);
	const webCrypto = typeof window !== "undefined" ? window.crypto : typeof crypto !== "undefined" ? crypto : undefined;
	if (webCrypto && typeof webCrypto.getRandomValues === "function") {
		webCrypto.getRandomValues(bytes);
	} else {
		for (let i = 0; i < bytes.length; i++) {
			bytes[i] = Math.floor(Math.random() * 256);
		}
	}
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Builds the Trello authorization URL. Throws if `apiKey` is empty.
 * When `returnUrl` is non-empty, requests `callback_method=fragment` so the
 * token stays in the browser fragment and never hits server access logs.
 */
export function buildTrelloAuthorizeUrl(options: AuthorizeUrlOptions): string {
	const apiKey = options.apiKey.trim();
	if (!apiKey) throw new Error("A Trello API key is required before authorizing.");

	const params = new URLSearchParams({
		expiration: options.expiration ?? DEFAULT_OAUTH_EXPIRATION,
		name: (options.appName ?? DEFAULT_OAUTH_APP_NAME).trim() || DEFAULT_OAUTH_APP_NAME,
		scope: options.scope ?? "read,write",
		response_type: "token",
		key: apiKey,
	});

	const returnUrl = normalizeOAuthReturnUrl(options.returnUrl);
	if (returnUrl) {
		const url = new URL(returnUrl);
		if (options.state) url.searchParams.set("state", options.state);
		params.set("callback_method", "fragment");
		params.set("return_url", url.toString());
	}

	return `${TRELLO_AUTHORIZE_URL}?${params.toString()}`;
}

export type OAuthCallbackResult =
	| { ok: true; token: string; apiKey?: string }
	| { ok: false; reason: "missing-token" | "invalid-token" | "state-mismatch" | "error"; message: string };

/**
 * Parses and validates parameters delivered to Obsidian's protocol handler
 * (`obsidian://trello-vault-sync-auth?token=...&state=...`).
 */
export function parseOAuthCallbackParams(
	params: Record<string, string | undefined>,
	expectedState: string | null,
): OAuthCallbackResult {
	const error = params.error?.trim();
	if (error) {
		return { ok: false, reason: "error", message: `Trello authorization failed: ${error}` };
	}

	if (expectedState !== null) {
		const receivedState = params.state?.trim() ?? "";
		if (!receivedState || receivedState !== expectedState) {
			return {
				ok: false,
				reason: "state-mismatch",
				message: "Authorization callback was rejected because the security state did not match. Start authorization again from Obsidian.",
			};
		}
	}

	const rawToken = params.token?.trim() ?? "";
	if (!rawToken) {
		return { ok: false, reason: "missing-token", message: "No Trello token was included in the authorization callback." };
	}

	// Trello tokens are hexadecimal or prefixed ATTA... alphanumeric/punctuation strings without whitespace.
	if (rawToken.length < 16 || /\s/.test(rawToken)) {
		return { ok: false, reason: "invalid-token", message: "The token received from Trello does not look valid." };
	}

	const apiKey = params.key?.trim();
	return {
		ok: true,
		token: rawToken,
		...(apiKey && !/\s/.test(apiKey) ? { apiKey } : {}),
	};
}
