/**
 * Pure line-by-line diff engine for visual conflict inspection (no Obsidian imports).
 *
 * Uses longest common subsequence (LCS) on lines for normal notes, and falls back
 * cleanly to a simple line-index comparison when inputs exceed `maxMatrixCells` so
 * very large notes never stall the UI thread.
 */

export type DiffRowKind = "same" | "added" | "removed" | "changed";

export interface SideBySideRow {
	kind: DiffRowKind;
	leftLine: number | null;
	rightLine: number | null;
	leftText: string;
	rightText: string;
}

export interface LineDiffResult {
	rows: SideBySideRow[];
	stats: {
		added: number;
		removed: number;
		changed: number;
		unchanged: number;
	};
	truncated: boolean;
}

/** Upper bound on DP matrix cells (~250k = ~500x500 lines) to guarantee instant UI rendering. */
const DEFAULT_MAX_MATRIX_CELLS = 250_000;

function splitLines(text: string): string[] {
	if (text === "") return [];
	return text.replace(/\r\n/g, "\n").split("\n");
}

interface RawOp {
	kind: "same" | "removed" | "added";
	leftLine?: number;
	rightLine?: number;
	text: string;
}

function lcsOps(left: string[], right: string[]): RawOp[] {
	const m = left.length;
	const n = right.length;
	const stride = n + 1;
	const dp = new Uint32Array((m + 1) * stride);

	for (let i = m - 1; i >= 0; i--) {
		const rowOffset = i * stride;
		const nextRowOffset = (i + 1) * stride;
		const l = left[i];
		for (let j = n - 1; j >= 0; j--) {
			if (l === right[j]) {
				dp[rowOffset + j] = (dp[nextRowOffset + j + 1] ?? 0) + 1;
			} else {
				const down = dp[nextRowOffset + j] ?? 0;
				const rightVal = dp[rowOffset + j + 1] ?? 0;
				dp[rowOffset + j] = down >= rightVal ? down : rightVal;
			}
		}
	}

	const ops: RawOp[] = [];
	let i = 0;
	let j = 0;
	while (i < m && j < n) {
		if (left[i] === right[j]) {
			ops.push({ kind: "same", leftLine: i + 1, rightLine: j + 1, text: left[i] ?? "" });
			i++;
			j++;
		} else if ((dp[(i + 1) * stride + j] ?? 0) >= (dp[i * stride + j + 1] ?? 0)) {
			ops.push({ kind: "removed", leftLine: i + 1, text: left[i] ?? "" });
			i++;
		} else {
			ops.push({ kind: "added", rightLine: j + 1, text: right[j] ?? "" });
			j++;
		}
	}
	while (i < m) {
		ops.push({ kind: "removed", leftLine: i + 1, text: left[i] ?? "" });
		i++;
	}
	while (j < n) {
		ops.push({ kind: "added", rightLine: j + 1, text: right[j] ?? "" });
		j++;
	}
	return ops;
}

/** Pairs adjacent removed/added blocks into aligned side-by-side rows. */
function alignOps(ops: RawOp[]): SideBySideRow[] {
	const rows: SideBySideRow[] = [];
	let idx = 0;
	while (idx < ops.length) {
		const op = ops[idx];
		if (!op) break;
		if (op.kind === "same") {
			rows.push({
				kind: "same",
				leftLine: op.leftLine ?? null,
				rightLine: op.rightLine ?? null,
				leftText: op.text,
				rightText: op.text,
			});
			idx++;
			continue;
		}
		const removed: RawOp[] = [];
		const added: RawOp[] = [];
		while (idx < ops.length && ops[idx]?.kind !== "same") {
			const cur = ops[idx];
			if (cur?.kind === "removed") removed.push(cur);
			else if (cur?.kind === "added") added.push(cur);
			idx++;
		}
		const maxLen = Math.max(removed.length, added.length);
		for (let k = 0; k < maxLen; k++) {
			const rem = removed[k];
			const add = added[k];
			if (rem && add) {
				rows.push({
					kind: "changed",
					leftLine: rem.leftLine ?? null,
					rightLine: add.rightLine ?? null,
					leftText: rem.text,
					rightText: add.text,
				});
			} else if (rem) {
				rows.push({
					kind: "removed",
					leftLine: rem.leftLine ?? null,
					rightLine: null,
					leftText: rem.text,
					rightText: "",
				});
			} else if (add) {
				rows.push({
					kind: "added",
					leftLine: null,
					rightLine: add.rightLine ?? null,
					leftText: "",
					rightText: add.text,
				});
			}
		}
	}
	return rows;
}

/**
 * Computes a side-by-side line diff between `left` (local note) and `right` (Trello card).
 */
export function computeSideBySideDiff(
	leftText: string,
	rightText: string,
	maxMatrixCells = DEFAULT_MAX_MATRIX_CELLS,
): LineDiffResult {
	const left = splitLines(leftText);
	const right = splitLines(rightText);

	// Trim common prefix and suffix before allocating the DP matrix.
	let prefix = 0;
	while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) prefix++;

	let suffix = 0;
	while (
		suffix < left.length - prefix &&
		suffix < right.length - prefix &&
		left[left.length - 1 - suffix] === right[right.length - 1 - suffix]
	) {
		suffix++;
	}

	const midLeft = left.slice(prefix, left.length - suffix);
	const midRight = right.slice(prefix, right.length - suffix);

	const rows: SideBySideRow[] = [];
	for (let i = 0; i < prefix; i++) {
		rows.push({ kind: "same", leftLine: i + 1, rightLine: i + 1, leftText: left[i] ?? "", rightText: right[i] ?? "" });
	}

	let truncated = false;
	if (midLeft.length * midRight.length <= maxMatrixCells) {
		const midOps = lcsOps(midLeft, midRight).map((op) => ({
			...op,
			...(op.leftLine !== undefined ? { leftLine: op.leftLine + prefix } : {}),
			...(op.rightLine !== undefined ? { rightLine: op.rightLine + prefix } : {}),
		}));
		rows.push(...alignOps(midOps));
	} else {
		truncated = true;
		const maxMid = Math.max(midLeft.length, midRight.length);
		for (let k = 0; k < maxMid; k++) {
			const hasL = k < midLeft.length;
			const hasR = k < midRight.length;
			const l = hasL ? (midLeft[k] ?? "") : "";
			const r = hasR ? (midRight[k] ?? "") : "";
			const kind: DiffRowKind = hasL && hasR ? (l === r ? "same" : "changed") : hasL ? "removed" : "added";
			rows.push({
				kind,
				leftLine: hasL ? prefix + k + 1 : null,
				rightLine: hasR ? prefix + k + 1 : null,
				leftText: l,
				rightText: r,
			});
		}
	}

	const leftSuffixStart = left.length - suffix;
	const rightSuffixStart = right.length - suffix;
	for (let i = 0; i < suffix; i++) {
		rows.push({
			kind: "same",
			leftLine: leftSuffixStart + i + 1,
			rightLine: rightSuffixStart + i + 1,
			leftText: left[leftSuffixStart + i] ?? "",
			rightText: right[rightSuffixStart + i] ?? "",
		});
	}

	const stats = { added: 0, removed: 0, changed: 0, unchanged: 0 };
	for (const row of rows) {
		if (row.kind === "added") stats.added++;
		else if (row.kind === "removed") stats.removed++;
		else if (row.kind === "changed") stats.changed++;
		else stats.unchanged++;
	}

	return { rows, stats, truncated };
}
