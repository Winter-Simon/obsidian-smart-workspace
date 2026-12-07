import { App, Menu, Modal, Notice, setIcon, TFile } from "obsidian";
import SmartHomepagePlugin from "../main";
import { DecisionItem, ReviewItem } from "../data/decisions";
import type { ProjectItem } from "../data/projects";
import { DossierData, ProjectDossierData, RelatedFile } from "../data/dossiers";
import { addDays, formatDate } from "../utils/date";
import { createSplitHandle } from "./split";
import { disposeMarkdownPanes, renderMarkdownPane, withoutFrontmatter } from "./markdown";
import { getWorkspaceDisplayName, hasMeaningfulText } from "../utils/display";
import { buildMetricTimeSeries, type MetricSeriesRange, type MetricTimeSeries, type NumericMetricEvaluation } from "../data/project-metrics";
import { projectHeaderStatusLine } from "../data/project-detail";
import { computeNiceMetricScale, defaultProjectMetricChartStyle, formatMetricTick, metricChartDensity, metricDatePosition, metricMarkerPolicy, selectMetricXTicks, type ProjectMetricChartStyle } from "../data/project-metric-chart";
import { formatMetricDelta, formatMetricTarget, formatMetricValue, metricJudgmentLabel, metricRuleSummary } from "../data/project-metric-presentation";
import { renderMetricSparkline } from "./project-metric-chart";
import { calculateProjectOverallProgress, parseProjectTodoMarkdown, projectTodoItemProgress, projectTodoItemSatisfied, setProjectTodoItemCompletion, type ProjectOverallWeights, type ProjectTodoItem } from "../data/project-progress";
import { moveProjectTodoDisplayItem, moveProjectTodoDisplayItemRelative, orderProjectTodoDisplayItems, projectTodoDisplayKey, type ProjectTodoDisplayOrders, type ProjectTodoMoveDirection } from "../data/project-todo-order";
import { updateProjectTaskContent } from "../data/project-task-store";

import { copyProjectTodoDisplayState, identifyProjectTodoDisplayItems, projectTodoOrdersFromState, projectTodoStateWithOrders, retireProjectTodoDisplayItem, saveProjectTodoDisplayState, saveProjectTodoWeight, waitForProjectTodoDisplaySave } from "../data/project-todo-display-state";
import { readProjectSidecar } from "../data/project-storage";
import { OptimisticSave } from "../utils/optimistic-save";

import { addProjectTodo, changeProjectTodoCondition, deleteProjectTodo, renameProjectTodo, setProjectTodoDetail } from "../data/project-todo-edit";
import { ConfirmActionModal, TextInputModal } from "../actions/modals";
import type { SmartHomepageSettings, SmartProjectChartMode } from "../settings/model";
import { createButton, createIconButton, createStatusBadge, createToolbar, createWorkspaceTabs } from "../ui/primitives";
import { animateTodoReorder, captureTodoRects } from "./todo-motion";
import { attachQueueLiveDrag } from "./queue-live-drag";
import { TodayQuickAddQueue } from "./today-quick-add";
import { renderR1ProjectTaskInspector } from "./r1-task";
import { renderCanonicalProjectDossier } from './project-canonical-dossier';
import { calculateR1ProjectTaskProgress, taskWeight } from "../data/r1-task-progress";

export async function renderDossier(
  plugin: SmartHomepagePlugin,
  parent: HTMLElement,
  data: DossierData
): Promise<void> {
  const target = plugin.dossierTarget!;
  const header = parent.createDiv("smart-dossier-header sws-workspace-header");
  if (data.type === "project") header.addClass("sws-project-v4-header");
  let projectContext: HTMLDivElement | null = null;
  let projectActions: HTMLDivElement | null = null;
  if (data.type !== "project") {
    const nav = createToolbar(header, { label: "档案导航", className: "smart-dossier-header-nav" });
    createIconButton(nav, { icon: "arrow-left", label: "返回原工作现场", className: "smart-homepage-icon-button", disabled: !plugin.canNavigateBack(), onClick: () => void plugin.navigateBack() });
    createIconButton(nav, { icon: "arrow-right", label: "前进到下一对象", className: "smart-homepage-icon-button", disabled: !plugin.canNavigateForward(), onClick: () => void plugin.navigateForward() });
    nav.createDiv("smart-dossier-breadcrumb").setText([target.kind, ...target.breadcrumbs.map((item) => getWorkspaceDisplayName(item))].join(" ＞ "));
    renderRecentDossiers(plugin, nav);
  }
  const title = header.createDiv("smart-dossier-title-row");
  if (data.type === "project") {
    if (plugin.canNavigateBack()) {
      createIconButton(title, { icon: "arrow-left", label: "返回上一工作页面", className: "sws-project-v8-back", onClick: () => void plugin.navigateBack() });
    }
    title.classList.add('has-project-cover');
    const cover = title.createDiv(`sws-project-dossier-cover is-${data.project.cover.tone ?? "slate"}`);
    if (data.project.cover.kind === "image" && data.project.cover.path) cover.createEl("img", { attr: { src: plugin.app.vault.adapter.getResourcePath(data.project.cover.path), alt: "" } });
    else setIcon(cover, data.project.cover.icon || "folder-kanban");
  }
  title.createEl("h2", { text: getWorkspaceDisplayName(target.file.basename) });
  if (data.type !== "project") title.createSpan({ text: dossierStatus(data), cls: "smart-workspace-pressure" });
  if (data.type === "project") {
    const context = title.createDiv("smart-dossier-title-context sws-project-v8-context");
    projectContext = context;
    const meta = context.createDiv("sws-project-v8-meta");
    const project = data.project;
    if (project.lifecycleState === "running") {
      if (project.remainingDays !== null) {
        const countdown = meta.createSpan({ cls: `sws-project-v8-countdown${project.remainingDays < 0 ? " is-overdue" : project.remainingDays <= 7 ? " is-urgent" : ""}` });
        countdown.setText(`${project.remainingDays}天`);
        countdown.setAttr("aria-label", project.remainingDays < 0 ? `已逾期${Math.abs(project.remainingDays)}天` : `剩余${project.remainingDays}天`);
        countdown.setAttr("title", project.dueDate ? `截止 ${formatDate(project.dueDate)}` : "项目剩余天数");
      }
    } else {
      meta.createSpan({ text: projectHeaderStatusLine(data), cls: "smart-dossier-status-line" });
    }
    const actions = createToolbar(context, { label: "项目档案操作", className: "sws-workspace-header-actions smart-dossier-primary-actions" });
    projectActions = actions;
    createIconButton(actions, { icon: "file-text", label: "打开正文", className: "smart-homepage-icon-button", onClick: () => plugin.openFile(target.file) });
    createIconButton(actions, { icon: "pencil", label: "编辑项目", className: "smart-homepage-icon-button", onClick: () => plugin.openProjectEditModal(data.project) });
    if (data.project.lifecycleState === "establishing") createButton(actions, { text: "立项审议", className: "smart-dossier-secondary-action", onClick: () => plugin.openProjectEstablishment(data.project) });
    if (data.project.lifecycleState === "pending") createButton(actions, { text: "确认结项", className: "smart-dossier-secondary-action", onClick: () => plugin.confirmProjectCompletion(data.project) });
  }

  const tabs = dossierTabs(data);
  const storedTab = plugin.getDossierTab(target.file, tabs[0]);
  const activeTab = tabs.includes(storedTab) ? storedTab : tabs[0];
  const tabRow = parent.createDiv("smart-dossier-tab-row");
  if (data.type === "project") tabRow.addClass("sws-project-v4-tabs");
  createWorkspaceTabs(tabRow, {
    label: "档案视图",
    className: data.type === "project" ? "smart-dossier-tabs sws-editorial-tabs" : "smart-dossier-tabs",
    active: activeTab,
    items: tabs.map((tab) => ({ id: tab, label: data.type === "project" && tab === "总览" ? "执行" : tab })),
    onChange: (tab) => plugin.setDossierTab(target.file, tab)
  });
  if (data.type === "project") {
    // Follow the project deadline on the title line; wrap only when width requires.
    projectContext?.insertBefore(tabRow, projectActions);
    const description = data.project.description.trim();
    const intro = header.createDiv("sws-project-nav-intro");
    intro.createSpan({ text: "简介", cls: "sws-project-nav-intro-label" });
    intro.createSpan({ text: description || "暂无简介", cls: "sws-project-nav-intro-text", attr: { title: description || "编辑项目可填写简介" } });
  }
  if (data.type !== "project") {
    const actions = createToolbar(tabRow, { label: "档案视图操作", className: "smart-dossier-tab-actions" });
    const source = createButton(actions, { text: "原文 ↗", label: "打开 Markdown 原文", className: "smart-dossier-source-link", onClick: () => plugin.openFile(target.file) });
    source.setAttr("title", "打开 Markdown 原文");
    createIconButton(actions, {
      icon: plugin.dossierSidebarExpanded ? "panel-right-close" : "panel-right-open",
      label: plugin.dossierSidebarExpanded ? "收起案签" : "展开案签",
      className: "smart-dossier-sidebar-toggle",
      onClick: () => void plugin.setDossierSidebarExpanded(!plugin.dossierSidebarExpanded)
    });
  }

  const split = parent.createDiv(`smart-dossier-split${data.type === "project" || !plugin.dossierSidebarExpanded ? " is-sidebar-collapsed" : ""}${data.type === "project" ? " is-project-fullwidth" : ""}`);
  split.style.setProperty("--smart-split", `${plugin.settings.dossierSplit * 100}%`);
  const main = split.createDiv("smart-dossier-main");
  await renderDossierTab(plugin, main, data, activeTab);
  if (data.type !== "project" && plugin.dossierSidebarExpanded) {
    createSplitHandle(split, plugin.settings.dossierSplit, async (ratio) => {
      plugin.settings.dossierSplit = ratio;
      await plugin.saveSettings();
    }, { minRatio: 0.25, maxRatio: 0.75, minLeftPx: 280, minRightPx: 240 });
    renderDossierSidebar(plugin, split.createEl("aside", { cls: "smart-dossier-sidebar" }), target.file, data);
  }
}

export async function patchDossierWorkspace(plugin: SmartHomepagePlugin, root: HTMLElement, data: DossierData): Promise<boolean> {
  const content = root.querySelector<HTMLElement>('.smart-workspace-content[data-smart-workspace-level="dossiers"]');
  if (plugin.workspaceLevel !== "dossiers" || !content || !plugin.dossierTarget) return false;
  const scroller = root.closest<HTMLElement>(".view-content") ?? root.parentElement;
  const scrollTop = scroller?.scrollTop ?? 0;
  const staging = document.createElement("div");
  const target = plugin.dossierTarget;
  const request = plugin.homepageRequestSequence;
  try {
    await renderDossier(plugin, staging, data);
    if (!plugin.hasRenderedRoot(root) || !root.contains(content) ||
        plugin.dossierTarget !== target || plugin.homepageRequestSequence !== request) return false;
    disposeMarkdownPanes(content);
    content.replaceChildren(...Array.from(staging.childNodes));
  } finally {
    disposeMarkdownPanes(staging);
  }
  if (scroller) scroller.scrollTop = scrollTop;
  return true;
}

/** Commit-visible project metric edit: patch only the data tab, not the entire workspace.
 * This is called only after the sidecar write has resolved successfully. */
export function patchProjectMetricsFromData(plugin: SmartHomepagePlugin, root: HTMLElement, project: ProjectItem): boolean {
  const dossier = plugin.lastDossierData;
  if (plugin.workspaceLevel !== "dossiers" || dossier?.type !== "project"
      || dossier.project.file.path !== project.file.path
      || plugin.dossierTarget?.file.path !== project.file.path) return false;
  const content = root.querySelector<HTMLElement>('.smart-workspace-content[data-smart-workspace-level="dossiers"]');
  const current = content?.querySelector<HTMLElement>(".smart-dossier-main > .sws-project-data-tab");
  if (!current) return false;
  const stage = document.createElement("div");
  renderProjectData(plugin, stage, { ...dossier, project });
  const next = stage.querySelector<HTMLElement>(".sws-project-data-tab");
  if (!next) return false;
  current.replaceWith(next);
  return true;
}

function renderRecentDossiers(plugin: SmartHomepagePlugin, parent: HTMLElement): void {
  const recent = plugin.getRecentDossiers();
  if (recent.length < 2) return;
  const select = parent.createEl("select", { cls: "smart-dossier-recent", attr: { "aria-label": "最近对象" } });
  select.createEl("option", { text: "最近对象", value: "" });
  recent.forEach((item) => select.createEl("option", { text: `${item.kind} · ${getWorkspaceDisplayName(item.file.basename)}`, value: item.file.path }));
  select.addEventListener("change", () => {
    const item = recent.find((entry) => entry.file.path === select.value);
    if (item) void plugin.openDossier(item.kind, item.file, item.breadcrumbs);
  });
}

function dossierTabs(data: DossierData): string[] {
  if (data.type === "project") return ["总览", "思论", "数据"];
  if (data.type === "diary") return ["正卷", "执行", "关联"];
  return ["正卷", "执行", "审议", "关联"];
}

async function renderDossierTab(plugin: SmartHomepagePlugin, parent: HTMLElement, data: DossierData, tab: string): Promise<void> {
  if (tab === "关联") return renderRelations(plugin, parent, data.related);
  if (data.type === "project") {
    if (tab === "总览") return renderProjectOverviewV2(plugin, parent, data);
    if (tab === "思论") return renderProjectThoughts(plugin, parent, data);
    if (tab === "数据") return renderProjectData(plugin, parent, data);
  }
  if (data.type === "decision") {
    if (tab === "正卷") return renderDecisionOverview(plugin, parent, data);
    if (tab === "执行") return renderDecisionExecution(parent, data.decision);
    if (tab === "审议") return renderDecisionReviews(plugin, parent, data.decision, data.reviews);
  }
  if (data.type === "diary") {
    if (tab === "正卷") return renderDiaryOverview(plugin, parent, data);
    if (tab === "执行") return renderDiaryExecution(parent, data.day);
  }
}

export function renderProjectData(plugin: SmartHomepagePlugin, parent: HTMLElement, data: ProjectDossierData, selectedPlotMode: "trend" | "daily" = "trend", selectedChartStyle?: ProjectMetricChartStyle, options: { readOnly?: boolean } = {}): void {
  const evaluations = data.project.metricEvaluations;
  const section = parent.createDiv("sws-project-data-tab");
  if (!evaluations.length) {
    const empty = section.createDiv("sws-project-data-empty");
    empty.createDiv({ text: "尚未建立项目指标。", cls: "smart-homepage-empty" });
    if (!options.readOnly) createButton(empty, { text: "+ 新建指标", className: "mod-cta", onClick: () => plugin.openProjectMetricEditor(data.project, null) });
    return;
  }
  const selectedId = plugin.getDossierMetricSelection(data.project.file, evaluations[0]!.metric.id);
  const evaluation = evaluations.find((item) => item.metric.id === selectedId) ?? evaluations[0]!;
  const range = plugin.getDossierMetricRange(data.project.file);
  const series = buildMetricTimeSeries(evaluation.metric, evaluation.records, range);
  const layout = section.createDiv("sws-project-data-layout sws-project-v6-analysis");
  // Plot and records share the available width; sparse records never stretch the plot vertically.
  const main = layout.createDiv("sws-project-data-main sws-project-v6-main");
  const toolbar = createToolbar(main, { label: "项目指标操作", className: "sws-project-data-toolbar sws-project-v6-toolbar" });
  toolbar.createEl("h3", { text: evaluation.metric.name });
  if (!options.readOnly && evaluation.metric.focusAutoTrack) {
    createIconButton(toolbar, {
      icon: "play", label: "为此指标开始专注计时",
      className: "sws-project-metric-focus-start",
      onClick: () => plugin.openFocusLauncher({
        kind: "project", projectId: data.project.stableId,
        metricId: evaluation.metric.id, projectNameSnapshot: data.project.name
      }, evaluation.metric.name)
    });
  }
  if (!options.readOnly) {
    const more = createIconButton(toolbar, { icon: "ellipsis", label: "指标操作", className: "sws-project-data-more" });
    more.addEventListener("click", (event) => {
      const menu = new Menu();
      menu.addItem((item) => item.setTitle("新建指标").setIcon("plus").onClick(() => plugin.openProjectMetricEditor(data.project, null)));
      menu.addItem((item) => item.setTitle("编辑当前指标").setIcon("pencil").onClick(() => plugin.openProjectMetricEditor(data.project, evaluation.metric)));
      menu.showAtMouseEvent(event);
    });
  }
  if (evaluations.length > 1) {
    const metrics = main.createDiv("sws-project-v6-metric-tabs");
    evaluations.forEach((item) => {
      const selected = item.metric.id === evaluation.metric.id;
      const button = createButton(metrics, {
        text: item.metric.name, className: selected ? "is-active" : "", pressed: selected,
        onClick: () => plugin.setDossierMetricSelection(data.project.file, item.metric.id)
      });
      button.setAttr("aria-current", selected ? "true" : "false");
    });
  }
  const summary = main.createDiv("sws-project-v6-summary");
  renderMetricHeadline(summary, evaluation, series, range);
  const { metric, value } = evaluation;
  // Only a positive >= target admits an honest bounded completion ratio.
  if (metric.comparator === ">=" && metric.target !== null && metric.target > 0 && value !== null) {
    const progress = summary.createDiv("sws-project-v6-progress");
    const pct = Math.max(0, Math.min(100, value / metric.target * 100));
    const track = progress.createDiv("sws-project-v6-progress-track");
    track.setAttr("role", "progressbar");
    track.setAttr("aria-label", metric.name + "目标进度");
    track.setAttr("aria-valuemin", "0");
    track.setAttr("aria-valuemax", "100");
    track.setAttr("aria-valuenow", String(Math.round(pct)));
    track.createDiv("sws-project-v6-progress-fill").style.width = pct + "%";
    progress.createDiv({ text: Math.round(pct) + "% 已达成", cls: "sws-project-v6-progress-caption" });
  }
  const columns = main.createDiv("sws-project-v6-columns");
  const card = columns.createDiv("sws-project-v6-chart-card");
  const cardHeader = card.createDiv("sws-project-v6-chart-head");
  cardHeader.createEl("h3", { text: "变化趋势" });
  const ranges = createToolbar(cardHeader, { label: "指标时间范围", className: "sws-project-data-ranges" });
  ([[7, "7天"], [30, "30天"], [90, "90天"], ["all", "全部"]] as Array<[MetricSeriesRange, string]>).forEach(([v, label]) => {
    createButton(ranges, { text: label, className: range === v ? "is-active" : undefined,
      pressed: range === v, onClick: () => plugin.setDossierMetricRange(data.project.file, v) });
  });
  const supportsDaily = metric.dataKind === "record" && metric.aggregate === "sum";
  const plotControls = card.createDiv("sws-project-v6-plot-controls");
  const modeControls = supportsDaily ? plotControls.createDiv("sws-project-v6-plot-data-controls") : null;
  const chartStyleControls = plotControls.createDiv({ cls: "sws-project-v6-chart-style-controls", attr: { role: "group", "aria-label": "图表样式" } });
  const plot = card.createDiv("sws-project-v6-plot");
  const plotModes: Array<"trend" | "daily"> = supportsDaily ? ["trend", "daily"] : ["trend"];
  const rootTab = section;
  let activeMode: "trend" | "daily" = selectedPlotMode === "daily" && supportsDaily ? "daily" : "trend";
  const plottedSampleCount = new Set(series.raw.map((point) => point.date)).size;
  let activeChartStyle: ProjectMetricChartStyle = selectedChartStyle ?? defaultProjectMetricChartStyle(plottedSampleCount);
  let hasManualChartStyle = selectedChartStyle !== undefined;
  const chartStyleButtons: HTMLButtonElement[] = [];
  const repaintPlot = () => {
    rootTab.dataset.metricPlotMode = activeMode;
    rootTab.dataset.metricChartStyle = activeChartStyle;
    rootTab.dataset.metricChartStyleOverride = String(hasManualChartStyle);
    rootTab.dataset.metricChartMetricId = metric.id;
    plot.empty();
    renderDetailedMetricChart(plot, evaluation, projectMetricPlotSeries(series, metric.aggregate, activeMode), plugin.settings, activeMode, activeChartStyle);
  };
  if (supportsDaily && modeControls) {
    for (const mode of plotModes) {
      const button = createButton(modeControls, {
        text: mode === "trend" ? "累计趋势" : "每日投入",
        className: mode === activeMode ? "is-active" : "", pressed: mode === activeMode,
        onClick: () => {
          activeMode = mode;
          for (const el of Array.from(modeControls.querySelectorAll("button"))) {
            const selected = el === button;
            el.toggleClass("is-active", selected);
            el.setAttr("aria-pressed", String(selected));
          }
          repaintPlot();
        }
      });
    }
  }
  for (const style of ["dot-bar", "dot-line"] as const) {
    const button = createButton(chartStyleControls, {
      text: style === "dot-bar" ? "点柱" : "点线",
      className: style === activeChartStyle ? "is-active" : "",
      pressed: style === activeChartStyle,
      onClick: () => {
        activeChartStyle = style;
        hasManualChartStyle = true;
        chartStyleButtons.forEach((el) => {
          const selected = el === button;
          el.toggleClass("is-active", selected);
          el.setAttr("aria-pressed", String(selected));
        });
        repaintPlot();
      }
    });
    chartStyleButtons.push(button);
  }
  const side = columns.createEl("aside", { cls: "sws-project-v6-side", attr: { "aria-label": "指标记录与计算" } });
  const recordWrap = side.createDiv("sws-project-v6-records");
  const recordHeader = recordWrap.createDiv("sws-project-v6-record-head");
  recordHeader.createEl("h3", { text: "最近记录" });
  if (!options.readOnly) createButton(recordHeader, { text: "+ 记录", className: "sws-project-v4-quiet-link", onClick: () =>
    plugin.openProjectMetricRecord(data.project, metric) });
  renderMetricRecords(plugin, recordWrap, data, evaluation);
  const recordsCount = new Set(buildMetricTimeSeries(metric, evaluation.records, "all").raw.map((record) => record.date)).size;
  if (recordsCount > 3) {
    const expanded = plugin.isDossierMetricRecordsExpanded?.(data.project.file) ?? false;
    createButton(recordWrap, {
      text: expanded ? "收起记录 ↑" : "全部记录 →", className: "sws-project-v6-show-records",
      onClick: () => plugin.setDossierMetricRecordsExpanded?.(data.project.file, !expanded)
    });
  }
  renderMetricCalculationDetails(side, evaluation, series, range);
  repaintPlot();
}

/** Repaint only the cached Project Data panel for view-state changes. */
export function patchProjectDataPanel(plugin: SmartHomepagePlugin, root: HTMLElement, file: TFile): boolean {
  const current = root.querySelector<HTMLElement>(".sws-project-data-tab");
  const dossierProject = plugin.lastDossierData?.type === "project" && plugin.lastDossierData.project.file.path === file.path
    ? plugin.lastDossierData.project
    : null;
  const project = dossierProject ?? plugin.lastProjectWorkspaceData?.projects.find((item) => item.file.path === file.path)
    ?? plugin.lastDispatchData?.projects.find((item) => item.file.path === file.path);
  if (!current || !project || plugin.workspaceLevel !== "dossiers") return false;
  const scroller = root.closest<HTMLElement>(".view-content") ?? root.parentElement;
  const scrollTop = scroller?.scrollTop ?? 0;
  const staging = document.createElement("div");
  const fallbackMetricId = project.metricEvaluations[0]?.metric.id ?? "";
  const selectedMetricId = plugin.getDossierMetricSelection(file, fallbackMetricId);
  const effectiveMetricId = project.metricEvaluations.find((item) => item.metric.id === selectedMetricId)?.metric.id ?? fallbackMetricId;
  const sameMetric = current.dataset.metricChartMetricId === effectiveMetricId;
  const storedStyle = current.dataset.metricChartStyle;
  const selectedChartStyle = sameMetric && current.dataset.metricChartStyleOverride === "true"
    && (storedStyle === "dot-bar" || storedStyle === "dot-line") ? storedStyle : undefined;
  renderProjectData(plugin, staging, { type: "project", project, parent: null, children: [], related: [], source: "" },
    current.dataset.metricPlotMode === "daily" ? "daily" : "trend", selectedChartStyle);
  const fresh = staging.firstElementChild;
  if (!fresh) return false;
  current.replaceChildren(...Array.from(fresh.childNodes));
  current.dataset.metricPlotMode = (fresh as HTMLElement).dataset.metricPlotMode ?? "trend";
  current.dataset.metricChartStyle = (fresh as HTMLElement).dataset.metricChartStyle ?? "";
  current.dataset.metricChartStyleOverride = (fresh as HTMLElement).dataset.metricChartStyleOverride ?? "false";
  current.dataset.metricChartMetricId = (fresh as HTMLElement).dataset.metricChartMetricId ?? "";
  if (scroller) scroller.scrollTop = scrollTop;
  return true;
}

/** A sum with all-history window and explicit baseline has a meaningful
 * initial value. Rolling sums without samples do not. */
function projectMetricValueLabel(evaluation: NumericMetricEvaluation): string {
  const cumulative = evaluation.metric.dataKind === "record"
    && evaluation.metric.aggregate === "sum"
    && evaluation.metric.window.kind === "all-history"
    && evaluation.metric.baseline !== null;
  if (evaluation.value === null && !cumulative) return "暂无记录";
  return `${evaluation.coverageComplete ? "" : "≈ "}${formatMetricValue(evaluation.value ?? evaluation.metric.baseline!, evaluation.metric.unit)}`;
}

function renderMetricHeadline(parent: HTMLElement, evaluation: NumericMetricEvaluation, series: MetricTimeSeries, range: MetricSeriesRange): void {
  const headline = parent.createDiv("sws-project-data-headline");
  const current = headline.createDiv("sws-project-data-current");
  current.createEl("strong", { text: evaluation.value === null ? "—" : `${evaluation.coverageComplete ? "" : "≈ "}${formatMetricValue(evaluation.value, evaluation.metric.unit)}` });
  const coverage = evaluation.coverage
    ? `${evaluation.coverageComplete ? "覆盖完整" : "暂定"} ${evaluation.coverage.coveredDays}/${evaluation.coverage.requiredDays} 天`
    : "";
  // The metric name above already supplies the context; keep only genuinely
  // incomplete coverage visible, with the calculation rule in its disclosure.
  if (coverage && !evaluation.coverageComplete) current.createSpan({ text: coverage, cls: "sws-project-data-coverage is-provisional" });
  const facts = headline.createDiv("sws-project-data-frontline");
  const target = facts.createDiv();
  target.createSpan({ text: "目标" });
  target.createEl("strong", { text: formatMetricTarget(evaluation.metric) });
  const gap = facts.createDiv();
  gap.createSpan({ text: metricGapLabel(evaluation) });
  gap.createEl("strong", { text: metricGapValue(evaluation), cls: evaluation.strictSatisfied ? "is-satisfied" : "" });
  const trend = facts.createDiv();
  const additive = evaluation.metric.dataKind === "record" && evaluation.metric.aggregate === "sum";
  trend.createSpan({ text: additive ? (range === "all" ? "全期新增" : `${range}日新增`) : (range === "all" ? "全期" : `${range}日`) });
  trend.createEl("strong", { text: additive
    ? (series.raw.length ? formatMetricValue(series.raw.reduce((total, record) => total + record.value, 0), evaluation.metric.unit) : "—")
    : metricTrendLabel(series.change, evaluation.metric.unit) });
}

function renderMetricCalculationDetails(parent: HTMLElement, evaluation: NumericMetricEvaluation, series: MetricTimeSeries, range: MetricSeriesRange): void {
  const details = parent.createEl("details", { cls: "sws-project-data-calculation" });
  details.createEl("summary", { text: "指标详情与计算说明" });
  details.createDiv({ text: metricRuleSummary(evaluation.metric), cls: "smart-homepage-muted sws-project-data-rule" });
  const strip = details.createDiv("sws-project-data-summary");
  summaryValue(strip, "初始值", evaluation.metric.baseline === null ? "需确认" : formatMetricValue(evaluation.metric.baseline, evaluation.metric.unit), evaluation.metric.baseline === null ? "is-warning" : "");
  summaryValue(strip, "原始进度", evaluation.rawProgress === null ? "—" : `${Math.round(evaluation.rawProgress)}%`);
  summaryValue(strip, "整体贡献", evaluation.contribution === null || evaluation.metric.weight <= 0 ? "不参与" : `${Math.round(evaluation.contribution)}% × ${formatNumber(evaluation.metric.weight)}`);
  if (evaluation.coverage) summaryValue(strip, "窗口覆盖", `${evaluation.coverageComplete ? "完整 · " : "暂定 · "}${evaluation.coverage.coveredDays}/${evaluation.coverage.requiredDays} 天`, evaluation.coverageComplete ? "" : "is-warning");
  summaryValue(strip, "最新原始记录", series.latestRawValue === null ? "—" : formatMetricValue(series.latestRawValue, evaluation.metric.unit), "is-latest");
  summaryValue(strip, range === "all" ? "全期变化" : `${range}日变化`, series.change === null ? "—" : formatMetricDelta(series.change, evaluation.metric.unit));
}

function metricGapLabel(evaluation: NumericMetricEvaluation): string {
  const { metric, value } = evaluation;
  if (value === null || metric.target === null) return "目标差距";
  if (evaluation.satisfied) return "目标状态";
  if (metric.comparator === ">=") return "尚差目标";
  if (metric.comparator === "<=") return "超出目标";
  if (metric.targetMax === null) return "目标差距";
  return value < Math.min(metric.target, metric.targetMax) ? "低于区间" : "高于区间";
}

function metricGapValue(evaluation: NumericMetricEvaluation): string {
  const { metric, value } = evaluation;
  if (value === null || metric.target === null) return "—";
  if (evaluation.satisfied) return "已达目标";
  const gap = metric.comparator === ">=" ? metric.target - value
    : metric.comparator === "<=" ? value - metric.target
      : value < Math.min(metric.target, metric.targetMax ?? metric.target)
        ? Math.min(metric.target, metric.targetMax ?? metric.target) - value
        : value - Math.max(metric.target, metric.targetMax ?? metric.target);
  return formatMetricValue(Math.max(0, gap), metric.unit);
}

function metricTrendLabel(change: number | null, unit: string): string {
  if (change === null) return "变化不足";
  if (change === 0) return `→ ${formatMetricValue(0, unit)}`;
  return `${change > 0 ? "↑" : "↓"} ${formatMetricValue(Math.abs(change), unit)}`;
}

function summaryValue(parent: HTMLElement, label: string, value: string, className = ""): void {
  const item = parent.createDiv(className);
  item.createSpan({ text: label });
  item.createEl("strong", { text: value });
}

function projectChartGeometry(mode: SmartProjectChartMode): { width: number; height: number; maxWidth: number } {
  if (mode === "compact") return { width: 920, height: 330, maxWidth: 980 };
  if (mode === "emphasis") return { width: 1080, height: 500, maxWidth: 1320 };
  return { width: 1000, height: 420, maxWidth: 1160 };
}

type ProjectMetricPlotMode = "trend" | "daily";

/** Build one visual point per day from the canonical records, without
 * modifying their storage or mixing daily deltas and cumulative totals. */
export function projectMetricPlotSeries(source: MetricTimeSeries, aggregate: string, mode: ProjectMetricPlotMode): MetricTimeSeries {
  const map = new Map<string, MetricTimeSeries["raw"][number]>();
  if (mode === "daily") {
    const count = new Map<string, number>();
    for (const point of source.raw) {
      const previous = map.get(point.date);
      const n = count.get(point.date) ?? 0;
      count.set(point.date, n + 1);
      const value = aggregate === "sum" ? (previous?.value ?? 0) + point.value
        : aggregate === "average" ? ((previous?.value ?? 0) * n + point.value) / (n + 1)
        : aggregate === "min" ? Math.min(previous?.value ?? point.value, point.value)
        : aggregate === "max" ? Math.max(previous?.value ?? point.value, point.value)
        : point.value;
      map.set(point.date, { date: point.date, value });
    }
  } else {
    for (const point of (source.judgedEqualsRaw ? source.raw : source.judged))
      map.set(point.date, { date: point.date, value: point.value });
  }
  const raw = [...map.values()];
  return { ...source, raw, judged: [], judgedEqualsRaw: true,
    target: mode === "daily" ? { kind: "none" } : source.target,
    latestRawValue: raw.at(-1)?.value ?? null, sampleCount: raw.length };
}

function renderDetailedMetricChart(parent: HTMLElement, evaluation: NumericMetricEvaluation, series: MetricTimeSeries, settings: SmartHomepageSettings, mode: ProjectMetricPlotMode | undefined, chartStyle: ProjectMetricChartStyle): void {
  const shell = parent.createDiv("sws-project-data-chart-shell");
  if (!series.raw.length) { shell.createDiv({ text: "暂无记录", cls: "smart-homepage-empty" }); return; }
  const density = metricChartDensity(series.raw.length);
  const geometry = projectChartGeometry(settings.projectChartMode);
  const chartMaxWidth = density.density === "single" ? Math.min(geometry.maxWidth, 660)
    : density.density === "sparse" ? Math.min(geometry.maxWidth, 880)
      : geometry.maxWidth;
  shell.addClass(`is-${density.density}`);
  shell.addClass(`is-mode-${settings.projectChartMode}`);
  shell.addClass(`is-chart-${chartStyle}`);
  shell.style.setProperty("--sws-chart-max-width", `${chartMaxWidth}px`);
  shell.style.setProperty("--sws-chart-aspect", `${geometry.width} / ${geometry.height}`);
  shell.style.setProperty("--sws-chart-point-radius", `${settings.projectChartPointSize}px`);
  shell.style.setProperty("--sws-chart-latest-radius", `${settings.projectChartPointSize + 1}px`);
  shell.style.setProperty("--sws-chart-primary-line-width", `${settings.projectChartPrimaryLineWidth}px`);
  shell.style.setProperty("--sws-chart-raw-opacity", `${settings.projectChartRawStrength / 100}`);
  shell.style.setProperty("--sws-chart-raw-line-width", `${0.8 + settings.projectChartRawStrength / 50}px`);
  shell.style.setProperty("--sws-chart-dense-opacity", `${Math.min(0.22, settings.projectChartRawStrength / 180)}`);
  shell.style.setProperty("--sws-chart-text-size", `${settings.projectChartTextSize}px`);
  shell.style.setProperty("--sws-chart-target-opacity", `${settings.projectChartTargetStrength / 100}`);
  shell.style.setProperty("--sws-chart-target-line-width", `${0.8 + settings.projectChartTargetStrength / 70}px`);
  const caption = shell.createDiv("sws-project-data-chart-caption");
  if (mode || series.judgedEqualsRaw) {
    caption.createSpan({ text: mode === "daily" ? "每日合计" : mode === "trend" && evaluation.metric.aggregate === "sum" ? "累计趋势" : mode === "trend" ? "指标趋势" : "原始记录", cls: "is-primary" });
  } else {
    caption.createSpan({ text: evaluation.metric.aggregate === "sum" ? "累计趋势" : "指标趋势", cls: "is-primary" });
    caption.createSpan({ text: "每日记录", cls: "is-secondary" });
  }
  const values = [...series.raw.map((point) => point.value), ...series.judged.map((point) => point.value)];
  const scale = computeNiceMetricScale(values, series.target, 5);
  const marker = metricMarkerPolicy(series.raw.length);
  const { width, height } = geometry;
  const left = 72, right = width - 34, top = 48, bottom = height - 58;
  const dates = series.raw.map((point) => point.date);
  const x = (date: string) => metricDatePosition(date, dates, left, right);
  const y = (value: number) => bottom - (value - scale.min) / Math.max(1e-9, scale.max - scale.min) * (bottom - top);
  const svg = shell.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `${evaluation.metric.name}，${series.raw.length}条记录，${chartStyle === "dot-bar" ? "点柱图" : "点线图"}`);
  shell.appendChild(svg);
  const tooltip = shell.createDiv("sws-project-data-tooltip");
  tooltip.hidden = true;
  const element = (name: string, attrs: Record<string, string>) => {
    const node = shell.ownerDocument.createElementNS("http://www.w3.org/2000/svg", name);
    Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
    svg.appendChild(node);
    return node;
  };
  if (evaluation.metric.unit.trim()) {
    const unit = element("text", { x: String(left), y: "24", class: "sws-metric-axis-unit" });
    unit.textContent = `单位：${evaluation.metric.unit.trim()}`;
  }
  if (density.density !== "single") {
    scale.ticks.forEach((value) => {
      const yy = y(value);
      element("line", { x1: String(left), x2: String(right), y1: String(yy), y2: String(yy), class: "sws-metric-guide" });
      const label = element("text", { x: String(left - 10), y: String(yy + 4), class: "sws-metric-y-label", "text-anchor": "end" });
      label.textContent = formatMetricTick(value, scale.precision);
    });
  }
  if (scale.targetOnScale && series.target.kind === "band") element("rect", { x: String(left), y: String(y(series.target.max)), width: String(right - left), height: String(Math.max(2, y(series.target.min) - y(series.target.max))), class: "sws-metric-target-band" });
  if (scale.targetOnScale && series.target.kind === "line") element("line", { x1: String(left), x2: String(right), y1: String(y(series.target.value)), y2: String(y(series.target.value)), class: "sws-metric-target-line" });
  if (scale.targetOnScale && series.target.kind !== "none") {
    const targetValue = series.target.kind === "line" ? series.target.value : series.target.max;
    const label = element("text", { x: String(right - 4), y: String(Math.max(top + 12, y(targetValue) - 7)), class: "sws-metric-target-label", "text-anchor": "end" });
    label.textContent = `目标 ${formatMetricTarget(evaluation.metric)}`;
  } else if (scale.targetDirection) {
    const cue = element("text", { x: String(right - 4), y: String(scale.targetDirection === "below" ? bottom - 9 : top + 15), class: "sws-metric-target-cue", "text-anchor": "end" });
    cue.textContent = `${scale.targetDirection === "below" ? "↓" : "↑"} 目标 ${formatMetricTarget(evaluation.metric)}`;
  }
  const path = (points: Array<{ date: string; value: number }>, cls: string) => {
    if (points.length < 2) return;
    element("polyline", { points: points.map((point) => `${x(point.date)},${y(point.value)}`).join(" "), class: cls });
  };
  if (chartStyle === "dot-bar") {
    series.raw.forEach((point, index) => {
      const latest = index === series.raw.length - 1;
      element("line", {
        x1: String(x(point.date)), x2: String(x(point.date)),
        y1: String(y(point.value)), y2: String(bottom),
        class: `sws-metric-point-stem${latest ? " is-latest" : ""}`
      });
    });
  } else if (series.judgedEqualsRaw) path(series.raw, "sws-metric-raw-line is-primary");
  else {
    path(series.raw, "sws-metric-raw-line is-secondary");
    path(series.judged, "sws-metric-judged-line is-primary");
    series.judged.forEach((point, index) => {
      const latest = index === series.judged.length - 1;
      element("circle", { cx: String(x(point.date)), cy: String(y(point.value)), r: String(latest ? marker.latestRadius : marker.ordinaryRadius), opacity: String(latest ? 1 : marker.ordinaryOpacity), class: `sws-metric-judged-point is-primary is-density-${marker.density}${latest ? " is-latest" : ""}`, "aria-hidden": "true" });
    });
  }
  const judgedByDate = new Map(series.judged.map((point) => [point.date, point.value]));
  let lockedDate: string | null = null;
  const hideTooltip = () => { if (!lockedDate) tooltip.hidden = true; };
  const showTooltip = (point: MetricTimeSeries["raw"][number], anchor: SVGCircleElement, locked = false) => {
    if (locked) lockedDate = point.date;
    tooltip.empty();
    tooltip.createEl("strong", { text: point.date });
    tooltip.createDiv({ text: `${mode === "daily" ? "当日" : mode === "trend" ? "指标" : "原始"}：${formatMetricValue(point.value, evaluation.metric.unit)}` });
    const judged = judgedByDate.get(point.date);
    if (judged !== undefined) tooltip.createDiv({ text: `${metricJudgmentLabel(evaluation.metric)}：${formatMetricValue(judged, evaluation.metric.unit)}` });
    if (point.note) {
      const note = readableMetricRecordNote(point.note);
      if (note) tooltip.createDiv({ text: `备注：${note}` });
    }
    tooltip.hidden = false;
    tooltip.toggleClass("is-locked", Boolean(lockedDate));
    tooltip.setCssStyles({ visibility: "hidden" });
    const shellBounds = shell.getBoundingClientRect();
    const anchorBounds = anchor.getBoundingClientRect();
    const gap = 9;
    const preferredLeft = anchorBounds.left + anchorBounds.width / 2 - shellBounds.left + gap;
    const preferredTop = anchorBounds.top - shellBounds.top - tooltip.offsetHeight - gap;
    const leftPosition = Math.max(8, Math.min(preferredLeft, shell.clientWidth - tooltip.offsetWidth - 8));
    const topPosition = preferredTop >= 8 ? preferredTop : anchorBounds.bottom - shellBounds.top + gap;
    tooltip.style.left = `${leftPosition}px`;
    tooltip.style.top = `${Math.max(8, Math.min(topPosition, shell.clientHeight - tooltip.offsetHeight - 8))}px`;
    tooltip.style.removeProperty("visibility");
  };
  series.raw.forEach((point, index) => {
    const latest = index === series.raw.length - 1;
    const circle = element("circle", { cx: String(x(point.date)), cy: String(y(point.value)), r: String(latest ? marker.latestRadius : marker.ordinaryRadius), opacity: String(latest ? 1 : marker.ordinaryOpacity), class: `sws-metric-raw-point${series.judgedEqualsRaw ? " is-primary" : " is-secondary"} is-density-${marker.density}${latest ? " is-latest" : ""}`, tabindex: "0", "aria-label": `${point.date}，原始 ${formatMetricValue(point.value, evaluation.metric.unit)}` }) as SVGCircleElement;
    circle.addEventListener("pointerenter", () => { if (!lockedDate) showTooltip(point, circle); });
    circle.addEventListener("focus", () => { if (!lockedDate) showTooltip(point, circle); });
    circle.addEventListener("pointerleave", hideTooltip);
    circle.addEventListener("blur", hideTooltip);
    circle.addEventListener("click", (event) => { event.stopPropagation(); showTooltip(point, circle, true); });
    circle.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); showTooltip(point, circle, true); }
      if (event.key === "Escape") { lockedDate = null; tooltip.hidden = true; }
    });
  });
  svg.addEventListener("pointerleave", hideTooltip);
  svg.addEventListener("click", (event) => { if (event.target === svg) { lockedDate = null; tooltip.hidden = true; } });
  if (density.density === "single") {
    const point = series.raw[0]!;
    const valueLabel = element("text", { x: String(x(point.date) + 11), y: String(y(point.value) - 11), class: "sws-metric-single-label" });
    valueLabel.textContent = formatMetricValue(point.value, evaluation.metric.unit);
  }
  const tickLayer = element("g", { class: "sws-metric-x-ticks" });
  const renderXTicks = () => {
    tickLayer.replaceChildren();
    const renderedWidth = svg.getBoundingClientRect().width || shell.clientWidth || density.maxWidth || width;
    const minimumGap = Math.max(68, settings.projectChartTextSize * 4.4) * width / Math.max(1, renderedWidth);
    const tickIndices = selectMetricXTicks(series.raw.map((point) => x(point.date)), minimumGap);
    tickIndices.forEach((index) => {
      const point = series.raw[index]!;
      const label = shell.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "text");
      label.setAttribute("x", String(x(point.date)));
      label.setAttribute("y", String(height - 18));
      label.setAttribute("class", "sws-metric-x-label");
      label.setAttribute("text-anchor", index === 0 && series.raw.length > 1 ? "start" : index === series.raw.length - 1 && series.raw.length > 1 ? "end" : "middle");
      label.textContent = point.date.slice(5);
      tickLayer.appendChild(label);
    });
  };
  renderXTicks();
  const ownerWindow = shell.ownerDocument.defaultView;
  const ResizeObserverConstructor = ownerWindow?.ResizeObserver;
  if (ResizeObserverConstructor && ownerWindow) {
    let resizeFrame = 0;
    let pendingWidth = svg.getBoundingClientRect().width;
    let lastRenderedWidth = pendingWidth;
    const observer = new ResizeObserverConstructor((entries) => {
      if (!svg.isConnected) {
        observer.disconnect();
        if (resizeFrame) ownerWindow.cancelAnimationFrame(resizeFrame);
        resizeFrame = 0;
        return;
      }
      const width = entries[entries.length - 1]?.contentRect.width ?? svg.getBoundingClientRect().width;
      if (!width || Math.abs(width - lastRenderedWidth) < 1) return;
      pendingWidth = width;
      if (resizeFrame) return;
      resizeFrame = ownerWindow.requestAnimationFrame(() => {
        resizeFrame = 0;
        if (Math.abs(pendingWidth - lastRenderedWidth) < 1) return;
        lastRenderedWidth = pendingWidth;
        renderXTicks();
      });
    });
    observer.observe(svg);
  }
}

/** One compact card per calendar day. Preserve every canonical source row in
 * an expandable detail; this projection never merges or edits stored records. */
function renderMetricRecords(plugin: SmartHomepagePlugin, parent: HTMLElement, data: ProjectDossierData, evaluation: NumericMetricEvaluation): void {
  const section = parent.createDiv("sws-project-data-records");
  const expanded = plugin.isDossierMetricRecordsExpanded?.(data.project.file) ?? false;
  const records = [...buildMetricTimeSeries(evaluation.metric, evaluation.records, "all").raw].reverse();
  const byDate = new Map<string, typeof records>();
  for (const record of records) {
    const day = byDate.get(record.date) ?? [];
    day.push(record);
    byDate.set(record.date, day);
  }
  const days = [...byDate.entries()];
  const visibleDays = expanded ? days : days.slice(0, 3);
  if (!visibleDays.length) section.createDiv({ text: "暂无原始记录。", cls: "smart-homepage-empty" });
  visibleDays.forEach(([date, day]) => {
    const values = day.map((entry) => entry.value);
    const aggregate = evaluation.metric.aggregate;
    const value = aggregate === "sum" ? values.reduce((sum, v) => sum + v, 0)
      : aggregate === "average" ? values.reduce((sum, v) => sum + v, 0) / values.length
        : aggregate === "max" ? Math.max(...values)
          : aggregate === "min" ? Math.min(...values) : values[0]!;
    const notes = day.map((record) => readableMetricRecordNote(record.note?.trim() ?? ""));
    const hasDetails = day.length > 1 || notes.some(Boolean);
    const wrapper = hasDetails
      ? section.createEl("details", { cls: "sws-project-data-record-disclosure" })
      : section.createDiv("sws-project-data-record-disclosure");
    const row = hasDetails
      ? wrapper.createEl("summary", { cls: "sws-project-data-record-row" })
      : wrapper.createDiv("sws-project-data-record-row");
    row.createSpan({ text: date.slice(5) });
    row.createEl("strong", { text: formatMetricValue(value, evaluation.metric.unit) });
    if (hasDetails) {
      row.createSpan({ text: day.length > 1 ? `${day.length} 条` : "详情", cls: "sws-project-v5-record-toggle" });
      const sources = wrapper.createDiv("sws-project-v6-record-sources");
      day.forEach((record, index) => {
        const source = sources.createDiv("sws-project-v6-record-source");
        if (day.length > 1) source.createSpan({ text: formatMetricValue(record.value, evaluation.metric.unit) });
        if (notes[index]) source.createDiv({ text: notes[index], cls: "sws-project-v5-record-note" });
      });
    } else {
      row.createSpan({ text: "", cls: "sws-project-v5-record-toggle is-empty", attr: { "aria-hidden": "true" } });
    }
  });
}

/** Presentation only. Technical session keys are still preserved in storage. */
function readableMetricRecordNote(note: string): string {
  return note
    .replace(/(?:session(?:Id)?|会话\s*(?:ID|标识)?)\s*[:：#]?\s*[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "")
    .replace(/[，,]\s*[）)]/g, "）")
    .replace(/[（(]\s*[）)]/g, "")
    .replace(/[，,]\s*$/g, "")
    .trim();
}

/** A project-scoped split for the two components of overall progress. */
class ProjectProgressWeightsModal extends Modal {
  private metricPercent: number;
  private busy = false;

  constructor(
    app: App,
    initial: ProjectOverallWeights,
    private readonly onSave: (weights: ProjectOverallWeights) => Promise<void>
  ) {
    super(app);
    const metrics = Number.isFinite(initial.metrics) ? Math.max(0, initial.metrics) : 0.7;
    const todos = Number.isFinite(initial.todos) ? Math.max(0, initial.todos) : 0.3;
    const total = metrics + todos;
    const ratio = total > 0 ? metrics / total : 0.7;
    this.metricPercent = Math.max(0, Math.min(100, Math.round(ratio * 20) * 5));
  }

  onOpen(): void {
    this.modalEl.addClass("sws-project-progress-weights-modal");
    this.contentEl.empty();
    this.contentEl.addClass("sws-project-progress-weights-content");
    this.contentEl.createEl("h2", { text: "进度权重" });
    this.contentEl.createEl("p", {
      cls: "sws-project-progress-weights-description",
      text: "调整指标与项目待办对整体进度的贡献比例。修改只影响当前项目。"
    });

    const summary = this.contentEl.createDiv("sws-project-progress-weights-summary");
    const metricCard = summary.createDiv("sws-project-progress-weights-card is-metric");
    metricCard.createSpan({ text: "指标", cls: "sws-project-progress-weights-label" });
    const metricValue = metricCard.createEl("strong", { text: "" });
    const todoCard = summary.createDiv("sws-project-progress-weights-card is-todo");
    todoCard.createSpan({ text: "待办", cls: "sws-project-progress-weights-label" });
    const todoValue = todoCard.createEl("strong", { text: "" });

    const sliderGroup = this.contentEl.createDiv("sws-project-progress-weights-control");
    sliderGroup.createEl("label", { text: "指标占比", attr: { for: "sws-project-metric-weight" } });
    const slider = sliderGroup.createEl("input", {
      type: "range",
      attr: { id: "sws-project-metric-weight", min: "0", max: "100", step: "5", "aria-label": "指标占比" }
    });
    slider.value = String(this.metricPercent);
    const scale = sliderGroup.createDiv("sws-project-progress-weights-scale");
    scale.createSpan({ text: "0% 指标 · 100% 待办" });
    scale.createSpan({ text: "100% 指标 · 0% 待办" });

    const bar = this.contentEl.createDiv("sws-project-progress-weights-bar");
    const metricFill = bar.createDiv("sws-project-progress-weights-bar-metric");
    const todoFill = bar.createDiv("sws-project-progress-weights-bar-todo");
    const updatePreview = (): void => {
      const todoPercent = 100 - this.metricPercent;
      metricValue.setText(`${this.metricPercent}%`);
      todoValue.setText(`${todoPercent}%`);
      slider.value = String(this.metricPercent);
      metricFill.style.width = `${this.metricPercent}%`;
      todoFill.style.width = `${todoPercent}%`;
    };
    slider.addEventListener("input", () => {
      this.metricPercent = Math.max(0, Math.min(100, Number(slider.value) || 0));
      updatePreview();
    });
    updatePreview();

    this.contentEl.createEl("p", {
      cls: "sws-project-progress-weights-note",
      text: "两项权重始终合计 100%。若某一部分暂无可计算数据，整体进度会按当前可用部分重新归一化。"
    });
    const actions = this.contentEl.createDiv("sws-project-progress-weights-actions");
    const cancel = actions.createEl("button", { text: "取消", attr: { type: "button" } });
    const save = actions.createEl("button", { text: "保存权重", cls: "mod-cta", attr: { type: "button" } });
    cancel.addEventListener("click", () => this.close());
    save.addEventListener("click", () => {
      if (this.busy) return;
      this.busy = true;
      save.disabled = true;
      save.setText("保存中…");
      void this.onSave({ metrics: this.metricPercent / 100, todos: (100 - this.metricPercent) / 100 })
        .then(() => this.close())
        .catch((error) => new Notice(error instanceof Error ? error.message : "进度权重保存失败，请重试。", 5000))
        .finally(() => {
          this.busy = false;
          if (save.isConnected) {
            save.disabled = false;
            save.setText("保存权重");
          }
        });
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** An action-first page: the user edits here rather than checks a dashboard. */
export async function renderProjectOverviewV2(plugin: SmartHomepagePlugin, parent: HTMLElement, data: ProjectDossierData): Promise<void> {
  // Prefer the pre-existing canonical owner when the D2 integration gate
  // explicitly provides it. Never touch the old Markdown Todo writer on this
  // path, and never silently create a parallel Store to make Project editable.
  if (plugin.projectCanonicalPresenter?.runtime.projectPort) {
    await renderCanonicalProjectDossier(plugin, parent, data.project, plugin.projectCanonicalPresenter);
    return;
  }
  // A route can be reopened while its optimistic save is still in flight.
  // Hydrate from the shared owner, never a stale project-cache display Map.
  if (data.project.sidecar?.migration?.status === "complete") {
    await waitForProjectTodoDisplaySave(plugin.app, data.project.stableId);
    const sidecar = await readProjectSidecar(plugin.app, data.project.stableId);
    if (sidecar) data.project.sidecar = sidecar;
  }
  let confirmedDisplayState = copyProjectTodoDisplayState(data.project.sidecar?.todoDisplay);
  let displayState = copyProjectTodoDisplayState(confirmedDisplayState);
  identifyProjectTodoDisplayItems(data.project.projectTodos, displayState);
  const root = parent.createDiv("sws-project-v4-grid sws-project-v4-overview");
  const primary = root.createDiv("sws-project-v4-primary");
  const secondary = root.createEl("aside", { cls: "sws-project-v4-secondary", attr: { "aria-label": "项目概况" } });
  const projectTaskInspectorHost = secondary.createDiv("sws-r1-project-inspector");
  projectTaskInspectorHost.hidden = true;
  // Quick compose comes first, before the todo list.
  const entry = primary.createDiv("sws-project-quiet-entry sws-project-v4-compose");
  entry.createSpan({ text: "待办", cls: "sws-project-v4-compose-kind" });
  const input = entry.createEl("input", { type: "text", placeholder: "添加一条项目待办…", attr: { "aria-label": "添加项目待办" } });
  const submit = createIconButton(entry, { icon: "arrow-up", label: "添加待办" });
  // A preview is never written to the Project owner or reused as a persisted task.
  // The input stays mounted and enabled even when multiple writes are queued.
  const pendingHost = primary.createDiv("sws-project-v4-pending-list");
  const queuedInteractionIds: number[] = [];
  const queue = new TodayQuickAddQueue<void>(async title => {
    const interactionId = queuedInteractionIds.shift();
    if (interactionId) plugin.renderInstrumentation.markInteractionPhase(interactionId, "queue-start");
    await addProjectTodoTitle(plugin, data, title, false, () => renderTodoRows(), interactionId);
  });
  const enqueueTitle = (title: string) => {
    const row = pendingHost.createDiv("sws-project-v4-pending-row");
    row.createSpan({ cls: "sws-project-v4-pending-title", text: title });
    const retry = row.createEl("button", { text: "重试", attr: { type: "button", "aria-label": `重试创建：${title}` } });
    retry.hidden = true;
    const interactionId = plugin.renderInstrumentation.beginInteraction("project", "quick-add");
    queuedInteractionIds.push(interactionId);
    plugin.renderInstrumentation.markInteractionPhase(interactionId, "optimistic");
    void queue.enqueue(title).then(() => {
      row.remove(); // Owner callback already projected the saved task into the list.
      plugin.renderInstrumentation.finishInteraction(interactionId, "success");
    }).catch(error => {
      plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-start");
      row.addClass("is-failed");
      retry.hidden = false;
      plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-end");
      plugin.renderInstrumentation.finishInteraction(interactionId, "error");
      new Notice(error instanceof Error ? error.message : "添加失败，请重试。");
    });
    retry.addEventListener("click", () => {
      row.remove();
      enqueueTitle(title);
      input.focus({ preventScroll: true });
    });
  };
  let composing = false;
  const save = () => {
    if (composing) return;
    const title = input.value.trim();
    if (!title || title.length > 500) { input.focus({ preventScroll: true }); return; }
    input.value = "";
    input.focus({ preventScroll: true });
    enqueueTitle(title);
  };
  submit.addEventListener("click", save);
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => { composing = false; });
  input.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    if (event.isComposing || composing) return;
    event.preventDefault();
    save();
  });
  primary.createDiv({ text: "按 Enter 添加待办", cls: "sws-project-v4-compose-help" });
  const tasks = primary.createEl("section", { cls: "sws-project-quiet-section" });

  const tasksHead = tasks.createDiv("sws-project-quiet-heading");
  tasksHead.createEl("h3", { text: "当前待办" });
  const pendingCountBadge = tasksHead.createSpan({ text: String(data.project.projectTodos.filter((item) => !projectTodoItemSatisfied(item)).length), cls: "smart-homepage-muted" });
  const weightedTaskBadge = tasksHead.createSpan({ cls: "smart-homepage-muted sws-r1-project-weighted-progress" });
  const pendingEmpty = tasks.createDiv({ text: "暂无待处理事项", cls: "sws-project-quiet-empty" });
  const taskList = tasks.createDiv("sws-project-quiet-task-list");
  const displayOrders = projectTodoOrdersFromState(displayState);
  let motionBefore: ReadonlyMap<string, { top: number; left: number }> | undefined;
  const orderSave = new OptimisticSave(
    confirmedDisplayState,
    (state) => {
      displayState = copyProjectTodoDisplayState(state);
      // A failed reorder rolls back order only. A concurrent task rename or
      // deletion has its own owner and must not be rolled back with the order.
      Object.assign(displayState.identities, data.project.sidecar.todoDisplay?.identities);
      const orders = projectTodoOrdersFromState(displayState);
      displayOrders.clear();
      orders.forEach((sequence, scope) => displayOrders.set(scope, sequence));
      data.project.sidecar.todoDisplay = copyProjectTodoDisplayState(displayState);
      renderTodoRows(motionBefore);
      motionBefore = undefined;
    },
    async (state) => {
      confirmedDisplayState = await saveProjectTodoDisplayState(plugin.app, data.project.stableId, confirmedDisplayState, state);
      plugin.markWorkspaceCachesDirty(new Set(["projects"]));
    },
    (error) => new Notice(`待办排序保存失败，已恢复上次保存的顺序：${error instanceof Error ? error.message : String(error)}`, 6000)
  );
  const persistOrder = (before: ReadonlyMap<string, { top: number; left: number }>) => {
    motionBefore = before;
    return orderSave.request(projectTodoStateWithOrders(displayState, displayOrders));
  };
  const dragEntries = new Map<ProjectTodoItem, ProjectTodoDragEntry>();
  let completedDisclosure: HTMLDetailsElement | null = null;
  let disposePendingDrag: (() => void) | null = null;
  let disposeCompletedDrag: (() => void) | null = null;
  let progressValueElement: HTMLElement | null = null;
  let progressFillElement: HTMLElement | null = null;
  let progressBreakdownElement: HTMLElement | null = null;
  let pendingCaptionElement: HTMLElement | null = null;
  const syncTodoSummary = (): void => {
    const pendingCount = data.project.projectTodos.filter((item) => !projectTodoItemSatisfied(item)).length;
    pendingCountBadge.setText(String(pendingCount));
    const weightProgress = calculateR1ProjectTaskProgress(data.project.projectTodos, displayState.weights);
    weightedTaskBadge.setText(`任务权重完成度 ${weightProgress.percentage}%`);
    if (progressValueElement) progressValueElement.setText(data.project.overallProgress === null ? "—" : `${Math.round(data.project.overallProgress)}%`);
    if (progressFillElement) progressFillElement.style.width = `${Math.max(0, Math.min(100, data.project.overallProgress ?? 0))}%`;
    if (progressBreakdownElement) {
      const metric = data.project.metricBlockProgress === null ? "—" : `${Math.round(data.project.metricBlockProgress)}%`;
      const todos = data.project.todoBlockProgress === null ? "—" : `${Math.round(data.project.todoBlockProgress)}%`;
      const doneCount = data.project.projectTodos.filter(projectTodoItemSatisfied).length;
      progressBreakdownElement.setText(`指标 ${metric} · 待办 ${todos}（${doneCount}/${data.project.projectTodos.length}）`);
    }
    if (pendingCaptionElement) pendingCaptionElement.setText(`${pendingCount} 项待办未完成`);
  };
  const reorderTodo = (
    siblings: ProjectTodoItem[],
    item: ProjectTodoItem,
    parentKey: string,
    orderScopeKey: string,
    direction: ProjectTodoMoveDirection
  ): void => {
    const before = captureTodoRects(tasks);
    if (!moveProjectTodoDisplayItem(siblings, parentKey, item, direction, displayOrders, orderScopeKey)) return;
    void persistOrder(before);
  };
  let selectedProjectTaskKey: string | null = null;
  const closeProjectInspector = (): void => {
    selectedProjectTaskKey = null;
    projectTaskInspectorHost.hidden = true;
    secondary.removeClass("has-r1-task-inspector");
    taskList.querySelectorAll<HTMLElement>(".sws-project-local-todo.is-selected").forEach(row => row.removeClass("is-selected"));
  };
  const findProjectTask = (list: ProjectTodoItem[], parentKey: string, key: string): ProjectTodoItem | null => {
    for (const item of list) {
      const itemKey = projectTodoDisplayKey(item, parentKey);
      if (itemKey === key) return item;
      const nested = findProjectTask(item.children, itemKey, key);
      if (nested) return nested;
    }
    return null;
  };
  const showSelectedProjectTask = (): void => {
    if (!selectedProjectTaskKey) return; // Empty project state needs no Inspector DOM work.
    const item = findProjectTask(data.project.projectTodos, "root", selectedProjectTaskKey);
    if (!item) { closeProjectInspector(); return; }
    const key = selectedProjectTaskKey;
    const snapshot = copyProjectTodoDisplayState(displayState);
    projectTaskInspectorHost.hidden = false;
    secondary.addClass("has-r1-task-inspector");
    taskList.querySelectorAll<HTMLElement>(".sws-project-local-todo").forEach(row =>
      row.toggleClass("is-selected", row.dataset.r1ProjectTaskKey === key));
    renderR1ProjectTaskInspector(projectTaskInspectorHost, {
      text: item.text, detail: item.detail,
      completed: projectTodoItemSatisfied(item),
      children: item.children
    }, {
      close: closeProjectInspector,
      toggle: () => toggleProjectLocalTodo(plugin, data, item, !projectTodoItemSatisfied(item), () => renderTodoRows()),
      rename: name => mutateProjectTodo(plugin, data,
        source => renameProjectTodo(source, item, name), () => renderTodoRows(), { item, text: name }),
      // Description edits update the owner snapshot without replacing the live textarea.
      updateDetail: description => mutateProjectTodo(plugin, data,
        source => setProjectTodoDetail(source, item, description)),
      toggleChild: (candidate, completed) => {
        const child = item.children.find(value => value === candidate);
        if (!child) return Promise.reject(new Error("子任务已变化，请重新选择"));
        return toggleProjectLocalTodo(plugin, data, child, completed, () => renderTodoRows());
      },
      addChild: async (title, interactionId) => {
        await mutateProjectTodo(plugin, data,
          source => addProjectTodo(source, title, item.completionCondition, item), () => {
            plugin.renderInstrumentation.markInteractionPhase(interactionId ?? 0, "dom-patch-start");
            try { renderTodoRows(); }
            finally { plugin.renderInstrumentation.markInteractionPhase(interactionId ?? 0, "dom-patch-end"); }
          }, undefined, interactionId);
      },
      weight: taskWeight(displayState.weights?.[key]),
      saveWeight: async value => {
        const next = await saveProjectTodoWeight(plugin.app, data.project.stableId, key, value, snapshot);
        data.project.sidecar.todoDisplay = next;
        displayState = copyProjectTodoDisplayState(next);
        plugin.markWorkspaceCachesDirty(new Set(["projects"]));
        renderTodoRows();
      }
    }, plugin);
  };
  const selectProjectTask = (_item: ProjectTodoItem, key: string): void => {
    selectedProjectTaskKey = key;
    showSelectedProjectTask();
  };
  let renderTodoRows: (before?: ReadonlyMap<string, { top: number; left: number }>) => void;
  const attachDrag = (container: HTMLElement): (() => void) => {
    const entries = Array.from(dragEntries.values())
      .filter((entry) => entry.container === container && !entry.item.stableId?.startsWith("pending-"))
      .map((entry) => ({ key: entry.key, item: entry.item }));
    return attachQueueLiveDrag(container, {
      entries,
      rowSelector: ".sws-project-local-todo",
      dragActivationSelector: ".sws-project-todo-copy",
      wholeRow: true,
      groupKey: (item) => {
        const entry = dragEntries.get(item);
        return entry?.orderScopeKey ?? "";
      },
      onCommit: async (moving, target, placement) => {
        const entry = dragEntries.get(moving);
        if (!entry) return false;
        const before = captureTodoRects(tasks);
        const moved = moveProjectTodoDisplayItemRelative(
          entry.siblings, entry.parentKey, moving, target, placement, displayOrders, entry.orderScopeKey
        );
        if (moved) void persistOrder(before);
        return moved;
      },
      onError: (error) => new Notice(`待办排序失败：${error instanceof Error ? error.message : String(error)}`, 5000)
    });
  };
  renderTodoRows = (before) => {
    displayState = copyProjectTodoDisplayState(data.project.sidecar.todoDisplay ?? displayState);
    identifyProjectTodoDisplayItems(data.project.projectTodos, displayState);
    disposePendingDrag?.();
    disposeCompletedDrag?.();
    disposePendingDrag = null;
    disposeCompletedDrag = null;
    const completedWasOpen = completedDisclosure?.open ?? false;
    completedDisclosure?.remove();
    completedDisclosure = null;
    dragEntries.clear();
    taskList.empty();
    const pending = orderProjectTodoDisplayItems(
      data.project.projectTodos.filter((item) => !projectTodoItemSatisfied(item)),
      "root", displayOrders, "root:pending"
    );
    pendingEmpty.hidden = pending.length > 0;
    pending.forEach((item, index) => renderProjectLocalTodo(
      plugin, taskList, data, item, 0, String(index + 1).padStart(2, "0"), pending, "root", displayOrders, "root:pending", reorderTodo, dragEntries, () => renderTodoRows(), selectProjectTask
    ));
    disposePendingDrag = attachDrag(taskList);
    const finished = orderProjectTodoDisplayItems(
      data.project.projectTodos.filter(projectTodoItemSatisfied),
      "root", displayOrders, "root:completed"
    );
    if (finished.length) {
      completedDisclosure = tasks.createEl("details", { cls: "sws-project-quiet-completed" });
      completedDisclosure.open = completedWasOpen;
      completedDisclosure.createEl("summary", { text: `已完成 ${finished.length}` });
      const completedList = completedDisclosure.createDiv("sws-project-quiet-task-list");
      finished.forEach((item, index) => renderProjectLocalTodo(
        plugin, completedList, data, item, 0, String(index + 1).padStart(2, "0"), finished, "root", displayOrders, "root:completed", reorderTodo, dragEntries, () => renderTodoRows(), selectProjectTask
      ));
      disposeCompletedDrag = attachDrag(completedList);
    }
    syncTodoSummary();
    showSelectedProjectTask();
    if (before) animateTodoReorder(tasks, before, { axis: "y", duration: 180 });
  };
  renderTodoRows();

  // One compact status panel instead of multiple dashboard cards.
  const progress = secondary.createEl("section", { cls: "sws-project-v4-summary sws-project-v4-status" });
  progress.createEl("h3", { text: "项目状态" });
  const progressRow = progress.createDiv("sws-project-v4-progress-row");
  progressValueElement = progressRow.createEl("strong", { text: data.project.overallProgress === null ? "—" : `${Math.round(data.project.overallProgress)}%` });
  progressRow.createSpan({ text: "整体进度" });
  const meter = progress.createDiv("sws-project-v4-progress-track");
  progressFillElement = meter.createDiv("sws-project-v4-progress-fill");
  progressFillElement.style.width = `${Math.max(0, Math.min(100, data.project.overallProgress ?? 0))}%`;
  const caption = progress.createDiv("sws-project-v4-progress-caption");
  progressBreakdownElement = caption.createSpan({ cls: "sws-project-v4-progress-breakdown" });
  pendingCaptionElement = caption.createSpan({ text: `${data.project.projectTodos.filter((item) => !projectTodoItemSatisfied(item)).length} 项待办未完成` });
  syncTodoSummary();
  const configuration = createIconButton(progress, { icon: "ellipsis", label: "项目计划与审议设置", className: "sws-project-v4-summary-more" });
  configuration.addEventListener("click", (event) => {
    const menu = new Menu();
    menu.addItem((item) => item.setTitle("编辑项目与阶段计划").setIcon("pencil").onClick(() => plugin.openProjectEditModal(data.project)));
    menu.addItem((item) => item.setTitle(`审议周期 ${data.project.sidecar?.reviewPolicy?.intervalDays ?? "—"} 天 · 修改`).setIcon("calendar-clock").onClick(() => plugin.openProjectReviewInterval(data.project)));
    menu.addSeparator();
    const weights = data.project.overallWeights;
    const weightTotal = weights.metrics + weights.todos;
    const metricPercent = weightTotal > 0 ? Math.round(weights.metrics / weightTotal * 100) : 70;
    const todoPercent = 100 - metricPercent;
    menu.addItem((item) => item.setTitle(`进度权重 · 指标 ${metricPercent}% / 待办 ${todoPercent}%`).setIcon("sliders-horizontal").onClick(() => {
      new ProjectProgressWeightsModal(plugin.app, data.project.overallWeights, async (nextWeights) => {
        await plugin.saveProjectProgressWeights(data.project, nextWeights);
        updateProjectTodoProgress(data);
        syncTodoSummary();
        new Notice(`进度权重已保存：指标 ${Math.round(nextWeights.metrics * 100)}% · 待办 ${Math.round(nextWeights.todos * 100)}%`);
        void plugin.refreshHomepage().catch((error) => new Notice(`权重已保存，但刷新失败：${error instanceof Error ? error.message : String(error)}`, 5000));
      }).open();
    }));
    menu.showAtMouseEvent(event);
  });

  const facts = progress.createDiv("sws-project-v4-facts");
  const factsHead = facts.createDiv("sws-project-v4-facts-head");
  factsHead.createDiv({ text: "关键指标", cls: "sws-project-v4-facts-label" });
  const featured = data.project.featuredMetricIds
    .map((id) => data.project.metricEvaluations.find((item) => item.metric.id === id))
    .filter((item): item is NumericMetricEvaluation => Boolean(item)).slice(0, 2);
  const metricActions = factsHead.createDiv("sws-project-metric-actions");
  createIconButton(metricActions, {
    icon: "plus", label: "新建项目指标", className: "sws-project-metric-create",
    onClick: () => plugin.openProjectMetricEditor(data.project, null)
  });
  if (data.project.metricEvaluations.length) {
    createIconButton(metricActions, {
      icon: "list-ordered", label: "管理全部项目指标", className: "sws-project-metric-edit",
      onClick: (event) => {
        const menu = new Menu();
        data.project.metricEvaluations.forEach((evaluation) => menu.addItem((item) =>
          item.setTitle(evaluation.metric.name).setIcon("pencil").onClick(() =>
            plugin.openProjectMetricEditor(data.project, evaluation.metric))));
        menu.addSeparator();
        menu.addItem((item) => item.setTitle("新建指标").setIcon("plus").onClick(() =>
          plugin.openProjectMetricEditor(data.project, null)));
        menu.showAtMouseEvent(event);
      }
    });
  }
  if (!data.project.metricEvaluations.length) {
    const createFirst = facts.createEl("button", { cls: "sws-project-metric-empty-create", text: "＋ 创建第一个指标", attr: { type: "button" } });
    createFirst.addEventListener("click", () => plugin.openProjectMetricEditor(data.project, null));
  } else {
    if (!featured.length) facts.createDiv({ text: "可在指标管理中设置关键指标", cls: "sws-project-quiet-empty" });
    for (const metric of featured) {
      const row = facts.createDiv("sws-project-v4-fact-item");
      const dataButton = row.createEl("button", { cls: "sws-project-v4-fact-row", attr: { type: "button", title: "查看指标数据" } });
      const identity = dataButton.createDiv("sws-project-metric-row-identity");
      identity.createSpan({ text: metric.metric.name });
      identity.createSpan({ text: metric.value === null ? "待记录" : metric.satisfied ? "已达标" : "推进中", cls: "sws-project-metric-row-status" });
      dataButton.createEl("strong", { text: projectMetricValueLabel(metric) });
      dataButton.addEventListener("click", () => void plugin.openDossierMetricData(data.project.file, metric.metric.id));
      createIconButton(row, { icon: "pencil", label: `编辑 ${metric.metric.name}`, className: "sws-project-metric-row-edit", onClick: () => plugin.openProjectMetricEditor(data.project, metric.metric) });
    }
  }
  const shortcuts = progress.createDiv("sws-project-v4-shortcuts");
  createButton(shortcuts, { text: "开始专注", className: "sws-project-v4-focus-action", onClick: () => plugin.openFocusLauncher({
    kind: "project", projectId: data.project.stableId, projectNameSnapshot: data.project.name
  }, data.project.name, true) });
  createButton(shortcuts, { text: "查看数据 →", className: "sws-project-v4-quiet-link", onClick: () => void plugin.setDossierTab(data.project.file, "数据") });
}

/** A project-filtered view of the canonical thought library. */
export async function renderProjectThoughts(plugin: SmartHomepagePlugin, parent: HTMLElement, data: ProjectDossierData): Promise<void> {
  const root = parent.createDiv("sws-project-v4-grid sws-project-v4-thoughts");
  const primary = root.createDiv("sws-project-v4-primary");
  const head = primary.createDiv("sws-project-v4-group-head sws-project-v4-thought-header");
  head.createEl("h3", { text: "项目思论" });
  const thoughtCount = head.createSpan({ text: "0", cls: "sws-project-v4-count" });
  const actions = head.createDiv("sws-project-v4-thought-actions");
  const attach = createButton(actions, { text: "关联已有", className: "sws-project-v4-quiet-link" });
  attach.addEventListener("click", (event) => {
    void (async () => {
      const available = await plugin.listUnlinkedThoughts(data.project.stableId);
      if (!available.length) { new Notice("暂无其他可关联思论。"); return; }
      const menu = new Menu();
      available.slice(0, 60).forEach((record) => menu.addItem((item) =>
        item.setTitle(record.title).setIcon("file-text").onClick(() => {
          void plugin.linkExistingThought(record.thoughtId, data.project.stableId, data.project.name);
        })));
      menu.showAtMouseEvent(event);
    })().catch((error) => new Notice(error instanceof Error ? error.message : "思论列表暂不可用"));
  });
  createButton(actions, { text: "+ 新建思论", className: "sws-project-v4-create", onClick: () => {
    new TextInputModal(plugin.app, "新建项目思论", "思论标题", false,
      (title) => plugin.createProjectThought(data.project.stableId, data.project.name, title)).open();
  } });

  // This tab is always navigable. Window/metadata initialization runs after
  // the tab shell is committed, not inside the atomic dossier render.
  const loading = primary.createDiv({ text: "正在读取思论索引…", cls: "sws-project-quiet-empty sws-project-thought-loading" });
  const load = async (): Promise<void> => {
  loading.setText("正在读取思论索引…");
  const related = await plugin.listProjectThoughts(data.project.stableId);
  // Fast responses may resolve while this page is still in the off-DOM
  // staging tree; it is safe to populate that tree before atomic commit.
  loading.remove();
  thoughtCount.setText(String(related.length));
  const conflicts = plugin.getThoughtMetadataConflictCount?.() ?? 0;
  if (conflicts) primary.createDiv({
    text: `发现 ${conflicts} 处思论索引重复记录。正文和原始关联均已保留；冲突记录的项目关联暂不能修改。`,
    cls: "sws-project-quiet-empty sws-project-v4-thought-conflict"
  });
  if (!related.length) {
    root.addClass("is-empty");
    primary.createDiv({ text: "尚无项目思论。可新建一篇，或关联已有思论。", cls: "sws-project-v4-thought-empty" });
    return;
  }
  const search = primary.createEl("input", {
    cls: "sws-project-v4-thought-search", type: "search", placeholder: "搜索本项目的思论…",
    attr: { "aria-label": "搜索本项目思论" }
  });
  const filters = primary.createDiv("sws-project-v4-filters");
  const list = primary.createDiv("sws-project-v4-thought-list");
  const preview = root.createEl("aside", { cls: "sws-project-v4-secondary sws-project-v4-preview", attr: { "aria-label": "思论预览" } });
  // A daily journal snapshot carries a readable link to the canonical
  // thought. Consult Obsidian's link index instead of introducing a second
  // copy of the archived state.
  const diaryLinkedThoughts = new Set<string>();
  for (const [source, targets] of Object.entries(plugin.app.metadataCache?.resolvedLinks ?? {})) {
    const basename = source.slice(source.lastIndexOf("/") + 1);
    if (!/^\d{4}-\d{2}-\d{2}(?:\s|\.md|$)/.test(basename)) continue;
    Object.keys(targets).forEach((path) => diaryLinkedThoughts.add(path));
  }
  let filter: "all" | "recent" | "archived" = "all";
  let selection: string | null = null;
  let request = 0;
  const renderPreview = async (id: string | null): Promise<void> => {
    const current = ++request;
    preview.empty();
    const bar = preview.createDiv("sws-project-v4-group-head");
    bar.createEl("h3", { text: "思论预览" });
    if (!id) {
      preview.createDiv({ text: "选择左侧思论，预览其当前内容。", cls: "sws-project-quiet-empty" });
      return;
    }
    const record = related.find((r) => r.thoughtId === id);
    if (!record) return;
    const file = plugin.app.vault.getAbstractFileByPath(record.path);
    bar.createSpan({ text: "当前正文", cls: "sws-project-v4-muted" });
    preview.createEl("h2", { text: record.title, cls: "sws-project-v4-preview-title" });
    if (file instanceof TFile) {
      preview.createDiv({ text: "最后修改 · " + new Date(file.stat.mtime).toLocaleDateString(), cls: "sws-project-v4-muted" });
      const body = preview.createDiv("sws-project-v4-preview-body");
      body.setText("正在读取正文…");
      try {
        const content = await plugin.app.vault.cachedRead(file);
        if (current !== request || !body.isConnected) return;
        body.setText(content.trim().slice(0, 1600) || "这篇思论目前没有正文。");
      } catch {
        if (current === request && body.isConnected) body.setText("正文暂时无法读取，请从编辑器打开。");
      }
    } else preview.createDiv({ text: "正文已被移动，暂无法预览。", cls: "sws-project-quiet-empty" });
    const controls = preview.createDiv("sws-project-v4-preview-actions");
    createButton(controls, { text: "打开思论窗 ↗", className: "sws-project-v4-create", onClick: () => void plugin.openProjectThought(id, record.path) });
    createButton(controls, { text: "在 Obsidian 打开", className: "sws-project-v4-quiet-link", onClick: () => void plugin.openFile(record.path) });
    createButton(controls, { text: "取消关联", className: "sws-project-v4-quiet-link", onClick: () => void plugin.unlinkProjectThought(id) });
  };
  const updateList = () => {
    list.empty();
    const needle = search.value.trim().toLocaleLowerCase();
    const now = Date.now();
    const matches = related.filter((record) => {
      const file = plugin.app.vault.getAbstractFileByPath(record.path);
      const updatedAt = file instanceof TFile ? file.stat.mtime : record.createdAt;
      return (!needle || (record.title + " " + (record.projectName ?? "")).toLocaleLowerCase().includes(needle))
        && (filter !== "recent" || now - updatedAt < 30 * 86400000)
        && (filter !== "archived" || diaryLinkedThoughts.has(record.path));
    });
    if (selection && !matches.some((r) => r.thoughtId === selection)) selection = null;
    if (!selection) selection = matches[0]?.thoughtId ?? null;
    if (!matches.length) list.createDiv({ text: needle ? "没有匹配的思论。" : filter === "recent" ? "最近 30 天没有编辑过的思论。" : filter === "archived" ? "日记链接索引中尚未发现收卷快照。" : "此项目还没有关联思论，可以从这里开始写。", cls: "sws-project-quiet-empty" });
    matches.forEach((record) => {
      const file = plugin.app.vault.getAbstractFileByPath(record.path);
      const row = list.createEl("button", { cls: "sws-project-v4-thought-item" + (record.thoughtId === selection ? " is-selected" : ""), attr: { type: "button", "aria-pressed": record.thoughtId === selection ? "true" : "false" } });
      const glyph = row.createSpan({ cls: "sws-project-v4-thought-glyph", attr: { "aria-hidden": "true" } });
      setIcon(glyph, "file-text");
      const copy = row.createSpan({ cls: "sws-project-v4-thought-copy" });
      copy.createEl("strong", { text: record.title });
      copy.createSpan({ text: file instanceof TFile ? new Date(file.stat.mtime).toLocaleDateString() : "文件待定位", cls: "sws-project-v4-muted" });
      const arrow = row.createSpan({ cls: "sws-project-v4-thought-arrow", attr: { "aria-hidden": "true" } });
      setIcon(arrow, "chevron-right");
      row.setAttr("title", `打开思论：${record.title}`);
      row.setAttr("aria-label", `打开思论：${record.title}`);
      row.addEventListener("click", () => {
        // A Thought row is an open action, not an ambiguous two-click toggle.
        // Preserve preview selection while opening the actual editor.
        if (selection !== record.thoughtId) {
          selection = record.thoughtId;
          list.querySelectorAll<HTMLButtonElement>(".sws-project-v4-thought-item").forEach((item) => {
            const active = item === row;
            item.toggleClass("is-selected", active);
            item.setAttr("aria-pressed", String(active));
          });
          void renderPreview(selection);
        }
        void plugin.openProjectThought(record.thoughtId, record.path);
      });
    });
    void renderPreview(selection);
  };
  const filterButtons: HTMLButtonElement[] = [];
  ([["all", "全部"], ["recent", "最近"], ["archived", "已收卷"]] as const).forEach(([key, label]) => {
    const button = createButton(filters, { text: label, className: key === filter ? "is-active" : "", pressed: key === filter, onClick: () => {
      filter = key;
      filterButtons.forEach((item) => {
        const active = item === button;
        item.toggleClass("is-active", active);
        item.setAttr("aria-pressed", String(active));
      });
      updateList();
    } });
    filterButtons.push(button);
  });
  search.addEventListener("input", updateList);
  updateList();
  };
  const retry = (): void => {
    void load().catch((error: unknown) => {
      // Also render errors into the staging tree when they settle immediately.
      console.error("[Smart WorkSpace] project Thought index loading failed", error);
      loading.setText(`思论索引读取失败：${error instanceof Error ? error.message : String(error)}`);
      if (!loading.isConnected) primary.appendChild(loading);
      createButton(loading, { text: "重试读取", className: "sws-project-v4-quiet-link", onClick: retry });
    });
  };
  retry();
}

type ProjectTodoReorderHandler = (
  siblings: ProjectTodoItem[],
  item: ProjectTodoItem,
  parentKey: string,
  orderScopeKey: string,
  direction: ProjectTodoMoveDirection
) => void;

interface ProjectTodoDragEntry {
  key: string;
  item: ProjectTodoItem;
  siblings: ProjectTodoItem[];
  parentKey: string;
  orderScopeKey: string;
  container: HTMLElement;
}

function renderProjectLocalTodo(
  plugin: SmartHomepagePlugin,
  parent: HTMLElement,
  data: ProjectDossierData,
  item: ProjectTodoItem,
  depth: number,
  orderLabel: string,
  siblings: ProjectTodoItem[],
  parentKey: string,
  displayOrders: ProjectTodoDisplayOrders,
  orderScopeKey: string,
  reorderTodo: ProjectTodoReorderHandler,
  dragEntries: Map<ProjectTodoItem, ProjectTodoDragEntry>,
  onUpdated: () => void,
  onSelect: (item: ProjectTodoItem, key: string) => void,
): void {
  const row = parent.createDiv("sws-project-local-todo sws-project-task-card");
  const rowKey = projectTodoDisplayKey(item, parentKey);
  row.dataset.r1ProjectTaskKey = rowKey;
  const dragKey = `${data.project.file.path}:${rowKey}`;
  const pendingSave = Boolean(item.stableId?.startsWith("pending-"));
  row.dataset.swsTodoKey = dragKey;
  row.toggleClass("is-pending-save", pendingSave);
  row.style.setProperty("--sws-project-todo-depth", String(depth));
  dragEntries.set(item, { key: dragKey, item, siblings, parentKey, orderScopeKey, container: parent });
  row.createSpan({ text: orderLabel, cls: "sws-project-todo-order", attr: { "aria-hidden": "true" } });
  const checkbox = row.createEl("input", { type: "checkbox" });
  checkbox.checked = projectTodoItemSatisfied(item);
  checkbox.disabled = pendingSave;
  checkbox.addEventListener("change", () => {
    const requested = checkbox.checked;
    checkbox.disabled = true;
    void toggleProjectLocalTodo(plugin, data, item, requested, onUpdated)
      .catch((error) => {
        checkbox.checked = !requested;
        new Notice(error instanceof Error ? error.message : "待办状态更新失败，请重试。");
      })
      .finally(() => { if (checkbox.isConnected) checkbox.disabled = false; });
  });
  const copy = row.createDiv("sws-project-todo-copy");
  copy.setAttr("role", "button");
  copy.setAttr("tabindex", "0");
  copy.setAttr("aria-label", `查看项目任务：${item.text}`);
  copy.addEventListener("click", () => onSelect(item, rowKey));
  copy.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(item, rowKey); }
  });
  const title = copy.createSpan({ cls: "sws-project-todo-name" });
  title.createSpan({ text: item.text });
  if (pendingSave) title.createSpan({ text: "保存中…", cls: "sws-project-todo-saving" });
  if (item.children.length) title.createSpan({ text: `子任务 ${item.children.filter(projectTodoItemSatisfied).length}/${item.children.length}`, cls: "sws-project-task-card-subcount" });
  copy.createDiv({ text: data.project.name, cls: "sws-project-task-card-owner" });
  if (item.detail) copy.createDiv({ text: item.detail, cls: "sws-project-todo-detail", attr: { title: item.detail } });

  const more = createIconButton(row, { icon: "ellipsis", label: `操作待办：${item.text}`, className: "sws-project-todo-more" });
  more.disabled = pendingSave;
  const openMenu = (event: MouseEvent) => {
    const menu = new Menu();
    menu.addItem((entry) => entry.setTitle("新增子待办").setIcon("list-tree").onClick(() => promptProjectTodo(plugin, data, "新增子待办", (name) => mutateProjectTodo(plugin, data, (source) => addProjectTodo(source, name, item.completionCondition, item), onUpdated))));
    menu.addItem((entry) => entry.setTitle("修改名称").setIcon("pencil").onClick(() => promptProjectTodo(plugin, data, "修改待办", (name) => mutateProjectTodo(plugin, data, (source) => renameProjectTodo(source, item, name), onUpdated, { item, text: name }), item.text)));
    menu.addItem((entry) => entry.setTitle(item.detail ? "修改详情" : "添加详情").setIcon("align-left").onClick(() => {
      new TextInputModal(plugin.app, "待办详情", "用一句话说明具体要做什么…", false,
        (description) => mutateProjectTodo(plugin, data, (source) => setProjectTodoDetail(source, item, description), onUpdated),
        undefined, { initialValue: item.detail ?? "", keepOpenOnError: true, errorMessage: "待办详情保存失败，请刷新项目后重试。" }).open();
    }));
    if (item.detail) menu.addItem((entry) => entry.setTitle("清空详情").setIcon("x").onClick(() =>
      void safeProjectTodoMutation(plugin, data, (source) => setProjectTodoDetail(source, item, ""), onUpdated)));
    if (depth === 0) menu.addItem((entry) => entry.setTitle(item.completionCondition ? "改为普通待办" : "设为结项条件").setIcon("list-checks").onClick(() => void safeProjectTodoMutation(plugin, data, (source) => changeProjectTodoCondition(source, item, !item.completionCondition), onUpdated)));
    const displayedSiblings = orderProjectTodoDisplayItems(siblings, parentKey, displayOrders, orderScopeKey);
    const siblingIndex = displayedSiblings.findIndex((candidate) => projectTodoDisplayKey(candidate, parentKey) === rowKey);
    if (siblingIndex > 0 || siblingIndex < displayedSiblings.length - 1) {
      menu.addSeparator();
      if (siblingIndex > 0) menu.addItem((entry) => entry.setTitle("上移").setIcon("arrow-up").onClick(() => reorderTodo(siblings, item, parentKey, orderScopeKey, "up")));
      if (siblingIndex >= 0 && siblingIndex < displayedSiblings.length - 1) menu.addItem((entry) => entry.setTitle("下移").setIcon("arrow-down").onClick(() => reorderTodo(siblings, item, parentKey, orderScopeKey, "down")));
    }
    menu.addSeparator();
    menu.addItem((entry) => entry.setTitle("删除待办").setIcon("trash-2").onClick(() => new ConfirmActionModal(plugin.app, "删除项目待办", item.children.length ? `将删除「${item.text}」及其子待办，确定继续？` : `确定删除「${item.text}」？`, "删除", () => mutateProjectTodo(plugin, data, (source) => deleteProjectTodo(source, item), onUpdated, { item, removed: true })).open()));
    menu.showAtMouseEvent(event);
  };
  more.addEventListener("click", openMenu);
  row.addEventListener("contextmenu", (event) => { event.preventDefault(); openMenu(event); });
  const childScope = `children:${rowKey}`;
  orderProjectTodoDisplayItems(item.children, rowKey, displayOrders, childScope).forEach((child, index) =>
    renderProjectLocalTodo(plugin, parent, data, child, depth + 1, `${orderLabel}.${index + 1}`, item.children, rowKey, displayOrders, childScope, reorderTodo, dragEntries, onUpdated, onSelect)
  );
}

function promptProjectTodo(plugin: SmartHomepagePlugin, data: ProjectDossierData, heading: string, write: (title: string) => Promise<void>, initialValue = ""): void {
  new TextInputModal(plugin.app, heading, "输入待办名称", false, write, undefined, { initialValue, keepOpenOnError: true, errorMessage: "保存待办失败，请刷新项目后重试。" }).open();
}

async function addProjectTodoTitle(
  plugin: SmartHomepagePlugin,
  data: ProjectDossierData,
  title: string,
  required: boolean,
  onUpdated: () => void,
  interactionId?: number
): Promise<void> {
  await mutateProjectTodo(plugin, data, (source) => addProjectTodo(source, title, required), () => {
    plugin.renderInstrumentation.markInteractionPhase(interactionId ?? 0, "dom-patch-start");
    try { onUpdated(); }
    finally { plugin.renderInstrumentation.markInteractionPhase(interactionId ?? 0, "dom-patch-end"); }
  }, undefined, interactionId);
}

/** Update the shared project snapshot from the just-written task store without reloading the entire workspace. */
function applyProjectTodoContent(data: ProjectDossierData, content: string): void {
  data.project.projectTodos = parseProjectTodoMarkdown(content);
  if (data.project.sidecar.todoDisplay) identifyProjectTodoDisplayItems(data.project.projectTodos, data.project.sidecar.todoDisplay);
  updateProjectTodoProgress(data);
}

function updateProjectTodoProgress(data: ProjectDossierData): void {
  const overall = calculateProjectOverallProgress(data.project.metricEvaluations, data.project.projectTodos, data.project.overallWeights);
  data.project.overallProgress = overall.value;
  data.project.effectiveProgress = overall.value;
  data.project.metricBlockProgress = overall.metricBlock;
  data.project.todoBlockProgress = overall.todoBlock;
  data.project.completionEligible = overall.completionEligible;
  const conditions = data.project.projectTodos.filter((item) => item.completionCondition);
  data.project.completionConditionCompleted = conditions.filter(projectTodoItemSatisfied).length;
  data.project.completionConditionTotal = conditions.length;
}

async function mutateProjectTodo(
  plugin: SmartHomepagePlugin,
  data: ProjectDossierData,
  change: (source: string) => string,
  onUpdated: () => void = () => undefined,
  identityChange?: { item: ProjectTodoItem; text?: string; removed?: boolean },
  interactionId?: number
): Promise<void> {
  await waitForProjectTodoDisplaySave(plugin.app, data.project.stableId);
  const storedSidecar = await readProjectSidecar(plugin.app, data.project.stableId);
  const beforeDisplay = copyProjectTodoDisplayState(storedSidecar?.todoDisplay);
  let updatedContent = "";
  plugin.renderInstrumentation.markInteractionPhase(interactionId ?? 0, "owner-write-start");
  try {
    await updateProjectTaskContent(plugin.app, data.project.taskPath, (source) => {
      updatedContent = change(source);
      return updatedContent;
    });
  } finally {
    plugin.renderInstrumentation.markInteractionPhase(interactionId ?? 0, "owner-write-end");
  }
  if (identityChange && data.project.sidecar.todoDisplay) {
    if (identityChange.removed) retireProjectTodoDisplayItem(identityChange.item, data.project.sidecar.todoDisplay);
    else if (identityChange.text && identityChange.item.displayId && data.project.sidecar.todoDisplay.identities[identityChange.item.displayId])
      data.project.sidecar.todoDisplay.identities[identityChange.item.displayId]!.text = identityChange.text.trim();
  }
  applyProjectTodoContent(data, updatedContent);
  onUpdated();
  if (data.project.sidecar.todoDisplay) {
    try {
      data.project.sidecar.todoDisplay = await saveProjectTodoDisplayState(plugin.app, data.project.stableId, beforeDisplay, data.project.sidecar.todoDisplay);
    } catch (error) {
      new Notice(`待办内容已保存，排序身份更新失败，请重新进入项目检查：${error instanceof Error ? error.message : String(error)}`, 6000);
    }
  }
  plugin.markWorkspaceCachesDirty(new Set(["projects", "diary", "calendar"]));
}

async function safeProjectTodoMutation(
  plugin: SmartHomepagePlugin,
  data: ProjectDossierData,
  change: (source: string) => string,
  onUpdated: () => void
): Promise<void> {
  try { await mutateProjectTodo(plugin, data, change, onUpdated); }
  catch (error) { new Notice(error instanceof Error ? error.message : "项目待办修改失败，请刷新后重试。"); }
}

async function toggleProjectLocalTodo(
  plugin: SmartHomepagePlugin,
  data: ProjectDossierData,
  item: ProjectTodoItem,
  completed: boolean,
  onUpdated: () => void
): Promise<void> {
  let updatedContent = "";
  await updateProjectTaskContent(plugin.app, data.project.taskPath, (content) => {
    updatedContent = setProjectTodoItemCompletion(content, item, completed);
    return updatedContent;
  });
  applyProjectTodoContent(data, updatedContent);
  plugin.markWorkspaceCachesDirty(new Set(["projects", "diary", "calendar"]));
  onUpdated();
}


function formatNumber(value: number): string { return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2))); }

function renderRelations(plugin: SmartHomepagePlugin, parent: HTMLElement, related: RelatedFile[]): void {
  parent.createEl("h3", { text: "关联档案" });
  if (!related.length) {
    parent.createDiv("smart-homepage-empty").setText("当前未解析到关联文件。");
    return;
  }
  const groups = new Map<string, RelatedFile[]>();
  related.forEach((item) => groups.set(item.kind, [...(groups.get(item.kind) ?? []), item]));
  groups.forEach((items, kind) => {
    const section = parent.createDiv("smart-dossier-related-group");
    section.createEl("h4", { text: kind });
    items.forEach((item) => {
      createButton(section, { text: getWorkspaceDisplayName(item.file.basename), className: "smart-workspace-table-link", onClick: () => plugin.openDossier(item.kind, item.file) });
    });
  });
}

async function renderDecisionOverview(plugin: SmartHomepagePlugin, parent: HTMLElement, data: Extract<DossierData, { type: "decision" }>): Promise<void> {
  const grid = parent.createDiv("smart-dossier-overview-grid");
  dossierMetric(grid, "性质", data.decision?.nature ?? textField(data.frontmatter, "性质"));
  dossierMetric(grid, "效力", data.decision?.status ?? textField(data.frontmatter, "状态"));
  dossierMetric(grid, "形成日期", textField(data.frontmatter, "日期") || "—");
  dossierMetric(grid, "当前结论", data.decision?.conclusion ?? data.reviews[0]?.conclusion ?? "未审查");
  const body = parent.createDiv("smart-dossier-document-summary");
  body.createEl("h3", { text: "决议正文" });
  await renderMarkdownPane(plugin, body, withoutFrontmatter(data.source), plugin.dossierTarget!.file);
}

function renderDecisionExecution(parent: HTMLElement, decision: DecisionItem | null): void {
  const grid = parent.createDiv("smart-dossier-overview-grid");
  dossierMetric(grid, "监督周期", decision?.supervision ?? "—");
  dossierMetric(grid, "上次审议", decision?.latestReview?.date ? formatDate(decision.latestReview.date) : "从未审议");
  dossierMetric(grid, "下次审议", decision?.latestReview?.date ? formatDate(addDays(decision.latestReview.date, decision.intervalDays)) : "待首次审议");
  dossierMetric(grid, "当前结论", decision?.conclusion ?? "—");
  dossierMetric(grid, "当前效力", decision?.status ?? "—");
}

function renderDecisionReviews(plugin: SmartHomepagePlugin, parent: HTMLElement, decision: DecisionItem | null, reviews: ReviewItem[]): void {
  const head = parent.createDiv("smart-dossier-section-head");
  head.createEl("h3", { text: "审议记录" });
  if (decision) createButton(head, { text: "立即提请审议", className: "smart-workspace-primary-action", onClick: () => plugin.createReview(decision) });
  const table = parent.createDiv("smart-dossier-review-table");
  const labels = table.createDiv("smart-dossier-review-head");
  ["日期", "执行情况", "效果", "结论"].forEach((label) => labels.createSpan({ text: label }));
  reviews.forEach((review) => {
    const row = table.createDiv("smart-dossier-review-row");
    row.createSpan({ text: review.date ? formatDate(review.date) : "—", attr: { "data-label": "日期" } });
    row.createSpan({ text: review.execution || "—", attr: { "data-label": "执行" } });
    row.createSpan({ text: review.effect || "—", attr: { "data-label": "效果" } });
    row.createSpan({ text: review.conclusion || "—", attr: { "data-label": "结论" } });
  });
  if (!reviews.length) table.createDiv("smart-homepage-empty").setText("尚无审议记录。");
}

async function renderDiaryOverview(plugin: SmartHomepagePlugin, parent: HTMLElement, data: Extract<DossierData, { type: "diary" }>): Promise<void> {
  const day = data.day;
  const record = parent.createDiv("smart-dossier-diary-section");
  record.createEl("h3", { text: "实录" });
  await renderMarkdownPane(plugin, record, day.recordRaw, plugin.dossierTarget!.file);
  const flash = parent.createDiv("smart-dossier-diary-section");
  flash.createEl("h3", { text: `浮记 · ${day.flashnotes.length} 则` });
  await renderMarkdownPane(plugin, flash, day.flashnotes.join("\n\n"), plugin.dossierTarget!.file, "smart-dossier-flashnote");
  const thought = parent.createDiv("smart-dossier-diary-section");
  thought.createEl("h3", { text: `思论 · ${day.thoughts.filter((item) => item.content.length).length} 篇` });
  const thoughtMarkdown = day.thoughts.map((item) => `### ${item.title}\n\n${item.content.join("\n")}`).join("\n\n");
  await renderMarkdownPane(plugin, thought, thoughtMarkdown, plugin.dossierTarget!.file, "smart-dossier-thought");
}

function renderDiaryExecution(parent: HTMLElement, day: Extract<DossierData, { type: "diary" }>["day"]): void {
  const grid = parent.createDiv("smart-dossier-overview-grid");
  dossierMetric(grid, "待办完成", day.todoTotalCount ? `${day.todoCompletedCount} / ${day.todoTotalCount}` : "无待办");
  dossierMetric(grid, "项目推进", day.projectTotalCount ? `${day.projectCompletedCount} / ${day.projectTotalCount}` : "无项目待办");
  dossierMetric(grid, "实录", hasMeaningfulText(day.record) ? "已写" : "未写");
  dossierMetric(grid, "浮记", `${day.flashnotes.length} 则`);
}

function renderDossierSidebar(plugin: SmartHomepagePlugin, parent: HTMLElement, file: TFile, data: DossierData): void {
  const head = parent.createDiv("smart-dossier-sidebar-head");
  head.createEl("h3", { text: "案签" });

  if (data.type === "project") {
    renderProjectSidebar(parent, data.project);
  } else {
    const source = plugin.app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
    const properties = normalizeProjectPropertyLabels(source ?? {});
    const list = parent.createDiv("smart-dossier-sidebar-properties");
    Object.entries(properties ?? {}).filter(([key]) => key !== "position").slice(0, 18).forEach(([key, value]) => {
      const row = list.createDiv();
      row.createSpan({ text: key });
      row.createEl("strong", { text: Array.isArray(value) ? value.join("、") : String(value ?? "—") });
    });
  }

  if (data.related.length) {
    parent.createEl("h4", { text: "关联" });
    const groups = new Map<string, RelatedFile[]>();
    data.related.forEach((item) => groups.set(item.kind, [...(groups.get(item.kind) ?? []), item]));
    // 优先顺序：上级项目 / 子项目 / 其他项目 / 日记 / 其他文件
    const order = ["上级项目", "子项目", "其他项目", "日记", "其他文件", "项目", "决议", "文件"];
    const orderedGroups = Array.from(groups.entries()).sort((a, b) => {
      const ia = order.indexOf(a[0]);
      const ib = order.indexOf(b[0]);
      return (ia < 0 ? order.length : ia) - (ib < 0 ? order.length : ib);
    });
    orderedGroups.forEach(([kind, items]) => {
      const section = parent.createDiv("smart-dossier-related-group");
      section.createEl("h5", { text: kind });
      items.forEach((item) => {
        createButton(section, { text: getWorkspaceDisplayName(item.file.basename), className: "smart-dossier-sidebar-link", onClick: () => plugin.openDossier(item.kind, item.file) });
      });
    });
  }
}

/** 项目案签只展示源文件中的登记信息，所有修改统一在原文中完成。 */
function renderProjectSidebar(parent: HTMLElement, project: ProjectDossierData["project"]): void {
  const list = parent.createDiv("smart-dossier-sidebar-properties");

  const typeRow = list.createDiv("smart-dossier-sidebar-row is-type");
  typeRow.createSpan({ text: "项目类型", cls: "smart-dossier-sidebar-label" });
  typeRow.createEl("strong", { text: project.type || "—" });

  const natureRow = list.createDiv("smart-dossier-sidebar-row is-type");
  natureRow.createSpan({ text: "项目性质", cls: "smart-dossier-sidebar-label" });
  natureRow.createEl("strong", { text: project.nature || "—" });

  const startRow = list.createDiv("smart-dossier-sidebar-row is-dates");
  startRow.createSpan({ text: "起始日期", cls: "smart-dossier-sidebar-label" });
  startRow.createEl("strong", { text: project.startDate ? formatDate(project.startDate).slice(5) : "—" });
  const dueRow = list.createDiv("smart-dossier-sidebar-row is-dates");
  dueRow.createSpan({ text: "计划日期", cls: "smart-dossier-sidebar-label" });
  dueRow.createEl("strong", { text: project.dueDate ? formatDate(project.dueDate).slice(5) : "—" });

}

/** 日期展示：今天 / 昨日 / 8月18日。 */
function friendlyDate(dateText: string): string {
  const today = new Date();
  const date = new Date(dateText + "T00:00:00");
  if (Number.isNaN(date.getTime())) return dateText;
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  if (dateText === todayKey) return "今天";
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const yesterdayKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;
  if (dateText === yesterdayKey) return "昨日";
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function normalizeProjectPropertyLabels(source: Record<string, unknown>): Record<string, unknown> {
  const properties = { ...source };
  const aliases: Array<[string, string]> = [
    ["当前特征量", "当前输入"],
    ["目标特征量", "目标输入"],
    ["特征量类型", "输入类型"],
    ["特征量单位", "输入单位"]
  ];
  aliases.forEach(([legacy, canonical]) => {
    if (properties[canonical] === undefined && properties[legacy] !== undefined) properties[canonical] = properties[legacy];
    delete properties[legacy];
  });
  return properties;
}

function dossierMetric(parent: HTMLElement, label: string, value: string): void {
  const item = parent.createDiv("smart-dossier-overview-item");
  item.createSpan({ text: label });
  item.createEl("strong", { text: value || "—" });
}

function dossierStatus(data: DossierData): string {
  if (data.type === "project") return data.project.abolished ? "废止" : data.project.completed ? "已结项" : data.project.lifecycleState === "establishing" ? "立项中" : data.project.lifecycleState === "pending" ? "条件已达成 · 待结项" : "进行中";
  if (data.type === "decision") return data.decision?.status ?? data.reviews[0]?.conclusion ?? "在案";
  return data.day.exists ? "在卷" : "缺失";
}

function textField(frontmatter: Record<string, unknown>, key: string): string {
  const value = frontmatter[key];
  return Array.isArray(value) ? value.join("、") : String(value ?? "");
}
