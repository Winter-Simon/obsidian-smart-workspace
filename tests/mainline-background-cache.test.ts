import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../src/render/hero-readability.ts", import.meta.url), "utf8");

test("Today mainline adaptive contrast caches by image identity and crop state", () => {
  assert.match(source, /const mainlineTextToneCache = new Map/);
  assert.match(source, /file instanceof TFile \? file\.stat\.mtime : 0/);
  assert.match(source, /s\.mainlineBackgroundFit/);
  assert.match(source, /s\.mainlineBackgroundZoom/);
  assert.match(source, /s\.mainlineBackgroundFocalX/);
  assert.match(source, /s\.mainlineBackgroundFocalY/);
  assert.match(source, /canvasHeight/);

  const apply = source.slice(
    source.indexOf("export async function applyHeroReadability"),
    source.length
  );
  assert.match(apply, /mainlineTextToneCache\.get\(sample\.key\)/);
  assert.match(apply, /cached === "dark" \|\| cached === "light"/);
  assert.match(apply, /if \(!pending\)/);
  assert.match(apply, /mainlineTextToneCache\.set\(sample\.key, pending\)/);
  assert.doesNotMatch(apply, /readBinary\(/);
});

test("mainline image decoding only happens inside the cached sampler", () => {
  const sampler = source.slice(
    source.indexOf("async function sampleMainlineTextTone"),
    source.indexOf("export async function applyHeroReadability")
  );
  assert.match(sampler, /adapter\.readBinary\(path\)/);
  assert.match(sampler, /new Image\(\)/);
  assert.match(sampler, /getImageData\(/);
  assert.match(source, /MAX_MAINLINE_TONE_CACHE_ENTRIES = 24/);
});
