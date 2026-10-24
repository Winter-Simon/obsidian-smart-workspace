/** Distinct silhouettes at 22px, instead of merely tinting one Lucide outline.
 * Visual-only; does not participate in the Streak calculation.
 */
const SVG_NS = "http://www.w3.org/2000/svg";

const variants: ReadonlyArray<{ stage: string; paths: readonly { d: string; cls: string }[] }> = [
  { stage: "out", paths: [
    // Zero is an unlit flame, not a prohibited/disabled icon.
    { cls: "contour", d: "M12 2.8c-.6 3.7-3.1 5.5-4.9 8.2C6.1 12.6 6 14 6 15.4a6 6 0 0 0 12 0c0-3.7-1.7-6.6-4.3-9.2-.2 2-1 3.7-2 4.5.8-2.8.9-5.2.3-7.9Z" }
  ] },
  { stage: "spark", paths: [
    { cls: "contour", d: "M12 7C10.4 10 8.7 12.4 8.7 15.3a3.3 3.3 0 0 0 6.6 0c0-2.3-1.2-4.3-2.8-6.1.1 1.7-.4 2.7-.9 3.3C11.6 10.7 12 8.8 12 7Z" }
  ] },
  { stage: "steady", paths: [
    { cls: "contour", d: "M12.2 2.5C11.4 7 6.5 9.4 6.5 15a5.5 5.5 0 0 0 11 0c0-3.8-2.1-6.8-4.1-9.5.2 2.6-.5 3.7-1.5 4.7.6-2.4.7-4.8.3-7.7Z" },
    { cls: "inner", d: "M12.2 11.2c-.5 2.2-2.2 3.5-2.2 5a2.2 2.2 0 0 0 4.4 0c0-1.5-1.5-3.3-2.2-5Z" }
  ] },
  { stage: "bright", paths: [
    { cls: "contour filled", d: "M12.5 1.6C11.3 6.1 5.4 9.9 5.4 15a6.6 6.6 0 0 0 13.2 0c0-4.4-2.6-8.1-4.5-10.1.1 3.1-1.1 4.9-2.4 5.6.9-3.6 1.4-5.9.8-8.9Z" },
    { cls: "inner cutout", d: "M12.1 11.3c-.8 2.2-2.6 3.8-2.6 5.5a2.6 2.6 0 0 0 5.2 0c0-1.9-1.6-4.3-2.6-5.5Z" },
    { cls: "side", d: "M5 10c-2.2 2.4-2.6 6.3-.4 8.3" }
  ] },
  { stage: "full", paths: [
    { cls: "contour filled", d: "M13 1C11.7 5.2 7.6 6.4 5.8 11c-1.1-1.4-1.4-3-1.1-4.7C2.3 10 2.3 15.5 4.9 19a8.4 8.4 0 0 0 14.8-3.9c.9-4.6-1.8-8.5-4.9-11.7.2 3-1.2 5.6-3 6.8C13 6.6 13.3 3.8 13 1Z" },
    { cls: "inner cutout", d: "M12 11c-.7 2.9-3.1 4.2-3.1 6.2a3.1 3.1 0 0 0 6.2 0c0-2.1-2.1-4.8-3.1-6.2Z" },
    { cls: "sparkle", d: "M20.2 3.2v3.2 M18.6 4.8h3.2 M3.3 2.5v2.2" }
  ] }
];

export function renderStreakFlame(host: HTMLElement): void {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("aria-hidden", "true");
  for (const variant of variants) {
    const group = document.createElementNS(SVG_NS, "g");
    group.setAttribute("class", "sws-flame-variant stage-" + variant.stage);
    for (const path of variant.paths) {
      const element = document.createElementNS(SVG_NS, "path");
      element.setAttribute("d", path.d);
      element.setAttribute("class", path.cls);
      group.appendChild(element);
    }
    svg.appendChild(group);
  }
  host.appendChild(svg);
}
