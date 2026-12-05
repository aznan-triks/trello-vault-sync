import type { App, Setting } from "obsidian";
import type TrelloVaultSyncPlugin from "../main";
import type { AlignCategory } from "../core/staleProperties";
import type { IdName } from "../ui/TrelloPickerSuggest";

/**
 * Shared contract exposed by `TrelloVaultSyncSettingsTab` to modular tab renderers
 * under `src/settings/tabs/`. Keeps each tab file focused on its own settings without
 * duplicating persistence, tracking, or dependent-group helpers.
 */
export interface SettingsTabHost {
	readonly app: App;
	readonly plugin: TrelloVaultSyncPlugin;
	readonly listNames: Map<string, string>;
	save(): Promise<void>;
	display(): void;
	track(setting: Setting, path: string): Setting;
	group(root: HTMLElement, on: boolean): HTMLElement;
	groupHint(root: HTMLElement, holder: HTMLElement): void;
	toggleField(root: HTMLElement, name: string, desc: string, get: () => boolean, set: (value: boolean) => void): Setting;
	numberField(
		root: HTMLElement,
		name: string,
		desc: string,
		get: () => number,
		set: (value: number) => void,
		min: number,
		max?: number,
	): Setting;
	textField(
		root: HTMLElement,
		name: string,
		desc: string,
		get: () => string,
		set: (value: string) => void,
		placeholder?: string,
	): Setting;
	folderCandidates(): string[];
	renderCleanupHelper(root: HTMLElement, category: AlignCategory): void;
	applyPickedList(mapping: { listId: string }, list: IdName): void;
}
