import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as obsidian from "obsidian";
import { defaultQuickCaptureTodoReminder, defaultReminderForTodo, serializeReminderDraft } from "../src/data/todo-reminder.ts";
import { cloneDefaultSettings } from "../src/settings/model.ts";
import { FlashnotePendingStore } from "../src/data/flashnote-pending.ts";
import { dailySidecarPath, createDailySidecar } from "../src/data/daily-sidecar.ts";
import { addDateOnlyDays, todayDateOnly } from "../src/utils/date.ts";

test("Quick Capture reminder is local now + 30 minutes and does not mutate the clock", () => {
  const now = new Date(2026, 9, 7, 14, 18, 49);
  assert.deepEqual(defaultQuickCaptureTodoReminder(now), { date: "2026-10-07", time: "14:48" });
  assert.equal(now.getMinutes(), 18);
  assert.deepEqual(defaultQuickCaptureTodoReminder(new Date(2026, 9, 7, 23, 45)), { date: "2026-10-08", time: "00:15" });
  assert.deepEqual(defaultQuickCaptureTodoReminder(new Date(2026, 11, 31, 23, 45)), { date: "2027-01-01", time: "00:15" });
  assert.deepEqual(defaultReminderForTodo({ reminderAt: "", scheduleDate: "2026-10-09", file: { path: "日记/2026-10-09.md" } } as any, { diaryFolder: "日记" }), { date: "2026-10-09", time: "" });
});

test("canonical reminder serialization rejects invalid calendar dates and clock times", () => {
  assert.equal(serializeReminderDraft({ date: "2026-10-08", time: "09:00" }), "2026-10-08 09:00");
  for (const value of [{ date: "2026-02-30", time: "09:00" }, { date: "2026-10-08", time: "24:00" }, { date: "2026-10-08", time: "09:60" }]) {
    assert.equal(serializeReminderDraft(value), null);
  }
});

const bundle = await build({ entryPoints: [fileURLToPath(new URL("../src/main.ts", import.meta.url))], bundle: true, write: false, format: "cjs", platform: "node", external: ["obsidian"], logLevel: "silent" });
const library = { exports: {} as any };
const require = createRequire(import.meta.url);
new Function("require", "module", "exports", bundle.outputFiles[0].text)((name: string) => name === "obsidian" ? obsidian : require(name), library, library.exports);

function captureRuntime(closedDate = todayDateOnly()) {
  const plugin = Object.create(library.exports.default.prototype) as any;
  const settings = cloneDefaultSettings();
  const contents = new Map<string, string>();
  const folders = new Set<string>();
  const closedPath = `${settings.diaryFolder}/${closedDate}.md`;
  const closedFile = Object.assign(new obsidian.TFile(), { path: closedPath, basename: closedDate });
  contents.set(closedPath, "---\n日终收卷: true\n---\n");
  const todaySidecar = createDailySidecar(todayDateOnly(), `${settings.diaryFolder}/${todayDateOnly()}.md`);
  contents.set(dailySidecarPath(todayDateOnly()), JSON.stringify(todaySidecar));
  const writes: string[] = [];
  let failNext = false;
  plugin.settings = settings;
  plugin.app = { vault: {
    getAbstractFileByPath: (path: string) => path === closedPath ? closedFile : null,
    cachedRead: async (file: any) => contents.get(file.path) ?? "",
    adapter: {
      exists: async (path: string) => contents.has(path) || folders.has(path),
      mkdir: async (path: string) => { folders.add(path); },
      read: async (path: string) => contents.get(path) ?? "",
      write: async (path: string, value: string) => {
        if (failNext) { failNext = false; throw new Error("test write failure"); }
        writes.push(path); contents.set(path, value);
      }
    }
  } };
  plugin.inFlightQuickCaptureTokens = new Set();
  plugin.completedQuickCaptureTokens = new Set();
  plugin.flashnotePendingStore = new FlashnotePendingStore(null);
  const feedback: string[] = [];
  plugin.flashnoteCaptureWindow = { showSuccess: () => { feedback.push("success"); return true; }, showFailure: () => { feedback.push("failure"); return true; } };
  plugin.beginManagedWrite = () => {};
  plugin.invalidateCalendarData = () => {};
  plugin.refreshHomepageModules = async () => {};
  const future = addDateOnlyDays(todayDateOnly(), 1);
  const event = { kind: "submit", token: "todo-two-stage", mode: "manual", source: "global-shortcut", target: "todo", value: "整理实验笔记", date: future, reminderAt: `${future} 09:00` };
  return { plugin, contents, writes, feedback, future, event, failWrite: () => { failNext = true; } };
}

test("final Alt+Q submit writes only the future Daily Sidecar even when today is closed", async () => {
  const runtime = captureRuntime();
  const todayBefore = runtime.contents.get(dailySidecarPath(todayDateOnly()));
  await runtime.plugin.commitFlashnoteCaptureWindow(runtime.event);
  assert.deepEqual(runtime.feedback, ["success"]);
  assert.deepEqual(runtime.writes, [dailySidecarPath(runtime.future)]);
  const todo = JSON.parse(runtime.contents.get(dailySidecarPath(runtime.future))!).dailyTodos[0];
  assert.equal(todo.title, "整理实验笔记");
  assert.equal(todo.reminderAt, `${runtime.future} 09:00`);
  assert.equal(todo.important, false);
  assert.deepEqual(todo.children, []);
  assert.equal(runtime.contents.get(dailySidecarPath(todayDateOnly())), todayBefore);
  await runtime.plugin.commitFlashnoteCaptureWindow(runtime.event);
  assert.equal(runtime.writes.length, 1, "repeated success token cannot write twice");
});

test("failed final write retains title/schedule pending and the same token can retry", async () => {
  const runtime = captureRuntime();
  runtime.failWrite();
  await runtime.plugin.commitFlashnoteCaptureWindow(runtime.event);
  assert.deepEqual(runtime.feedback, ["failure"]);
  assert.equal(runtime.plugin.inFlightQuickCaptureTokens.size, 0);
  assert.equal(runtime.plugin.completedQuickCaptureTokens.size, 0);
  const [draft] = await runtime.plugin.flashnotePendingStore.list();
  assert.equal(draft.value, runtime.event.value);
  assert.deepEqual(draft.todoReminder, { date: runtime.future, time: "09:00" });
  await runtime.plugin.commitFlashnoteCaptureWindow(runtime.event);
  assert.deepEqual(runtime.feedback, ["failure", "success"]);
  assert.equal(runtime.writes.length, 1);
  assert.deepEqual(await runtime.plugin.flashnotePendingStore.list(), []);
});

test("target-day close and malformed reminder reject creation without touching storage", async () => {
  const future = addDateOnlyDays(todayDateOnly(), 1);
  const closed = captureRuntime(future);
  await closed.plugin.commitFlashnoteCaptureWindow(closed.event);
  assert.deepEqual(closed.feedback, ["failure"]);
  assert.deepEqual(closed.writes, []);
  const invalid = captureRuntime();
  for (const reminderAt of [`${future} 24:00`, "2026-02-30 09:00", `${todayDateOnly()} 09:00`]) {
    await invalid.plugin.commitFlashnoteCaptureWindow({ ...invalid.event, reminderAt });
  }
  assert.deepEqual(invalid.writes, []);
  assert.deepEqual(invalid.feedback, ["failure", "failure", "failure"]);
});

test("post-write render failure does not turn a successful create into a duplicate retry", async () => {
  const runtime = captureRuntime();
  runtime.plugin.refreshHomepageModules = async () => { throw new Error("render failed after write"); };
  await runtime.plugin.commitFlashnoteCaptureWindow(runtime.event);
  await runtime.plugin.commitFlashnoteCaptureWindow(runtime.event);
  assert.deepEqual(runtime.feedback, ["success"]);
  assert.equal(runtime.writes.length, 1);
});

test("successful manual Todo creation never shows, restores or focuses Obsidian", async () => {
  const runtime = captureRuntime();
  const calls: string[] = [];
  const originalWindow = globalThis.window;
  const hostWindow = {
    isMinimized: () => true,
    restore: () => { calls.push("restore"); },
    show: () => { calls.push("show"); },
    focus: () => { calls.push("focus"); }
  };
  globalThis.window = {
    require: (name: string) => name === "electron" ? { remote: { getCurrentWindow: () => hostWindow } } : undefined,
    focus: () => { calls.push("window.focus"); }
  } as any;
  try {
    await runtime.plugin.commitFlashnoteCaptureWindow(runtime.event);
    assert.deepEqual(runtime.feedback, ["success"]);
    assert.deepEqual(calls, []);
  } finally { globalThis.window = originalWindow; }
});
