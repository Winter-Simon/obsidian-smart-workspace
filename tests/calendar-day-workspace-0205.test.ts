import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const calendar = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("Inspector reads full diary record and thought content in place", () => {
  assert.match(calendar, /const recordText = day\.recordRaw\.trim\(\)/);
  assert.match(calendar, /text: recordText \|\| "尚无实录"/);
  assert.match(calendar, /thought\.content\.join\("\\n"\)/);
  assert.match(calendar, /text: "思论", cls: "sws-calendar-inspector-section-kicker"/);
  assert.doesNotMatch(calendar, /sws-calendar-thought-links/);
  assert.match(calendar, /dataset\.thoughtIndex = String\(thoughtIndex\)/);
  assert.doesNotMatch(calendar, /text: "展开全文"/);
  assert.doesNotMatch(calendar, /text: "编辑实录"/);
  assert.doesNotMatch(calendar, /plugin\.updateWeekDiarySection\(day\.file!, "record"/);
  assert.doesNotMatch(calendar, /text: "查看 \/ 编辑"/);
  assert.doesNotMatch(css.match(/\.sws-calendar-inspector-record \{[^}]*\}/)?.[0] ?? "", /line-clamp/);
  assert.match(css, /\.sws-calendar-day-inspector \.sws-calendar-filter-button\s*\{[^}]*border:\s*0[^}]*background:\s*transparent/);
  assert.match(css, /\.sws-calendar-day-inspector \.sws-calendar-history-correction\s*\{[^}]*border:\s*0[^}]*background:\s*transparent/);
  assert.match(calendar, /body\.setAttribute\("inert", ""\)/);
  assert.match(calendar, /if \(!body\.childElementCount\) body\.createDiv\(\{ text: "加载中…"/);
  assert.doesNotMatch(calendar, /body\.replaceChildren\(\);\s*body\.createDiv\(\{ text: "加载中…"/);
  assert.match(calendar, /const preserveInnerScroll = previousSection === section/);
  assert.match(calendar, /body\.scrollTop = preserveInnerScroll \? previousInnerScrollTop : 0/);
  assert.match(calendar, /sws-calendar-inspector-record-card/);
  assert.match(calendar, /sws-calendar-inspector-thought-summary/);
  assert.match(css, /\.sws-calendar-inspector-record-card\s*\{[^}]*border:[^}]*border-radius:/s);
  assert.match(css, /\.sws-calendar-inspector-thought\s*\{[^}]*border:[^}]*border-radius:/s);
  assert.match(css, /\.sws-calendar-inspector-body\s*\{[^}]*overflow-y:\s*auto[^}]*scrollbar-gutter:\s*stable[^}]*overscroll-behavior:\s*contain/);
  assert.match(css, /\.sws-calendar-day-inspector\s*\{[^}]*max-height:\s*min\(740px, calc\(100vh - 1rem\)\)[^}]*overflow:\s*hidden/);
  assert.match(css, /workspace-leaf-content\[data-type="smart-workspace-view"\][\s\S]*?scrollbar-gutter:\s*stable/);
});

test("past Inspector agenda stays visually read-only while unfinished rows expose recovery by context menu", () => {
  assert.doesNotMatch(calendar, /revealedPastAgendaDate\?: string/);
  assert.doesNotMatch(calendar, /显示待办|隐藏待办/);
  assert.match(calendar, /const historyReadOnly = agendaMode && date < todayDateOnly\(\)/);
  assert.match(calendar, /const effectiveSourceLocked = sourceLocked \|\| historyReadOnly/);
  assert.match(calendar, /renderCalendarHistoryActions\(plugin, panel, visible, date\)/);
  assert.match(calendar, /row\.addEventListener\("contextmenu"/);
  assert.match(calendar, /text: todo\.text, cls: "sws-calendar-history-title"/);
  assert.match(calendar, /sws-calendar-history-meta/);
  assert.match(css, /\.sws-calendar-history-list\s*\{[^}]*display:\s*grid/s);
  assert.match(css, /\.sws-calendar-history-item\s*\{[^}]*border-radius:/s);
  assert.doesNotMatch(css, /\.sws-calendar-past-events-toggle\s*\{/);
});

test("Calendar removes repeated daily maintenance while Month overflow keeps actionable Todo paths", () => {
  assert.doesNotMatch(calendar, /sws-calendar-routine-preview|例行 · \$\{preview\.length\}/);
  assert.match(calendar, /readTodosForDate\(plugin\.app, plugin\.settings, date\)\)\.filter\(calendarTodoVisibleInCalendar\)/);
  assert.match(calendar, /type: "checkbox", attr: \{ "aria-label": `完成 \$\{item\.todo\.text\}`/);
  assert.match(calendar, /readTodosForDate\(plugin\.app, plugin\.settings, date\)/);
  assert.match(calendar, /plugin\.setCalendarTodoCompleted\(canonical, checkbox\.checked\)/);
});
