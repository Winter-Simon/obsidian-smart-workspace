/**
 * Minimal launcher runtime. Avoid parsing the 500 KB CodeMirror editor in a
 * search/create-only Electron window. Editor windows still load the full
 * unchanged CodeMirror runtime.
 */
import { thoughtLauncherGroups, thoughtDateLabel } from "./launcher";
import { THOUGHT_THEME_KEYS, type ThoughtTheme } from "./theme";

declare global {
  interface Window { thoughtUI: any; }
}

const fontCache = new Set<string>();
window.thoughtUI = {
  ...(window.thoughtUI || {}),
  groups: thoughtLauncherGroups,
  dateLabel: thoughtDateLabel,
  theme(theme: ThoughtTheme) {
    if (!theme) return;
    for (const key of THOUGHT_THEME_KEYS) {
      const value = theme[key];
      if (typeof value === "string" && value.length < 1024)
        document.documentElement.style.setProperty("--thought-" + key, value);
    }
    document.body.classList.toggle("theme-dark", theme.dark === "true");
    for (const font of theme.fontFaces || []) {
      const key = JSON.stringify(font);
      if (fontCache.has(key)) continue;
      if (font.source.length > 2_000_000 ||
        Array.from(font.source.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi))
          .some((match) => !/^data:(?:font\/|application\/(?:font|x-font))/i.test(match[2]))) continue;
      try {
        const face = new FontFace(font.family.replace(/["']/g, ""), font.source,
          { weight: font.weight, style: font.style });
        (document.fonts as FontFaceSet & { add(face: FontFace): FontFaceSet }).add(face);
        void face.load().catch(() => {});
        fontCache.add(key);
      } catch { /* Keep system font fallback. */ }
    }
  }
};
