import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("全局专注快捷键只呼出独立 Focus 窗口，不恢复 Obsidian 主界面", () => {
  const main = source("../src/main.ts");
  const start = main.indexOf("  private openGlobalFocusShortcut(): void");
  const end = main.indexOf("  private noticeFocusShortcutFailure", start);
  const handler = main.slice(start, end);
  const genericStart = main.indexOf("  openGenericFocusLauncher(): void");
  const genericEnd = main.indexOf("  openFocusLauncher(", genericStart);
  const generic = main.slice(genericStart, genericEnd);

  assert.ok(start >= 0, "应有独立的全局专注快捷键入口");
  assert.match(handler, /this\.openGenericFocusLauncher\(\)/);
  assert.doesNotMatch(handler, /bringObsidianToFront\(\)/);
  assert.match(generic, /focusCoordinator\.showDesktop\(\{ kind: "free" \}, "", targets, true\)/);
  assert.doesNotMatch(generic, /new FocusStartModal/);

  const focusShortcutBlock = main.slice(
    main.indexOf("async setGlobalFocusShortcutEnabled"),
    main.indexOf("private noticeFocusShortcutFailure")
  );
  assert.equal((focusShortcutBlock.match(/\(\) => this\.openGlobalFocusShortcut\(\)/g) ?? []).length, 3);
});

test("独立 Focus 原生窗口支持显式强制显示、最小化与最大化", () => {
  const desktop = source("../src/focus/desktop-float.ts");
  const view = source("../src/focus/desktop-view.ts");
  assert.match(desktop, /async show\([^)]*force = false/);
  assert.match(desktop, /resizable: true, maximizable: true/);
  assert.match(desktop, /case "maximize"/);
  assert.match(desktop, /isMaximized\?\.\(\)/);
  assert.match(view, /id="maximize"/);
  assert.match(view, /data-action="maximize"/);
});

test("前台恢复兼容 Electron remote 与 @electron/remote", () => {
  const notifications = source("../src/actions/notifications.ts");
  const start = notifications.indexOf("function getElectronWindow()");
  const end = notifications.indexOf("export function captureWindowContext", start);
  const resolver = notifications.slice(start, end);

  assert.match(resolver, /electron\?\.remote\?\.getCurrentWindow/);
  assert.match(resolver, /require\?\.\("@electron\/remote"\)/);
  assert.match(notifications, /export function bringObsidianToFront\(\)/);
  assert.match(notifications, /electronWindow\.restore\?\.\(\)/);
  assert.match(notifications, /electronWindow\?\.show\?\.\(\)/);
  assert.match(notifications, /electronWindow\?\.focus\?\.\(\)/);
});
