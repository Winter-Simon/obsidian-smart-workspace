import { t } from "../i18n/messages";
import { mountEditableCardTitle } from "./project-card-title";
import { Menu, Notice, setIcon } from "obsidian";
import type SmartHomepagePlugin from "../main";
import type { NumericMetricEvaluation, NumericMetricRecord } from "../data/project-metrics";
import type { ProjectItem } from "../data/projects";
import type { ProjectWorkspaceData, ProjectWorkspaceNode } from "../data/workspace";
import { addDateOnlyDays, todayDateOnly } from "../utils/date";
import { formatMetricNumber, formatMetricTarget, formatMetricValue } from "../data/project-metric-presentation";
import { getWorkspaceDisplayName } from "../utils/display";
import { projectRecentActivityLabel, projectRemainingTimeLabel } from "../data/project-detail";
import { createButton, createIconButton, createToolbar, createWorkspaceHeader } from "../ui/primitives";

export interface ProjectWorkspaceRenderOptions {
  readOnly?: boolean;
  createProject?: () => void;
  chooseFolder?: () => void;
  saveColumns?: (auto: boolean, count: 2 | 3 | 4 | 5 | 6) => Promise<void>;
  continuation?: (parent:HTMLElement,project:ProjectItem)=>void;
  onOpenProject?: (project: ProjectItem, lineage: string[]) => void;
  onTitleSettled?: () => void;
  titleWriter?: (project: ProjectItem) => ((name: string) => Promise<void>) | undefined;
  onEditCover?: (project: ProjectItem) => void;
  onOpenMetric?: (project: ProjectItem, metricId: string, lineage: string[]) => void;
  statisticLinks?: (project: ProjectItem) => readonly { id: string; name: string; text: string }[];
  progressLabel?: (project: ProjectItem) => string | null;
  progressNote?: (project: ProjectItem) => string | null;
  progressCoverage?: (project: ProjectItem) => number | null;
}

export function renderProjectWorkspace(plugin: SmartHomepagePlugin, parent: HTMLElement, data: ProjectWorkspaceData, options: ProjectWorkspaceRenderOptions = {}): () => void {
  const workspace = parent.createDiv("sws-project-workspace");
  createWorkspaceHeader(workspace, {
    title: t("navigation.projects"),
    description: t("projects.description"),
    className: "sws-project-workspace-head"
  });
  if (data.projectTree.length === 0 && options.createProject) {
    const empty = workspace.createDiv('sws-project-first');
    const path = plugin.settings.projectFolder.trim();
    const action = path ? options.createProject : options.chooseFolder;
    if (action) {
      const button = createButton(empty, {
        text: t(path ? 'projects.create' : 'projects.chooseRoot'), className: 'sws-project-first-action mod-cta', onClick: action,
      });
      const icon = button.createSpan({ attr: { 'aria-hidden': 'true' } });
      setIcon(icon, path ? 'plus' : 'folder-open');
      button.prepend(icon);
    }
    if (path) {
      const destination = empty.createDiv('sws-project-first-location');
      setIcon(destination.createSpan({ attr: { 'aria-hidden': 'true' } }), 'folder');
      destination.createSpan({ text: t('projects.emptyLocation', { path }) });
    }
    return () => {};
  }
  const controls = createToolbar(workspace, { label: t("projects.toolbar"), className: "sws-project-workspace-actions" });
  const search = controls.createEl("input", { attr: { type: "search", placeholder: t("projects.searchPlaceholder"), "aria-label": t("projects.search") } });
  search.value = plugin.projectUi.search;
  const filter = controls.createEl("select", { attr: { "aria-label": t("projects.status") } });
  ([ ["active", t("projects.active")], ["overdue", t("projects.overdue")], ["completed", t("projects.completed")], ["abolished", t("projects.cancelled")], ["all", t("projects.all")] ] as const)
    .forEach(([value, label]) => filter.createEl("option", { value, text: label }));
  if (options.readOnly) {
    filter.createEl("option", { value: "archived", text: t("projects.archived") });
    filter.createEl("option", { value: "deleted", text: t("projects.deleted") });
  }
  filter.value = plugin.projectUi.filter || "active";
  const sort = controls.createEl("select", { attr: { "aria-label": t("projects.sort") } });
  ([ ["due", t("projects.sortDue")], ["name", t("projects.sortName")], ["progress", t("projects.sortProgress")] ] as const)
    .forEach(([value, label]) => sort.createEl("option", { value, text: label }));
  sort.value = ["due", "name", "progress"].includes(plugin.projectUi.sort) ? plugin.projectUi.sort : "due";
  const view = createIconButton(controls, { icon:'sliders-horizontal', label:t('projects.viewSettings'), className:'sws-project-view-settings' });
  view.setAttribute('aria-haspopup', 'menu');
  if (!options.readOnly) createButton(controls, { text: t("projects.create"), className: "mod-cta", onClick: () => plugin.openProjectCreateModal() });
  const grid = workspace.createDiv("sws-project-card-grid");
  grid.classList.toggle('has-continuations', !!options.continuation);
  const cardCache = new Map<string, { element: HTMLElement; columns: number }>();
  let effectiveColumns = 0;
  let autoColumns = plugin.settings.projectGridAutoColumns;
  let densityColumns = plugin.settings.projectGridDensity;
  const clearFilters = () => {
    search.value = '';
    filter.value = 'all';
    rerender();
    search.focus();
  };
  const rerender = () => {
    plugin.projectUi.search = search.value;
    plugin.projectUi.filter = filter.value;
    plugin.projectUi.sort = sort.value;
    renderGrid(plugin, grid, data.projectTree, effectiveColumns || 1, cardCache, options, clearFilters);
  };
  search.addEventListener("input", rerender);
  filter.addEventListener("change", rerender);
  sort.addEventListener("change", rerender);
  const applyColumns = (width = grid.clientWidth || workspace.clientWidth): void => {
    const available = projectAutoColumns(width);
    const next = autoColumns ? available : Math.min(densityColumns, available);
    view.title = t('projects.columnCount') + ' · ' + (autoColumns ? t('projects.auto') : t('projects.columns', { next: densityColumns }));
    grid.style.setProperty("--sws-project-columns", String(next));
    grid.dataset.effectiveColumns = String(next);
    if (next !== effectiveColumns) {
      effectiveColumns = next;
      // Canonical continuation cards have no column-dependent content; the
      // grid can resize without detaching an active editor or completion.
      if (!options.continuation || cardCache.size === 0) renderGrid(plugin, grid, data.projectTree, next, cardCache, options, clearFilters);
    }
  };
  const setColumns = async (auto: boolean, count = densityColumns) => {
    try {
      if (options.saveColumns) await options.saveColumns(auto, count);
      else if (!options.readOnly) plugin.setProjectGridColumns(auto, count);
      autoColumns = auto;
      densityColumns = count;
      applyColumns();
    } catch {
      new Notice(t('projects.viewSavedError'));
    }
  };
  view.addEventListener('click', () => {
    const menu = new Menu();
    menu.addItem(item => item.setTitle(t('projects.columnCount')).setIsLabel(true));
    menu.addItem(item => item.setTitle(t('projects.auto')).setChecked(autoColumns).onClick(() => setColumns(true)));
    for (const next of [2,3,4,5,6] as const) {
      menu.addItem(item => item.setTitle(t('projects.columns', { next })).setChecked(!autoColumns && next === densityColumns)
        .onClick(() => setColumns(false, next)));
    }
    const { left, bottom } = view.getBoundingClientRect();
    view.setAttribute('aria-expanded', 'true');
    menu.onHide(() => view.setAttribute('aria-expanded', 'false'));
    menu.showAtPosition({ x:left, y:bottom }, view.ownerDocument);
  });
  applyColumns();
  let observer: ResizeObserver | null = null;
  let resizeFrame = 0;
  const ownerWindow = grid.ownerDocument.defaultView;
  if (typeof ResizeObserver !== "undefined") {
    let pendingWidth = grid.clientWidth;
    let lastAppliedWidth = pendingWidth;
    observer = new ResizeObserver((entries) => {
      if (!grid.isConnected) {
        if (observer) observer.disconnect();
        if (resizeFrame && ownerWindow) ownerWindow.cancelAnimationFrame(resizeFrame);
        resizeFrame = 0;
        return;
      }
      const width = entries[entries.length - 1]?.contentRect.width ?? grid.clientWidth;
      if (!width || Math.abs(width - lastAppliedWidth) < 1) return;
      pendingWidth = width;
      if (resizeFrame || !ownerWindow) return;
      resizeFrame = ownerWindow.requestAnimationFrame(() => {
        resizeFrame = 0;
        if (Math.abs(pendingWidth - lastAppliedWidth) < 1) return;
        lastAppliedWidth = pendingWidth;
        applyColumns(pendingWidth);
      });
    });
    observer.observe(grid);
  }
  return () => {
    observer?.disconnect();
    if (resizeFrame && ownerWindow) ownerWindow.cancelAnimationFrame(resizeFrame);
    cardCache.clear();
  };
}

export function projectAutoColumns(width: number, minimumCardWidth = 260, gap = 16): number {
  if (!Number.isFinite(width) || width <= 0) return 1;
  // Wide workspaces should not trade readability for a sixth narrow column.
  // Manual density still supports six columns; auto mode keeps a comfortable
  // card width once the Project workbench reaches large desktop sizes.
  const comfortableMinimum = width >= 1440 ? Math.max(minimumCardWidth, 292) : minimumCardWidth;
  return Math.max(1, Math.min(6, Math.floor((width + gap) / (comfortableMinimum + gap))));
}

function renderGrid(plugin: SmartHomepagePlugin, grid: HTMLElement, tree: ProjectWorkspaceNode[], effectiveColumns: number, cardCache: Map<string, { element: HTMLElement; columns: number }>, options: ProjectWorkspaceRenderOptions, clearFilters: () => void): void {
  const query = plugin.projectUi.search.trim().toLocaleLowerCase();
  const filter = plugin.projectUi.filter || "active";
  const projects = flattenProjects(tree)
    .filter(({ project }) => !query || `${project.name} ${project.description} ${project.type}`.toLocaleLowerCase().includes(query))
    .filter(({ project }) => matchesFilter(project, filter));
  projects.sort((a, b) => compareProjects(a.project, b.project, plugin.projectUi.sort));
  const keys = new Set(projects.map(({ project }) => projectKey(project)));
  for (const [key, cached] of cardCache) {
    if (!keys.has(key)) {
      cached.element.remove();
      cardCache.delete(key);
    }
  }
  grid.querySelectorAll<HTMLElement>(":scope > .smart-homepage-empty").forEach((empty) => empty.remove());
  if (!projects.length) {
    const empty = grid.createDiv({ text: t("projects.empty"), cls: "smart-homepage-empty sws-project-first" });
    if (tree.length) createButton(empty, { text:t('projects.clearFilters'), onClick:clearFilters });
    return;
  }
  projects.forEach(({ project, lineage }) => {
    const key = projectKey(project);
    const cached = cardCache.get(key);
    if (!cached || (!options.continuation && cached.columns !== effectiveColumns)) {
      cached?.element.remove();
      const element = renderProjectCard(plugin, grid, project, lineage, effectiveColumns, options);
      cardCache.set(key, { element, columns: effectiveColumns });
    }
    grid.appendChild(cardCache.get(key)!.element);
  });
}

function renderProjectCard(plugin: SmartHomepagePlugin, parent: HTMLElement, project: ProjectItem, lineage: string[], effectiveColumns: number, options: ProjectWorkspaceRenderOptions): HTMLElement {
  const card = parent.createEl("article", { cls: `sws-project-card is-${project.lifecycleState}${options.readOnly ? " is-canonical-summary" : ""}` });
  card.style.setProperty("--sws-project-depth", String(lineage.length));
  card.dataset.projectPath = project.file.path;
  const top = card.createDiv("sws-project-card-top");
  const cover = options.readOnly && !options.onEditCover
    ? top.createDiv(`sws-project-cover is-${project.cover.tone ?? "theme"}`)
    : top.createEl("button", { cls: `sws-project-cover is-${project.cover.tone ?? "theme"}`, attr: { type: "button", "aria-label": t("projects.changeCover", { name: project.name }) } });
  if (project.cover.kind === "image" && project.cover.path) {
    cover.createEl("img", { attr: { src: plugin.app.vault.adapter.getResourcePath(project.cover.path), alt: "" } });
  } else setIcon(cover, project.cover.icon || "folder-kanban");
  const editCover = options.onEditCover;
  if (editCover) cover.addEventListener("click", () => editCover(project));
  else if (!options.readOnly) cover.addEventListener("click", () => void plugin.openProjectCoverEditor(project));
  const heading = top.createDiv("sws-project-card-heading");
  const displayName = getWorkspaceDisplayName(project.name);
  const openProject = () => {
    if (options.onOpenProject) options.onOpenProject(project, lineage);
    else void plugin.openDossier("项目", project.file, [...lineage, project.name], "总览");
  };
  const save = options.titleWriter?.(project);
  heading.classList.toggle('has-detail-key', !!save);
  if (save) mountEditableCardTitle(heading, displayName, save, options.onTitleSettled);
  // Without a writer the visible title is the ordinary keyboard detail button.
  const detail = heading.createEl("button", { text: save ? t("projects.details") : displayName,
    cls: save ? "sws-project-card-detail-key" : "sws-project-card-title",
    attr: { type: "button", title: displayName, "aria-label": t("projects.open", { name: displayName }) } });
  detail.addEventListener("click", openProject);
  card.addEventListener("click", event => {
    if (event.defaultPrevented || event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as Element | null;
    if (target?.closest('button,a,input,select,textarea,summary,[contenteditable],[role=link],[role=button],[tabindex],.sws-project-cover')) return;
    const selection = card.ownerDocument.getSelection();
    if (selection && !selection.isCollapsed && selection.containsNode(card, true)) return;
    openProject();
  });
  const countdownTone = projectCountdownTone(project);
  const showCountdown = project.remainingDays != null || project.completed || project.abolished || project.lifecycleState === 'pending';
  if (showCountdown || lineage.length) {
    const secondary = top.createDiv("sws-project-card-secondary");
    if (showCountdown) secondary.createSpan({ text: remainingLabel(project), cls: `sws-project-card-countdown${countdownTone ? ` ${countdownTone}` : ""}` });
    if (lineage.length) secondary.createSpan({ text: `↳ ${lineage.join(" / ")}`, cls: "sws-project-card-lineage smart-homepage-muted" });
  }
  if (!options.readOnly && project.lifecycleState === "pending") {
    const controls = createToolbar(top, { label: t("projects.closeToolbar", { name: project.name }), className: "sws-project-pending-controls" });
    createButton(controls, {
      text: t("projects.confirmClose"),
      label: t("projects.confirmNamedClose", { name: project.name }),
      className: "sws-project-pending-action",
      onClick: () => plugin.confirmProjectCompletion(project)
    });
  }

  const mountContinuation = (owner: NonNullable<ProjectWorkspaceRenderOptions['continuation']>) => {
    card.classList.add('has-continuation');
    owner(card.createDiv("sws-project-continuation"), project);
    return card;
  };
  if (options.continuation && project.overallProgress === null) return mountContinuation(options.continuation);
  card.addClass("has-card-progress");
  const progress = card.createDiv("sws-project-card-progress");
  const progressHead = progress.createDiv("sws-project-card-progress-head");
  const coverage = options.progressCoverage?.(project) ?? null;
  if(!options.continuation || project.overallProgress!==null) progressHead.createSpan({ text: coverage !== null && coverage < 100 ? t("projects.evaluatedProgress") : t("projects.overallProgress") });
  const progressValue = progressHead.createDiv("sws-project-card-progress-value");
  const label = options.progressLabel?.(project) ?? (project.overallProgress === null ? "—" : `${Math.round(project.overallProgress)}%`);
  if (project.overallProgress === null) progressValue.createSpan({ cls: "sws-project-progress-hint", text: label });
  else progressValue.createSpan({ cls: "sws-project-progress-number", text: label });
  const delta = projectProgressDeltaPresentation(project.progressDeltaFromYesterday);
  if (delta) {
    progressValue.createSpan({
      text: delta.text,
      cls: `sws-project-card-progress-delta ${delta.className}`,
      attr: { title: delta.title, "aria-label": delta.title }
    });
  }
  if (project.overallProgress !== null) {
    const track = progress.createDiv("sws-project-card-progress-track");
    track.createDiv("sws-project-card-progress-fill").style.width = `${Math.max(0, Math.min(100, project.overallProgress))}%`;
  }
  if (options.continuation) return mountContinuation(options.continuation);
  if (coverage !== null) progress.createDiv({ text: t("projects.coverage", { coverage }), cls: "sws-project-card-coverage" });
  const progressNote = options.progressNote?.(project);
  if (progressNote || project.overallProgress === null) progress.createDiv({ text: progressNote ?? t("projects.noBaseline"), cls: "smart-homepage-muted sws-project-card-progress-note" });

  const recent = project.lifecycleState !== "completed" && project.lifecycleState !== "abolished"
    ? projectRecentActivityLabel(project)
    : null;

  const featured = project.featuredMetricIds
    .map((id) => project.metricEvaluations.find((evaluation) => evaluation.metric.id === id))
    .filter((evaluation): evaluation is NumericMetricEvaluation => Boolean(evaluation))
    .slice(0, effectiveColumns >= 4 ? 1 : 2);
  const metrics = card.createDiv("sws-project-card-featured");
  const statisticLinks = options.statisticLinks?.(project).slice(0, effectiveColumns >= 4 ? 1 : 2) ?? [];
  statisticLinks.forEach(item => {
    const link = metrics.createEl("button", { cls: "sws-project-statistic-link", attr: { type: "button", "aria-label": t("projects.openMetricData", { name: item.name }), title: t("projects.metricTitle", { name: item.name }) + " · " + item.text } });
    link.createSpan({ text: item.name, cls: "sws-project-statistic-name" });
    link.createSpan({ text: item.text, cls: "sws-project-statistic-value" });
    const arrow = link.createSpan({ cls: "sws-project-statistic-arrow" }); setIcon(arrow, "chevron-right");
    link.addEventListener("click", () => options.onOpenMetric?.(project, item.id, lineage));
  });
  if (!featured.length && !statisticLinks.length) {
    const empty = metrics.createDiv("sws-project-card-empty-metric");
    empty.createDiv({ text: t("projects.noMetrics"), cls: "smart-homepage-muted" });
    if (!options.readOnly) createButton(empty, { text: t("projects.addMetric"), onClick: () => void plugin.openDossier("项目", project.file, [...lineage, project.name], "数据") });
  }
  featured.forEach((evaluation) => renderFeaturedMetric(plugin, metrics, project, evaluation, lineage, options));

  if (project.description.trim() || recent) {
    const support = card.createDiv("sws-project-card-support");
    if (project.description.trim()) support.createDiv({ text: project.description, cls: "sws-project-card-description" });
    if (recent) support.createDiv({ text: t("projects.recent", { recent }), cls: "sws-project-card-recent-activity" });
  }
  return card;
}

function projectKey(project: ProjectItem): string {
  // Persistent IDs are not guaranteed unique in historical metadata. Keep the
  // card cache keyed by the unique source file path so duplicate IDs remain visible.
  return project.file.path;
}

function renderFeaturedMetric(plugin: SmartHomepagePlugin, parent: HTMLElement, project: ProjectItem, evaluation: NumericMetricEvaluation, lineage: string[], options: ProjectWorkspaceRenderOptions): void {
  const metric = parent.createDiv("sws-project-featured-metric");
  metric.setAttr("role", "link");
  metric.setAttr("tabindex", "0");
  metric.setAttr("aria-label", t("projects.openMetric", { name: evaluation.metric.name }));
  const openMetric = () => {
    if (options.onOpenMetric) options.onOpenMetric(project, evaluation.metric.id, lineage);
    else void plugin.openDossierMetricData(project.file, evaluation.metric.id, [...lineage, project.name]);
  };
  metric.addEventListener("click", openMetric);
  metric.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    openMetric();
  });
  const label = metric.createDiv("sws-project-featured-label");
  label.createSpan({ text: evaluation.metric.name });
  if (!options.readOnly && evaluation.metric.focusAutoTrack) {
    const start = createIconButton(label, {
      icon: "play", label: t("projects.focusMetric"),
      className: "sws-project-featured-focus-start"
    });
    start.addEventListener("click", (event) => {
      event.stopPropagation();
      plugin.openFocusLauncher({
        kind: "project", projectId: project.stableId,
        metricId: evaluation.metric.id, projectNameSnapshot: project.name
      }, evaluation.metric.name);
    });
    start.addEventListener("keydown", (event) => event.stopPropagation());
  }
  if (isCumulativeMetric(evaluation)) {
    renderCumulativeFeaturedMetric(metric, evaluation);
    return;
  }
  const reading = metric.createDiv("sws-project-featured-reading");
  const latest = latestRawMetricRecord(evaluation.records, evaluation.metric.id, todayDateOnly());
  const cumulative = evaluation.metric.dataKind === "record"
    && evaluation.metric.aggregate === "sum"
    && evaluation.metric.window.kind === "all-history"
    && evaluation.metric.baseline !== null;
  reading.createEl("strong", {
    text: cumulative
      ? formatMetricValue(evaluation.value ?? evaluation.metric.baseline!, evaluation.metric.unit)
      : latest === null ? t("projects.noRecords") : formatMetricValue(latest.value, evaluation.metric.unit)
  });
  reading.createSpan({ text: evaluation.metric.target === null ? t("projects.noTarget") : formatMetricTarget(evaluation.metric), cls: "smart-homepage-muted" });
  if (evaluation.metric.needsBaselineConfirmation) reading.createSpan({ text: t("projects.confirmBaseline"), cls: "is-provisional" });
  renderFiveDayTrend(metric, evaluation);
}

function isCumulativeMetric(evaluation: NumericMetricEvaluation): boolean {
  const { metric } = evaluation;
  return metric.dataKind === "record" && metric.aggregate === "sum" && metric.window.kind === "all-history"
    && metric.baseline !== null && metric.target !== null;
}

function renderCumulativeFeaturedMetric(parent: HTMLElement, evaluation: NumericMetricEvaluation): void {
  const { metric } = evaluation;
  const current = evaluation.value ?? metric.baseline!;
  const target = metric.target!;
  const unit = metric.unit.trim() ? ` ${metric.unit.trim()}` : "";
  const reading = parent.createDiv("sws-project-featured-reading sws-project-cumulative-reading");
  reading.createEl("strong", { text: `${formatMetricNumber(current)} / ${formatMetricNumber(target)}${unit}` });
  reading.createSpan({ text: `${Math.round(evaluation.contribution ?? 0)}%`, cls: "smart-homepage-muted" });
  const progress = parent.createDiv("sws-project-cumulative-progress");
  const track = progress.createDiv("sws-project-cumulative-progress-track");
  track.createDiv("sws-project-cumulative-progress-fill").style.width = `${Math.max(0, Math.min(100, evaluation.contribution ?? 0))}%`;
  track.setAttr("aria-label", t("projects.metricProgress", { percent: Math.round(evaluation.contribution ?? 0) }));
  renderCumulativeDeltaTrend(parent, evaluation);
}

export function rawDeltaMetricSeries(records: NumericMetricRecord[], metricId: string, today = todayDateOnly()): Array<{ date: string; value: number | null }> {
  return Array.from({ length: 5 }, (_, index) => addDateOnlyDays(today, index - 4)!).filter((date): date is string => Boolean(date)).map((date) => {
    const matching = records.filter((record) => record.metricId === metricId && record.date === date);
    return { date, value: matching.length ? matching.reduce((sum, record) => sum + record.value, 0) : null };
  });
}

function renderCumulativeDeltaTrend(parent: HTMLElement, evaluation: NumericMetricEvaluation): void {
  const trend = parent.createDiv("sws-project-cumulative-trend");
  trend.createSpan({ text: t("projects.fiveDayDelta"), cls: "smart-homepage-muted" });
  const bars = trend.createDiv("sws-project-cumulative-trend-bars");
  const points = rawDeltaMetricSeries(evaluation.records, evaluation.metric.id);
  const values = points.map((point) => point.value).filter((value): value is number => value !== null);
  const max = Math.max(1, ...values.map((value) => Math.abs(value)));
  points.forEach((point) => {
    const slot = bars.createSpan({ cls: `sws-project-cumulative-trend-slot${point.value === null ? " is-missing" : ""}` });
    slot.setAttr("title", `${point.date} · ${point.value === null ? t("projects.noDelta") : formatMetricValue(point.value, evaluation.metric.unit)}`);
    if (point.value !== null) slot.style.setProperty("--sws-cumulative-delta-scale", String(Math.max(0.16, Math.abs(point.value) / max)));
  });
}

export function latestRawMetricRecord(records: NumericMetricRecord[], metricId: string, today = todayDateOnly()): NumericMetricRecord | null {
  return records.filter((record) => record.metricId === metricId && record.date <= today)
    .sort((left, right) => right.date.localeCompare(left.date) || (right.line ?? 0) - (left.line ?? 0))[0] ?? null;
}

export function rawFiveDayMetricSeries(records: NumericMetricRecord[], metricId: string, today = todayDateOnly()): Array<{ date: string; value: number | null }> {
  return Array.from({ length: 5 }, (_, index) => addDateOnlyDays(today, index - 4)!).filter(Boolean).map((date) => ({
    date,
    value: records.filter((record) => record.metricId === metricId && record.date === date).at(-1)?.value ?? null
  }));
}

function renderFiveDayTrend(parent: HTMLElement, evaluation: NumericMetricEvaluation): void {
  const today = todayDateOnly();
  const points = rawFiveDayMetricSeries(evaluation.records, evaluation.metric.id, today);
  const values = points.map((point) => point.value).filter((value): value is number => value !== null);
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 0;
  const trend = parent.createDiv("sws-project-five-day-trend");
  points.forEach((point, index) => {
    const slot = trend.createDiv(`sws-project-trend-slot${index === 4 ? " is-today" : ""}${point.value === null ? " is-missing" : ""}`);
    slot.setAttr("title", `${point.date} · ${point.value === null ? t("projects.noRecord") : formatMetricValue(point.value, evaluation.metric.unit)}`);
    const normalized = point.value === null ? 0 : max === min ? 56 : 18 + (point.value - min) / (max - min) * 70;
    slot.createDiv("sws-project-trend-mark").style.height = `${normalized}%`;
    if (index === 4) slot.createSpan({ text: t("projects.today") });
  });
}

function flattenProjects(nodes: ProjectWorkspaceNode[], lineage: string[] = []): Array<{ project: ProjectItem; lineage: string[] }> {
  return nodes.flatMap((node) => [
    { project: node.project, lineage },
    ...flattenProjects(node.children, [...lineage, node.project.name])
  ]);
}

function matchesFilter(project: ProjectItem, filter: string): boolean {
  if (filter === "all") return true;
  if (filter === "archived" || filter === "deleted") return project.retention === filter;
  if (project.retention && project.retention !== "active") return false;
  if (filter === "completed") return project.completed;
  if (filter === "abolished") return project.abolished;
  if (filter === "overdue") return !project.completed && !project.abolished && (project.remainingDays ?? 0) < 0;
  return !project.completed && !project.abolished && (project.remainingDays === null || project.remainingDays >= 0);
}

function compareProjects(a: ProjectItem, b: ProjectItem, sort: string): number {
  if (sort === "name") return a.name.localeCompare(b.name, "zh-Hans-CN");
  if (sort === "progress") return (b.overallProgress ?? -1) - (a.overallProgress ?? -1) || a.name.localeCompare(b.name, "zh-Hans-CN");
  return (a.dueDate?.getTime() ?? Number.MAX_SAFE_INTEGER) - (b.dueDate?.getTime() ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name, "zh-Hans-CN");
}

export function projectProgressDeltaPresentation(delta: number | null | undefined): { text: string; className: "is-up" | "is-down"; title: string } | null {
  if (delta === null || delta === undefined || !Number.isFinite(delta) || Math.abs(delta) < 0.05) return null;
  const rounded = Math.round(Math.abs(delta) * 10) / 10;
  if (rounded === 0) return null;
  const magnitude = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  const up = delta > 0;
  return {
    text: `${up ? "+" : "−"}${magnitude}%`,
    className: up ? "is-up" : "is-down",
    title: `较昨日${up ? t("projects.growth") : t("projects.decline")} ${magnitude} 个百分点`
  };
}

function remainingLabel(project: ProjectItem): string {
  if (project.completed) return project.completedAt ? t("projects.closedDate", { date: project.completedAt }) : t("projects.closed");
  if (project.abolished) return t("projects.abolished");
  if (project.lifecycleState === "pending") return t("projects.pendingCompletion");
  return projectRemainingTimeLabel(project.remainingDays);
}

function projectCountdownTone(project: ProjectItem): "" | "is-near" | "is-urgent" | "is-overdue" {
  if (project.completed || project.abolished || project.lifecycleState === "pending" || project.remainingDays === null) return "";
  if (project.remainingDays < 0) return "is-overdue";
  if (project.remainingDays <= 3) return "is-urgent";
  if (project.remainingDays <= 7) return "is-near";
  return "";
}
