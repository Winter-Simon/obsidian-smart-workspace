import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { projectRemainingTimeLabel } from "../src/data/project-detail.ts";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");



test("Project overview quick composer creates todos only and keeps project thoughts in their own tab", () => {
  const dossier = source("../src/render/dossier.ts");
  const styles = source("../styles.css");
  const overview = dossier.slice(dossier.indexOf("export async function renderProjectOverviewV2"), dossier.indexOf("export async function renderProjectThoughts"));
  const compose = overview.slice(overview.indexOf("const entry = primary.createDiv"), overview.indexOf("const tasksHead = tasks.createDiv"));
  assert.ok(overview.indexOf("const entry = primary.createDiv") < overview.indexOf("const tasks = primary.createEl"), "quick compose precedes project tasks in DOM order");
  assert.match(compose, /createSpan\(\{ text: "待办", cls: "sws-project-v4-compose-kind" \}\)/);
  assert.match(compose, /placeholder: "添加一条项目待办…"/);
  assert.match(compose, /data\.project\.projectTodos = \[\.\.\.data\.project\.projectTodos, optimisticItem\]/);
  assert.match(compose, /await addProjectTodoTitle\(plugin, data, title, false, \(\) => renderTodoRows\(\)\)/);
  assert.ok(compose.indexOf("renderTodoRows();") < compose.indexOf("await addProjectTodoTitle(plugin, data, title, false"));
  assert.match(compose, /按 Enter 添加待办/);
  assert.doesNotMatch(compose, /createEl\("select"|createProjectThought|mode\.value|思论/);
  assert.doesNotMatch(overview, /createProjectThought|listProjectThoughts|最近思论|最近变化/);
  assert.doesNotMatch(overview, /\+ 添加待办/);
  assert.match(overview, /text: "开始专注"/);
  assert.match(overview, /openFocusLauncher\(\{/);
  assert.match(styles, /\.sws-project-v4-compose-kind \{[^}]*white-space: nowrap/);
});
test("Project Card and Dossier share the exact remaining-day wording", () => {
  assert.equal(projectRemainingTimeLabel(10), "剩余10天");
  assert.equal(projectRemainingTimeLabel(0), "今天截止");
  assert.equal(projectRemainingTimeLabel(-3), "逾期3天");
  assert.equal(projectRemainingTimeLabel(null), "未设置截止日期");
  const card = source("../src/render/projects.ts");
  const dossierDetail = source("../src/data/project-detail.ts");
  assert.match(card, /projectRemainingTimeLabel\(project\.remainingDays\)/);
  assert.match(dossierDetail, /projectRemainingTimeLabel\(project\.remainingDays\)/);
  assert.doesNotMatch(dossierDetail, /remainingDays\s*\+\s*1/);
});

test("Data empty and populated states dispatch real metric actions", () => {
  const dossier = source("../src/render/dossier.ts");
  assert.match(dossier, /text: "\+ 新建指标"[\s\S]{0,260}openProjectMetricEditor\(data\.project, null\)/);
  assert.match(dossier, /text: "\+ 记录"[\s\S]{0,260}openProjectMetricRecord\(data\.project, metric\)/);
  assert.match(dossier, /setTitle\("新建指标"\)[\s\S]{0,200}openProjectMetricEditor\(data\.project, null\)/);
  assert.match(dossier, /setTitle\("编辑当前指标"\)[\s\S]{0,220}openProjectMetricEditor\(data\.project, evaluation\.metric\)/);
  assert.match(dossier, /指标详情与计算说明/);
  assert.match(dossier, /days\.slice\(0, 3\)/);
});

test("metric saves preserve current Project Data tab and metric selection", () => {
  const main = source("../src/main.ts");
  const editor = main.slice(main.indexOf("openProjectMetricEditor("), main.indexOf("openProjectMetricRecord("));
  const record = main.slice(main.indexOf("openProjectMetricRecord("), main.indexOf("openProjectEditModal("));
  for (const implementation of [editor, record]) {
    assert.match(implementation, /dossierTabs\.set\(project\.file\.path, "数据"\)/);
    assert.match(implementation, /dossierMetricSelection\.set\(project\.file\.path,/);
  }
});

test("metric editor keeps one modal scroll surface and a compact delete action", () => {
  const modal = source("../src/actions/project-review-modal.ts");
  const styles = source("../styles.css");
  const deleteBlock = modal.slice(modal.indexOf("const danger = this.contentEl.createDiv(\"sws-modal-danger-zone\")"), modal.indexOf("renderMetricModalFooter", modal.indexOf("const danger = this.contentEl.createDiv(\"sws-modal-danger-zone\")")));
  assert.match(deleteBlock, /text: "删除指标"/);
  assert.match(deleteBlock, /label:\s*"删除指标定义及其全部历史 records"/);
  assert.doesNotMatch(deleteBlock, /text: "危险操作"/);
  assert.doesNotMatch(deleteBlock, /text: "删除指标定义及其全部历史 records。"/);
  assert.match(deleteBlock, /this\.onDelete\?\.\(metric\)/);
  assert.match(styles, /\.sws-project-metric-editor-modal \.modal-content\s*\{[\s\S]*?overflow-y:\s*auto/);
  assert.match(styles, /\.sws-project-metric-editor-modal \.sws-metric-editor-form\s*\{[\s\S]*?overflow:\s*visible/);
  assert.match(styles, /\.sws-project-metric-editor-modal \.sws-modal-danger-zone\s*\{[\s\S]*?display:\s*flex/);
});

test("Project Card columns use real grids and container width without transform scaling", () => {
  const projects = source("../src/render/projects.ts");
  const styles = source("../styles.css");
  assert.match(styles, /\.sws-project-card-grid\s*\{[\s\S]*?repeat\(var\(--sws-project-columns\),/);
  assert.match(projects, /projectAutoColumns\(width/);
  assert.match(projects, /Math\.max\(1, Math\.min\(6/);
  assert.match(projects, /grid\.style\.setProperty\("--sws-project-columns"/);
  assert.doesNotMatch(styles, /\.sws-project-card-grid[^}]*transform:\s*scale/);
  assert.doesNotMatch(styles, /min-height:\s*23rem/);
  assert.doesNotMatch(styles, /\.sws-project-card-featured[^}]*margin-block-start:\s*auto/);
  assert.match(projects, /createDiv\("sws-project-featured-metric"\)/);
  assert.doesNotMatch(projects, /createEl\("button",\s*\{\s*cls:\s*"sws-project-featured-metric"/);
  assert.doesNotMatch(projects, /text: "查看"/);
  assert.match(projects, /role", "link"/);
  assert.match(styles, /\.sws-project-card-title\s*\{[\s\S]*?padding:\s*\.2rem \.34rem/);
  assert.match(styles, /\.sws-project-card-title\s*\{[\s\S]*?width:\s*100%/);
  assert.match(styles, /\.sws-project-card-title\s*\{[\s\S]*?-webkit-line-clamp:\s*2/);
  assert.doesNotMatch(projects, /renderWeeklyFocusBadges|openWeeklyFocusAddModal|card\.oncontextmenu =/);
  assert.match(projects, /text: `↳ \$\{lineage\.join\(" \/ "\)\}`/);
  assert.match(projects, /const secondary = top\.createDiv\("sws-project-card-secondary"\)/);
  assert.match(styles, /\.sws-project-card-secondary\s*\{[^}]*grid-row:\s*2[^}]*min-height:\s*1\.15rem/);
  assert.doesNotMatch(styles, /\.sws-project-card-copy\s*\{[^}]*grid-row:\s*3/);
  assert.match(styles, /\.sws-project-card-top\s*\{[^}]*align-items:\s*center/);
  assert.match(styles, /\.sws-project-card-title:hover[^}]*background:/);
  assert.match(styles, /\.sws-project-card-countdown\.is-urgent[^}]*font-weight:\s*620/);
  assert.match(styles, /button\.sws-project-weekly-focus-add[\s\S]*?opacity:\s*0/);
  assert.match(styles, /\.sws-project-card:hover button\.sws-project-weekly-focus-add/);
  assert.match(styles, /\.sws-project-five-day-trend\s*\{[\s\S]*?height:\s*1\.55rem/);
  assert.match(projects, /createIconButton\(stepper, \{ icon: "minus", label: "减少项目列数"/);
  assert.match(projects, /createIconButton\(stepper, \{ icon: "plus", label: "增加项目列数"/);
  assert.match(projects, /density\.toggleClass\("is-auto", isAuto\)/);
  assert.match(styles, /\.sws-project-columns-stepper\s*\{[\s\S]*?grid-template-columns:\s*26px minmax\(2\.45rem, auto\) 26px/);
  assert.match(styles, /\.sws-project-density-control\.is-auto \.sws-project-columns-stepper\s*\{[^}]*opacity:\s*\.82/);
  assert.match(styles, /button\.sws-project-columns-step:active:not\(:disabled\)[\s\S]*?background:\s*color-mix\(in srgb, var\(--interactive-accent\) 12%/);
  assert.match(styles, /button\.sws-project-columns-step\s*\{[\s\S]*?border:\s*0 !important[\s\S]*?outline:\s*0[\s\S]*?cursor:\s*pointer/);
  assert.match(styles, /\.sws-project-density-control:focus-within \.sws-project-columns-stepper[\s\S]*?interactive-accent\) 28%/);
  assert.match(styles, /\.sws-project-card\s*\{[\s\S]*?position:\s*relative/);
  assert.match(styles, /\.sws-project-weekly-focus-action-layer\s*\{[\s\S]*?inset-block-start:\s*var\(--sws-project-card-padding\)[\s\S]*?inset-inline-end:\s*var\(--sws-project-card-padding\)/);
  assert.match(styles, /\.sws-project-card:has\(\.sws-project-weekly-focus-action-layer\) \.sws-project-card-heading[^}]*padding-inline-end:\s*2rem/);
  assert.match(projects, /if \(project\.description\.trim\(\)\)/);
  assert.doesNotMatch(projects, /evaluation\.coverage && !evaluation\.coverageComplete|text: "暂定"|≈/);
});

test("Project cover editor uses categorized searchable batched registry icons and vertical responsive grids", () => {
  const modal = source("../src/actions/modals.ts");
  const main = source("../src/main.ts");
  const dossier = source("../src/render/dossier.ts");
  const grouping = source("../src/feedback/achievements/grouping.ts");
  assert.match(modal, /getIconIds\(\)/);
  assert.match(modal, /slice\(0, this\.limit\)/);
  assert.match(modal, /placeholder: "搜索图标或输入中文分类…"/);
  assert.match(modal, /PROJECT_ICON_CATEGORIES/);
  assert.match(modal, /filterProjectIconIds/);
  assert.match(modal, /sws-project-icon-categories/);
  assert.match(modal, /private iconIds: string\[\] \| null = null/);
  assert.doesNotMatch(modal, /PROJECT_COVER_PRESETS/);
  assert.match(modal, /ProjectCoverEditorModal/);
  assert.match(modal, /\["preset", "图标"\], \["image", "库内图片"\]/);
  assert.match(modal, /PROJECT_COVER_TONES/);
  assert.match(main, /openProjectCoverEditor[\s\S]*new ProjectCoverEditorModal[\s\S]*updateProjectPresentationSidecar/);
  assert.match(dossier, /data\.project\.cover/);
  assert.match(grouping, /project\.cover\?\.kind === "image" \? project\.cover\.path/);
  assert.match(modal, /createEl\("details", \{ cls: "sws-project-edit-more" \}\)/);
  assert.match(modal, /createDiv\("sws-project-edit-footer"\)/);
  const styles = source("../styles.css");
  assert.match(styles, /\.sws-project-cover-editor-modal \.modal-content[^}]*overflow-x:\s*hidden/);
  assert.match(styles, /\.sws-project-cover-editor-modal \.modal-content[^}]*max-height:\s*min\(88vh,\s*56rem\)[^}]*overflow-x:\s*hidden[^}]*overflow-y:\s*auto/);
  const iconBrowserRule = styles.match(/\.sws-project-icon-browser,\s*\.sws-project-image-browser\s*\{[^}]*\}/)?.[0] ?? "";
  assert.match(iconBrowserRule, /max-height:\s*none[^}]*overflow:\s*visible/);
  assert.doesNotMatch(iconBrowserRule, /overflow-y:\s*auto/);
  assert.match(styles, /\.sws-project-icon-grid[^}]*repeat\(auto-fill[^}]*overflow-x:\s*hidden/);
  assert.match(styles, /\.sws-project-icon-categories[^}]*flex-wrap:\s*wrap/);
  assert.match(styles, /\.sws-project-edit-body[^}]*overflow-y:\s*auto/);
  assert.match(styles, /\.sws-project-edit-footer[^}]*flex:\s*0 0 auto/);
});

test("Project execution is an action-first two-column panel with one todo entry", () => {
  const dossier = source("../src/render/dossier.ts");
  const styles = source("../styles.css");
  const overview = dossier.slice(dossier.indexOf("export async function renderProjectOverviewV2"), dossier.indexOf("export async function renderProjectThoughts"));
  assert.match(overview, /sws-project-v4-grid sws-project-v4-overview/);
  assert.match(overview, /sws-project-v4-compose/);
  assert.match(overview, /sws-project-quiet-task-list/);
  assert.doesNotMatch(overview, /最近思论|最近变化|listProjectThoughts|createProjectThought/);
  assert.doesNotMatch(overview, /\+ 添加待办/);
  assert.match(overview, /text: "开始专注"/);
  assert.match(overview, /sws-project-v4-progress-track/);
  assert.match(overview, /sws-project-v4-fact-row/);
  assert.match(overview, /openDossierMetricData/);
  assert.doesNotMatch(overview, /当前推荐|下一行动/);
  assert.match(dossier, /return \["总览", "思论", "数据", "历史"\]/);
  assert.match(styles, /\.sws-project-v4-grid/);
  assert.doesNotMatch(styles, /\.sws-project-overview-card\s*\{/);
});

test("Project History merges Daily + Weekly + admitted structural events into one development history", () => {
  const dossier = source("../src/render/dossier.ts");
  const styles = source("../styles.css");
  const main = source("../src/main.ts");
  const storage = source("../src/data/project-storage.ts");
  const history = dossier.slice(dossier.indexOf("async function renderProjectHistoryV2"), dossier.indexOf("function metricConditionLabel"));
  assert.match(history, /loadProjectExecutionHistory\(plugin\.app, project\.stableId\)/);
  assert.match(history, /projectMetricMilestones\(project\.metrics, project\.metricRecords, project\.featuredMetricIds\)/);
  assert.match(history, /buildProjectHistory\(execution, project\.machineEvents, metricMilestones\)/);
  assert.match(history, /text: "项目历程"/);
  assert.doesNotMatch(history, /text: "执行轨迹"/);
  assert.doesNotMatch(history, /text: "项目事件"/);
  assert.match(history, /sws-project-history-week/);
  assert.match(history, /sws-project-history-items/);
  assert.match(history, /sws-project-history-day-next/);
  assert.match(history, /sws-project-history-structural/);
  assert.match(history, /sws-project-history-metric/);
  assert.match(history, /text: "指标达成"/);
  assert.match(history, /openDossierMetricData\(projectFile, item\.metricId\)/);
  assert.match(main, /projectEstablishedEvent\(project\.stableId, establishedAt\)/);
  assert.match(main, /projectDeadlineChangedEvent\(project\.stableId, todayDateOnly\(\), previousDueDate, nextDueDate\)/);
  assert.match(main, /if \(deadlineEvent\) await upsertProjectMachineEvent\(this\.app, project\.stableId, deadlineEvent\)/);
  assert.match(storage, /export async function upsertProjectMachineEvent/);
  assert.match(storage, /candidate\.id !== event\.id/);
  assert.match(styles, /\.sws-project-history-week\s*\{[^}]*border-top:/);
  assert.match(styles, /\.sws-project-history-week-range\s*\{[^}]*font-weight:\s*680/);
  assert.match(styles, /\.sws-project-history-commitment\s*\{[^}]*border-inline-start:\s*2px[^}]*background:/);
  assert.match(styles, /\.sws-project-history-day,[\s\S]*?\.sws-project-history-structural,[\s\S]*?\.sws-project-history-metric\s*\{[^}]*grid-template-columns:\s*3\.7rem minmax\(0, 1fr\)/);
  assert.match(styles, /\.sws-project-history-metric-kind\s*\{[^}]*var\(--color-green/);
  assert.match(styles, /\.sws-project-history-structural\.is-deadline-changed \.sws-project-history-structural-kind/);
  assert.match(styles, /\.sws-project-history-day-next\s*\{[^}]*font-size:\s*\.76em/);
});

test("Project Data V7 uses compact responsive two-column plot and records", () => {
  const dossier = source("../src/render/dossier.ts");
  const styles = source("../styles.css");
  assert.match(dossier, /const columns = main\.createDiv\("sws-project-v6-columns"\)/);
  assert.match(dossier, /const side = columns\.createEl\("aside"/);
  assert.match(dossier, /renderMetricCalculationDetails\(side/);
  assert.match(styles, /\.sws-project-v6-columns \{\s*display: grid;\s*grid-template-columns: minmax\(0, 1\.65fr\) minmax\(290px, \.9fr\)/);
  assert.match(styles, /@container \(max-width: 950px\) \{/);
  assert.match(styles, /max-height: 300px;/);
  assert.match(dossier, /projectMetricPlotSeries/);
  assert.match(dossier, /readableMetricRecordNote/);
});

test("Project dossier uses a unified readable typography scale without resizing headline numbers or recoloring surfaces", () => {
  const styles = source("../styles.css");
  assert.match(styles, /--sws-dossier-body: 17px;/);
  assert.match(styles, /--sws-dossier-control: 16px;/);
  assert.match(styles, /--sws-dossier-heading: 19px;/);
  assert.match(styles, /\.smart-dossier-split\.is-project-fullwidth \.smart-dossier-main \{\s*font-size: var\(--sws-dossier-body\)/);
  assert.match(styles, /\.sws-project-v6-analysis \.sws-project-v6-record-head h3 \{ font-size: 17px; \}/);
  assert.match(styles, /\.sws-project-v6-analysis \.sws-project-v6-plot-controls button \{ font-size: 15px; \}/);
  assert.match(styles, /\.sws-project-v6-summary \.sws-project-data-current > strong \{\s*font-size: clamp\(34px, 3\.35vw, 48px\)/);
  assert.match(styles, /\.sws-workspace-main \{[\s\S]*?background: var\(--sws-canvas\)/);
  assert.match(styles, /\.sws-project-card \{[\s\S]*?background: var\(--sws-surface\)/);
});

test("Project polish keeps compact top spacing, readable axes and a narrow timeline", () => {
  const dossier = source("../src/render/dossier.ts");
  const styles = source("../styles.css");
  assert.match(styles, /\.sws-project-v4-tabs \{[\s\S]*?margin-bottom: 6px;/);
  assert.match(styles, /\.sws-project-v4-grid \{[\s\S]*?padding: clamp\(18px, 1\.8vw, 28px\) 0 3rem;/);
  assert.match(styles, /\.sws-project-data-layout\.sws-project-v6-analysis \{[\s\S]*?padding: clamp\(18px, 1\.8vw, 28px\) 0 40px;/);
  assert.match(styles, /\.sws-project-v4-history \{ max-width: 980px;/);
  assert.match(styles, /\.sws-project-v4-thought-empty \{[^}]*border: 0;/);
  assert.match(styles, /--sws-chart-text-size: 18px;/);
  assert.match(styles, /\.smart-homepage-root \.sws-project-v4-tabs \.smart-dossier-tabs > button\.sws-workspace-tab \{[^}]*var\(--font-interface\)/);
  assert.match(dossier, /if \(data\.type !== "project"\) title\.createSpan\(\{ text: dossierStatus\(data\)/);
  assert.match(dossier, /ordinaryCreation = item\.eventKind === "created"/);
});

test("Project dossier navigation is compact, remaining days prominent and tabs modern without altering other dossiers", () => {
  const dossier = source("../src/render/dossier.ts");
  const styles = source("../styles.css");
  assert.match(dossier, /if \(data\.type !== "project"\) \{\s*const nav = createToolbar\(header/);
  assert.match(dossier, /if \(plugin\.canNavigateBack\(\)\) \{\s*createIconButton\(title, \{ icon: "arrow-left"/);
  assert.match(dossier, /sws-project-v8-meta/);
  assert.match(dossier, /sws-project-v8-countdown/);
  assert.match(dossier, /project\.remainingDays <= 7 \? " is-urgent"/);
  assert.match(styles, /\.sws-project-v8-countdown\.is-overdue/);
  assert.match(styles, /\.sws-project-v8-context \{/);
  assert.match(styles, /\.smart-homepage-root \.sws-project-v4-tabs \.smart-dossier-tabs > button\.sws-workspace-tab:is\(\.is-active, \[aria-selected="true"\]\)/);
  assert.match(styles, /@container \(max-width: 560px\) \{\s*\.sws-project-v4-header/);
});

test("Project overview card grid stretches same-row cards without clipping and keeps metrics near foot", () => {
  const styles = source("../styles.css");
  const projects = source("../src/render/projects.ts");
  assert.match(styles, /\.sws-project-card-grid \{[\s\S]*?align-items: stretch;/);
  assert.match(styles, /\.sws-project-card \{[\s\S]*?height: 100%;/);
  assert.match(styles, /\.sws-project-card-featured \{[^}]*margin-top: auto;/);
  assert.match(styles, /\.sws-project-card-grid\[data-effective-columns="5"\]/);
  assert.match(projects, /grid\.style\.setProperty\("--sws-project-columns", String\(next\)\)/);
});
