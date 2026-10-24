import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const css = read("../styles.css");

test("styles keep top-level theme token blocks structurally valid", () => {
  const tokenPrelude = css.slice(0, css.indexOf(".smart-homepage-root .smart-workspace-content"));
  assert.equal((tokenPrelude.match(/\.theme-light :is\(/g) ?? []).length, 1);
  assert.equal((tokenPrelude.match(/\.theme-dark :is\(/g) ?? []).length, 1);
  assert.doesNotMatch(tokenPrelude, /\.theme-dark :is\([^}]+\{\s*\.theme-light :is\(/s);
});

test("Workbench uses a calm surface ladder and active Rail foreground", () => {
  assert.match(css, /--sws-canvas:/);
  assert.match(css, /--sws-surface-raised:/);
  assert.match(css, /--sws-surface-selected:/);
  assert.match(css, /\.theme-light :is\(\.smart-homepage-root, \.smart-workspace-modal, \.smart-homepage-settings, \.sws-focus-source-popover, \.sws-statistics-tooltip\) \{[\s\S]*?--sws-canvas: var\(--sws-light-canvas-user, #eef0ef\);[\s\S]*?--sws-surface: var\(--sws-light-surface-user, #f7f7f4\);[\s\S]*?--sws-surface-secondary: var\(--sws-light-secondary-user, #e7e9e8\);[\s\S]*?--sws-surface-raised: var\(--sws-surface-solid\);/);
  assert.match(css, /\.theme-dark :is\(\.smart-homepage-root, \.smart-workspace-modal, \.smart-homepage-settings, \.sws-focus-source-popover, \.sws-statistics-tooltip\)/);
  assert.match(css, /\.smart-homepage-root \{[\s\S]*?background: var\(--sws-canvas\)/);
  assert.match(css, /\.sws-workspace-rail \.sws-rail-navigation > button\.sws-primary-nav-item:is\(\.is-active, \[aria-current="page"\]\) \{[^}]*color: var\(--text-normal\)/);
  assert.match(css, /\.sws-workspace-rail \.sws-rail-navigation > button\.sws-primary-nav-item:is\(\.is-active, \[aria-current="page"\]\) \.sws-primary-nav-icon \{[^}]*opacity: 1/);
  assert.doesNotMatch(css, /\.theme-dark \.sws-calendar-day-inspector \{ --sws-inspector-solid-surface: #202124/);
  const model = read("../src/settings/model.ts");
  const settings = read("../src/settings/tab.ts");
  const homepage = read("../src/render/homepage.ts");
  assert.match(model, /DEFAULT_LIGHT_SURFACE_COLORS:[\s\S]*canvas: "#eef0ef"[\s\S]*surface: "#f7f7f4"[\s\S]*secondary: "#e7e9e8"/);
  assert.match(settings, /"浅色界面底色"[\s\S]*addLightSurfaceColors/);
  assert.match(homepage, /--sws-light-canvas-user[\s\S]*lightSurfaceColors\.canvas/);
  assert.match(homepage, /--sws-light-surface-user[\s\S]*lightSurfaceColors\.surface/);
  assert.match(homepage, /--sws-light-secondary-user[\s\S]*lightSurfaceColors\.secondary/);
});

test("Calendar thought cards honor the persisted default expansion mode", () => {
  const model = read("../src/settings/model.ts");
  const settings = read("../src/settings/tab.ts");
  const renderer = read("../src/render/calendar.ts");
  assert.match(model, /calendarThoughtDefaultExpansion: "collapsed"/);
  assert.match(settings, /"思论默认展开"[\s\S]*collapsed: "默认收起"[\s\S]*first: "展开首则"[\s\S]*all: "全部展开"/);
  assert.match(renderer, /thoughtExpansion === "all" \|\| \(thoughtExpansion === "first" && thoughtIndex === 0\)/);
});

test("Inspector Todo is a readable action row without a reorder owner", () => {
  const renderer = read("../src/render/calendar.ts");
  const agenda = renderer.slice(renderer.indexOf("function renderCalendarAgenda"), renderer.indexOf("function compareAgendaTodos"));
  assert.doesNotMatch(agenda, /attachCalendarLiveReorder|canonicalTodos/);
  assert.match(agenda, /"agenda-expanded"\)\);/);
  assert.match(renderer, /if \(!inspectorPresentation\) attachCalendarReorderTarget/);
  assert.match(renderer, /if \(!inspectorPresentation && order > 0\)/);
  assert.match(renderer, /if \(!inspectorPresentation\) trackExpanded\(lead\.createSpan\(\{ text: calendarSourceLabel/);
  assert.match(css, /\.sws-calendar-day-inspector \.sws-calendar-todo\.is-inspector \{[^}]*min-height: 48px/);
  assert.match(css, /\.sws-calendar-day-inspector \.sws-calendar-todo\.is-inspector \.sws-calendar-todo-text \{ font-size: 15px/);
  assert.doesNotMatch(css, /\.sws-calendar-day-inspector \.sws-calendar-todo\.is-inspector\.is-important::before/);
  assert.match(css, /\.sws-calendar-day-inspector \.sws-calendar-todo\.is-inspector\.is-important \{[^}]*--sws-calendar-color-important/);
  assert.match(css, /\.sws-calendar-detail-deadline \{[^}]*min-height: 42px;[^}]*border-inline-start: 2px[^}]*font-size: 14\.5px/s);
  assert.match(css, /\.sws-calendar-project-deadlines \{[^}]*display: grid;[^}]*gap: 5px/s);
});

test("Week keeps its two practical cards without building the mainline hero", () => {
  const renderer = read("../src/render/calendar.ts");
  assert.doesNotMatch(renderer, /text: "本周主线"/);
  assert.doesNotMatch(renderer, /sws-weekly-hero-icon/);
  assert.match(renderer, /text: "本周节点"/);
  assert.match(renderer, /text: "本周一句话"/);
  assert.match(css, /\.sws-week-workbench-main \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
});
test("Statistics reports keep readable type while narrow layouts shed columns and ticks", () => {
  const statistics = read("../src/render/statistics.ts");
  assert.match(css, /--sws-report-body-size: 15px;/);
  assert.match(css, /--sws-report-heading-size: 18px;/);
  assert.match(css, /--sws-report-meta-size: 13\.5px;/);
  assert.doesNotMatch(statistics, /sws-execution-records/);
  assert.match(css, /\.sws-focus-investment \.sws-focus-overview \.sws-focus-headline > strong \{ font: 500 28px/);
  assert.match(css, /\.sws-focus-investment\.sws-focus-module-grid \{[^}]*border: 1px solid var\(--sws-border-soft\)[^}]*background: var\(--sws-surface\)/);
  assert.match(css, /@container smart-homepage-page \(max-width: 980px\) \{\s*\.sws-focus-investment\.sws-focus-module-grid \{ grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /@container smart-homepage-page \(max-width: 700px\) \{[\s\S]*?\.sws-execution-report \.sws-statistics-trend-x-label\.is-secondary \{ display: none;/);
  assert.match(css, /@container smart-homepage-page \(max-width: 480px\) \{[\s\S]*?\.sws-execution-report \.sws-statistics-trend-x-label\.is-intermediate \{ display: none;/);
  assert.match(statistics, /label\.classList\.add\("is-intermediate"\)/);
  assert.match(statistics, /label\.classList\.add\("is-secondary"\)/);
});

test("Calendar strips and read-only history use the new scan scale", () => {
  const event = css.match(/\.sws-calendar-overview-key-event,\s*\.sws-calendar-overview-event,\s*\.sws-calendar-overview-deadline\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(event, /height: 1\.55rem/);
  assert.match(event, /font-size: 14\.5px/);
  assert.match(css, /\.sws-calendar-overview-events \{[^}]*grid-auto-rows: 1\.55rem/);
  assert.match(css, /\.sws-calendar-history-title \{[^}]*font-size: 15px/);
  assert.match(css, /\.sws-calendar-history-meta \{[^}]*font-size: 12px/);
  assert.match(css, /\.sws-calendar-inspector-section-kicker \{[^}]*font-size: 16px/);
});
