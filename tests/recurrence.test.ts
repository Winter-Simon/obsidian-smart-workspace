import test from "node:test";
import assert from "node:assert/strict";
import { isRecurrenceDueOn, isScheduleDueOn, nextRecurrenceDate, normalizeRecurrenceDraft, occurrenceIdentity, occurrenceStatus, parseRecurrenceMetadata, recurrenceRuleOn, reviseRecurrence, scheduledDatesBetween, serializeRecurrenceMetadata } from "../src/data/recurrence.ts";
import { appendDailyTemplateTask, expectedDailyTasksForDate, parseDailyTemplateTasks, reconcileDailyTaskContent, updateDailyTemplateTask } from "../src/data/daily-tasks.ts";
import { TFile } from "obsidian";
import { ensureDailyNoteReady } from "../src/data/diary.ts";
import { formatDate } from "../src/utils/date.ts";
import { dailySidecarPath } from "../src/data/daily-sidecar.ts";

const anchor = "2026-09-06";
const make = (draft = {}) => normalizeRecurrenceDraft(draft, anchor);

test("daily, anchored every 3 days, and invalid date-only values", () => {
  const daily = make();
  assert.equal(isRecurrenceDueOn(daily, "2026-09-05"), false);
  assert.equal(isRecurrenceDueOn(daily, anchor), true);
  assert.equal(isRecurrenceDueOn(daily, "2026-09-07"), true);
  assert.equal(isRecurrenceDueOn(daily, "2026-09-31"), false);
  const rule = make({ kind: "interval-days", interval: 3 });
  assert.deepEqual(scheduledDatesBetween(rule, "2026-09-05", "2026-09-16"), [anchor, "2026-09-09", "2026-09-12", "2026-09-15"]);
  assert.equal(nextRecurrenceDate(rule, "2026-09-07"), "2026-09-09");
});

test("weekly Monday/Wednesday/Friday and every 2 ISO weeks use anchor's natural week", () => {
  const weekly = normalizeRecurrenceDraft({ kind: "weekly", weekdays: [5, 1, 3, 3] }, "2026-09-02");
  assert.deepEqual(weekly.weekdays, [1, 3, 5]);
  assert.deepEqual(scheduledDatesBetween(weekly, "2026-09-01", "2026-09-11"), ["2026-09-02", "2026-09-04", "2026-09-07", "2026-09-09", "2026-09-11"]);
  const fortnight = { ...weekly, interval: 2 };
  assert.deepEqual(scheduledDatesBetween(fortnight, "2026-09-01", "2026-09-18"), ["2026-09-02", "2026-09-04", "2026-09-14", "2026-09-16", "2026-09-18"]);
  assert.equal(nextRecurrenceDate(fortnight, "2026-09-05"), "2026-09-14");
});

test("workdays and inclusive active range do not shift the interval anchor", () => {
  assert.deepEqual(scheduledDatesBetween(make({ kind: "workdays" }), anchor, "2026-09-13"), ["2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10", "2026-09-11"]);
  const rule = make({ kind: "interval-days", interval: 3, activeFrom: "2026-09-08", anchorDate: anchor, activeUntil: "2026-09-12" });
  assert.deepEqual(scheduledDatesBetween(rule, anchor, "2026-09-30"), ["2026-09-09", "2026-09-12"]);
  assert.equal(nextRecurrenceDate(rule, "2026-09-13"), null);
});

test("leap day, month/year boundary and DST dates use calendar-day arithmetic", () => {
  const rule = normalizeRecurrenceDraft({ kind: "interval-days", interval: 3 }, "2024-02-27");
  assert.deepEqual(scheduledDatesBetween(rule, "2024-02-27", "2024-03-04"), ["2024-02-27", "2024-03-01", "2024-03-04"]);
  const leap = normalizeRecurrenceDraft({}, "2024-02-28");
  assert.deepEqual(scheduledDatesBetween(leap, "2024-02-28", "2024-03-01"), ["2024-02-28", "2024-02-29", "2024-03-01"]);
  const year = normalizeRecurrenceDraft({ kind: "weekly", interval: 2, weekdays: [1] }, "2025-12-29");
  assert.equal(nextRecurrenceDate(year, "2026-01-01"), "2026-01-12");
  const dst = normalizeRecurrenceDraft({ kind: "interval-days", interval: 3 }, "2026-03-07");
  assert.equal(nextRecurrenceDate(dst, "2026-03-08"), "2026-03-10");
});

test("invalid drafts reject rather than silently becoming every day", () => {
  for (const interval of [0, -1, 1.5, NaN, Infinity, 3661]) assert.throws(() => make({ kind: "interval-days", interval }));
  assert.throws(() => make({ kind: "weekly", weekdays: [] }));
  assert.throws(() => make({ kind: "weekly", weekdays: [8] }));
  assert.throws(() => make({ activeFrom: "2026-02-29" }));
  assert.throws(() => make({ activeUntil: "2026-09-01" }));
});

test("next date matches independently enumerated due predicate, including long intervals", () => {
  const rules = [make(), make({ kind: "workdays" }), make({ kind: "interval-days", interval: 7 }), make({ kind: "weekly", interval: 3, weekdays: [2, 6] })];
  for (const rule of rules) {
    const dates = scheduledDatesBetween(make(), anchor, "2027-03-01");
    const due = dates.filter((date) => isRecurrenceDueOn(rule, date));
    assert.deepEqual(scheduledDatesBetween(rule, anchor, "2027-03-01"), due);
    for (const date of dates.slice(0, 90)) assert.equal(nextRecurrenceDate(rule, date), due.find((candidate) => candidate >= date));
  }
  assert.equal(nextRecurrenceDate(make({ kind: "interval-days", interval: 3660 }), "2026-09-07"), "2036-09-13");
});

test("source metadata round-trip and revisions preserve prior obligations and legacy defaults", () => {
  assert.equal(isScheduleDueOn(null, anchor, "daily"), true);
  assert.equal(isScheduleDueOn(null, anchor, "once"), false);
  const first = reviseRecurrence(null, make({ kind: "interval-days", interval: 3 }), anchor, "daily");
  const changed = reviseRecurrence(first, normalizeRecurrenceDraft({ kind: "workdays" }, "2026-09-10"), "2026-09-10", "daily");
  assert.deepEqual(parseRecurrenceMetadata(serializeRecurrenceMetadata(changed)), changed);
  assert.equal(isScheduleDueOn(changed, "2026-09-05", "daily"), true);
  assert.equal(isScheduleDueOn(changed, "2026-09-08", "daily"), false);
  assert.equal(isScheduleDueOn(changed, "2026-09-09", "daily"), true);
  assert.equal(isScheduleDueOn(changed, "2026-09-12", "daily"), false);
  assert.equal(recurrenceRuleOn(changed, "2026-09-09")?.interval, 3);
  assert.equal(reviseRecurrence(changed, make(), "2026-09-10", "daily").revisions.length, 2);
  assert.throws(() => parseRecurrenceMetadata("<!-- sws:recurrence:broken -->"));
  assert.throws(() => parseRecurrenceMetadata(serializeRecurrenceMetadata(first).repeat(2)));
});

test("occurrence identity and explicit skip survive lateness without collapsing origin dates", () => {
  assert.notEqual(occurrenceIdentity("project", "PT-A", anchor), occurrenceIdentity("project", "PT-A", "2026-09-09"));
  assert.notEqual(occurrenceIdentity("project", "X", anchor), occurrenceIdentity("routine", "X", anchor));
  assert.equal(occurrenceStatus(anchor, "2026-09-07", false), "missed");
  assert.equal(occurrenceStatus(anchor, "2026-09-07", true), "carried");
  assert.equal(occurrenceStatus(anchor, "2026-09-07", true, "skipped"), "skipped");
  assert.equal(occurrenceStatus(anchor, "2026-09-07", true, "completed"), "completed");
});

test("daily template metadata preserves IDs, definition workload and existing diary facts", () => {
  const recurrence = reviseRecurrence(null, make({ kind: "interval-days", interval: 3 }), anchor, "daily");
  const draft = { text: "阅读", description: "书目", recurrence, subtasks: [{ text: "章节", completed: true, indent: "    ", metadata: "<!-- custom-child -->", quantity: { current: 2, total: 2, unit: "章" } }] };
  const source = appendDailyTemplateTask("", draft, "TASK-READ");
  const tasks = parseDailyTemplateTasks(source);
  assert.equal(tasks[0].text, "阅读");
  assert.deepEqual(tasks[0].recurrence, recurrence);
  const renamed = updateDailyTemplateTask(source, "TASK-READ", { ...draft, recurrence: undefined, text: "新标题" });
  assert.deepEqual(parseDailyTemplateTasks(renamed)[0].recurrence, recurrence);
  assert.equal(expectedDailyTasksForDate(tasks, "2026-09-07", new Set(), anchor).length, 0);
  assert.equal(expectedDailyTasksForDate(tasks, "2026-09-09", new Set(["TASK-READ"]), anchor).length, 0);
  const due = expectedDailyTasksForDate(tasks, "2026-09-09", new Set(), anchor);
  assert.match(due[0].raw, /- \[ \] 章节:0\/2章 <!-- custom-child -->/);
  assert.doesNotMatch(due[0].raw, /sws:recurrence/);
  assert.match(source, /- \[x\] 章节:2\/2章/);
  const diary = "# 待办\n- [x] 阅读 <!-- sws-daily-task:TASK-READ -->\n    - [x] 章节:2/2章\n";
  assert.equal(reconcileDailyTaskContent(diary, "# 待办", due).content, diary);
  assert.equal(expectedDailyTasksForDate(tasks, anchor, new Set(), "2026-09-07").length, 0);
});

test("real diary I/O entry protects historical full/minimal/new notes and only writes missing due tasks", async () => {
  const today = formatDate(new Date());
  const recurrence = reviseRecurrence(null, normalizeRecurrenceDraft({ kind: "interval-days", interval: 3 }, today), today, "daily");
  const template = appendDailyTemplateTask("", { text: "阅读", description: "", subtasks: [], recurrence }, "TASK-READ");
  const contents = new Map<string, string>([["模板/每日.md", template], ["模板/习惯库.md", "# 习惯登记\n"], ["日记/2020-01-01.md", "# 待办\n- [x] 历史事实\n"], ["日记/2020-01-03.md", "---\n日期: 2020-01-03\nsws_daily_state: minimal\n---\n# 待办\n- [x] 显式历史任务\n"]]);
  const files = new Map<string, TFile>();
  const makeFile = (path: string) => {
    const file = Object.assign(new TFile(), { path, basename: path.split("/").at(-1)!.replace(/\.md$/, ""), extension: "md" });
    files.set(path, file); return file;
  };
  for (const path of contents.keys()) makeFile(path);
  let writes = 0;
  const adapterFiles = new Map<string, string>();
  const adapterFolders = new Set<string>();
  const app = { vault: {
    getAbstractFileByPath: (path: string) => files.get(path) ?? null,
    cachedRead: async (file: TFile) => contents.get(file.path) ?? "",
    read: async (file: TFile) => contents.get(file.path) ?? "",
    createFolder: async () => {},
    create: async (path: string, content: string) => { writes++; contents.set(path, content); return makeFile(path); },
    modify: async (file: TFile, content: string) => { writes++; contents.set(file.path, content); },
    process: async (file: TFile, transform: (content: string) => string) => { writes++; contents.set(file.path, transform(contents.get(file.path)!)); },
    adapter: {
      exists: async (path: string) => adapterFiles.has(path) || adapterFolders.has(path),
      mkdir: async (path: string) => { adapterFolders.add(path); },
      read: async (path: string) => adapterFiles.get(path) ?? "",
      write: async (path: string, value: string) => { adapterFiles.set(path, value); }
    }
  } } as any;
  const settings = { dailyTaskTemplatePath: "模板/每日.md", diaryTemplatePath: "模板/日记.md", diaryFolder: "日记", todoHeading: "# 待办" } as any;
  const dailyTodos = (date: string) => JSON.parse(adapterFiles.get(dailySidecarPath(date)) ?? "null")?.dailyTodos ?? [];
  await ensureDailyNoteReady(app, settings, "2020-01-01");
  assert.deepEqual(dailyTodos("2020-01-01").map((todo: any) => todo.title), ["历史事实"]);
  assert.doesNotMatch(contents.get("日记/2020-01-01.md")!, /历史事实/);
  await ensureDailyNoteReady(app, settings, "2020-01-02");
  assert.doesNotMatch(contents.get("日记/2020-01-02.md")!, /TASK-READ/);
  await ensureDailyNoteReady(app, settings, "2020-01-03");
  assert.doesNotMatch(contents.get("日记/2020-01-03.md")!, /TASK-READ/);
  assert.deepEqual(dailyTodos("2020-01-03").map((todo: any) => todo.title), ["显式历史任务"]);
  assert.doesNotMatch(contents.get("日记/2020-01-03.md")!, /显式历史任务/);
  await ensureDailyNoteReady(app, settings, today);
  assert.deepEqual(dailyTodos(today).map((todo: any) => todo.dailyTaskId), ["TASK-READ"]);
  assert.doesNotMatch(contents.get(`日记/${today}.md`)!, /TASK-READ/);
  const written = writes;
  await ensureDailyNoteReady(app, settings, today);
  assert.equal(writes, written);
  const sealed = "---\n日终收卷: true\n---\n# 1 实录\n已收卷事实\n";
  contents.set(`日记/${today}.md`, sealed);
  await ensureDailyNoteReady(app, settings, today);
  assert.equal(writes, written);
  assert.equal(contents.get(`日记/${today}.md`), sealed);
});
