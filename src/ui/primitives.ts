import { Setting, setIcon } from "obsidian";

export type StatusBadgeTone = "neutral" | "accent" | "success" | "warning" | "danger" | "muted";

export interface IconButtonOptions {
  icon: string;
  label: string;
  className?: string;
  active?: boolean;
  disabled?: boolean;
  onClick?: (event: MouseEvent) => void;
}

export interface ButtonOptions {
  text: string;
  label?: string;
  className?: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick?: (event: MouseEvent) => void | Promise<void>;
}

export interface SettingIconButtonOptions {
  icon: string;
  label: string;
  disabled?: boolean;
  onClick?: () => void | Promise<void>;
}

export interface ToolbarOptions {
  label?: string;
  className?: string;
}

export interface WorkspaceHeaderOptions {
  title: string;
  description?: string;
  className?: string;
  actionsLabel?: string;
}

export interface WorkspaceHeaderElements {
  root: HTMLDivElement;
  row: HTMLDivElement;
  copy: HTMLDivElement;
  title: HTMLHeadingElement;
  actions?: HTMLDivElement;
}

export interface WorkspaceTabItem<T extends string = string> {
  id: T;
  label: string;
  disabled?: boolean;
}

export interface WorkspaceTabsOptions<T extends string = string> {
  label: string;
  active: T;
  items: readonly WorkspaceTabItem<T>[];
  className?: string;
  onChange: (id: T) => void | Promise<void>;
}

export interface SegmentedControlItem<T extends string = string> {
  id: T;
  label: string;
  disabled?: boolean;
}

export interface SegmentedControlOptions<T extends string = string> {
  label: string;
  active: T;
  items: readonly SegmentedControlItem<T>[];
  className?: string;
  onChange: (id: T) => void | Promise<void>;
}

export interface SegmentedControlElements<T extends string = string> {
  root: HTMLDivElement;
  buttons: Map<T, HTMLButtonElement>;
}

export type ModalNoticeTone = "info" | "warning" | "danger";

export interface ModalHeaderOptions {
  title: string;
  description?: string;
  meta?: string;
  className?: string;
}

export interface ModalSectionOptions {
  title?: string;
  description?: string;
  className?: string;
}

export interface StatusBadgeOptions {
  text: string;
  tone?: StatusBadgeTone;
  className?: string;
}

export interface ModalActionSpec {
  label: string;
  cta?: boolean;
  warning?: boolean;
  disabled?: boolean;
  onClick: () => void | Promise<void>;
}

function classes(...values: Array<string | undefined>): string {
  return values.flatMap((value) => value?.split(/\s+/).filter(Boolean) ?? []).join(" ");
}

export function createToolbar(parent: HTMLElement, options: ToolbarOptions = {}): HTMLDivElement {
  const toolbar = parent.createDiv(classes("sws-toolbar", options.className));
  toolbar.setAttr("role", "toolbar");
  if (options.label) toolbar.setAttr("aria-label", options.label);
  return toolbar;
}

/** L2 workspace identity: title, supporting description and optional page-level actions. */
export function createWorkspaceHeader(parent: HTMLElement, options: WorkspaceHeaderOptions): WorkspaceHeaderElements {
  const root = parent.createDiv(classes("sws-workspace-header", options.className));
  const row = root.createDiv("sws-workspace-header-row");
  const copy = row.createDiv("sws-workspace-header-copy");
  const title = copy.createEl("h2", { text: options.title });
  if (options.description) copy.createEl("p", { text: options.description, cls: "sws-workspace-header-description" });
  const actions = options.actionsLabel
    ? createToolbar(row, { label: options.actionsLabel, className: "sws-workspace-header-actions" })
    : undefined;
  return { root, row, copy, title, actions };
}

/** Workspace-level subview navigation. Display-mode switches remain segmented controls. */
export function createWorkspaceTabs<T extends string>(parent: HTMLElement, options: WorkspaceTabsOptions<T>): HTMLDivElement {
  const tabs = parent.createDiv(classes("sws-workspace-tabs", options.className));
  tabs.setAttr("role", "tablist");
  tabs.setAttr("aria-label", options.label);
  const buttons: HTMLButtonElement[] = [];
  options.items.forEach((item) => {
    const active = item.id === options.active;
    const button = createButton(tabs, {
      text: item.label,
      className: classes("sws-workspace-tab", active ? "is-active" : undefined),
      disabled: item.disabled,
      onClick: () => options.onChange(item.id)
    });
    button.setAttr("role", "tab");
    button.setAttr("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
    buttons.push(button);
  });
  tabs.addEventListener("keydown", (event) => {
    const target = event.target as HTMLButtonElement | null;
    if (!target || target.tagName !== "BUTTON") return;
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const enabled = buttons.filter((button) => !button.disabled);
    const current = enabled.indexOf(target);
    if (current < 0 || !enabled.length) return;
    event.preventDefault();
    const next = event.key === "Home"
      ? 0
      : event.key === "End"
        ? enabled.length - 1
        : (current + (event.key === "ArrowRight" ? 1 : -1) + enabled.length) % enabled.length;
    const nextButton = enabled[next];
    if (!nextButton) return;
    enabled.forEach((button) => { button.tabIndex = -1; });
    nextButton.tabIndex = 0;
    nextButton.focus();
  });
  return tabs;
}

/** Presentation-mode switch. Unlike Workspace Tabs, every option remains a button in one compact control group. */
export function createSegmentedControl<T extends string>(parent: HTMLElement, options: SegmentedControlOptions<T>): SegmentedControlElements<T> {
  const root = parent.createDiv(classes("sws-segmented-control", options.className));
  root.setAttr("role", "group");
  root.setAttr("aria-label", options.label);
  const buttons = new Map<T, HTMLButtonElement>();
  options.items.forEach((item) => {
    const active = item.id === options.active;
    const button = createButton(root, {
      text: item.label,
      className: classes("sws-segmented-control-button", active ? "is-active" : undefined),
      pressed: active,
      disabled: item.disabled,
      onClick: () => options.onChange(item.id)
    });
    button.dataset.swsSegmentValue = item.id;
    buttons.set(item.id, button);
  });
  return { root, buttons };
}

export function createButton(parent: HTMLElement, options: ButtonOptions): HTMLButtonElement {
  const button = parent.createEl("button", {
    text: options.text,
    cls: classes("sws-button", options.className),
    attr: { type: "button" }
  });
  if (options.label) button.setAttr("aria-label", options.label);
  if (options.pressed !== undefined) button.setAttr("aria-pressed", String(options.pressed));
  button.disabled = Boolean(options.disabled);
  const onClick = options.onClick;
  if (onClick) button.addEventListener("click", (event) => void onClick(event));
  return button;
}

export function createIconButton(parent: HTMLElement, options: IconButtonOptions): HTMLButtonElement {
  const button = parent.createEl("button", {
    cls: classes("sws-icon-button", options.className),
    attr: { type: "button", "aria-label": options.label }
  });
  setIcon(button, options.icon);
  if (options.active) button.classList.add("is-active");
  button.disabled = Boolean(options.disabled);
  if (options.onClick) button.addEventListener("click", options.onClick);
  return button;
}

export function addSettingIconButton(setting: Setting, options: SettingIconButtonOptions): Setting {
  setting.addExtraButton((button) => {
    button.setIcon(options.icon);
    button.extraSettingsEl.addClass("sws-setting-icon-button");
    button.extraSettingsEl.setAttr("aria-label", options.label);
    if (options.disabled) button.setDisabled(true);
    const onClick = options.onClick;
    if (onClick) button.onClick(() => void onClick());
  });
  return setting;
}

export function createModalHeader(parent: HTMLElement, options: ModalHeaderOptions): HTMLElement {
  const header = parent.createEl("header", { cls: classes("sws-modal-header", options.className) });
  header.createEl("h2", { text: options.title });
  if (options.meta) header.createDiv({ text: options.meta, cls: "sws-modal-header-meta" });
  if (options.description) header.createEl("p", { text: options.description, cls: "sws-modal-header-description" });
  return header;
}

export function createModalSection(parent: HTMLElement, options: ModalSectionOptions = {}): HTMLElement {
  const section = parent.createEl("section", { cls: classes("sws-modal-section", options.className) });
  if (options.title || options.description) {
    const head = section.createDiv("sws-modal-section-head");
    if (options.title) head.createEl("h3", { text: options.title });
    if (options.description) head.createDiv({ text: options.description, cls: "sws-modal-section-description" });
  }
  return section;
}

export function createModalNotice(parent: HTMLElement, text: string, tone: ModalNoticeTone = "info"): HTMLElement {
  return parent.createDiv({ text, cls: classes("sws-modal-notice", `is-${tone}`) });
}

export function createStatusBadge(parent: HTMLElement, options: StatusBadgeOptions): HTMLSpanElement {
  return parent.createSpan({
    text: options.text,
    cls: classes("sws-status-badge", `is-${options.tone ?? "neutral"}`, options.className)
  });
}

export function addModalActions(parent: HTMLElement, actions: ModalActionSpec[]): Setting {
  const row = new Setting(parent);
  row.settingEl.addClass("sws-modal-actions");
  row.settingEl.addClass("sws-modal-footer");
  for (const action of actions) {
    row.addButton((button) => {
      button.setButtonText(action.label);
      if (action.cta) button.setCta();
      if (action.warning) button.setDestructive();
      if (action.disabled) button.setDisabled(true);
      button.onClick(() => void action.onClick());
    });
  }
  return row;
}
