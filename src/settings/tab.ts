import { propertyText } from "../utils/property-text";
import { handleAsyncAction } from "../ui/async-action";
import { AbstractInputSuggest, App, ButtonComponent, Component, MarkdownRenderer, Modal, Notice, PluginSettingTab, type SettingDefinitionItem, Setting, SuggestModal, TFile, TFolder, normalizePath } from "obsidian";
import type SmartHomepagePlugin from "../main";
import { DEFAULT_FOCUS_ORB_APPEARANCE } from "../focus/orb-appearance";
import { FOCUS_TIMER_DIMENSIONS, normalizeFocusTimerDimension, type FocusTimerDimension } from "../focus/timer-window-size";
import {
  type CalendarColorKey,
  cloneDefaultSettings,
  DEFAULT_CALENDAR_COLORS,
  DEFAULT_LIGHT_SURFACE_COLORS,
  DEFAULT_SETTINGS,
  normalizeCalendarColors,
  normalizeLightSurfaceColors,
  type LightSurfaceColorKey,
  normalizeCalendarMonthRecordPreviewLines,
  SmartHomepageSettings,
  SmartOpenMode,
} from "./model";
import { isBrandingImagePath } from "../data/branding";
import { USER_GUIDE_MARKDOWN } from "../generated/user-guide";
import { DEFAULT_FOCUS_CJK_FONT, DEFAULT_FOCUS_NUMERIC_FONT, FOCUS_BODY_FONT_PRESETS, FOCUS_NUMERIC_FONT_PRESETS, normalizeFocusDisplayGlyph, normalizeFocusFontFamily } from "../focus/display";
import { MAIL_PROVIDER_PRESETS, resolveSmtpConfiguration } from "../actions/email-reminder";
import { addSettingIconButton } from "../ui/primitives";
import { mountSmartFocusSettings, SMART_FOCUS_SETTING_LABELS as smartLabels } from "./smart-focus-settings";
import {
  SETTINGS_CATEGORIES,
  SETTING_PLACEMENTS,
  matchesSettingsSearch,
  settingsCategory,
  settingsTabKeys,
  type SettingsCategoryId,
} from "./presentation";

type PathKind = "folder" | "file" | "image" | "output";

interface SettingsSearchEntry {
  key: keyof SmartHomepageSettings;
  category: SettingsCategoryId;
  path: string;
  name: string;
  description: string;
  element: HTMLElement;
}

interface SettingsSubpageDefinition {
  id: string;
  label: string;
}

const SETTINGS_SUBPAGES: Record<SettingsCategoryId, readonly SettingsSubpageDefinition[]> = {
  common: [
    { id: "general", label: "常用" },
    { id: "shortcuts", label: "快捷键" }
  ],
  workflow: [
    { id: "today", label: "今日" },
    { id: "calendar", label: "日历" },
    { id: "planner", label: "规划表" },
    { id: "projects", label: "项目" },
    { id: "review", label: "审议" },
    { id: "statistics", label: "统计" }
  ],
  focus: [{ id: "focus", label: "专注" }],
  appearance: [
    { id: "interface", label: "界面" },
    { id: "background", label: "背景" },
    { id: "progress", label: "进度" },
    { id: "colors", label: "颜色" }
  ],
  system: [
    { id: "capture", label: "浮记" },
    { id: "reminders", label: "提醒" },
    { id: "mail", label: "邮件" },
    { id: "data", label: "数据" },
    { id: "maintenance", label: "维护" }
  ]
};

function settingsCategoryForSection(section: string): SettingsCategoryId | null {
  if (["opening", "global-flashnote-shortcut", "global-thought-shortcut", "global-focus-shortcut"].includes(section)) return "common";
  if (["behavior", "dispatch-layout", "progress-rules", "guard-rules", "habits", "calendar", "planner-capacity", "dossier-layout", "project-defaults", "project-data-chart", "review-layout", "review-defaults", "statistics-display", "feedback"].includes(section)) return "workflow";
  if (section === "focus") return "focus";
  if (["heading", "typography", "navigation-layout", "surface-colors", "progress-style", "branding", "popup-style", "calendar-colors"].includes(section)) return "appearance";
  if (["calendar-data", "today-paths", "project-paths", "review-paths", "diary-structure", "flashnote-capture-window", "flashnote-reminders", "review-reminders", "todo-reminders", "email-reminders", "notification-tone", "system-notifications", "maintenance", "compatibility"].includes(section)) return "system";
  return null;
}

function settingsSubpageForSection(section: string): string {
  if (["global-flashnote-shortcut", "global-thought-shortcut", "global-focus-shortcut"].includes(section)) return "shortcuts";
  if (section === "opening") return "general";
  if (["behavior", "dispatch-layout", "progress-rules", "guard-rules", "habits"].includes(section)) return "today";
  if (section === "calendar") return "calendar";
  if (section === "planner-capacity") return "planner";
  if (["dossier-layout", "project-defaults", "project-data-chart"].includes(section)) return "projects";
  if (["review-layout", "review-defaults"].includes(section)) return "review";
  if (["statistics-display", "feedback"].includes(section)) return "statistics";
  if (section === "focus") return "focus";
  if (["heading", "typography", "navigation-layout", "surface-colors", "popup-style"].includes(section)) return "interface";
  if (section === "branding") return "background";
  if (section === "progress-style") return "progress";
  if (section === "calendar-colors") return "colors";
  if (["flashnote-capture-window", "flashnote-reminders"].includes(section)) return "capture";
  if (["review-reminders", "todo-reminders", "notification-tone", "system-notifications"].includes(section)) return "reminders";
  if (section === "email-reminders") return "mail";
  if (["calendar-data", "today-paths", "project-paths", "review-paths", "diary-structure"].includes(section)) return "data";
  return "maintenance";
}

function settingsSubpageLabel(category: SettingsCategoryId, id: string): string {
  return SETTINGS_SUBPAGES[category].find((item) => item.id === id)?.label ?? id;
}

const COLLAPSED_SETTINGS_SECTIONS = new Set([
  "dispatch-layout", "progress-rules", "guard-rules", "habits",
  "dossier-layout", "project-data-chart", "review-layout", "feedback",
  "surface-colors", "popup-style",
  "project-paths", "review-paths", "diary-structure"
]);

class VaultPathSuggest extends AbstractInputSuggest<string> {
  constructor(app: App, private targetInput: HTMLInputElement, private kind: PathKind) {
    super(app, targetInput);
  }

  getSuggestions(query: string): string[] {
    const normalized = query.trim().toLocaleLowerCase();
    const files = this.kind === "folder" ? this.app.vault.getAllLoadedFiles() : this.app.vault.getFiles();
    const matches: string[] = [];
    // Preserve vault order and LIVE results without mapping/filtering the
    // entire vault into temporary arrays for every keystroke.
    for (const file of files) {
      if (this.kind === "folder" && !(file instanceof TFolder)) continue;
      const path = file.path;
      if (this.kind === "image" && !/\.(?:png|jpe?g|webp|gif|svg|ico)$/i.test(path)) continue;
      if (normalized && !path.toLocaleLowerCase().includes(normalized)) continue;
      matches.push(path);
      if (matches.length === 50) break;
    }
    return matches;
  }

  renderSuggestion(value: string, el: HTMLElement): void {
    el.setText(value || "/");
  }

  selectSuggestion(value: string): void {
    this.setValue(value);
    this.close();
    this.targetInput.dispatchEvent(new Event("input"));
  }
}

class VaultImageSuggestModal extends SuggestModal<TFile> {
  constructor(app: App, private readonly onChoose: (file: TFile) => void) {
    super(app);
    this.setPlaceholder("搜索库内图片");
  }

  getSuggestions(query: string): TFile[] {
    const normalized = query.trim().toLocaleLowerCase();
    const matches: TFile[] = [];
    for (const file of this.app.vault.getFiles()) {
      if (!/\.(?:png|jpe?g|webp|gif|svg|ico)$/i.test(file.path)) continue;
      if (normalized && !file.path.toLocaleLowerCase().includes(normalized)) continue;
      matches.push(file);
      if (matches.length === 100) break;
    }
    return matches;
  }

  renderSuggestion(file: TFile, el: HTMLElement): void {
    el.createDiv({ text: file.name, cls: "smart-branding-file-name" });
    el.createDiv({ text: file.path, cls: "smart-branding-file-path" });
  }

  onChooseSuggestion(file: TFile): void {
    this.onChoose(file);
  }
}

const QUICK_CAPTURE_IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".ico"]);
export const QUICK_CAPTURE_MANAGED_IDENTITY_FOLDER = ".smart-workspace/assets/quick-capture";

export function quickCaptureManagedIdentityPath(extension: string): string {
  const ext = extension.toLocaleLowerCase().startsWith(".") ? extension.toLocaleLowerCase() : `.${extension.toLocaleLowerCase()}`;
  if (!QUICK_CAPTURE_IMAGE_EXTENSIONS.has(ext)) throw new Error("请选择 PNG、JPG、JPEG、WEBP 或 ICO 图片。");
  return normalizePath(`${QUICK_CAPTURE_MANAGED_IDENTITY_FOLDER}/identity${ext}`);
}

type PickedQuickCaptureImage = { mechanism: "electron"; sourcePath: string } | { mechanism: "file-input"; file: File };

async function chooseQuickCaptureImage(): Promise<PickedQuickCaptureImage | null> {
  try {
    const runtimeWindow = window as unknown as { require?: (id: string) => unknown };
    const electron = runtimeWindow.require?.("electron") as {
      dialog?: { showOpenDialog?: (window?: unknown, options?: unknown) => Promise<{ canceled: boolean; filePaths: string[] }> };
      remote?: { dialog?: { showOpenDialog?: (window?: unknown, options?: unknown) => Promise<{ canceled: boolean; filePaths: string[] }> }; getCurrentWindow?: () => unknown };
    } | undefined;
    const remote = runtimeWindow.require?.("@electron/remote") as {
      dialog?: { showOpenDialog?: (window?: unknown, options?: unknown) => Promise<{ canceled: boolean; filePaths: string[] }> };
      getCurrentWindow?: () => unknown;
    } | undefined;
    const dialog = remote?.dialog ?? electron?.remote?.dialog ?? electron?.dialog;
    if (dialog?.showOpenDialog) {
      console.info("[Smart WorkSpace] Quick Capture identity picker opened", { mechanism: "electron" });
      const owner = remote?.getCurrentWindow?.() ?? electron?.remote?.getCurrentWindow?.();
      const result = await dialog.showOpenDialog(owner, {
        properties: ["openFile"],
        filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "ico"] }]
      });
      const sourcePath = String(result.filePaths?.[0] ?? "").trim();
      if (result.canceled || !sourcePath) return null;
      return { mechanism: "electron", sourcePath };
    }
  } catch (error) {
    console.warn("[Smart WorkSpace] Electron identity picker unavailable; using file input", error);
  }
  console.info("[Smart WorkSpace] Quick Capture identity picker opened", { mechanism: "file-input" });
  return chooseQuickCaptureImageWithFileInput();
}

function chooseQuickCaptureImageWithFileInput(): Promise<PickedQuickCaptureImage | null> {
  return new Promise((resolve) => {
    const owner = activeWindow;
    const input = owner.document.createElement("input");
    input.type = "file";
    input.accept = ".png,.jpg,.jpeg,.webp,.ico,image/png,image/jpeg,image/webp,image/x-icon";
    input.hidden = true;
    owner.document.body.appendChild(input);
    let settled = false;
    const finish = (value: PickedQuickCaptureImage | null): void => {
      if (settled) return;
      settled = true;
      input.remove();
      owner.removeEventListener("focus", onFocus);
      resolve(value);
    };
    const onFocus = (): void => { owner.setTimeout(() => {
      if (!input.files?.length) finish(null);
    }, 250); };
    input.addEventListener("change", () => finish(input.files?.[0] ? { mechanism: "file-input", file: input.files[0] } : null), { once: true });
    owner.addEventListener("focus", onFocus, { once: true });
    input.click();
  });
}

export async function copyNativeImageIntoVault(app: App, sourcePath: string): Promise<string> {
  const runtimeWindow = window as unknown as { require?: (id: string) => unknown };
  const fs = runtimeWindow.require?.("fs/promises") as { readFile?: (path: string) => Promise<Uint8Array> } | undefined;
  const ext = sourcePath.slice(sourcePath.lastIndexOf(".")).toLocaleLowerCase();
  if (!fs?.readFile) throw new Error("当前 Obsidian 环境无法读取所选图片。");
  const bytes = await fs.readFile(sourcePath);
  return copyQuickCaptureImageBytesIntoVault(app, ext, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
}

export async function copyQuickCaptureImageBytesIntoVault(app: App, extension: string, arrayBuffer: ArrayBuffer): Promise<string> {
  const target = quickCaptureManagedIdentityPath(extension);
  if (!arrayBuffer.byteLength) throw new Error("所选图片为空，无法使用。");
  await app.vault.adapter.mkdir(QUICK_CAPTURE_MANAGED_IDENTITY_FOLDER);
  const adapter = app.vault.adapter as typeof app.vault.adapter & { writeBinary?: (path: string, data: ArrayBuffer) => Promise<void> };
  if (adapter.writeBinary) await adapter.writeBinary(target, arrayBuffer);
  else await app.vault.createBinary(target, arrayBuffer);
  const exists = await app.vault.adapter.exists(target);
  if (!exists) throw new Error("图片已写入但无法在 Vault 中验证文件存在。");
  const written = await app.vault.adapter.readBinary(target);
  if (!written.byteLength) throw new Error("图片已写入但内容为空，无法使用。");
  if (written.byteLength !== arrayBuffer.byteLength) throw new Error("图片写入校验失败，字节数不一致。");
  console.info("[Smart WorkSpace] Quick Capture identity copied", { copyTarget: target, copyResult: "ok" });
  return target;
}

class MultilineEditorModal extends Modal {
  constructor(
    app: App,
    private title: string,
    private initialValue: string,
    private placeholder: string,
    private onSubmit: (value: string) => Promise<void>
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("sws-modal-surface");
    this.contentEl.addClass("smart-workspace-modal");
    this.contentEl.createEl("h2", { text: this.title });
    const area = this.contentEl.createEl("textarea", {
      cls: "smart-homepage-settings-editor",
      attr: { rows: "16", placeholder: this.placeholder }
    });
    area.value = this.initialValue;
    const actions = this.contentEl.createDiv("smart-homepage-settings-modal-actions");
    actions.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    const save = actions.createEl("button", { text: "保存", cls: "mod-cta" });
    save.addEventListener("click", handleAsyncAction(async () => {
      save.disabled = true;
      await this.onSubmit(area.value);
      this.close();
    }));
    window.setTimeout(() => area.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

class ConfirmActionModal extends Modal {
  constructor(
    app: App,
    private readonly title: string,
    private readonly message: string,
    private readonly confirmLabel: string,
    private readonly onConfirm: () => Promise<void>
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("sws-modal-surface");
    this.contentEl.addClass("smart-workspace-modal");
    this.contentEl.createEl("h2", { text: this.title });
    this.contentEl.createEl("p", { text: this.message });
    const actions = this.contentEl.createDiv("smart-homepage-settings-modal-actions");
    const cancel = actions.createEl("button", { text: "取消" });
    const confirm = actions.createEl("button", { text: this.confirmLabel, cls: "mod-warning" });
    cancel.addEventListener("click", () => this.close());
    confirm.addEventListener("click", handleAsyncAction(async () => {
      confirm.disabled = true;
      cancel.disabled = true;
      try {
        await this.onConfirm();
        this.close();
      } catch {
        confirm.disabled = false;
        cancel.disabled = false;
      }
    }));
    window.setTimeout(() => cancel.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

class UserGuideModal extends Modal {
  private readonly renderer = new Component();

  async onOpen(): Promise<void> {
    this.modalEl.addClass("sws-modal-surface");
    this.contentEl.addClass("smart-workspace-modal", "sws-user-guide-modal");
    this.contentEl.createEl("h2", { text: "帮助与规则" });
    const body = this.contentEl.createDiv("sws-user-guide-body");
    this.renderer.load();
    await MarkdownRenderer.render(this.app, USER_GUIDE_MARKDOWN, body, "docs/USER_GUIDE.md", this.renderer);
    if (!body.isConnected) return;
    const actions = this.contentEl.createDiv("smart-homepage-settings-modal-actions");
    actions.createEl("button", { text: "关闭" }).addEventListener("click", () => this.close());
  }

  onClose(): void { this.renderer.unload(); this.contentEl.empty(); }
}

export class SmartHomepageSettingTab extends PluginSettingTab {
  private activeCategory: SettingsCategoryId = "appearance";
  private saveTimer = 0;
  private saveStatusTimer = 0;
  private saveRevision = 0;
  private saveStatusEl: HTMLElement | null = null;
  private compactNavigation: HTMLSelectElement | null = null;
  private categoryPanes = new Map<SettingsCategoryId, HTMLElement>();
  private navigationButtons = new Map<SettingsCategoryId, HTMLButtonElement>();
  private subpageButtons = new Map<SettingsCategoryId, Map<string, HTMLButtonElement>>();
  private activeSubpages = new Map<SettingsCategoryId, string>();
  private searchEntries: SettingsSearchEntry[] = [];
  private searchResultsEl: HTMLElement | null = null;
  private searchInput: HTMLInputElement | null = null;
  private searchReturnContext: { category: SettingsCategoryId; subpage: string; scrollTop: number } | null = null;
  private renderedSettingKeys = new Set<keyof SmartHomepageSettings>();
  private renderingCategory: SettingsCategoryId | null = null;
  private renderingSection: string | null = null;
  private quickCapturePreviewUrl = "";
  private interactionTraceOpened = false;

  constructor(app: App, private plugin: SmartHomepagePlugin) {
    super(app, plugin);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return [{
      name: "工作台设置",
      aliases: SETTINGS_CATEGORIES.map(category => category.label),
      render: setting => {
        setting.settingEl.empty();
        setting.settingEl.addClass("sws-settings-editor-row");
        this.renderEditor(setting.settingEl.createDiv());
        return () => this.revokeQuickCapturePreviewUrl();
      },
    }];
  }

  private renderEditor(containerEl: HTMLElement): void {
    if (!this.interactionTraceOpened) {
      this.interactionTraceOpened = true;
      this.plugin.recordInteractionTrace({ event: "settings-open", surface: "settings", category: "management" });
    }
    this.revokeQuickCapturePreviewUrl();
    containerEl.addClass("smart-homepage-settings");
    this.categoryPanes.clear();
    this.navigationButtons.clear();
    this.subpageButtons.clear();
    this.renderedSettingKeys.clear();
    const heading = containerEl.createDiv("smart-homepage-settings-heading");
    new Setting(heading).setName("工作台设置").setHeading();
    heading.createEl("p", { text: "按使用场景整理工作区；修改会自动保存。" });
    const toolbar = heading.createDiv("smart-homepage-settings-toolbar");
    const search = toolbar.createDiv("smart-homepage-settings-search");
    this.searchInput = search.createEl("input", {
      type: "search",
      placeholder: "搜索设置",
      attr: { "aria-label": "搜索设置", autocomplete: "off" }
    });
    const clearSearch = search.createEl("button", { text: "清除", attr: { "aria-label": "清除设置搜索" } });
    clearSearch.hidden = true;
    const shortcuts = toolbar.createDiv("sws-settings-quick-links");
    const jumpTo = (label: string, category: SettingsCategoryId, subpage: string): void => {
      const link = shortcuts.createEl("button", { text: label, attr: { type: "button" } });
      link.addEventListener("click", () => {
        this.clearSearch();
        this.selectCategory(category);
        this.selectSettingsSubpage(category, subpage);
      });
    };
    jumpTo("外观", "appearance", "interface");
    jumpTo("番茄钟圆环 · 大小与外观", "focus", "focus");
    jumpTo("全局快捷键", "common", "shortcuts");
    const help = shortcuts.createEl("button", { text: "使用手册", attr: { type: "button" } });
    help.addEventListener("click", () => new UserGuideModal(this.app).open());
    this.saveStatusEl = toolbar.createSpan({ text: "设置自动保存", cls: "smart-homepage-settings-save-status", attr: { role: "status", "aria-live": "polite" } });

    this.searchResultsEl = containerEl.createDiv("smart-homepage-settings-search-results");
    this.searchResultsEl.setAttr("role", "listbox");
    this.searchResultsEl.hidden = true;

    const layout = containerEl.createDiv("smart-homepage-settings-layout");
    const navigation = layout.createEl("nav", { cls: "smart-homepage-settings-navigation", attr: { "aria-label": "设置分类" } });
    const compact = layout.createDiv("smart-homepage-settings-compact-nav");
    compact.createSpan({ text: "设置分类" });
    this.compactNavigation = compact.createEl("select", { attr: { "aria-label": "设置分类" } });
    SETTINGS_CATEGORIES.forEach((category) => {
      const buttonId = `sws-settings-nav-${category.id}`;
      const panelId = `sws-settings-panel-${category.id}`;
      const button = navigation.createEl("button", {
        text: category.label,
        attr: { id: buttonId, "aria-controls": panelId }
      });
      button.addEventListener("click", () => this.selectCategory(category.id));
      this.navigationButtons.set(category.id, button);
      this.compactNavigation!.createEl("option", { text: category.label, value: category.id });
    });
    this.compactNavigation.addEventListener("change", () => this.selectCategory(this.compactNavigation!.value as SettingsCategoryId));

    const content = layout.createEl("main", { cls: "smart-homepage-settings-content" });
    SETTINGS_CATEGORIES.forEach((category) => {
      const pane = content.createDiv("smart-homepage-settings-pane");
      pane.id = `sws-settings-panel-${category.id}`;
      pane.dataset.settingsCategory = category.id;
      pane.setAttr("role", "region");
      pane.setAttr("aria-labelledby", `sws-settings-nav-${category.id}`);
      new Setting(pane).setName(category.label).setHeading().setClass("smart-homepage-settings-category-title");
      pane.createEl("p", { text: category.description, cls: "smart-homepage-settings-category-description" });
      this.categoryPanes.set(category.id, pane);
    });
    this.renderGeneral(this.categoryPanes.get("common")!);
    this.renderAppearance(this.categoryPanes.get("appearance")!);
    this.renderWorkspace(this.categoryPanes.get("workflow")!);
    this.renderData(this.categoryPanes.get("system")!);
    this.renderNotifications(this.categoryPanes.get("system")!);
    this.renderAdvanced(this.categoryPanes.get("system")!);
    this.renderingCategory = null;
    this.renderingSection = null;
    this.buildSubpageNavigation();
    this.selectCategory(this.activeCategory, false);
    this.buildSearchIndex();
    this.verifySettingsCoverage();

    this.searchInput.addEventListener("input", () => {
      clearSearch.hidden = !this.searchInput?.value;
      this.updateSearchResults();
    });
    this.searchInput.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      this.clearSearch();
    });
    clearSearch.addEventListener("click", () => this.clearSearch());
  }

  private renderGeneral(parent: HTMLElement): void {
    this.section(parent, "opening", "打开方式", "控制工作区何时出现，以及如何处理已有标签。", (section) => {
      this.addToggle(section, "启动时打开", "Obsidian 启动后自动打开 Smart WorkSpace。", "openOnStartup");
      this.addToggle(section, "空标签时打开", "主窗口只剩空标签时自动打开工作区。", "openWhenEmpty");
      this.addOpenMode(section, "启动打开方式", "启动时如何处理已有标签。", "startupOpenMode");
      this.addOpenMode(section, "手动打开方式", "命令或侧栏按钮打开时如何处理已有标签。", "manualOpenMode");
    });
    this.section(parent, "behavior", "日常使用", "这些选项只改变界面行为，不修改日记内容。", (section) => {
      this.addToggle(section, "默认隐藏已完成待办", "打开工作区时先收起已经完成的待办。", "hideCompletedTodos", true);
      this.addToggle(section, "显示调度待办拖动手柄", "桌面端默认隐藏；触屏仍保留必要手柄以避免误触滚动。", "showQueueDragHandle", true);
    });
  }

  private renderAppearance(parent: HTMLElement): void {
    const preview = parent.createDiv("smart-homepage-settings-preview");
    preview.dataset.settingsSubpage = "interface";
    preview.createDiv({ text: "Smart WorkSpace", cls: "sws-product-wordmark" });
    preview.style.setProperty("--smart-title-font", this.plugin.settings.smartTitleFontFamily);
    preview.style.setProperty("--sws-wordmark-font", this.plugin.settings.smartWordmarkFontFamily);

    this.section(parent, "heading", "题头", "工作区使用紧凑品牌标题；标签页名称可单独调整。", (section) => {
      this.addLiveText(section, "标签页标题", "显示在 Obsidian 标签页。", "viewTitle");
    });
    this.section(parent, "typography", "文字与间距", "调整整个 Smart WorkSpace 的阅读尺寸和留白密度。", (section) => {
      this.addLiveText(section, "标题字体", "填写本机字体名称；多个字体可用英文逗号分隔。", "smartTitleFontFamily");
      this.addLiveText(section, "Smart WorkSpace 字体", "默认 Times New Roman；可填写其他本机字体或字体栈。", "smartWordmarkFontFamily");
      this.addDropdown(section, "主页字体", "默认采用 Super Productivity 风格的 Roboto 字体栈。中文自动回退至系统黑体；不联网加载字体，品牌标题和专注缩略窗字体独立。", "homepageFontFamily", {
        sp: "SP 风格（Roboto · 默认）",
        obsidian: "跟随 Obsidian 界面字体",
        wenkai: "霞鹭文楷"
      }, true);
      this.addHomepageFontSize(section);
      this.addCloseoutTypography(section);
      this.addDropdown(section, "间距密度", "调整模块之间的留白，不改变文字大小。", "interfaceDensity", {
        compact: "紧凑间距",
        comfortable: "舒展间距"
      }, true);
    });
    this.section(parent, "navigation-layout", "导航侧栏", "一级导航可直接使用 Obsidian 原生 Ribbon；文件管理器与其他左侧 Pane 不受影响。", (section) => {
      const setting = this.createSetting(section, "隐藏主页面侧边栏", "开启后隐藏 Smart WorkSpace 主页面内部的 56px Rail，只保留最左侧 Ribbon 导航与主内容。", "hideMainWorkspaceRail");
      setting.addToggle((toggle) => toggle
        .setValue(this.plugin.settings.hideMainWorkspaceRail)
        .onChange(async (value) => {
          this.plugin.settings.hideMainWorkspaceRail = value;
          await this.persistSettings();
          await this.plugin.refreshHomepage();
        }));
    });
    this.section(parent, "surface-colors", "浅色界面底色", "控制浅色主题的画布、内容面和次级面；浮层仍保持更亮以形成层级。", (section) => {
      this.addLightSurfaceColors(section);
    });
    this.section(parent, "progress-style", "进度表现", "统一控制工作区内重要进度的显示方式。", (section) => {
      this.addDropdown(section, "每日进度 · 粒子流配色", "切换带有多段渐变的轨道与粒子光色，默认经典紫流。", "dailyFlowTheme", {
        classic: "经典紫流", mist: "柔雾紫流", dusk: "深暮紫流", ice: "冰紫蓝流", silver: "银紫微光"
      }, true);
      this.addDailyFlowSliders(section);
      this.addDropdown(section, "进度显示方式", "统一用于调度、项目与对象详情的重要进度。", "progressDisplay", {
        ring: "环形（默认）", bar: "横向", number: "纯数字"
      }, true);
      const animationToggle = this.addToggle(section, "进度变化动画", "数值变化时使用短促过渡；系统要求减少动态效果时自动关闭。", "progressAnimationEnabled", true);
      const animationOptions = this.dependentGroup(section, "progressAnimationEnabled", animationToggle, this.plugin.settings.progressAnimationEnabled);
      this.addNumber(animationOptions, "动画时长", "控制进度过渡速度，单位毫秒。", "progressAnimationDuration", 0, 600, 25, true);
      const details = this.settingsAdvancedGroup(section, "环形细节", "仅在需要精调时修改字号、尺寸与线宽。");
      this.addLiveText(details, "圆环数字字体", "默认 Times New Roman；可填写其他本机字体。", "progressRingFontFamily");
      this.addProgressRingFontSize(details);
      this.addNumber(details, "进度环尺寸", "环形模式下的外径，单位 px。", "progressRingSize", 32, 72, 2, true);
      this.addNumber(details, "进度环线宽", "环形模式下的线宽，单位 px。", "progressRingStroke", 2, 8, 1, true);
    });
    this.section(parent, "statistics-display", "统计呈现", "只控制统计工作区的阅读辅助，不改变统计数据。", (section) => {
      this.addDropdown(section, "月统计悬浮卡色调", "只改变月历完整实录悬浮卡的背景与强调色。", "statisticsMonthHoverTone", {
        orange: "橙", purple: "紫", blue: "蓝", green: "绿", gray: "灰"
      }, true);
      this.addNumber(section, "实录预览延迟", "鼠标在同一日期格停留多久后显示完整实录，单位秒。", "statisticsMonthHoverDelaySeconds", 0.5, 3, 0.5, true);
    });
    this.section(parent, "popup-style", "弹窗", "统一调整 Smart WorkSpace 浮层的背景可见度，文字与控件始终保持清晰。", (section) => {
      this.addNumber(section, "弹窗不透明度", "同时用于月统计实录预览与 Smart WorkSpace 弹窗背景；100% 为完全不透明。", "modalOpacity", 60, 100, 5, true);
    });
    this.section(parent, "calendar-colors", "日历颜色", "分别设置日历几类信息的基础色；实际色块会自动转成柔和底色。", (section) => {
      this.addCalendarColorPreferences(section);
    });
    this.section(parent, "project-data-chart", "项目数据图表", "只保留影响读数清晰度的高价值参数。", (section) => {
      this.addDropdown(section, "图表显示模式", "控制图表画布高度；强调趋势适合较宽的数据页。", "projectChartMode", {
        compact: "紧凑",
        standard: "标准",
        emphasis: "强调趋势"
      }, true);
      const details = this.settingsAdvancedGroup(section, "图表精细调节", "高级布局参数仍可搜索、定位与单独修改。");
      this.addNumber(details, "数据点大小", "控制图表中的数据点半径，单位 px。", "projectChartPointSize", 2, 8, 0.5, true);
      this.addNumber(details, "主线宽度", "控制判定序列或主原始序列的线宽，单位 px。", "projectChartPrimaryLineWidth", 1, 5, 0.25, true);
      this.addNumber(details, "原始序列强度", "原始记录作为辅助序列时的可见度，10–80。", "projectChartRawStrength", 10, 80, 5, true);
      this.addNumber(details, "图例与注释字号", "控制坐标、图例和目标标注，单位 px。", "projectChartTextSize", 11, 22, 1, true);
      this.addNumber(details, "目标线强度", "控制目标线或目标区间的可见度，20–100。", "projectChartTargetStrength", 20, 100, 5, true);
    });
    this.section(parent, "branding", "背景与颜色", "统一管理题头、今日主线背景与点睛色，不改变工作台信息结构。", (section) => {
      this.addHeaderBackgroundSettings(section);
      this.addMainlineBackgroundSettings(section);
      this.addAccentColor(section);
      this.addRailFillColor(section);
    });
  }

  private renderWorkspace(parent: HTMLElement): void {
    this.section(parent, "dispatch-layout", "调度布局", "可调整的分栏会在拖动后自动记忆。", (section) => {
      this.addToggle(section, "显示今日评分与进度横栏", "默认隐藏评分与进度展示；不会停止统计或清除数据。", "showTodayStatusRail", true);
      this.addToggle(section, "显示旧版一日总结／实录入口", "默认隐藏旧版“收卷、实录、补录”入口。开启仅恢复入口，不改变日记、收卷快照、Streak 或统计数据。", "showLegacyDailySummaryEntry", true);
      this.addNumber(section, "待办紧凑阈值", "项目待办超过此数量时首次进入紧凑模式。", "executionCompactThreshold", 1, 20, 1, true);
      this.addNumber(section, "今日待办左栏比例", "调整实录与项目所在左栏的默认宽度。", "todayTaskSplit", 0.32, 0.55, 0.01, true);
    });
    this.section(parent, "calendar", "日历显示", "控制月历的信息层级；周执行由一级“本周”页面承接。", (section) => {
      this.addToggle(section, "显示 ISO 周号", "在月视图左侧显示每周的 ISO 周号。", "calendarShowIsoWeek", true);
      this.addDropdown(section, "思论默认展开", "打开日详情时，控制思论专题卡的初始展开方式；之后仍可逐条手动展开或收起。", "calendarThoughtDefaultExpansion", {
        collapsed: "默认收起",
        first: "展开首则",
        all: "全部展开"
      }, true);
      this.addNumber(section, "周末背景强度", "0 为关闭，10 为默认，20 为强调。", "calendarWeekendEmphasis", 0, 20, 1, true);
      this.addToggle(section, "显示项目截止", "默认显示所有有截止日期的运行中项目；日历顶部“显示”菜单可总开关。", "calendarProjectDeadlinesEnabled", true);
      section.createDiv({
        text: "关键事件、过去事项、已完成与项目截止统一由月历顶部“显示”过滤条控制。",
        cls: "smart-homepage-settings-managed-note"
      });
    });
    this.section(parent, "planner-capacity", "每日可用容量", "设置星期一至星期日各自的可用分钟数。默认每天 8 小时；范围 0–24 小时，按 15 分钟调整。容量只用于与根任务预计工作量比较，不会改变任务估时或时间轴时段。", (section) => {
      const setting = this.createSetting(section, "每周容量", "例如工作日 8 小时、周末 2 小时；设置只影响规划表的容量显示。", "plannerCapacityByWeekday");
      const grid = setting.controlEl.createDiv("sws-planner-capacity-grid");
      const weekdays = [
        ["mon", "周一"], ["tue", "周二"], ["wed", "周三"], ["thu", "周四"],
        ["fri", "周五"], ["sat", "周六"], ["sun", "周日"]
      ] as const;
      for (const [key, label] of weekdays) {
        const field = grid.createDiv("sws-planner-capacity-field");
        field.createEl("label", { text: label });
        const input = field.createEl("input", { type: "number", attr: { min: "0", max: "1440", step: "15", "aria-label": label + "可用容量（分钟）" } });
        input.value = String(this.plugin.settings.plannerCapacityByWeekday[key]);
        input.addEventListener("change", () => {
          const value = Number(input.value);
          if (!Number.isInteger(value) || value < 0 || value > 1440 || value % 15 !== 0) {
            input.setAttribute("aria-invalid", "true");
            input.value = String(this.plugin.settings.plannerCapacityByWeekday[key]);
            new Notice("容量必须是 0–1440 分钟之间的 15 分钟整数倍。", 3000);
            return;
          }
          input.removeAttribute("aria-invalid");
          this.plugin.settings.plannerCapacityByWeekday = { ...this.plugin.settings.plannerCapacityByWeekday, [key]: value };
          void this.persistSettings(true);
        });
      }
    });
    this.section(parent, "dossier-layout", "对象详情布局", "控制项目与决议详情及侧栏的默认呈现。", (section) => {
      this.addNumber(section, "主内容比例", "调整对象详情主内容区的默认宽度。", "dossierSplit", 0.55, 0.88, 0.01, true);
      this.addToggle(section, "详情侧栏默认展开", "侧栏仍可在对象详情内随时收起。", "dossierSidebarExpanded", true);
      this.addToggle(section, "项目数据侧栏默认展开", "Data 页仍可用标题旁的按钮随时收起或展开。", "projectDataSidebarExpanded", true);
      this.addToggle(section, "显示项目数据摘要", "在项目总览中显示用于判断的紧凑指标摘要。", "dossierTrendEnabled", true);
      this.addNumber(section, "最近详情数量", "保留在最近访问列表中的对象数量。", "recentDossierLimit", 3, 12, 1);
    });
    this.section(parent, "progress-rules", "今日进度", "设置不同事项对今日总进度的相对影响。", (section) => {
      this.addTodayProgressWeights(section);
    });
    this.section(parent, "guard-rules", "Streak 规则", "这些条件只影响之后的 Streak 判断，不改写已经保存的历史。", (section) => {
      this.addToggle(section, "Streak 要求实录", "当日需要形成合格实录。", "guardRequireRecord", true);
      this.addToggle(section, "Streak 要求日终收卷", "当日完成收卷才满足此项。", "guardRequireClose", true);
    });
  }

  private renderData(parent: HTMLElement): void {
    this.section(parent, "calendar-data", "日历数据", "日历继续使用日记和待办箱中的现有内容。", (section) => {
      this.addText(section, "待办箱文件路径", "没有日期的待办会保存在这里。", "calendarInboxPath");
    });
    this.section(parent, "today-paths", "今日文件", "输入时会搜索库内文件，并在下方提示路径是否可用。", (section) => {
      this.addPath(section, "日记目录", "浮记、待办和统计记录的数据来源。", "diaryFolder", "folder");
      this.addPath(section, "日记模板", "创建今日日记时使用。", "diaryTemplatePath", "file");
      this.addPath(section, "每日任务模板", "修改后只影响以后新建的日记。", "dailyTaskTemplatePath", "file");
    });
    this.section(parent, "project-paths", "项目文件", "项目读取与封面图片的 Vault 位置。", (section) => {
      this.addPath(section, "项目目录", "工作区从这里读取项目文件。", "projectFolder", "folder");
      this.addPath(section, "项目封面图片目录", "项目封面选择器只从此目录及其子目录读取图片。", "projectCoverImageFolder", "folder");
    });
    this.section(parent, "review-paths", "审议文件", "决议、审议和意见实体的 Vault 位置。", (section) => {
      this.addPath(section, "决议目录", "工作区从这里读取正式决议。", "decisionFolder", "folder");
      this.addPath(section, "审议目录", "待审议内容会从这里读取。", "reviewFolder", "folder");
      this.addPath(section, "意见目录", "意见实体默认保存在这里。", "opinionFolder", "folder");
    });
    this.section(parent, "diary-structure", "日记结构", "候选标题可排序，排在首位的标题用于新写入。", (section) => {
      this.addText(section, "待办标题", "今日待办写入位置。", "todoHeading");
      this.addTagList(section, "浮记标题候选", "flashnoteHeadings", this.plugin.settings.flashnoteHeadings, (value) => this.plugin.settings.flashnoteHeadings = value);
      this.addTagList(section, "实录标题候选", "recordHeadings", this.plugin.settings.recordHeadings, (value) => this.plugin.settings.recordHeadings = value);
      this.addTagList(section, "思论标题候选", "thoughtHeadings", this.plugin.settings.thoughtHeadings, (value) => this.plugin.settings.thoughtHeadings = value);
    });
    this.section(parent, "project-defaults", "项目默认行为", "控制项目自身的默认审议周期。", (section) => {
      this.addNumber(section, "项目默认审议周期", "新项目和旧项目首次迁移时使用，单位为天。", "defaultProjectReviewDays", 1, 365, 1);
    });
    this.section(parent, "review-defaults", "审议默认行为", "控制正式决议未单独注明时的审议周期。", (section) => {
      this.addNumber(section, "普通决议审议周期", "决议没有单独指定时使用，单位为天。", "defaultReviewDays", 1, 365, 1);
    });
  }

  private renderNotifications(parent: HTMLElement): void {
    this.section(parent, "review-layout", "审议布局", "调整提请审议工作区的默认分栏比例。", (section) => {
      this.addNumber(section, "提请审议左栏比例", "调整决议审议主区的默认宽度。", "reviewSplit", 0.35, 0.7, 0.01, true);
    });
    this.section(parent, "flashnote-capture-window", "浮记小窗", "设置主动浮记与定时提醒共用小窗的名称和输入提示。", (section) => {
      this.addText(section, "闪念名称", "显示在快捷记录小窗的左上角。", "flashnoteDisplayName");
      this.addText(section, "小窗标题", "显示在浮记小窗中；留空则完整隐藏标题行。", "flashnoteCaptureTitle");
      this.addText(section, "输入提示", "显示在浮记输入框中；留空则不显示。", "flashnoteCaptureHint");
      const identityMode = this.createSetting(section, "小窗身份图片", "默认使用 Obsidian 应用图标；也可改用自管图片或隐藏图片槽。", "quickCaptureIdentityMode");
      const imageSetting = this.createSetting(section, "自定义身份图片", "从 Vault 中选择常见图片文件；读取失败时回退 Obsidian 图标。", "quickCaptureIdentityImagePath");
      imageSetting.settingEl.dataset.visibleWhenKey = "quickCaptureIdentityMode";
      imageSetting.settingEl.dataset.visibleWhenValue = "custom";
      let imageInput: HTMLInputElement | null = null;
      let previewImage: HTMLImageElement | null = null;
      let currentFile: HTMLSpanElement | null = null;
      let chooseButton: ButtonComponent | null = null;
      const preview = imageSetting.controlEl.createDiv("sws-quick-capture-identity-preview");
      previewImage = preview.createEl("img", { attr: { alt: "自定义身份图片预览" } });
      currentFile = preview.createSpan({ cls: "sws-quick-capture-identity-current" });
      imageSetting.addText((text) => {
        imageInput = text.inputEl;
        text.setPlaceholder("未选择自定义图片").setValue(this.plugin.settings.quickCaptureIdentityImagePath);
        text.inputEl.readOnly = true;
      });
      const updateIdentityRow = async (): Promise<void> => {
        const custom = this.plugin.settings.quickCaptureIdentityMode === "custom";
        imageSetting.settingEl.toggle(custom);
        const path = normalizePath(this.plugin.settings.quickCaptureIdentityImagePath || "");
        if (imageInput) imageInput.value = path;
        if (currentFile) currentFile.setText(path ? path.split("/").at(-1) ?? path : "未选择");
        if (previewImage) {
          this.revokeQuickCapturePreviewUrl();
          previewImage.toggleAttribute("hidden", true);
          previewImage.removeAttribute("src");
          if (path && isBrandingImagePath(path)) {
            try {
              const bytes = await this.app.vault.adapter.readBinary(path);
              if (bytes.byteLength > 0) {
                const extension = path.slice(path.lastIndexOf(".")).toLowerCase();
                const mime = extension === ".svg" ? "image/svg+xml" : extension === ".jpg" || extension === ".jpeg" ? "image/jpeg" : extension === ".webp" ? "image/webp" : extension === ".ico" ? "image/x-icon" : "image/png";
                this.quickCapturePreviewUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
                previewImage.src = this.quickCapturePreviewUrl;
                previewImage.toggleAttribute("hidden", false);
              }
            } catch (error) {
              console.warn("[Smart WorkSpace] Quick Capture identity preview unavailable", { path, error });
            }
          }
        }
        chooseButton?.setButtonText(path ? "更换图片" : "选择图片…");
      };
      identityMode.addDropdown((dropdown) => dropdown
        .addOption("default", "默认 Obsidian 图标")
        .addOption("custom", "自定义图片")
        .addOption("hidden", "隐藏图片槽")
        .setValue(this.plugin.settings.quickCaptureIdentityMode)
        .onChange(async (value) => {
          this.plugin.settings.quickCaptureIdentityMode = value as SmartHomepageSettings["quickCaptureIdentityMode"];
          void updateIdentityRow();
          await this.persistSettings();
        }));
      const chooseImage = async (): Promise<void> => {
        let picked: PickedQuickCaptureImage | null;
        try { picked = await chooseQuickCaptureImage(); }
        catch (error) {
          console.error("[Smart WorkSpace] Quick Capture identity picker failed", error);
          new Notice(`无法打开图片选择器：${error instanceof Error ? error.message : String(error)}`, 6000);
          return;
        }
        if (!picked) return;
        let vaultPath = "";
        try {
          if (picked.mechanism === "electron") vaultPath = await copyNativeImageIntoVault(this.app, picked.sourcePath);
          else {
            const extension = picked.file.name.slice(picked.file.name.lastIndexOf("."));
            vaultPath = await copyQuickCaptureImageBytesIntoVault(this.app, extension, await picked.file.arrayBuffer());
          }
        } catch (error) {
          console.error("[Smart WorkSpace] Quick Capture identity copy failed", error);
          new Notice(error instanceof Error ? error.message : String(error), 5000);
          return;
        }
        if (!isBrandingImagePath(vaultPath)) return;
        this.plugin.settings.quickCaptureIdentityImagePath = normalizePath(vaultPath);
        this.plugin.settings.quickCaptureIdentityMode = "custom";
        void updateIdentityRow();
        await this.persistSettings();
        console.info("[Smart WorkSpace] Quick Capture identity persisted", { persistedRelativePath: vaultPath });
      };
      imageSetting.addButton((button) => {
        chooseButton = button;
        button.setButtonText(this.plugin.settings.quickCaptureIdentityImagePath ? "更换图片" : "选择图片…")
          .onClick(() => void chooseImage());
      });
      addSettingIconButton(imageSetting, { icon: "trash-2", label: "清除自定义图片", onClick: async () => {
        const previous = normalizePath(this.plugin.settings.quickCaptureIdentityImagePath || "");
        this.plugin.settings.quickCaptureIdentityImagePath = "";
        await updateIdentityRow();
        await this.persistSettings();
        if (previous.startsWith(`${QUICK_CAPTURE_MANAGED_IDENTITY_FOLDER}/`)) {
          try { await this.app.vault.adapter.remove(previous); }
          catch (error) { console.warn("[Smart WorkSpace] Quick Capture managed identity cleanup failed", { previous, error }); }
        }
      } });
      void updateIdentityRow();
      this.addText(section, "组织标识", "显示在身份行右侧；留空时使用默认组织名。", "quickCaptureOrganizationLabel");
    });
    this.section(parent, "flashnote-reminders", "浮记提醒", "Obsidian 运行期间按周期提醒你留下当下记录。", (section) => {
      const toggle = this.addToggle(section, "提醒我写浮记", "关闭后不再按周期提醒。", "flashnoteReminderEnabled");
      const options = this.dependentGroup(section, "flashnoteReminderEnabled", toggle, this.plugin.settings.flashnoteReminderEnabled);
      this.addNumber(options, "提醒间隔", "两次提醒之间的分钟数。", "flashnoteReminderMinutes", 1, 1440, 5);
      this.addText(options, "补充提示", "显示在轮换提醒语之后。", "flashnoteReminderText");
      this.addPhraseEditor(options, "浮记提醒词库", "每次按本地顺序轮换。", "flashnoteReportPhrases", DEFAULT_SETTINGS.flashnoteReportPhrases);
    });
    this.section(parent, "global-flashnote-shortcut", "全局闪念快捷键", "在其他程序前台时直接唤出浮记小窗。", (section) => {
      const shortcut = this.createSetting(section, "快捷键组合", "使用修饰键与一个主键，例如 Alt+Q 或 Ctrl+Alt+F。", "globalFlashnoteShortcut");
      let inputValue = this.plugin.settings.globalFlashnoteShortcut;
      shortcut.addText((input) => {
        input.setValue(inputValue);
        shortcut.addButton((button) => button.setButtonText("修改").onClick(async () => {
          const accepted = await this.plugin.updateGlobalFlashnoteShortcut(input.getValue());
          inputValue = this.plugin.settings.globalFlashnoteShortcut;
          input.setValue(inputValue);
          if (accepted) new Notice(`全局闪念快捷键已改为 ${inputValue}。`, 3000);
          renderStatus();
        }));
      });
      const enabled = this.createSetting(section, "启用全局闪念快捷键", "关闭后只停用系统级快捷键，不影响 Obsidian 的“新建闪念”命令。", "globalFlashnoteShortcutEnabled");
      enabled.addToggle((toggle) => toggle.setValue(this.plugin.settings.globalFlashnoteShortcutEnabled).onChange(async (value) => {
        const accepted = await this.plugin.setGlobalFlashnoteShortcutEnabled(value);
        toggle.setValue(accepted ? value : false);
        renderStatus();
      }));
      const status = section.createDiv("smart-homepage-muted");
      const renderStatus = () => {
        const current = this.plugin.globalFlashnoteShortcutStatus();
        status.setText(!current.supported ? "当前平台暂不支持" : current.registered ? `✓ 已注册 · ${current.accelerator}` : "未注册");
      };
      renderStatus();
    });
    this.section(parent, "global-thought-shortcut", "全局思论快捷键", "在其他程序前台时唤出思论启动器，搜索、新建或恢复驻留思论。", (section) => {
      const shortcut = this.createSetting(section, "快捷键组合", "默认 Alt+Shift+W，可修改为其他未占用的组合。", "globalThoughtShortcut");
      shortcut.addText((input) => {
        input.setValue(this.plugin.settings.globalThoughtShortcut);
        shortcut.addButton((button) => button.setButtonText("修改").onClick(async () => {
          await this.plugin.updateGlobalThoughtShortcut(input.getValue());
          input.setValue(this.plugin.settings.globalThoughtShortcut);
          renderStatus();
        }));
      });
      this.createSetting(section, "启用全局思论快捷键", "关闭后仍可通过工作台的思论入口打开桌面草稿本。", "globalThoughtShortcutEnabled")
        .addToggle((toggle) => toggle.setValue(this.plugin.settings.globalThoughtShortcutEnabled).onChange(async (value) => {
          toggle.setValue(await this.plugin.setGlobalThoughtShortcutEnabled(value) ? value : false);
          renderStatus();
        }));
      const status = section.createDiv("smart-homepage-muted");
      const renderStatus = () => {
        const current = this.plugin.globalThoughtShortcutStatus();
        status.setText(!current.supported ? "当前平台暂不支持独立桌面窗" : current.registered ? `✓ 已注册 · ${current.accelerator}` : "未注册");
      };
      renderStatus();
    });
    this.section(parent, "focus", "专注", "默认只保留最常改的模式、时长和浮窗；细节设置按需展开。", (section) => {
      this.addFocusFontSetting(section, "正文字体", "统一应用于启动、计时与结算界面的标题、任务名、说明、按钮和备注。", "focusFontCjk", DEFAULT_FOCUS_CJK_FONT,
        FOCUS_BODY_FONT_PRESETS.map(preset => [preset.family, preset.label] as [string, string]));
      this.addFocusFontSetting(section, "数字字体", "统一应用于计时、时长参数、累计时长与圆环数字；数字保持等宽对齐。", "focusFontNumeric", DEFAULT_FOCUS_NUMERIC_FONT,
        FOCUS_NUMERIC_FONT_PRESETS.map(preset => [preset.family, preset.label] as [string, string]));
      const legacyFontCompatibility = section.createDiv({ cls: "sws-focus-legacy-font-compatibility" });
      legacyFontCompatibility.hidden = true;
      this.createSetting(legacyFontCompatibility, "旧专注标题字体（兼容）", "", "focusFontDisplay");
      this.createSetting(legacyFontCompatibility, "旧专注数字字体（兼容）", "", "focusFontLatin");

      this.addDropdown(section, "默认模式", "记住上次使用，或固定为经典、轮次、正向。", "focusDefaultMode", {
        last: "记住上次使用", classic: "经典", pomodoro: "轮次", stopwatch: "正向"
      });
      this.addNumber(section, "经典目标时长", "经典模式的目标分钟数。", "focusClassicMinutes", 1, 360, 1);
      this.addNumber(section, "轮次专注时长", "每轮专注分钟数。", "focusPomodoroMinutes", 1, 360, 1);
      this.addToggle(section, "桌面专注浮窗", "桌面端在其他应用上方显示专注控制。", "focusFloatEnabled");
      this.createSetting(section, "默认启动形态", "首次选择的初始形态；此后自动回到最近主动选择的缩略窗。主动更改这里会重设缩略窗记忆。", "focusFloatDefaultDensity")
        .addDropdown((dropdown) => dropdown
          .addOptions({ compact: "横向", sidebar: "纵向", orb: "圆形" })
          .setValue(this.plugin.settings.focusFloatDefaultDensity === "standard" ? "compact" : this.plugin.settings.focusFloatDefaultDensity)
          .onChange(async (value) => {
            this.plugin.settings.focusFloatDefaultDensity = value as SmartHomepageSettings["focusFloatDefaultDensity"];
            if (value === "compact" || value === "sidebar" || value === "orb") {
              this.plugin.settings.focusFloatLastMiniDensity = value;
              this.plugin.settings.focusFloatDensity = value;
            }
            await this.persistSettings();
            this.plugin.refreshFocusPresentation();
          }));
      this.createSetting(section, "当前浮窗布局", "切换布局，之后自动记住此选择。", "focusFloatDensity")
        .addDropdown((dropdown) => dropdown
          .addOptions({ compact: "横向", sidebar: "纵向", orb: "圆形" })
          .setValue(this.plugin.settings.focusFloatDensity === "standard" ? this.plugin.settings.focusFloatLastMiniDensity : this.plugin.settings.focusFloatDensity)
          .onChange(async (value) => {
            this.plugin.settings.focusFloatDensity = value as SmartHomepageSettings["focusFloatDensity"];
            if (value === "compact" || value === "sidebar" || value === "orb")
              this.plugin.settings.focusFloatLastMiniDensity = value;
            await this.persistSettings();
            this.plugin.refreshFocusPresentation();
          }));


      const timerDimensionSlider = (setting: Setting, key: FocusTimerDimension) => {
        const { min, max, initial } = FOCUS_TIMER_DIMENSIONS[key];
        setting.setDesc(`${min}–${max} px，默认 ${initial} px。`);
        setting.addSlider(slider => {
          const value = normalizeFocusTimerDimension(key, this.plugin.settings[key]);
          const output = setting.controlEl.createSpan({ text: `${value} px`, cls: "sws-orb-size-readout" });
          slider.setLimits(min, max, 1).setValue(value).onChange(size => {
            this.plugin.settings[key] = size;
            output.setText(`${size} px`);
          });
          slider.sliderEl.addEventListener("change", handleAsyncAction(async () => {
            if (await this.persistSettings()) this.plugin.refreshFocusPresentation();
          }));
        });
      };
      timerDimensionSlider(this.createSetting(section, "横向计时窗长度", "", "focusCompactWidth"), "focusCompactWidth");
      timerDimensionSlider(this.createSetting(section, "纵向计时窗高度", "", "focusSidebarHeight"), "focusSidebarHeight");
      const orbSizeSetting = this.createSetting(section, "番茄钟圆环大小（48–120px）", "普通设置；仅影响极简圆球模式，默认 60px。修改后松开滑块应用至悬浮窗，横窗与竖窗大小不变。", "focusOrbSize");
      orbSizeSetting.addSlider((slider) => {
        const output = orbSizeSetting.controlEl.createSpan({ text: `${this.plugin.settings.focusOrbSize} px`, cls: "sws-orb-size-readout" });
        slider.setLimits(48, 120, 2).setValue(this.plugin.settings.focusOrbSize).onChange((size) => {
          this.plugin.settings.focusOrbSize = size;
          output.setText(`${size} px`);
        });
        slider.sliderEl.addEventListener("change", handleAsyncAction(async () => {
          if (await this.persistSettings()) this.plugin.refreshFocusPresentation();
        }));
      });
      this.createSetting(section, "圆环进度跟随 Obsidian 主题色", "默认开启。关闭后使用高级设置中的独立进度、轨道和底色；自定义颜色会保留。", "focusOrbFollowTheme")
        .addToggle((toggle) => toggle.setValue(this.plugin.settings.focusOrbFollowTheme).onChange(async (value) => {
          this.plugin.settings.focusOrbFollowTheme = value;
          if (await this.persistSettings()) this.plugin.refreshFocusPresentation();
        }));

      const orbAdvanced = this.settingsAdvancedGroup(section, "高级圆环外观", "尺寸之外的细节：无外轨、双轨间距、端点、数字大小和颜色。使用原生 60px SVG 坐标。");
      this.createSetting(orbAdvanced, "圆环外观参数", "默认采用已确认的 SW-038 无外环方案。所有修改只影响极简圆球，不会改写专注记录。", "focusOrbAppearance")
        .addButton((button) => button.setButtonText("恢复推荐外观").onClick(async () => {
          this.plugin.settings.focusOrbAppearance = { ...DEFAULT_FOCUS_ORB_APPEARANCE };
          if (await this.persistSettings()) {
            this.plugin.refreshFocusPresentation();
            this.update();
          }
        }));
      const updateOrb = async (): Promise<void> => {
        if (await this.persistSettings()) this.plugin.refreshFocusPresentation();
      };
      new Setting(orbAdvanced).setName("显示外层细轨").setDesc("默认关闭；关闭后不会绘制外轨 SVG。")
        .addToggle((toggle) => toggle.setValue(this.plugin.settings.focusOrbAppearance.outerVisible).onChange(async (value) => {
          this.plugin.settings.focusOrbAppearance = { ...this.plugin.settings.focusOrbAppearance, outerVisible: value };
          await updateOrb();
        }));
      const orbNumber = (key: "innerRadius" | "innerStroke" | "outerRadius" | "outerStroke" | "angularGapDegrees" | "unfilledTrackOpacity" | "clockRequestedSize" | "clockWeight" | "clockVisualCenterY" | "iconSize" | "iconTop" | "bubbleTailSize",
        name: string, min: number, max: number, step: number, unit = "px"): void => {
        const setting = new Setting(orbAdvanced).setName(name);
        const field = setting.controlEl.createEl("input", { type: "range", attr: { "aria-label": name } });
        field.min = String(min); field.max = String(max); field.step = String(step);
        field.value = String(this.plugin.settings.focusOrbAppearance[key]);
        const output = setting.controlEl.createSpan({ text: `${field.value} ${unit}` });
        const applyValue = () => {
          const numeric = Number(field.value);
          this.plugin.settings.focusOrbAppearance = { ...this.plugin.settings.focusOrbAppearance, [key]: numeric };
          output.setText(`${numeric} ${unit}`);
          this.plugin.refreshFocusPresentation();
        };
        field.addEventListener("input", applyValue);
        field.addEventListener("change", () => { void updateOrb(); });
      };
      orbNumber("innerRadius", "内轨半径", 21, 26.2, .1);
      orbNumber("innerStroke", "内轨线宽", 1.5, 5.6, .1);
      orbNumber("outerRadius", "外轨半径（启用时）", 26.8, 28.8, .1);
      orbNumber("outerStroke", "外轨线宽（启用时）", .4, 2.8, .1);
      orbNumber("angularGapDegrees", "顶部缺口角度", 0, 54, 1, "°");
      orbNumber("unfilledTrackOpacity", "空轨不透明度", 0, 100, 5, "%");
      orbNumber("clockRequestedSize", "数字请求字号（自动适配）", 12, 18, .5);
      orbNumber("clockWeight", "数字字重", 500, 800, 50, "");
      orbNumber("clockVisualCenterY", "数字纵向中心", 30, 42, .5);
      orbNumber("iconSize", "番茄图标尺寸", 8, 16, .5);
      orbNumber("iconTop", "番茄顶部位置", 10, 22, .5);
      orbNumber("bubbleTailSize", "气泡根大小", 6, 18, 1);
      const orbColor = (key: "progressColor" | "trackColor" | "outerColor" | "faceColor", name: string) => {
        const setting = new Setting(orbAdvanced).setName(name);
        const input = setting.controlEl.createEl("input", { type: "color", attr: { "aria-label": name } });
        input.value = this.plugin.settings.focusOrbAppearance[key];
        input.addEventListener("input", () => {
          this.plugin.settings.focusOrbAppearance = { ...this.plugin.settings.focusOrbAppearance, [key]: input.value };
          this.plugin.refreshFocusPresentation();
        });
        input.addEventListener("change", () => { void updateOrb(); });
      };
      orbColor("progressColor", "进度颜色（自定义模式）");
      orbColor("trackColor", "空轨颜色（自定义模式）");
      orbColor("outerColor", "外轨颜色（自定义模式）");
      orbColor("faceColor", "圆面颜色（自定义模式）");
      const displayAdvanced = this.settingsAdvancedGroup(section, "显示细节", "仅保留专注图标；字体已统一在上方设置。");
      this.createSetting(displayAdvanced, "专注图标", "用于专注启动器与桌面浮窗；留空可隐藏。", "focusDisplayGlyph")
        .addText((text) => text
          .setPlaceholder("🍅")
          .setValue(this.plugin.settings.focusDisplayGlyph)
          .onChange(async (value) => {
            this.plugin.settings.focusDisplayGlyph = normalizeFocusDisplayGlyph(value);
            await this.persistSettings();
            this.plugin.refreshFocusPresentation();
          }));

      const floatAdvanced = this.settingsAdvancedGroup(section, "浮窗细节", "置顶、位置记忆与侧边竖窗停靠。");
      this.addToggle(floatAdvanced, "浮窗默认置顶", "使用系统级置顶，可在浮窗内临时切换。", "focusFloatTopmost");
      this.addToggle(floatAdvanced, "记住浮窗位置", "恢复到上次使用的屏幕位置。", "focusFloatRememberPosition");
      this.createSetting(floatAdvanced, "侧边停靠", "竖窗模式贴在当前屏幕左侧或右侧。", "focusFloatDockSide")
        .addDropdown((dropdown) => dropdown
          .addOptions({ left: "左侧", right: "右侧" })
          .setValue(this.plugin.settings.focusFloatDockSide)
          .onChange(async (value) => {
            this.plugin.settings.focusFloatDockSide = value as SmartHomepageSettings["focusFloatDockSide"];
            await this.persistSettings();
            this.plugin.refreshFocusPresentation();
          }));

      const stopwatchAdvanced = this.settingsAdvancedGroup(section, "正向计时 · 参考进度与休息提醒", "圆球参考进度独立于每 10 分钟的历史时间印记；达到参考时长不结束计时。提醒不强制打断。");
      this.addNumber(stopwatchAdvanced, "圆球参考时长", "正向计时以本次有效专注时长为进度基准；仅影响圆球显示，不会自动完成待办或结束专注。", "focusStopwatchReferenceMinutes", 1, 360, 5);
      this.addNumber(stopwatchAdvanced, "起身提醒间隔", "累计有效专注分钟数，默认 45；0 为关闭。", "focusStopwatchStandMinutes", 0, 360, 5);
      this.addNumber(stopwatchAdvanced, "休息提醒间隔", "累计有效专注分钟数，默认 90；0 为关闭。", "focusStopwatchRestMinutes", 0, 360, 5);

      mountSmartFocusSettings({
        smartFocusEnabled: this.createSetting(section, smartLabels.smartFocusEnabled[0], smartLabels.smartFocusEnabled[1], "smartFocusEnabled"),
        smartFocusCatalog: this.createSetting(section, smartLabels.smartFocusCatalog[0], smartLabels.smartFocusCatalog[1], "smartFocusCatalog"),
        smartFocusGraceMs: this.createSetting(section, smartLabels.smartFocusGraceMs[0], smartLabels.smartFocusGraceMs[1], "smartFocusGraceMs"),
        smartFocusBrowserKey: this.createSetting(section, smartLabels.smartFocusBrowserKey[0], smartLabels.smartFocusBrowserKey[1], "smartFocusBrowserKey"),
        focusJournalMode: this.createSetting(section, smartLabels.focusJournalMode[0], smartLabels.focusJournalMode[1], "focusJournalMode"),
      }, () => this.plugin.settings, {
        save: (patch, beforeSave) => this.plugin.updateFocusProductSettings(patch, beforeSave),
        status: () => this.plugin.smartFocusBrowserStatus(),
        resourceTodoReferences: id => this.plugin.smartFocusResourceTodoReferences(id),
        templateTodoReferences: id => this.plugin.smartFocusTemplateTodoReferences(id),
        deleteResourceReferences: (id, persistCatalog) => this.plugin.smartFocusDeleteResourceReferences(id, persistCatalog),
        resourceDeletionBlocked: () => {
          try { return Boolean(this.plugin.focusController.active); }
          catch { return true; }
        }
      });
      const roundAdvanced = this.settingsAdvancedGroup(section, "轮次与自动行为", "休息时长、长休周期与自动续接。");
      this.addNumber(roundAdvanced, "短休时长", "分钟，范围 1–360。", "focusShortBreakMinutes", 1, 360, 1);
      this.addNumber(roundAdvanced, "长休时长", "分钟，范围 1–360。", "focusLongBreakMinutes", 1, 360, 1);
      this.addNumber(roundAdvanced, "长休周期", "完成多少轮专注后进入长休。", "focusLongBreakEvery", 1, 12, 1);
      this.addToggle(roundAdvanced, "自动开始休息", "默认关闭；到点始终不会强制结束专注。", "focusAutoStartBreak");
      this.addToggle(roundAdvanced, "休息后自动开始下一轮", "默认关闭；关闭时由你主动开始下一轮。", "focusAutoStartNext");
    });
    this.section(parent, "global-focus-shortcut", "全局专注快捷键", "在其他程序前台时直接唤出专注启动器或当前专注控制。", (section) => {
      const shortcut = this.createSetting(section, "快捷键组合", "桌面端默认 Alt+L；注册失败不会影响工作台内的专注入口。", "globalFocusShortcut");
      shortcut.addText((input) => input.setValue(this.plugin.settings.globalFocusShortcut));
      shortcut.addButton((button) => button.setButtonText("修改").onClick(async () => {
        await this.plugin.updateGlobalFocusShortcut(shortcut.controlEl.querySelector<HTMLInputElement>("input")?.value ?? "");
      }));
      this.createSetting(section, "启用全局专注快捷键", "关闭后只停用系统级快捷键，不影响 Smart WorkSpace 内的专注入口。", "globalFocusShortcutEnabled")
        .addToggle((toggle) => toggle.setValue(this.plugin.settings.globalFocusShortcutEnabled).onChange(async (value) => {
          toggle.setValue(await this.plugin.setGlobalFocusShortcutEnabled(value) ? value : false);
        }));
    });
    this.section(parent, "review-reminders", "审议提醒", "每天在指定时间检查是否有决议需要审议。", (section) => {
      const toggle = this.addToggle(section, "提醒我审议决议", "关闭后不再检查待审议决议。", "reviewReminderEnabled");
      const options = this.dependentGroup(section, "reviewReminderEnabled", toggle, this.plugin.settings.reviewReminderEnabled);
      this.addTime(options, "提醒时间", "每天检查的本地时间。", "reviewReminderTime");
      this.addText(options, "补充提示", "显示在轮换提醒语之后。", "reviewReminderText");
      this.addToggle(options, "每日只提醒一次", "避免同一天重复提醒。", "reviewReminderOncePerDay");
      this.addPhraseEditor(options, "审议提醒词库", "每行一句。", "reviewReportPhrases", DEFAULT_SETTINGS.reviewReportPhrases);
    });
    this.section(parent, "todo-reminders", "待办提醒", "待办到达设定时间后发出提醒。", (section) => {
      const toggle = this.addToggle(section, "提醒到期待办", "关闭后不再检查待办提醒时间。", "todoReminderEnabled");
      const options = this.dependentGroup(section, "todoReminderEnabled", toggle, this.plugin.settings.todoReminderEnabled);
      this.addDropdown(options, "提醒方式", "系统通知、邮件，或两种方式同时发送。邮件提醒仅在 Obsidian 运行时执行。", "todoReminderChannel", { system: "系统通知", email: "仅邮件", both: "系统通知 + 邮件" });
      this.addPhraseEditor(options, "待办提醒词库", "每行一句。", "todoReportPhrases", DEFAULT_SETTINGS.todoReportPhrases);
    });
    this.section(parent, "email-reminders", "邮件提醒", "使用本机 SMTP 给自己发送待办提醒；适配 QQ、网易 163/126，也支持自定义 SMTP。", (section) => this.addMailReminderSettings(section));
    this.section(parent, "notification-tone", "提醒口吻", "统一控制三类提醒中的称呼。", (section) => {
      this.addText(section, "提醒称呼", "默认：你好。", "reportAddress");
    });
    this.section(parent, "system-notifications", "系统通知", "优先使用 Windows 通知；不可用时会回到 Obsidian 内提示。", (section) => {
      this.addToggle(section, "优先使用系统通知", "关闭后只在 Obsidian 内显示提醒。", "useSystemNotifications");
      this.addText(section, "通知名称", "显示在 Windows 通知顶部。", "notificationAppName");
      this.addNotificationImage(section);
      new Setting(section).setName("通知诊断").setDesc("发送一条测试通知，不切换当前工作区。")
        .addButton((button) => button.setButtonText("发送测试").onClick(() => void this.plugin.testNotification()));
    });
    this.section(parent, "feedback", "成就与历史反馈", "从真实完成、Streak 和项目推进中形成克制反馈。", (section) => {
      this.addToggle(section, "启用反馈层", "显示评级、Streak、项目推进和真实结项反馈。", "feedbackEnabled", true);
      this.addToggle(section, "记录机器事件", "重要阶段与成就写入 .smart-workspace 机器事件账本；正文库不再保存机器年表。", "writeJourney", true);
      const achievementToggle = this.addToggle(section, "启用成就系统", "显示长期目标和当前进度，并记录新达成。", "achievementEnabled", true);
      const achievementOptions = this.dependentGroup(section, "achievementEnabled", achievementToggle, this.plugin.settings.achievementEnabled);
      this.addToggle(achievementOptions, "显示未达成成就", "同时显示尚未达成的条件和当前进度。", "showLockedAchievements", true);
      this.addDropdown(section, "反馈动画", "只控制短促状态过渡，并遵循系统减少动态效果。", "feedbackAnimation", {
        off: "关闭", subtle: "轻微", moderate: "适中"
      }, true);
    });
  }

  private addMailReminderSettings(parent: HTMLElement): void {
    let credentialStatus: HTMLElement | null = null;
    let providerSummary: HTMLElement | null = null;
    let authInput: HTMLInputElement | null = null;
    const customRows: Setting[] = [];

    const updateCredentialStatus = (): void => {
      if (!credentialStatus) return;
      const status = this.plugin.mailCredentialStatus();
      credentialStatus.removeClass("is-valid", "is-invalid");
      if (!status.storageAvailable) {
        credentialStatus.addClass("is-invalid");
        credentialStatus.setText("当前 Electron 环境无法使用系统安全存储；不会保存明文授权码，邮件提醒已不可用。");
        return;
      }
      if (status.saved) {
        credentialStatus.addClass("is-valid");
        const savedAt = status.updatedAt ? new Date(status.updatedAt).toLocaleString() : "";
        credentialStatus.setText(savedAt ? `授权码已使用系统安全存储加密 · ${savedAt}` : "授权码已使用系统安全存储加密保存。");
      } else {
        credentialStatus.setText("尚未保存与当前发件配置匹配的授权码。QQ/网易请填写客户端授权码，而不是邮箱登录密码。");
      }
    };

    const updateProviderPresentation = (): void => {
      const providerId = this.plugin.settings.mailProvider;
      const custom = providerId === "custom";
      customRows.forEach((row) => row.settingEl.toggle(custom));
      if (providerSummary) {
        const resolved = resolveSmtpConfiguration(this.plugin.settings);
        const preset = providerId === "custom" ? null : MAIL_PROVIDER_PRESETS[providerId];
        const security = resolved.security === "ssl" ? "SSL/TLS" : "STARTTLS";
        providerSummary.setText(custom
          ? `当前服务器：${resolved.host || "未填写"}:${resolved.port} · ${security}`
          : `${preset?.help ?? ""} 服务器：${resolved.host}:${resolved.port} · ${security}`);
      }
      updateCredentialStatus();
    };

    const provider = this.createSetting(parent, "邮箱服务商", "选择常用邮箱可自动填写 SMTP 服务器；自定义模式用于其他邮箱。", "mailProvider");
    provider.addDropdown((dropdown) => dropdown
      .addOptions({ qq: "QQ 邮箱", netease163: "网易 163 邮箱", netease126: "网易 126 邮箱", custom: "自定义 SMTP" })
      .setValue(this.plugin.settings.mailProvider)
      .onChange(async (value) => {
        this.plugin.settings.mailProvider = value as SmartHomepageSettings["mailProvider"];
        await this.persistSettings();
        updateProviderPresentation();
      }));
    providerSummary = provider.descEl.createDiv("sws-mail-provider-summary");

    const sender = this.createSetting(parent, "发件邮箱", "例如 name@qq.com 或 name@163.com；常用邮箱会同时以此作为 SMTP 用户名。", "mailSenderAddress");
    sender.addText((input) => input.setPlaceholder("name@qq.com").setValue(this.plugin.settings.mailSenderAddress).onChange((value) => {
      this.plugin.settings.mailSenderAddress = value.trim();
      this.scheduleSave();
      updateCredentialStatus();
    }));

    const recipient = this.createSetting(parent, "收件邮箱", "留空则发送给发件邮箱本身；也可以填写另一个自己的邮箱。", "mailRecipientAddress");
    recipient.addText((input) => input.setPlaceholder("留空 = 发件邮箱").setValue(this.plugin.settings.mailRecipientAddress).onChange((value) => {
      this.plugin.settings.mailRecipientAddress = value.trim();
      this.scheduleSave();
    }));

    const host = this.createSetting(parent, "SMTP 服务器", "自定义邮箱的 SMTP 主机名。", "mailSmtpHost");
    host.addText((input) => input.setPlaceholder("smtp.example.com").setValue(this.plugin.settings.mailSmtpHost).onChange((value) => {
      this.plugin.settings.mailSmtpHost = value.trim();
      this.scheduleSave();
      updateProviderPresentation();
    }));
    customRows.push(host);

    const port = this.createSetting(parent, "SMTP 端口", "SSL/TLS 常用 465，STARTTLS 常用 587。", "mailSmtpPort");
    port.addText((input) => {
      input.inputEl.type = "number";
      input.inputEl.min = "1";
      input.inputEl.max = "65535";
      input.setValue(String(this.plugin.settings.mailSmtpPort)).onChange((value) => {
        const parsed = Number(value);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) return;
        this.plugin.settings.mailSmtpPort = parsed;
        this.scheduleSave();
        updateProviderPresentation();
      });
    });
    customRows.push(port);

    const security = this.createSetting(parent, "SMTP 加密", "优先使用 SSL/TLS；仅当服务商明确要求时使用 STARTTLS。", "mailSmtpSecurity");
    security.addDropdown((dropdown) => dropdown
      .addOptions({ ssl: "SSL/TLS", starttls: "STARTTLS" })
      .setValue(this.plugin.settings.mailSmtpSecurity)
      .onChange(async (value) => {
        this.plugin.settings.mailSmtpSecurity = value as SmartHomepageSettings["mailSmtpSecurity"];
        await this.persistSettings();
        updateProviderPresentation();
      }));
    customRows.push(security);

    const username = this.createSetting(parent, "SMTP 用户名", "自定义 SMTP 可单独指定登录名；留空则使用发件邮箱。", "mailSmtpUsername");
    username.addText((input) => input.setPlaceholder("留空 = 发件邮箱").setValue(this.plugin.settings.mailSmtpUsername).onChange((value) => {
      this.plugin.settings.mailSmtpUsername = value.trim();
      this.scheduleSave();
      updateCredentialStatus();
    }));
    customRows.push(username);

    const credential = new Setting(parent).setName("邮箱授权码").setDesc("只接受客户端授权码 / SMTP 专用密码。输入框不会回显已保存内容，也不会把明文写入 data.json。");
    credential.settingEl.addClass("sws-mail-credential-setting");
    credential.addText((input) => {
      authInput = input.inputEl;
      input.inputEl.type = "password";
      input.inputEl.autocomplete = "new-password";
      input.setPlaceholder("输入新的授权码");
    });
    credential.addButton((button) => button.setButtonText("安全保存").onClick(async () => {
      const value = authInput?.value ?? "";
      try {
        await this.plugin.saveMailAuthorizationCode(value);
        if (authInput) authInput.value = "";
        new Notice("邮箱授权码已使用系统安全存储加密保存。", 5000);
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error), 7000);
      }
      updateCredentialStatus();
    }));
    addSettingIconButton(credential, { icon: "trash-2", label: "清除已保存授权码", onClick: async () => {
      await this.plugin.clearMailAuthorizationCode();
      if (authInput) authInput.value = "";
      updateCredentialStatus();
    } });
    credentialStatus = credential.descEl.createDiv("smart-homepage-path-status sws-mail-credential-status");

    const test = new Setting(parent).setName("邮件连接测试").setDesc("使用当前配置和已保存授权码给收件邮箱发送一封测试邮件。不会修改任何待办。");
    test.addButton((button) => button.setButtonText("发送测试邮件").onClick(async () => {
      button.setDisabled(true);
      try {
        await this.persistSettings();
        await this.plugin.testMailReminder();
      } catch (error) {
        new Notice(`测试邮件发送失败：${error instanceof Error ? error.message : String(error)}`, 8000);
      } finally {
        button.setDisabled(false);
        updateCredentialStatus();
      }
    }));

    updateProviderPresentation();
  }

  private revokeQuickCapturePreviewUrl(): void {
    if (!this.quickCapturePreviewUrl) return;
    URL.revokeObjectURL(this.quickCapturePreviewUrl);
    this.quickCapturePreviewUrl = "";
  }

  private renderAdvanced(parent: HTMLElement): void {
    this.section(parent, "maintenance", "设置维护", "维护操作集中在这里，导入和恢复默认前都会再次确认。", (section) => {
      this.addToggle(section, "记录本地使用轨迹", "仅在 Vault 内记录匿名化的界面与操作事件，用于后续分析使用习惯；不记录正文、待办文本、项目名或专注备注。", "interactionTraceEnabled");
      new Setting(section).setName("导出设置").setDesc("下载一份 JSON 配置备份。")
        .addButton((button) => button.setButtonText("导出").onClick(() => this.exportSettings()));
      new Setting(section).setName("导入设置").setDesc("从 Smart WorkSpace JSON 配置恢复。")
        .addButton((button) => button.setButtonText("选择文件").onClick(() => this.importSettings()));
      new Setting(section).setName("恢复全部默认设置").setDesc("清除当前自定义设置；不会删除日记、项目或其他 Vault 文件。")
        .addButton((button) => button.setButtonText("恢复默认").setDestructive().onClick(() => this.confirmResetAll()));
    });
    this.section(parent, "compatibility", "兼容状态", "历史字段和运行时自动状态继续保留兼容，但不再作为用户设置逐项展示。", (section) => {
      const placements = Object.values(SETTING_PLACEMENTS);
      const legacy = placements.filter((placement) => placement.exposure === "legacy").length;
      const automatic = placements.filter((placement) => placement.exposure === "automatic").length;
      const workspace = placements.filter((placement) => placement.exposure === "workspace-control").length;
      const summary = section.createDiv("sws-settings-compatibility-summary");
      summary.createEl("strong", { text: "兼容层正常" });
      summary.createSpan({ text: `历史兼容 ${legacy} 项 · 自动维护 ${automatic} 项 · 页面内控制 ${workspace} 项` });
      summary.createDiv({ text: "这些字段不会占用日常设置页面；需要迁移时仍由系统按原值读取。", cls: "setting-item-description" });
    });
  }

  private addTodayProgressWeights(parent: HTMLElement): void {
    const setting = this.createSetting(parent, "今日总进度 · 承诺权重", "今日要事代表明确承诺；项目推进与习惯仍按各自事实计入。普通待办只是库存，不因未清空而降低完成度。子待办只计算所属事项的完成度，不会增加事项权重。", "todayProgressWeights");
    this.plugin.settings.todayProgressWeights.normalTodos = 0;
    const fields: Array<["keyTasks" | "projectPlans" | "habits", string]> = [
      ["keyTasks", "今日要事 · 承诺"], ["projectPlans", "项目推进"], ["habits", "习惯"]
    ];
    const inputs = fields.map(([key, label]) => {
      const input = setting.controlEl.createEl("input", { type: "number", attr: { min: "0", max: "100", step: "0.5", "aria-label": label } });
      input.value = String(this.plugin.settings.todayProgressWeights[key]);
      input.addEventListener("change", () => {
        const previous = this.plugin.settings.todayProgressWeights[key];
        const value = Math.max(0, Math.min(100, Number(input.value) || 0));
        this.plugin.settings.todayProgressWeights[key] = value;
        if (fields.every(([field]) => this.plugin.settings.todayProgressWeights[field] === 0)) {
          this.plugin.settings.todayProgressWeights[key] = previous;
          input.value = String(previous);
          new Notice("至少保留一种大于 0 的承诺权重。");
          update();
          return;
        }
        input.value = String(value);
        void this.persistSettings();
        void this.plugin.refreshHomepageModules(["today-todos"]);
      });
      return input;
    });
    setting.descEl.createSpan({ text: "普通待办 · 库存 · 不计入完成度", cls: "smart-today-progress-weight-policy" });
    const total = setting.descEl.createSpan({ cls: "smart-today-progress-weight-total" });
    const update = () => total.setText(`当前承诺系数合计 ${inputs.reduce((sum, input) => sum + (Number(input.value) || 0), 0)}`);
    inputs.forEach((input) => input.addEventListener("input", update));
    update();
  }

  private section(parent: HTMLElement, id: string, title: string, desc: string, render: (section: HTMLElement) => void): void {
    const category = settingsCategoryForSection(id) ?? this.renderingCategory ?? "common";
    const section = (this.categoryPanes.get(category) ?? parent).createDiv("smart-homepage-settings-section");
    section.dataset.settingsSection = id;
    section.dataset.settingsSectionLabel = title;
    section.dataset.settingsSubpage = settingsSubpageForSection(id);
    const collapsed = COLLAPSED_SETTINGS_SECTIONS.has(id);
    let body = section;
    if (collapsed) {
      section.addClass("is-collapsible");
      const details = section.createEl("details", { cls: "sws-settings-section-details" });
      details.createEl("summary", { text: title });
      details.createEl("p", { text: desc, cls: "setting-item-description" });
      body = details.createDiv("sws-settings-section-body");
    } else {
      new Setting(section).setName(title).setHeading();
      section.createEl("p", { text: desc, cls: "setting-item-description" });
    }
    const previousSection = this.renderingSection;
    const previousCategory = this.renderingCategory;
    this.renderingCategory = category;
    this.renderingSection = id;
    render(body);
    this.renderingSection = previousSection;
    this.renderingCategory = previousCategory;
  }

  private settingsAdvancedGroup(parent: HTMLElement, label: string, description: string): HTMLElement {
    const details = parent.createEl("details", { cls: "sws-settings-advanced-group" });
    details.createEl("summary", { text: label });
    if (description) details.createDiv({ text: description, cls: "setting-item-description sws-settings-advanced-description" });
    return details.createDiv("sws-settings-advanced-body");
  }

  private createSetting<K extends keyof SmartHomepageSettings>(parent: HTMLElement, name: string, desc: string, key: K): Setting {
    const placement = SETTING_PLACEMENTS[key];
    if (placement.exposure !== "setting-tab" || placement.category !== this.renderingCategory || placement.section !== this.renderingSection) {
      throw new Error(`Setting placement mismatch: ${String(key)} expected ${placement.category}/${placement.section}, rendered ${this.renderingCategory}/${this.renderingSection}`);
    }
    const setting = new Setting(parent).setName(name).setDesc(desc);
    setting.settingEl.dataset.settingKey = String(key);
    setting.settingEl.dataset.settingsCategory = placement.category;
    setting.settingEl.dataset.settingsSection = placement.section;
    this.renderedSettingKeys.add(key);
    return setting;
  }

  private dependentGroup<K extends keyof SmartHomepageSettings>(parent: HTMLElement, key: K, owner: Setting, expanded: boolean): HTMLElement {
    const group = parent.createDiv("smart-homepage-settings-dependent");
    group.dataset.dependsOn = String(key);
    group.hidden = !expanded;
    group.id = `sws-settings-dependent-${String(key)}`;
    const controller = owner.controlEl.querySelector<HTMLElement>("[role='switch'], input");
    controller?.setAttr("aria-controls", group.id);
    controller?.setAttr("aria-expanded", String(expanded));
    owner.settingEl.addEventListener("sws-setting-change", (event) => {
      const value = Boolean((event as CustomEvent<boolean>).detail);
      group.hidden = !value;
      group.removeClass("is-search-revealed");
      controller?.setAttr("aria-expanded", String(value));
    });
    return group;
  }

  private addText<K extends keyof SmartHomepageSettings>(parent: HTMLElement, name: string, desc: string, key: K): void {
    this.createSetting(parent, name, desc, key).addText((input) => input
      .setValue(propertyText(this.plugin.settings[key]))
      .onChange((value) => {
        (this.plugin.settings[key]) = value as SmartHomepageSettings[K];
        this.scheduleSave();
      }));
  }

  private addLiveText<K extends "headerKicker" | "titlePrimary" | "titleSecondary" | "headerSubtitle" | "viewTitle" | "smartTitleFontFamily" | "smartWordmarkFontFamily" | "progressRingFontFamily">(parent: HTMLElement, name: string, desc: string, key: K): void {
    this.createSetting(parent, name, desc, key).addText((input) => input
      .setValue(this.plugin.settings[key])
      .onChange((value) => {
        this.plugin.settings[key] = value;
        this.updateAppearancePreview();
        this.scheduleSave(true);
      }));
  }

  private addToggle<K extends keyof SmartHomepageSettings>(parent: HTMLElement, name: string, desc: string, key: K, refresh = false): Setting {
    const setting = this.createSetting(parent, name, desc, key);
    setting.addToggle((toggle) => toggle
      .setValue(Boolean(this.plugin.settings[key]))
      .onChange(async (value) => {
        (this.plugin.settings[key]) = value as SmartHomepageSettings[K];
        setting.settingEl.dispatchEvent(new CustomEvent<boolean>("sws-setting-change", { detail: value }));
        await this.persistSettings();
        if (refresh) await this.plugin.refreshHomepage();
      }));
    return setting;
  }

  private addDropdown<K extends keyof SmartHomepageSettings>(parent: HTMLElement, name: string, desc: string, key: K, options: Record<string, string>, refresh = false): void {
    this.createSetting(parent, name, desc, key).addDropdown((dropdown) => {
      const entries = Object.entries(options);
      if (!entries.length) {
        dropdown.addOption("", "暂无可用选项").setValue("").setDisabled(true);
        return;
      }
      entries.forEach(([value, label]) => dropdown.addOption(value, label));
      let current = propertyText(this.plugin.settings[key]);
      if (!Object.prototype.hasOwnProperty.call(options, current)) {
        current = entries[0][0];
        (this.plugin.settings[key]) = current as SmartHomepageSettings[K];
        this.scheduleSave(refresh);
      }
      dropdown.setValue(current).onChange(async (value) => {
        (this.plugin.settings[key]) = value as SmartHomepageSettings[K];
        await this.persistSettings();
        if (refresh) await this.plugin.refreshHomepage();
      });
    });
  }

  private addFocusFontSetting(
    parent: HTMLElement,
    name: string,
    desc: string,
    key: "focusFontDisplay" | "focusFontCjk" | "focusFontLatin" | "focusFontNumeric",
    fallback: string,
    presets: Array<[string, string]>
  ): void {
    const setting = this.createSetting(parent, name, desc, key);
    setting.settingEl.addClass("sws-focus-font-setting");
    let input: HTMLInputElement | null = null;
    let presetSelect: HTMLSelectElement | null = null;
    const currentPreset = () => presets.some(([value]) => value === this.plugin.settings[key]) ? this.plugin.settings[key] : "__custom__";
    const commit = async (raw: string): Promise<void> => {
      const value = normalizeFocusFontFamily(raw, fallback);
      this.plugin.settings[key] = value;
      if (input) input.value = value;
      if (presetSelect) presetSelect.value = currentPreset();
      await this.persistSettings();
      this.plugin.refreshFocusPresentation();
    };
    setting.addDropdown((dropdown) => {
      presetSelect = dropdown.selectEl;
      presets.forEach(([value, label]) => dropdown.addOption(value, label));
      dropdown.addOption("__custom__", "自定义字体族…");
      dropdown.setValue(currentPreset()).onChange(async (value) => {
        if (value === "__custom__") { input?.focus(); return; }
        await commit(value);
      });
    });
    setting.addText((text) => {
      input = text.inputEl;
      text.setPlaceholder(fallback).setValue(this.plugin.settings[key]).onChange((value) => void commit(value));
      text.inputEl.setAttr("aria-label", `${name}自定义字体族`);
    });
    addSettingIconButton(setting, { icon: "reset", label: "恢复默认字体", onClick: () => commit(fallback) });
  }

  private addOpenMode(parent: HTMLElement, name: string, desc: string, key: "startupOpenMode" | "manualOpenMode"): void {
    this.addDropdown(parent, name, desc, key, {
      "replace-all": "替换全部标签",
      "replace-current": "替换当前标签",
      keep: "保留现有标签"
    } satisfies Record<SmartOpenMode, string>);
  }

  private addNumber<K extends keyof SmartHomepageSettings>(parent: HTMLElement, name: string, desc: string, key: K, min: number, max: number, step: number, refresh = false): void {
    const setting = this.createSetting(parent, name, desc, key);
    setting.addText((input) => {
      input.inputEl.type = "number";
      input.inputEl.min = String(min);
      input.inputEl.max = String(max);
      input.inputEl.step = String(step);
      input.setValue(propertyText(this.plugin.settings[key])).onChange((raw) => {
        const parsed = Number(raw);
        const inRange = Number.isFinite(parsed) && parsed >= min && parsed <= max;
        const value = key === "calendarMonthRecordPreviewLines"
          ? normalizeCalendarMonthRecordPreviewLines(parsed)
          : parsed;
        const valid = inRange && Number.isFinite(value) && value >= min && value <= max;
        input.inputEl.toggleClass("is-invalid", !valid);
        if (!valid) return;
        (this.plugin.settings[key]) = value as SmartHomepageSettings[K];
        input.setValue(String(value));
        this.scheduleSave(refresh);
      });
    });
  }

  private addTime(parent: HTMLElement, name: string, desc: string, key: "reviewReminderTime"): void {
    const setting = this.createSetting(parent, name, desc, key);
    const input = setting.controlEl.createEl("input", { type: "time" });
    input.value = this.plugin.settings[key];
    input.addEventListener("change", () => {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.value)) return;
      this.plugin.settings[key] = input.value;
      this.scheduleSave();
    });
  }


  private addHeaderBackgroundSettings(parent: HTMLElement): void {
    let opacitySetting: Setting | null = null;
    const mode = this.createSetting(parent, "题头背景", "只作用于主导航上方的题头区域；关闭时保持当前纸面式外观。", "headerBackgroundMode");
    mode.addDropdown((dropdown) => dropdown
      .addOptions({ hidden: "不显示", custom: "自定义图片" })
      .setValue(this.plugin.settings.headerBackgroundMode)
      .onChange(async (value) => {
        this.plugin.settings.headerBackgroundMode = value as SmartHomepageSettings["headerBackgroundMode"];
        await this.persistSettings();
        setting.settingEl.toggle(value === "custom");
        opacitySetting?.settingEl.toggle(value === "custom");
        await this.plugin.refreshHomepage();
      }));
    const setting = this.createSetting(parent, "题头背景图片", "从 Vault 选择图片；按原图显示，可用透明度降低干扰，不改变题头和导航尺寸。", "headerBackgroundImagePath");
    setting.settingEl.dataset.visibleWhenKey = "headerBackgroundMode";
    setting.settingEl.dataset.visibleWhenValue = "custom";
    let input: HTMLInputElement | null = null;
    let status: HTMLSpanElement | null = null;
    setting.addText((text) => {
      input = text.inputEl;
      input.readOnly = true;
      input.placeholder = "未选择背景图片";
      input.value = this.plugin.settings.headerBackgroundImagePath;
    });
    setting.addButton((button) => button.setButtonText(this.plugin.settings.headerBackgroundImagePath ? "更换图片" : "选择图片").onClick(() => {
      new VaultImageSuggestModal(this.app, handleAsyncAction(async (file) => {
        if (!isBrandingImagePath(file.path)) return;
        this.plugin.settings.headerBackgroundImagePath = normalizePath(file.path);
        this.plugin.settings.headerBackgroundMode = "custom";
        if (input) input.value = this.plugin.settings.headerBackgroundImagePath;
        status?.setText("");
        await this.persistSettings();
        await this.plugin.refreshHomepage();
        this.update();
      })).open();
    }));
    addSettingIconButton(setting, { icon: "reset", label: "移除题头背景", onClick: async () => {
      this.plugin.settings.headerBackgroundImagePath = "";
      this.plugin.settings.headerBackgroundMode = "hidden";
      await this.persistSettings();
      await this.plugin.refreshHomepage();
      this.update();
    } });
    status = setting.descEl.createSpan({ cls: "smart-branding-image-status" });
    const path = this.plugin.settings.headerBackgroundImagePath;
    status.setText(path && !(this.app.vault.getAbstractFileByPath(path) instanceof TFile) ? "当前背景图片不可用，将保持无背景。" : "");
    opacitySetting = this.createSetting(parent, "题头背景透明度", "0% 保持原图，100% 完全透明；默认 78%。", "headerBackgroundTransparency");
    opacitySetting.settingEl.dataset.visibleWhenKey = "headerBackgroundMode";
    opacitySetting.settingEl.dataset.visibleWhenValue = "custom";
    opacitySetting.addSlider((slider) => slider
      .setLimits(0, 100, 1)
      .setValue(this.plugin.settings.headerBackgroundTransparency)
      .onChange((value) => {
        this.plugin.settings.headerBackgroundTransparency = Math.min(100, Math.max(0, Math.round(value)));
        this.scheduleSave(true);
      }));
    addSettingIconButton(opacitySetting, { icon: "reset", label: "恢复默认 78%", onClick: async () => {
      this.plugin.settings.headerBackgroundTransparency = DEFAULT_SETTINGS.headerBackgroundTransparency;
      await this.persistSettings();
      await this.plugin.refreshHomepage();
      this.update();
    } });
    opacitySetting.settingEl.toggle(this.plugin.settings.headerBackgroundMode === "custom");
    setting.settingEl.toggle(this.plugin.settings.headerBackgroundMode === "custom");
  }

  private addMainlineBackgroundSettings(parent: HTMLElement): void {
    const mode = this.createSetting(parent, "今日主线背景", "关闭时使用默认紫灰背景；开启后从 Vault 选择一张图片作为今日主线 Hero 背景。", "mainlineBackgroundMode");
    mode.addDropdown((dropdown) => dropdown
      .addOptions({ hidden: "默认背景", custom: "自定义图片" })
      .setValue(this.plugin.settings.mainlineBackgroundMode)
      .onChange(async (value) => {
        this.plugin.settings.mainlineBackgroundMode = value as SmartHomepageSettings["mainlineBackgroundMode"];
        await this.persistSettings(true);
        this.update();
      }));

    const imageSetting = this.createSetting(parent, "主线背景图片", "从 Vault 选择图片。建议使用横向图片；图片只作为表现层，不改变主线数据。", "mainlineBackgroundImagePath");
    imageSetting.settingEl.dataset.visibleWhenKey = "mainlineBackgroundMode";
    imageSetting.settingEl.dataset.visibleWhenValue = "custom";
    let input: HTMLInputElement | null = null;
    let status: HTMLSpanElement | null = null;
    imageSetting.addText((text) => {
      input = text.inputEl;
      input.readOnly = true;
      input.placeholder = "未选择主线背景图片";
      input.value = this.plugin.settings.mainlineBackgroundImagePath;
    });
    imageSetting.addButton((button) => button.setButtonText(this.plugin.settings.mainlineBackgroundImagePath ? "更换图片" : "选择图片").onClick(() => {
      new VaultImageSuggestModal(this.app, handleAsyncAction(async (file) => {
        if (!isBrandingImagePath(file.path)) return;
        this.plugin.settings.mainlineBackgroundImagePath = normalizePath(file.path);
        this.plugin.settings.mainlineBackgroundMode = "custom";
        if (input) input.value = this.plugin.settings.mainlineBackgroundImagePath;
        status?.setText("");
        await this.persistSettings(true);
        this.update();
      })).open();
    }));
    addSettingIconButton(imageSetting, { icon: "reset", label: "恢复默认主线背景", onClick: async () => {
      this.plugin.settings.mainlineBackgroundMode = DEFAULT_SETTINGS.mainlineBackgroundMode;
      this.plugin.settings.mainlineBackgroundImagePath = DEFAULT_SETTINGS.mainlineBackgroundImagePath;
      this.plugin.settings.mainlineBackgroundTransparency = DEFAULT_SETTINGS.mainlineBackgroundTransparency;
      this.plugin.settings.mainlineBackgroundOverlayStrength = DEFAULT_SETTINGS.mainlineBackgroundOverlayStrength;
      this.plugin.settings.mainlineBackgroundFit = DEFAULT_SETTINGS.mainlineBackgroundFit;
      this.plugin.settings.mainlineBackgroundPosition = DEFAULT_SETTINGS.mainlineBackgroundPosition;
      this.plugin.settings.mainlineBackgroundFocalX = DEFAULT_SETTINGS.mainlineBackgroundFocalX;
      this.plugin.settings.mainlineBackgroundFocalY = DEFAULT_SETTINGS.mainlineBackgroundFocalY;
      this.plugin.settings.mainlineBackgroundZoom = DEFAULT_SETTINGS.mainlineBackgroundZoom;
      this.plugin.settings.mainlineBackgroundTextTone = DEFAULT_SETTINGS.mainlineBackgroundTextTone;
      await this.persistSettings(true);
      this.update();
    } });
    status = imageSetting.descEl.createSpan({ cls: "smart-branding-image-status" });
    const path = this.plugin.settings.mainlineBackgroundImagePath;
    status.setText(path && !(this.app.vault.getAbstractFileByPath(path) instanceof TFile) ? "当前主线背景图片不可用，将回退到默认背景。" : "");

    const transparency = this.createSetting(parent, "图片透明度", "0% 保持原图，100% 完全透明。默认 10%。", "mainlineBackgroundTransparency");
    transparency.settingEl.dataset.visibleWhenKey = "mainlineBackgroundMode";
    transparency.settingEl.dataset.visibleWhenValue = "custom";
    transparency.addSlider((slider) => slider
      .setLimits(0, 100, 1)
      .setValue(this.plugin.settings.mainlineBackgroundTransparency)
      .onChange((value) => {
        this.plugin.settings.mainlineBackgroundTransparency = Math.min(100, Math.max(0, Math.round(value)));
        this.scheduleSave(true);
      }));

    const overlay = this.createSetting(parent, "文字遮罩强度", "提高后文字区域更稳定；降低后背景图更突出。默认 42%。", "mainlineBackgroundOverlayStrength");
    overlay.settingEl.dataset.visibleWhenKey = "mainlineBackgroundMode";
    overlay.settingEl.dataset.visibleWhenValue = "custom";
    overlay.addSlider((slider) => slider
      .setLimits(0, 100, 1)
      .setValue(this.plugin.settings.mainlineBackgroundOverlayStrength)
      .onChange((value) => {
        this.plugin.settings.mainlineBackgroundOverlayStrength = Math.min(100, Math.max(0, Math.round(value)));
        this.scheduleSave(true);
      }));

    const fit = this.createSetting(parent, "图片适配", "填充会裁切边缘；适应会完整显示图片。", "mainlineBackgroundFit");
    fit.settingEl.dataset.visibleWhenKey = "mainlineBackgroundMode";
    fit.settingEl.dataset.visibleWhenValue = "custom";
    fit.addDropdown((dropdown) => dropdown
      .addOptions({ cover: "填充（裁切）", contain: "适应（完整显示）" })
      .setValue(this.plugin.settings.mainlineBackgroundFit)
      .onChange(async (value) => {
        this.plugin.settings.mainlineBackgroundFit = value as SmartHomepageSettings["mainlineBackgroundFit"];
        await this.persistSettings(true);
      }));

    const position = this.createSetting(parent, "快捷取景", "快速把画面焦点放到顶部、中央或底部；之后仍可用取景滑块继续微调。", "mainlineBackgroundPosition");
    position.settingEl.dataset.visibleWhenKey = "mainlineBackgroundMode";
    position.settingEl.dataset.visibleWhenValue = "custom";
    position.addDropdown((dropdown) => dropdown
      .addOptions({ center: "居中", top: "顶部", bottom: "底部" })
      .setValue(this.plugin.settings.mainlineBackgroundPosition)
      .onChange(async (value) => {
        this.plugin.settings.mainlineBackgroundPosition = value as SmartHomepageSettings["mainlineBackgroundPosition"];
        this.plugin.settings.mainlineBackgroundFocalY = value === "top" ? 0 : value === "bottom" ? 100 : 50;
        await this.persistSettings(true);
        this.update();
      }));

    const focalX = this.createSetting(parent, "横向取景", "0% 偏左，50% 居中，100% 偏右。拖动时主页实时更新。", "mainlineBackgroundFocalX");
    focalX.settingEl.dataset.visibleWhenKey = "mainlineBackgroundMode";
    focalX.settingEl.dataset.visibleWhenValue = "custom";
    focalX.addSlider((slider) => slider
      .setLimits(0, 100, 1)
      .setValue(this.plugin.settings.mainlineBackgroundFocalX)
      .onChange((value) => {
        this.plugin.settings.mainlineBackgroundFocalX = Math.min(100, Math.max(0, Math.round(value)));
        this.scheduleSave(true);
      }));

    const focalY = this.createSetting(parent, "纵向取景", "0% 偏上，50% 居中，100% 偏下。", "mainlineBackgroundFocalY");
    focalY.settingEl.dataset.visibleWhenKey = "mainlineBackgroundMode";
    focalY.settingEl.dataset.visibleWhenValue = "custom";
    focalY.addSlider((slider) => slider
      .setLimits(0, 100, 1)
      .setValue(this.plugin.settings.mainlineBackgroundFocalY)
      .onChange((value) => {
        this.plugin.settings.mainlineBackgroundFocalY = Math.min(100, Math.max(0, Math.round(value)));
        this.plugin.settings.mainlineBackgroundPosition = this.plugin.settings.mainlineBackgroundFocalY <= 15 ? "top" : this.plugin.settings.mainlineBackgroundFocalY >= 85 ? "bottom" : "center";
        this.scheduleSave(true);
      }));

    const zoom = this.createSetting(parent, "裁剪缩放", "100% 为自动适配；继续放大会进一步裁掉边缘，用于突出主体。", "mainlineBackgroundZoom");
    zoom.settingEl.dataset.visibleWhenKey = "mainlineBackgroundMode";
    zoom.settingEl.dataset.visibleWhenValue = "custom";
    zoom.addSlider((slider) => slider
      .setLimits(100, 220, 1)
      .setValue(this.plugin.settings.mainlineBackgroundZoom)
      .onChange((value) => {
        this.plugin.settings.mainlineBackgroundZoom = Math.min(220, Math.max(100, Math.round(value)));
        this.scheduleSave(true);
      }));

    const textTone = this.createSetting(parent, "文字对比", "自动会读取当前取景区域亮度；也可以强制使用深色字或浅色字。", "mainlineBackgroundTextTone");
    textTone.settingEl.dataset.visibleWhenKey = "mainlineBackgroundMode";
    textTone.settingEl.dataset.visibleWhenValue = "custom";
    textTone.addDropdown((dropdown) => dropdown
      .addOptions({ auto: "自动", dark: "深色文字", light: "浅色文字" })
      .setValue(this.plugin.settings.mainlineBackgroundTextTone)
      .onChange(async (value) => {
        this.plugin.settings.mainlineBackgroundTextTone = value as SmartHomepageSettings["mainlineBackgroundTextTone"];
        await this.persistSettings(true);
      }));

    const todayAdvanced = this.settingsAdvancedGroup(parent, "今日主线高级取景", "透明度、遮罩、裁剪、焦点与文字对比。日常只需选择图片即可。");
    [transparency, overlay, fit, position, focalX, focalY, zoom, textTone].forEach((setting) => todayAdvanced.appendChild(setting.settingEl));
    const todayAdvancedDetails = todayAdvanced.closest<HTMLDetailsElement>("details.sws-settings-advanced-group")!;
    todayAdvancedDetails.dataset.visibleWhenKey = "mainlineBackgroundMode";
    todayAdvancedDetails.dataset.visibleWhenValue = "custom";

    const visible = this.plugin.settings.mainlineBackgroundMode === "custom";
    todayAdvancedDetails.hidden = !visible;
    imageSetting.settingEl.toggle(visible);
    transparency.settingEl.toggle(visible);
    overlay.settingEl.toggle(visible);
    fit.settingEl.toggle(visible);
    position.settingEl.toggle(visible);
    focalX.settingEl.toggle(visible);
    focalY.settingEl.toggle(visible);
    zoom.settingEl.toggle(visible);
    textTone.settingEl.toggle(visible);

  }
  private addAccentColor(parent: HTMLElement): void {
    const setting = this.createSetting(parent, "点睛色", "仅用于重点状态和选中控件；可随时改回跟随主题。", "accentColor");
    const input = setting.controlEl.createEl("input", { type: "color", attr: { "aria-label": "选择点睛色" } });
    input.value = /^#[0-9a-f]{6}$/i.test(this.plugin.settings.accentColor) ? this.plugin.settings.accentColor : "#8f3e32";
    input.addEventListener("change", handleAsyncAction(async () => {
      this.plugin.settings.accentColor = input.value;
      await this.persistSettings();
      await this.plugin.refreshHomepage();
    }));
    setting.addButton((button) => button.setButtonText("跟随主题").onClick(async () => {
      this.plugin.settings.accentColor = "";
      await this.persistSettings();
      await this.plugin.refreshHomepage();
      this.update();
    }));
  }

  private addRailFillColor(parent: HTMLElement): void {
    const setting = this.createSetting(parent, "侧栏填充色", "只控制左侧 Rail 选中图标的纯色填充；外轮廓始终保持深色。留空时跟随点睛色或主题色。", "railFillColor");
    const input = setting.controlEl.createEl("input", { type: "color", attr: { "aria-label": "选择侧栏填充色" } });
    input.value = /^#[0-9a-f]{6}$/i.test(this.plugin.settings.railFillColor)
      ? this.plugin.settings.railFillColor
      : (/^#[0-9a-f]{6}$/i.test(this.plugin.settings.accentColor) ? this.plugin.settings.accentColor : "#5f4ad8");
    input.addEventListener("change", handleAsyncAction(async () => {
      this.plugin.settings.railFillColor = input.value;
      await this.persistSettings();
      await this.plugin.refreshHomepage();
    }));
    setting.addButton((button) => button.setButtonText("跟随主题").onClick(async () => {
      this.plugin.settings.railFillColor = "";
      await this.persistSettings();
      await this.plugin.refreshHomepage();
      this.update();
    }));
  }

  private addCalendarColorPreferences(parent: HTMLElement): void {
    const setting = this.createSetting(parent, "分类颜色", "关键事件、普通事项、重要事项、项目截止和例行事项分别使用独立语义色。", "calendarColors");
    setting.settingEl.addClass("sws-calendar-color-setting");
    const controls = setting.controlEl.createDiv("sws-calendar-color-controls");
    const current = normalizeCalendarColors(this.plugin.settings.calendarColors);
    const entries: Array<[CalendarColorKey, string]> = [
      ["keyEvent", "关键"],
      ["normal", "普通"],
      ["important", "重要"],
      ["projectDeadline", "截止"],
      ["routine", "例行"]
    ];
    entries.forEach(([key, label]) => {
      const item = controls.createEl("label", { cls: "sws-calendar-color-control" });
      item.createSpan({ text: label });
      const input = item.createEl("input", { type: "color", attr: { "aria-label": label + "颜色" } });
      input.value = current[key];
      input.addEventListener("change", handleAsyncAction(async () => {
        this.plugin.settings.calendarColors = { ...normalizeCalendarColors(this.plugin.settings.calendarColors), [key]: input.value };
        await this.persistSettings();
        await this.plugin.refreshHomepage();
      }));
    });
    setting.addButton((button) => button.setButtonText("恢复默认").onClick(async () => {
      this.plugin.settings.calendarColors = { ...DEFAULT_CALENDAR_COLORS };
      await this.persistSettings();
      await this.plugin.refreshHomepage();
      this.update();
    }));
  }
  private addLightSurfaceColors(parent: HTMLElement): void {
    const setting = this.createSetting(parent, "界面底色", "画布决定整页基底；内容面用于日历和主要面板；次级面用于 Rail 与弱分区。", "lightSurfaceColors");
    setting.settingEl.addClass("sws-light-surface-color-setting");
    const controls = setting.controlEl.createDiv("sws-light-surface-color-controls");
    const current = normalizeLightSurfaceColors(this.plugin.settings.lightSurfaceColors);
    const entries: Array<[LightSurfaceColorKey, string]> = [
      ["canvas", "画布"],
      ["surface", "内容面"],
      ["secondary", "次级面"]
    ];
    entries.forEach(([key, label]) => {
      const item = controls.createEl("label", { cls: "sws-light-surface-color-control" });
      item.createSpan({ text: label });
      const input = item.createEl("input", { type: "color", attr: { "aria-label": label + "颜色" } });
      input.value = current[key];
      input.addEventListener("change", handleAsyncAction(async () => {
        this.plugin.settings.lightSurfaceColors = {
          ...normalizeLightSurfaceColors(this.plugin.settings.lightSurfaceColors),
          [key]: input.value
        };
        await this.persistSettings();
        await this.plugin.refreshHomepage();
      }));
    });
    setting.addButton((button) => button.setButtonText("恢复默认").onClick(async () => {
      this.plugin.settings.lightSurfaceColors = { ...DEFAULT_LIGHT_SURFACE_COLORS };
      await this.persistSettings();
      await this.plugin.refreshHomepage();
      this.update();
    }));
  }

  private addHomepageFontSize(parent: HTMLElement): void {
    const setting = this.createSetting(parent, "主页字体大小", "调整整个 Smart WorkSpace 的正文大小，推荐 17px。", "homepageFontSize");
    setting.addSlider((slider) => slider
      .setLimits(10, 40, 1)
      .setValue(this.plugin.settings.homepageFontSize)
      .onChange((value) => {
        this.plugin.settings.homepageFontSize = value;
        this.scheduleSave(true);
      }));
    addSettingIconButton(setting, { icon: "reset", label: "恢复 17px", onClick: async () => {
      this.plugin.settings.homepageFontSize = DEFAULT_SETTINGS.homepageFontSize;
      await this.persistSettings();
      await this.plugin.refreshHomepage();
      this.update();
    } });
  }

  private addCloseoutTypography(parent: HTMLElement): void {
    type Key = "closeoutTitleFontSize" | "closeoutBodyFontSize" | "closeoutNavFontSize"
      | "closeoutMaterialTitleFontSize" | "closeoutMaterialMetaFontSize";
    const fields: Array<{ key: Key; name: string; desc: string; min: number; max: number; variable: string }> = [
      { key: "closeoutTitleFontSize", name: "实录 · 标题字号", desc: "默认 29px。", min: 22, max: 42, variable: "--sws-closeout-title-size" },
      { key: "closeoutBodyFontSize", name: "实录 · 正文字号", desc: "默认 18px，行距随正文保持舒展。", min: 14, max: 26, variable: "--sws-closeout-body-size" },
      { key: "closeoutNavFontSize", name: "实录 · 分类字号", desc: "素材、关键事件、概览及六种素材分类。默认 14px。", min: 11, max: 19, variable: "--sws-closeout-nav-size" },
      { key: "closeoutMaterialTitleFontSize", name: "实录 · 素材标题字号", desc: "左侧素材条目的主要文字。默认 16px。", min: 12, max: 23, variable: "--sws-closeout-material-size" },
      { key: "closeoutMaterialMetaFontSize", name: "实录 · 素材辅助字号", desc: "时间、状态、摘要。默认 14px。", min: 10, max: 19, variable: "--sws-closeout-meta-size" }
    ];
    const applyLive = (variable: string, value: number) => {
      this.app.workspace.containerEl.querySelectorAll<HTMLElement>(".smart-homepage-root")
        .forEach((root) => root.style.setProperty(variable, value + "px"));
    };
    for (const field of fields) {
      // One literal owner per setting key keeps the settings coverage registry auditable.
      const setting = field.key === "closeoutTitleFontSize"
        ? this.createSetting(parent, field.name, field.desc, "closeoutTitleFontSize")
        : field.key === "closeoutBodyFontSize"
        ? this.createSetting(parent, field.name, field.desc, "closeoutBodyFontSize")
        : field.key === "closeoutNavFontSize"
        ? this.createSetting(parent, field.name, field.desc, "closeoutNavFontSize")
        : field.key === "closeoutMaterialTitleFontSize"
        ? this.createSetting(parent, field.name, field.desc, "closeoutMaterialTitleFontSize")
        : this.createSetting(parent, field.name, field.desc, "closeoutMaterialMetaFontSize");
      setting.addSlider((slider) => slider.setLimits(field.min, field.max, 1)
        .setValue(this.plugin.settings[field.key])
        .onChange((value) => {
          this.plugin.settings[field.key] = value;
          applyLive(field.variable, value);
          this.scheduleSave();
        }));
      addSettingIconButton(setting, { icon: "reset", label: "恢复默认 " + DEFAULT_SETTINGS[field.key] + "px", onClick: async () => {
        const fallback = DEFAULT_SETTINGS[field.key];
        this.plugin.settings[field.key] = fallback;
        applyLive(field.variable, fallback);
        await this.persistSettings();
        this.update();
      } });
    }
  }

  private addDailyFlowSliders(parent: HTMLElement): void {
    type DailyFlowKey = "dailyFlowBoostPercent" | "dailyFlowSpeedCoefficient" | "dailyFlowTrackHeight" | "dailyFlowParticleRadius";
    const configure = (setting: Setting, key: DailyFlowKey, min: number, max: number, step: number, unit: string) => {
      setting.addSlider(slider => slider
        .setLimits(min, max, step)
        .setValue(this.plugin.settings[key])
        .onChange(value => {
          this.plugin.settings[key] = value;
          this.scheduleSave(true);
        }));
      addSettingIconButton(setting, { icon: "reset", label: `恢复默认 ${DEFAULT_SETTINGS[key]}${unit}`, onClick: async () => {
        this.plugin.settings[key] = DEFAULT_SETTINGS[key];
        await this.persistSettings(true);
        this.update();
      } });
    };
    configure(this.createSetting(parent, "每日进度 · 粒子加速", "勾选任务时的额外流速（0–100%）；默认 18%，短暂维持后柔和回落。", "dailyFlowBoostPercent"), "dailyFlowBoostPercent", 0, 100, 1, "%");
    configure(this.createSetting(parent, "每日进度 · 最高流速增量", "基础速度 = 18 + K × (进度/100)^1.35；100% 时速度为 18 + K px/s，默认 K = 95。", "dailyFlowSpeedCoefficient"), "dailyFlowSpeedCoefficient", 0, 250, 1, " px/s");
    configure(this.createSetting(parent, "每日进度 · 轨道厚度", "今日状态栏中的粒子流槽高度；默认 20px。", "dailyFlowTrackHeight"), "dailyFlowTrackHeight", 8, 80, 1, "px");
    configure(this.createSetting(parent, "每日进度 · 粒子半径", "微粒及其柔和辉光的基础半径；默认 3.0px。", "dailyFlowParticleRadius"), "dailyFlowParticleRadius", .3, 6, .1, "px");
  }

  private addProgressRingFontSize(parent: HTMLElement): void {
    const setting = this.createSetting(parent, "圆环数字大小", "控制圆环中央百分比，默认 14px。", "progressRingFontSize");
    setting.addSlider((slider) => slider
      .setLimits(5, 50, 1)
      .setValue(this.plugin.settings.progressRingFontSize)
      .onChange((value) => {
        this.plugin.settings.progressRingFontSize = value;
        this.scheduleSave(true);
      }));
    addSettingIconButton(setting, { icon: "reset", label: "恢复 14px", onClick: async () => {
      this.plugin.settings.progressRingFontSize = DEFAULT_SETTINGS.progressRingFontSize;
      await this.persistSettings();
      await this.plugin.refreshHomepage();
      this.update();
    } });
  }

  private addPath<K extends "diaryFolder" | "diaryTemplatePath" | "dailyTaskTemplatePath" | "projectFolder" | "projectCoverImageFolder" | "decisionFolder" | "reviewFolder" | "opinionFolder" | "financeRootPath" | "financeRegistryPath">(parent: HTMLElement, name: string, desc: string, key: K, kind: PathKind): void {
    const setting = this.createSetting(parent, name, desc, key);
    setting.addText((input) => {
      input.setValue(this.plugin.settings[key]).onChange((value) => {
        this.plugin.settings[key] = value.trim();
        this.updatePathStatus(status, value.trim(), kind);
        this.scheduleSave();
      });
      new VaultPathSuggest(this.app, input.inputEl, kind);
    });
    const status = setting.descEl.createDiv({ cls: "smart-homepage-path-status", attr: { "aria-live": "polite" } });
    this.updatePathStatus(status, this.plugin.settings[key], kind);
  }

  private updatePathStatus(status: HTMLElement, path: string, kind: PathKind): void {
    status.removeClass("is-valid", "is-invalid");
    const target = this.app.vault.getAbstractFileByPath(path);
    const parentPath = path.split("/").slice(0, -1).join("/");
    const valid = kind === "folder"
      ? target instanceof TFolder
      : kind === "file"
        ? target instanceof TFile
        : this.app.vault.getAbstractFileByPath(parentPath) instanceof TFolder;
    status.addClass(valid ? "is-valid" : "is-invalid");
    status.setText(valid ? (kind === "output" ? "可写入" : "有效") : (kind === "output" ? "目录缺失" : "缺失"));
  }

  private addTagList<K extends "flashnoteHeadings" | "recordHeadings" | "thoughtHeadings">(parent: HTMLElement, name: string, key: K, values: string[], assign: (value: string[]) => void): void {
    const setting = this.createSetting(parent, name, "可排序；排在首位的内容优先用于新写入。", key);
    const editor = setting.controlEl.createDiv("smart-homepage-tag-editor");
    const render = () => {
      editor.empty();
      values.forEach((value, index) => {
        const chip = editor.createDiv("smart-homepage-tag-chip");
        chip.createSpan({ text: value });
        const up = chip.createEl("button", { text: "↑", attr: { "aria-label": `前移 ${value}` } });
        up.disabled = index === 0;
        up.addEventListener("click", () => { [values[index - 1], values[index]] = [values[index], values[index - 1]]; commit(); });
        const down = chip.createEl("button", { text: "↓", attr: { "aria-label": `后移 ${value}` } });
        down.disabled = index === values.length - 1;
        down.addEventListener("click", () => { [values[index], values[index + 1]] = [values[index + 1], values[index]]; commit(); });
        chip.createEl("button", { text: "×", attr: { "aria-label": `删除 ${value}` } })
          .addEventListener("click", () => { values.splice(index, 1); commit(); });
      });
      const add = editor.createDiv("smart-homepage-tag-add");
      const input = add.createEl("input", { type: "text", placeholder: "新增候选..." });
      const submit = () => {
        const value = input.value.trim();
        if (!value || values.includes(value)) return;
        values.push(value);
        commit();
      };
      add.createEl("button", { text: "添加" }).addEventListener("click", submit);
      input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); submit(); } });
    };
    const commit = () => {
      assign([...values]);
      void this.persistSettings();
      render();
    };
    render();
  }

  private addPhraseEditor<K extends "flashnoteReportPhrases" | "reviewReportPhrases" | "todoReportPhrases">(parent: HTMLElement, name: string, desc: string, key: K, defaults: string[]): void {
    this.createSetting(parent, name, `${desc} 当前 ${this.plugin.settings[key].length} 条。`, key)
      .addButton((button) => button.setButtonText("编辑").onClick(() => {
        new MultilineEditorModal(this.app, name, this.plugin.settings[key].join("\n"), "每行一句", async (value) => {
          const items = value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
          if (items.length === 0) {
            new Notice("词库至少保留一条。", 2500);
            return;
          }
          this.plugin.settings[key] = items;
          await this.persistSettings();
          this.update();
        }).open();
      }))
      .addButton((button) => button.setButtonText("恢复默认").onClick(async () => {
        this.plugin.settings[key] = [...defaults] as SmartHomepageSettings[K];
        await this.persistSettings();
        this.update();
      }));
  }

  private addNotificationImage(parent: HTMLElement): void {
    const setting = this.createSetting(parent, "通知图片", "显示在 Windows 通知正文左侧；留空时跟随题头标识。", "notificationImagePath");
    let imageInput: HTMLInputElement | null = null;
    setting.addText((input) => {
      imageInput = input.inputEl;
      input.setPlaceholder("留空跟随印章图片").setValue(this.plugin.settings.notificationImagePath).onChange((value) => {
        this.plugin.settings.notificationImagePath = value.trim();
        this.scheduleSave();
      });
      new VaultPathSuggest(this.app, input.inputEl, "image");
    });
    setting.addButton((button) => button.setButtonText("选择图片").onClick(() => {
      imageInput?.focus();
      imageInput?.dispatchEvent(new Event("input"));
    }));
    addSettingIconButton(setting, { icon: "reset", label: "跟随印章图片", onClick: async () => {
      this.plugin.settings.notificationImagePath = "";
      await this.persistSettings();
      this.update();
    } });
  }

  private updateAppearancePreview(): void {
    const preview = this.containerEl.querySelector<HTMLElement>(".smart-homepage-settings-preview");
    if (!preview) return;
    preview.style.setProperty("--smart-title-font", this.plugin.settings.smartTitleFontFamily);
    preview.style.setProperty("--sws-wordmark-font", this.plugin.settings.smartWordmarkFontFamily);
  }

  private scheduleSave(refresh = false): void {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(handleAsyncAction(async () => {
      await this.persistSettings(refresh);
    }), 350);
  }

  private async persistSettings(refresh = false): Promise<boolean> {
    const revision = ++this.saveRevision;
    this.updateSaveStatus("正在保存…", "is-saving");
    try {
      await this.plugin.saveSettings();
      this.plugin.recordInteractionTrace({ event: "settings-change", surface: "settings", category: "management", action: "persist", result: "success" });
      if (refresh) await this.plugin.refreshHomepage();
      if (revision === this.saveRevision) {
        this.updateSaveStatus("设置已保存", "is-saved");
        window.clearTimeout(this.saveStatusTimer);
        this.saveStatusTimer = window.setTimeout(() => this.updateSaveStatus("设置自动保存"), 1400);
      }
      return true;
    } catch (error) {
      if (revision === this.saveRevision) this.updateSaveStatus("保存失败，请重试", "is-error");
      new Notice(`设置保存失败：${error instanceof Error ? error.message : String(error)}`, 5000);
      this.plugin.recordInteractionTrace({ event: "settings-change", surface: "settings", category: "management", action: "persist", result: "error" });
      return false;
    }
  }

  private updateSaveStatus(text: string, state?: "is-saving" | "is-saved" | "is-error"): void {
    if (!this.saveStatusEl) return;
    this.saveStatusEl.setText(text);
    this.saveStatusEl.removeClass("is-saving", "is-saved", "is-error");
    if (state) this.saveStatusEl.addClass(state);
  }

  private buildSubpageNavigation(): void {
    this.categoryPanes.forEach((pane, category) => {
      const sections = Array.from(pane.children).filter((child): child is HTMLElement =>
        child.instanceOf(HTMLElement) && child.classList.contains("smart-homepage-settings-section")
      );
      const available = SETTINGS_SUBPAGES[category].filter((item) =>
        sections.some((section) => section.dataset.settingsSubpage === item.id)
      );
      if (!available.length) return;
      const current = this.activeSubpages.get(category);
      const selected = available.some((item) => item.id === current) ? current! : available[0].id;
      this.activeSubpages.set(category, selected);
      if (available.length === 1) {
        sections.forEach((section) => { section.hidden = false; });
        return;
      }

      const nav = createDiv();
      nav.className = "sws-settings-subnav";
      nav.setAttribute("role", "tablist");
      nav.setAttribute("aria-label", `${settingsCategory(category).label}设置分组`);
      const buttons = new Map<string, HTMLButtonElement>();
      available.forEach((item) => {
        const button = createEl("button");
        button.type = "button";
        button.textContent = item.label;
        button.setAttribute("role", "tab");
        button.addEventListener("click", () => this.selectSettingsSubpage(category, item.id));
        nav.appendChild(button);
        buttons.set(item.id, button);
      });
      this.subpageButtons.set(category, buttons);
      const description = pane.querySelector<HTMLElement>(".smart-homepage-settings-category-description");
      if (description) description.insertAdjacentElement("afterend", nav);
      else pane.insertBefore(nav, pane.firstChild);
      this.selectSettingsSubpage(category, selected, false);
    });
  }

  private selectSettingsSubpage(category: SettingsCategoryId, subpage: string, restoreScroll = true): void {
    const pane = this.categoryPanes.get(category);
    if (!pane) return;
    // Query the DOM only once; switching tabs should not scan the same sections
    // once for every possible subpage.
    const sections = pane.querySelectorAll<HTMLElement>(".smart-homepage-settings-section");
    const present = new Set(Array.from(sections, (section) => section.dataset.settingsSubpage));
    const available = SETTINGS_SUBPAGES[category].filter((item) => present.has(item.id));
    if (!available.length) return;
    const target = available.some((item) => item.id === subpage) ? subpage : available[0].id;
    this.activeSubpages.set(category, target);
    pane.querySelectorAll<HTMLElement>(".smart-homepage-settings-section").forEach((section) => {
      section.hidden = section.dataset.settingsSubpage !== target;
    });
    pane.querySelectorAll<HTMLElement>(".smart-homepage-settings-preview[data-settings-subpage]").forEach((preview) => {
      preview.hidden = preview.dataset.settingsSubpage !== target;
    });
    this.subpageButtons.get(category)?.forEach((button, id) => {
      const active = id === target;
      button.toggleClass("is-active", active);
      button.setAttr("aria-selected", active ? "true" : "false");
      button.tabIndex = active ? 0 : -1;
    });
    if (restoreScroll && this.activeCategory === category) this.containerEl.scrollTop = 0;
  }

  openFocusSettings(): void {
    this.selectCategory("focus", false);
  }

  private selectCategory(category: SettingsCategoryId, restoreScroll = true): void {
    this.activeCategory = category;
    this.categoryPanes.forEach((pane, id) => { pane.hidden = id !== category; });
    this.navigationButtons.forEach((button, id) => {
      const active = id === category;
      button.toggleClass("is-active", active);
      if (active) button.setAttr("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    if (this.compactNavigation) this.compactNavigation.value = category;
    this.selectSettingsSubpage(category, this.activeSubpages.get(category) ?? SETTINGS_SUBPAGES[category][0]?.id ?? "", false);
    if (!restoreScroll) return;
    this.containerEl.scrollTop = 0;
  }

  private buildSearchIndex(): void {
    this.searchEntries = Array.from(this.containerEl.querySelectorAll<HTMLElement>(".setting-item[data-setting-key]")).map((element) => {
      const key = element.dataset.settingKey as keyof SmartHomepageSettings;
      const category = element.dataset.settingsCategory as SettingsCategoryId;
      const section = element.closest<HTMLElement>(".smart-homepage-settings-section");
      const subpage = section?.dataset.settingsSubpage ?? "";
      return {
        key,
        category,
        path: `${settingsCategory(category).label} / ${settingsSubpageLabel(category, subpage)} / ${section?.dataset.settingsSectionLabel ?? "设置"}`,
        // textContent avoids forcing layout for every hidden setting row.
        name: element.querySelector<HTMLElement>(".setting-item-name")?.textContent?.trim() ?? String(key),
        description: element.querySelector<HTMLElement>(".setting-item-description")?.textContent?.trim() ?? "",
        element
      };
    });
  }

  private updateSearchResults(): void {
    if (!this.searchInput || !this.searchResultsEl) return;
    const query = this.searchInput.value.trim().toLocaleLowerCase();
    if (!query) {
      this.searchResultsEl.hidden = true;
      this.searchResultsEl.empty();
      this.restoreSearchContext();
      return;
    }
    this.searchReturnContext ??= {
      category: this.activeCategory,
      subpage: this.activeSubpages.get(this.activeCategory) ?? SETTINGS_SUBPAGES[this.activeCategory][0]?.id ?? "",
      scrollTop: this.containerEl.scrollTop
    };
    const matches = this.searchEntries.filter((entry) => matchesSettingsSearch(entry, query));
    this.searchResultsEl.empty();
    this.searchResultsEl.hidden = false;
    this.searchResultsEl.createDiv({ text: `${matches.length} 项结果`, cls: "smart-homepage-settings-search-count" });
    if (!matches.length) {
      this.searchResultsEl.createDiv({ text: "没有找到匹配设置。", cls: "smart-homepage-settings-search-empty" });
      return;
    }
    // One-character queries can match hundreds of options. Render the first
    // screen immediately; all remaining matches are still one click away.
    const displayLimit = 24;
    matches.slice(0, displayLimit).forEach((entry) => this.appendSearchResult(entry));
    if (matches.length > displayLimit) {
      const remaining = matches.length - displayLimit;
      const more = this.searchResultsEl.createEl("button", {
        cls: "smart-homepage-settings-search-result sws-settings-show-all",
        text: "显示其余 " + remaining + " 项结果",
        attr: { type: "button" }
      });
      more.addEventListener("click", () => {
        more.remove();
        matches.slice(displayLimit).forEach((entry) => this.appendSearchResult(entry));
      });
    }
  }

  private appendSearchResult(entry: SettingsSearchEntry): void {
    if (!this.searchResultsEl) return;
    const result = this.searchResultsEl.createEl("button", { cls: "smart-homepage-settings-search-result", attr: { role: "option" } });
    result.createEl("strong", { text: entry.name });
    result.createSpan({ text: entry.path });
    if (entry.description) result.createEl("small", { text: entry.description });
    result.addEventListener("click", () => this.locateSearchEntry(entry));
  }

  private locateSearchEntry(entry: SettingsSearchEntry): void {
    if (this.searchResultsEl) this.searchResultsEl.hidden = true;
    this.selectCategory(entry.category, false);
    const section = entry.element.closest<HTMLElement>(".smart-homepage-settings-section");
    if (section?.dataset.settingsSubpage) this.selectSettingsSubpage(entry.category, section.dataset.settingsSubpage, false);
    this.containerEl.querySelectorAll<HTMLElement>(".setting-item.is-search-target").forEach((item) => item.removeClass("is-search-target"));
    const dependent = entry.element.closest<HTMLElement>(".smart-homepage-settings-dependent");
    if (dependent?.hidden) {
      dependent.hidden = false;
      dependent.addClass("is-search-revealed");
    }
    const advanced = entry.element.closest<HTMLDetailsElement>("details.sws-settings-advanced-group");
    if (advanced) {
      advanced.hidden = false;
      advanced.open = true;
      advanced.addClass("is-search-revealed");
    }
    const sectionDetails = entry.element.closest<HTMLDetailsElement>("details.sws-settings-section-details");
    if (sectionDetails) {
      sectionDetails.open = true;
      sectionDetails.addClass("is-search-revealed");
    }
    if (entry.element.style.display === "none") {
      entry.element.style.removeProperty("display");
      entry.element.addClass("is-search-revealed");
    }
    entry.element.addClass("is-search-target");
    entry.element.tabIndex = -1;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    entry.element.scrollIntoView({ block: "center", behavior: reducedMotion ? "auto" : "smooth" });
    entry.element.focus({ preventScroll: true });
  }

  private clearSearch(): void {
    if (this.searchInput) this.searchInput.value = "";
    this.searchInput?.closest(".smart-homepage-settings-search")?.querySelector("button")?.toggleAttribute("hidden", true);
    this.containerEl.querySelectorAll<HTMLElement>(".setting-item.is-search-target").forEach((item) => item.removeClass("is-search-target"));
    this.containerEl.querySelectorAll<HTMLElement>(".setting-item.is-search-revealed").forEach((item) => {
      item.removeClass("is-search-revealed");
      const key = item.dataset.visibleWhenKey as keyof SmartHomepageSettings;
      item.toggle(propertyText(this.plugin.settings[key]) === item.dataset.visibleWhenValue);
    });
    this.containerEl.querySelectorAll<HTMLElement>(".smart-homepage-settings-dependent.is-search-revealed").forEach((group) => {
      group.removeClass("is-search-revealed");
      const key = group.dataset.dependsOn as keyof SmartHomepageSettings;
      group.hidden = !this.plugin.settings[key];
    });
    this.containerEl.querySelectorAll<HTMLDetailsElement>("details.sws-settings-advanced-group.is-search-revealed").forEach((group) => {
      group.removeClass("is-search-revealed");
      const key = group.dataset.visibleWhenKey as keyof SmartHomepageSettings;
      group.hidden = propertyText(this.plugin.settings[key]) !== group.dataset.visibleWhenValue;
    });
    this.containerEl.querySelectorAll<HTMLDetailsElement>("details.sws-settings-section-details.is-search-revealed").forEach((group) => {
      group.removeClass("is-search-revealed");
      group.open = false;
    });
    if (this.searchResultsEl) { this.searchResultsEl.hidden = true; this.searchResultsEl.empty(); }
    this.restoreSearchContext();
    this.searchInput?.focus();
  }

  private restoreSearchContext(): void {
    if (!this.searchReturnContext) return;
    const context = this.searchReturnContext;
    this.searchReturnContext = null;
    this.selectCategory(context.category, false);
    this.selectSettingsSubpage(context.category, context.subpage, false);
    this.containerEl.scrollTop = context.scrollTop;
  }

  private verifySettingsCoverage(): void {
    const missing = settingsTabKeys().filter((key) => !this.renderedSettingKeys.has(key));
    if (missing.length) throw new Error(`Settings UI missing persisted keys: ${missing.join(", ")}`);
  }

  private confirmResetAll(): void {
    new ConfirmActionModal(
      this.app,
      "恢复全部默认设置？",
      "所有 Smart WorkSpace 自定义设置都会恢复默认；日记、项目和其他 Vault 文件不会被删除。",
      "恢复默认",
      async () => {
        this.plugin.settings = cloneDefaultSettings();
        await this.plugin.clearMailAuthorizationCode();
        if (!await this.persistSettings(true)) throw new Error("保存失败");
        this.activeCategory = "appearance";
        this.update();
        new Notice("Smart WorkSpace 设置已恢复默认。", 3000);
      }
    ).open();
  }

  private exportSettings(): void {
    const blob = new Blob([JSON.stringify({ version: this.plugin.manifest.version, settings: this.plugin.settings }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = createEl("a");
    link.href = url;
    link.download = `smart-homepage-settings-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  private importSettings(): void {
    const owner = activeWindow;
    const input = owner.document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.addEventListener("change", handleAsyncAction(async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const imported: unknown = JSON.parse(await file.text());
        new ConfirmActionModal(
          this.app,
          "导入这份设置？",
          "可识别的设置会覆盖当前值并重新执行兼容迁移；Vault 中的日记和项目不会改变。",
          "确认导入",
          async () => {
            try {
              await this.plugin.importSettings(imported);
              this.activeCategory = "appearance";
              this.update();
              new Notice("Smart WorkSpace 设置已导入并完成兼容检查。", 3000);
            } catch (error) {
              new Notice(`设置导入失败：${error instanceof Error ? error.message : String(error)}`, 5000);
              throw error;
            }
          }
        ).open();
      } catch (error) {
        new Notice(`无法读取设置文件：${error instanceof Error ? error.message : String(error)}`, 5000);
      }
    }));
    input.click();
  }
}

