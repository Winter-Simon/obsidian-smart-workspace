import test from "node:test";
import assert from "node:assert/strict";
import { addDateOnlyDays, compareDateOnly, daysBetween, endOfDateOnlyWeek, parseDate, parseDateOnly, startOfDateOnlyWeek } from "../src/utils/date";
import { locateTodoTask, parseTodayTodosCore } from "../src/data/todo-parse";
import { exactStatusMatch, normalizeProjectStatus } from "../src/data/status";

test("DateOnly 按日历日期计算，不受夏令时小时差影响", () => {
  assert.equal(daysBetween(parseDate("2026-03-08")!, parseDate("2026-03-09")!), 1);
  assert.equal(compareDateOnly("2026-08-23", "2026-08-22"), 1);
});

test("DateOnly validates dates and computes natural weeks without local timezone parsing", () => {
  assert.deepEqual(parseDateOnly("2026-03-08"), { year: 2026, month: 3, day: 8 });
  assert.equal(parseDateOnly("2026-02-30"), null);
  assert.equal(addDateOnlyDays("2026-03-08", 1), "2026-03-09");
  assert.equal(addDateOnlyDays("2026-11-01", 1), "2026-11-02");
  assert.equal(startOfDateOnlyWeek("2026-08-23"), "2026-08-17");
  assert.equal(endOfDateOnlyWeek("2026-08-23"), "2026-08-23");
});

test("Todo marker 优先于变化后的行号和文字", () => {
  const file = { path: "日记/2026-08-23.md", basename: "2026-08-23" };
  const todos = parseTodayTodosCore("# 待办\n- [ ] 新文字 <!-- sws-todo:TODO-1 -->\n", "# 待办", file);
  assert.equal(locateTodoTask(todos, { id: "TODO-1", taskText: "旧文字", depth: 0, lineHint: 20 })?.text, "新文字");
});

test("无法消除重复 Todo 歧义时安全失败", () => {
  const file = { path: "日记/2026-08-23.md", basename: "2026-08-23" };
  const todos = parseTodayTodosCore("# 待办\n- [ ] 同名\n- [ ] 同名\n", "# 待办", file);
  assert.equal(locateTodoTask(todos, { taskText: "同名", depth: 0 }) , null);
});

test("状态解析不把未完成误判为完成", () => {
  assert.equal(normalizeProjectStatus("未完成", false), "未知");
  assert.equal(normalizeProjectStatus("已完成", false), "已完成");
});

test("审查状态不使用 substring 猜测", () => {
  const values = new Set(["需要修改"]);
  assert.equal(exactStatusMatch("需要修改", values), true);
  assert.equal(exactStatusMatch("无需修改", values), false);
});
