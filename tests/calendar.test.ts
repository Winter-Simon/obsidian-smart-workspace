import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TFile } from "obsidian";
import {
  calendarListSection,
  calendarDayPresentation,
  calendarMonthCells,
  calendarVisibleMonthCells,
  calendarMovePolicy,
  calendarPreviewTodos,
  calendarTodoVisibleInCalendar,
  calendarPerspectiveCells,
  calendarPerspectiveDirection,
  calendarPerspectivePeriodLabel,
  calendarPerspectiveWindow,
  calendarWeekDates,
  copyTodoSubtree,
  diaryDateFromPath,
  isoWeekNumber,
  retargetTodoReminderDate,
  shiftCalendarMonth,
  summarizeCalendarDay
} from "../src/data/calendar.ts";
import { calendarWeekendSurfaceLevel } from "../src/data/calendar.ts";
import { calendarDayMenuActions, calendarTodoMenuPolicy } from "../src/data/calendar-menu.ts";
import { buildMinimalDiaryContent, isMinimalDiary, mergeMinimalDiaryRemainder } from "../src/data/calendar-note.ts";
import { parseTodoLine } from "../src/data/todo-line.ts";
import { cloneDefaultSettings } from "../src/settings/model.ts";
import { readTodosForDate } from "../src/data/diary.ts";

test("月视图固定六周、周一开始并正确标记选中日和跨月日", () => {
  const cells = calendarMonthCells("2026-09-01", "2026-09-15", "2026-09-05");
  assert.equal(cells.length, 42);
  assert.equal(cells[0].date, "2026-08-31");
  assert.equal(cells.at(-1)?.date, "2026-10-11");
  assert.equal(cells.find((cell) => cell.selected)?.date, "2026-09-15");
  assert.equal(cells.find((cell) => cell.today)?.date, "2026-09-05");
  assert.equal(cells[0].inMonth, false);
});

test("月视图展示层按真实月份裁切 5/6 周", () => {
  assert.equal(calendarVisibleMonthCells("2026-09-01", "2026-09-15", "2026-09-05").length, 35);
  assert.equal(calendarVisibleMonthCells("2026-08-01", "2026-08-15", "2026-08-05").length, 42);
});

test("Calendar 三视角拥有明确的 30 日窗口与时间方向", () => {
  const outlook = calendarPerspectiveWindow("outlook", "2026-09-28", "2026-09-28");
  assert.equal(outlook.coreStart, "2026-09-28");
  assert.equal(outlook.coreEnd, "2026-10-27");
  const review = calendarPerspectiveWindow("review", "2026-09-28", "2026-09-28");
  assert.equal(review.coreStart, "2026-08-30");
  assert.equal(review.coreEnd, "2026-09-28");
  assert.equal(calendarPerspectiveDirection("review", "natural"), "future");
  assert.equal(calendarPerspectiveDirection("natural", "outlook"), "future");
  assert.equal(calendarPerspectiveDirection("outlook", "review"), "past");
  assert.equal(calendarPerspectiveDirection("natural", "natural"), "none");
});

test("rolling perspective 按完整星期扩展网格但只把核心 30 天标为窗口内", () => {
  const cells = calendarPerspectiveCells("outlook", "2026-09-28", "2026-09-28", "2026-09-28");
  assert.equal(cells[0]?.date, "2026-09-28");
  assert.equal(cells.filter((cell) => cell.inMonth).length, 30);
  assert.equal(cells.find((cell) => cell.today)?.date, "2026-09-28");
  assert.match(calendarPerspectivePeriodLabel("outlook", "2026-09-28"), /^未来30天/);
  assert.match(calendarPerspectivePeriodLabel("review", "2026-09-28"), /^过去30天/);
});

test("Calendar 回顾只为过去日期读取 Gap 状态，今天不提前判定", () => {
  const source = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(source, /activePerspective === "review" && cell\.date < today[\s\S]*readDailySidecar\(plugin\.app, cell\.date\)/);
  assert.match(source, /calendarGapStateLabel[\s\S]*有推进[\s\S]*有推进 · 无实录[\s\S]*无承诺[\s\S]*已重新决定[\s\S]*无推进/);
  assert.match(styles, /\.sws-calendar-overview-gap-badge/);
});

test("日历只读日期读取不会为补 stable ID 写回日记", async () => {
  const file = Object.assign(new TFile(), { path: "日记/2026-09-11.md", basename: "2026-09-11", name: "2026-09-11.md" });
  let writes = 0;
  const app = {
    vault: {
      adapter: {
        exists: async () => false,
        read: async () => ""
      },
      getAbstractFileByPath: () => file,
      read: async () => "# 待办\n\n- [ ] 只读选择",
      process: async () => { writes++; }
    }
  } as any;
  const settings = cloneDefaultSettings();
  settings.diaryFolder = "日记";
  const todos = await readTodosForDate(app, settings, "2026-09-11");
  assert.equal(todos.length, 1);
  assert.equal(writes, 0);
});

test("月与自然周切换使用 DateOnly 且 ISO 周跨年正确", () => {
  assert.equal(shiftCalendarMonth("2026-12-01", 1), "2027-01-01");
  assert.deepEqual(calendarWeekDates("2027-01-01"), [
    "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"
  ]);
  assert.equal(isoWeekNumber("2027-01-01"), 53);
});

test("清单分区不自动顺延逾期任务", () => {
  const today = "2026-08-28";
  assert.equal(calendarListSection("2026-08-27", false, today), "overdue");
  assert.equal(calendarListSection(today, false, today), "today");
  assert.equal(calendarListSection("2026-08-29", false, today), "tomorrow");
  assert.equal(calendarListSection("2026-09-20", false, today), "later");
  assert.equal(calendarListSection("2026-08-27", true, today), "completed");
});

test("跨日期移动只允许未收卷的普通顶层待办", () => {
  assert.equal(calendarMovePolicy("ordinary", false).movable, true);
  assert.equal(calendarMovePolicy("ordinary", true).movable, false);
  assert.equal(calendarMovePolicy("ordinary", true).copyable, true);
  assert.equal(calendarMovePolicy("project", false).movable, false);
  assert.equal(calendarMovePolicy("daily-template", false).movable, false);
  assert.equal(calendarMovePolicy("ordinary", false, false).copyable, false);
});

test("复制待办为父子树生成全新 ID、重置完成与数量当前值", () => {
  const source = [
    "- [x] 阅读:4/5章 <!-- sws-todo:PARENT -->",
    "    - [x] 第一节 <!-- sws-todo:CHILD-A -->",
    "    - [ ] 第二节:2/3页 <!-- sws-todo:CHILD-B -->",
    "    - 提醒时间：20:00"
  ].join("\n");
  let index = 0;
  const copied = copyTodoSubtree(source, () => `NEW-${++index}`);
  const tasks = copied.split("\n").map(parseTodoLine).filter(Boolean);
  assert.deepEqual(tasks.map((task) => task!.stableId), ["NEW-1", "NEW-2", "NEW-3"]);
  assert.ok(tasks.every((task) => task!.completed === false));
  assert.equal(tasks[0]!.quantity?.current, 0);
  assert.equal(tasks[2]!.quantity?.current, 0);
  assert.match(copied, /提醒时间：20:00/);
});

test("跨日期操作更新绝对提醒日期并保留时间，纯时间提醒保持不变", () => {
  const source = "- [ ] 任务 <!-- sws-todo:A -->\n    - 提醒时间：2026-09-05 20:00\n    - 备注：保留\n    - 提醒时间：08:30";
  const moved = retargetTodoReminderDate(source, "2026-09-07");
  assert.match(moved, /提醒时间：2026-09-07 20:00/);
  assert.match(moved, /提醒时间：08:30/);
  assert.match(moved, /备注：保留/);
});

test("未来最小日记只含日期状态与待办章节，补全保留显式任务和额外正文", () => {
  const minimal = `${buildMinimalDiaryContent("2026-12-01", "# 2 待办")}\n- [ ] 预先安排 <!-- sws-todo:FUTURE -->\n\n# 备注\n保留文字\n`;
  assert.equal(isMinimalDiary(minimal), true);
  assert.doesNotMatch(minimal, /sws-daily-task/);
  const ready = "---\n日期: 2026-12-01\n---\n# 1 实录\n\n# 2 待办\n- [ ] 预先安排 <!-- sws-todo:FUTURE -->\n";
  const merged = mergeMinimalDiaryRemainder(ready, minimal, "# 2 待办");
  assert.match(merged, /sws-todo:FUTURE/);
  assert.match(merged, /# 备注\n保留文字/);
  assert.equal((merged.match(/sws-todo:FUTURE/g) ?? []).length, 1);
});

test("日记路径识别严格限定日期文件", () => {
  assert.equal(diaryDateFromPath("日记/2026-08-28.md", "日记"), "2026-08-28");
  assert.equal(diaryDateFromPath("日记/项目.md", "日记"), null);
  assert.equal(diaryDateFromPath("其他/2026-08-28.md", "日记"), null);
});

test("日历摘要只输出日记点、未完成数量和三条轻量预览", () => {
  const todos = [
    { stableId: "A", line: 1, text: "普通", source: "ordinary" as const, important: false, completed: false },
    { stableId: "B", line: 2, text: "项目", source: "project" as const, important: false, completed: false },
    { stableId: "C", line: 3, text: "要事", source: "ordinary" as const, important: true, completed: false },
    { stableId: "D", line: 4, text: "习惯", source: "daily-template" as const, important: false, completed: false },
    { stableId: "E", line: 5, text: "完成", source: "ordinary" as const, important: false, completed: true }
  ];
  const summary = summarizeCalendarDay("2026-08-28", todos, "---\n日期: 2026-08-28\n---\n");
  assert.equal(summary.hasDiary, true);
  assert.equal(summary.openTodoCount, 3);
  assert.equal(summary.completedTodoCount, 1);
  assert.deepEqual(summary.topOpenTodos.map((todo) => todo.title), ["要事", "项目", "普通"]);
});

test("预览排序固定为要事、项目、普通并排除每日重复项", () => {
  const result = calendarPreviewTodos([
    { line: 1, text: "普通A", source: "ordinary", important: false, completed: false },
    { line: 2, text: "项目B", source: "project", important: false, completed: false },
    { line: 3, text: "要事C", source: "ordinary", important: true, completed: false },
    { line: 4, text: "习惯D", source: "daily-template", important: false, completed: false }
  ]);
  assert.deepEqual(result.map((todo) => todo.title), ["要事C", "项目B", "普通A"]);
});

test("Calendar 完全排除每日模板和带 dailyTaskId 的重复维护项", () => {
  assert.equal(calendarTodoVisibleInCalendar({ source: "daily-template", dailyTaskId: "habit-1" }), false);
  assert.equal(calendarTodoVisibleInCalendar({ source: "ordinary", dailyTaskId: "daily-1" }), false);
  assert.equal(calendarTodoVisibleInCalendar({ source: "ordinary" }), true);
  assert.equal(calendarTodoVisibleInCalendar({ source: "project" }), true);
});

test("日期视觉状态和 marker 组合保持单一事实源", () => {
  const ordinary = calendarDayPresentation({ inMonth: true, today: false, selected: false }, 2);
  assert.deepEqual(ordinary.classes, ["sws-calendar-day"]);
  assert.deepEqual(ordinary.markers, []);
  assert.ok(calendarDayPresentation({ inMonth: true, today: false, selected: false }, 5).classes.includes("is-weekend"));
  assert.ok(calendarDayPresentation({ inMonth: true, today: true, selected: false }, 1).classes.includes("is-today"));
  assert.ok(calendarDayPresentation({ inMonth: true, today: false, selected: true }, 1).classes.includes("is-selected"));
  const todaySelected = calendarDayPresentation({ inMonth: true, today: true, selected: true }, 1);
  assert.ok(todaySelected.classes.includes("is-today") && todaySelected.classes.includes("is-selected"));
  assert.ok(calendarDayPresentation({ inMonth: false, today: false, selected: false }, 1).classes.includes("is-outside"));
  assert.deepEqual(calendarDayPresentation({ inMonth: true, today: false, selected: false }, 1, { date: "2026-08-20", hasDiary: true, openTodoCount: 0, importantOpenTodoCount: 0, completedTodoCount: 4 }, { today: "2026-08-21" }).markers.map((item) => item.text), ["●", "✦"]);
  assert.deepEqual(calendarDayPresentation({ inMonth: true, today: false, selected: false }, 1, { date: "2026-08-20", hasDiary: true, openTodoCount: 4, importantOpenTodoCount: 1, completedTodoCount: 1 }, { today: "2026-08-21" }).markers.map((item) => item.text), ["●", "◐"]);
  assert.deepEqual(calendarDayPresentation({ inMonth: true, today: true, selected: false }, 1, { date: "2026-08-21", hasDiary: true, openTodoCount: 4, importantOpenTodoCount: 1, completedTodoCount: 0 }, { today: "2026-08-21" }).markers.map((item) => item.text), ["●"]);
  assert.deepEqual(calendarDayPresentation({ inMonth: true, today: false, selected: false }, 1, { date: "2026-08-22", hasDiary: false, openTodoCount: 3, importantOpenTodoCount: 0, completedTodoCount: 0 }, { today: "2026-08-21" }).markers.map((item) => item.text), ["📌"]);
  const futureImportant = calendarDayPresentation({ inMonth: true, today: false, selected: false }, 1, { date: "2026-08-22", hasDiary: false, openTodoCount: 3, importantOpenTodoCount: 1, completedTodoCount: 0 }, { today: "2026-08-21" }).markers;
  assert.deepEqual(futureImportant.map((item) => item.text), ["⭐"]);
  assert.equal(futureImportant[0].title, "未来有重要待办");
  assert.deepEqual(calendarDayPresentation({ inMonth: true, today: false, selected: false }, 1, { date: "2026-08-20", hasDiary: true, openTodoCount: 3, importantOpenTodoCount: 1, completedTodoCount: 0 }, { hidePastTaskMarkers: true, today: "2026-08-21" }).markers.map((item) => item.text), ["●"]);
});

test("任务菜单遵守普通、受管理来源与收卷历史边界", () => {
  const file = { path: "日记/2026-08-28.md" } as never;
  const manual = calendarTodoMenuPolicy({ source: "ordinary", completed: false, file, sourcePath: "", dailyTaskId: "" }, false, "Smart WorkSpace/待办箱.md");
  assert.ok(["toggle-important", "reminder", "move-date", "copy-date", "edit", "delete"].every((action) => manual.actions.includes(action as never)));
  const project = calendarTodoMenuPolicy({ source: "project", completed: false, file, sourcePath: "项目/甲.md", dailyTaskId: "" }, false, "Smart WorkSpace/待办箱.md");
  assert.ok(project.actions.includes("open-source"));
  assert.ok(!project.actions.includes("move-date"));
  assert.ok(!project.actions.includes("delete"));
  const habit = calendarTodoMenuPolicy({ source: "daily-template", completed: false, file, sourcePath: "模板/每日.md", dailyTaskId: "TASK-H" }, false, "Smart WorkSpace/待办箱.md");
  assert.ok(!habit.actions.some((action) => action.startsWith("move-")));
  assert.ok(habit.actions.includes("deactivate-habit"));
  const locked = calendarTodoMenuPolicy({ source: "ordinary", completed: false, file, sourcePath: "", dailyTaskId: "" }, true, "Smart WorkSpace/待办箱.md");
  assert.ok(locked.actions.includes("copy-date"));
  assert.ok(!locked.actions.includes("move-date"));
  assert.ok(!locked.actions.includes("delete"));
});

test("历史 Inspector 只通过右键暴露补做与延期，不解锁普通编辑", () => {
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  assert.match(renderer, /renderCalendarHistoryActions\(plugin, panel, visible, date\)/);
  assert.match(renderer, /setTitle\("补做完成"\)/);
  assert.match(renderer, /setTitle\("延期到今天"\)/);
  assert.match(renderer, /setTitle\("延期到明天"\)/);
  assert.match(renderer, /setTitle\("延期到指定日期…"\)/);
  assert.match(renderer, /plugin\.completeHistoricalCalendarTodo\(todo, date\)/);
  assert.match(renderer, /plugin\.deferHistoricalCalendarTodo\(todo, date, today\)/);
  assert.match(renderer, /row\.addEventListener\("contextmenu"/);
  assert.doesNotMatch(renderer, /function renderCalendarHistoryReadOnly/);
});

test("pinned Inspector can finish loading while Calendar is built off-DOM", () => {
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  assert.match(renderer, /!content\.contains\(inspector\)/);
  assert.doesNotMatch(renderer, /inspector\.isConnected/);
});

test("日期菜单为未来日期显示有效批量动作并为今日隐藏", () => {
  const future = calendarDayMenuActions({ date: "2026-08-29", today: "2026-08-28", movableTodayCount: 2, copyableImportantCount: 1 });
  assert.deepEqual(future, ["create", "open-diary", "move-today-open", "copy-today-important"]);
  assert.deepEqual(calendarDayMenuActions({ date: "2026-08-28", today: "2026-08-28", movableTodayCount: 2, copyableImportantCount: 1 }), ["create", "open-diary"]);
  assert.deepEqual(calendarDayMenuActions({ date: "2026-08-29", today: "2026-08-28", movableTodayCount: 0, copyableImportantCount: 0 }), ["create", "open-diary"]);
});

test("月周清单共用紧凑 TaskRow，日期选择使用局部 patch", () => {
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  assert.ok((renderer.match(/renderCalendarTaskRow\(plugin/g) ?? []).length >= 4);
  assert.match(renderer, /renderCalendarUnifiedQueue\(plugin/);
  assert.match(renderer, /renderCalendarUnifiedQueue\(plugin, body, todos, false, \{ compact: true \}\)/);
  assert.match(renderer, /text\/x-sws-calendar-reorder/);
  assert.match(renderer, /plugin\.placeTodoInQueue/);
  assert.match(renderer, /sws-calendar-drag-handle/);
  assert.doesNotMatch(renderer, /row\.draggable\s*=\s*true/);
  assert.doesNotMatch(renderer, /calendarTodoGroup/);
  assert.match(renderer, /export async function patchCalendarSelection/);
  assert.match(renderer, /selectionSequence = plugin\.calendarSelectionSequence/);
  assert.match(renderer, /renderDayPanel\(\s*plugin,\s*staging[\s\S]*body\.replaceChildren\(staging\)/);
  assert.doesNotMatch(renderer, /setTimeout\(\(\) => \{ clickTimer = null; void plugin\.selectCalendarDate/);
  assert.match(renderer, /readTodosForDate/);
  assert.doesNotMatch(renderer, /hidePastTaskMarkers:\s*false/);
  assert.doesNotMatch(renderer, /sws-calendar-todo-actions/);
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /\.sws-calendar-workspace\s*\{[^}]*container-type:\s*inline-size/s);
  assert.match(css, /@container\s*\(max-width:\s*729px\)/);
  assert.match(css, /\.sws-calendar-day\s*\{[^}]*aspect-ratio:\s*1 \/ 1/s);
  assert.match(css, /overflow-wrap:\s*break-word/);
  assert.match(css, /\.sws-weekly-execution-workspace\s*\{[\s\S]*?display:\s*grid/);
  assert.match(css, /\.sws-weekly-rhythm-grid\s*\{[\s\S]*?repeat\(7,/);
  assert.match(css, /\.sws-calendar-day-panel\s*\{[\s\S]*?max-height:\s*none[\s\S]*?overflow:\s*visible/);
});

test("月历只有一套容器驱动几何并让 weekday、周号、日期和周末带同轴", () => {
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  assert.doesNotMatch(renderer, /createSplitHandle\(layout/);
  assert.match(renderer, /is-inspector-pinned/);
  assert.match(renderer, /calendarDayInspectorPinned/);
  assert.match(renderer, /querySelectorAll<HTMLElement>\("\.sws-calendar-hover-preview"\)[\s\S]*element\.remove\(\)/);
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const preview = css.match(/\.sws-calendar-hover-preview\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(preview, /--sws-calendar-preview-surface:\s*var\(--sws-surface-raised\)/);
  assert.match(preview, /background-color:\s*var\(--sws-calendar-preview-surface\)\s*!important/);
  assert.doesNotMatch(preview, /background[^;]*var\(--background-primary/);
  assert.match(preview, /opacity:\s*1/);
  assert.match(preview, /backdrop-filter:\s*none/);
  assert.doesNotMatch(preview, /rgba\(|background[^;]*transparent/);
  assert.doesNotMatch(css, /\.theme-dark \.sws-calendar-hover-preview\s*\{[^}]*--sws-calendar-preview-surface:\s*#/s);
  assert.equal((css.match(/^\.sws-calendar-month\s*\{/gm) ?? []).length, 1);
  assert.equal((css.match(/^\.sws-calendar-day\s*\{/gm) ?? []).length, 1);
  assert.equal((css.match(/^\.sws-calendar-day-status\s*\{/gm) ?? []).length, 1);
  assert.equal((css.match(/^\.sws-calendar-day-record\s*\{/gm) ?? []).length, 1);
  assert.match(css, /\.sws-calendar-month\s*\{[^}]*--sws-calendar-columns:\s*repeat\(7,\s*minmax\(0,\s*1fr\)\)[^}]*container-type:\s*inline-size[^}]*max-width:\s*none/s);
  assert.match(css, /\.sws-calendar-month\.has-week-numbers\s*\{[^}]*--sws-calendar-columns:\s*minmax\(18px,\s*0\.5fr\)\s*repeat\(7,\s*minmax\(0,\s*1fr\)\)/s);
  assert.match(css, /\.sws-calendar-month-grid-wrap\s*\{[^}]*grid-template-columns:\s*var\(--sws-calendar-columns\)[^}]*gap:\s*var\(--sws-calendar-grid-gap\)/s);
  assert.match(css, /\.sws-calendar-weekdays,[\s\S]*?\.sws-calendar-month-grid\s*\{[^}]*grid-template-columns:\s*var\(--sws-calendar-columns\)[^}]*gap:\s*var\(--sws-calendar-grid-gap\)/s);
  assert.match(css, /\.sws-calendar-weekend-band\s*\{[^}]*grid-column:\s*6\s*\/\s*span 2[^}]*grid-row:\s*1/s);
  assert.match(css, /\.sws-calendar-month\.has-week-numbers \.sws-calendar-weekend-band\s*\{[^}]*grid-column:\s*7\s*\/\s*span 2/s);
  assert.doesNotMatch(css, /\.sws-calendar-weekend-band\s*\{[^}]*left:\s*calc/s);
  assert.doesNotMatch(css, /repeat\(7,\s*minmax\((?:26|30|42)px/);
  const day = css.match(/^\.sws-calendar-day\s*\{([^}]*)\}/m)?.[1] ?? "";
  assert.match(day, /width:\s*100%/);
  assert.match(day, /aspect-ratio:\s*1 \/ 1/);
  assert.match(day, /overflow:\s*visible/);
  assert.doesNotMatch(day, /grid-template-|overflow:\s*hidden/);
  assert.match(css, /\.sws-calendar-day\.is-today \.sws-calendar-day-number\s*\{[^}]*width:\s*min\(58cqi,\s*2rem\)/s);
  assert.doesNotMatch(css, /clamp\(32px,\s*3\.6cqi|@container\s+sws-calendar-day[\s\S]*?display:\s*none/);
});

test("月历悬停预览使用 Smart WorkSpace 卡片层级与语义分区", () => {
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  assert.match(renderer, /sws-calendar-hover-preview-head/);
  assert.match(renderer, /sws-calendar-hover-preview-kicker/);
  assert.match(renderer, /sws-calendar-hover-preview-title/);
  assert.match(renderer, /sws-calendar-hover-list/);
  assert.match(renderer, /sws-calendar-hover-more/);
  assert.match(renderer, /attr:\s*\{\s*"aria-label":\s*todo\.title\s*\}/);
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const preview = css.match(/\.sws-calendar-hover-preview\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(preview, /border-inline-start:\s*3px\s+solid\s+var\(--smart-accent/);
  assert.match(preview, /border-radius:\s+var\(--sws-radius-md/);
  assert.match(css, /\.sws-calendar-hover-preview-head\s*\{[^}]*border-bottom:/s);
  assert.match(css, /\.sws-calendar-hover-task\s*\{[^}]*border-radius:\s+var\(--sws-radius-sm/s);
  assert.match(css, /\.sws-calendar-hover-task\s*\{[^}]*background:\s*var\(--sws-calendar-preview-row-surface\)/s);
});

test("月视图关键事件承担读取，悬停层放大关键事件而不再展示实录", () => {
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  const recordRenderer = renderer.slice(renderer.indexOf("function renderOverviewRecord"), renderer.indexOf("function patchOverviewRecord"));
  assert.doesNotMatch(recordRenderer, /aria-label/);
  assert.doesNotMatch(recordRenderer, /title:/);
  assert.match(recordRenderer, /keyEvents\.length <= 3 \? keyEvents\.length : keyEvents\.length === 4 && roomForFourth \? 4 : 3/);
  assert.match(recordRenderer, /keyEvents\.slice\(0, visibleCount\)\.forEach/);
  assert.match(renderer, /attachKeyEventsHoverPreview\(plugin, root, day, cell\.date, keyEvents/);
  assert.match(renderer, /activePerspective !== "outlook" && keyEventEligible && \(activePerspective === "review" \? reviewLayers\.has\("keyEvents"\) : plugin\.settings\.calendarMonthShowKeyEvents\)/);
  assert.match(renderer, /activePerspective === "review" \? cell\.date <= today : historical/);
  const hover = renderer.slice(renderer.indexOf("function attachKeyEventsHoverPreview"), renderer.indexOf("function dismissCalendarHoverSurfaces"));
  assert.doesNotMatch(hover, /if \(plugin\.calendarDayInspectorOpen\) return/);
  assert.doesNotMatch(hover, /plugin\.calendarDayInspectorOpen \|\| root\.closest/);
  assert.match(renderer, /dismissCalendarHoverSurfaces\(workspace\)/);
  assert.match(renderer, /sws-calendar-key-events-hover-preview/);
  assert.match(renderer, /sws-calendar-key-events-hover-list/);
  assert.doesNotMatch(renderer, /attachRecordHoverPreview/);
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /\.sws-calendar-key-events-hover-list\s*\{/);
  assert.match(css, /\.sws-calendar-key-events-hover-item\s*\{[^}]*background:\s*var\(--sws-calendar-preview-row-surface\)/s);
  const row = css.match(/\.sws-calendar-overview-key-event\s*\{([^}]*)\}/)?.[1] ?? "";
  const eventGrammar = css.match(/\.sws-calendar-overview-key-event,\s*\.sws-calendar-overview-event,\s*\.sws-calendar-overview-deadline\s*\{([^}]*)\}/)?.[1] ?? "";
  const title = css.match(/\.sws-calendar-overview-key-event-title\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.doesNotMatch(eventGrammar, /border-inline-start/);
  assert.match(eventGrammar, /background:\s*color-mix/);
  assert.doesNotMatch(row, /border-inline-start/);
  assert.match(css, /\.sws-calendar-overview-event::before,[\s\S]*?width:\s*2px;[\s\S]*?height:\s*12px/);
  assert.match(css, /\.sws-calendar-overview-event\.is-important\s*\{[^}]*background:\s*color-mix/s);
  assert.match(title, /font-size:\s*14\.5px/);
  assert.match(title, /text-overflow:\s*ellipsis/);
  assert.match(title, /white-space:\s*nowrap/);
  assert.match(css, /\.sws-calendar-overview-grid\s*\{[^}]*grid-auto-rows:\s*auto/s);
  assert.match(renderer, /calendarOverviewVisibleSchedule\(state\.ordered, visibleCapacity\)/);
});

test("Calendar uses one stable Stage and native week scroll, without month transition animation", () => {
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  const scroll = readFileSync(new URL("../src/render/calendar-week-scroll.ts", import.meta.url), "utf8");
  assert.match(renderer, /state.activeStage \?\? content.createDiv/);
  assert.match(renderer, /createCalendarWeekScroll/);
  assert.match(renderer, /controller.scrollToDate\(date\)/);
  assert.doesNotMatch(renderer, /previous\.animate\(|stage\.animate\(|duration:\s*345/);
  assert.match(scroll, /addEventListener\("scroll", schedule, \{ passive: true \}\)/);
  assert.doesNotMatch(scroll, /addEventListener\("wheel"|refreshCalendar|renderCalendarWorkspace/);
});

test("Calendar perspective changes reuse the live week controller instead of rebuilding the Stage", () => {
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  const scroll = readFileSync(new URL("../src/render/calendar-week-scroll.ts", import.meta.url), "utf8");
  const change = renderer.slice(renderer.indexOf("async function setCalendarPerspective"), renderer.indexOf("async function shiftCalendarPerspectivePeriod"));
  assert.doesNotMatch(change, /overviewCapacity\?\.disconnect\(\)|state\.overviewCapacity = undefined/);
  assert.match(change, /requestAnimationFrame\(apply\)/);
  assert.match(change, /overview\?\.setPerspective/);
  assert.doesNotMatch(change, /calendarDayInspectorOpen\s*=\s*false|calendarDayInspectorPinned\s*=\s*false/);
  assert.match(renderer, /setPerspective: \(next, date\) => \{[\s\S]*controller\.rerenderAtDate\(date, next === "review"\)/);
  assert.match(scroll, /rerenderAtDate: \(date, atBottom = false\) => \{[\s\S]*clearWeeks\(\);[\s\S]*paint\(\)/);
});

test("Today navigation changes date without dropping a pinned Inspector", () => {
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  const today = renderer.slice(renderer.indexOf("async function resetCalendarPerspectiveToToday"), renderer.indexOf("function showCalendarDisplayMenu"));
  assert.match(today, /plugin\.calendarSelectedDate = todayDateOnly\(\)/);
  assert.match(today, /if \(plugin\.calendarDayInspectorOpen\) await patchCalendarSelection/);
  assert.doesNotMatch(today, /calendarDayInspectorOpen\s*=\s*false|calendarDayInspectorPinned\s*=\s*false/);
});

test("Continuous week calendar exposes visual month ownership without hiding adjacent-month events", () => {
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const overview = renderer.slice(renderer.indexOf("function renderOverview"), renderer.indexOf("function suppressNativeTooltips"));
  assert.match(overview, /let activeMonth = calendarWeekMonth\(startOfDateOnlyWeek\(plugin\.calendarAnchorDate\)!\)/);
  assert.match(overview, /data-calendar-month/);
  assert.match(overview, /day\.toggleClass\("is-outside", outside\)/);
  assert.match(overview, /data-calendar-month-anchor/);
  assert.match(overview, /if \(month !== activeMonth\) patchVisibleMonthOwnership\(month\)/);
  assert.match(overview, /const cell: CalendarDayCell = \{ date, day: parts\.day, inMonth: true/);
  assert.match(styles, /\.sws-calendar-overview-day\.is-outside \.sws-calendar-overview-day-number/);
  assert.match(styles, /\.sws-calendar-overview-day\.is-outside\.is-selected \.sws-calendar-overview-day-head/);
  assert.match(styles, /\.sws-calendar-overview-day\.is-month-start/);
  assert.match(styles, /data-calendar-month-anchor/);
});

test("Calendar Inspector 顶层保留待办、实录、思论，待办默认看全部且要事优先", () => {
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const inspector = renderer.slice(renderer.indexOf("async function patchDayInspector"), renderer.indexOf("function renderCalendarToolbar"));
  assert.match(inspector, /text: "待办"[^\n]*data-inspector-items/);
  assert.match(inspector, /text: "实录"[^\n]*data-inspector-record/);
  assert.match(inspector, /text: "思论"[^\n]*data-inspector-reflection/);
  assert.match(inspector, /data-inspector-overflow/);
  assert.match(inspector, /calendarFilter === "all"/);
  assert.match(renderer, /const rank = agendaGroupRank\(left\) - agendaGroupRank\(right\)/);
  assert.match(main, /openCalendarMonthDetail[\s\S]*?calendarFilter = "all"/);
  assert.match(main, /selectCalendarDate[\s\S]*?calendarFilter = "all"/);
});

test("Calendar Inspector 关闭动效不改变 Board 几何", () => {
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const start = renderer.indexOf("async function patchDayInspector");
  const closeStart = renderer.indexOf("if (!plugin.calendarDayInspectorOpen)", start);
  const closeEnd = renderer.indexOf("dismissCalendarHoverSurfaces(workspace)", closeStart);
  const closePath = renderer.slice(closeStart, closeEnd);
  assert.doesNotMatch(closePath, /getBoundingClientRect\(\)/);
  assert.doesNotMatch(closePath, /style\.position\s*=\s*"absolute"/);
  const removeIndex = closePath.indexOf("closing.remove()");
  const releaseIndex = closePath.indexOf('content.removeClass("is-inspector-pinned")');
  assert.ok(removeIndex >= 0 && releaseIndex < removeIndex);
  assert.match(closePath, /window\.setTimeout\(finish, 145\)/);
  assert.match(closePath, /closing\.addClass\("is-closing"\)/);
  assert.match(css, /\.sws-calendar-day-inspector\.is-closing\s*\{[^}]*animation:\s*sws-inspector-soft-close 140ms/s);
  const inspectorSurface = css.match(/\.sws-calendar-day-inspector\s*\{([^}]*)\}/g)?.at(-1) ?? "";
  assert.doesNotMatch(inspectorSurface, /opacity:\s*1\s*!important/);
});

test("月历状态标记固定为右上角徽记，日记点留在底部信息层", () => {
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(renderer, /sws-calendar-day-number/);
  assert.match(renderer, /sws-calendar-day-status/);
  assert.match(renderer, /sws-calendar-day-record/);
  assert.match(renderer, /sws-calendar-overview-weekdays/);
  assert.match(renderer, /calendarMonthShowKeyEvents/);
  assert.match(renderer, /record\.createSpan\(\{ text: marker\.text, cls: "is-diary"/);
  assert.match(renderer, /renderDayTaskMarker\(status, marker\)/);
  assert.match(renderer, /is-past-complete/);
  assert.match(renderer, /is-past-incomplete/);
  assert.match(renderer, /createStatusSvg/);
  assert.match(styles, /\.sws-calendar-day-status\s*\{[\s\S]*?position:\s*absolute[\s\S]*?top:/s);
  assert.match(styles, /\.sws-calendar-day-number\s*\{[\s\S]*?position:\s*relative[\s\S]*?z-index:\s*2[\s\S]*?white-space:\s*nowrap/s);
  assert.match(styles, /\.sws-calendar-day-record\s*\{[\s\S]*?position:\s*absolute[\s\S]*?left:\s*50%[\s\S]*?transform:\s*translateX\(-50%\)/s);
  assert.match(styles, /\.sws-calendar-day-status \.is-past-complete polygon\s*\{[\s\S]*?fill:\s*currentColor/s);
  assert.match(styles, /\.sws-calendar-day-status \.is-past-incomplete \.sws-calendar-status-outline\s*\{[\s\S]*?stroke:\s*currentColor/s);
  assert.match(styles, /\.sws-calendar-day-status \.is-future-normal,[\s\S]*?\.sws-calendar-day-status \.is-future-important\s*\{[\s\S]*?border-radius:\s*0/s);
  assert.match(styles, /\.sws-calendar-day-status \.is-future-normal,[\s\S]*?background:\s*transparent/s);
  assert.match(styles, /\.sws-calendar-weekend-band\s*\{[\s\S]*?position:\s*relative[\s\S]*?pointer-events:\s*none/s);
  assert.match(styles, /\.sws-calendar-day-status\s*\{[^}]*width:\s*min\(18cqi,\s*0\.75rem\)/s);
  assert.match(styles, /\.sws-calendar-status-svg\s*\{[^}]*width:\s*100%[^}]*height:\s*100%/s);
  assert.doesNotMatch(styles, /\.sws-calendar-day-status\s*\{[^}]*width:\s*1\.22rem/s);
});

test("周末 surface 将设置映射为语义级别并为 Light / Dark 分别取主题色", () => {
  assert.equal(calendarWeekendSurfaceLevel(0), "off");
  assert.equal(calendarWeekendSurfaceLevel(10), "default");
  assert.equal(calendarWeekendSurfaceLevel(20), "strong");
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(renderer, /dayIndex >= 5|index >= 5/);
  assert.doesNotMatch(renderer, /--sws-calendar-weekend-emphasis/);
  assert.match(styles, /\.sws-calendar-month-layout\.has-weekend-off\s*\{[^}]*--sws-calendar-weekend-surface:\s*transparent/s);
  assert.match(styles, /\.theme-light \.sws-calendar-month-layout\.has-weekend-default\s*\{[^}]*var\(--text-normal\) 10%[^}]*var\(--background-primary\)/s);
  assert.match(styles, /\.theme-dark \.sws-calendar-month-layout\.has-weekend-default\s*\{[^}]*var\(--text-normal\) 8%[^}]*var\(--background-primary\)/s);
  assert.match(styles, /\.theme-light \.sws-calendar-month-layout\.has-weekend-strong\s*\{[^}]*var\(--text-normal\) 16%/s);
  assert.match(styles, /\.theme-dark \.sws-calendar-month-layout\.has-weekend-strong\s*\{[^}]*var\(--text-normal\) 13%/s);
  assert.doesNotMatch(styles, /has-weekend-(?:default|strong)[^{]*\{[^}]*background-secondary(?:-alt)?/s);
  const weekendRules = styles.match(/(?:\.theme-(?:light|dark) )?\.sws-calendar-month-layout\.has-weekend-(?:off|default|strong)\s*\{[^}]*\}/g) ?? [];
  assert.equal(weekendRules.some((rule) => /interactive-accent|#(?:fff(?:fff)?|000(?:000)?)/i.test(rule)), false);
  assert.ok(styles.indexOf(".sws-calendar-weekend-band") < styles.indexOf(".sws-calendar-day.is-selected"));
});

test("一级导航顺序固定为 Today、Calendar、Week 再进入项目层", () => {
  const header = readFileSync(new URL("../src/render/header.ts", import.meta.url), "utf8");
  const start = header.indexOf("export const PRIMARY_NAV_ITEMS");
  const nav = header.slice(start, header.indexOf("] as const", start));
  const order = [
    'id: "dispatch", label: "今日"',
    'id: "calendar", label: "日历"',
    'id: "week", label: "本周"',
    'id: "projects", label: "项目"',
    'id: "review", label: "审议"',
    'id: "statistics", label: "统计"',
    'id: "journey", label: "成就"'
  ];
  order.slice(1).forEach((entry, index) => assert.ok(nav.indexOf(order[index]!) < nav.indexOf(entry)));
  assert.doesNotMatch(nav, /id: "collection"/);
  assert.doesNotMatch(nav, /id: "dossiers", label: "案卷"/);
  const workspace = readFileSync(new URL("../src/render/workspace.ts", import.meta.url), "utf8");
  const dispatch = workspace.slice(workspace.indexOf("export function renderDispatchConsole"), workspace.indexOf("export function renderDispatchModule"));
  assert.doesNotMatch(dispatch, /renderDispatchModule\([^\n]+"project-progress"/);
  assert.doesNotMatch(dispatch, /"due-decisions"/);
});

test("日历设置默认值为月视图、关闭周号、不展示重复例行并使用 Markdown 待办箱", () => {
  const settings = cloneDefaultSettings();
  assert.equal(settings.calendarDefaultView, "month");
  assert.equal(settings.calendarShowIsoWeek, false);
  assert.equal(settings.calendarShowRoutinePreview, false);
  assert.equal(settings.calendarInboxPath, "Smart WorkSpace/待办箱.md");
  assert.equal(settings.calendarWeekendEmphasis, 10);
  assert.equal(settings.calendarMonthShowKeyEvents, true);
  const model = readFileSync(new URL("../src/settings/model.ts", import.meta.url), "utf8");
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const tab = readFileSync(new URL("../src/settings/tab.ts", import.meta.url), "utf8");
  const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
  assert.match(model, /SETTINGS_SCHEMA_VERSION = 44/);
  assert.match(model, /calendarWeekendEmphasis: 10/);
  assert.match(model, /normalizeCalendarWeekendEmphasis/);
  assert.match(model, /migrated\.calendarWeekendEmphasis/);
  assert.match(model, /calendarMonthRecordPreviewLines/);
  assert.match(main, /normalizeCalendarWeekendEmphasis\(settings\.calendarWeekendEmphasis\)/);
  assert.match(main, /normalizeCalendarMonthRecordPreviewLines\(settings\.calendarMonthRecordPreviewLines\)/);
  assert.match(tab, /周末背景强度/);
  assert.doesNotMatch(tab, /月视图实录预览行数/);
  assert.match(tab, /calendarWeekendEmphasis/);
  assert.doesNotMatch(tab, /显示未来例行任务预览/);
  assert.match(renderer, /sws-calendar-overview-weekdays/);
  assert.match(renderer, /calendarMonthShowKeyEvents/);
  assert.doesNotMatch(tab, /日历默认视图/);
});
