import { Modal, Notice, Setting, type App } from "obsidian";
import { parseSettingsImport, serializeSettingsExport } from "../core/settingsTransfer";
import { normalizeSettings, type TrelloVaultSyncSettings } from "../settings/types";

export type SettingsTransferMode = "export" | "import";

/**
 * Modal for backing up or restoring plugin settings as JSON.
 * Exports strip Trello credentials by default; imports preserve current credentials
 * whenever the pasted/loaded JSON omits or blanks them.
 */
export class SettingsTransferModal extends Modal {
	private includeCredentials = false;
	private statusEl: HTMLElement | null = null;
	private textAreaEl: HTMLTextAreaElement | null = null;

	constructor(
		app: App,
		private readonly mode: SettingsTransferMode,
		private readonly currentSettings: TrelloVaultSyncSettings,
		private readonly onImportApplied?: (next: TrelloVaultSyncSettings) => Promise<void>,
	) {
		super(app);
	}

	override onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("tvs-transfer-modal");
		if (this.mode === "export") {
			this.renderExport(contentEl);
		} else {
			this.renderImport(contentEl);
		}
	}

	private buildExportText(): string {
		return serializeSettingsExport(this.currentSettings, {
			includeCredentials: this.includeCredentials,
			exportedAt: new Date().toISOString(),
		});
	}

	private renderExport(root: HTMLElement): void {
		root.createEl("h3", { text: "Export settings (JSON)" });
		root.createEl("p", {
			cls: "tvs-transfer-modal__hint",
			text: "Back up your mappings, sync rules, and preferences. Your API key and token are omitted by default so the JSON is safe to store or share.",
		});

		new Setting(root)
			.setName("Include API key and token")
			.setDesc("Off by default — leave off unless moving to a private backup only you can read.")
			.addToggle((toggle) =>
				toggle.setValue(this.includeCredentials).onChange((value) => {
					this.includeCredentials = value;
					if (this.textAreaEl) this.textAreaEl.value = this.buildExportText();
				}),
			);

		this.textAreaEl = root.createEl("textarea", {
			cls: "tvs-transfer-modal__textarea",
			attr: { rows: "12", readonly: "true", spellcheck: "false" },
		});
		this.textAreaEl.value = this.buildExportText();

		const actions = root.createDiv({ cls: "tvs-confirm__actions" });
		const copyBtn = actions.createEl("button", { cls: "mod-cta", text: "Copy JSON" });
		copyBtn.addEventListener("click", () => {
			const payload = this.textAreaEl?.value ?? this.buildExportText();
			void navigator.clipboard?.writeText(payload).then(
				() => new Notice("Settings JSON copied to clipboard."),
				() => new Notice("Could not access clipboard — copy manually from the text box."),
			);
		});

		const downloadBtn = actions.createEl("button", { text: "Download .json" });
		downloadBtn.addEventListener("click", () => {
			const payload = this.textAreaEl?.value ?? this.buildExportText();
			const blob = new Blob([payload], { type: "application/json" });
			const url = URL.createObjectURL(blob);
			const link = document.createElement("a");
			link.href = url;
			link.download = `trello-vault-sync-settings-${new Date().toISOString().slice(0, 10)}.json`;
			link.click();
			URL.revokeObjectURL(url);
		});

		const closeBtn = actions.createEl("button", { text: "Close" });
		closeBtn.addEventListener("click", () => this.close());
		copyBtn.focus();
	}

	private renderImport(root: HTMLElement): void {
		root.createEl("h3", { text: "Import settings (JSON)" });
		root.createEl("p", {
			cls: "tvs-transfer-modal__hint",
			text: "Paste an exported JSON backup or load a .json file. If the backup has no API key or token, your current Trello credentials are kept.",
		});

		const fileRow = root.createDiv({ cls: "tvs-transfer-modal__file-row" });
		const fileInput = fileRow.createEl("input", {
			cls: "is-hidden",
			attr: { type: "file", accept: ".json,application/json" },
		});
		const loadFileBtn = fileRow.createEl("button", { text: "Load from .json file" });
		loadFileBtn.addEventListener("click", () => fileInput.click());
		fileInput.addEventListener("change", () => {
			const file = fileInput.files?.[0];
			if (!file) return;
			void file.text().then((content) => {
				if (this.textAreaEl) this.textAreaEl.value = content;
				this.setStatus("", false);
			});
		});

		this.textAreaEl = root.createEl("textarea", {
			cls: "tvs-transfer-modal__textarea",
			attr: { rows: "12", placeholder: '{\n  "schemaVersion": 1,\n  "settings": { ... }\n}', spellcheck: "false" },
		});
		this.statusEl = root.createDiv({ cls: "tvs-transfer-modal__status is-hidden" });

		const actions = root.createDiv({ cls: "tvs-confirm__actions" });
		const importBtn = actions.createEl("button", { cls: "mod-warning", text: "Import settings" });
		importBtn.addEventListener("click", () => {
			const raw = this.textAreaEl?.value ?? "";
			const parsed = parseSettingsImport(raw, this.currentSettings, normalizeSettings);
			if (!parsed.ok) {
				this.setStatus(parsed.error, true);
				return;
			}
			importBtn.disabled = true;
			void (async () => {
				await this.onImportApplied?.(parsed.settings);
				const credNote = parsed.preservedCredentials ? " Current credentials kept." : "";
				new Notice(`Imported ${parsed.keysApplied} setting field(s).${credNote}`);
				this.close();
			})();
		});

		const cancelBtn = actions.createEl("button", { text: "Cancel" });
		cancelBtn.addEventListener("click", () => this.close());
		cancelBtn.focus();
	}

	private setStatus(text: string, isError: boolean): void {
		if (!this.statusEl) return;
		if (!text) {
			this.statusEl.addClass("is-hidden");
			this.statusEl.setText("");
			return;
		}
		this.statusEl.removeClass("is-hidden");
		this.statusEl.toggleClass("is-error", isError);
		this.statusEl.setText(text);
	}

	override onClose(): void {
		this.statusEl = null;
		this.textAreaEl = null;
		this.contentEl.empty();
	}
}
