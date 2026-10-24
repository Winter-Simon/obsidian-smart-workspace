import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { routeLoaderPlan } from "../src/data/route-loader-plan.ts";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("0.19.4 key-event hover has one owned preview and does not globally remove accessible names", () => {
  const calendar = source("../src/render/calendar.ts");
  const record = calendar.slice(calendar.indexOf("function renderOverviewRecord"), calendar.indexOf("function patchOverviewRecord"));
  assert.doesNotMatch(record, /aria-label/);
  assert.match(calendar, /attachKeyEventsHoverPreview\(plugin, root, day, cell\.date, keyEvents/);
  assert.match(record, /const visibleCount = keyEvents\.length <= 3/);
  assert.match(record, /keyEvents\.slice\(0, visibleCount\)\.forEach/);
  const hover = calendar.slice(calendar.indexOf("function attachKeyEventsHoverPreview"), calendar.indexOf("function dismissCalendarHoverSurfaces"));
  assert.doesNotMatch(hover, /if \(plugin\.calendarDayInspectorOpen\) return/);
  assert.match(calendar, /function suppressNativeTooltips[\s\S]*\[title\]/);
  assert.doesNotMatch(calendar, /querySelectorAll\("\[aria-label\]"\)/);
});

test("0.19.4 Statistics keeps the persistent shell while slicing data by active tab/range", () => {
  const homepage = source("../src/render/homepage.ts");
  const cache = source("../src/data/statistics-cache.ts");
  const renderer = source("../src/render/statistics.ts");
  assert.doesNotMatch(homepage, /mountPrimaryRouteShell/);
  assert.match(homepage, /const staging = document\.createElement\("div"\)[\s\S]*shell\.replaceChildren/);
  assert.match(homepage, /plugin\.ensureStatisticsData\(\)/);
  assert.doesNotMatch(homepage, /async function loadStatisticsData/);
  assert.match(cache, /"trend:30" \| "trend:90"/);
  assert.match(cache, /if \(warm30\?\.value && !warm30\.dirty\)[\s\S]*loadDiaryOverviewWindow\(app, settings, 120/);
  assert.match(cache, /if \(tab === "habits"\)/);
  assert.match(renderer, /renderStatisticsLoading/);
  assert.match(renderer, /plugin\.setStatisticsTab\(id\)/);
});

test("0.19.4 Journey route uses cache-aware dispatch and a shared achievement workspace promise", () => {
  const main = source("../src/main.ts");
  const homepage = source("../src/render/homepage.ts");
  assert.equal(routeLoaderPlan("journey").dispatch, false);
  assert.match(main, /private achievementWorkspacePromise: Promise<AchievementWorkspace> \| null/);
  assert.match(main, /async ensureAchievementWorkspace[\s\S]*if \(!this\.achievementWorkspacePromise\)/);
  assert.match(main, /syncAchievementUnlocks[\s\S]*this\.ensureAchievementWorkspace\(dispatch\)/);
  assert.match(homepage, /if \(plan\.achievement\)[\s\S]*plugin\.achievementCacheStatus\(\)[\s\S]*plugin\.needsJourneyDispatch\(\)/);
  assert.match(homepage, /plugin\.primeAchievementWorkspace\(dispatch\)/);
});

test("0.19.4 route instrumentation records shell visibility separately from fresh content", () => {
  const instrumentation = source("../src/data/render-instrumentation.ts");
  const main = source("../src/main.ts");
  assert.match(instrumentation, /inputToShellVisibleMs/);
  assert.match(instrumentation, /cacheStatus: "hit" \| "stale" \| "miss"/);
  assert.match(instrumentation, /markPrimaryRouteShellVisible/);
  assert.match(main, /markWorkspaceCachesDirty\(dirty\.domains\)/);
  assert.match(main, /markPrimaryRouteFresh/);
});
