import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("primary navigation exposes exactly seven workspaces and never Collection", () => {
  const header = source("../src/render/header.ts");
  const start = header.indexOf("export const PRIMARY_NAV_ITEMS");
  const nav = header.slice(start, header.indexOf("] as const", start));
  const entries = [
    'id: "dispatch", label: "今日"',
    'id: "calendar", label: "日历"',
    'id: "week", label: "本周"',
    'id: "projects", label: "项目"',
    'id: "review", label: "审议"',
    'id: "statistics", label: "统计"',
    'id: "journey", label: "成就"'
  ];
  entries.forEach((entry) => assert.ok(nav.includes(entry)));
  entries.slice(1).forEach((entry, index) => assert.ok(nav.indexOf(entries[index]!) < nav.indexOf(entry)));
  assert.doesNotMatch(nav, /collection|收集|collectionGate/);
  assert.doesNotMatch(nav, /部务|财政|案卷|历程/);
});

test("Finance and Department production UI are absent without touching compatibility data types", () => {
  assert.equal(existsSync(new URL("../src/render/departments.ts", import.meta.url)), false);
  assert.equal(existsSync(new URL("../src/data/finance.ts", import.meta.url)), false);
  assert.equal(existsSync(new URL("../src/actions/finance-quick-entry-modal.ts", import.meta.url)), false);
  const main = source("../src/main.ts");
  const homepage = source("../src/render/homepage.ts");
  assert.doesNotMatch(main, /loadFinanceWorkspace|openFinanceQuickEntryModal|FinanceQuickEntryModal/);
  assert.doesNotMatch(homepage, /renderFinance|loadFinance/);
});

test("Project is a first-class responsive card workspace with canonical scan fields", () => {
  const projects = source("../src/render/projects.ts");
  const styles = source("../styles.css");
  for (const contract of [/sws-project-card-grid/, /sws-project-cover/, /sws-project-card-description/, /remainingLabel/, /sws-project-card-progress/, /effectiveColumns >= 4 \? 1 : 2/, /length: 5/, /is-today/, /is-missing/]) assert.match(projects, contract);
  assert.match(styles, /container-type:\s*inline-size/);
  assert.match(styles, /@container/);
  assert.match(projects, /createWorkspaceHeader\(workspace/);
  assert.match(styles, /\.sws-project-card\s*\{[\s\S]*?box-shadow:\s*none/);
  assert.match(styles, /--sws-elevation-raised:\s*var\(--shadow-s\)/);
  assert.match(styles, /\.sws-project-card:hover\s*\{[^}]*border-color:\s*var\(--sws-card-hover-border\)[^}]*box-shadow:\s*var\(--sws-card-hover-shadow\)/);
  assert.match(styles, /\.sws-project-card:focus-within\s*\{[^}]*border-color:\s*color-mix\(in srgb, var\(--interactive-accent\) 30%, var\(--sws-border\)\)[^}]*box-shadow:\s*var\(--sws-card-hover-shadow\)/);
  assert.match(styles, /\.sws-project-card-support\s*\{/);
});

test("Project Dossier keeps four focused views and a single-column project timeline", () => {
  const dossier = source("../src/render/dossier.ts");
  assert.match(dossier, /return \["总览", "思论", "数据", "历史"\]/);
  assert.match(dossier, /is-project-fullwidth/);
  assert.match(dossier, /sws-project-v4-grid sws-project-v4-overview/);
  assert.match(dossier, /sws-project-v4-grid sws-project-v4-thoughts/);
  assert.match(dossier, /sws-project-data-layout sws-project-v6-analysis/);
  assert.match(dossier, /sws-project-history sws-project-v4-history/);
  assert.match(dossier, /总览: "执行", 历史: "历程"/);
  assert.doesNotMatch(dossier.slice(dossier.indexOf("export async function renderProjectOverviewV2"), dossier.indexOf("export async function renderProjectThoughts")), /最近思论|最近变化/);
  assert.match(dossier, /关键指标/);
  assert.doesNotMatch(dossier, /data\.type === "project"[^\n]*sidebarToggle/);
  assert.doesNotMatch(source("../styles.css"), /\.sws-project-overview-card\s*\{/);
});

test("Project-local todo and retired execution systems do not enter Dispatch", () => {
  const workspace = source("../src/data/workspace.ts");
  const renderer = source("../src/render/workspace.ts");
  assert.match(workspace, /filter\(\(todo\) => todo\.source !== "project"\)/);
  assert.doesNotMatch(workspace, /ProjectExecution|ProjectTaskGroup|completeProjectDailyReview|syncProjectExecutionActual/);
  assert.doesNotMatch(renderer, /executions|projectTaskGroups|projectTasks/);
  assert.doesNotMatch(renderer, /项目审议|今日项目审议|renderSuggestion/);
});

test("Statistics is only Execution Year Habits and Finance is not a guard requirement", () => {
  const statistics = source("../src/render/statistics.ts");
  const diary = source("../src/data/diary.ts");
  assert.match(statistics, /createWorkspaceTabs\(shell/);
  assert.match(statistics, /\{ id: "trend", label: "执行" \}[\s\S]*\{ id: "year", label: "年" \}[\s\S]*\{ id: "habits", label: "习惯" \}/);
  assert.doesNotMatch(statistics, /\{ id: "month", label:|\["overview"|\["week"|\["finance"|财政/);
  assert.match(diary, /requireFinanceReconcile:\s*false/);
});
