import { Modal, Notice, Setting, type App } from "obsidian";
import type { CommandContext } from "../commands/context";
import { errorMessage } from "../core/errorMessage";
import { TRELLO_APP_KEY_URL, TRELLO_POWERUP_ADMIN_URL } from "../core/trelloAuth";
import { hasCredentials } from "../settings/types";
import type { TrelloBoard } from "../trello/client";

type WizardStep = 1 | 2 | 3;

/**
 * Guided 3-step first-run setup wizard:
 *   1. Connect Trello (API key + 1-click OAuth authorize or manual token paste)
 *   2. Pick your default Trello board & verify access
 *   3. Ready — jump straight into the sidebar, card view, or settings
 */
export class OnboardingModal extends Modal {
	private step: WizardStep = 1;
	private boards: TrelloBoard[] = [];
	private boardsLoaded = false;
	private loadingBoards = false;
	private statusMessage = "";
	private statusIsError = false;
	private tokenRevealed = false;

	constructor(
		app: App,
		private readonly ctx: CommandContext,
		private readonly onDismiss?: () => void,
	) {
		super(app);
	}

	override onOpen(): void {
		if (hasCredentials(this.ctx.settings) && !this.ctx.settings.boardId.trim()) {
			this.step = 2;
		}
		this.render();
		if (this.step === 2) void this.loadBoards();
	}

	/** Called by the plugin when the `obsidian://trello-vault-sync-auth` callback delivers a token. */
	onOAuthTokenReceived(): void {
		this.statusMessage = "Authorization token received from Trello.";
		this.statusIsError = false;
		if (hasCredentials(this.ctx.settings)) {
			this.step = 2;
			this.render();
			void this.loadBoards();
		} else {
			this.render();
		}
	}

	override onClose(): void {
		this.onDismiss?.();
		this.contentEl.empty();
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("tvs-onboarding");

		const header = contentEl.createDiv({ cls: "tvs-onboarding__header" });
		header.createEl("h2", { text: "Welcome to Trello Vault Sync" });
		const stepsBar = header.createDiv({ cls: "tvs-onboarding__steps" });
		const labels: Array<{ n: WizardStep; title: string }> = [
			{ n: 1, title: "1. Connect Trello" },
			{ n: 2, title: "2. Choose board" },
			{ n: 3, title: "3. Ready" },
		];
		for (const item of labels) {
			const pill = stepsBar.createSpan({
				cls: `tvs-onboarding__step ${this.step === item.n ? "is-active" : this.step > item.n ? "is-done" : ""}`,
				text: item.title,
			});
			pill.setAttribute("aria-current", this.step === item.n ? "step" : "false");
		}

		if (this.statusMessage) {
			contentEl.createDiv({
				cls: `tvs-onboarding__status ${this.statusIsError ? "is-error" : "is-ok"}`,
				text: this.statusMessage,
			});
		}

		const body = contentEl.createDiv({ cls: "tvs-onboarding__body" });
		if (this.step === 1) this.renderStep1(body);
		else if (this.step === 2) this.renderStep2(body);
		else this.renderStep3(body);
	}

	private renderStep1(root: HTMLElement): void {
		root.createEl("p", {
			cls: "tvs-onboarding__lead",
			text: "Link your Trello account in two quick steps: paste your API key, then authorize access with one click.",
		});

		const links = root.createDiv({ cls: "tvs-onboarding__help-links" });
		links.createEl("a", {
			text: "Get your Trello API key",
			href: TRELLO_APP_KEY_URL,
			attr: { target: "_blank", rel: "noopener" },
		});
		links.createSpan({ text: " · " });
		links.createEl("a", {
			text: "Trello Power-Up Admin",
			href: TRELLO_POWERUP_ADMIN_URL,
			attr: { target: "_blank", rel: "noopener" },
		});

		new Setting(root)
			.setName("1. Trello API key")
			.setDesc("Copy the personal API key from the link above.")
			.addText((text) =>
				text
					.setPlaceholder("Paste your 32-character API key")
					.setValue(this.ctx.settings.apiKey)
					.onChange((value) => {
						this.ctx.settings.apiKey = value.trim();
						void this.ctx.saveSettings();
					}),
			);

		const oauthHint = this.ctx.settings.oauthReturnUrl
			? "Opens Trello in your browser and automatically sends the token back to Obsidian."
			: "Opens Trello's authorization page in your browser. Click Allow, copy the token shown, and paste it below.";

		new Setting(root)
			.setName("2. Authorize with Trello (OAuth)")
			.setDesc(oauthHint)
			.addButton((button) =>
				button
					.setButtonText("Authorize in browser")
					.setCta()
					.onClick(() => {
						if (!this.ctx.settings.apiKey.trim()) {
							this.statusMessage = "Paste your Trello API key first.";
							this.statusIsError = true;
							this.render();
							return;
						}
						this.ctx.startTrelloOAuth?.();
					}),
			);

		const tokenSetting = new Setting(root)
			.setName("Trello token")
			.setDesc("Filled automatically when an OAuth return URL is set, or paste the token from Trello here.");
		tokenSetting.addText((text) => {
			text.inputEl.type = this.tokenRevealed ? "text" : "password";
			text
				.setPlaceholder("Paste your Trello token")
				.setValue(this.ctx.settings.token)
				.onChange((value) => {
					this.ctx.settings.token = value.trim();
					void this.ctx.saveSettings();
				});
		});
		tokenSetting.addExtraButton((button) =>
			button
				.setIcon(this.tokenRevealed ? "eye-off" : "eye")
				.setTooltip(this.tokenRevealed ? "Hide token" : "Show token")
				.onClick(() => {
					this.tokenRevealed = !this.tokenRevealed;
					this.render();
				}),
		);

		const configDir = this.app.vault.configDir;
		root.createDiv({
			cls: "tvs-onboarding__security-note",
			text: `Security note: your API key and token are stored locally in ${configDir}/plugins/trello-vault-sync/data.json. Avoid committing data.json to public Git repositories.`,
		});

		const actions = root.createDiv({ cls: "tvs-onboarding__actions" });
		actions.createEl("button", { text: "Skip for now" }).addEventListener("click", () => this.close());
		const nextBtn = actions.createEl("button", { cls: "mod-cta", text: "Test & choose board" });
		nextBtn.addEventListener("click", () => {
			if (!hasCredentials(this.ctx.settings)) {
				this.statusMessage = "Both API key and token are required before continuing.";
				this.statusIsError = true;
				this.render();
				return;
			}
			this.statusMessage = "";
			this.statusIsError = false;
			this.step = 2;
			this.render();
			void this.loadBoards();
		});
	}

	private async loadBoards(): Promise<void> {
		if (this.loadingBoards) return;
		this.loadingBoards = true;
		this.statusMessage = "Connecting to Trello and loading your boards...";
		this.statusIsError = false;
		this.render();
		try {
			this.boards = await this.ctx.client().getMyBoards();
			this.boardsLoaded = true;
			this.statusMessage = `Connected! Found ${this.boards.length} open board${this.boards.length === 1 ? "" : "s"}.`;
			this.statusIsError = false;
			if (!this.ctx.settings.boardId && this.boards.length === 1 && this.boards[0]) {
				this.ctx.settings.boardId = this.boards[0].id;
				await this.ctx.saveSettings();
			}
		} catch (error) {
			this.boardsLoaded = false;
			this.statusMessage = `Connection failed: ${errorMessage(error)}`;
			this.statusIsError = true;
			console.error("[trello-vault-sync]", error);
		} finally {
			this.loadingBoards = false;
			this.render();
		}
	}

	private renderStep2(root: HTMLElement): void {
		root.createEl("p", {
			cls: "tvs-onboarding__lead",
			text: "Pick the default Trello board for this vault. You can add additional boards and folder mappings later in settings.",
		});

		if (this.boardsLoaded && this.boards.length > 0) {
			new Setting(root)
				.setName("Default Trello board")
				.setDesc("Every command uses this board unless a folder mapping specifies another one.")
				.addDropdown((dropdown) => {
					dropdown.addOption("", "Select a board...");
					for (const board of this.boards) dropdown.addOption(board.id, board.name || board.id);
					dropdown.setValue(this.ctx.settings.boardId).onChange((value) => {
						this.ctx.settings.boardId = value;
						void this.ctx.saveSettings();
					});
				});
		} else {
			new Setting(root)
				.setName("Board id")
				.setDesc("Reload your boards once your credentials work, or paste a Trello board id manually.")
				.addText((text) =>
					text
						.setPlaceholder("idBoard")
						.setValue(this.ctx.settings.boardId)
						.onChange((value) => {
							this.ctx.settings.boardId = value.trim();
							void this.ctx.saveSettings();
						}),
				)
				.addButton((button) =>
					button.setButtonText("Retry").onClick(() => {
						void this.loadBoards();
					}),
				);
		}

		new Setting(root)
			.setName("Start in dry-run (simulation) mode")
			.setDesc("Recommended for your first test: previews every change without writing to notes or Trello.")
			.addToggle((toggle) =>
				toggle.setValue(this.ctx.settings.dryRun).onChange((value) => {
					this.ctx.settings.dryRun = value;
					void this.ctx.saveSettings();
				}),
			);

		const actions = root.createDiv({ cls: "tvs-onboarding__actions" });
		actions.createEl("button", { text: "Back" }).addEventListener("click", () => {
			this.step = 1;
			this.statusMessage = "";
			this.render();
		});
		const finishBtn = actions.createEl("button", { cls: "mod-cta", text: "Continue" });
		finishBtn.addEventListener("click", () => {
			if (!this.ctx.settings.boardId.trim()) {
				this.statusMessage = "Choose a Trello board to continue.";
				this.statusIsError = true;
				this.render();
				return;
			}
			this.statusMessage = "";
			this.statusIsError = false;
			this.step = 3;
			this.render();
		});
	}

	private renderStep3(root: HTMLElement): void {
		root.createEl("p", {
			cls: "tvs-onboarding__lead",
			text: "You are all set! Default sync settings work out of the box. Choose what to open next:",
		});

		const quickGrid = root.createDiv({ cls: "tvs-onboarding__quick-grid" });

		const openSidebar = quickGrid.createEl("button", { cls: "mod-cta", text: "Open Trello sidebar" });
		openSidebar.addEventListener("click", () => {
			this.close();
			void this.ctx.activateSidebarView();
		});

		const openCard = quickGrid.createEl("button", { text: "Open card view" });
		openCard.addEventListener("click", () => {
			this.close();
			void this.ctx.openCardView?.();
		});

		const openSettings = quickGrid.createEl("button", { text: "Configure folder mappings" });
		openSettings.addEventListener("click", () => {
			this.close();
			const app = this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } };
			app.setting?.open();
			app.setting?.openTabById("trello-vault-sync");
		});

		const actions = root.createDiv({ cls: "tvs-onboarding__actions" });
		actions.createEl("button", { text: "Done" }).addEventListener("click", () => {
			new Notice("Trello Vault Sync is ready.");
			this.close();
		});
	}
}
