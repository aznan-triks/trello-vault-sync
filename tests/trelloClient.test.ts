import { describe, expect, test, vi } from "vitest";
import {
	TrelloClient,
	TrelloError,
	type HttpRequest,
	type HttpResponse,
} from "../src/trello/client";

const CREDENTIALS = { apiKey: "KEY123", token: "TOKEN456" };

function stubTransport(responses: HttpResponse[]) {
	const calls: HttpRequest[] = [];
	const queue = [...responses];
	const transport = async (req: HttpRequest): Promise<HttpResponse> => {
		calls.push(req);
		return queue.shift() ?? { status: 200, text: "{}" };
	};
	return { transport, calls };
}

function client(responses: HttpResponse[], maxRetries = 2) {
	const { transport, calls } = stubTransport(responses);
	const sleep = vi.fn(async () => {});
	return {
		calls,
		sleep,
		api: new TrelloClient(CREDENTIALS, transport, { maxRetries, baseDelayMs: 10, sleep }),
	};
}

const ok = (body: unknown): HttpResponse => ({ status: 200, text: JSON.stringify(body) });

describe("TrelloClient credentials", () => {
	test("sends the key and token of the single configured account", async () => {
		const { api, calls } = client([ok({ id: "c1", name: "A", desc: "" })]);
		await api.getCard("c1");
		expect(calls[0]?.url).toContain("key=KEY123");
		expect(calls[0]?.url).toContain("token=TOKEN456");
	});

	test("refuses to call the API when the key or token is blank", async () => {
		const { transport } = stubTransport([]);
		const api = new TrelloClient({ apiKey: "", token: "T" }, transport);
		await expect(api.getCard("c1")).rejects.toThrow(/credentials/i);
	});

	test("keeps the token out of the error message on failure", async () => {
		const { api } = client([{ status: 401, text: "invalid token TOKEN456 for key KEY123" }]);
		await expect(api.getCard("c1")).rejects.toThrow(
			expect.objectContaining({ message: expect.not.stringContaining("TOKEN456") }) as Error,
		);
	});
});

describe("TrelloClient requests", () => {
	test("parses a card into the shape the sync layer expects", async () => {
		const { api } = client([
			ok({ id: "c1", idBoard: "b1", name: "Sagondo", desc: "d", url: "u", dateLastActivity: "t", due: null }),
		]);
		await expect(api.getCard("c1")).resolves.toEqual({
			id: "c1",
			idBoard: "b1",
			name: "Sagondo",
			desc: "d",
			url: "u",
			dateLastActivity: "t",
			due: null,
		});
	});

	test("requests every card field, not a whitelist — Trello silently drops cover.scaled otherwise", async () => {
		const { api, calls } = client([ok({ id: "c1", name: "A" })]);
		await api.getCard("c1");
		expect(calls[0]?.url).toContain("fields=all");
	});

	test("getBoardCards and getListCards also request every card field", async () => {
		const { api, calls } = client([ok([]), ok([])]);
		await api.getBoardCards("b1");
		await api.getListCards("l1");
		expect(calls[0]?.url).toContain("fields=all");
		expect(calls[1]?.url).toContain("fields=all");
	});

	test("sends a card update as a url-encoded PUT", async () => {
		const { api, calls } = client([ok({})]);
		await api.updateCard("c1", { name: "Titre", desc: "Corps & suite" });
		expect(calls[0]?.method).toBe("PUT");
		expect(calls[0]?.contentType).toBe("application/x-www-form-urlencoded");
		expect(calls[0]?.body).toBe("name=Titre&desc=Corps+%26+suite");
	});

	test("skips the request entirely when there is no field to update", async () => {
		const { api, calls } = client([]);
		await api.updateCard("c1", {});
		expect(calls).toHaveLength(0);
	});

	test("sends an explicit due date update", async () => {
		const { api, calls } = client([ok({})]);
		await api.updateCard("c1", { due: "2026-09-10T12:00:00.000Z" });
		expect(calls[0]?.body).toBe("due=2026-09-10T12%3A00%3A00.000Z");
	});

	test("sends due=null to clear a card's due date", async () => {
		const { api, calls } = client([ok({})]);
		await api.updateCard("c1", { due: null });
		expect(calls[0]?.body).toBe("due=null");
	});

	test("leaves the due date untouched when it is not in the update fields", async () => {
		const { api, calls } = client([ok({})]);
		await api.updateCard("c1", { name: "Titre" });
		expect(calls[0]?.body).not.toContain("due=");
	});

	test("asks the board endpoint for every card in one call", async () => {
		const { api, calls } = client([ok([{ id: "c1", name: "A" }, { id: "c2", name: "B" }])]);
		const cards = await api.getBoardCards("b1");
		expect(cards).toHaveLength(2);
		expect(calls).toHaveLength(1);
		expect(calls[0]?.url).toContain("/boards/b1/cards");
	});

	test("defaults the board endpoint to visible (non-archived) cards only", async () => {
		const { api, calls } = client([ok([])]);
		await api.getBoardCards("b1");
		expect(calls[0]?.url).toContain("filter=visible");
	});

	test("can ask the board endpoint to include archived cards", async () => {
		const { api, calls } = client([ok([])]);
		await api.getBoardCards("b1", "all");
		expect(calls[0]?.url).toContain("filter=all");
	});

	test("asks the current member's boards endpoint, open boards only", async () => {
		const { api, calls } = client([ok([{ id: "b1", name: "Test Board" }])]);
		const boards = await api.getMyBoards();
		expect(boards).toEqual([{ id: "b1", name: "Test Board" }]);
		expect(calls[0]?.url).toContain("/members/me/boards");
		expect(calls[0]?.url).toContain("filter=open");
	});

	test("reads a list's cards from the list endpoint", async () => {
		const { api, calls } = client([ok([])]);
		await api.getListCards("l1");
		expect(calls[0]?.url).toContain("/lists/l1/cards");
	});
});

describe("TrelloClient embedded card details", () => {
	const decoded = (url: string | undefined) => decodeURIComponent(url ?? "");

	test.each([
		["getListCards", (api: TrelloClient) => api.getListCards("l1", undefined, { attachments: true, checklists: true })],
		["getBoardCards", (api: TrelloClient) => api.getBoardCards("b1", "visible", undefined, { attachments: true, checklists: true })],
		["getCard", (api: TrelloClient) => api.getCard("c1", undefined, { attachments: true, checklists: true })],
	])("%s asks for attachments and checklists in the same call when requested", async (_name, fetch) => {
		const { api, calls } = client([ok([])]);
		await fetch(api);
		expect(calls).toHaveLength(1);
		const url = decoded(calls[0]?.url);
		expect(url).toContain("attachments=true");
		expect(url).toContain("attachment_fields=name,url,isUpload,bytes");
		expect(url).toContain("checklists=all");
		expect(url).toContain("checklist_fields=name,pos");
		expect(url).toContain("checkItem_fields=name,state,pos");
	});

	test("asks only for what is requested", async () => {
		const { api, calls } = client([ok([])]);
		await api.getListCards("l1", undefined, { attachments: false, checklists: true });
		const url = decoded(calls[0]?.url);
		expect(url).not.toContain("attachments=");
		expect(url).toContain("checklists=all");
	});

	test("leaves the card requests unchanged without includes", async () => {
		const { api, calls } = client([ok([]), ok([]), ok({ id: "c1" })]);
		await api.getListCards("l1");
		await api.getBoardCards("b1");
		await api.getCard("c1");
		for (const call of calls) {
			expect(call.url).not.toContain("attachments=");
			expect(call.url).not.toContain("checklists=");
		}
	});
});

describe("TrelloClient labels", () => {
	test("parses a card's own labels, name and color", async () => {
		const { api } = client([
			ok({
				id: "c1",
				name: "A",
				labels: [{ id: "l1", name: "Bug", color: "red" }],
			}),
		]);
		await expect(api.getCard("c1")).resolves.toMatchObject({
			labels: [{ id: "l1", name: "Bug", color: "red" }],
		});
	});

	test("reads a board's labels from the labels endpoint", async () => {
		const { api, calls } = client([ok([{ id: "l1", name: "Bug", color: "red" }])]);
		const labels = await api.getBoardLabels("b1");
		expect(labels).toEqual([{ id: "l1", name: "Bug", color: "red" }]);
		expect(calls[0]?.url).toContain("/boards/b1/labels");
	});

	test("sends idLabels as a comma-joined list on update", async () => {
		const { api, calls } = client([ok({})]);
		await api.updateCard("c1", { idLabels: ["l1", "l2"] });
		expect(calls[0]?.body).toBe("idLabels=l1%2Cl2");
	});

	test("sends an empty idLabels to clear every label on the card", async () => {
		const { api, calls } = client([ok({})]);
		await api.updateCard("c1", { idLabels: [] });
		expect(calls[0]?.body).toBe("idLabels=");
	});

	test("leaves idLabels untouched when it is not in the update fields", async () => {
		const { api, calls } = client([ok({})]);
		await api.updateCard("c1", { name: "Titre" });
		expect(calls[0]?.body).not.toContain("idLabels");
	});

	test("creates a card on Trello via POST /cards and returns the created card", async () => {
		const createdCard = {
			id: "c-new",
			idBoard: "b1",
			idList: "l1",
			name: "New Card",
			desc: "Description here",
			due: "2026-09-30T12:00:00.000Z",
			url: "https://trello.com/c/new",
			dateLastActivity: "2026-09-22T06:00:00.000Z",
		};
		const { api, calls } = client([ok(createdCard)]);
		const result = await api.createCard({
			idList: "l1",
			name: "New Card",
			desc: "Description here",
			due: "2026-09-30T12:00:00.000Z",
			idLabels: ["lbl1", "lbl2"],
			pos: "bottom",
		});
		expect(calls[0]?.method).toBe("POST");
		expect(calls[0]?.url).toContain("/cards?");
		expect(calls[0]?.body).toContain("idList=l1");
		expect(calls[0]?.body).toContain("name=New+Card");
		expect(calls[0]?.body).toContain("desc=Description+here");
		expect(calls[0]?.body).toContain("due=2026-09-30T12%3A00%3A00.000Z");
		expect(calls[0]?.body).toContain("idLabels=lbl1%2Clbl2");
		expect(calls[0]?.body).toContain("pos=bottom");
		expect(result).toEqual(createdCard);
	});
});

describe("TrelloClient attachments", () => {
	test("reads a card's attachments from the attachments endpoint", async () => {
		const { api, calls } = client([
			ok([{ id: "a1", name: "Cahier des charges.pdf", url: "https://example.com/f.pdf", isUpload: true }]),
		]);
		const attachments = await api.getCardAttachments("c1");
		expect(attachments).toEqual([
			{ id: "a1", name: "Cahier des charges.pdf", url: "https://example.com/f.pdf", isUpload: true },
		]);
		expect(calls[0]?.url).toContain("/cards/c1/attachments");
	});

	test("requests only the fields the sync layer needs", async () => {
		const { api, calls } = client([ok([])]);
		await api.getCardAttachments("c1");
		expect(calls[0]?.url).toContain("fields=name%2Curl%2CisUpload");
	});
});

describe("TrelloClient checklists", () => {
	test("reads a card's checklists, with each item's name and state", async () => {
		const { api, calls } = client([
			ok([
				{
					id: "cl1",
					name: "Préparation",
					checkItems: [{ id: "i1", name: "Réserver", state: "complete" }],
				},
			]),
		]);
		const checklists = await api.getCardChecklists("c1");
		expect(checklists).toEqual([
			{ id: "cl1", name: "Préparation", checkItems: [{ id: "i1", name: "Réserver", state: "complete" }] },
		]);
		expect(calls[0]?.url).toContain("/cards/c1/checklists");
	});

	test("requests only the checklist/item fields the sync layer needs", async () => {
		const { api, calls } = client([ok([])]);
		await api.getCardChecklists("c1");
		expect(calls[0]?.url).toContain("fields=name");
		expect(calls[0]?.url).toContain("checkItem_fields=name%2Cstate");
	});

	test("sends a check item's new state as a url-encoded PUT", async () => {
		const { api, calls } = client([ok({})]);
		await api.updateCheckItemState("c1", "i1", "complete");
		expect(calls[0]?.url).toContain("/cards/c1/checkItem/i1");
		expect(calls[0]?.method).toBe("PUT");
		expect(calls[0]?.contentType).toBe("application/x-www-form-urlencoded");
		expect(calls[0]?.body).toBe("state=complete");
	});

	test("can clear a check item back to incomplete", async () => {
		const { api, calls } = client([ok({})]);
		await api.updateCheckItemState("c1", "i1", "incomplete");
		expect(calls[0]?.body).toBe("state=incomplete");
	});
});

describe("TrelloClient rate limiting", () => {
	test("retries a 429 and returns the eventual success", async () => {
		const { api, calls, sleep } = client([
			{ status: 429, text: "rate limit" },
			ok({ id: "c1", name: "A" }),
		]);
		await expect(api.getCard("c1")).resolves.toMatchObject({ id: "c1" });
		expect(calls).toHaveLength(2);
		expect(sleep).toHaveBeenCalledTimes(1);
	});

	test("backs off for longer on each successive retry", async () => {
		const { api, sleep } = client([
			{ status: 429, text: "" },
			{ status: 429, text: "" },
			ok({ id: "c1" }),
		]);
		await api.getCard("c1");
		const delays = (sleep.mock.calls as unknown as number[][]).map((call) => call[0] as number);
		expect(delays).toHaveLength(2);
		expect(delays[1]).toBeGreaterThan(delays[0] as number);
	});

	test("gives up after the retry budget and reports the status", async () => {
		const { api, calls } = client([
			{ status: 429, text: "" },
			{ status: 429, text: "" },
			{ status: 429, text: "" },
		]);
		await expect(api.getCard("c1")).rejects.toMatchObject({ status: 429, retryable: true });
		expect(calls).toHaveLength(3);
	});

	test("retries a 503 the same way as a 429", async () => {
		const { api, calls } = client([{ status: 503, text: "" }, ok({ id: "c1" })]);
		await api.getCard("c1");
		expect(calls).toHaveLength(2);
	});

	test("does not retry a 404, which will never succeed", async () => {
		const { api, calls } = client([{ status: 404, text: "not found" }]);
		await expect(api.getCard("c1")).rejects.toMatchObject({ status: 404, retryable: false });
		expect(calls).toHaveLength(1);
	});

	test("raises a TrelloError when the payload is not valid JSON", async () => {
		const { api } = client([{ status: 200, text: "<html>nope</html>" }]);
		await expect(api.getCard("c1")).rejects.toBeInstanceOf(TrelloError);
	});
});

describe("TrelloClient backoff correctness", () => {
	test("caps the computed delay instead of growing unbounded", async () => {
		const { transport } = stubTransport([{ status: 429, text: "" }, ok({ id: "c1" })]);
		const sleep = vi.fn(async () => {});
		const api = new TrelloClient(CREDENTIALS, transport, {
			maxRetries: 1,
			baseDelayMs: 60_000,
			sleep,
		});
		await api.getCard("c1");
		expect(sleep).toHaveBeenCalledTimes(1);
		const delays = (sleep.mock.calls as unknown as number[][]).map((call) => call[0] as number);
		expect(delays[0]).toBeLessThanOrEqual(30_000);
	});

	test("retries a transport-level failure instead of throwing on the first attempt", async () => {
		let calls = 0;
		const flaky = async (): Promise<HttpResponse> => {
			calls++;
			if (calls < 2) throw new Error("network blip");
			return ok({ id: "c1" });
		};
		const sleep = vi.fn(async () => {});
		const api = new TrelloClient(CREDENTIALS, flaky, { maxRetries: 2, baseDelayMs: 10, sleep });
		await expect(api.getCard("c1")).resolves.toMatchObject({ id: "c1" });
		expect(calls).toBe(2);
		expect(sleep).toHaveBeenCalledTimes(1);
	});

	test("still throws when a transport failure never recovers", async () => {
		const dead = async (): Promise<HttpResponse> => {
			throw new Error("offline");
		};
		const api = new TrelloClient(CREDENTIALS, dead, { maxRetries: 1, baseDelayMs: 10 });
		await expect(api.getCard("c1")).rejects.toMatchObject({ status: 0 });
	});

	test("honors a Retry-After header instead of the exponential formula", async () => {
		const { transport } = stubTransport([
			{ status: 429, text: "", headers: { "retry-after": "2" } },
			ok({ id: "c1" }),
		]);
		const sleep = vi.fn(async () => {});
		const api = new TrelloClient(CREDENTIALS, transport, { maxRetries: 1, baseDelayMs: 10, sleep });
		await api.getCard("c1");
		expect(sleep).toHaveBeenCalledWith(2000);
	});

	test("matches Retry-After case-insensitively and ignores blank values", async () => {
		const upper = stubTransport([
			{ status: 429, text: "", headers: { "Retry-After": "3" } },
			ok({ id: "c1" }),
		]);
		const sleepUpper = vi.fn(async () => {});
		await new TrelloClient(CREDENTIALS, upper.transport, { maxRetries: 1, baseDelayMs: 10, sleep: sleepUpper }).getCard("c1");
		expect(sleepUpper).toHaveBeenCalledWith(3000);

		const blank = stubTransport([
			{ status: 429, text: "", headers: { "retry-after": "   " } },
			ok({ id: "c1" }),
		]);
		const sleepBlank = vi.fn(async () => {});
		await new TrelloClient(CREDENTIALS, blank.transport, { maxRetries: 1, baseDelayMs: 50, sleep: sleepBlank }).getCard("c1");
		expect(sleepBlank).toHaveBeenCalledWith(50);
	});

	test("reports each retry through onRetry before sleeping", async () => {
		const { transport } = stubTransport([{ status: 429, text: "" }, ok({ id: "c1" })]);
		const order: string[] = [];
		const sleep = vi.fn(async () => {
			order.push("sleep");
		});
		const onRetry = vi.fn(() => {
			order.push("onRetry");
		});
		const api = new TrelloClient(CREDENTIALS, transport, {
			maxRetries: 1,
			baseDelayMs: 10,
			sleep,
			onRetry,
		});
		await api.getCard("c1");
		expect(onRetry).toHaveBeenCalledWith({ attempt: 2, maxAttempts: 2, delayMs: 10, status: 429 });
		expect(order).toEqual(["onRetry", "sleep"]);
	});
});

describe("TrelloClient cancellation and timeout", () => {
	/** A transport that never resolves on its own — it only settles when its signal fires, exactly like a real fetch/requestUrl racing an abort. */
	function hangingTransport() {
		let calls = 0;
		const transport = (_req: HttpRequest, signal?: AbortSignal): Promise<HttpResponse> => {
			calls++;
			return new Promise<HttpResponse>((_resolve, reject) => {
				signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
			});
		};
		return { transport, callCount: () => calls };
	}

	test("an AbortSignal cancellation interrupts send() without consuming retry budget", async () => {
		const { transport, callCount } = hangingTransport();
		const sleep = vi.fn(async () => {});
		const api = new TrelloClient(CREDENTIALS, transport, { maxRetries: 3, baseDelayMs: 10, sleep });
		const controller = new AbortController();

		const promise = api.getCard("c1", controller.signal);
		controller.abort();

		await expect(promise).rejects.toBeInstanceOf(TrelloError);
		expect(callCount()).toBe(1);
		expect(sleep).not.toHaveBeenCalled();
	});

	test("a transport that never resolves throws a timeout error after requestTimeoutMs, retryable exactly like a 5xx", async () => {
		let calls = 0;
		const transport = (_req: HttpRequest, signal?: AbortSignal): Promise<HttpResponse> => {
			calls++;
			if (calls < 2) {
				return new Promise<HttpResponse>((_resolve, reject) => {
					signal?.addEventListener("abort", () => reject(new Error("timed out")), { once: true });
				});
			}
			return Promise.resolve(ok({ id: "c1" }));
		};
		const sleep = vi.fn(async () => {});
		const api = new TrelloClient(CREDENTIALS, transport, {
			maxRetries: 2,
			baseDelayMs: 10,
			sleep,
			requestTimeoutMs: 20,
		});

		await expect(api.getCard("c1")).resolves.toMatchObject({ id: "c1" });
		expect(calls).toBe(2);
		expect(sleep).toHaveBeenCalledTimes(1);
	});

	test("requestTimeoutMs: 0 disables per-attempt timeout instead of aborting immediately", async () => {
		let receivedSignal: AbortSignal | undefined;
		const transport = async (_req: HttpRequest, signal?: AbortSignal): Promise<HttpResponse> => {
			receivedSignal = signal;
			return ok({ id: "c1" });
		};
		const api = new TrelloClient(CREDENTIALS, transport, { maxRetries: 0, requestTimeoutMs: 0 });
		await expect(api.getCard("c1")).resolves.toMatchObject({ id: "c1" });
		expect(receivedSignal).toBeUndefined();
	});
});

describe("TrelloClient secret leaks", () => {
	test("keeps the credentials out of an error thrown by the transport itself", async () => {
		const leaking = async (request: { url: string }) => {
			throw new Error(`network failure calling ${request.url}`);
		};
		const api = new TrelloClient(CREDENTIALS, leaking as never, { maxRetries: 0 });

		const error = (await api.getCard("c1").catch((e: unknown) => e)) as Error;

		expect(error.message).not.toContain("TOKEN456");
		expect(error.message).not.toContain("KEY123");
		expect(error.message).toContain("«masked»");
	});
});

describe("TrelloClient — configurable retry statuses and page size", () => {
	test("retries only the configured statuses", async () => {
		const { transport, calls } = stubTransport([{ status: 418, text: "teapot" }, ok({ id: "c1" })]);
		const api = new TrelloClient(CREDENTIALS, transport, { maxRetries: 2, sleep: async () => {}, retryableStatusCodes: [418] });
		await api.getCard("c1");
		expect(calls).toHaveLength(2);

		const second = stubTransport([{ status: 503, text: "x" }, ok({ id: "c1" })]);
		const strict = new TrelloClient(CREDENTIALS, second.transport, { maxRetries: 2, sleep: async () => {}, retryableStatusCodes: [418] });
		await expect(strict.getCard("c1")).rejects.toBeInstanceOf(TrelloError);
		expect(second.calls).toHaveLength(1);
	});

	test("getActions asks for the configured page size", async () => {
		const { transport, calls } = stubTransport([ok([])]);
		await new TrelloClient(CREDENTIALS, transport, { actionsPageLimit: 250 }).getActions("b1");
		expect(calls[0]?.url).toContain("limit=250");
	});

	test("getActions paginates via before=<lastId> until a short page arrives or maxPages is reached", async () => {
		const page1 = [
			{ id: "a3", type: "updateCard", date: "2026-10-03T00:00:00Z", data: {} },
			{ id: "a2", type: "updateCard", date: "2026-10-02T00:00:00Z", data: {} },
		];
		const page2 = [
			{ id: "a2", type: "updateCard", date: "2026-10-02T00:00:00Z", data: {} },
			{ id: "a1", type: "deleteCard", date: "2026-10-01T00:00:00Z", data: {} },
		];
		const page3 = [{ id: "a0", type: "createCard", date: "2026-09-30T00:00:00Z", data: {} }];
		const { transport, calls } = stubTransport([ok(page1), ok(page2), ok(page3)]);

		const actions = await new TrelloClient(CREDENTIALS, transport, {
			actionsPageLimit: 2,
			actionsMaxPages: 5,
		}).getActions("b1", { since: "since-id" });

		expect(calls).toHaveLength(3);
		expect(new URL(calls[0]!.url).searchParams.get("before")).toBeNull();
		expect(new URL(calls[1]!.url).searchParams.get("before")).toBe("a2");
		expect(new URL(calls[2]!.url).searchParams.get("before")).toBe("a1");
		expect(new URL(calls[2]!.url).searchParams.get("since")).toBe("since-id");
		// Deduplicated and ordered newest-first
		expect(actions.map((a) => a.id)).toEqual(["a3", "a2", "a1", "a0"]);
	});

	test("getActions respects actionsMaxPages cap and avoids infinite loops on repeated cursors", async () => {
		const repeated = [
			{ id: "a2", type: "updateCard", date: "2026-10-02T00:00:00Z", data: {} },
			{ id: "a1", type: "updateCard", date: "2026-10-01T00:00:00Z", data: {} },
		];
		const { transport, calls } = stubTransport([ok(repeated), ok(repeated), ok(repeated)]);
		const actions = await new TrelloClient(CREDENTIALS, transport, {
			actionsPageLimit: 2,
			actionsMaxPages: 2,
		}).getActions("b1");

		expect(calls).toHaveLength(2);
		expect(actions.map((a) => a.id)).toEqual(["a2", "a1"]);
	});
});

describe("TrelloClient — card view endpoints", () => {
	const lastCall = (calls: HttpRequest[]) => calls[calls.length - 1];

	test("getCardView fetches everything the card view needs in one request", async () => {
		const { transport, calls } = stubTransport([ok({ id: "c1", name: "A", actions: [] })]);
		await new TrelloClient(CREDENTIALS, transport).getCardView("c1", 20);
		expect(calls).toHaveLength(1);
		const url = new URL(calls[0]?.url ?? "");
		const expected: [string, string][] = [["list", "true"], ["members", "true"], ["checklists", "all"], ["attachments", "true"], ["customFieldItems", "true"], ["actions", "commentCard"], ["actions_limit", "20"]];
		for (const [k, v] of expected) expect(url.searchParams.get(k), k).toBe(v);
	});

	test("getCardView asks for no comments at all when the limit is 0", async () => {
		const { transport, calls } = stubTransport([ok({ id: "c1" })]);
		await new TrelloClient(CREDENTIALS, transport).getCardView("c1", 0);
		expect(new URL(calls[0]?.url ?? "").searchParams.has("actions")).toBe(false);
	});

	test("updateCard sends the extended fields", async () => {
		const { transport, calls } = stubTransport([ok({})]);
		await new TrelloClient(CREDENTIALS, transport).updateCard("c1", { idList: "l2", pos: "top", idMembers: ["m1", "m2"], dueComplete: true });
		const body = new URLSearchParams(calls[0]?.body);
		expect([body.get("idList"), body.get("pos"), body.get("idMembers"), body.get("dueComplete")]).toEqual(["l2", "top", "m1,m2", "true"]);
		expect(calls[0]?.method).toBe("PUT");
	});

	test("comments: add posts, update puts on the action", async () => {
		const { transport, calls } = stubTransport([ok({ id: "a1", date: "d", idMemberCreator: "m", data: { text: "hi" } }), ok({})]);
		const api = new TrelloClient(CREDENTIALS, transport);
		expect((await api.addComment("c1", "hi")).id).toBe("a1");
		expect(calls[0]?.url).toContain("/cards/c1/actions/comments");
		expect(new URLSearchParams(calls[0]?.body).get("text")).toBe("hi");
		await api.updateComment("c1", "a1", "edited");
		expect(lastCall(calls)?.url).toContain("/cards/c1/actions/a1/comments");
		expect(lastCall(calls)?.method).toBe("PUT");
	});

	test("checklist items: add and rename", async () => {
		const { transport, calls } = stubTransport([ok({}), ok({})]);
		const api = new TrelloClient(CREDENTIALS, transport);
		await api.addCheckItem("cl1", "Step");
		expect(calls[0]?.url).toContain("/checklists/cl1/checkItems");
		expect(calls[0]?.method).toBe("POST");
		await api.renameCheckItem("c1", "i1", "New");
		expect(lastCall(calls)?.url).toContain("/cards/c1/checkItem/i1");
		expect(new URLSearchParams(lastCall(calls)?.body).get("name")).toBe("New");
	});

	test("custom field item: JSON body, wrapped value, list choice, and clearing", async () => {
		const { transport, calls } = stubTransport([ok({}), ok({}), ok({})]);
		const api = new TrelloClient(CREDENTIALS, transport);
		await api.setCustomFieldItem("c1", "f1", { text: "x" });
		expect(calls[0]?.contentType).toBe("application/json");
		expect(calls[0]?.url).toContain("/cards/c1/customField/f1/item");
		expect(JSON.parse(calls[0]?.body ?? "")).toEqual({ value: { text: "x" } });
		await api.setCustomFieldItem("c1", "f1", { idValue: "o1" });
		expect(JSON.parse(calls[1]?.body ?? "")).toEqual({ idValue: "o1" });
		await api.setCustomFieldItem("c1", "f1", null);
		expect(JSON.parse(calls[2]?.body ?? "")).toEqual({ value: "", idValue: "" });
	});

	test("link attachment and getMe", async () => {
		const { transport, calls } = stubTransport([ok({}), ok({ id: "me", fullName: "Me", username: "me" })]);
		const api = new TrelloClient(CREDENTIALS, transport);
		await api.addUrlAttachment("c1", "https://x.test", "X");
		expect(calls[0]?.url).toContain("/cards/c1/attachments");
		expect(new URLSearchParams(calls[0]?.body).get("url")).toBe("https://x.test");
		expect((await api.getMe()).id).toBe("me");
	});
});
