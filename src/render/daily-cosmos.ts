import { App, Modal } from "obsidian";
import type { TodayReport } from "../data/workspace";
import { dailyCosmosHasComet, dailyCosmosPlanetCounts, streakCosmosProgress } from "./daily-cosmos-model";

const NS = "http://www.w3.org/2000/svg";
const CX = 120, CY = 120, RX = 107, RY = 95, TILT = -.27;
let uid = 0;
type SvgAttrs = Record<string, number | string>;
type Particle = { node: SVGCircleElement | SVGLineElement; streak: boolean };
type Comet = {
  root: SVGGElement; outer: SVGPathElement; mid: SVGPathElement; hot: SVGPathElement;
  filament: SVGPathElement; gradients: SVGLinearGradientElement[];
  halo: SVGCircleElement; head: SVGCircleElement; shine: SVGCircleElement; particles: Particle[];
};
type Model = {
  svg: SVGSVGElement; orbitPaths: SVGCircleElement[]; planets: SVGGElement[]; planetDots: SVGCircleElement[][]; track: SVGEllipseElement; trackSweep: SVGEllipseElement;
  comet: Comet; percent: number; phase: number; time: number; last: number; running: boolean; attached: boolean;
  pulseTimer?: number; cometRevealUntil: number;
};
const instances = new WeakMap<SVGSVGElement, Model>();
function append<K extends keyof SVGElementTagNameMap>(parent: SVGElement, tag: K, attrs: SvgAttrs = {}): SVGElementTagNameMap[K] {
  const node = parent.ownerDocument.createElementNS(NS, tag);
  Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, String(value)));
  parent.appendChild(node);
  return node;
}
function gradient(defs: SVGDefsElement, id: string, stops: Array<[string, string, number]>): SVGLinearGradientElement {
  const g = append(defs, "linearGradient", { id, gradientUnits: "userSpaceOnUse", x1: 0, y1: 0, x2: 1, y2: 0 });
  stops.forEach(([offset, color, opacity]) => append(g, "stop", { offset, "stop-color": color, "stop-opacity": opacity }));
  return g;
}
function orbit(t: number) {
  const c = Math.cos(TILT), s = Math.sin(TILT), ct = Math.cos(t), st = Math.sin(t);
  return { x: CX + RX * ct * c - RY * st * s, y: CY + RX * ct * s + RY * st * c,
    dx: -RX * st * c - RY * ct * s, dy: -RX * st * s + RY * ct * c };
}
function toPath(points: Array<{ x: number; y: number }>, close = false): string {
  return points.length ? "M " + points.map(p => p.x.toFixed(2) + " " + p.y.toFixed(2)).join(" L ") + (close ? " Z" : "") : "";
}
function random(i: number, seed: number): number {
  const value = Math.sin((i + 1) * 47.372 + (seed + 1) * 88.713) * 43758.5453;
  return value - Math.floor(value);
}
function ribbon(phase: number, time: number, width: number, length: number, scale: number): string {
  const left: Array<{ x: number; y: number }> = [], right: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= 32; i++) {
    const u = i / 32, p = orbit(phase + length / RX * u * scale);
    const mag = Math.hypot(p.dx, p.dy), nx = -p.dy / mag, ny = p.dx / mag;
    const mouth = .65 * (1 - u) ** 2;
    const bloom = Math.max(0, Math.sin(Math.PI * u ** .83)) ** 1.13;
    const w = (mouth + width * bloom) * (1 + .028 * Math.sin(time * 2.2 + u * 10.3));
    left.push({ x: p.x + nx * w, y: p.y + ny * w });
    right.push({ x: p.x - nx * w, y: p.y - ny * w });
  }
  return toPath(left.concat(right.reverse()), true);
}
function buildComet(svg: SVGSVGElement): Comet {
  const id = ++uid, defs = append(svg, "defs");
  const gradients = [
    gradient(defs, "cosmos-wide-" + id, [["0%", "#d8838f", 0], ["25%", "#e69a81", .19], ["60%", "#f4b489", .5], ["100%", "#ffdaa0", .83]]),
    gradient(defs, "cosmos-mid-" + id, [["0%", "#eca187", 0], ["30%", "#f8b97f", .22], ["70%", "#ffd3a0", .68], ["100%", "#fff0c0", .95]]),
    gradient(defs, "cosmos-hot-" + id, [["0%", "#f9ba83", 0], ["55%", "#ffe0aa", .52], ["100%", "#fffce6", 1]])
  ];
  const root = append(svg, "g", { class: "sws-cosmos-comet" });
  const outer = append(root, "path", { fill: "url(#cosmos-wide-" + id + ")", opacity: .92 });
  const mid = append(root, "path", { fill: "url(#cosmos-mid-" + id + ")", opacity: .94 });
  const hot = append(root, "path", { fill: "url(#cosmos-hot-" + id + ")", opacity: .97 });
  const filament = append(root, "path", { fill: "none", stroke: "#ffe0a7", "stroke-width": 1.1, "stroke-linecap": "round", opacity: .86 });
  const particles: Particle[] = [];
  for (let i = 0; i < 30; i++) {
    const streak = i % 5 === 0;
    const node = streak
      ? append(root, "line", { stroke: i % 2 ? "#ffcb96" : "#c0b1eb", "stroke-linecap": "round", opacity: 0 })
      : append(root, "circle", { fill: i % 7 === 0 ? "#bba7e2" : i % 3 === 0 ? "#ffd49c" : "#eba476", opacity: 0 });
    particles.push({ node, streak });
  }
  const halo = append(root, "circle", { r: 9.8, fill: "#ffdfa8", opacity: .18 });
  const head = append(root, "circle", { r: 4.6, fill: "#ffe6ad", stroke: "#efb278", "stroke-width": .8 });
  const shine = append(root, "circle", { r: 1.3, fill: "#fffdf3" });
  return { root, outer, mid, hot, filament, gradients, halo, head, shine, particles };
}
function drawComet(model: Model): void {
  const { time, phase, comet } = model;
  const width = 7.2 + .83 * Math.sin(time * 1.48) + .23 * Math.sin(time * 3.05 + .8);
  const length = 45.6 + 2.9 * Math.sin(time * 1.05 + .4) + Math.sin(time * 2.2);
  const head = orbit(phase), far = orbit(phase + length / RX);
  comet.gradients.forEach(g => {
    g.setAttribute("x1", String(far.x)); g.setAttribute("y1", String(far.y));
    g.setAttribute("x2", String(head.x)); g.setAttribute("y2", String(head.y));
  });
  comet.outer.setAttribute("d", ribbon(phase, time, width, length, 1));
  comet.mid.setAttribute("d", ribbon(phase, time, width * .56, length, .82));
  comet.hot.setAttribute("d", ribbon(phase, time, width * .19, length, .38));
  const line: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= 18; i++) line.push(orbit(phase + length / RX * .48 * i / 18));
  comet.filament.setAttribute("d", toPath(line));
  const mini = model.svg.classList.contains("sws-daily-cosmos-mini"), count = mini ? 10 : 30;
  const burst = Math.max(0, Math.min(1, (model.cometRevealUntil - time) / .75));
  comet.particles.forEach(({ node, streak }, i) => {
    if (i >= count) { node.setAttribute("opacity", "0"); return; }
    const u = (time * (.13 + .075 * random(i, 5)) + random(i, 1)) % 1;
    const p = orbit(phase + length / RX * (.013 + u * .99));
    const mag = Math.hypot(p.dx, p.dy), nx = -p.dy / mag, ny = p.dx / mag;
    const spread = (random(i, 2) * 2 - 1) * (.28 + 9 * u * u) * (mini ? .78 : 1);
    const drift = Math.sin(time * 2.9 + i * 1.43) * u * .55;
    const x = p.x + nx * (spread + drift), y = p.y + ny * (spread + drift);
    const alpha = Math.min(1, Math.sin(Math.PI * u) ** .62 * (.39 + .54 * random(i, 3)) * (1 + burst * .24));
    const radius = (mini ? 2.2 : 1.25) * (.66 + .66 * random(i, 4)) * (1 - .48 * u);
    if (streak) {
      const l = node as SVGLineElement, segment = (mini ? 2.6 : 3.5) * (1 - .4 * u);
      l.setAttribute("x1", String(x)); l.setAttribute("y1", String(y));
      l.setAttribute("x2", String(x + segment * p.dx / mag));
      l.setAttribute("y2", String(y + segment * p.dy / mag));
      l.setAttribute("stroke-width", String(radius * .68));
    } else {
      const dot = node as SVGCircleElement;
      dot.setAttribute("cx", String(x)); dot.setAttribute("cy", String(y)); dot.setAttribute("r", String(radius));
    }
    node.setAttribute("opacity", alpha.toFixed(3));
  });
  const breathe = 1 + .025 * Math.sin(time * 3.8) + .012 * Math.sin(time * 8.1);
  for (const circle of [comet.halo, comet.head, comet.shine]) {
    circle.setAttribute("cx", String(head.x)); circle.setAttribute("cy", String(head.y));
  }
  comet.halo.setAttribute("r", String(9.8 * breathe));
  comet.head.setAttribute("r", String(4.6 * breathe));
  comet.shine.setAttribute("cx", String(head.x - 1.35));
  comet.shine.setAttribute("cy", String(head.y - 1.15));
}
function draw(model: Model): void {
  const counts = dailyCosmosPlanetCounts(model.percent);
  model.orbitPaths.forEach((ring, index) => {
    const present = counts[index] > 0;
    ring.classList.toggle("is-visible", present);
    model.planetDots[index].forEach((planet, slot) => {
      // Slot angles never change as the count grows: old stars do not jump.
      planet.classList.toggle("is-visible", slot < counts[index]);
    });
  });
  const visible = dailyCosmosHasComet(model.percent);
  model.track.classList.toggle("is-visible", visible);
  model.trackSweep.classList.toggle("is-visible", visible);
  model.comet.root.classList.toggle("is-visible", visible);
  if (visible) drawComet(model);
}
function startAnimation(model: Model): void {
  if (model.running || !dailyCosmosHasComet(model.percent)) return;
  const win = model.svg.ownerDocument.defaultView;
  if (!win) return;
  model.running = true;
  let wait = 0;
  const frame = (now: number): void => {
    if (!dailyCosmosHasComet(model.percent)) { model.running = false; return; }
    if (!model.svg.isConnected) {
      if (model.attached || ++wait > 120) { model.running = false; return; }
    } else {
      model.attached = true;
      const reduced = win.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      if (!reduced && !model.svg.ownerDocument.hidden) {
        const dt = model.last ? Math.min(64, now - model.last) : 0;
        model.time += dt / 1000;
        model.phase -= dt * .000141;
        drawComet(model);
      }
    }
    model.last = now;
    win.requestAnimationFrame(frame);
  };
  win.requestAnimationFrame(frame);
}
/** Reuses the original SVG artwork; the caller supplies the Streak-based visual percentage. */
export function renderDailyCosmos(host: HTMLElement, value: number, large = false): SVGSVGElement {
  const svg = host.ownerDocument.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 240 240");
  svg.setAttribute("class", "sws-daily-cosmos-svg " + (large ? "sws-daily-cosmos-large" : "sws-daily-cosmos-mini"));
  svg.setAttribute("aria-hidden", "true");
  host.appendChild(svg);
  const rings = append(svg, "g"), planets = [
    append(svg, "g", { "data-cosmos-orbit": 0 }),
    append(svg, "g", { "data-cosmos-orbit": 1 }),
    append(svg, "g", { "data-cosmos-orbit": 2 })
  ];
  const orbitPaths: SVGCircleElement[] = [];
  const planetDots: SVGCircleElement[][] = [];
  [36, 60, 83].forEach((radius, index) => {
    orbitPaths.push(append(rings, "circle", { cx: CX, cy: CY, r: radius, pathLength: 100, class: "sws-cosmos-orbit" }));
    const dots: SVGCircleElement[] = [];
    for (let slot = 0; slot < 3; slot++) {
      const angle = -1.3 + slot * Math.PI * 2 / 3 + index * .31;
      dots.push(append(planets[index], "circle", {
        cx: CX + radius * Math.cos(angle), cy: CY + radius * Math.sin(angle),
        r: 7.8 - index * .65, fill: ["#7167cf", "#948ade", "#b1a7e8"][index],
        class: "sws-cosmos-planet"
      }));
    }
    planetDots.push(dots);
  });
  const track = append(svg, "ellipse", { cx: CX, cy: CY, rx: RX, ry: RY,
    transform: "rotate(" + (TILT * 180 / Math.PI) + " " + CX + " " + CY + ")", class: "sws-cosmos-comet-track" });
  const trackSweep = append(svg, "ellipse", { cx: CX, cy: CY, rx: RX, ry: RY, pathLength: 100,
    transform: "rotate(" + (TILT * 180 / Math.PI) + " " + CX + " " + CY + ")", class: "sws-cosmos-track-sweep" });
  const comet = buildComet(svg);
  append(svg, "circle", { cx: CX, cy: CY, r: 12.6, fill: "#685fc9" });
  append(svg, "circle", { cx: CX - 3.6, cy: CY - 3.8, r: 2.6, fill: "#fff", opacity: .24 });
  const model: Model = { svg, orbitPaths, planets, planetDots, track, trackSweep, comet, percent: value, phase: 2.78, time: 0, last: 0, running: false, attached: false, cometRevealUntil: 0 };
  instances.set(svg, model);
  draw(model);
  // Initial load is already at its real state; transitions start on later updates.
  svg.ownerDocument.defaultView?.requestAnimationFrame(() => {
    if (svg.isConnected) svg.classList.add("is-animated");
  });
  startAnimation(model);
  return svg;
}
export function patchDailyCosmos(svg: SVGSVGElement, percent: number): void {
  const model = instances.get(svg);
  if (!model || model.percent === percent) return;
  const wasComplete = dailyCosmosHasComet(model.percent);
  model.percent = percent;
  if (!wasComplete && dailyCosmosHasComet(percent)) model.cometRevealUntil = model.time + .75;
  draw(model);
  const win = svg.ownerDocument.defaultView;
  if (win && svg.isConnected && !win.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    if (model.pulseTimer !== undefined) win.clearTimeout(model.pulseTimer);
    svg.classList.add("is-progressing");
    model.pulseTimer = win.setTimeout(() => { svg.classList.remove("is-progressing"); model.pulseTimer = undefined; }, 740);
  }
  startAnimation(model);
}
export function openDailyCosmosDetail(app: App, report: TodayReport): void {
  class Detail extends Modal {
    onOpen(): void {
      this.modalEl.addClass("sws-daily-cosmos-modal");
      this.setTitle("Streak · 连续坚持");
      const summary = this.contentEl.createDiv("sws-daily-cosmos-detail-summary");
      renderDailyCosmos(summary, streakCosmosProgress(report.streak.current), true);
      const facts = summary.createDiv("sws-daily-cosmos-facts");
      facts.createEl("strong", { text: report.streak.current + " 天", cls: "sws-daily-cosmos-large-number" });
      facts.createSpan({ text: "首期成长 · " + Math.min(10, report.streak.current) + "/10 天", cls: "sws-daily-cosmos-streak" });
      facts.createSpan({ text: report.streak.todayQualified ? "今天已达成连续坚持" : report.streak.todayState === "pending" ? "今天尚待达成" : "本次连续坚持已结束", cls: "sws-daily-cosmos-caption" });
      this.contentEl.createDiv({ text: "前 9 天逐日增加行星，第 10 天解锁彗星；此后保持首期完整形态。", cls: "sws-daily-cosmos-detail-title" });
    }
    onClose(): void { this.contentEl.empty(); }
  }
  new Detail(app).open();
}
