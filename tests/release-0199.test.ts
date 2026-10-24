import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { calendarWeekHeadingLabel, projectWeeklyNodes, projectWeeklyRhythm, weeklySelectedCommitmentCount } from "../src/data/calendar.ts";
import { loadWeeklyFocusStore, normalizeWeeklyNote, saveWeeklyNote, WEEKLY_FOCUS_PATH, WEEKLY_FOCUS_SCHEMA_VERSION } from "../src/data/weekly-focus.ts";

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

function memoryApp(initial?: Record<string, string>): { app: never; files: Map<string, string> } {
  const files = new Map(Object.entries(initial ?? {}));
  const adapter = {
    exists: async (path: string) => files.has(path), read: async (path: string) => files.get(path) ?? "",
    mkdir: async () => undefined, write: async (path: string, value: string) => { files.set(path, value); },
    rename: async (from: string, to: string) => { files.set(to, files.get(from) ?? ""); files.delete(from); },
    remove: async (path: string) => { files.delete(path); }
  };
  return { app: { vault: { adapter } } as never, files };
}

test("0.19.9 migrates v2 plans to v3 without changing entry carry semantics", async () => {
  const entry = { projectId: "alpha", outcome: "交付审阅稿", state: "active", createdAt: "2026-09-14T00:00:00.000Z", updatedAt: "2026-09-14T01:00:00.000Z", carriedFromWeek: "2026-09-07" };
  const { app } = memoryApp({ [WEEKLY_FOCUS_PATH]: JSON.stringify({ schemaVersion: 2, plans: [{ weekStart: "2026-09-14", entries: [entry] }] }) });
  const store = await loadWeeklyFocusStore(app);
  assert.equal(WEEKLY_FOCUS_SCHEMA_VERSION, 3);
  assert.equal(store.schemaVersion, 3);
  assert.deepEqual(store.plans[0].entries[0], entry);
  assert.equal(store.plans[0].note, undefined);
});

test("0.19.9 weekly note normalizes, round-trips, and empty input removes it", async () => {
  const { app, files } = memoryApp();
  assert.equal(normalizeWeeklyNote("  稳住\n节奏   并推进关键事项  "), "稳住 节奏 并推进关键事项");
  await saveWeeklyNote(app, "2026-09-14", "  稳住\n节奏   并推进关键事项  ", "2026-09-15T08:00:00.000Z");
  let plan = (await loadWeeklyFocusStore(app)).plans[0];
  assert.equal(plan.note, "稳住 节奏 并推进关键事项");
  assert.equal(plan.noteUpdatedAt, "2026-09-15T08:00:00.000Z");
  await saveWeeklyNote(app, "2026-09-14", " \n ");
  plan = (await loadWeeklyFocusStore(app)).plans[0];
  assert.equal(plan.note, undefined);
  assert.doesNotMatch(files.get(WEEKLY_FOCUS_PATH) ?? "", /noteUpdatedAt/);
});

test("0.19.9 Week projections keep commitment, node, and rhythm semantics independent", () => {
  assert.equal(weeklySelectedCommitmentCount([{ state: "active" }, { state: "done" }, { state: "carried" }, { state: "dropped" }]), 3);
  const dates = ["2026-09-14", "2026-09-15"];
  const todos = new Map([
    ["2026-09-14", [
      { text: "关键报名", important: true, completed: false, source: "ordinary" as const },
      { text: "项目推进", important: false, completed: true, source: "project" as const },
      { text: "双重事实", important: true, completed: true, source: "project" as const }
    ]]
  ]);
  const deadlines = new Map([["2026-09-15", [{ projectName: "量子力学Ⅰ" }]]]);
  const rhythm = projectWeeklyRhythm(dates, todos, deadlines);
  assert.deepEqual(rhythm[0].important, { total: 2, completed: 1, open: 1 });
  assert.deepEqual(rhythm[0].project, { total: 2, completed: 2, open: 0 });
  assert.equal(rhythm[1].deadline.total, 1);
  const nodes = projectWeeklyNodes(dates, todos, deadlines, "2026-09-15");
  assert.deepEqual(nodes.map(({ kind, title }) => [kind, title]), [["overdue-important", "关键报名"], ["deadline", "量子力学Ⅰ"]]);
  assert.equal(calendarWeekHeadingLabel("2026-12-31"), "2026年12月28日—2027年1月3日");
});

test("Project cards give the title up to two readable lines on the full first row", () => {
  const projects = source("../src/render/projects.ts");
  const styles = source("../styles.css");
  const title = styles.slice(styles.indexOf(".sws-project-card-title {"), styles.indexOf(".sws-project-card-title:hover"));
  assert.match(title, /white-space:\s*normal/);
  assert.match(title, /overflow:\s*hidden/);
  assert.match(title, /text-overflow:\s*ellipsis/);
  assert.match(title, /overflow-wrap:\s*anywhere/);
  assert.match(title, /word-break:\s*normal/);
  assert.match(title, /-webkit-line-clamp:\s*2/);
  assert.match(styles, /\.sws-project-card-heading\s*\{[^}]*grid-column:\s*2 \/ -1[^}]*grid-row:\s*1/);
  assert.match(styles, /\.sws-project-card-countdown\s*\{[^}]*grid-column:\s*2[^}]*grid-row:\s*2/);
  assert.match(styles, /\.sws-project-weekly-focus-controls\s*\{[^}]*grid-column:\s*3[^}]*grid-row:\s*2/);
  assert.match(projects, /title:\s*displayName[\s\S]*"aria-label": `打开项目 \$\{displayName\}`/);
});

test("0.19.9 Week renderer follows the workbench hierarchy and removes Project-card facts", () => {
  const calendar = source("../src/render/calendar.ts");
  const week = calendar.slice(calendar.indexOf("async function renderWeek"), calendar.indexOf("async function renderList"));
  assert.match(week, /sws-week-workbench-main[\s\S]*sws-week-workbench-side[\s\S]*sws-weekly-note/);
  assert.doesNotMatch(week, /sws-week-workbench-heading|sws-week-workbench-thesis/);
  assert.match(week, /compactWeekRangeLabel\(weekStart\)/);
  assert.match(week, /return compactWeekRangeLabel\(weekStart\)/);
  assert.match(week, /查看全部 \$\{nodeRows\.length\} 项/);
  assert.match(week, /nodesExpanded/);
  assert.match(week, /openCalendarMonthDetail\(node\.date\)/);
  assert.doesNotMatch(week, /openCalendarMonthOverview\(weekStart\)/);
  assert.match(week, /本周一句话/);
  assert.doesNotMatch(week, /七日节奏|sws-weekly-rhythm/);
  assert.doesNotMatch(week, /七日负荷|sws-weekly-load|projectNextAction|project\.description|overallProgress|featuredMetric|recentActivity/);
  assert.doesNotMatch(week, /createDiv\("sws-weekly-carry"\)/);
});

test("0.19.9 Weekly Focus modal is a bounded vertical form with a separate footer", () => {
  const modal = source("../src/actions/weekly-focus-modal.ts");
  const styles = source("../styles.css");
  assert.doesNotMatch(modal, /\bSetting\b/);
  assert.match(modal, /sws-weekly-focus-modal-body/);
  assert.match(modal, /sws-weekly-focus-field/);
  assert.match(modal, /sws-weekly-focus-modal-footer/);
  assert.match(styles, /\.sws-weekly-focus-search, \.sws-weekly-focus-outcome-input[^}]*width:\s*100%/);
  assert.match(styles, /\.sws-weekly-focus-modal-footer\s*\{[^}]*flex:\s*0 0 auto/);
  assert.match(styles, /\.sws-weekly-focus-modal\s*\{[^}]*max-height:\s*85vh/);
  assert.match(modal, /activeCount >= 4/);
  assert.match(modal, /excludedProjectIds/);
});
