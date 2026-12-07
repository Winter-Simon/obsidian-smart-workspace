import type { SmartHomepageSettings, SmartDailyFlowTheme } from "../settings/model";

/** Presentation-only animation: the score remains owned by TodayReport. */
export type DailyFlowSettings = Pick<SmartHomepageSettings, "dailyFlowTheme" | "dailyFlowBoostPercent" | "dailyFlowSpeedCoefficient" | "dailyFlowTrackHeight" | "dailyFlowParticleRadius">;

type FlowPalette = { track: readonly [string, string]; fill: readonly [string, string, string, string]; particle: readonly [number, number, number] };
/** Four explicit gradient stops keep every preset in the established purple family. */
export const DAILY_FLOW_PALETTES: Record<SmartDailyFlowTheme, FlowPalette> = {
  classic: { track: ["#e6e8f0", "#f1f1f5"], fill: ["#6279e5", "#7966de", "#935fdc", "#b054d8"], particle: [255, 247, 255] },
  mist: { track: ["#eceaf2", "#f5f3f7"], fill: ["#8797bf", "#9a90c7", "#ac9acb", "#cba3c9"], particle: [255, 250, 255] },
  dusk: { track: ["#e2e4ec", "#f0f0f5"], fill: ["#394478", "#555092", "#7661ae", "#aa79cc"], particle: [247, 240, 255] },
  ice: { track: ["#e3ecf4", "#f1f5f9"], fill: ["#548cd0", "#697ed7", "#8876d7", "#b68fe3"], particle: [238, 250, 255] },
  silver: { track: ["#e8e9f0", "#f5f5f7"], fill: ["#7988ad", "#918cb7", "#a591bb", "#c2add0"], particle: [255, 252, 255] }
};

type Particle = { seed: number; lane: number; speed: number; size: number; brightness: number; kind: number };
type Flow = {
  track: HTMLElement; canvas: HTMLCanvasElement; fill: HTMLElement; ctx: CanvasRenderingContext2D;
  options: DailyFlowSettings; palette: FlowPalette; target: number; actual: number; distance: number; boost: number; age: number;
  particles: Particle[]; width: number; height: number; pixelRatio: number; last: number;
  raf: number; timer: number; attached: boolean; attempts: number; disposed: boolean;
  win: Window & typeof globalThis; doc: Document; onVisibility: () => void;
};

const instances = new WeakMap<HTMLElement, Flow>();
const clamp = (v: number, min: number, max: number) => Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : min;
const unit = (v: number) => v - Math.floor(v);
const noise = (i: number, j: number) => unit(Math.sin((i + 1) * 127.1 + (j + 3) * 311.7) * 43758.5453);

export function dailyFlowSpeed(progress: number, coefficient = 95): number {
  return 18 + Math.pow(clamp(progress, 0, 100) / 100, 1.35) * clamp(coefficient, 0, 250);
}

export function dailyFlowSettings(settings: DailyFlowSettings): DailyFlowSettings {
  return {
    dailyFlowTheme: Object.prototype.hasOwnProperty.call(DAILY_FLOW_PALETTES, settings.dailyFlowTheme) ? settings.dailyFlowTheme : "classic",
    dailyFlowBoostPercent: clamp(settings.dailyFlowBoostPercent, 0, 100),
    dailyFlowSpeedCoefficient: Number.isFinite(settings.dailyFlowSpeedCoefficient)
      ? clamp(settings.dailyFlowSpeedCoefficient, 0, 250) : 95,
    dailyFlowTrackHeight: clamp(settings.dailyFlowTrackHeight, 8, 80),
    dailyFlowParticleRadius: clamp(settings.dailyFlowParticleRadius, .3, 6)
  };
}

const ease = (value: number) => {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
};

/** Slow rise, perceptible plateau, and longer, smooth release. Returns 0–1. */
export function dailyFlowBoostEnvelope(ageMs: number): number {
  if (ageMs < 0 || !Number.isFinite(ageMs)) return 0;
  if (ageMs < 230) return ease(ageMs / 230);
  if (ageMs < 850) return 1;
  if (ageMs < 2150) return 1 - ease((ageMs - 850) / 1300);
  return 0;
}

export function renderDailyFlow(track: HTMLElement, fill: HTMLElement, progress: number, settings: DailyFlowSettings): void {
  const doc = track.ownerDocument;
  const win = doc.defaultView as (Window & typeof globalThis) | null;
  if (!win) return;
  const canvas = track.createEl("canvas", { cls: "sws-daily-flow-canvas", attr: { "aria-hidden": "true" } });
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) return;
  const options = dailyFlowSettings(settings);
  const palette = DAILY_FLOW_PALETTES[options.dailyFlowTheme];
  track.style.setProperty("--sws-flow-track-1", palette.track[0]);
  track.style.setProperty("--sws-flow-track-2", palette.track[1]);
  palette.fill.forEach((color, i) => track.style.setProperty(`--sws-flow-fill-${i + 1}`, color));
  const initial = clamp(progress, 0, 100);
  track.addClass("sws-daily-flow-track");
  track.style.height = `${options.dailyFlowTrackHeight}px`;
  track.style.setProperty("--sws-daily-flow-radius", `${options.dailyFlowTrackHeight / 2}px`);
  const flow: Flow = {
    track, canvas, ctx, fill, options, palette, win, doc, target: initial, actual: initial,
    distance: 0, boost: 0, age: Infinity,
    particles: Array.from({ length: 145 }, (_, i) => ({
      seed: noise(i, 1), lane: noise(i, 2), speed: .72 + noise(i, 3) * .57,
      size: .55 + noise(i, 4) * .9, brightness: .37 + noise(i, 5) * .63, kind: noise(i, 6)
    })),
    width: 0, height: 0, pixelRatio: 1, last: 0, raf: 0, timer: 0, attached: false, attempts: 0, disposed: false,
    onVisibility: () => { /* assigned below */ }
  };
  instances.set(track, flow);
  flow.onVisibility = () => { if (!doc.hidden) start(flow); else pause(flow); };
  doc.addEventListener("visibilitychange", flow.onVisibility);
  start(flow);
}

export function patchDailyFlow(track: HTMLElement, score: number, accelerate = false): void {
  const flow = instances.get(track);
  if (!flow || !Number.isFinite(score)) return;
  const next = clamp(score, 0, 100);
  if (accelerate && next > flow.target && flow.options.dailyFlowBoostPercent > 0) flow.age = 0;
  flow.target = next;
  start(flow);
}

function pause(flow: Flow): void {
  if (flow.raf) flow.win.cancelAnimationFrame(flow.raf);
  if (flow.timer) flow.win.clearTimeout(flow.timer);
  flow.raf = 0; flow.timer = 0; flow.last = 0;
}

function dispose(flow: Flow): void {
  if (flow.disposed) return;
  flow.disposed = true;
  pause(flow);
  flow.doc.removeEventListener("visibilitychange", flow.onVisibility);
  instances.delete(flow.track);
}

function start(flow: Flow): void {
  if (flow.disposed || flow.doc.hidden || flow.raf || flow.timer) return;
  flow.raf = flow.win.requestAnimationFrame(now => frame(flow, now));
}

function frame(flow: Flow, now: number): void {
  flow.raf = 0;
  if (flow.disposed) return;
  if (!flow.track.isConnected) {
    if (flow.attached || ++flow.attempts > 15) { dispose(flow); return; }
    start(flow); // off-DOM render may be atomically committed one frame later
    return;
  }
  flow.attached = true;
  if (flow.doc.hidden) return;
  const rect = flow.track.getBoundingClientRect();
  if (rect.bottom < 0 || rect.top > flow.win.innerHeight || rect.right < 0 || rect.left > flow.win.innerWidth) {
    flow.timer = flow.win.setTimeout(() => { flow.timer = 0; start(flow); }, 350);
    return; // do not paint offscreen routes
  }
  const reduced = flow.win.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const dt = flow.last ? Math.min(45, now - flow.last) : 16;
  flow.last = now;
  const relaxation = 1 - Math.exp(-dt / 390);
  flow.actual += (flow.target - flow.actual) * relaxation;
  if (Math.abs(flow.target - flow.actual) < .03) flow.actual = flow.target;
  flow.age += dt;
  const desired = reduced ? 0 : dailyFlowBoostEnvelope(flow.age) * flow.options.dailyFlowBoostPercent / 100;
  const tau = desired > flow.boost ? 105 : 260;
  flow.boost += (desired - flow.boost) * (1 - Math.exp(-dt / tau));
  if (flow.boost < .0003 && desired === 0) flow.boost = 0;
  if (!reduced) flow.distance += dailyFlowSpeed(flow.actual, flow.options.dailyFlowSpeedCoefficient) * (1 + flow.boost) * dt / 1000;
  paint(flow, rect.width, rect.height);
  // With no filled section there are no visible particles; resume on score change.
  if (!reduced && (flow.actual > 0 || flow.target > 0 || flow.boost > 0)) start(flow);
}

function paint(flow: Flow, width: number, height: number): void {
  if (width <= 0 || height <= 0) return;
  const { canvas, ctx } = flow;
  const dpr = Math.min(2, flow.win.devicePixelRatio || 1);
  if (flow.width !== width || flow.height !== height || flow.pixelRatio !== dpr) {
    flow.width = width; flow.height = height; flow.pixelRatio = dpr;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  ctx.clearRect(0, 0, width, height);
  flow.fill.style.width = `${flow.actual.toFixed(2)}%`;
  const filled = width * flow.actual / 100;
  if (filled < .5) return;
  ctx.save();
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(0, 0, filled, height, height / 2);
  else ctx.rect(0, 0, filled, height);
  ctx.clip();
  ctx.globalCompositeOperation = "screen";
  const count = Math.min(flow.particles.length, Math.round(width * (.034 + .034 * flow.actual / 100)));
  const radius = flow.options.dailyFlowParticleRadius;
  const color = flow.palette.particle.join(",");
  for (let i = 0; i < count; i++) {
    const particle = flow.particles[i];
    const x = ((particle.seed * width + flow.distance * particle.speed) % (width + 32)) - 16;
    if (x < -radius * 7 || x > filled + radius * 7) continue;
    const y = height * (.12 + .76 * particle.lane);
    const r = Math.max(.17, radius * particle.size);
    const a = (.32 + .51 * particle.brightness) * (.83 + .12 * flow.actual / 100);
    // Diffuse bloom + precise luminous core create depth within the narrow capsule.
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r * 3.25);
    glow.addColorStop(0, `rgba(${color},${a * .29})`);
    glow.addColorStop(.33, `rgba(${color},${a * .12})`);
    glow.addColorStop(1, `rgba(${color},0)`);
    ctx.fillStyle = glow;
    ctx.fillRect(x - r * 3.25, y - r * 3.25, r * 6.5, r * 6.5);
    if (particle.kind < .24) {
      const len = r * (2.3 + 1.3 * particle.brightness) * (1 + flow.actual / 240);
      const tail = ctx.createLinearGradient(x - len, y, x, y);
      tail.addColorStop(0, `rgba(${color},0)`);
      tail.addColorStop(.7, `rgba(${color},${a * .23})`);
      tail.addColorStop(1, `rgba(${color},${a * .78})`);
      ctx.strokeStyle = tail;
      ctx.lineWidth = Math.max(.38, r * .47);
      ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(x - len, y); ctx.lineTo(x, y); ctx.stroke();
    }
    ctx.fillStyle = `rgba(${color},${a})`;
    ctx.beginPath(); ctx.arc(x, y, Math.max(.2, r * .45), 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}
