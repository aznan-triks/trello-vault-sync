import { Setting } from "obsidian";
import type { SettingsTabHost } from "../host";
import { AUTO_SYNC_NOTE_CHANGE_DELAY_FLOOR, safeNonNegativeNumber } from "../types";

export function renderAutomationTab(host: SettingsTabHost, root: HTMLElement): void {
	new Setting(root).setName("Auto-sync").setHeading();
	root.createEl("p", {
		cls: "setting-item-description",
		text: "Runs a sync on its own instead of only when you click a command — pick what starts it (any combination) and what it runs (any combination) below.",
	});

	host.track(
		new Setting(root)
			.setName("Enable auto-sync")
			.setDesc(
				"⚠️ Runs a sync without you clicking anything. Off by default. Respects Dry run, Create missing " +
					"notes, Delete phantom notes and Excluded folders exactly like a manual sync would.",
			)
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.autoSyncEnabled).onChange((value) => {
					host.plugin.settings.autoSyncEnabled = value;
					void host.save();
					host.display();
				}),
			),
		"autoSyncEnabled",
	);

	const holder = host.group(root, host.plugin.settings.autoSyncEnabled);
	host.track(
		new Setting(holder)
			.setName("Trigger — on a timer")
			.setDesc("Checks periodically (interval below) whether it's time to sync.")
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.autoSyncOnInterval).onChange((value) => {
					host.plugin.settings.autoSyncOnInterval = value;
					void host.save();
				}),
			),
		"autoSyncOnInterval",
	);

	host.track(
		new Setting(holder)
			.setName("Trigger — when Obsidian regains focus")
			.setDesc("Syncs when you switch back to the Obsidian window (still subject to the minimum gap below).")
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.autoSyncOnFocus).onChange((value) => {
					host.plugin.settings.autoSyncOnFocus = value;
					void host.save();
				}),
			),
		"autoSyncOnFocus",
	);

	host.track(
		new Setting(holder)
			.setName("Trigger — at startup")
			.setDesc("Syncs once, shortly after Obsidian finishes loading this vault.")
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.autoSyncOnStartup).onChange((value) => {
					host.plugin.settings.autoSyncOnStartup = value;
					void host.save();
				}),
			),
		"autoSyncOnStartup",
	);

	host.track(
		new Setting(holder)
			.setName("Trigger — after I edit a linked note")
			.setDesc(
				"Syncs just that note once you stop typing for the delay below. Only notes linked to a card, " +
					"inside the sync scope. Off by default.",
			)
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.autoSyncOnNoteChange).onChange((value) => {
					host.plugin.settings.autoSyncOnNoteChange = value;
					void host.save();
				}),
			),
		"autoSyncOnNoteChange",
	);

	host.track(
		new Setting(holder)
			.setName("Delay after the last edit (seconds)")
			.setDesc(`Quiet time before an edited note is synced. Minimum ${AUTO_SYNC_NOTE_CHANGE_DELAY_FLOOR}.`)
			.addText((text) =>
				text.setValue(String(host.plugin.settings.autoSyncNoteChangeDelaySeconds)).onChange((value) => {
					const parsed = Number.parseInt(value, 10);
					if (!Number.isFinite(parsed)) return;
					host.plugin.settings.autoSyncNoteChangeDelaySeconds = Math.max(AUTO_SYNC_NOTE_CHANGE_DELAY_FLOOR, parsed);
					void host.save();
				}),
			),
		"autoSyncNoteChangeDelaySeconds",
	);

	host.track(
		new Setting(holder)
			.setName("Interval (minutes)")
			.setDesc(
				'Minimum wait before "On a timer" syncs again, counted from the last successful sync — manual ' +
					"syncs included, and remembered across restarts (it checks every 30 seconds, but " +
					"only actually syncs once this many minutes have passed). Minimum 0. 0 " +
					"removes this wait — every 30-second check can sync, still subject to the minimum gap below.",
			)
			.addText((text) =>
				text.setValue(String(host.plugin.settings.autoSyncIntervalMinutes)).onChange((value) => {
					const parsed = Number.parseInt(value, 10);
					host.plugin.settings.autoSyncIntervalMinutes = safeNonNegativeNumber(parsed, 0);
					void host.save();
				}),
			),
		"autoSyncIntervalMinutes",
	);

	host.track(
		new Setting(holder)
			.setName("Scope — every mapped folder")
			.setDesc('Runs "Sync every folder with its list" — the only scope that can create a missing note.')
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.autoSyncScopeMappings).onChange((value) => {
					host.plugin.settings.autoSyncScopeMappings = value;
					void host.save();
				}),
			),
		"autoSyncScopeMappings",
	);

	host.track(
		new Setting(holder)
			.setName("Scope — the whole vault")
			.setDesc('Runs "Sync all linked notes" — every note already linked to a card, anywhere in scope.')
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.autoSyncScopeVault).onChange((value) => {
					host.plugin.settings.autoSyncScopeVault = value;
					void host.save();
				}),
			),
		"autoSyncScopeVault",
	);

	host.track(
		new Setting(holder)
			.setName("Minimum gap between auto-syncs (seconds)")
			.setDesc(
				"However it was triggered, an auto-sync never starts less than this long after the previous " +
					"one. Range 0-3600 (1h). 0 removes this floor — a focus/startup trigger can fire " +
					"right after the previous run.",
			)
			.addText((text) =>
				text.setValue(String(host.plugin.settings.autoSyncMinIdleSeconds)).onChange((value) => {
					const parsed = Number.parseInt(value, 10);
					host.plugin.settings.autoSyncMinIdleSeconds = safeNonNegativeNumber(parsed, 0);
					void host.save();
				}),
			),
		"autoSyncMinIdleSeconds",
	);

	host.track(
		new Setting(holder)
			.setName("Only when Obsidian is visible")
			.setDesc("Skip timer-triggered auto-syncs while the Obsidian window is minimized or hidden. Off by default.")
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.autoSyncOnlyWhenVisible).onChange((value) => {
					host.plugin.settings.autoSyncOnlyWhenVisible = value;
					void host.save();
				}),
			),
		"autoSyncOnlyWhenVisible",
	);

	host.track(
		new Setting(holder)
			.setName("Show the progress panel for auto-syncs")
			.setDesc(
				"Off (default): automatic syncs run quietly — no panel, no success notice; errors still show a " +
					"notice and everything lands in the journal. On: same panel and notice as a manual sync.",
			)
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.autoSyncShowPanel).onChange((value) => {
					host.plugin.settings.autoSyncShowPanel = value;
					void host.save();
				}),
			),
		"autoSyncShowPanel",
	);

	host.track(
		new Setting(holder)
			.setName("Pause after failed runs in a row")
			.setDesc(
				"Auto-sync pauses itself after this many consecutive failures (a notice says so), instead of " +
					"failing on every trigger. A successful manual sync or switching auto-sync off and on resumes it. " +
					"Minimum 0. 0 never pauses. " +
					"Being offline is skipped, not counted as a failure.",
			)
			.addText((text) =>
				text.setValue(String(host.plugin.settings.autoSyncPauseAfterFailures)).onChange((value) => {
					const parsed = Number.parseInt(value, 10);
					if (!Number.isFinite(parsed)) return;
					host.plugin.settings.autoSyncPauseAfterFailures = Math.max(0, parsed);
					void host.save();
				}),
			),
		"autoSyncPauseAfterFailures",
	);
	host.groupHint(root, holder);
}
