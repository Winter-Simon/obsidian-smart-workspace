import { setIcon } from "obsidian";
import { localizeDefaultText, t } from "../i18n/messages";
import type SmartHomepagePlugin from "../main";
import { loadBrandingImage } from "./branding-image";
import { createButton } from "../ui/primitives";

/** Presentation/actions only. New Todo hosts need no legacy Plugin lifecycle,
 * Vault loader or writer to reuse the actual V1 Header and Rail. */
export type WorkspaceHeaderHost = Pick<SmartHomepagePlugin, 'settings' | 'workspaceLevel' |
  'homepageBrandingResourcePath' | 'headerBackgroundResourcePath' | 'openGenericFocusLauncher' |
  'openProjectCreateModal' | 'refreshHomepage' | 'setWorkspaceLevel' | 'prefetchWorkspaceLevel'> & {
    homepageBrandingFallbackResourcePath?: () => string | null;
    reportBrandingFailure?: () => void;
    openWorkspaceFlashnote?: () => void;
    openHabitDashboard?: () => void;
  };

export type PrimaryNavItem = Readonly<{
  id: SmartHomepagePlugin["workspaceLevel"];
  label: string;
  icon: string;
  groupStart?: boolean;
}>;

export const PRIMARY_NAV_ITEMS: readonly PrimaryNavItem[] = [
  { id: "dispatch", label: "今日", icon: "home" },
  { id: "calendar", label: "日历", icon: "calendar-days" },
  { id: "week", label: "规划表", icon: "calendar-range" },
  { id: "projects", label: "项目", icon: "folder-kanban", groupStart: true },
  { id: "statistics", label: "统计", icon: "chart-no-axes-combined", groupStart: true },
  { id: "journey", label: "历程", icon: "award" }
] as const;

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

type NavigationGlyph = { id: PrimaryNavItem["id"] | "inbox" | "habits"; icon: string };

function renderMaterialNavGlyph(parent: HTMLElement, id: NavigationGlyph["id"]): boolean {
  const svg = navSvg(parent);
  if (id === "dispatch") {
    navShape(svg, "path", { d: "M4 10.4 12 4l8 6.4v8.1A1.5 1.5 0 0 1 18.5 20h-13A1.5 1.5 0 0 1 4 18.5Z" });
    navShape(svg, "path", { d: "M9.2 19.2v-5a1 1 0 0 1 1-1h3.6a1 1 0 0 1 1 1v5" }, "sws-nav-detail");
    return true;
  }
  if (id === "inbox") {
    navShape(svg, "path", { d: "M4 13.6 6.8 6.8a2 2 0 0 1 1.8-1.2h6.8a2 2 0 0 1 1.8 1.2l2.8 6.8v4.5a1.8 1.8 0 0 1-1.8 1.8H5.8A1.8 1.8 0 0 1 4 18.1Z" });
    navShape(svg, "path", { d: "M4.8 13.5h4l1.7 2.5h3l1.7-2.5h4" }, "sws-nav-detail");
    return true;
  }
  if (id === "habits") {
    navShape(svg, "path", { d: "M12.2 14.5c-.2-4.9 2-8.4 7.6-8.9.2 5.1-2.4 8.1-7.6 8.9Z" });
    navShape(svg, "path", { d: "M12.1 16.6c-4.6.2-7.2-2.2-7.7-6.2 4.2-.5 7.2 1.7 7.7 6.2Z" });
    navShape(svg, "path", { d: "M12.1 14.6v5.1M7 20h10" }, "sws-nav-outline-detail");
    navShape(svg, "path", { d: "m14.4 11.7 2.8-3.1" }, "sws-nav-detail");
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

export function renderPrimaryNavIcon(parent: HTMLElement, item: NavigationGlyph): void {
  if (!renderMaterialNavGlyph(parent, item.id)) setIcon(parent, item.icon);
}

function pageHeaderLabel(level: SmartHomepagePlugin["workspaceLevel"]): string {
  void level;
  return "";
}

/** Compact brand + page identity belongs to the Main Workspace; Today omits the redundant page label. */
export function renderHeader(plugin: WorkspaceHeaderHost, parent: HTMLElement): void {
  const header = parent.createDiv("smart-homepage-header");
  renderHeaderBackground(plugin, header);
  const identity = header.createDiv("smart-homepage-identity");
  const brand = identity.createDiv("sws-masthead-brand");
  const wordmark = brand.createDiv("sws-app-wordmark");
  wordmark.createSpan({ text: plugin.settings.headerKicker.trim() || "工作台", cls: "sws-app-wordmark-eyebrow" });
  wordmark.createSpan({ text: [plugin.settings.titlePrimary, plugin.settings.titleSecondary].map(value => value.trim()).filter(Boolean).join(" ") || "Smart WorkSpace", cls: "sws-app-wordmark-name" });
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
  const name = label.trim();
  const detail = text.trim();
  const routeIcons: Record<string, string> = {
    "今日": "sun", "Today": "sun", "待办箱": "inbox", "Tasks": "inbox",
    "习惯": "sprout", "Habits": "sprout", "规划表": "calendar-range", "Planner": "calendar-range",
    "项目": "folder-kanban", "Projects": "folder-kanban", "统计": "chart-no-axes-combined",
    "Statistics": "chart-no-axes-combined", "历程": "award", "Achievements": "award",
  };
  // These pages share one center grid cell; Calendar retains its own toolbar.
  context.toggleClass("is-page-identity", Boolean(routeIcons[name]));
  if (routeIcons[name]) {
    context.empty();
    context.hidden = false;
    const glyph = context.createSpan({ cls: "sws-page-context-glyph", attr: { "aria-hidden": "true" } });
    setIcon(glyph, routeIcons[name]);
    context.createSpan({ text: name, cls: "sws-page-context-title" });
    if (detail && detail !== name) context.createSpan({ text: detail, cls: "sws-page-context-subtitle" });
    context.setAttr("title", detail ? name + " · " + detail : name);
    return;
  }
  context.removeClass("is-page-identity");
  const value = detail;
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

function renderHeaderActions(plugin: WorkspaceHeaderHost, parent: HTMLElement): void {
  const actions = parent.createDiv({
    cls: "smart-homepage-actions sws-header-actions",
    attr: { role: "group", "aria-label": t("workspace.quickActions") }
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
  addAction("focus", "timer", t("focus.start"), () => plugin.openGenericFocusLauncher());
  if (!plugin.openWorkspaceFlashnote && plugin.openHabitDashboard) addAction("habits", "sprout", t("navigation.habits"), () => plugin.openHabitDashboard?.());
  addAction("project", "folder-plus", t("projects.create"), () => plugin.openProjectCreateModal());

  if (plugin.openWorkspaceFlashnote) addAction("flashnote", "notebook-pen", localizeDefaultText("flashnote.defaultName", plugin.settings.flashnoteDisplayName || "闪念"), plugin.openWorkspaceFlashnote);
  addAction("refresh", "refresh-cw", t("workspace.refresh"), () => void plugin.refreshHomepage());
}

export function renderPrimaryNavigation(plugin: WorkspaceHeaderHost, parent: HTMLElement): HTMLElement {
  const nav = parent.createEl("nav", {
    cls: "sws-workspace-rail",
    attr: { "aria-label": "主工作区", "data-sws-primary-nav": "rail" }
  });
  const navigation = nav.createDiv("sws-rail-navigation");
  PRIMARY_NAV_ITEMS.forEach((item) => {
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
  });
  return nav;
}

function renderHomepageBranding(plugin: WorkspaceHeaderHost, brand: HTMLElement): void {
  const source = plugin.homepageBrandingResourcePath();
  if (!source) return;
  const branding = brand.createDiv("smart-homepage-branding sws-homepage-inline-brand");
  const image = branding.createEl("img", { cls: "smart-homepage-branding-image", attr: { alt: "主页自设标识" } });
  image.addEventListener('error', () => plugin.reportBrandingFailure?.(), { once: true });
  loadBrandingImage(branding, image, source, plugin.homepageBrandingFallbackResourcePath?.() ?? source);
}

function renderHeaderBackground(plugin: WorkspaceHeaderHost, header: HTMLElement): void {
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
export function patchWorkspaceNavLevel(root: HTMLElement, level: SmartHomepagePlugin["workspaceLevel"] | null): void {
  root.querySelectorAll<HTMLButtonElement>("[data-smart-workspace-nav]").forEach((button) => {
    const active = button.dataset.smartWorkspaceNav === level;
    button.toggleClass("is-active", active);
    button.removeClass("is-pending");
    delete button.dataset.swsNavPending;
    button.setAttr("aria-current", active ? "page" : "false");
  });
  root.querySelectorAll<HTMLElement>(".sws-app-header-title").forEach((title) => title.setText(level ? pageHeaderLabel(level) : ""));
}

/** Refresh only the inline homepage identity image without rebuilding the workspace. */
export function patchHeaderBranding(plugin: WorkspaceHeaderHost, header: HTMLElement): void {
  const brand = header.querySelector<HTMLElement>(".sws-masthead-brand");
  if (!brand) return;
  brand.querySelector(".smart-homepage-branding")?.remove();
  renderHomepageBranding(plugin, brand);
}
