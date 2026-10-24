import { setIcon } from "obsidian";
import SmartHomepagePlugin from "../main";
import { loadBrandingImage } from "./branding-image";
import { createButton } from "../ui/primitives";

export type PrimaryNavItem = Readonly<{
  id: SmartHomepagePlugin["workspaceLevel"];
  label: string;
  icon: string;
  groupStart?: boolean;
}>;

export const PRIMARY_NAV_ITEMS: readonly PrimaryNavItem[] = [
  { id: "dispatch", label: "今日", icon: "home" },
  { id: "calendar", label: "日历", icon: "calendar-days" },
  { id: "week", label: "本周", icon: "calendar-range" },
  { id: "projects", label: "项目", icon: "folder-kanban", groupStart: true },
  { id: "review", label: "审议", icon: "scale" },
  { id: "statistics", label: "统计", icon: "chart-no-axes-combined", groupStart: true },
  { id: "journey", label: "成就", icon: "award" }
] as const;

export type PrimaryNavProjection = "rail" | "fallback";

const NAV_SVG_NS = "http://www.w3.org/2000/svg";

function navSvg(parent: HTMLElement): SVGSVGElement {
  const svg = parent.ownerDocument.createElementNS(NAV_SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.classList.add("sws-nav-glyph");
  parent.append(svg);
  return svg;
}

function navShape(svg: SVGSVGElement, tag: "path" | "rect" | "circle" | "line" | "polyline", attrs: Record<string, string>, cls = "sws-nav-shape"): SVGElement {
  const node = svg.ownerDocument.createElementNS(NAV_SVG_NS, tag);
  Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
  node.classList.add(cls);
  svg.append(node);
  return node;
}

function renderMaterialNavGlyph(parent: HTMLElement, id: PrimaryNavItem["id"]): boolean {
  const svg = navSvg(parent);
  if (id === "dispatch") {
    navShape(svg, "path", { d: "M4 10.4 12 4l8 6.4v8.1A1.5 1.5 0 0 1 18.5 20h-13A1.5 1.5 0 0 1 4 18.5Z" });
    navShape(svg, "path", { d: "M9.2 19.2v-5a1 1 0 0 1 1-1h3.6a1 1 0 0 1 1 1v5" }, "sws-nav-detail");
    return true;
  }
  if (id === "calendar") {
    navShape(svg, "rect", { x: "4", y: "5", width: "16", height: "15", rx: "2.7" });
    navShape(svg, "line", { x1: "6", y1: "9.5", x2: "18", y2: "9.5" }, "sws-nav-detail");
    navShape(svg, "line", { x1: "8", y1: "3.5", x2: "8", y2: "7" }, "sws-nav-outline-detail");
    navShape(svg, "line", { x1: "16", y1: "3.5", x2: "16", y2: "7" }, "sws-nav-outline-detail");
    [["8","13"],["12","13"],["16","13"],["8","17"],["12","17"],["16","17"]].forEach(([cx, cy]) =>
      navShape(svg, "circle", { cx, cy, r: "0.9" }, "sws-nav-dot"));
    return true;
  }
  if (id === "week") {
    navShape(svg, "rect", { x: "4", y: "5", width: "16", height: "15", rx: "2.7" });
    navShape(svg, "line", { x1: "6", y1: "9.5", x2: "18", y2: "9.5" }, "sws-nav-detail");
    navShape(svg, "line", { x1: "8", y1: "3.5", x2: "8", y2: "7" }, "sws-nav-outline-detail");
    navShape(svg, "line", { x1: "16", y1: "3.5", x2: "16", y2: "7" }, "sws-nav-outline-detail");
    navShape(svg, "rect", { x: "7", y: "12.2", width: "10", height: "0.8", rx: "0.4" }, "sws-nav-cutout");
    navShape(svg, "rect", { x: "7", y: "16", width: "7", height: "0.8", rx: "0.4" }, "sws-nav-cutout");
    return true;
  }
  if (id === "projects") {
    navShape(svg, "path", { d: "M3.8 7.5A1.7 1.7 0 0 1 5.5 5.8h4.2l1.8 2h7A1.7 1.7 0 0 1 20.2 9.5v8.8A1.7 1.7 0 0 1 18.5 20h-13a1.7 1.7 0 0 1-1.7-1.7Z" });
    navShape(svg, "rect", { x: "7", y: "13.4", width: "10", height: "1.2", rx: "0.6" }, "sws-nav-cutout");
    return true;
  }
  if (id === "review") {
    // 审议图标严格按验收稿分成两套几何。未选中态让时钟明显嵌入纸张右下角，
    // 纸张右边/底边在表盘覆盖区内截断；选中态保持完整主题色实体，并用白色弧线分隔两层。
    navShape(svg, "path", { d: "M12.6 4.2H6.7A1.7 1.7 0 0 0 5 5.9v10.2a1.7 1.7 0 0 0 1.7 1.7h4.7 M12.6 4.2l4.3 4.3v2.85" }, "sws-nav-agenda-inactive-paper");
    navShape(svg, "polyline", { points: "12.6,4.2 12.6,8.5 16.9,8.5" }, "sws-nav-agenda-inactive-paper");
    navShape(svg, "line", { x1: "7.45", y1: "11.15", x2: "13.05", y2: "11.15" }, "sws-nav-agenda-inactive-detail");
    navShape(svg, "line", { x1: "7.45", y1: "13.75", x2: "11.35", y2: "13.75" }, "sws-nav-agenda-inactive-detail");
    navShape(svg, "circle", { cx: "15.45", cy: "15.25", r: "4.25" }, "sws-nav-agenda-inactive-clock");
    navShape(svg, "polyline", { points: "15.45,13.15 15.45,15.25 17.05,16.15" }, "sws-nav-agenda-inactive-hand");

    navShape(svg, "path", { d: "M4.75 5.75A1.85 1.85 0 0 1 6.6 3.9h6.05l4.45 4.45v7.95a1.85 1.85 0 0 1-1.85 1.85H6.6A1.85 1.85 0 0 1 4.75 16.3Z" }, "sws-nav-agenda-active-paper");
    navShape(svg, "polyline", { points: "12.65,3.9 12.65,8.35 17.1,8.35" }, "sws-nav-agenda-active-fold");
    navShape(svg, "line", { x1: "7.45", y1: "11.15", x2: "12.9", y2: "11.15" }, "sws-nav-agenda-active-detail");
    navShape(svg, "line", { x1: "7.45", y1: "13.75", x2: "11.2", y2: "13.75" }, "sws-nav-agenda-active-detail");
    navShape(svg, "circle", { cx: "15.95", cy: "15.7", r: "4.18" }, "sws-nav-agenda-active-clock");
    navShape(svg, "path", { d: "M12.65 18.45A4.58 4.58 0 0 1 16.55 11.15" }, "sws-nav-agenda-active-separator");
    navShape(svg, "polyline", { points: "15.95,13.72 15.95,15.7 17.45,16.55" }, "sws-nav-agenda-active-hand");
    return true;
  }
  if (id === "statistics") {
    navShape(svg, "rect", { x: "4", y: "4", width: "16", height: "16", rx: "3" });
    navShape(svg, "rect", { x: "7.1", y: "13", width: "2.1", height: "4", rx: "0.8" }, "sws-nav-bar");
    navShape(svg, "rect", { x: "10.95", y: "10", width: "2.1", height: "7", rx: "0.8" }, "sws-nav-bar");
    navShape(svg, "rect", { x: "14.8", y: "7", width: "2.1", height: "10", rx: "0.8" }, "sws-nav-bar");
    return true;
  }
  if (id === "journey") {
    navShape(svg, "circle", { cx: "12", cy: "9", r: "5.5" });
    navShape(svg, "path", { d: "m8.5 13.2-1.2 7 4.7-2.7 4.7 2.7-1.2-7" });
    navShape(svg, "circle", { cx: "12", cy: "9", r: "2.3" }, "sws-nav-cutout");
    return true;
  }
  svg.remove();
  return false;
}

export function renderPrimaryNavIcon(parent: HTMLElement, item: PrimaryNavItem): void {
  if (!renderMaterialNavGlyph(parent, item.id)) setIcon(parent, item.icon);
}

function pageHeaderLabel(level: SmartHomepagePlugin["workspaceLevel"]): string {
  void level;
  return "";
}

/** Compact brand + page identity belongs to the Main Workspace; Today omits the redundant page label. */
export function renderHeader(plugin: SmartHomepagePlugin, parent: HTMLElement): void {
  const header = parent.createDiv("smart-homepage-header");
  renderHeaderBackground(plugin, header);
  const identity = header.createDiv("smart-homepage-identity");
  const brand = identity.createDiv("sws-masthead-brand");
  const wordmark = brand.createDiv("sws-app-wordmark");
  wordmark.createSpan({ text: "个人工作区", cls: "sws-app-wordmark-eyebrow" });
  wordmark.createSpan({ text: "Smart WorkSpace", cls: "sws-app-wordmark-name" });
  brand.createEl("h1", { text: pageHeaderLabel(plugin.workspaceLevel), cls: "sws-app-header-title" });
  renderHomepageBranding(plugin, brand);
  const context = header.createDiv("sws-page-context");
  context.hidden = true;
  renderHeaderActions(plugin, header);
}

export function patchHeaderContext(root: HTMLElement, label: string, text: string): void {
  root.querySelector(".smart-homepage-header")?.classList.remove("is-calendar-header");
  const context = root.querySelector<HTMLElement>(".sws-page-context");
  if (!context) return;
  context.removeClass("is-calendar-context");
  const value = text.trim();
  if (!value) {
    context.empty();
    context.hidden = true;
    context.removeAttribute("title");
    return;
  }
  context.empty();
  context.hidden = false;
  if (label.trim()) context.createSpan({ text: label.trim(), cls: "sws-page-context-label" });
  context.createSpan({ text: value, cls: "sws-page-context-value" });
  context.setAttr("title", label.trim() ? `${label.trim()} · ${value}` : value);
}

function renderHeaderActions(plugin: SmartHomepagePlugin, parent: HTMLElement): void {
  const actions = parent.createDiv({
    cls: "smart-homepage-actions sws-header-actions",
    attr: { role: "group", "aria-label": "常驻操作" }
  });
  const addAction = (id: string, icon: string, label: string, run: () => void): void => {
    const button = createButton(actions, {
      text: label,
      label,
      className: "sws-header-command",
      onClick: run
    });
    button.dataset.swsHeaderAction = id;
    button.empty();
    setIcon(button, icon);
  };
  addAction("focus", "timer", "开始专注", () => plugin.openGenericFocusLauncher());
  addAction("thought", "message-square-text", "打开思论", () => void plugin.openThoughtTitleModal());
  addAction("project", "folder-plus", "新建项目", () => plugin.openProjectCreateModal());

  addAction("refresh", "refresh-cw", "刷新工作区", () => void plugin.refreshHomepage());
}

export function renderPrimaryNavigation(plugin: SmartHomepagePlugin, parent: HTMLElement, projection: PrimaryNavProjection): HTMLElement {
  const nav = parent.createEl("nav", {
    cls: projection === "rail" ? "sws-workspace-rail" : "smart-workspace-nav",
    attr: { "aria-label": "主工作区", "data-sws-primary-nav": projection }
  });
  const navigation = projection === "rail" ? nav.createDiv("sws-rail-navigation") : nav;
  PRIMARY_NAV_ITEMS.forEach((item) => {
    if (item.groupStart && projection === "fallback") navigation.createSpan({ cls: "sws-primary-nav-separator", attr: { "aria-hidden": "true" } });
    const active = plugin.workspaceLevel === item.id;
    const button = createButton(navigation, {
      text: item.label,
      label: item.label,
      className: `sws-primary-nav-item${active ? " is-active" : ""}`,
      onClick: (event) => {
        // Pointer navigation must not leave a second purple focus anchor on the
        // previous/current rail tile. Keyboard activation keeps normal focus.
        if (event.detail > 0) (event.currentTarget as HTMLButtonElement).blur();
        void plugin.setWorkspaceLevel(item.id);
      }
    });
    button.setAttr("aria-current", active ? "page" : "false");
    button.dataset.smartWorkspaceNav = item.id;
    button.addEventListener("pointerenter", () => void plugin.prefetchWorkspaceLevel(item.id));
    button.addEventListener("focus", () => void plugin.prefetchWorkspaceLevel(item.id));
    button.empty();
    const icon = button.createSpan({ cls: "sws-primary-nav-icon", attr: { "aria-hidden": "true" } });
    renderPrimaryNavIcon(icon, item);
    if (projection === "fallback") button.createSpan({ text: item.label, cls: "sws-primary-nav-label" });
  });
  return nav;
}

function renderHomepageBranding(plugin: SmartHomepagePlugin, brand: HTMLElement): void {
  const source = plugin.homepageBrandingResourcePath();
  if (!source) return;
  const branding = brand.createDiv("smart-homepage-branding sws-homepage-inline-brand");
  const image = branding.createEl("img", { cls: "smart-homepage-branding-image", attr: { alt: "主页自设标识" } });
  loadBrandingImage(branding, image, source, source);
}

function renderHeaderBackground(plugin: SmartHomepagePlugin, header: HTMLElement): void {
  const source = plugin.headerBackgroundResourcePath();
  if (!source) return;
  header.addClass("has-background-image");
  const background = header.createDiv("smart-homepage-header-background");
  const transparency = Math.min(100, Math.max(0, plugin.settings.headerBackgroundTransparency)) / 100;
  background.style.setProperty("--sws-header-background-image-opacity", String(1 - transparency));
  const image = background.createEl("img", { attr: { alt: "", "aria-hidden": "true" } });
  loadBrandingImage(background, image, source, source);
}

/** Commit visible route identity only when the target surface is ready. */
export function patchWorkspaceNavLevel(root: HTMLElement, level: SmartHomepagePlugin["workspaceLevel"]): void {
  root.querySelectorAll<HTMLButtonElement>("[data-smart-workspace-nav]").forEach((button) => {
    const active = button.dataset.smartWorkspaceNav === level;
    button.toggleClass("is-active", active);
    button.removeClass("is-pending");
    delete button.dataset.swsNavPending;
    button.setAttr("aria-current", active ? "page" : "false");
  });
  root.querySelectorAll<HTMLElement>(".sws-app-header-title").forEach((title) => title.setText(pageHeaderLabel(level)));
}

/** Refresh only the inline homepage identity image without rebuilding the workspace. */
export function patchHeaderBranding(plugin: SmartHomepagePlugin, header: HTMLElement): void {
  const brand = header.querySelector<HTMLElement>(".sws-masthead-brand");
  if (!brand) return;
  brand.querySelector(".smart-homepage-branding")?.remove();
  renderHomepageBranding(plugin, brand);
}
