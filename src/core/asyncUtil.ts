/**
 * Every Nth call yields one tick to the event loop. A tight synchronous loop
 * over thousands of notes otherwise never lets the UI thread repaint until it
 * is done — this is a scheduling detail, not a user-facing threshold, so it
 * is a plain constant rather than a settings entry.
 */

/**
 * Schedules a callback on the real `window` when running inside Obsidian (so pop-out
 * windows keep their own timers), falling back to Node's timer during offline Vitest
 * runs (`core/` and `trello/` must stay importable outside Obsidian).
 */
export function scheduleTimeout(callback: () => void, ms: number): void {
	if (typeof window !== "undefined") {
		window.setTimeout(callback, ms);
	} else {
		const { setTimeout: nodeSetTimeout } = globalThis;
		nodeSetTimeout(callback, ms);
	}
}

export const DEFAULT_YIELD_EVERY = 200;
let yieldEvery = DEFAULT_YIELD_EVERY;
/** Sets how often `yieldPeriodically` yields (setting `yieldEveryNotes`); read on every call, so it applies at once. */
export function configureYieldEvery(everyN: number): void {
	yieldEvery = Math.max(1, Math.floor(everyN));
}

export async function yieldPeriodically(index: number, everyN = yieldEvery): Promise<void> {
	if (index > 0 && index % everyN === 0) {
		await new Promise<void>((resolve) => scheduleTimeout(resolve, 0));
	}
}
