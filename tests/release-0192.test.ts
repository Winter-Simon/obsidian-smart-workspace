import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { resolveQuickCaptureIdentity, FOCUSED_FLASHNOTE_CAPTURE_SCRIPT } from "../src/actions/focused-flashnote-capture.ts";

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("0.19.2 Calendar removes period title and full-surface motion", () => {
  const calendar = read("src/render/calendar.ts");
  const styles = read("styles.css");
  assert.doesNotMatch(calendar, /calendar-period-title|periodTitle/);
  assert.doesNotMatch(styles, /\.sws-calendar-period-title/);
  assert.match(styles, /\.sws-calendar-navigation\s*\{[^}]*display:\s*flex/);
  assert.match(styles, /\.sws-calendar-navigation > \[data-calendar-command="period"\]\s*\{[^}]*font-size:\s*1\.13rem/);
  assert.match(styles, /\.sws-calendar-surface\.is-inactive\s*\{[\s\S]*display:\s*none/);
  assert.doesNotMatch(styles, /\.sws-calendar-stage\.is-transitioning/);
  assert.match(calendar, /patchDayInspector\(plugin, root, state\)/);
  assert.match(calendar, /inspector\.dataset\.contentKey/);
});

test("0.19.2 Deadline strips show only the project name while retaining accessibility", () => {
  const calendar = read("src/render/calendar.ts");
  assert.match(calendar, /button\.createSpan\(\{ text: deadline\.projectName/);
  assert.match(calendar, /const accessibleLabel = `项目截止 · \$\{deadline\.projectName\} · \$\{deadline\.date\}`/);
  assert.match(calendar, /sws-calendar-event-strip/);
  assert.doesNotMatch(calendar, /text: `截止 ·/);
});

test("0.19.2 Grade families retain semantic foreground and tinted backgrounds", () => {
  const styles = read("styles.css");
  assert.match(styles, /\.sws-feedback-grade--a\s*\{[^}]*#8052ad/);
  assert.match(styles, /\.sws-feedback-grade--bplus[^{]*\{[^}]*#3976a8/);
  assert.match(styles, /\.sws-feedback-grade--cplus[^{]*\{[^}]*#3f835f/);
});

test("0.19.2 custom identity uses adapter-backed validity even without a TFile", () => {
  const main = read("src/main.ts");
  const settings = read("src/settings/tab.ts");
  const result = resolveQuickCaptureIdentity({
    mode: "custom",
    bundledPath: "C:\\plugin\\assets\\obsidian.png",
    bundledExists: true,
    customPath: "C:\\vault\\.smart-workspace\\assets\\quick-capture\\identity.png",
    customExists: true
  });
  assert.equal(result.sourceKind, "custom");
  assert.equal(result.customExists, true);
  assert.match(main, /await adapter\.exists\(custom\)/);
  assert.match(main, /await adapter\.readBinary\(custom\)/);
  assert.doesNotMatch(main.slice(main.indexOf("private async flashnoteCaptureIdentityPaths")), /getAbstractFileByPath\(custom\)/);
  assert.match(settings, /await this\.app\.vault\.adapter\.readBinary\(path\)/);
  assert.match(settings, /URL\.createObjectURL\(new Blob/);
});

test("0.19.2 bundled identity and WPF rendering contracts are high-DPI safe", () => {
  const asset = readFileSync(new URL("../assets/obsidian.png", import.meta.url));
  assert.equal(asset.readUInt32BE(16), 512);
  assert.equal(asset.readUInt32BE(20), 512);
  assert.match(read("assets/obsidian.svg"), /<svg/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /BitmapScalingMode\]::Fant/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /Stretch='Uniform'/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /CreateOptions='IgnoreImageCache'/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /windowActualHeight=\$window\.ActualHeight/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /statusActualHeight=\$status\.ActualHeight/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$status\.Visibility='Hidden'/);
});
