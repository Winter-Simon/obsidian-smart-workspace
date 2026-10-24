import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";
import { ThoughtDesktopWindows, clampThoughtBounds, thoughtWindowDocument } from "../src/thoughts/desktop.ts";
import { thoughtFixture } from "./thought-fixture.ts";
import { ThoughtLibrary, THOUGHT_METADATA_FOLDER, THOUGHT_LIBRARY_FOLDER } from "../src/thoughts/library.ts";

test("bundled editor script is injected literally: replacement tokens cannot corrupt JavaScript", () => {
  const bundled = readFileSync("assets/thought-editor.js", "utf8");
  assert.ok(bundled.includes("$" + String.fromCharCode(96)), "exercise the previously crashing interpolation token");
  const html = thoughtWindowDocument("fixture-owner", bundled);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);
  assert.equal(scripts[0][1], bundled);
  assert.doesNotMatch(scripts[0][1], /<!doctype html>/);
  assert.doesNotThrow(() => new Script(scripts[0][1]));
  assert.doesNotThrow(() => new Script(scripts[1][1]));
});

export function desktopFixture() {
  const f = thoughtFixture(), all: NativeWindow[] = [], hostCalls: unknown[] = [];
  const displays = [
    { id: 1, scaleFactor: 1, workArea: { x: 0, y: 0, width: 1200, height: 900 } },
    { id: 2, scaleFactor: 1.5, workArea: { x: -1000, y: 0, width: 1000, height: 700 } }
  ];
  class NativeWindow extends EventEmitter {
    destroyed = false; minimized = false; maximized = false; visible = false; focused = false; topmost = false; title = "";
    url = ""; snapshot: any; states: any[] = []; options: any; bounds: any;
    webContents: any;
    constructor(options: any) {
      super(); this.options = options; this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height }; all.push(this);
      this.webContents = new EventEmitter();
      Object.assign(this.webContents, {
        send: (_channel: string, p: any) => { this.states.push(p); if (p.kind === "editor" && !this.snapshot) this.snapshot = { content: p.content, replacement: p.replacement }; },
        setWindowOpenHandler: () => {}, getURL: () => this.url, executeJavaScript: async () => this.snapshot
      });
    }
    static getAllWindows() { return all; }
    async loadURL(url: string) { this.url = url; }
    isDestroyed() { return this.destroyed; } isMinimized() { return this.minimized; } isMaximized() { return this.maximized; } isVisible() { return this.visible; }
    show() { this.visible = true; } focus() { this.focused = true; }
    minimize() { this.minimized = true; this.emit("minimize"); } restore() { this.minimized = false; this.emit("restore"); }
    maximize() { this.maximized = true; } unmaximize() { this.maximized = false; }
    setAlwaysOnTop(value: boolean) { this.topmost = value; } setTitle(value: string) { this.title = value; }
    getNormalBounds() { return { ...this.bounds }; } setBounds(value: any) { this.bounds = { ...value }; }
    close() { let cancelled = false; this.emit("close", { preventDefault: () => cancelled = true }); if (!cancelled) this.destroy(); }
    destroy() { this.destroyed = true; this.emit("closed"); }
    send(command: any) { if (command.action === "edit") this.snapshot = { content: command.content, replacement: command.replacement }; this.webContents.emit("ipc-message", {}, "sws-thought-command", command); }
  }
  const screen = Object.assign(new EventEmitter(), {
    getAllDisplays: () => displays, getCursorScreenPoint: () => ({ x: 200, y: 100 }), getDisplayNearestPoint: () => displays[0], getDisplayMatching: () => displays[0]
  });
  let throttle = true;
  const owner = { getBackgroundThrottling: () => throttle, setBackgroundThrottling: (value: boolean) => { throttle = value; }, isDestroyed: () => false };
  const runtime = { remote: { BrowserWindow: NativeWindow, screen, getCurrentWebContents: () => owner }, preloadPath: "preload.cjs", machineKey: "fixture-machine", ownerKey: "fixture-owner" };
  const desktop = new ThoughtDesktopWindows(f.app, runtime, { today: () => "2026-10-08", accelerator: () => "Alt+Shift+W", openInPlugin: async (path) => { hostCalls.push(path); } }, f.workspace);
  const result = Object.assign(f, { all, screen, displays, desktop, hostCalls });
  return Object.defineProperty(result, "throttle", { get: () => throttle }) as typeof result & { readonly throttle: boolean };
}
async function tick() { await new Promise((resolve) => setTimeout(resolve, 10)); }

test("new thought opens at minimum window bounds and pinned; explicit unpin persists", async()=>{
  const f=desktopFixture(),id=await f.workspace.create("2026-10-08","最小思论");
  await f.desktop.open(id);
  assert.equal(f.all[0].topmost,true);
  assert.equal(f.all[0].bounds.width,360);
  assert.equal(f.all[0].bounds.height,260);
  f.all[0].send({action:"pin"});await tick();
  assert.equal(f.all[0].topmost,false);
  await f.desktop.close(id);await f.desktop.open(id);
  assert.equal(f.all[1].topmost,false);
  assert.deepEqual([f.all[1].bounds.width,f.all[1].bounds.height],[360,260]);
  await f.desktop.dispose();
});

test("three thoughts open independently; repeated and concurrent opens restore exactly one instance without recentering", async () => {
  const f = desktopFixture();
  const ids = [];
  for (const title of ["甲", "乙", "丙"]) ids.push(await f.workspace.create("2026-10-08", title));
  for (const id of ids) await f.desktop.open(id);
  assert.equal(f.desktop.windowCount, 3); assert.equal(f.all.length, 3);
  assert.deepEqual(f.all.map((w) => w.options.skipTaskbar), [false, false, false]);
  assert.equal(f.all[0].options.webPreferences.sandbox, true); assert.equal(f.all[0].options.webPreferences.nodeIntegration, false);
  f.all[0].setBounds({ x: 30, y: 45, width: 500, height: 400 }); f.all[0].send({ action: "pin" }); await tick(); assert.equal(f.all[0].topmost, false); f.all[0].send({ action: "pin" }); f.all[1].send({ action: "resident" }); await tick();
  f.all[0].send({ action: "minimize" }); await tick(); assert.equal(f.all[0].minimized, true);
  await Promise.all([f.desktop.open(ids[0]), f.desktop.open(ids[0])]);
  assert.equal(f.all.length, 3); assert.equal(f.all[0].minimized, false); assert.equal(f.all[0].topmost, true); assert.equal(f.all[1].topmost, true);
  assert.deepEqual(f.all[0].bounds, { x: 30, y: 45, width: 500, height: 400 }); assert.equal(f.hostCalls.length, 0);
  await f.desktop.close(ids[0]); assert.equal(f.desktop.windowCount, 2);
  await f.desktop.open(ids[0]); assert.equal(f.all.length, 4); assert.deepEqual(f.all[3].bounds, { x: 30, y: 45, width: 500, height: 400 }); assert.equal(f.all[3].topmost, true);
  await f.desktop.dispose(); assert.equal(f.screen.listenerCount("display-removed"), 0); assert.equal(f.throttle, true);
});

test("math preview failure is not reported as save failure and keeps the text editable",async()=>{
  const f=desktopFixture(),id=await f.workspace.create("2026-10-08","公式测试");
  await f.desktop.open(id);
  const win=f.all[0];
  (f.desktop as any).bridge.render=async()=>{throw new Error("Invalid URL");};
  const projection=f.workspace.projection(id);
  win.send({action:"preview",content:projection.content,replacement:projection.replacement,request:7});
  await tick();
  const event=win.states.find(p=>p.kind==="preview-error"&&p.request===7);
  assert.ok(event);
  assert.match(event.message,/Invalid URL/);
  assert.equal(win.states.some(p=>p.kind==="editor"&&p.windowError==="Invalid URL"),false);
  assert.equal(f.workspace.projection(id).status,"saved");
  await f.desktop.dispose();
});

test("closing one of multiple editor windows saves only its own latest text and keeps other windows open", async () => {
  const f = desktopFixture();
  const first = await f.workspace.create("2026-10-08", "窗口甲");
  const second = await f.workspace.create("2026-10-08", "窗口乙");
  await f.desktop.open(first);
  await f.desktop.open(second);
  const [a, b] = f.all;
  a.snapshot = { content: "甲窗口尚未同步的文字", replacement: 0 };
  b.snapshot = { content: "乙窗口正在编辑", replacement: 0 };
  a.send({ action: "close" });
  await tick();
  assert.equal(a.destroyed, true);
  assert.equal(b.destroyed, false);
  assert.equal(f.desktop.windowCount, 1);
  assert.equal(f.content.get(f.files.get(f.workspace.pathFor(first))!), "甲窗口尚未同步的文字");
  assert.equal(f.workspace.projection(second).record.title, "窗口乙");
  b.send({ action: "close" });
  await tick();
  assert.equal(b.destroyed, true);
  assert.equal(f.content.get(f.files.get(f.workspace.pathFor(second))!), "乙窗口正在编辑");
  await f.desktop.dispose();
});

test("native close flushes the latest renderer snapshot; failure keeps native editor and text available for retry", async () => {
  const f = desktopFixture(), id = await f.workspace.create("2026-10-08", "保存再关闭"); await f.desktop.open(id);
  const win = f.all[0]; win.snapshot = { content: "最后一笔中文", replacement: 0 }; f.failSave = true;
  await assert.rejects(f.desktop.close(id), /disk unavailable/); assert.equal(win.destroyed, false); assert.equal(f.workspace.projection(id).content, "最后一笔中文");
  f.failSave = false; win.send({ action: "retry" }); await tick(); assert.equal(f.workspace.projection(id).status, "saved");
  await f.desktop.close(id); assert.equal(win.destroyed, true); assert.equal(f.content.get(f.files.get(f.workspace.pathFor(id))!), "最后一笔中文");
  await f.desktop.dispose();
});

test("native deletion only follows the explicit delete command and a failed trash attempt keeps the window", async () => {
  const f = desktopFixture(), id = await f.workspace.create("2026-10-08", "要删除的思论");
  await f.desktop.open(id);
  const win = f.all[0], path = f.workspace.pathFor(id);
  win.snapshot = { content: "最后修改", replacement: 0 };
  f.failTrash = true;
  win.send({ action: "delete" });
  await tick();
  assert.equal(win.destroyed, false);
  assert.equal(f.content.get(f.files.get(path)!), "最后修改");
  assert.ok(win.states.at(-1).windowError);
  f.failTrash = false;
  win.send({ action: "delete" });
  await tick();
  assert.equal(win.destroyed, true);
  assert.equal(f.desktop.windowCount, 0);
  assert.equal(f.files.has(path), false);
  await f.desktop.dispose();
});

test("launcher creates canonical draft directly, and resident metadata survives disposing and reopening the feature", async () => {
  const f = desktopFixture(); await f.desktop.showLauncher();
  const launcher = f.all[0]; assert.equal(launcher.states.at(-1).create, true);
  launcher.send({ action: "create", title: "新思路" }); await tick(); await tick();
  assert.equal(f.desktop.windowCount, 1); assert.equal(launcher.destroyed, true); assert.equal(f.hostCalls.length, 0);
  const id = f.workspace.list()[0].thoughtId; f.all[1].send({ action: "resident" }); await tick();
  await f.desktop.dispose(); const next = f.recreate(); await next.initialize(); assert.equal(next.list()[0].thoughtId, id); assert.equal(next.list()[0].resident, true); await next.shutdown();
});

test("closeout barrier captures pending renderer edits and never moves the canonical thought", async () => {
  const f = desktopFixture(), id = await f.workspace.create("2026-10-08", "收卷屏障"); await f.desktop.open(id);
  const win = f.all[0]; win.snapshot = { content: "尚未传回的最后输入", replacement: 0 };
  const release = await f.desktop.prepareArchive("2026-10-08");
  assert.equal(f.workspace.projection(id).paused, true); assert.equal(f.content.get(f.files.get(f.workspace.pathFor(id))!), "尚未传回的最后输入");
  win.send({ action: "edit", content: "排队的新输入", replacement: 0 }); await tick(); assert.equal(await f.workspace.save(id), false);
  const oldPath = f.workspace.pathFor(id), file = f.files.get(oldPath)!;
  release(); await f.workspace.flush([id]); assert.equal(f.content.get(file), "排队的新输入");
  assert.equal(f.workspace.pathFor(id), oldPath);
  await f.desktop.dispose();
});

test("DIP bounds clamp to surviving monitors after removal and scale changes, including negative origins and tiny work areas", () => {
  const a = { id: 1, scaleFactor: 1.25, workArea: { x: 0, y: 0, width: 1000, height: 700 } }, b = { id: 2, scaleFactor: 2, workArea: { x: -1000, y: 100, width: 1000, height: 800 } };
  assert.deepEqual(clampThoughtBounds({ x: -900, y: 150, width: 640, height: 520 }, [a, b]), { x: -900, y: 150, width: 640, height: 520 });
  assert.deepEqual(clampThoughtBounds({ x: -900, y: 150, width: 640, height: 520 }, [a]), { x: 0, y: 150, width: 640, height: 520 });
  assert.deepEqual(clampThoughtBounds({ x: 1900, y: 1100, width: 1800, height: 1400 }, [a]), { x: 0, y: 0, width: 1000, height: 700 });
  assert.deepEqual(clampThoughtBounds(undefined, [{ ...a, workArea: { x: 0, y: 0, width: 280, height: 220 } }]), { x: 0, y: 0, width: 280, height: 220 });
});

test("failed plugin shutdown leaves the native text visible and readonly, with retry and close still available", async () => {
  const f = desktopFixture(), id = await f.workspace.create("2026-10-08", "卸载失败"); await f.desktop.open(id);
  const win = f.all[0]; win.snapshot = { content: "卸载前最后的草稿", replacement: 0 };
  f.failSave = true; f.failMetadata = true;
  await assert.rejects(f.desktop.dispose());
  assert.equal(win.destroyed, false); assert.equal(win.states.at(-1).paused, true); assert.equal(f.workspace.projection(id).content, "卸载前最后的草稿");
  f.failMetadata = false; f.failSave = false; win.send({ action: "retry" }); await tick();
  assert.equal(f.workspace.projection(id).status, "saved"); assert.equal(win.states.at(-1).paused, true);
  win.send({ action: "close" }); await tick(); assert.equal(win.destroyed, true);
});
test("launcher stays independent of the full editor bundle", async () => {
  const launcher = readFileSync("assets/thought-launcher.js", "utf8");
  const editor = readFileSync("assets/thought-editor.js", "utf8");
  assert.ok(launcher.length < editor.length / 20, "launcher must not bundle CodeMirror");
  assert.match(launcher, /thoughtUI/);
  const f = desktopFixture();
  (f.desktop as any).runtime.launcherScript = launcher;
  (f.desktop as any).runtime.editorScript = editor;
  await f.desktop.showLauncher();
  assert.ok(f.all[0].url.length < editor.length / 10, "launcher data URL must not contain editor JavaScript");
  const id = await f.workspace.create("2026-10-08", "测试窗口");
  await f.desktop.open(id);
  assert.ok(f.all[1].url.length > editor.length, "full editor is still available in writing windows");
  await f.desktop.dispose();
});

test("slow project discovery must never postpone launcher visibility", async () => {
  const f = desktopFixture();
  let finishProjects!: (items: {id:string; name:string}[]) => void;
  const awaitingProjects = new Promise<{id:string; name:string}[]>((resolve) => { finishProjects = resolve; });
  (f.desktop as any).bridge.projects = () => awaitingProjects;
  await f.desktop.showLauncher();
  assert.equal(f.all.length, 1);
  assert.equal(f.all[0].visible, true);
  assert.equal(f.all[0].states.at(-1)?.kind, "launcher");
  finishProjects([{ id: "project-1", name: "学习" }]);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(f.all[0].states.at(-1)?.projects, [{id:"project-1",name:"学习"}]);
  await f.desktop.dispose();
});

test("cold thought index loads independent sidecars in bounded parallel batches", async () => {
  const f = thoughtFixture();
  for (let n = 0; n < 48; n++) {
    const id = String(n).padStart(8, "0") + "-aaaa-bbbb-cccc-123456789abc";
    f.metadata.set(THOUGHT_METADATA_FOLDER + "/" + id + ".json",
      JSON.stringify({ schemaVersion: 1, thoughtId: id,
        path: THOUGHT_LIBRARY_FOLDER + "/2026-10-16 思论-" + n + ".md",
        createdDate: "2026-10-16", projectId: null, projectName: "" }));
  }
  const adapter = f.app.vault.adapter;
  const original = adapter.read.bind(adapter);
  let inFlight = 0, peak = 0, total = 0;
  adapter.read = async (name: string) => {
    inFlight++; total++; peak = Math.max(peak, inFlight);
    try { await new Promise<void>((resolve) => setTimeout(resolve, 2)); return await original(name); }
    finally { inFlight--; }
  };
  const library = new ThoughtLibrary(f.app);
  await library.load();
  assert.equal(library.all().length, 48);
  assert.equal(total, 48);
  assert.ok(peak > 1 && peak <= 12, "disk reads should be batched rather than sequential or unbounded");
});
