import { t } from '../i18n/messages';
export const DEFAULT_FOCUS_DISPLAY_GLYPH = "🍅";
export const DEFAULT_FOCUS_DISPLAY_FONT = '"霞鹭文楷", "LXGW WenKai", "霞鹜文楷", STKaiti, KaiTi, serif';
export const DEFAULT_FOCUS_CJK_FONT = '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';
export const DEFAULT_FOCUS_LATIN_FONT = '"Segoe UI Variable", "Segoe UI", Inter, system-ui, sans-serif';
export const DEFAULT_FOCUS_NUMERIC_FONT = 'Calibri, Carlito, Arial, sans-serif';

export interface FocusSingleFontPreset {
  id: string;
  label: string;
  family: string;
}

/** The former CJK preference is now the single body face across every Focus surface. */
const focusFontLabelKeys = {
  modern: 'settings.modernFont', wenkai: 'settings.wenkaiFont', academic: 'settings.academicFont',
  system: 'settings.systemFont', calibri: 'settings.calibriFont',
} as const;

export function focusFontPresetLabel(preset: FocusSingleFontPreset): string {
  const key = focusFontLabelKeys[preset.id as keyof typeof focusFontLabelKeys];
  return key ? t(key) : preset.label;
}

export const FOCUS_BODY_FONT_PRESETS: readonly FocusSingleFontPreset[] = [
  { id: "modern", label: "现代无衬线（默认）", family: DEFAULT_FOCUS_CJK_FONT },
  { id: "wenkai", label: "霞鹜文楷 / LXGW WenKai", family: '"LXGW WenKai", "霞鹜文楷", STKaiti, KaiTi, serif' },
  { id: "academic", label: "学术宋体", family: '"Noto Serif CJK SC", "Source Han Serif SC", SimSun, serif' },
  { id: "system", label: "系统界面字体", family: 'system-ui, "Microsoft YaHei UI", sans-serif' }
] as const;

export const FOCUS_NUMERIC_FONT_PRESETS: readonly FocusSingleFontPreset[] = [
  { id: "calibri", label: "Calibri（默认）", family: DEFAULT_FOCUS_NUMERIC_FONT },
  { id: "segoe", label: "Segoe UI", family: '"Segoe UI Variable", "Segoe UI", Inter, system-ui, sans-serif' },
  { id: "inter", label: "Inter", family: 'Inter, "Segoe UI Variable", "Segoe UI", system-ui, sans-serif' },
  { id: "times", label: "Times New Roman", family: '"Times New Roman", Georgia, serif' },
  { id: "mono", label: "JetBrains Mono / Consolas", family: '"JetBrains Mono", Consolas, "Cascadia Mono", monospace' }
] as const;

export type FocusFontPresetId = "gewu" | "modern" | "bookish" | "academic" | "mono";
export interface FocusFontPreset {
  id: FocusFontPresetId;
  label: string;
  description: string;
  display: string;
  cjk: string;
  latin: string;
}

/** Curated three-layer typography combinations for Focus. */
export const FOCUS_FONT_PRESETS: readonly FocusFontPreset[] = [
  {
    id: "gewu",
    label: "默认（推荐）",
    description: "书卷标题 + 现代正文 + 清晰数字",
    display: DEFAULT_FOCUS_DISPLAY_FONT,
    cjk: DEFAULT_FOCUS_CJK_FONT,
    latin: DEFAULT_FOCUS_LATIN_FONT
  },
  {
    id: "modern",
    label: "现代极简",
    description: "标题与正文统一使用现代黑体，数字保持界面感",
    display: '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", sans-serif',
    cjk: '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", sans-serif',
    latin: 'Inter, "Segoe UI Variable", "Segoe UI", system-ui, sans-serif'
  },
  {
    id: "bookish",
    label: "书卷一致",
    description: "标题与正文都偏文楷，适合更强的阅读风格",
    display: DEFAULT_FOCUS_DISPLAY_FONT,
    cjk: '"霞鹭文楷", "LXGW WenKai", "霞鹜文楷", STKaiti, KaiTi, serif',
    latin: '"Segoe UI Variable", "Segoe UI", Inter, system-ui, sans-serif'
  },
  {
    id: "academic",
    label: t('settings.academicFont'),
    description: "中文使用思源/宋体，英文使用经典衬线体",
    display: '"Noto Serif CJK SC", "Source Han Serif SC", SimSun, serif',
    cjk: '"Noto Serif CJK SC", "Source Han Serif SC", SimSun, serif',
    latin: 'Georgia, "Times New Roman", Times, serif'
  },
  {
    id: "mono",
    label: "等宽计时",
    description: "保留书卷标题，正文现代，数字使用等宽字体",
    display: DEFAULT_FOCUS_DISPLAY_FONT,
    cjk: DEFAULT_FOCUS_CJK_FONT,
    latin: '"JetBrains Mono", Consolas, "Cascadia Mono", monospace'
  }
] as const;

export function matchingFocusFontPreset(display: string, cjk: string, latin: string): FocusFontPreset | undefined {
  return FOCUS_FONT_PRESETS.find((preset) => preset.display === display && preset.cjk === cjk && preset.latin === latin);
}

/** Presentation-only glyph. Blank deliberately hides it; invalid values use the default. */
export function normalizeFocusDisplayGlyph(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_FOCUS_DISPLAY_GLYPH;
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    const Segmenter = (Intl as unknown as { Segmenter?: new (locale?: string, options?: { granularity: "grapheme" }) => { segment(input: string): Iterable<{ segment: string }> } }).Segmenter;
    const first = Segmenter ? Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(trimmed))[0]?.segment : undefined;
    if (first) return first;
  } catch { /* Fall through for older Electron/Node runtimes. */ }
  return Array.from(trimmed).slice(0, 2).join("");
}

/** Font-family preference used only by Focus presentation. */
export function normalizeFocusFontFamily(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const normalized = value.replace(/[\r\n\t]+/g, " ").replace(/[;{}<>]/g, "").trim().slice(0, 180);
  return normalized || fallback;
}

/**
 * One-time migration for the unified numeric face. A non-empty new preference
 * wins; otherwise reuse the former ring selector, then the legacy Focus
 * English/numeric face, and finally the timer's historical Calibri default.
 */
export function resolveFocusNumericFont(settings: {
  focusFontNumeric?: unknown;
  focusOrbAppearance?: unknown;
  focusFontLatin?: unknown;
}): string {
  const explicit = normalizeFocusFontFamily(settings.focusFontNumeric, "");
  if (explicit) return explicit;

  const appearance = settings.focusOrbAppearance && typeof settings.focusOrbAppearance === "object"
    ? settings.focusOrbAppearance as Record<string, unknown> : {};
  const ringChoice = appearance.fontChoice;
  if (ringChoice === "calibri") return DEFAULT_FOCUS_NUMERIC_FONT;
  if (ringChoice === "times") return '"Times New Roman", Georgia, serif';
  if (ringChoice === "segoe") return '"Segoe UI", Arial, sans-serif';

  const legacy = normalizeFocusFontFamily(settings.focusFontLatin, "");
  return legacy || DEFAULT_FOCUS_NUMERIC_FONT;
}
