import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  calendarOverviewScheduleOrder,
  calendarOverviewVisibleSchedule,
  calendarRecordPreview
} from "../src/data/calendar.ts";

const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
const settingsModel = readFileSync(new URL("../src/settings/model.ts", import.meta.url), "utf8");
const settingsTab = readFileSync(new URL("../src/settings/tab.ts", import.meta.url), "utf8");

test("0.19.3 record preview extracts numbered headings and readable Markdown without comments", () => {
  const content = [
    "# 1 实录",
    "",
    "<!-- sws:machine:ignored -->",
    "今天完成了 **报告**，参考 [资料](https://example.com)。",
    "",
    "> 第二段来自 [[项目/甲|甲项目]]，并保留 `关键结论`。",
    "",
    "## 1.1 细节",
    "- 收尾并提交",
    "",
    "# 2 浮记",
    "不应进入预览"
  ].join("\n");
  assert.equal(
    calendarRecordPreview(content, ["# 1 实录"]),
    "今天完成了 报告，参考 资料。 第二段来自 甲项目，并保留 关键结论。 细节 收尾并提交"
  );
});

test("0.19.3 record preview accepts unnumbered/multilevel headings and empty records", () => {
  assert.equal(calendarRecordPreview("# 实录\n\n正文\n## 后续\n更多", ["# 1 实录"]), "正文 后续 更多");
  assert.equal(calendarRecordPreview("# 1 实录\n\n<!-- only machine -->", ["# 1 实录"]), "");
  assert.equal(calendarRecordPreview("# 其他\n\n正文", ["# 1 实录"]), "");
});

test("0.19.3 Month schedule uses one stable capacity stream with deadline priority", () => {
  const items = [
    { kind: "todo" as const, todo: { source: "ordinary" as const, important: false, completed: false }, id: "ordinary" },
    { kind: "todo" as const, todo: { source: "daily-template" as const, important: false, completed: false }, id: "daily" },
    { kind: "todo" as const, todo: { source: "project" as const, important: false, completed: false }, id: "project" },
    { kind: "deadline" as const, id: "deadline" },
    { kind: "todo" as const, todo: { source: "ordinary" as const, important: true, completed: false }, id: "important" },
    { kind: "todo" as const, todo: { source: "ordinary" as const, important: true, completed: true }, id: "completed" }
  ];
  const ordered = calendarOverviewScheduleOrder(items);
  assert.deepEqual(ordered.map((item) => item.id), ["important", "deadline", "project", "daily", "ordinary", "completed"]);
  const result = calendarOverviewVisibleSchedule(ordered, 4);
  assert.deepEqual(result.visible.map((item) => item.id), ["important", "deadline", "project", "daily"]);
  assert.deepEqual(result.hidden.map((item) => item.id), ["ordinary", "completed"]);
  const manyDeadlines = calendarOverviewVisibleSchedule([
    { kind: "deadline" as const, id: "d1" },
    { kind: "deadline" as const, id: "d2" },
    { kind: "todo" as const, todo: { source: "ordinary" as const, important: false, completed: false }, id: "t1" }
  ], 1);
  assert.equal(manyDeadlines.hidden.length, 2);
});

test("0.19.3 renderer keeps cached content, unified deadline stream, legal interaction, and local past patch", () => {
  const overview = renderer.slice(renderer.indexOf("function renderOverview"), renderer.indexOf("function overviewEventOrder"));
  assert.match(overview, /entries: CalendarDiaryEntries/);
  assert.match(overview, /entry\?\.content/);
  assert.match(overview, /calendarOverviewScheduleOrder\(/);
  assert.match(overview, /calendarOverviewVisibleSchedule\(/);
  assert.doesNotMatch(overview, /loadDiaryOverviewDate\(/);
  assert.doesNotMatch(overview, /deadlineArea/);
  assert.doesNotMatch(overview, /title\s*:/);
  assert.match(overview, /role: "button"/);
  assert.match(overview, /tabindex: "0"/);
  assert.match(overview, /sws-calendar-overview-more/);
  assert.match(renderer, /event\.stopPropagation\(\);[\s\S]{0,120}openDossier\("项目"/);
  assert.match(renderer, /patchOverviewRecord\(state, false\)/);
  const toggle = main.slice(main.indexOf("async setCalendarMonthPastEvents"), main.indexOf("async setCalendarMonthCompletedPastEvents"));
  assert.match(toggle, /patchCalendarMonthPastEvents/);
  assert.doesNotMatch(toggle, /loadProjects|loadDiaryOverviewDate|refreshCalendarView\(\)/);
});

test("0.19.3 Month Overview renderers stay free of native title tooltips", () => {
  const overview = renderer.slice(renderer.indexOf("function renderOverview"), renderer.indexOf("function overviewEventOrder"));
  const eventStrip = renderer.slice(renderer.indexOf("function renderCalendarEventStrip"), renderer.indexOf("async function renderWeek"));
  const dayMarkers = renderer.slice(renderer.indexOf("function renderDayCellContent"), renderer.indexOf("function createStatusSvg"));
  const deadline = renderer.slice(renderer.indexOf("function renderProjectDeadlineMarker"), renderer.indexOf("function showProjectDeadlineMenu"));
  const nativeTitle = /(?:attr\s*:\s*\{[^}]*[\"']title[\"']\s*:|setAttr\(\s*[\"']title[\"'])/s;
  assert.doesNotMatch(overview, nativeTitle);
  assert.doesNotMatch(dayMarkers, nativeTitle);
  assert.match(overview, /aria-label/);
  assert.match(eventStrip, /aria-label/);
  assert.match(eventStrip, /suppressNativeTooltip = false/);
  assert.match(eventStrip, /if \(!suppressNativeTooltip\) node\.setAttr\([\"']title[\"']/);
  assert.match(dayMarkers, /aria-label/);
  assert.match(deadline, /aria-label/);
  assert.match(deadline, /suppressNativeTooltip = false/);
  assert.match(deadline, /if \(!suppressNativeTooltip\) button\.setAttr\([\"']title[\"']/);
  assert.match(overview, /renderCalendarEventStrip\([^\n]+false, true\)/);
  assert.match(overview, /renderProjectDeadlineStrip\([^\n]+false, true\)/);
  assert.match(overview, /suppressNativeTooltips\(root\)/);
  assert.match(overview, /function suppressNativeTooltips\(root: HTMLElement\): NativeTooltipGuard/);
  assert.match(renderer, /root\.querySelectorAll\("\[title\]"\)\.forEach\(clearTitle\)/);
  assert.match(renderer, /hasAttribute\("title"\)[\s\S]*removeAttribute\("title"\)/);
  assert.match(renderer, /new MutationObserver/);
  assert.match(renderer, /root\.addEventListener\("pointerover"/);
  assert.doesNotMatch(renderer, /await renderMonth\(/);
  assert.match(renderer, /tooltipGuard\.disconnect\(\)/);
});

test("Month deadline and key-event rows share compact scan geometry", () => {
  const eventRule = styles.match(/\.sws-calendar-overview-key-event,\s*\.sws-calendar-overview-event,\s*\.sws-calendar-overview-deadline\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(eventRule, /font-size:\s*14\.5px/);
  assert.match(eventRule, /text-overflow:\s*ellipsis/);
  assert.match(eventRule, /background:\s*color-mix/);
  assert.match(styles, /\.sws-calendar-overview-more\s*\{[^}]*background:\s*transparent/);
  const keyTitle = styles.match(/\.sws-calendar-overview-key-event-title\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(keyTitle, /white-space:\s*nowrap/);
  assert.match(keyTitle, /text-overflow:\s*ellipsis/);
  assert.match(styles, /\.sws-calendar-overview-day\.is-past-events-hidden \.sws-calendar-overview-events\s*\{\s*display:\s*none/);
  const base = styles.match(/\.sws-calendar-project-deadline\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(base, /font-size:\s*\.78em/);
});

test("0.19.3 legacy record preview line setting remains migratable but is no longer exposed or used by Month", () => {
  assert.match(settingsModel, /SETTINGS_SCHEMA_VERSION = 44/);
  assert.match(settingsModel, /calendarMonthRecordPreviewLines: 2/);
  assert.match(settingsModel, /normalizeCalendarMonthRecordPreviewLines/);
  assert.match(settingsModel, /if \(version < 24\)/);
  assert.doesNotMatch(settingsTab, /月视图实录预览行数/);
  assert.doesNotMatch(renderer, /--sws-calendar-record-preview-lines/);
  assert.match(renderer, /attachKeyEventsHoverPreview/);
});
