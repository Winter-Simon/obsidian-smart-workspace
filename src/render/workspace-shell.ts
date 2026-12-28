import { SYSTEM_UI_FONT_STACK } from "../settings/workspace-typography";
import { workspaceAccent } from "../settings/model";
import { renderHeader, renderPrimaryNavigation, type WorkspaceHeaderHost } from "./header";

export function setWorkspacePage(content: HTMLElement, level: string): void {
  content.dataset.smartWorkspaceLevel = level;
  const root = content.closest<HTMLElement>('.smart-homepage-root');
  if (root) root.dataset.swsPage = level;
  const main = content.parentElement;
  if (main?.classList.contains('sws-workspace-main')) main.dataset.swsPage = level;
  const leaf = content.closest<HTMLElement>('.workspace-leaf-content');
  leaf?.classList.toggle('sws-closeout-view', level === 'closeout');
}

/** Original V1 constructors shared by the production workspace and isolated Todo host.
 * No data loader, task writer, Vault lookup or alternate Shell implementation. */
export function ensureHomepageShell(plugin: WorkspaceHeaderHost, root: HTMLElement, level: WorkspaceHeaderHost["workspaceLevel"]): HTMLElement {
  let content = root.querySelector<HTMLElement>(".smart-workspace-content");
  root.querySelector<HTMLElement>(".smart-workspace-nav")?.remove();
  const header = root.querySelector<HTMLElement>(".smart-homepage-header");
  const body = root.querySelector<HTMLElement>(".sws-workspace-body");
  const rail = root.querySelector<HTMLElement>(".sws-workspace-rail");
  const mainRailHidden = String(plugin.settings.hideMainWorkspaceRail === true);
  if (!content || !header || !body || !rail) {
    root.replaceChildren();
    const nextBody = root.createDiv("sws-workspace-body");
    nextBody.dataset.mainRailHidden = mainRailHidden;
    renderPrimaryNavigation(plugin, nextBody);
    const main = nextBody.createDiv("sws-workspace-main");
    renderHeader(plugin, main);
    content = main.createDiv("smart-workspace-content");
  } else {
    body.dataset.mainRailHidden = mainRailHidden;
  }
  // Never relabel an existing live surface before its target DOM is ready.
  // Calendar owns route-specific height/overflow CSS; changing this data attr
  // early restyles the old Week/Today DOM as Calendar (and vice versa), causing
  // the whole workspace to visibly jump for a frame. New shells may be labelled
  // immediately because they contain no previous-route DOM.
  if (!content.dataset.smartWorkspaceLevel) setWorkspacePage(content, level);
  return content;
}

export function applyRootAppearance(plugin: Pick<WorkspaceHeaderHost, "settings">, el: HTMLElement): void {
  el.removeClass("smart-homepage-density-compact", "smart-homepage-density-comfortable");
  el.addClass("smart-homepage-root", `smart-homepage-density-${plugin.settings.interfaceDensity}`);
  el.removeClass("sws-feedback-motion-off", "sws-feedback-motion-subtle", "sws-feedback-motion-moderate");
  const animation = plugin.settings.progressAnimationEnabled ? plugin.settings.feedbackAnimation : "off";
  el.addClass(`sws-feedback-motion-${animation}`);
  el.style.setProperty("--sws-feedback-duration", plugin.settings.progressAnimationEnabled ? `${plugin.settings.progressAnimationDuration}ms` : "0ms");
  const homepageFont = plugin.settings.homepageFontFamily === "wenkai"
    ? '"SmartLXGWWenKai", "霞鹭文楷", "LXGW WenKai", KaiTi, sans-serif'
    : plugin.settings.homepageFontFamily === "obsidian"
      ? "var(--font-interface)"
      : SYSTEM_UI_FONT_STACK;
  el.style.setProperty("--sws-font-body", homepageFont);
  el.style.setProperty("--smart-base-font-size", `${plugin.settings.homepageFontSize}px`);
  el.style.setProperty("--sws-closeout-title-size", `${plugin.settings.closeoutTitleFontSize}px`);
  el.style.setProperty("--sws-closeout-body-size", `${plugin.settings.closeoutBodyFontSize}px`);
  el.style.setProperty("--sws-closeout-nav-size", `${plugin.settings.closeoutNavFontSize}px`);
  el.style.setProperty("--sws-closeout-material-size", `${plugin.settings.closeoutMaterialTitleFontSize}px`);
  el.style.setProperty("--sws-closeout-meta-size", `${plugin.settings.closeoutMaterialMetaFontSize}px`);
  el.style.setProperty("--smart-ring-font", plugin.settings.progressRingFontFamily);
  el.style.setProperty("--smart-ring-font-size", `${plugin.settings.progressRingFontSize}px`);
  el.style.setProperty("--smart-title-font", plugin.settings.smartTitleFontFamily || "\"霞鹭文楷\", \"LXGW WenKai\", KaiTi, serif");
  el.style.setProperty("--sws-wordmark-font", plugin.settings.smartWordmarkFontFamily || "\"Times New Roman\", Times, serif");
  el.style.setProperty("--sws-light-canvas-user", plugin.settings.lightSurfaceColors.canvas);
  el.style.setProperty("--sws-light-surface-user", plugin.settings.lightSurfaceColors.surface);
  el.style.setProperty("--sws-light-secondary-user", plugin.settings.lightSurfaceColors.secondary);
  el.style.setProperty("--sws-record-zero", plugin.settings.recordZeroColor || "#ba7832");
  for (const token of ["--smart-accent", "--interactive-accent", "--text-accent", "--sws-project-theme"]) {
    if (plugin.settings.accentColor) el.style.setProperty(token, workspaceAccent(plugin.settings.accentColor));
    else el.style.removeProperty(token);
  }
  if (plugin.settings.railFillColor) el.style.setProperty("--sws-rail-fill", plugin.settings.railFillColor);
  else el.style.removeProperty("--sws-rail-fill");
}
