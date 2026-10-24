import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_FOCUS_CJK_FONT, DEFAULT_FOCUS_DISPLAY_FONT, DEFAULT_FOCUS_DISPLAY_GLYPH, DEFAULT_FOCUS_LATIN_FONT, FOCUS_FONT_PRESETS, matchingFocusFontPreset, normalizeFocusDisplayGlyph, normalizeFocusFontFamily } from "../src/focus/display.ts";
import { FOCUS_FLOAT_HTML } from "../src/focus/desktop-view.ts";
import { cloneDefaultSettings, migrateSettingsData, SETTINGS_SCHEMA_VERSION } from "../src/settings/model.ts";
import { createFocusLaunchDraft } from "../src/focus/launch-model.ts";
import { DEFAULT_FOCUS_PLAN } from "../src/focus/types.ts";

test("Focus display glyph supports default, custom graphemes and deliberate blank", () => {
  assert.equal(DEFAULT_FOCUS_DISPLAY_GLYPH, "🍅");
  assert.equal(cloneDefaultSettings().focusDisplayGlyph, "🍅");
  assert.equal(normalizeFocusDisplayGlyph(" 🌱 "), "🌱");
  assert.equal(normalizeFocusDisplayGlyph("⚛️ extra"), "⚛️");
  assert.equal(normalizeFocusDisplayGlyph("📚books"), "📚");
  assert.equal(normalizeFocusDisplayGlyph(""), "");
  assert.equal(normalizeFocusDisplayGlyph("long token"), "l");
  assert.equal(normalizeFocusDisplayGlyph(undefined), "🍅");
});

test("Focus typography keeps independent display, CJK and Latin families with curated defaults", () => {
  const settings = cloneDefaultSettings();
  assert.equal(settings.focusFontDisplay, DEFAULT_FOCUS_DISPLAY_FONT);
  assert.equal(settings.focusFontCjk, DEFAULT_FOCUS_CJK_FONT);
  assert.equal(settings.focusFontLatin, DEFAULT_FOCUS_LATIN_FONT);
  assert.equal(normalizeFocusFontFamily("  霞鹜文楷  ", DEFAULT_FOCUS_CJK_FONT), "霞鹜文楷");
  assert.equal(normalizeFocusFontFamily("Inter; color:red", DEFAULT_FOCUS_LATIN_FONT), "Inter color:red");
  const migrated = migrateSettingsData({ schemaVersion: 27 });
  assert.equal(migrated.focusFontDisplay, DEFAULT_FOCUS_CJK_FONT);
  assert.equal(migrated.focusFontCjk, DEFAULT_FOCUS_CJK_FONT);
  assert.equal(migrated.focusFontLatin, DEFAULT_FOCUS_LATIN_FONT);
  const defaultPreset = FOCUS_FONT_PRESETS.find((preset) => preset.id === "gewu")!;
  assert.equal(matchingFocusFontPreset(defaultPreset.display, defaultPreset.cjk, defaultPreset.latin)?.id, "gewu");
});

test("native Focus projects three typography layers without mixing timer numerals into CJK", () => {
  assert.match(FOCUS_FLOAT_HTML, /--focus-font-display:/);
  assert.match(FOCUS_FLOAT_HTML, /--focus-font-cjk:/);
  assert.match(FOCUS_FLOAT_HTML, /--focus-font-latin:/);
  assert.match(FOCUS_FLOAT_HTML, /value-box input\[type=number\][^}]*font-family:var\(--focus-font-latin\)/);
  assert.match(FOCUS_FLOAT_HTML, /\.unit\{[^}]*font-family:var\(--focus-font-latin\)/);
  assert.match(FOCUS_FLOAT_HTML, /\.clock\{[^}]*font-family:var\(--focus-font-latin\)/);
  assert.match(FOCUS_FLOAT_HTML, /\.launch-heading h1\{[^}]*font-family:var\(--focus-font-display\)/);
  assert.match(FOCUS_FLOAT_HTML, /setProperty\?\.\('--focus-font-display',fontDisplay\)/);
  assert.match(FOCUS_FLOAT_HTML, /setProperty\?\.\('--focus-font-cjk',fontCjk\)/);
  assert.match(FOCUS_FLOAT_HTML, /setProperty\?\.\('--focus-font-latin',fontLatin\)/);
});

test("glyph migration persists independently and never changes the Focus subject", () => {
  assert.equal(migrateSettingsData({ schemaVersion: 26 }).focusDisplayGlyph, "🍅");
  assert.equal(migrateSettingsData({ schemaVersion: SETTINGS_SCHEMA_VERSION, focusDisplayGlyph: "" }).focusDisplayGlyph, "");
  const draft = createFocusLaunchDraft({ kind: "free" }, "阅读论文", DEFAULT_FOCUS_PLAN);
  const settings = cloneDefaultSettings();
  settings.focusDisplayGlyph = "⚛️";
  assert.equal(draft.subject, "阅读论文");
  assert.doesNotMatch(draft.subject, /🍅|⚛️/);
});

function renderFloat(payload: Record<string, unknown>) {
  const elements = new Map<string, any>();
  const element = (id: string) => {
    if (!elements.has(id)) elements.set(id, {
      id,
      hidden: false,
      textContent: "",
      title: "",
      className: "",
      disabled: false,
      dataset: {},
      style: {},
      value: "",
      focus() {},
      setAttribute(name: string, value: string) { this[name] = value; }
    });
    return elements.get(id);
  };
  const document = {
    body: { className: "", style: {} as Record<string, string> },
    getElementById: element,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => element(`generated-${elements.size}`)
  };
  const window: Record<string, any> = {};
  const scripts = [...FOCUS_FLOAT_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  Function("window", "document", "structuredClone", scripts[0][1])(window, document, structuredClone);
  window.render({
    active: true,
    density: "standard",
    dark: false,
    glyph: "🍅",
    fontDisplay: "Test Display",
    fontCjk: "Test CJK",
    fontLatin: "Test Latin",
    subject: "阅读论文",
    context: "自由专注",
    clock: "24:59",
    state: "专注中",
    phaseKind: "focus",
    phaseMinutes: 25,
    paused: false,
    break: false,
    recovery: false,
    checkpoint: false,
    topmost: true,
    hasContext: false,
    initialize: false,
    error: "",
    ...payload
  });
  assert.equal((document.body as any).style.fontFamily, String((payload.fontCjk ?? "Test CJK")));
  return { document, element };
}

test("native renderer keeps glyph presentation independent from the raw subject", () => {
  let view = renderFloat({ glyph: "🌱", subject: "阅读论文" });
  assert.equal(view.element("active-icon").textContent, "🌱");
  assert.equal(view.element("subjectLabel").textContent, "阅读论文");

  view = renderFloat({ glyph: "", subject: "阅读论文" });
  assert.equal(view.element("active-icon").textContent, "");
  assert.equal(view.element("subjectLabel").textContent, "阅读论文");

  view = renderFloat({ glyph: "🌱", break: true, phaseKind: "short-break" });
  assert.equal(view.element("active-icon").textContent, "☕");

  view = renderFloat({ glyph: "🌱", checkpoint: true });
  assert.equal(view.element("active-icon").textContent, "🌱");
  view = renderFloat({ glyph: "🌱", roundCompleted: true });
  assert.equal(view.element("active-icon").textContent, "✓");
});
