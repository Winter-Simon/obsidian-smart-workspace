import type SmartHomepagePlugin from "../main";
import { TFile } from "obsidian";

type HeroKind = "today" | "week";
function heroBackgroundSettings(plugin: SmartHomepagePlugin, kind: HeroKind) {
  const s = plugin.settings;
  return kind === "week" ? { Fit: s.weeklyMainlineBackgroundFit, Zoom: s.weeklyMainlineBackgroundZoom, FocalX: s.weeklyMainlineBackgroundFocalX, FocalY: s.weeklyMainlineBackgroundFocalY, TextTone: s.weeklyMainlineBackgroundTextTone, ImagePath: s.weeklyMainlineBackgroundImagePath } : { Fit: s.mainlineBackgroundFit, Zoom: s.mainlineBackgroundZoom, FocalX: s.mainlineBackgroundFocalX, FocalY: s.mainlineBackgroundFocalY, TextTone: s.mainlineBackgroundTextTone, ImagePath: s.mainlineBackgroundImagePath };
}

type MainlineTextTone = "dark" | "light";

type MainlineToneSample = {
  key: string;
  canvasHeight: number;
};

const mainlineTextToneCache = new Map<string, MainlineTextTone | Promise<MainlineTextTone>>();
const MAX_MAINLINE_TONE_CACHE_ENTRIES = 24;

function mainlineToneSample(plugin: SmartHomepagePlugin, rail: HTMLElement, path: string, kind: HeroKind): MainlineToneSample {
  const rect = rail.getBoundingClientRect();
  const canvasWidth = 96;
  const ratio = rect.width > 0 ? rect.height / rect.width : 0.22;
  const canvasHeight = Math.max(24, Math.min(56, Math.round(canvasWidth * ratio)));
  const file = plugin.app.vault.getAbstractFileByPath(path);
  const modified = file instanceof TFile ? file.stat.mtime : 0;
  const key = [
    path,
    modified,
    heroBackgroundSettings(plugin, kind).Fit,
    heroBackgroundSettings(plugin, kind).Zoom,
    heroBackgroundSettings(plugin, kind).FocalX,
    heroBackgroundSettings(plugin, kind).FocalY,
    canvasHeight
  ].join("|");
  return { key, canvasHeight };
}

function trimMainlineToneCache(): void {
  while (mainlineTextToneCache.size > MAX_MAINLINE_TONE_CACHE_ENTRIES) {
    const oldest = mainlineTextToneCache.keys().next().value as string | undefined;
    if (!oldest) return;
    mainlineTextToneCache.delete(oldest);
  }
}

async function sampleMainlineTextTone(plugin: SmartHomepagePlugin, path: string, canvasHeight: number, kind: HeroKind): Promise<MainlineTextTone> {
  const bytes = await plugin.app.vault.adapter.readBinary(path);
  if (!bytes.byteLength) return "dark";
  const objectUrl = URL.createObjectURL(new Blob([bytes], { type: mainlineImageMime(path) }));
  try {
    const image = new Image();
    image.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Unable to decode mainline background"));
      image.src = objectUrl;
    });
    const canvasWidth = 96;
    const canvas = document.createElement("canvas");
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx || !image.naturalWidth || !image.naturalHeight) return "dark";
    const fitScale = heroBackgroundSettings(plugin, kind).Fit === "contain"
      ? Math.min(canvasWidth / image.naturalWidth, canvasHeight / image.naturalHeight)
      : Math.max(canvasWidth / image.naturalWidth, canvasHeight / image.naturalHeight);
    const zoom = Math.min(2.2, Math.max(1, heroBackgroundSettings(plugin, kind).Zoom / 100));
    const drawWidth = image.naturalWidth * fitScale * zoom;
    const drawHeight = image.naturalHeight * fitScale * zoom;
    const focalX = Math.min(1, Math.max(0, heroBackgroundSettings(plugin, kind).FocalX / 100));
    const focalY = Math.min(1, Math.max(0, heroBackgroundSettings(plugin, kind).FocalY / 100));
    const drawX = (canvasWidth - drawWidth) * focalX;
    const drawY = (canvasHeight - drawHeight) * focalY;
    ctx.clearRect(0, 0, canvasWidth, canvasHeight);
    ctx.drawImage(image, drawX, drawY, drawWidth, drawHeight);
    const sampleWidth = Math.max(1, Math.floor(canvasWidth * 0.62));
    const pixels = ctx.getImageData(0, 0, sampleWidth, canvasHeight).data;
    let luminanceTotal = 0;
    let weightTotal = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3]! / 255;
      if (alpha < 0.08) continue;
      const r = pixels[i]! / 255;
      const g = pixels[i + 1]! / 255;
      const b = pixels[i + 2]! / 255;
      const linear = (value: number): number => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      const luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
      luminanceTotal += luminance * alpha;
      weightTotal += alpha;
    }
    const average = weightTotal > 0 ? luminanceTotal / weightTotal : 0.75;
    return average < 0.34 ? "light" : "dark";
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function setMainlineTextTone(rail: HTMLElement, tone: "dark" | "light"): void {
  rail.classList.remove("is-text-dark", "is-text-light");
  rail.classList.add(tone === "light" ? "is-text-light" : "is-text-dark");
}

function mainlineImageMime(path: string): string {
  const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".svg") return "image/svg+xml";
  if (ext === ".ico") return "image/x-icon";
  return "image/png";
}

export async function applyHeroReadability(plugin: SmartHomepagePlugin, rail: HTMLElement, kind: HeroKind = "today"): Promise<void> {
  const configured = heroBackgroundSettings(plugin, kind).TextTone;
  if (configured === "dark" || configured === "light") {
    setMainlineTextTone(rail, configured);
    return;
  }
  const path = heroBackgroundSettings(plugin, kind).ImagePath;
  if (!path) {
    setMainlineTextTone(rail, "dark");
    return;
  }
  const sample = mainlineToneSample(plugin, rail, path, kind);
  const cached = mainlineTextToneCache.get(sample.key);
  if (cached === "dark" || cached === "light") {
    setMainlineTextTone(rail, cached);
    return;
  }
  let pending = cached;
  if (!pending) {
    pending = sampleMainlineTextTone(plugin, path, sample.canvasHeight, kind);
    mainlineTextToneCache.set(sample.key, pending);
    trimMainlineToneCache();
    void pending.then((tone) => {
      if (mainlineTextToneCache.get(sample.key) === pending) mainlineTextToneCache.set(sample.key, tone);
    }).catch(() => {
      if (mainlineTextToneCache.get(sample.key) === pending) mainlineTextToneCache.delete(sample.key);
    });
  }
  try {
    const tone = await pending;
    if (!rail.isConnected || heroBackgroundSettings(plugin, kind).ImagePath !== path) return;
    const latestTone = heroBackgroundSettings(plugin, kind).TextTone;
    if (latestTone !== "auto") { setMainlineTextTone(rail, latestTone); return; }
    const current = mainlineToneSample(plugin, rail, path, kind);
    if (current.key !== sample.key) {
      rail.win.requestAnimationFrame(() => void applyHeroReadability(plugin, rail, kind));
      return;
    }
    setMainlineTextTone(rail, tone);
  } catch (error) {
    console.warn("[Smart WorkSpace] Mainline background contrast sampling unavailable", { path, error });
    if (rail.isConnected) setMainlineTextTone(rail, "dark");
  }
}
