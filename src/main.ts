import {
	App,
	ButtonComponent,
	Modal,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	TFile,
	TFolder,
	moment,
	normalizePath,
	ItemView,
	WorkspaceLeaf,
} from "obsidian";

// ─── Settings ────────────────────────────────────────────────────────────────

interface ZettelkastenSettings {
	fleetingFolder: string;
	literatureFolder: string;
	permanentFolder: string;
	idFormat: string;
	autoOpenNote: boolean;
	inboxTag: string;
}

type FolderSetting = "fleetingFolder" | "literatureFolder" | "permanentFolder";

const DEFAULT_SETTINGS: ZettelkastenSettings = {
	fleetingFolder: "Zettelkasten/Fleeting",
	literatureFolder: "Zettelkasten/Literature",
	permanentFolder: "Zettelkasten/Permanent",
	idFormat: "YYYYMMDDHHmm",
	autoOpenNote: true,
	inboxTag: "inbox",
};

// ─── Names & Paths ────────────────────────────────────────────────────────────

/** Characters Obsidian rejects outright in a file name. */
const PATH_SEPARATORS = /[\\/:]/g;
/** Legal in a file name, but they break wikilinks pointing at the note. */
const WIKILINK_UNSAFE = /[#^|[\]]/g;
/** Reserved on Windows, plus control characters. */
const RESERVED_CHARS = /[*?"<>]/g;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

/** Leaves room for the ID prefix, the ".md" suffix and a collision counter. */
const MAX_TITLE_LENGTH = 180;

/**
 * Turn arbitrary user input into something Obsidian will accept as a file name.
 * Returns "" when nothing usable is left — callers must treat that as invalid.
 */
function sanitizeTitle(raw: string): string {
	const clean = raw
		.replace(PATH_SEPARATORS, "-")
		.replace(WIKILINK_UNSAFE, "")
		.replace(RESERVED_CHARS, "")
		.replace(CONTROL_CHARS, "")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, MAX_TITLE_LENGTH)
		// A leading or trailing dot makes the file hidden or confuses the extension.
		.replace(/^\.+/, "")
		.replace(/\.+$/, "")
		.trim();
	// Input made only of separators would collapse to a name like "---": reject it
	// rather than create a note nobody can identify.
	return /[^\s.-]/.test(clean) ? clean : "";
}

/** Human-readable note about what sanitizing did, or null if it changed nothing. */
function titleHint(raw: string): { text: string; isError: boolean } | null {
	if (!raw.trim()) return null;
	const clean = sanitizeTitle(raw);
	if (!clean) {
		return { text: "This title contains no characters usable in a file name.", isError: true };
	}
	if (clean !== raw.trim()) {
		return { text: `Will be saved as: ${clean}`, isError: false };
	}
	return null;
}

/** Sanitize each segment of a folder setting, keeping "/" as the separator. */
function sanitizeFolderPath(raw: string): string {
	const segments = raw
		.replace(/\\/g, "/")
		.split("/")
		.map((segment) => sanitizeTitle(segment))
		.filter((segment) => segment.length > 0);
	return segments.join("/");
}

/** Escape a value for use inside a double-quoted YAML scalar. */
function yamlQuote(value: string): string {
	return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Reduce user input to something valid as a YAML list entry and an Obsidian tag. */
function sanitizeTag(raw: string): string {
	return raw
		.trim()
		.replace(/^#+/, "")
		.replace(/\s+/g, "-")
		.replace(/[^\p{L}\p{N}_/-]/gu, "")
		.replace(/^[/-]+/, "")
		.replace(/[/-]+$/, "");
}

/**
 * Live validation for a modal's title field: gates the submit button and shows
 * the file name the note will actually get.
 */
class TitleField {
	private raw = "";
	private submitBtn: ButtonComponent | null = null;

	constructor(private readonly hintEl: HTMLElement) {
		hintEl.addClass("zk-validation");
	}

	/** Sanitized title, or "" when the input is unusable. */
	get value(): string {
		return sanitizeTitle(this.raw);
	}

	get isValid(): boolean {
		return this.value.length > 0;
	}

	setRaw(raw: string) {
		this.raw = raw;
		this.refresh();
	}

	bindSubmit(btn: ButtonComponent) {
		this.submitBtn = btn;
		this.refresh();
	}

	/** Notice text explaining why submission was refused. */
	invalidReason(): string {
		return this.raw.trim()
			? "The title contains no characters usable in a file name."
			: "A title is required.";
	}

	private refresh() {
		const hint = titleHint(this.raw);
		this.hintEl.setText(hint ? hint.text : "");
		this.hintEl.toggleClass("zk-validation-error", hint?.isError === true);
		this.submitBtn?.setDisabled(!this.isValid);
	}
}

// ─── Inbox View ───────────────────────────────────────────────────────────────

const INBOX_VIEW_TYPE = "zettelkasten-inbox";

class InboxView extends ItemView {
	plugin: ZettelkastenPlugin;

	constructor(leaf: WorkspaceLeaf, plugin: ZettelkastenPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return INBOX_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "Zettelkasten Inbox";
	}

	getIcon(): string {
		return "inbox";
	}

	async onOpen() {
		await this.render();
	}

	async render() {
		const container = this.containerEl.children[1];
		container.empty();
		container.addClass("zettelkasten-inbox");

		const header = container.createEl("div", { cls: "zk-inbox-header" });
		header.createEl("h2", { text: "Inbox" });
		const refreshBtn = header.createEl("button", { text: "↻ Refresh", cls: "zk-btn-secondary" });
		refreshBtn.addEventListener("click", () => this.render());

		const fleetingFolder = this.plugin.folderPath("fleetingFolder");
		const fleetingFiles = this.plugin.app.vault.getMarkdownFiles().filter((f) =>
			f.path.startsWith(fleetingFolder + "/")
		);

		if (fleetingFiles.length === 0) {
			container.createEl("p", { text: "Inbox is empty — no fleeting notes to process.", cls: "zk-empty" });
			return;
		}

		const count = container.createEl("p", {
			text: `${fleetingFiles.length} note${fleetingFiles.length !== 1 ? "s" : ""} to process`,
			cls: "zk-count",
		});

		const list = container.createEl("div", { cls: "zk-inbox-list" });

		for (const file of fleetingFiles.sort((a, b) => b.stat.mtime - a.stat.mtime)) {
			const item = list.createEl("div", { cls: "zk-inbox-item" });

			const info = item.createEl("div", { cls: "zk-inbox-item-info" });
			const title = info.createEl("span", { text: file.basename, cls: "zk-inbox-title" });
			title.addEventListener("click", () => {
				this.plugin.app.workspace.openLinkText(file.path, "", false);
			});
			info.createEl("span", {
				text: moment(file.stat.mtime).fromNow(),
				cls: "zk-inbox-date",
			});

			const actions = item.createEl("div", { cls: "zk-inbox-actions" });

			const promoteBtn = actions.createEl("button", { text: "→ Permanent", cls: "zk-btn-primary" });
			promoteBtn.addEventListener("click", async () => {
				await this.plugin.promoteFleetingToPermanent(file);
				await this.render();
			});

			const litBtn = actions.createEl("button", { text: "→ Literature", cls: "zk-btn-secondary" });
			litBtn.addEventListener("click", async () => {
				await this.plugin.promoteFleetingToLiterature(file);
				await this.render();
			});
		}
	}
}

// ─── Modals ───────────────────────────────────────────────────────────────────

class FleetingNoteModal extends Modal {
	plugin: ZettelkastenPlugin;
	onSubmit: (title: string, content: string) => void;

	constructor(app: App, plugin: ZettelkastenPlugin, onSubmit: (title: string, content: string) => void) {
		super(app);
		this.plugin = plugin;
		this.onSubmit = onSubmit;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.addClass("zk-modal");
		contentEl.createEl("h2", { text: "New Fleeting Note" });
		contentEl.createEl("p", { text: "Capture a quick thought — refine it later.", cls: "zk-modal-hint" });

		let content = "";

		const titleSetting = new Setting(contentEl).setName("Title");
		const titleField = new TitleField(titleSetting.descEl.createEl("div"));
		titleSetting.addText((text) => {
			text.setPlaceholder("What's the idea?").onChange((v) => titleField.setRaw(v));
			text.inputEl.focus();
		});

		new Setting(contentEl).setName("Note").addTextArea((area) => {
			area.setPlaceholder("Expand the thought...").onChange((v) => (content = v));
			area.inputEl.rows = 5;
			area.inputEl.addClass("zk-textarea");
		});

		new Setting(contentEl).addButton((btn) => {
			btn
				.setButtonText("Capture")
				.setCta()
				.onClick(() => {
					if (!titleField.isValid) {
						new Notice(titleField.invalidReason());
						return;
					}
					this.onSubmit(titleField.value, content.trim());
					this.close();
				});
			titleField.bindSubmit(btn);
		});
	}

	onClose() {
		this.contentEl.empty();
	}
}

class LiteratureNoteModal extends Modal {
	plugin: ZettelkastenPlugin;
	onSubmit: (data: LiteratureNoteData) => void;

	constructor(app: App, plugin: ZettelkastenPlugin, onSubmit: (data: LiteratureNoteData) => void) {
		super(app);
		this.plugin = plugin;
		this.onSubmit = onSubmit;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.addClass("zk-modal");
		contentEl.createEl("h2", { text: "New Literature Note" });
		contentEl.createEl("p", { text: "Summarise a source in your own words.", cls: "zk-modal-hint" });

		const data: LiteratureNoteData = { title: "", author: "", source: "", year: "", summary: "", quotes: "" };

		const titleSetting = new Setting(contentEl).setName("Title / Topic");
		const titleField = new TitleField(titleSetting.descEl.createEl("div"));
		titleSetting.addText((t) => {
			t.setPlaceholder("e.g. How to Take Smart Notes").onChange((v) => titleField.setRaw(v));
			t.inputEl.focus();
		});
		new Setting(contentEl).setName("Author").addText((t) => t.setPlaceholder("e.g. Sönke Ahrens").onChange((v) => (data.author = v)));
		new Setting(contentEl).setName("Source URL or reference").addText((t) => t.setPlaceholder("URL, ISBN, or citation").onChange((v) => (data.source = v)));
		new Setting(contentEl).setName("Year").addText((t) => t.setPlaceholder("e.g. 2017").onChange((v) => (data.year = v)));
		new Setting(contentEl).setName("Summary (your words)").addTextArea((a) => {
			a.setPlaceholder("What's the key idea?").onChange((v) => (data.summary = v));
			a.inputEl.rows = 4;
			a.inputEl.addClass("zk-textarea");
		});
		new Setting(contentEl).setName("Quotes (optional)").addTextArea((a) => {
			a.setPlaceholder("Notable direct quotes...").onChange((v) => (data.quotes = v));
			a.inputEl.rows = 3;
			a.inputEl.addClass("zk-textarea");
		});

		new Setting(contentEl).addButton((btn) => {
			btn
				.setButtonText("Create Literature Note")
				.setCta()
				.onClick(() => {
					if (!titleField.isValid) {
						new Notice(titleField.invalidReason());
						return;
					}
					data.title = titleField.value;
					this.onSubmit(data);
					this.close();
				});
			titleField.bindSubmit(btn);
		});
	}

	onClose() {
		this.contentEl.empty();
	}
}

class PermanentNoteModal extends Modal {
	plugin: ZettelkastenPlugin;
	onSubmit: (data: PermanentNoteData) => void;

	constructor(app: App, plugin: ZettelkastenPlugin, onSubmit: (data: PermanentNoteData) => void) {
		super(app);
		this.plugin = plugin;
		this.onSubmit = onSubmit;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.addClass("zk-modal");
		contentEl.createEl("h2", { text: "New Permanent Note" });
		contentEl.createEl("p", { text: "One atomic idea, stated clearly.", cls: "zk-modal-hint" });

		const data: PermanentNoteData = { title: "", idea: "", tags: "", links: "" };

		const titleSetting = new Setting(contentEl).setName("Title (the idea in a phrase)");
		const titleField = new TitleField(titleSetting.descEl.createEl("div"));
		titleSetting.addText((t) => {
			t.setPlaceholder("e.g. Writing to think clarifies reasoning").onChange((v) => titleField.setRaw(v));
			t.inputEl.focus();
		});
		new Setting(contentEl).setName("The idea (full sentence)").addTextArea((a) => {
			a.setPlaceholder("State the idea completely in your own words. One idea only.").onChange((v) => (data.idea = v));
			a.inputEl.rows = 4;
			a.inputEl.addClass("zk-textarea");
		});
		new Setting(contentEl).setName("Tags").addText((t) => t.setPlaceholder("e.g. writing, cognition, learning").onChange((v) => (data.tags = v)));
		new Setting(contentEl).setName("Related notes (links)").addText((t) => t.setPlaceholder("e.g. [[202405241030]], [[Writing clears thinking]]").onChange((v) => (data.links = v)));

		new Setting(contentEl).addButton((btn) => {
			btn
				.setButtonText("Create Permanent Note")
				.setCta()
				.onClick(() => {
					if (!titleField.isValid) {
						new Notice(titleField.invalidReason());
						return;
					}
					data.title = titleField.value;
					this.onSubmit(data);
					this.close();
				});
			titleField.bindSubmit(btn);
		});
	}

	onClose() {
		this.contentEl.empty();
	}
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface LiteratureNoteData {
	title: string;
	author: string;
	source: string;
	year: string;
	summary: string;
	quotes: string;
}

interface PermanentNoteData {
	title: string;
	idea: string;
	tags: string;
	links: string;
}

// ─── Plugin ───────────────────────────────────────────────────────────────────

export default class ZettelkastenPlugin extends Plugin {
	settings: ZettelkastenSettings;

	async onload() {
		await this.loadSettings();

		this.registerView(INBOX_VIEW_TYPE, (leaf) => new InboxView(leaf, this));

		this.addCommand({
			id: "new-fleeting-note",
			name: "New fleeting note",
			callback: () => this.openFleetingNoteModal(),
		});

		this.addCommand({
			id: "new-literature-note",
			name: "New literature note",
			callback: () => this.openLiteratureNoteModal(),
		});

		this.addCommand({
			id: "new-permanent-note",
			name: "New permanent note",
			callback: () => this.openPermanentNoteModal(),
		});

		this.addCommand({
			id: "open-inbox",
			name: "Open inbox",
			callback: () => this.openInboxView(),
		});

		this.addRibbonIcon("inbox", "Zettelkasten Inbox", () => this.openInboxView());

		this.addSettingTab(new ZettelkastenSettingTab(this.app, this));
	}

	onunload() {
		this.app.workspace.detachLeavesOfType(INBOX_VIEW_TYPE);
	}

	// ─── Note Creation ──────────────────────────────────────────────────────

	openFleetingNoteModal() {
		new FleetingNoteModal(this.app, this, async (title, content) => {
			await this.createFleetingNote(title, content);
		}).open();
	}

	openLiteratureNoteModal() {
		new LiteratureNoteModal(this.app, this, async (data) => {
			await this.createLiteratureNote(data);
		}).open();
	}

	openPermanentNoteModal() {
		new PermanentNoteModal(this.app, this, async (data) => {
			await this.createPermanentNote(data);
		}).open();
	}

	/**
	 * Zettel ID for a new note. The configured format is user input, so strip
	 * anything that would be illegal once the ID becomes part of a file name.
	 */
	zettelId(): string {
		// An empty format makes moment fall back to a full ISO timestamp, which is a
		// poor file name prefix — treat a blank setting as "use the default format".
		const format = this.settings.idFormat.trim() || DEFAULT_SETTINGS.idFormat;
		// A format made only of separators would leave no ID at all after sanitizing.
		return sanitizeTitle(moment().format(format)) || moment().format(DEFAULT_SETTINGS.idFormat);
	}

	/** Resolve a folder setting to a usable vault path, falling back to the default. */
	folderPath(setting: FolderSetting): string {
		return sanitizeFolderPath(this.settings[setting]) || DEFAULT_SETTINGS[setting];
	}

	async ensureFolder(path: string) {
		const normalized = normalizePath(path);
		const existing = this.app.vault.getAbstractFileByPath(normalized);
		if (existing instanceof TFolder) return;
		if (existing) {
			throw new Error(`"${normalized}" already exists as a file, so it cannot be used as a folder.`);
		}
		try {
			await this.app.vault.createFolder(normalized);
		} catch (err) {
			// Another call may have created it in the meantime; anything else is real.
			if (!this.app.vault.getAbstractFileByPath(normalized)) throw err;
		}
	}

	/** Path in `folder` for `basename`, with a numeric suffix if the name is taken. */
	uniquePath(folder: string, basename: string): string {
		const base = normalizePath(`${folder}/${basename}`);
		let candidate = `${base}.md`;
		let counter = 2;
		while (this.app.vault.getAbstractFileByPath(candidate)) {
			candidate = `${base} (${counter++}).md`;
		}
		return candidate;
	}

	/** Create a note, reporting failures as a Notice instead of an unhandled rejection. */
	private async writeNote(folder: string, basename: string, body: string, label: string): Promise<TFile | null> {
		try {
			await this.ensureFolder(folder);
			const file = await this.app.vault.create(this.uniquePath(folder, basename), body);
			if (this.settings.autoOpenNote) await this.app.workspace.openLinkText(file.path, "", false);
			new Notice(`${label} created: ${file.basename}`);
			return file;
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			new Notice(`Could not create ${label.toLowerCase()}: ${message}`, 8000);
			console.error(`Zettelkasten: failed to create note in "${folder}"`, err);
			return null;
		}
	}

	async createFleetingNote(title: string, content: string): Promise<TFile | null> {
		const cleanTitle = sanitizeTitle(title);
		if (!cleanTitle) {
			new Notice("Cannot create note: the title contains no usable characters.");
			return null;
		}
		const id = this.zettelId();
		const body = `---
id: ${id}
title: ${yamlQuote(cleanTitle)}
type: fleeting
created: ${moment().format("YYYY-MM-DD HH:mm")}
tags:
  - ${sanitizeTag(this.settings.inboxTag) || DEFAULT_SETTINGS.inboxTag}
---

${content}
`;
		return this.writeNote(this.folderPath("fleetingFolder"), `${id} ${cleanTitle}`, body, "Fleeting note");
	}

	async createLiteratureNote(data: LiteratureNoteData): Promise<TFile | null> {
		const cleanTitle = sanitizeTitle(data.title);
		if (!cleanTitle) {
			new Notice("Cannot create note: the title contains no usable characters.");
			return null;
		}
		const id = this.zettelId();
		const quotesSection = data.quotes.trim()
			? `\n## Quotes\n\n${data.quotes
					.split("\n")
					.filter((l) => l.trim())
					.map((l) => `> ${l}`)
					.join("\n\n")}\n`
			: "";
		const body = `---
id: ${id}
title: ${yamlQuote(cleanTitle)}
type: literature
author: ${yamlQuote(data.author)}
source: ${yamlQuote(data.source)}
year: ${yamlQuote(data.year)}
created: ${moment().format("YYYY-MM-DD HH:mm")}
tags:
  - literature
---

## Summary

${data.summary}
${quotesSection}
## My Notes

_What does this mean for my thinking?_

`;
		return this.writeNote(this.folderPath("literatureFolder"), `${id} ${cleanTitle}`, body, "Literature note");
	}

	async createPermanentNote(data: PermanentNoteData): Promise<TFile | null> {
		const cleanTitle = sanitizeTitle(data.title);
		if (!cleanTitle) {
			new Notice("Cannot create note: the title contains no usable characters.");
			return null;
		}
		const id = this.zettelId();
		const tags = data.tags
			.split(",")
			.map((t) => sanitizeTag(t))
			.filter((t) => t.length > 0)
			.map((t) => `  - ${t}`)
			.join("\n");
		const links = data.links.trim() ? `\n## Links\n\n${data.links}\n` : "";
		const body = `---
id: ${id}
title: ${yamlQuote(cleanTitle)}
type: permanent
created: ${moment().format("YYYY-MM-DD HH:mm")}
tags:
${tags || "  - permanent"}
---

## The Idea

${data.idea}
${links}
## Context & Evidence

_Where does this idea come from? What supports it?_

## Implications

_What does this change or open up?_
`;
		return this.writeNote(this.folderPath("permanentFolder"), `${id} ${cleanTitle}`, body, "Permanent note");
	}

	// ─── Promotion ──────────────────────────────────────────────────────────

	async promoteFleetingToPermanent(file: TFile) {
		const content = await this.app.vault.read(file);
		const titleMatch = file.basename.match(/^\d+ (.+)$/);
		const title = titleMatch ? titleMatch[1] : file.basename;

		const bodyLines = content.split("\n");
		const bodyStart = bodyLines.findIndex((l, i) => i > 0 && l === "---") + 1;
		const noteBody = bodyLines.slice(bodyStart).join("\n").trim();

		const data: PermanentNoteData = {
			title,
			idea: noteBody,
			tags: "permanent",
			links: `[[${file.basename}]]`,
		};

		const created = await this.createPermanentNote(data);
		if (created) new Notice(`Promoted "${title}" to permanent note.`);
	}

	async promoteFleetingToLiterature(file: TFile) {
		const titleMatch = file.basename.match(/^\d+ (.+)$/);
		const title = titleMatch ? titleMatch[1] : file.basename;
		const content = await this.app.vault.read(file);
		const bodyLines = content.split("\n");
		const bodyStart = bodyLines.findIndex((l, i) => i > 0 && l === "---") + 1;
		const noteBody = bodyLines.slice(bodyStart).join("\n").trim();

		const data: LiteratureNoteData = {
			title,
			author: "",
			source: "",
			year: "",
			summary: noteBody,
			quotes: "",
		};

		const created = await this.createLiteratureNote(data);
		if (created) new Notice(`Promoted "${title}" to literature note.`);
	}

	// ─── Inbox View ─────────────────────────────────────────────────────────

	async openInboxView() {
		const existing = this.app.workspace.getLeavesOfType(INBOX_VIEW_TYPE);
		if (existing.length) {
			this.app.workspace.revealLeaf(existing[0]);
			(existing[0].view as InboxView).render();
			return;
		}
		const leaf = this.app.workspace.getRightLeaf(false);
		if (leaf) {
			await leaf.setViewState({ type: INBOX_VIEW_TYPE, active: true });
			this.app.workspace.revealLeaf(leaf);
		}
	}

	// ─── Settings ───────────────────────────────────────────────────────────

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

// ─── Settings Tab ─────────────────────────────────────────────────────────────

class ZettelkastenSettingTab extends PluginSettingTab {
	plugin: ZettelkastenPlugin;

	constructor(app: App, plugin: ZettelkastenPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display() {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.createEl("h2", { text: "Zettelkasten Core" });

		this.addFolderSetting("Fleeting notes folder", "Where quick captures land.", "fleetingFolder");
		this.addFolderSetting("Literature notes folder", "Where source summaries live.", "literatureFolder");
		this.addFolderSetting("Permanent notes folder", "Where atomic ideas live.", "permanentFolder");

		const idSetting = new Setting(containerEl)
			.setName("Zettel ID format")
			.setDesc("Moment.js format for auto-generated IDs. Default: YYYYMMDDHHmm");
		const idHint = idSetting.descEl.createEl("div", { cls: "zk-validation" });
		const showIdHint = (raw: string) => {
			const id = sanitizeTitle(moment().format(raw.trim() || DEFAULT_SETTINGS.idFormat));
			if (!id) {
				idHint.setText(`This format yields no usable ID — ${DEFAULT_SETTINGS.idFormat} will be used instead.`);
				idHint.addClass("zk-validation-error");
				return;
			}
			idHint.removeClass("zk-validation-error");
			idHint.setText(`Current ID would be: ${id}`);
		};
		idSetting.addText((t) =>
			t
				.setPlaceholder("YYYYMMDDHHmm")
				.setValue(this.plugin.settings.idFormat)
				.onChange(async (v) => {
					this.plugin.settings.idFormat = v;
					showIdHint(v);
					await this.plugin.saveSettings();
				})
		);
		showIdHint(this.plugin.settings.idFormat);

		new Setting(containerEl)
			.setName("Auto-open new notes")
			.setDesc("Open the note immediately after creating it.")
			.addToggle((t) =>
				t.setValue(this.plugin.settings.autoOpenNote).onChange(async (v) => {
					this.plugin.settings.autoOpenNote = v;
					await this.plugin.saveSettings();
				})
			);

		const tagSetting = new Setting(containerEl)
			.setName("Inbox tag")
			.setDesc("Tag applied to fleeting notes (marks them as unprocessed).");
		const tagHint = tagSetting.descEl.createEl("div", { cls: "zk-validation" });
		const showTagHint = (raw: string) => {
			const tag = sanitizeTag(raw);
			if (!tag) {
				tagHint.setText(`Not a usable tag — "${DEFAULT_SETTINGS.inboxTag}" will be used instead.`);
				tagHint.addClass("zk-validation-error");
				return;
			}
			tagHint.removeClass("zk-validation-error");
			tagHint.setText(tag === raw.trim() ? "" : `Will be written as: ${tag}`);
		};
		tagSetting.addText((t) =>
			t
				.setPlaceholder("inbox")
				.setValue(this.plugin.settings.inboxTag)
				.onChange(async (v) => {
					this.plugin.settings.inboxTag = v;
					showTagHint(v);
					await this.plugin.saveSettings();
				})
		);
		showTagHint(this.plugin.settings.inboxTag);
	}

	/** Folder setting with live feedback about the path that will actually be used. */
	private addFolderSetting(
		name: string,
		desc: string,
		key: FolderSetting
	) {
		const setting = new Setting(this.containerEl).setName(name).setDesc(desc);
		const hint = setting.descEl.createEl("div", { cls: "zk-validation" });

		const showHint = (raw: string) => {
			const resolved = sanitizeFolderPath(raw);
			if (!resolved) {
				hint.setText(`Not a usable folder path — notes will go to ${DEFAULT_SETTINGS[key]}`);
				hint.addClass("zk-validation-error");
				return;
			}
			hint.removeClass("zk-validation-error");
			hint.setText(resolved === raw.trim() ? "" : `Notes will go to: ${resolved}`);
		};

		setting.addText((t) =>
			t
				.setPlaceholder(DEFAULT_SETTINGS[key])
				.setValue(this.plugin.settings[key])
				.onChange(async (v) => {
					this.plugin.settings[key] = v;
					showHint(v);
					await this.plugin.saveSettings();
				})
		);
		showHint(this.plugin.settings[key]);
	}
}
