import { describe, expect, test } from "vitest";
import { computeSideBySideDiff } from "../src/core/lineDiff";

describe("computeSideBySideDiff", () => {
	test("reports identical multi-line texts with zero changes", () => {
		const diff = computeSideBySideDiff("line 1\nline 2\nline 3", "line 1\r\nline 2\r\nline 3");
		expect(diff.stats).toEqual({ added: 0, removed: 0, changed: 0, unchanged: 3 });
		expect(diff.truncated).toBe(false);
		expect(diff.rows.every((r) => r.kind === "same")).toBe(true);
	});

	test("detects modified, note-only (removed), and card-only (added) lines cleanly", () => {
		const left = "keep\nold line\nnote only\nend";
		const right = "keep\nnew line\nend\ncard only";
		const diff = computeSideBySideDiff(left, right);

		expect(diff.stats.unchanged).toBe(2);
		expect(diff.stats.changed).toBe(1);
		expect(diff.stats.removed).toBe(1);
		expect(diff.stats.added).toBe(1);

		const changed = diff.rows.find((r) => r.kind === "changed");
		expect(changed).toMatchObject({ leftLine: 2, rightLine: 2, leftText: "old line", rightText: "new line" });

		const removed = diff.rows.find((r) => r.kind === "removed");
		expect(removed).toMatchObject({ leftLine: 3, rightLine: null, leftText: "note only", rightText: "" });

		const added = diff.rows.find((r) => r.kind === "added");
		expect(added).toMatchObject({ leftLine: null, rightLine: 4, leftText: "", rightText: "card only" });
	});

	test("handles empty texts on one or both sides", () => {
		expect(computeSideBySideDiff("", "").rows).toEqual([]);
		const onlyRight = computeSideBySideDiff("", "hello\nworld");
		expect(onlyRight.stats).toEqual({ added: 2, removed: 0, changed: 0, unchanged: 0 });
		const onlyLeft = computeSideBySideDiff("hello", "");
		expect(onlyLeft.stats).toEqual({ added: 0, removed: 1, changed: 0, unchanged: 0 });
	});

	test("falls back cleanly without stalling when matrix exceeds maxMatrixCells", () => {
		const left = Array.from({ length: 10 }, (_, i) => `L${i}`).join("\n");
		const right = Array.from({ length: 10 }, (_, i) => `R${i}`).join("\n");
		const diff = computeSideBySideDiff(left, right, 25);
		expect(diff.truncated).toBe(true);
		expect(diff.stats.changed).toBe(10);
	});
});
