import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { FocusController } from "../src/focus/controller.ts";
import { FocusStore, type FocusAdapter } from "../src/focus/store.ts";
import { DEFAULT_FOCUS_PLAN } from "../src/focus/types.ts";

class DiskAdapter implements FocusAdapter {
  private root: string;
  constructor(root: string) { this.root = root; }
  private disk(path: string): string { return join(this.root, ...path.split("/")); }
  async exists(path: string): Promise<boolean> { return stat(this.disk(path)).then(() => true, () => false); }
  async read(path: string): Promise<string> { return readFile(this.disk(path), "utf8"); }
  async write(path: string, content: string): Promise<void> {
    const target = this.disk(path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content, "utf8");
  }
  async mkdir(path: string): Promise<void> { await mkdir(this.disk(path), { recursive: true }); }
  async list(path: string): Promise<{ files: string[]; folders: string[] }> {
    const entries = await readdir(this.disk(path), { withFileTypes: true });
    return {
      files: entries.filter(entry => entry.isFile()).map(entry => `${path}/${entry.name}`),
      folders: entries.filter(entry => entry.isDirectory()).map(entry => `${path}/${entry.name}`)
    };
  }
}

const journal = {
  project: async (session: any) => ({ ...session.journal, startLogged: true, endLogged: session.endedAt !== null }),
  remove: async () => {}
};

async function scenario(run: (ctx: {
  store: FocusStore;
  controller: (id?: string) => FocusController;
  setNow: (value: number) => void;
  now: () => number;
}) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "sws-focus-lifecycle-"));
  let clock = 1_700_000_000_000;
  const adapter = new DiskAdapter(root);
  const store = new FocusStore(adapter);
  try {
    await run({
      store,
      controller: (id = "focus-lifecycle") => new FocusController(store, journal, () => clock, () => id),
      setNow: (value) => { clock = value; },
      now: () => clock
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("lifecycle: running -> reload -> count gap continues the original timer", async () => {
  await scenario(async ({ store, controller, setNow, now }) => {
    const first = controller("count-gap");
    await first.initialize();
    const startedAt = now();
    await first.start("继续计入", { kind: "free" }, DEFAULT_FOCUS_PLAN);
    setNow(startedAt + 90_000); await first.heartbeat();
    setNow(startedAt + 150_000);

    const reloaded = controller("unused");
    await reloaded.initialize();
    assert.equal(reloaded.lifecycle, "recovering");
    await reloaded.recover("count-gap");
    assert.equal(reloaded.lifecycle, "running");
    setNow(startedAt + 180_000);
    const ended = await reloaded.end(true);
    assert.equal(ended?.effectiveFocusSeconds, 180);
    assert.equal(ended?.pausedSeconds, 0);
    assert.equal((await store.history()).length, 1);
  });
});

test("lifecycle: running -> reload -> pause gap excludes the offline interval", async () => {
  await scenario(async ({ controller, setNow, now }) => {
    const first = controller("pause-gap");
    await first.initialize();
    const startedAt = now();
    await first.start("中断视为暂停", { kind: "free" }, DEFAULT_FOCUS_PLAN);
    setNow(startedAt + 90_000); await first.heartbeat();
    setNow(startedAt + 150_000);

    const reloaded = controller("unused");
    await reloaded.initialize();
    await reloaded.recover("pause-gap");
    assert.equal(reloaded.lifecycle, "running");
    setNow(startedAt + 180_000);
    const ended = await reloaded.end(true);
    assert.equal(ended?.effectiveFocusSeconds, 120);
    assert.equal(ended?.pausedSeconds, 60);
  });
});

test("lifecycle: paused -> reload -> recovery preserves the paused state", async () => {
  await scenario(async ({ controller, setNow, now }) => {
    const first = controller("paused-reload");
    await first.initialize();
    const startedAt = now();
    await first.start("暂停重载", { kind: "free" }, DEFAULT_FOCUS_PLAN);
    setNow(startedAt + 70_000); await first.pauseResume();
    assert.equal(first.lifecycle, "paused");
    setNow(startedAt + 130_000);

    const reloaded = controller("unused");
    await reloaded.initialize();
    assert.equal(reloaded.lifecycle, "recovering");
    await reloaded.recover("count-gap");
    assert.equal(reloaded.lifecycle, "paused");
    await reloaded.pauseResume();
    assert.equal(reloaded.lifecycle, "running");
    setNow(startedAt + 160_000);
    const ended = await reloaded.end(true);
    assert.equal(ended?.effectiveFocusSeconds, 100);
    assert.equal(ended?.pausedSeconds, 60);
  });
});

test("lifecycle: Pomodoro break completion enters awaiting before the next focus", async () => {
  await scenario(async ({ controller, setNow, now }) => {
    const focus = controller("pomodoro-awaiting");
    await focus.initialize();
    const startedAt = now();
    await focus.start("番茄阶段", { kind: "free" }, {
      ...DEFAULT_FOCUS_PLAN,
      mode: "pomodoro",
      focusMinutes: 1,
      shortBreakMinutes: 1,
      longBreakMinutes: 1,
      longBreakEvery: 2,
      autoStartBreak: true,
      autoStartNextFocus: false
    });
    setNow(startedAt + 60_000); await focus.heartbeat();
    assert.equal(focus.active?.phase?.kind, "short-break");
    assert.equal(focus.lifecycle, "running");
    setNow(startedAt + 120_000); await focus.heartbeat();
    assert.equal(focus.lifecycle, "awaiting");
    assert.equal(focus.active?.phase, null);
    await focus.nextPhase();
    assert.equal(focus.lifecycle, "running");
    assert.equal(focus.active?.phase?.kind, "focus");
  });
});

test("lifecycle: running -> reload -> end at heartbeat never counts the offline gap", async () => {
  await scenario(async ({ store, controller, setNow, now }) => {
    const first = controller("end-heartbeat");
    await first.initialize();
    const startedAt = now();
    await first.start("结束于上次活动", { kind: "free" }, DEFAULT_FOCUS_PLAN);
    setNow(startedAt + 90_000); await first.heartbeat();
    const heartbeatAt = first.active!.lastHeartbeatAt;
    setNow(startedAt + 150_000);

    const reloaded = controller("unused");
    await reloaded.initialize();
    assert.equal(reloaded.lifecycle, "recovering");
    await reloaded.recover("end-at-heartbeat");
    assert.equal(reloaded.lifecycle, "idle");
    const history = await store.history();
    assert.equal(history.length, 1);
    assert.equal(history[0].endedAt, heartbeatAt);
    assert.equal(history[0].effectiveFocusSeconds, 90);
  });
});
