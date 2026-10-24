import assert from "node:assert/strict";
import test from "node:test";
import { dailySidecarPath, readDailySidecar } from "../src/data/daily-sidecar.ts";
import { migrateDiaryTodosForDate, removeLegacyTodoSection } from "../src/data/diary-v2-migration.ts";

const path = "日记/2026-09-28.md";
const file = { path, basename: "2026-09-28" } as never;
const settings = { todoHeading: "# 2 待办" } as never;
const source = [
  "---", "日期: 2026-09-28", "关键词: 量子", "---", "",
  "# 1 实录", "今天的正文。", "",
  "# 2 待办", "",
  "- [x] 阅读第二章:2/2章 <!-- sws-daily-task:H-1 --> <!-- sws-important --> <!-- sws-todo:T-1 -->",
  "    - 提醒时间：2026-09-28 17:00",
  "    - [x] 整理笔记:1/1页 <!-- sws-todo:C-1 -->",
  "", "# 3 浮记", "09:00 开始学习。", ""
].join("\n");

function memoryApp(initial = source) {
  const files = new Map<string, string>([[path, initial]]);
  const folders = new Set<string>();
  let failSidecarWrite = false;
  const app = { vault: {
    read: async (target: { path: string }) => files.get(target.path) ?? "",
    process: async (target: { path: string }, transform: (value: string) => string) => {
      files.set(target.path, transform(files.get(target.path) ?? ""));
    },
    adapter: {
      exists: async (target: string) => files.has(target) || folders.has(target),
      mkdir: async (target: string) => { folders.add(target); },
      write: async (target: string, value: string) => {
        if (failSidecarWrite && target === dailySidecarPath("2026-09-28")) throw new Error("sidecar write failed");
        files.set(target, value);
      },
      read: async (target: string) => files.get(target) ?? ""
    }
  } } as never;
  return { app, files, failSidecar: () => { failSidecarWrite = true; } };
}

test("Diary V2 backs up, preserves the Todo tree, verifies sidecar, and only then removes the legacy section", async () => {
  const { app, files } = memoryApp();
  const migrated = await migrateDiaryTodosForDate(app, settings, file);
  assert.equal(migrated.cleaned, true);
  assert.equal(files.get(migrated.backupPath!), source);
  assert.doesNotMatch(files.get(path) ?? "", /# 2 待办|sws-todo:T-1/);
  assert.match(files.get(path) ?? "", /关键词: 量子[\s\S]*今天的正文。[\s\S]*09:00 开始学习。/);
  const sidecar = await readDailySidecar(app, "2026-09-28");
  assert.equal(sidecar?.schemaVersion, 2);
  assert.deepEqual(sidecar?.dailyTodos.map((todo) => [todo.id, todo.title, todo.completed, todo.important, todo.reminderAt, todo.dailyTaskId]), [
    ["T-1", "阅读第二章", true, true, "2026-09-28 17:00", "H-1"]
  ]);
  assert.deepEqual(sidecar?.dailyTodos[0].quantity, { current: 2, total: 2, unit: "章" });
  assert.deepEqual(sidecar?.dailyTodos[0].children.map((child) => [child.id, child.completed, child.depth]), [["C-1", true, 1]]);
  assert.deepEqual(await migrateDiaryTodosForDate(app, settings, file), { migrated: false, cleaned: false });
  assert.equal((await readDailySidecar(app, "2026-09-28"))?.dailyTodos.length, 1);
});

test("sidecar write failure leaves the original Diary untouched and preserves its verified backup", async () => {
  const { app, files, failSidecar } = memoryApp();
  failSidecar();
  await assert.rejects(migrateDiaryTodosForDate(app, settings, file), /sidecar write failed/);
  assert.equal(files.get(path), source);
  assert.ok([...files.keys()].some((name) => name.startsWith(".smart-workspace/backups/diary-v2/")));
});

test("unparsed prose and Project references retain legacy section for safe compatibility", async () => {
  const withProse = source.replace("# 2 待办\n", "# 2 待办\n手工备注不能丢。\n");
  const { app, files } = memoryApp(withProse);
  const result = await migrateDiaryTodosForDate(app, settings, file);
  assert.equal(result.cleaned, false);
  assert.equal(result.retainedReason, "unparsed-content");
  assert.equal(files.get(path), withProse);
  assert.equal((await readDailySidecar(app, "2026-09-28"))?.dailyTodos.length, 1);
  const sidecar = await readDailySidecar(app, "2026-09-28");
  sidecar!.dailyTodos[0].title = "Sidecar 中修正的标题";
  files.set(dailySidecarPath("2026-09-28"), `${JSON.stringify(sidecar)}\n`);
  const retry = await migrateDiaryTodosForDate(app, settings, file);
  assert.equal(retry.migrated, false);
  assert.equal((await readDailySidecar(app, "2026-09-28"))?.dailyTodos[0].title, "Sidecar 中修正的标题");
});

test("legacy section removal is idempotent and keeps other Diary sections", () => {
  const cleaned = removeLegacyTodoSection(source, "# 2 待办");
  assert.equal(removeLegacyTodoSection(cleaned, "# 2 待办"), cleaned);
  assert.match(cleaned, /# 1 实录[\s\S]*# 3 浮记/);
});
