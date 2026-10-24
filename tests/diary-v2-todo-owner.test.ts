import assert from "node:assert/strict";
import test from "node:test";
import { TFile } from "obsidian";
import { appendCalendarTodo, loadInboxTodos, transferCalendarTodo } from "../src/data/calendar-mutation.ts";
import { ensureDailyNoteReady, loadTodosForDate, setTodayTodoCompleted } from "../src/data/diary.ts";
import { readDailySidecar, updateDailySidecar } from "../src/data/daily-sidecar.ts";
import { todoReminderIndexFor } from "../src/data/reminder-index.ts";

function fixture() {
  const files = new Map<string, string>();
  const markdown = new Map<string, TFile>();
  const folders = new Set<string>();
  const makeFile = (path: string): TFile => {
    const file = Object.assign(new TFile(), { path, basename: path.split("/").at(-1)!.replace(/\.md$/, ""), extension: "md", stat: { mtime: Date.now() } });
    markdown.set(path, file);
    return file;
  };
  const app = { vault: {
    getAbstractFileByPath: (path: string) => markdown.get(path) ?? null,
    getMarkdownFiles: () => [...markdown.values()],
    createFolder: async (path: string) => { folders.add(path); },
    create: async (path: string, content: string) => { files.set(path, content); return makeFile(path); },
    read: async (file: TFile) => files.get(file.path) ?? "",
    cachedRead: async (file: TFile) => files.get(file.path) ?? "",
    modify: async (file: TFile, content: string) => { files.set(file.path, content); },
    process: async (file: TFile, transform: (value: string) => string) => { files.set(file.path, transform(files.get(file.path) ?? "")); },
    adapter: {
      exists: async (path: string) => files.has(path) || folders.has(path),
      mkdir: async (path: string) => { folders.add(path); },
      write: async (path: string, content: string) => { files.set(path, content); },
      read: async (path: string) => files.get(path) ?? "",
      list: async (path: string) => ({ files: [...files.keys()].filter((key) => key.startsWith(`${path}/`)), folders: [] })
    }
  } } as never;
  const settings = {
    diaryFolder: "日记", diaryTemplatePath: "模板/日记.md", dailyTaskTemplatePath: "模板/每日.md",
    todoHeading: "# 2 待办", calendarInboxPath: "待办箱.md"
  } as never;
  return { app, settings, files, markdown };
}

test("new Diary has human sections and no Todo section", async () => {
  const { app, settings, files } = fixture();
  await ensureDailyNoteReady(app, settings, "2026-09-28");
  assert.match(files.get("日记/2026-09-28.md") ?? "", /# 1 实录[\s\S]*# 3 浮记[\s\S]*# 4 思论/);
  assert.doesNotMatch(files.get("日记/2026-09-28.md") ?? "", /# 2 待办/);
});

test("future dated Todo persists without creating a minimal Diary; completion records time", async () => {
  const { app, settings, files, markdown } = fixture();
  const todo = await appendCalendarTodo(app, settings, { kind: "date", date: "2026-10-15" }, "未来赴会", { reminderAt: "2026-10-15 09:00", important: true });
  assert.equal(todo?.storage, "daily-sidecar");
  assert.equal(markdown.has("日记/2026-10-15.md"), false);
  assert.equal(files.has("日记/2026-10-15.md"), false);
  assert.deepEqual((await loadTodosForDate(app, settings, "2026-10-15")).map((item) => item.text), ["未来赴会"]);
  await setTodayTodoCompleted(app, settings, todo!, true);
  const sidecar = await readDailySidecar(app, "2026-10-15");
  assert.equal(sidecar?.dailyTodos[0].completed, true);
  assert.match(sidecar?.dailyTodos[0].completedAt ?? "", /^\d{4}-\d{2}-\d{2}T/);
});

test("dated Todo copy and move stay in DailySidecar; Inbox remains Markdown owner", async () => {
  const { app, settings, files, markdown } = fixture();
  const source = await appendCalendarTodo(app, settings, { kind: "date", date: "2026-10-15" }, "整理草稿");
  const copied = await transferCalendarTodo(app, settings, source!, { kind: "date", date: "2026-10-16" }, "copy");
  assert.notEqual(copied.stableId, source?.stableId);
  assert.equal((await readDailySidecar(app, "2026-10-15"))?.dailyTodos.length, 1);
  const moved = await transferCalendarTodo(app, settings, source!, { kind: "date", date: "2026-10-17" }, "move");
  assert.equal(moved.stableId, source?.stableId);
  assert.equal((await readDailySidecar(app, "2026-10-15"))?.dailyTodos.length, 0);
  assert.equal(markdown.has("日记/2026-10-17.md"), false);
  const inbox = await appendCalendarTodo(app, settings, { kind: "inbox" }, "未安排的事");
  assert.match(files.get("待办箱.md") ?? "", /- \[ \] 未安排的事/);
  assert.equal((await loadInboxTodos(app, settings)).length, 1);
  await transferCalendarTodo(app, settings, inbox!, { kind: "date", date: "2026-10-18" }, "move");
  assert.equal((await loadInboxTodos(app, settings)).length, 0);
  assert.deepEqual((await loadTodosForDate(app, settings, "2026-10-18")).map((item) => item.text), ["未安排的事"]);
});

test("closed historical dated Todo can move only through the explicit recovery override and keeps the old close snapshot", async () => {
  const { app, settings } = fixture();
  const source = await appendCalendarTodo(app, settings, { kind: "date", date: "2026-09-28" }, "补做后延期");
  await updateDailySidecar(app, "2026-09-28", "日记/2026-09-28.md", (sidecar) => {
    sidecar.closeSnapshot = { closedAt: "2026-09-28T23:00:00.000Z" } as never;
  });
  const before = (await readDailySidecar(app, "2026-09-28"))?.closeSnapshot;
  await assert.rejects(() => transferCalendarTodo(app, settings, source!, { kind: "date", date: "2026-10-02" }, "move"), /收卷|后续任务/);
  const moved = await transferCalendarTodo(app, settings, source!, { kind: "date", date: "2026-10-02" }, "move", { allowLockedMove: true });
  assert.equal(moved.stableId, source?.stableId);
  assert.equal((await readDailySidecar(app, "2026-09-28"))?.dailyTodos.length, 0);
  assert.equal((await readDailySidecar(app, "2026-10-02"))?.dailyTodos.length, 1);
  assert.deepEqual((await readDailySidecar(app, "2026-09-28"))?.closeSnapshot, before);
});

test("Sidecar reminders are indexed even when the dated Diary does not exist", async () => {
  const { app, settings } = fixture();
  await appendCalendarTodo(app, settings, { kind: "date", date: "2026-10-15" }, "赴会", { reminderAt: "2026-10-15 09:00" });
  const due = await todoReminderIndexFor(app).due(settings, new Date("2026-10-15T09:01:00"));
  assert.equal(due.length, 1);
  assert.equal(due[0].text, "赴会");
});
