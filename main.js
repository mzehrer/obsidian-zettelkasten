var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => ZettelkastenPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian = require("obsidian");
var DEFAULT_SETTINGS = {
  fleetingFolder: "Zettelkasten/Fleeting",
  literatureFolder: "Zettelkasten/Literature",
  permanentFolder: "Zettelkasten/Permanent",
  idFormat: "YYYYMMDDHHmm",
  autoOpenNote: true,
  inboxTag: "inbox"
};
var PATH_SEPARATORS = /[\\/:]/g;
var WIKILINK_UNSAFE = /[#^|[\]]/g;
var RESERVED_CHARS = /[*?"<>]/g;
var CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
var MAX_TITLE_LENGTH = 180;
function sanitizeTitle(raw) {
  const clean = raw.replace(PATH_SEPARATORS, "-").replace(WIKILINK_UNSAFE, "").replace(RESERVED_CHARS, "").replace(CONTROL_CHARS, "").replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_LENGTH).replace(/^\.+/, "").replace(/\.+$/, "").trim();
  return /[^\s.-]/.test(clean) ? clean : "";
}
function titleHint(raw) {
  if (!raw.trim())
    return null;
  const clean = sanitizeTitle(raw);
  if (!clean) {
    return { text: "This title contains no characters usable in a file name.", isError: true };
  }
  if (clean !== raw.trim()) {
    return { text: `Will be saved as: ${clean}`, isError: false };
  }
  return null;
}
function sanitizeFolderPath(raw) {
  const segments = raw.replace(/\\/g, "/").split("/").map((segment) => sanitizeTitle(segment)).filter((segment) => segment.length > 0);
  return segments.join("/");
}
function yamlQuote(value) {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}
function sanitizeTag(raw) {
  return raw.trim().replace(/^#+/, "").replace(/\s+/g, "-").replace(/[^\p{L}\p{N}_/-]/gu, "").replace(/^[/-]+/, "").replace(/[/-]+$/, "");
}
var TitleField = class {
  constructor(hintEl) {
    this.hintEl = hintEl;
    this.raw = "";
    this.submitBtn = null;
    hintEl.addClass("zk-validation");
  }
  /** Sanitized title, or "" when the input is unusable. */
  get value() {
    return sanitizeTitle(this.raw);
  }
  get isValid() {
    return this.value.length > 0;
  }
  setRaw(raw) {
    this.raw = raw;
    this.refresh();
  }
  bindSubmit(btn) {
    this.submitBtn = btn;
    this.refresh();
  }
  /** Notice text explaining why submission was refused. */
  invalidReason() {
    return this.raw.trim() ? "The title contains no characters usable in a file name." : "A title is required.";
  }
  refresh() {
    var _a;
    const hint = titleHint(this.raw);
    this.hintEl.setText(hint ? hint.text : "");
    this.hintEl.toggleClass("zk-validation-error", (hint == null ? void 0 : hint.isError) === true);
    (_a = this.submitBtn) == null ? void 0 : _a.setDisabled(!this.isValid);
  }
};
var INBOX_VIEW_TYPE = "zettelkasten-inbox";
var InboxView = class extends import_obsidian.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
  }
  getViewType() {
    return INBOX_VIEW_TYPE;
  }
  getDisplayText() {
    return "Zettelkasten Inbox";
  }
  getIcon() {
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
    const refreshBtn = header.createEl("button", { text: "\u21BB Refresh", cls: "zk-btn-secondary" });
    refreshBtn.addEventListener("click", () => this.render());
    const fleetingFolder = this.plugin.folderPath("fleetingFolder");
    const fleetingFiles = this.plugin.app.vault.getMarkdownFiles().filter(
      (f) => f.path.startsWith(fleetingFolder + "/")
    );
    if (fleetingFiles.length === 0) {
      container.createEl("p", { text: "Inbox is empty \u2014 no fleeting notes to process.", cls: "zk-empty" });
      return;
    }
    const count = container.createEl("p", {
      text: `${fleetingFiles.length} note${fleetingFiles.length !== 1 ? "s" : ""} to process`,
      cls: "zk-count"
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
        text: (0, import_obsidian.moment)(file.stat.mtime).fromNow(),
        cls: "zk-inbox-date"
      });
      const actions = item.createEl("div", { cls: "zk-inbox-actions" });
      const promoteBtn = actions.createEl("button", { text: "\u2192 Permanent", cls: "zk-btn-primary" });
      promoteBtn.addEventListener("click", async () => {
        await this.plugin.promoteFleetingToPermanent(file);
        await this.render();
      });
      const litBtn = actions.createEl("button", { text: "\u2192 Literature", cls: "zk-btn-secondary" });
      litBtn.addEventListener("click", async () => {
        await this.plugin.promoteFleetingToLiterature(file);
        await this.render();
      });
    }
  }
};
var FleetingNoteModal = class extends import_obsidian.Modal {
  constructor(app, plugin, onSubmit) {
    super(app);
    this.plugin = plugin;
    this.onSubmit = onSubmit;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass("zk-modal");
    contentEl.createEl("h2", { text: "New Fleeting Note" });
    contentEl.createEl("p", { text: "Capture a quick thought \u2014 refine it later.", cls: "zk-modal-hint" });
    let content = "";
    const titleSetting = new import_obsidian.Setting(contentEl).setName("Title");
    const titleField = new TitleField(titleSetting.descEl.createEl("div"));
    titleSetting.addText((text) => {
      text.setPlaceholder("What's the idea?").onChange((v) => titleField.setRaw(v));
      text.inputEl.focus();
    });
    new import_obsidian.Setting(contentEl).setName("Note").addTextArea((area) => {
      area.setPlaceholder("Expand the thought...").onChange((v) => content = v);
      area.inputEl.rows = 5;
      area.inputEl.addClass("zk-textarea");
    });
    new import_obsidian.Setting(contentEl).addButton((btn) => {
      btn.setButtonText("Capture").setCta().onClick(() => {
        if (!titleField.isValid) {
          new import_obsidian.Notice(titleField.invalidReason());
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
};
var LiteratureNoteModal = class extends import_obsidian.Modal {
  constructor(app, plugin, onSubmit) {
    super(app);
    this.plugin = plugin;
    this.onSubmit = onSubmit;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass("zk-modal");
    contentEl.createEl("h2", { text: "New Literature Note" });
    contentEl.createEl("p", { text: "Summarise a source in your own words.", cls: "zk-modal-hint" });
    const data = { title: "", author: "", source: "", year: "", summary: "", quotes: "" };
    const titleSetting = new import_obsidian.Setting(contentEl).setName("Title / Topic");
    const titleField = new TitleField(titleSetting.descEl.createEl("div"));
    titleSetting.addText((t) => {
      t.setPlaceholder("e.g. How to Take Smart Notes").onChange((v) => titleField.setRaw(v));
      t.inputEl.focus();
    });
    new import_obsidian.Setting(contentEl).setName("Author").addText((t) => t.setPlaceholder("e.g. S\xF6nke Ahrens").onChange((v) => data.author = v));
    new import_obsidian.Setting(contentEl).setName("Source URL or reference").addText((t) => t.setPlaceholder("URL, ISBN, or citation").onChange((v) => data.source = v));
    new import_obsidian.Setting(contentEl).setName("Year").addText((t) => t.setPlaceholder("e.g. 2017").onChange((v) => data.year = v));
    new import_obsidian.Setting(contentEl).setName("Summary (your words)").addTextArea((a) => {
      a.setPlaceholder("What's the key idea?").onChange((v) => data.summary = v);
      a.inputEl.rows = 4;
      a.inputEl.addClass("zk-textarea");
    });
    new import_obsidian.Setting(contentEl).setName("Quotes (optional)").addTextArea((a) => {
      a.setPlaceholder("Notable direct quotes...").onChange((v) => data.quotes = v);
      a.inputEl.rows = 3;
      a.inputEl.addClass("zk-textarea");
    });
    new import_obsidian.Setting(contentEl).addButton((btn) => {
      btn.setButtonText("Create Literature Note").setCta().onClick(() => {
        if (!titleField.isValid) {
          new import_obsidian.Notice(titleField.invalidReason());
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
};
var PermanentNoteModal = class extends import_obsidian.Modal {
  constructor(app, plugin, onSubmit) {
    super(app);
    this.plugin = plugin;
    this.onSubmit = onSubmit;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass("zk-modal");
    contentEl.createEl("h2", { text: "New Permanent Note" });
    contentEl.createEl("p", { text: "One atomic idea, stated clearly.", cls: "zk-modal-hint" });
    const data = { title: "", idea: "", tags: "", links: "" };
    const titleSetting = new import_obsidian.Setting(contentEl).setName("Title (the idea in a phrase)");
    const titleField = new TitleField(titleSetting.descEl.createEl("div"));
    titleSetting.addText((t) => {
      t.setPlaceholder("e.g. Writing to think clarifies reasoning").onChange((v) => titleField.setRaw(v));
      t.inputEl.focus();
    });
    new import_obsidian.Setting(contentEl).setName("The idea (full sentence)").addTextArea((a) => {
      a.setPlaceholder("State the idea completely in your own words. One idea only.").onChange((v) => data.idea = v);
      a.inputEl.rows = 4;
      a.inputEl.addClass("zk-textarea");
    });
    new import_obsidian.Setting(contentEl).setName("Tags").addText((t) => t.setPlaceholder("e.g. writing, cognition, learning").onChange((v) => data.tags = v));
    new import_obsidian.Setting(contentEl).setName("Related notes (links)").addText((t) => t.setPlaceholder("e.g. [[202405241030]], [[Writing clears thinking]]").onChange((v) => data.links = v));
    new import_obsidian.Setting(contentEl).addButton((btn) => {
      btn.setButtonText("Create Permanent Note").setCta().onClick(() => {
        if (!titleField.isValid) {
          new import_obsidian.Notice(titleField.invalidReason());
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
};
var ZettelkastenPlugin = class extends import_obsidian.Plugin {
  async onload() {
    await this.loadSettings();
    this.registerView(INBOX_VIEW_TYPE, (leaf) => new InboxView(leaf, this));
    this.addCommand({
      id: "new-fleeting-note",
      name: "New fleeting note",
      callback: () => this.openFleetingNoteModal()
    });
    this.addCommand({
      id: "new-literature-note",
      name: "New literature note",
      callback: () => this.openLiteratureNoteModal()
    });
    this.addCommand({
      id: "new-permanent-note",
      name: "New permanent note",
      callback: () => this.openPermanentNoteModal()
    });
    this.addCommand({
      id: "open-inbox",
      name: "Open inbox",
      callback: () => this.openInboxView()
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
  zettelId() {
    const format = this.settings.idFormat.trim() || DEFAULT_SETTINGS.idFormat;
    return sanitizeTitle((0, import_obsidian.moment)().format(format)) || (0, import_obsidian.moment)().format(DEFAULT_SETTINGS.idFormat);
  }
  /** Resolve a folder setting to a usable vault path, falling back to the default. */
  folderPath(setting) {
    return sanitizeFolderPath(this.settings[setting]) || DEFAULT_SETTINGS[setting];
  }
  async ensureFolder(path) {
    const normalized = (0, import_obsidian.normalizePath)(path);
    const existing = this.app.vault.getAbstractFileByPath(normalized);
    if (existing instanceof import_obsidian.TFolder)
      return;
    if (existing) {
      throw new Error(`"${normalized}" already exists as a file, so it cannot be used as a folder.`);
    }
    try {
      await this.app.vault.createFolder(normalized);
    } catch (err) {
      if (!this.app.vault.getAbstractFileByPath(normalized))
        throw err;
    }
  }
  /** Path in `folder` for `basename`, with a numeric suffix if the name is taken. */
  uniquePath(folder, basename) {
    const base = (0, import_obsidian.normalizePath)(`${folder}/${basename}`);
    let candidate = `${base}.md`;
    let counter = 2;
    while (this.app.vault.getAbstractFileByPath(candidate)) {
      candidate = `${base} (${counter++}).md`;
    }
    return candidate;
  }
  /** Create a note, reporting failures as a Notice instead of an unhandled rejection. */
  async writeNote(folder, basename, body, label) {
    try {
      await this.ensureFolder(folder);
      const file = await this.app.vault.create(this.uniquePath(folder, basename), body);
      if (this.settings.autoOpenNote)
        await this.app.workspace.openLinkText(file.path, "", false);
      new import_obsidian.Notice(`${label} created: ${file.basename}`);
      return file;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      new import_obsidian.Notice(`Could not create ${label.toLowerCase()}: ${message}`, 8e3);
      console.error(`Zettelkasten: failed to create note in "${folder}"`, err);
      return null;
    }
  }
  async createFleetingNote(title, content) {
    const cleanTitle = sanitizeTitle(title);
    if (!cleanTitle) {
      new import_obsidian.Notice("Cannot create note: the title contains no usable characters.");
      return null;
    }
    const id = this.zettelId();
    const body = `---
id: ${id}
title: ${yamlQuote(cleanTitle)}
type: fleeting
created: ${(0, import_obsidian.moment)().format("YYYY-MM-DD HH:mm")}
tags:
  - ${sanitizeTag(this.settings.inboxTag) || DEFAULT_SETTINGS.inboxTag}
---

${content}
`;
    return this.writeNote(this.folderPath("fleetingFolder"), `${id} ${cleanTitle}`, body, "Fleeting note");
  }
  async createLiteratureNote(data) {
    const cleanTitle = sanitizeTitle(data.title);
    if (!cleanTitle) {
      new import_obsidian.Notice("Cannot create note: the title contains no usable characters.");
      return null;
    }
    const id = this.zettelId();
    const quotesSection = data.quotes.trim() ? `
## Quotes

${data.quotes.split("\n").filter((l) => l.trim()).map((l) => `> ${l}`).join("\n\n")}
` : "";
    const body = `---
id: ${id}
title: ${yamlQuote(cleanTitle)}
type: literature
author: ${yamlQuote(data.author)}
source: ${yamlQuote(data.source)}
year: ${yamlQuote(data.year)}
created: ${(0, import_obsidian.moment)().format("YYYY-MM-DD HH:mm")}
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
  async createPermanentNote(data) {
    const cleanTitle = sanitizeTitle(data.title);
    if (!cleanTitle) {
      new import_obsidian.Notice("Cannot create note: the title contains no usable characters.");
      return null;
    }
    const id = this.zettelId();
    const tags = data.tags.split(",").map((t) => sanitizeTag(t)).filter((t) => t.length > 0).map((t) => `  - ${t}`).join("\n");
    const links = data.links.trim() ? `
## Links

${data.links}
` : "";
    const body = `---
id: ${id}
title: ${yamlQuote(cleanTitle)}
type: permanent
created: ${(0, import_obsidian.moment)().format("YYYY-MM-DD HH:mm")}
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
  async promoteFleetingToPermanent(file) {
    const content = await this.app.vault.read(file);
    const titleMatch = file.basename.match(/^\d+ (.+)$/);
    const title = titleMatch ? titleMatch[1] : file.basename;
    const bodyLines = content.split("\n");
    const bodyStart = bodyLines.findIndex((l, i) => i > 0 && l === "---") + 1;
    const noteBody = bodyLines.slice(bodyStart).join("\n").trim();
    const data = {
      title,
      idea: noteBody,
      tags: "permanent",
      links: `[[${file.basename}]]`
    };
    const created = await this.createPermanentNote(data);
    if (created)
      new import_obsidian.Notice(`Promoted "${title}" to permanent note.`);
  }
  async promoteFleetingToLiterature(file) {
    const titleMatch = file.basename.match(/^\d+ (.+)$/);
    const title = titleMatch ? titleMatch[1] : file.basename;
    const content = await this.app.vault.read(file);
    const bodyLines = content.split("\n");
    const bodyStart = bodyLines.findIndex((l, i) => i > 0 && l === "---") + 1;
    const noteBody = bodyLines.slice(bodyStart).join("\n").trim();
    const data = {
      title,
      author: "",
      source: "",
      year: "",
      summary: noteBody,
      quotes: ""
    };
    const created = await this.createLiteratureNote(data);
    if (created)
      new import_obsidian.Notice(`Promoted "${title}" to literature note.`);
  }
  // ─── Inbox View ─────────────────────────────────────────────────────────
  async openInboxView() {
    const existing = this.app.workspace.getLeavesOfType(INBOX_VIEW_TYPE);
    if (existing.length) {
      this.app.workspace.revealLeaf(existing[0]);
      existing[0].view.render();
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
};
var ZettelkastenSettingTab = class extends import_obsidian.PluginSettingTab {
  constructor(app, plugin) {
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
    const idSetting = new import_obsidian.Setting(containerEl).setName("Zettel ID format").setDesc("Moment.js format for auto-generated IDs. Default: YYYYMMDDHHmm");
    const idHint = idSetting.descEl.createEl("div", { cls: "zk-validation" });
    const showIdHint = (raw) => {
      const id = sanitizeTitle((0, import_obsidian.moment)().format(raw.trim() || DEFAULT_SETTINGS.idFormat));
      if (!id) {
        idHint.setText(`This format yields no usable ID \u2014 ${DEFAULT_SETTINGS.idFormat} will be used instead.`);
        idHint.addClass("zk-validation-error");
        return;
      }
      idHint.removeClass("zk-validation-error");
      idHint.setText(`Current ID would be: ${id}`);
    };
    idSetting.addText(
      (t) => t.setPlaceholder("YYYYMMDDHHmm").setValue(this.plugin.settings.idFormat).onChange(async (v) => {
        this.plugin.settings.idFormat = v;
        showIdHint(v);
        await this.plugin.saveSettings();
      })
    );
    showIdHint(this.plugin.settings.idFormat);
    new import_obsidian.Setting(containerEl).setName("Auto-open new notes").setDesc("Open the note immediately after creating it.").addToggle(
      (t) => t.setValue(this.plugin.settings.autoOpenNote).onChange(async (v) => {
        this.plugin.settings.autoOpenNote = v;
        await this.plugin.saveSettings();
      })
    );
    const tagSetting = new import_obsidian.Setting(containerEl).setName("Inbox tag").setDesc("Tag applied to fleeting notes (marks them as unprocessed).");
    const tagHint = tagSetting.descEl.createEl("div", { cls: "zk-validation" });
    const showTagHint = (raw) => {
      const tag = sanitizeTag(raw);
      if (!tag) {
        tagHint.setText(`Not a usable tag \u2014 "${DEFAULT_SETTINGS.inboxTag}" will be used instead.`);
        tagHint.addClass("zk-validation-error");
        return;
      }
      tagHint.removeClass("zk-validation-error");
      tagHint.setText(tag === raw.trim() ? "" : `Will be written as: ${tag}`);
    };
    tagSetting.addText(
      (t) => t.setPlaceholder("inbox").setValue(this.plugin.settings.inboxTag).onChange(async (v) => {
        this.plugin.settings.inboxTag = v;
        showTagHint(v);
        await this.plugin.saveSettings();
      })
    );
    showTagHint(this.plugin.settings.inboxTag);
  }
  /** Folder setting with live feedback about the path that will actually be used. */
  addFolderSetting(name, desc, key) {
    const setting = new import_obsidian.Setting(this.containerEl).setName(name).setDesc(desc);
    const hint = setting.descEl.createEl("div", { cls: "zk-validation" });
    const showHint = (raw) => {
      const resolved = sanitizeFolderPath(raw);
      if (!resolved) {
        hint.setText(`Not a usable folder path \u2014 notes will go to ${DEFAULT_SETTINGS[key]}`);
        hint.addClass("zk-validation-error");
        return;
      }
      hint.removeClass("zk-validation-error");
      hint.setText(resolved === raw.trim() ? "" : `Notes will go to: ${resolved}`);
    };
    setting.addText(
      (t) => t.setPlaceholder(DEFAULT_SETTINGS[key]).setValue(this.plugin.settings[key]).onChange(async (v) => {
        this.plugin.settings[key] = v;
        showHint(v);
        await this.plugin.saveSettings();
      })
    );
    showHint(this.plugin.settings[key]);
  }
};
