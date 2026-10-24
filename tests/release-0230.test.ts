import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { cloneDefaultSettings, migrateSettingsData, SETTINGS_SCHEMA_VERSION } from "../src/settings/model.ts";

const workspace = readFileSync(new URL("../src/render/workspace.ts", import.meta.url), "utf8");
const todos = readFileSync(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
const header = readFileSync(new URL("../src/render/header.ts", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
const settings = readFileSync(new URL("../src/settings/tab.ts", import.meta.url), "utf8");
const float = readFileSync(new URL("../src/focus/desktop-float.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("0.23 settings add only presentation preferences and safe header-image defaults", () => {
  assert.ok(SETTINGS_SCHEMA_VERSION >= 33);
  const defaults = cloneDefaultSettings();
  assert.equal(defaults.focusFloatDensity, "standard");
  assert.equal(defaults.focusFloatDockSide, "right");
  assert.equal(defaults.headerBackgroundMode, "hidden");
  assert.equal(defaults.headerBackgroundImagePath, "");
  assert.equal(defaults.headerBackgroundTransparency, 78);
  const migrated = migrateSettingsData({ schemaVersion: 30 });
  assert.equal(migrated.focusFloatDensity, "standard");
  assert.equal(migrated.focusFloatDockSide, "right");
  assert.equal(migrated.headerBackgroundMode, "hidden");
  assert.equal(migrated.headerBackgroundTransparency, 78);
});

test("0.23 Today inserts one quiet mainline rail ahead of existing status and queue surfaces", () => {
  const dispatch = workspace.slice(workspace.indexOf("export function renderDispatchConsole"), workspace.indexOf("export function renderDispatchModule"));
  assert.ok(dispatch.indexOf("renderMainlineRail") < dispatch.indexOf("renderFeedbackStrip"));
  assert.match(workspace, /尚未选择主线/);
  assert.match(workspace, /从今日待办或今日推进中指定一项/);
  assert.match(workspace, /openFocusForMainline/);
  assert.match(todos, /设为今日主线/);
  const queueRenderer = todos.slice(todos.indexOf("function renderQueueTodo"), todos.indexOf("function queueTodoKey"));
  assert.doesNotMatch(queueRenderer, /sws-mainline-badge/);
  assert.match(styles, /\.sws-mainline-rail\s*\{[\s\S]*grid-template-columns:\s*auto minmax\(0, 1fr\) auto/);
});

test("0.23 header background reuses Vault image safety without changing primary nav ownership", () => {
  assert.match(header, /renderHeaderBackground\(plugin, header\)/);
  assert.match(header, /headerBackgroundResourcePath/);
  assert.match(main, /headerBackgroundResourcePath\(\): string \| null/);
  assert.match(main, /isBrandingImagePath\(path\)/);
  assert.match(settings, /题头背景图片[\s\S]*VaultImageSuggestModal/);
  assert.match(settings, /题头背景透明度[\s\S]*setLimits\(0, 100, 1\)/);
  assert.match(header, /--sws-header-background-image-opacity/);
  assert.match(styles, /\.smart-homepage-header-background\s*\{[\s\S]*position:\s*absolute/);
  assert.match(styles, /\.smart-homepage-header-background img\s*\{[\s\S]*object-fit:\s*cover/);
  const backgroundRenderer = header.match(/function renderHeaderBackground[\s\S]*?\n}/)?.[0] ?? "";
  assert.match(backgroundRenderer, /smart-homepage-header-background/);
  assert.doesNotMatch(backgroundRenderer, /smart-workspace-nav/);
});

test("0.23 Focus sidebar remains a projection over the existing controller and active schema", () => {
  assert.match(float, /FocusFloatDensity = "standard" \| "compact" \| "sidebar"/);
  assert.match(float, /sidebar: \{ width: 62, height: 300 \}/);
  assert.match(float, /this\.density === "sidebar" \? this\.islandSizes\.sidebar/);
  assert.match(float, /dockFloatPosition/);
  assert.match(float, /clampFloatPosition/);
  assert.doesNotMatch(float, /snapSidebarPosition/);
  assert.match(float, /savePresentation\?/);
  assert.doesNotMatch(float, /session\.plan\.mode\s*=\s*"sidebar"/);
});
