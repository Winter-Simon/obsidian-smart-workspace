import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { cloneDefaultSettings, migrateSettingsData, SETTINGS_SCHEMA_VERSION } from "../src/settings/model.ts";
import { FOCUSED_FLASHNOTE_CAPTURE_SCRIPT } from "../src/actions/focused-flashnote-capture.ts";

const renderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
const homepage = readFileSync(new URL("../src/render/homepage.ts", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("0.19.7 calendar retains Month settings while retiring Week modes", () => {
  assert.ok(SETTINGS_SCHEMA_VERSION >= 33);
  assert.doesNotMatch(renderer, /calendarView === "overview"/);
  assert.match(main, /calendarMonthShowPastEvents/);
  assert.doesNotMatch(renderer, /calendarWeekPastMode|\["schedule", "日程"\]/);
  assert.match(renderer, /calendarWeekDates\(plugin\.calendarAnchorDate\)/);
  const migrated = migrateSettingsData({ schemaVersion: 20, calendarDefaultView: "overview", calendarHidePastTaskMarkers: false });
  assert.equal(migrated.calendarDefaultView, "month");
  assert.equal(migrated.calendarMonthShowPastEvents, true);
  assert.equal(migrated.calendarWeekPastMode, "schedule");
});

test("week layout is a seven-day execution workspace without record loading", () => {
  const week = renderer.slice(renderer.indexOf("async function renderWeek"), renderer.indexOf("async function renderList"));
  assert.doesNotMatch(week, /sws-weekly-rhythm|七日节奏/);
  assert.match(week, /sws-weekly-nodes/);
  assert.doesNotMatch(week, /loadDiaryOverviewDate|data-week-days|calendarWeekPastMode/);
  assert.match(styles, /\.sws-week-workbench-side/);
  assert.doesNotMatch(styles, /data-week-days="14"/);
});

test("0.18.0 quick capture identity and submit contracts are canonical", () => {
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /M 2,1 L 10,1 L 14,5 L 14,13/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /个人工作区/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /SMART_CAPTURE_IMAGE_BASE64/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /SMART_CAPTURE_FALLBACK_IMAGE_BASE64/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /SMART_CAPTURE_ORGANIZATION_BASE64/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /primaryTemplate/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /CornerRadiusProperty/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /targetPlaceholders/);
  assert.match(main, /await this\.addFlashnote\(value[\s\S]*?showSuccess/);
});

test("0.18.0 presentation toggle uses a dedicated transition option", () => {
  assert.match(homepage, /calendarPresentationTransition\?: boolean/);
  assert.match(homepage, /transitionFrom/);
  assert.match(homepage, /todoRefreshMotionAxis\(options, "xy"\)/);
  assert.match(main, /calendarDayInspectorOpen = presentation === "agenda"/);
  assert.doesNotMatch(styles, /\.sws-calendar-workspace\.is-calendar-overview,\s*\n\.sws-calendar-workspace\.is-calendar-agenda/);
});

test("0.18.0 default quick capture identity settings are safe", () => {
  const settings = cloneDefaultSettings();
  assert.equal(settings.quickCaptureIdentityMode, "default");
  assert.equal(settings.quickCaptureIdentityImagePath, "");
  assert.equal(settings.quickCaptureOrganizationLabel, "个人工作区");
});
