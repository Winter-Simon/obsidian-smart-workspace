import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { quickCaptureBundledIdentityPath, FOCUSED_FLASHNOTE_CAPTURE_SCRIPT } from "../src/actions/focused-flashnote-capture.ts";
import { calculateStreakStatus, getStreakDayState } from "../src/feedback/streak.ts";
import { REQUIRED_RELEASE_ASSETS } from "../scripts/release-utils.mjs";

const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const todoRenderer = readFileSync(new URL("../src/render/modules/todos.ts", import.meta.url), "utf8");
const calendarRenderer = readFileSync(new URL("../src/render/calendar.ts", import.meta.url), "utf8");
const bundledAsset = readFileSync(new URL("../assets/obsidian.png", import.meta.url));

test("v0.18.6 Today top-level Todo rows share one stable sequence/checkbox/title/meta/actions track", () => {
  const contract = styles.slice(styles.indexOf("/* v0.18.6: every Today top-level Todo"));
  assert.match(contract, /grid-template-columns:\s*1\.7rem\s+1\.35rem\s+minmax\(0,\s*1fr\)\s+minmax\(6rem,\s*auto\)\s+auto/);
  assert.match(contract, /\.sws-queue-completion[\s\S]*align-self:\s*center[\s\S]*justify-self:\s*center[\s\S]*margin:\s*0/);
  assert.match(contract, /\.smart-homepage-todo-title[\s\S]*grid-column:\s*3/);
  assert.match(contract, /\.sws-queue-meta[\s\S]*grid-column:\s*4/);
  assert.match(contract, /\.smart-homepage-todo-actions[\s\S]*grid-column:\s*5/);
  assert.match(todoRenderer, /const meta = lead\.createDiv\("sws-queue-compact-meta"\)/);
  assert.match(todoRenderer, /renderManualQuantity\(plugin, quantityControls,[\s\S]*showProgress:\s*false/);
  assert.match(todoRenderer, /options\.showProgress === false/);
  assert.match(todoRenderer, /renderProgress\(plugin, quantity/);
});

test("v0.18.6 9/12 historical facts qualify and 9/13 pending inherits yesterday's Streak", () => {
  const facts = [
    { date: "2026-09-12", progress: 67, journalComplete: true, finalized: true, closed: true, recordComplete: true },
    { date: "2026-09-13", progress: 0, journalComplete: false, finalized: false, closed: false, recordComplete: false }
  ];
  assert.equal(facts[0].progress, 67);
  assert.equal(facts[0].journalComplete, true);
  assert.equal(facts[0].finalized, true);
  assert.equal(facts[0].recordComplete, true);
  assert.equal(getStreakDayState(facts[0], "2026-09-13"), "qualified");
  assert.equal(getStreakDayState(facts[1], "2026-09-13"), "pending");
  const status = calculateStreakStatus(facts, "2026-09-13");
  assert.equal(status.current, 1);
  assert.equal(status.todayState, "pending");
});

test("v0.19.7 Week is a responsive seven-day execution surface", () => {
  const week = calendarRenderer.slice(calendarRenderer.indexOf("async function renderWeek"), calendarRenderer.indexOf("async function renderList"));
  assert.match(week, /loadWeeklyPlan/);
  assert.doesNotMatch(week, /sws-weekly-rhythm|七日节奏/);
  assert.doesNotMatch(week, /renderCalendarEventStrip|loadDiaryOverviewDate/);
  assert.match(styles, /\.sws-week-workbench-side/);
  assert.match(styles, /\.sws-week-workbench-side/);
  assert.doesNotMatch(styles, /sws-calendar-week-record/);
});

test("v0.19.1 Quick Capture resolves and ships the bundled Obsidian identity", () => {
  assert.deepEqual(quickCaptureBundledIdentityPath("smart-workspace", "C:\\Vault"), "C:\\Vault\\smart-workspace\\assets\\obsidian.png");
  assert.equal(quickCaptureBundledIdentityPath("smart-workspace", "C:/Vault"), "C:\\Vault\\smart-workspace\\assets\\obsidian.png");
  assert.equal(quickCaptureBundledIdentityPath("C:\\Vault\\.obsidian\\plugins\\smart-workspace", "C:\\Vault"), "C:\\Vault\\.obsidian\\plugins\\smart-workspace\\assets\\obsidian.png");
  assert.deepEqual([...bundledAsset.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.deepEqual(REQUIRED_RELEASE_ASSETS, ["assets/obsidian.png", "assets/obsidian.svg"]);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /requested-exists=/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /fallback-exists=/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /slotVisibility=/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /SMART_CAPTURE_IMAGE_BASE64/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /SMART_CAPTURE_FALLBACK_IMAGE_BASE64/);
});
