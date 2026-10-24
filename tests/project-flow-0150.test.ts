import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rawDeltaMetricSeries } from "../src/render/projects.ts";
import { quantityProgress } from "../src/feedback/today-progress.ts";
import type { NumericMetricRecord } from "../src/data/project-metrics.ts";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("累计 Project Card 使用真实 current/target、canonical progress 与轻量 raw 增量趋势", () => {
  const projects = source("../src/render/projects.ts");
  assert.match(projects, /renderCumulativeFeaturedMetric/);
  assert.match(projects, /formatMetricNumber\(current\).*formatMetricNumber\(target\)/s);
  assert.match(projects, /evaluation\.contribution/);
  assert.match(projects, /rawDeltaMetricSeries/);
  assert.match(projects, /evaluation\.metric\.aggregate === "sum"[\s\S]*evaluation\.metric\.window\.kind === "all-history"/);
  const records: NumericMetricRecord[] = [
    { metricId: "m", date: "2026-09-09", value: 20, note: "", line: 0 },
    { metricId: "m", date: "2026-09-09", value: 5, note: "", line: 1 },
    { metricId: "m", date: "2026-09-10", value: 35, note: "", line: 2 }
  ];
  assert.deepEqual(rawDeltaMetricSeries(records, "m", "2026-09-11").at(-2), { date: "2026-09-10", value: 35 });
});

test("Project 概览只把 all-history sum 基线视为累计，rolling sum 缺记录仍显示 unknown", () => {
  const dossier = source("../src/render/dossier.ts");
  assert.match(dossier, /evaluation\.metric\.aggregate === "sum"[\s\S]*evaluation\.metric\.window\.kind === "all-history"/);
});

test("Today numeric quotas show editable current/target and Focus time remains read-only", () => {
  const todos = source("../src/render/modules/todos.ts");
  const workspace = source("../src/data/workspace.ts");
  const main = source("../src/main.ts");
  assert.match(todos, /action\.kind === "metric-quota" \? Math\.max\(0, action\.quota/);
  assert.match(todos, /sws-project-action-quantity-input/);
  assert.match(todos, /sws-project-action-quantity-edit/);
  assert.match(todos, /sws-project-action-quantity-readonly/);
  assert.match(todos, /if \(action\.focusOnly \|\| readonly\)/);
  assert.doesNotMatch(todos, /sws-project-action-ring/);
  assert.match(main, /const writeMode = mode === "set"/);
  assert.match(workspace, /current: action\.todayDelta \?\? 0, total: action\.quota \?\? 0/);
  assert.equal(quantityProgress(20, 49), 20 / 49);
  assert.equal(quantityProgress(49, 49), 1);
});

test("Today quantity display and project navigation/ordering have compact semantics", () => {
  const styles = source("../styles.css");
  const todos = source("../src/render/modules/todos.ts");
  const dossier = source("../src/render/dossier.ts");
  const modal = source("../src/actions/project-review-modal.ts");
  const review = source("../src/data/project-review.ts");
  const storage = source("../src/data/project-storage.ts");
  const main = source("../src/main.ts");
  assert.match(styles, /\.sws-project-action-quantity-input/);
  assert.doesNotMatch(styles, /\.sws-project-action-ring/);
  assert.match(todos, /const isQuota = action\.kind === "metric-quota"/);
  assert.match(todos, /check\.checked = isQuota \? \(quotaComplete \|\| Boolean\(action\.completedAt\)\) : action\.status === "completed"/);
  assert.match(todos, /check\.disabled = readonly \|\| \(isQuota && quotaComplete\)/);
  assert.match(todos, /partitionTodayProjectActions\(actions\)/);
  assert.match(main, /setMetricQuotaActionAcknowledged\(this\.app, todayDateOnly\(\), action\.id, completed\)/);
  assert.match(modal, /dropdown\.addOption\("add", "增加本次增量"\)/);
  assert.match(modal, /dropdown\.addOption\("set", "设置今日当前值"\)/);
  assert.match(main, /mode === "set"[\s\S]*?"edit" : "normal"/);
  assert.match(storage, /if \(metric\.focusAutoTrack\) throw new Error/);
  assert.match(review, /focusOnly = action\.kind === "metric-quota"/);
  assert.match(dossier, /intro\.createSpan\(\{ text: description \|\| "暂无简介"/);
  assert.match(dossier, /text: orderLabel, cls: "sws-project-todo-order"/);
  assert.match(dossier, /String\(index \+ 1\)\.padStart\(2, "0"\)/);
  assert.match(dossier, /\x60\$\{orderLabel\}\.\$\{index \+ 1\}\x60/);
  assert.match(main, /onHistory: \(\) => \{[\s\S]*?void this\.refreshHomepageModules\(\["today-todos"\]\)/);
  assert.equal(quantityProgress(0.4, 3), 0.4 / 3);
});

test("compact metric modal keeps baseline and target visible while preserving advanced fields", () => {
  const modal = source("../src/actions/project-review-modal.ts");
  const styles = source("../styles.css");
  assert.match(modal, /renderMetricEditorForm\(this\.contentEl, metric, \(\) => this\.render\(\), true, this\.expandedOptions\)/);
  assert.match(modal, /numberField\(grid, "初始值"/);
  assert.match(modal, /const fields = Array\.from\(grid\.children\);[\s\S]*\[fields\[2\], fields\[4\]\]/);
  assert.match(modal, /more\.appendChild\(record\)/);
  assert.match(modal, /more\.open = compactExpanded \|\| metric\.sustain > 1/);
  assert.match(styles, /\.sws-project-metric-editor-modal \.sws-metric-compact-more/);
});

test("statistics segmented tabs and project metric create/manage actions retain direct entry", () => {
  const styles = source("../styles.css");
  const dossier = source("../src/render/dossier.ts");
  assert.match(styles, /\.sws-statistics-workspace \.sws-statistics-tabs\.sws-workspace-tabs/);
  assert.match(dossier, /icon: "plus", label: "新建项目指标"/);
  assert.match(dossier, /icon: "list-ordered", label: "管理全部项目指标"/);
  assert.match(dossier, /icon: "pencil", label: `编辑 \$\{metric\.metric\.name\}`/);
});

test("Focus vertical bar has no trace gap and dock switch shares the hover control group", () => {
  const view = source("../src/focus/desktop-view.ts");
  const controls = view.slice(view.indexOf('id="sidebar-controls"'), view.indexOf('id="sidebar-clock"'));
  assert.match(controls, /id="sidebar-pause"/);
  assert.match(controls, /id="sidebar-stop"/);
  assert.match(controls, /id="sidebar-dock-switch"/);
  assert.match(view, /#sidebar-progress\.sidebar-progress \{ display:block;/);
  assert.match(view, /#sidebar-progress\.sidebar-progress > #sidebar-progress-fill \{ display:block;/);
  assert.doesNotMatch(view, /#sidebar-progress\.is-trace \{/);
  assert.match(view, /body\.compact-native-hover #sidebar-controls[^\n]*flex-basis:94px/);
});

test("Review 宽屏为同列等宽模块，中宽自然堆叠，quota 只在提交时持久化", () => {
  const review = source("../src/render/review.ts");
  const styles = source("../styles.css");
  const modal = source("../src/actions/project-review-modal.ts");
  assert.doesNotMatch(review, /--sws-review-split/);
  assert.match(styles, /\.sws-review-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)/);
  assert.match(styles, /@container \(max-width: 760px\)[\s\S]*?\.sws-review-grid\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(modal, /metricQuota: metric && Number\.isFinite\(quota\)/);
});
