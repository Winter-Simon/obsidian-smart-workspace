import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FocusCheckpointWindow, type NativeCheckpointView } from "../src/focus/desktop-checkpoint.ts";

test("native checkpoint hides visible scrollbar without disabling content scrolling or footer", () => {
  const content = readFileSync(new URL("../src/focus/desktop-checkpoint.ts", import.meta.url), "utf8");
  assert.match(content, /\.content\{[^}]*overflow:auto;scrollbar-width:none;-ms-overflow-style:none/);
  assert.match(content, /\.content::-webkit-scrollbar\{display:none;width:0;height:0\}/);
  assert.match(content, /\.footer\{flex:none;[^}]*background:var\(--surface\)/);
  assert.doesNotMatch(content, /\.content\{[^}]*overflow:hidden/);
});

test("native receipt layout survives refresh/reveal; ending a round forwards no invented closure", async () => {
  const previousWindow = (globalThis as any).window;
  let native: any;
  const commands: any[] = [];
  const actions: any[] = [];
  class BrowserWindow {
    size = [0, 0];
    topmost: any[] = [];
    constructor() { native = this; }
    on() {}
    webContents = {
      on() {}, setWindowOpenHandler() {},
      executeJavaScript: async (script: string) => script === "window.commands.splice(0,10)" ? commands.splice(0) : undefined
    };
    async loadURL() {}
    setContentSize(width: number, height: number) { this.size = [width, height]; }
    setAlwaysOnTop(...args: any[]) { this.topmost.push(args); }
    getPosition() { return [10, 10]; }
    setPosition() {}
    show() {} focus() {} hide() {} destroy() {}
  }
  const runtime = { BrowserWindow, screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } })
  } };
  (globalThis as any).window = { require: () => ({ remote: runtime }) };
  const surface = new FocusCheckpointWindow();
  const view: NativeCheckpointView = {
    key: "target:one", kind: "target", round: 1, subject: "推进", context: "项目", seconds: 60,
    today: 60, week: 60, mainline: null, breakMinutes: 5, autoBreak: false
  };
  try {
    assert.equal(await surface.open(view, async (...args) => { actions.push(args); }), true);
    assert.ok(native.topmost.some((args: any[]) => args[0] === true), "checkpoint must request global topmost");
    await surface.refreshTargetOvertime("one", "+03:48");
    assert.equal((surface as any).view.overtime, "+03:48", "target overtime follows controller projection updates");
    assert.deepEqual(native.size, [460, 320]);
    await surface.open({ ...view, key: "round:one", kind: "round" }, async (...args) => { actions.push(args); });
    commands.push({ action: "end", note: "本轮产出" });
    await (surface as any).poll();
    assert.deepEqual(actions, [["end", "本轮产出", undefined]], "owner can show its saved completion receipt");
    const ended = { ...view, key: "ended:one", kind: "ended" as const };
    await surface.open(ended, async (...args) => { actions.push(args); });
    assert.deepEqual(native.size, [520, 630], "ended opens directly at settlement geometry");
    await surface.update({ ...ended, today: 120 });
    await surface.reveal();
    assert.deepEqual(native.size, [520, 630], "totals and reveal preserve expanded geometry");
    commands.push({ action: "end", note: "", settlement: { done: "结果", nextStep: "验证", completeTodo: true } });
    await (surface as any).poll();
    assert.deepEqual(actions.at(-1), ["end", "", { done: "结果", nextStep: "验证", completeTodo: true }]);
    await surface.open({ ...ended, key: "ended:two" }, async () => {});
    assert.deepEqual(native.size, [520, 630], "a new ended session starts directly in settlement geometry");
  } finally {
    surface.dispose();
    (globalThis as any).window = previousWindow;
  }
});
