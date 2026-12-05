import { describe, expect, test } from "vitest";
import {
	buildTrelloAuthorizeUrl,
	generateOAuthState,
	normalizeOAuthReturnUrl,
	normalizeTokenExpiration,
	parseOAuthCallbackParams,
	TRELLO_AUTHORIZE_URL,
} from "../src/core/trelloAuth";

describe("trelloAuth — URL construction", () => {
	test("builds a manual-copy authorization URL when no returnUrl is set", () => {
		const url = buildTrelloAuthorizeUrl({ apiKey: "abcdef1234567890", expiration: "30days" });
		const parsed = new URL(url);
		expect(`${parsed.origin}${parsed.pathname}`).toBe(TRELLO_AUTHORIZE_URL);
		expect(parsed.searchParams.get("key")).toBe("abcdef1234567890");
		expect(parsed.searchParams.get("expiration")).toBe("30days");
		expect(parsed.searchParams.get("scope")).toBe("read,write");
		expect(parsed.searchParams.get("response_type")).toBe("token");
		expect(parsed.searchParams.get("name")).toBe("Trello Vault Sync");
		expect(parsed.searchParams.has("return_url")).toBe(false);
		expect(parsed.searchParams.has("callback_method")).toBe(false);
	});

	test("adds fragment callback_method and state-tagged return_url when configured", () => {
		const url = buildTrelloAuthorizeUrl({
			apiKey: "mykey123",
			returnUrl: "https://example.github.io/trello-vault-sync/auth.html",
			state: "nonce42",
		});
		const parsed = new URL(url);
		expect(parsed.searchParams.get("callback_method")).toBe("fragment");
		const returnUrl = new URL(parsed.searchParams.get("return_url") ?? "");
		expect(returnUrl.origin + returnUrl.pathname).toBe("https://example.github.io/trello-vault-sync/auth.html");
		expect(returnUrl.searchParams.get("state")).toBe("nonce42");
	});

	test("throws if API key is blank", () => {
		expect(() => buildTrelloAuthorizeUrl({ apiKey: "   " })).toThrow("API key");
	});
});

describe("trelloAuth — callback parsing & CSRF validation", () => {
	const validToken = "ATTA1234567890abcdef1234567890abcdef";

	test("accepts a valid token with matching CSRF state", () => {
		const res = parseOAuthCallbackParams({ token: validToken, state: "abc" }, "abc");
		expect(res).toEqual({ ok: true, token: validToken });
	});

	test("forwards an optional API key when present and valid", () => {
		const res = parseOAuthCallbackParams({ token: validToken, key: "k12345", state: "s1" }, "s1");
		expect(res).toEqual({ ok: true, token: validToken, apiKey: "k12345" });
	});

	test("rejects a mismatched or missing CSRF state when expected", () => {
		expect(parseOAuthCallbackParams({ token: validToken, state: "wrong" }, "expected")).toMatchObject({
			ok: false,
			reason: "state-mismatch",
		});
		expect(parseOAuthCallbackParams({ token: validToken }, "expected")).toMatchObject({
			ok: false,
			reason: "state-mismatch",
		});
	});

	test("rejects missing, short, whitespace-containing, or error callbacks", () => {
		expect(parseOAuthCallbackParams({ error: "access_denied" }, null)).toMatchObject({
			ok: false,
			reason: "error",
		});
		expect(parseOAuthCallbackParams({}, null)).toMatchObject({
			ok: false,
			reason: "missing-token",
		});
		expect(parseOAuthCallbackParams({ token: "too-short" }, null)).toMatchObject({
			ok: false,
			reason: "invalid-token",
		});
		expect(parseOAuthCallbackParams({ token: "token with spaces 123456" }, null)).toMatchObject({
			ok: false,
			reason: "invalid-token",
		});
	});
});

describe("trelloAuth — normalizers & state generation", () => {
	test("normalizes expiration and returnUrl safely", () => {
		expect(normalizeTokenExpiration("1day")).toBe("1day");
		expect(normalizeTokenExpiration("forever")).toBe("never");
		expect(normalizeOAuthReturnUrl("https://a.example/auth.html")).toBe("https://a.example/auth.html");
		expect(normalizeOAuthReturnUrl("javascript:alert(1)")).toBe("");
		expect(normalizeOAuthReturnUrl(42)).toBe("");
	});

	test("generates 32-character hex nonces", () => {
		const a = generateOAuthState();
		const b = generateOAuthState();
		expect(a).toMatch(/^[0-9a-f]{32}$/);
		expect(a).not.toBe(b);
	});
});
