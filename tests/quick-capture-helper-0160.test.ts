import assert from "node:assert/strict";
import test from "node:test";
import {
  createFocusedFlashnoteHelperStore,
  FOCUSED_FLASHNOTE_CAPTURE_SCRIPT,
  FlashnoteCaptureWindowController,
  type FocusedFlashnoteHelperFileSystem
} from "../src/actions/focused-flashnote-capture.ts";

class FakeHelperFileSystem implements FocusedFlashnoteHelperFileSystem {
  readonly files = new Map<string, string>();
  readonly writes: string[] = [];
  async mkdir(): Promise<void> {}
  async access(path: string): Promise<void> {
    if (!this.files.has(path)) throw Object.assign(new Error("missing"), { code: "ENOENT" });
  }
  async writeFile(path: string, data: string): Promise<void> { this.writes.push(path); this.files.set(path, data); }
  async rename(from: string, to: string): Promise<void> {
    if (this.files.has(to)) throw Object.assign(new Error("exists"), { code: "EEXIST" });
    const data = this.files.get(from);
    if (data === undefined) throw Object.assign(new Error("missing"), { code: "ENOENT" });
    this.files.delete(from);
    this.files.set(to, data);
  }
  async unlink(path: string): Promise<void> { this.files.delete(path); }
}

class FakeReadable {
  private listeners: Array<(chunk: unknown) => void> = [];
  on(_event: "data", listener: (chunk: unknown) => void): void { this.listeners.push(listener); }
  emit(chunk: string): void { this.listeners.forEach((listener) => listener(chunk)); }
}

class FakeWritable {
  chunks: string[] = [];
  write(chunk: string): boolean { this.chunks.push(chunk); return true; }
}

class FakeChild {
  stdin = new FakeWritable();
  stdout = new FakeReadable();
  stderr = new FakeReadable();
  private listeners: Record<string, Array<(value?: unknown) => void>> = {};
  on(event: "error" | "exit", listener: (value?: unknown) => void): void { (this.listeners[event] ??= []).push(listener); }
  emit(event: "error" | "exit", value?: unknown): void { this.listeners[event]?.forEach((listener) => listener(value)); }
  kill(): void {}
}

function helperStore(fileSystem: FakeHelperFileSystem) {
  return createFocusedFlashnoteHelperStore({
    tempRoot: "C:\\Temp Files\\smart-workspace",
    fileSystem,
    joinPath: (...parts) => parts.join("\\"),
    processId: "test"
  });
}

test("helper file transport uses a stable content hash, UTF-8 BOM and atomic cache path", async () => {
  const fileSystem = new FakeHelperFileSystem();
  const store = helperStore(fileSystem);
  const first = await store.ensure(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT);
  const same = await store.ensure(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT);
  const changed = await store.ensure(`${FOCUSED_FLASHNOTE_CAPTURE_SCRIPT}\n`);
  assert.equal(first.path, same.path);
  assert.equal(first.hash, same.hash);
  assert.notEqual(first.path, changed.path);
  assert.notEqual(first.hash, changed.hash);
  assert.equal(first.length, FOCUSED_FLASHNOTE_CAPTURE_SCRIPT.length);
  assert.equal(fileSystem.writes.length, 2);
  assert.equal(fileSystem.files.get(first.path)?.replace(/^\ufeff/, ""), FOCUSED_FLASHNOTE_CAPTURE_SCRIPT);
  assert.match(first.path, /Temp Files[\\/]smart-workspace[\\/]capture-helper-/);
});

test("controller passes only -File helper path and keeps stdin JSON IPC for oversized scripts", async () => {
  assert.ok(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT.length > 32767);
  const fileSystem = new FakeHelperFileSystem();
  const store = helperStore(fileSystem);
  const child = new FakeChild();
  let spawnArgs: string[] = [];
  const runtime = {
    env: { SMART_CAPTURE_DEBUG: "1" },
    helperStore: store,
    spawn: (_file: string, args: string[]) => { spawnArgs = args; return child; }
  };
  const controller = new FlashnoteCaptureWindowController(runtime, () => "oversized-token");
  const opening = controller.show({ mode: "manual" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  child.stdout.emit('{"kind":"ready"}\n');
  assert.deepEqual(await opening, { kind: "opened", token: "oversized-token" });
  const fileIndex = spawnArgs.indexOf("-File");
  assert.ok(fileIndex >= 0);
  assert.equal(spawnArgs[fileIndex + 1], (await store.ensure(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT)).path);
  assert.equal(spawnArgs.includes(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT), false);
  assert.equal(spawnArgs.includes("-Command"), false);
  const show = JSON.parse(child.stdin.chunks[0] ?? "{}") as { kind?: string };
  assert.equal(show.kind, "show");
  controller.dispose();
});

test("spawn and pre-ready exit diagnostics preserve the concrete failure phase", async () => {
  const fileSystem = new FakeHelperFileSystem();
  const store = helperStore(fileSystem);
  const spawnFailure = new FlashnoteCaptureWindowController({
    env: {},
    helperStore: store,
    spawn: () => { throw new Error("command line too long"); }
  });
  const unavailable = await spawnFailure.show({ mode: "manual" });
  assert.equal(unavailable.kind, "unavailable");
  assert.match(unavailable.reason, /spawn failed: command line too long/);
  assert.match(unavailable.reason, /transport=file/);

  const child = new FakeChild();
  const earlyExit = new FlashnoteCaptureWindowController({ env: {}, helperStore: store, spawn: () => child });
  const opening = earlyExit.show({ mode: "manual" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  child.stderr.emit("fatal WPF startup");
  child.emit("exit");
  const exited = await opening;
  assert.equal(exited.kind, "unavailable");
  assert.match(exited.reason, /process exited before ready/);
  assert.match(exited.reason, /stderr=fatal WPF startup/);
  earlyExit.dispose();
});
