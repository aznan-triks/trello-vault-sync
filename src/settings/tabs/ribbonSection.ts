import { Setting } from "obsidian";
import { ALL_SECTIONS, COMMANDS } from "../../commands/registry";
import type { SettingsTabHost } from "../host";

export function renderRibbonSection(host: SettingsTabHost, root: HTMLElement): void {
	new Setting(root).setName("Ribbon icons").setHeading();
	new Setting(root).setDesc(
		"Choose which commands get a button in Obsidian's left ribbon, and optionally customize their colors individually.",
	);

	host.track(
		new Setting(root)
			.setName("Sidebar conflict indicator")
			.setDesc(
				"Show a badge in the sidebar with the unresolved-conflict count from the last sync run. Resets when Obsidian reloads.",
			)
			.addToggle((toggle) =>
				toggle.setValue(host.plugin.settings.showConflictIndicator).onChange((value) => {
					host.plugin.settings.showConflictIndicator = value;
					void host.save();
				}),
			),
		"showConflictIndicator",
	);

	for (const section of ALL_SECTIONS) {
		const sectionCommands = COMMANDS.filter((c) => c.section === section);
		if (sectionCommands.length === 0) continue;

		new Setting(root).setName(section).setHeading();

		for (const command of sectionCommands) {
			const currentColor = host.plugin.settings.ribbonIconColors[command.id] || "";
			const setting = new Setting(root).setName(command.name);
			setting.setDesc(currentColor ? `Custom color: ${currentColor}` : "Default theme color");

			let resetBtn: { setDisabled: (d: boolean) => void; setTooltip: (t: string) => void } | null = null;
			let colorPicker: { setValue: (v: string) => void } | null = null;

			setting.addColorPicker((picker) => {
				colorPicker = picker;
				if (currentColor) {
					picker.setValue(currentColor);
				}
				picker.onChange((val) => {
					host.plugin.settings.ribbonIconColors[command.id] = val;
					setting.setDesc(`Custom color: ${val}`);
					resetBtn?.setDisabled(false);
					resetBtn?.setTooltip(`Reset color (${val}) to default`);
					void host.save();
				});
			});

			setting.addExtraButton((btn) => {
				btn
					.setIcon("rotate-ccw")
					.setTooltip(currentColor ? `Reset color (${currentColor}) to default` : "Reset to default color")
					.setDisabled(!currentColor)
					.onClick(() => {
						if (host.plugin.settings.ribbonIconColors[command.id]) {
							delete host.plugin.settings.ribbonIconColors[command.id];
							colorPicker?.setValue("#000000");
							setting.setDesc("Default theme color");
							btn.setDisabled(true);
							btn.setTooltip("Reset to default color");
							void host.save();
						}
					});
				resetBtn = btn;
			});

			setting.addToggle((toggle) =>
				toggle
					.setValue(host.plugin.settings.ribbonCommandIds.includes(command.id))
					.onChange((value) => {
						const ids = host.plugin.settings.ribbonCommandIds;
						host.plugin.settings.ribbonCommandIds = value
							? [...ids, command.id]
							: ids.filter((id) => id !== command.id);
						void host.save();
					}),
			);
		}
	}
}
