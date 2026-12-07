import SmartHomepagePlugin from "../main";
export { deviationText } from "../data/display-format";

const SVG_NS = "http://www.w3.org/2000/svg";

export function renderProgress(plugin: SmartHomepagePlugin, parent: HTMLElement, value: number | null, title: string, className = ""): HTMLElement {
  const mode = plugin.settings.progressDisplay;
  const root = parent.createDiv(`smart-progress smart-progress-${mode}${value === null ? " is-empty" : ""}${className ? ` ${className}` : ""}`);
  root.setAttr("title", title);
  root.setAttr("aria-label", title);
  const classes = className.split(/\s+/);
  const compactSize = classes.includes("smart-workspace-metric-progress") || classes.includes("smart-homepage-quantity-progress")
    ? Math.min(plugin.settings.progressRingSize, 38)
    : plugin.settings.progressRingSize;
  root.style.setProperty("--smart-progress-size", `${compactSize}px`);
  root.style.setProperty("--smart-progress-stroke", `${plugin.settings.progressRingStroke}px`);
  root.style.setProperty("--smart-progress-duration", plugin.settings.progressAnimationEnabled ? `${plugin.settings.progressAnimationDuration}ms` : "0ms");

  if (mode === "ring") {
    const svg = root.ownerDocument.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 44 44");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add("smart-progress-svg");
    const track = root.ownerDocument.createElementNS(SVG_NS, "circle");
    track.setAttribute("cx", "22");
    track.setAttribute("cy", "22");
    track.setAttribute("r", "18");
    track.classList.add("smart-progress-ring-track");
    const indicator = root.ownerDocument.createElementNS(SVG_NS, "circle");
    indicator.setAttribute("cx", "22");
    indicator.setAttribute("cy", "22");
    indicator.setAttribute("r", "18");
    indicator.setAttribute("pathLength", "100");
    indicator.classList.add("smart-progress-ring-indicator");
    svg.append(track, indicator);
    root.appendChild(svg);
  } else if (mode === "bar") {
    const track = root.createDiv("smart-progress-track");
    track.createDiv("smart-progress-fill");
  }
  root.createSpan({ cls: "smart-progress-value" });
  updateProgress(root, value, false);
  return root;
}

export function renderCompactProgress(parent: HTMLElement, value: number | null, title: string): HTMLElement {
  const percent = value === null ? 0 : Math.max(0, Math.min(100, Math.round(value)));
  const root = parent.createDiv(`smart-compact-progress${value === null ? " is-empty" : ""}`);
  root.setAttr("title", title);
  root.setAttr("aria-label", title);
  const track = root.createDiv("smart-compact-progress-track");
  track.createDiv("smart-compact-progress-fill").style.width = `${percent}%`;
  root.createSpan({ text: value === null ? "—" : `${percent}%`, cls: "smart-compact-progress-value" });
  return root;
}

export function updateProgress(root: HTMLElement, value: number | null, animate = true): void {
  const percent = value === null ? 0 : Math.max(0, Math.min(100, Math.round(value)));
  root.toggleClass("is-empty", value === null);
  root.style.setProperty("--smart-progress-value", `${percent}%`);
  root.querySelector<HTMLElement>(".smart-progress-value")?.setText(value === null ? "—" : `${percent}%`);
  const indicator = root.querySelector<SVGCircleElement>(".smart-progress-ring-indicator");
  if (!indicator) return;
  const offset = String(100 - percent);
  if (!animate) {
    indicator.classList.add("sws-motion-instant");
    indicator.style.strokeDashoffset = offset;
    indicator.win.requestAnimationFrame(() => indicator.classList.remove("sws-motion-instant"));
  } else {
    indicator.style.strokeDashoffset = offset;
  }
}
