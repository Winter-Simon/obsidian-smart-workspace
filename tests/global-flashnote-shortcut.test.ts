import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { GlobalFlashnoteShortcutController, normalizeGlobalShortcut } from "../src/actions/global-flashnote-shortcut.ts";
import { DEFAULT_SETTINGS } from "../src/settings/model.ts";

class FakeGlobalShortcut {
  callbacks = new Map<string, () => void>();
  calls: string[] = [];
  failures = new Set<string>();
  register(accelerator: string, callback: () => void): boolean {
    this.calls.push(`register:${accelerator}`);
    if (this.failures.has(accelerator)) return false;
    this.callbacks.set(accelerator, callback);
    return true;
  }
  unregister(accelerator: string): void {
    this.calls.push(`unregister:${accelerator}`);
    this.callbacks.delete(accelerator);
  }
  isRegistered(accelerator: string): boolean { return this.callbacks.has(accelerator); }
}

test("全局浮记快捷键默认启用 Alt+Q，并规范化常见组合", () => {
  assert.equal(DEFAULT_SETTINGS.globalFlashnoteShortcutEnabled, true);
  assert.equal(DEFAULT_SETTINGS.globalFlashnoteShortcut, "Alt+Q");
  assert.equal(normalizeGlobalShortcut(" ctrl + alt + f "), "Ctrl+Alt+F");
  assert.equal(normalizeGlobalShortcut("Alt+Q"), "Alt+Q");
  assert.equal(normalizeGlobalShortcut("Q"), null, "必须包含修饰键");
  assert.equal(normalizeGlobalShortcut("Alt"), null, "必须包含主键");
});

test("安全切换先注册新键，成功后才注销旧键", () => {
  const api = new FakeGlobalShortcut();
  let invoked = 0;
  const controller = new GlobalFlashnoteShortcutController(api);
  assert.equal(controller.enable("Alt+Q", () => { invoked++; }).ok, true);
  assert.equal(controller.replace("Ctrl+Alt+F", () => { invoked++; }).ok, true);
  assert.deepEqual(api.calls, ["register:Alt+Q", "register:Ctrl+Alt+F", "unregister:Alt+Q"]);
  assert.equal(api.isRegistered("Alt+Q"), false);
  api.callbacks.get("Ctrl+Alt+F")?.();
  assert.equal(invoked, 1);
});

test("新键注册失败保留旧键，disable/dispose 精确清理", () => {
  const api = new FakeGlobalShortcut();
  let invoked = 0;
  const controller = new GlobalFlashnoteShortcutController(api);
  controller.enable("Alt+Q", () => { invoked++; });
  api.failures.add("Ctrl+Alt+F");
  const failed = controller.replace("Ctrl+Alt+F", () => { invoked++; });
  assert.equal(failed.ok, false);
  assert.equal(controller.accelerator, "Alt+Q");
  assert.equal(api.isRegistered("Alt+Q"), true);
  assert.doesNotMatch(api.calls.join("\n"), /unregister:Alt\+Q/);
  controller.disable();
  assert.equal(api.isRegistered("Alt+Q"), false);
  controller.enable("Alt+Q", () => { invoked++; });
  controller.dispose();
  assert.equal(api.isRegistered("Alt+Q"), false);
});

test("插件生命周期、设置 UI 与 focused capture 入口保持直接连接", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const tab = readFileSync(new URL("../src/settings/tab.ts", import.meta.url), "utf8");
  const registration = main.slice(main.indexOf("  private registerGlobalFlashnoteShortcut(): void"), main.indexOf("  globalFocusShortcutStatus()"));
  assert.match(main, /registerGlobalFlashnoteShortcut\(\)/);
  assert.match(main, /globalFlashnoteShortcut\.dispose\(\)/);
  assert.match(main, /\(\) => void this\.openFocusedFlashnoteCapture\(\)/);
  assert.doesNotMatch(registration, /openFlashnoteToastCapture|sendFlashnoteCaptureNotification/);
  assert.doesNotMatch(registration, /executeCommandById|bringObsidianToFront|revealHomepage/);
  assert.match(tab, /全局浮记快捷键/);
  assert.match(tab, /updateGlobalFlashnoteShortcut/);
  assert.match(tab, /setGlobalFlashnoteShortcutEnabled/);
});
