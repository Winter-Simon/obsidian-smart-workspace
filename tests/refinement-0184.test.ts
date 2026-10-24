import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { quickCaptureIdentityCachePath, FOCUSED_FLASHNOTE_CAPTURE_SCRIPT } from "../src/actions/focused-flashnote-capture.ts";

const root = new URL("../", import.meta.url);
const todos = readFileSync(new URL("src/render/modules/todos.ts", root), "utf8");
const statistics = readFileSync(new URL("src/render/statistics.ts", root), "utf8");
const styles = readFileSync(new URL("styles.css", root), "utf8");
const main = readFileSync(new URL("src/main.ts", root), "utf8");

test("v0.18.4 Today keeps a two-column shell with a unified right queue", () => {
  assert.match(todos, /smart-workspace-duty-column is-left/);
  assert.match(todos, /smart-workspace-duty-column is-right/);
  assert.match(todos, /smart-workspace-duty-separator/);
  assert.match(todos, /renderUnifiedQueue\(plugin, column, todos/);
  assert.doesNotMatch(todos, /每日待办|一般待办/);
  assert.match(styles, /\.smart-workspace-duty-columns\s*\{[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+9px\s+minmax\(0,\s*1fr\)/);
  assert.match(styles, /\.smart-workspace-duty-separator\s*\{[\s\S]*grid-column:\s*2/);
});

test("v0.18.4 Status Rail completion track grows before close action", () => {
  const rail = styles.slice(styles.indexOf(".sws-today-status-rail {"), styles.indexOf(".sws-feedback-grade--aplus"));
  assert.match(rail, /flex-wrap:\s*nowrap/);
  assert.match(rail, /\.sws-today-status-rail \.sws-today-progress \{[^}]*flex:\s*1 1 auto/);
  assert.match(rail, /\.sws-today-status-rail \.sws-today-progress-track \{[^}]*flex:\s*1 1 auto/);
});

test("v0.18.4 Quick Capture caches Obsidian PNG and exposes identity diagnostics", () => {
  assert.equal(quickCaptureIdentityCachePath({ LOCALAPPDATA: "C:\\Users\\demo" }), "C:\\Users\\demo\\Smart WorkSpace\\Assets\\obsidian.png");
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /SMART_CAPTURE_IDENTITY_CACHE_PATH/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /cache-written/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /candidate-failed/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /ImageFormat\]::Png/);
  assert.match(main, /target === "flashnote"[\s\S]*openFlashnoteModal/);
  assert.match(main, /target === "todo" \? "待办" : "实录"/);
});

test("Statistics renders Execution / Year / Habits without the Month surface", () => {
  assert.match(statistics, /createWorkspaceTabs\(shell/);
  assert.match(statistics, /active: plugin\.statisticsTab/);
  assert.match(statistics, /\{ id: "trend", label: "执行" \}[\s\S]*\{ id: "year", label: "年" \}[\s\S]*\{ id: "habits", label: "习惯" \}/);
  assert.doesNotMatch(statistics, /\{ id: "month", label:/);
  assert.match(statistics, /renderTrend\(plugin, body/);
  assert.match(statistics, /30日/);
  assert.match(statistics, /90日/);
  assert.match(statistics, /sws-statistics-execution-comparison/);
  assert.match(main, /statisticsTrendRange/);
});
