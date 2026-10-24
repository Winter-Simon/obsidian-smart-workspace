import assert from "node:assert/strict";
import test from "node:test";
import { TFile } from "obsidian";
import { cycleQuickCaptureTarget, QUICK_CAPTURE_PLACEHOLDERS } from "../src/data/quick-capture.ts";
import { FlashnotePendingStore } from "../src/data/flashnote-pending.ts";
import { encodeCaptureText, parseFocusedFlashnoteMessage } from "../src/actions/focused-flashnote-capture.ts";
import { appendTodo, appendTodayRecord } from "../src/data/diary.ts";
import { cloneDefaultSettings } from "../src/settings/model.ts";
import { formatDate } from "../src/utils/date.ts";
import { dailySidecarPath } from "../src/data/daily-sidecar.ts";

test("Quick Capture cycles targets forward and backward without changing text semantics", () => {
  assert.equal(cycleQuickCaptureTarget("flashnote"), "todo");
  assert.equal(cycleQuickCaptureTarget("todo"), "flashnote");
  assert.equal(cycleQuickCaptureTarget("record"), "flashnote");
  assert.equal(cycleQuickCaptureTarget("flashnote", -1), "todo");
  assert.equal(cycleQuickCaptureTarget("todo", -1), "flashnote");
  assert.deepEqual(QUICK_CAPTURE_PLACEHOLDERS, {
    flashnote: "此刻所行所思……",
    todo: "接下来要做什么？",
    record: "刚刚发生了什么？"
  });
});

test("pending drafts retain target and default legacy records to flashnote", async () => {
  const store = new FlashnotePendingStore(null);
  await store.persist("legacy", "旧稿", "recovery");
  await store.persist("todo", "待办稿", "global-shortcut", "todo");
  const drafts = await store.list();
  assert.equal(drafts.find((draft) => draft.token === "legacy")?.target, "flashnote");
  assert.equal(drafts.find((draft) => draft.token === "todo")?.target, "todo");
});

test("target-bearing submit and draft IPC round-trip without changing the captured text", () => {
  const value = "今天完成了中文输入";
  assert.deepEqual(parseFocusedFlashnoteMessage(JSON.stringify({ kind: "submit", token: "t", target: "todo", valueBase64: encodeCaptureText(value) })), { kind: "submit", token: "t", target: "todo", value });
  assert.deepEqual(parseFocusedFlashnoteMessage(JSON.stringify({ kind: "draft", token: "t", target: "record", valueBase64: encodeCaptureText(value) })), { kind: "draft", token: "t", target: "record", value });
});

function recordRuntime(closed = false) {
  const settings = cloneDefaultSettings();
  const date = formatDate(new Date());
  const file = Object.assign(new TFile(), { path: `${settings.diaryFolder}/${date}.md`, basename: date, extension: "md" });
  let content = `---\n日期: ${date}${closed ? "\n日终收卷: true" : ""}\n---\n# 1 实录\n\n# 3 浮记\n`;
  const adapterFiles = new Map<string, string>();
  const adapterFolders = new Set<string>();
  const app = { vault: {
    getAbstractFileByPath: (path: string) => path === file.path ? file : null,
    read: async () => content,
    cachedRead: async () => content,
    process: async (_file: TFile, transform: (value: string) => string) => { content = transform(content); },
    modify: async (_file: TFile, next: string) => { content = next; },
    adapter: {
      exists: async (path: string) => adapterFiles.has(path) || adapterFolders.has(path),
      mkdir: async (path: string) => { adapterFolders.add(path); },
      read: async (path: string) => adapterFiles.get(path) ?? "",
      write: async (path: string, value: string) => { adapterFiles.set(path, value); }
    }
  } } as any;
  return { app, settings, content: () => content, sidecar: () => JSON.parse(adapterFiles.get(dailySidecarPath(date)) ?? "null") };
}

test("record target appends human text under today's Record heading", async () => {
  const runtime = recordRuntime();
  await appendTodayRecord(runtime.app, runtime.settings, "刚刚完成了一个小改动");
  assert.match(runtime.content(), /# 1 实录\n\n刚刚完成了一个小改动\n?# 3 浮记/);
});

test("todo target creates one ordinary todo in today's DailySidecar", async () => {
  const runtime = recordRuntime();
  await appendTodo(runtime.app, runtime.settings, "今天一般待办");
  assert.equal(runtime.sidecar()?.dailyTodos.length, 1);
  assert.equal(runtime.sidecar()?.dailyTodos[0].title, "今天一般待办");
  assert.equal(runtime.sidecar()?.dailyTodos[0].important, false);
});

test("record target respects closed diary and leaves content untouched", async () => {
  const runtime = recordRuntime(true);
  const before = runtime.content();
  await assert.rejects(appendTodayRecord(runtime.app, runtime.settings, "不应写入"), /今日已收卷/);
  assert.equal(runtime.content(), before);
});
