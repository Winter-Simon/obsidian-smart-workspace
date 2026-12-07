import { applyHeroReadability } from "./hero-readability";
import { FOCUS_MODES } from "../focus/launch-model";
import { projectNextAction } from "../data/project-detail";
import { executionTotals, matchesFocusMainline } from "../focus/execution";
import { focusVisualState } from "../focus/presentation";
import type { FocusSession } from "../focus/types";
import SmartHomepagePlugin from "../main";
import { ProjectDispatchData, TodayReport } from "../data/workspace";
import { formatDate } from "../utils/date";
import { renderTodos } from "./modules/todos";
import type { SmartModuleId } from "../settings";
import { buildNaturalWeekAxis } from "../data/natural-week";
import { gradeClass, gradeLabel, outcomeVisibleKey, visibleStateChanged } from "../feedback/presentation";
import { gradeForScore } from "../feedback/daily-outcome";
import { habitStreakUnit } from "../data/habits";
import { createButton, createStatusBadge } from "../ui/primitives";
import { Menu, setIcon } from "obsidian";
import type { DailyGapHistoryEntry } from "../data/daily-gap";
import { historicalRecordWritten, historicalRecordLabel } from "../data/daily-gap";
import { historyAttention, pendingHistoricalResponseCount, pendingHistoricalProjectCount, pendingHistoricalGapEntries, type HistoryAttention } from "./status-rail-state";
import { openDailyCosmosDetail, patchDailyCosmos, renderDailyCosmos } from "./daily-cosmos";
import { streakCosmosProgress } from "./daily-cosmos-model";
import { patchDailyFlow, renderDailyFlow } from "./daily-flow";

const executionRails = new WeakMap<HTMLElement, {
  data: ProjectDispatchData;
  history: FocusSession[];
  date?: string;
  committed?: ReturnType<typeof executionTotals>;
}>();

export function renderDispatchConsole(plugin: SmartHomepagePlugin, parent: HTMLElement, data: ProjectDispatchData): void {
  renderMainlineRail(plugin, parent, data);
  renderFeedbackStrip(plugin, parent, data.report, data.gapHistory ?? []);
  const main = parent.createDiv("sws-dispatch-main-content");
  const grid = main.createDiv("smart-workspace-dashboard");
  renderDispatchModule(plugin, grid, "today-todos", data);
}

export function patchTodayMainlineProjection(plugin: SmartHomepagePlugin, root: HTMLElement, data: ProjectDispatchData): boolean {
  const current = root.querySelector<HTMLElement>(".sws-mainline-rail");
  if (!current) return false;
  const staging = document.createElement("div");
  const oldCosmos = current.querySelector<HTMLButtonElement>(".sws-daily-cosmos-button") ?? undefined;
  renderMainlineRail(plugin, staging, data, oldCosmos);
  const fresh = staging.querySelector<HTMLElement>(".sws-mainline-rail");
  if (!fresh) return false;
  current.replaceWith(fresh);
  patchTodayFocus(plugin, root);
  return true;
}

function renderMainlineRail(plugin: SmartHomepagePlugin, parent: HTMLElement, data: ProjectDispatchData, reuseCosmos?: HTMLButtonElement): void {
  const rail = parent.createDiv(`sws-mainline-rail${data.mainline ? " has-mainline" : " is-empty"}`);
  const backdrop = rail.createDiv({ cls: "sws-mainline-backdrop", attr: { "aria-hidden": "true" } });
  const background = plugin.mainlineBackgroundResourcePath();
  if (background) {
    rail.addClass("has-custom-background", "sws-readable-hero");
    const escaped = background.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    backdrop.style.setProperty("--sws-mainline-background-image", `url("${escaped}")`);
    backdrop.style.setProperty("--sws-mainline-background-size", plugin.settings.mainlineBackgroundFit);
    const focalX = Math.min(100, Math.max(0, plugin.settings.mainlineBackgroundFocalX));
    const focalY = Math.min(100, Math.max(0, plugin.settings.mainlineBackgroundFocalY));
    backdrop.style.setProperty("--sws-mainline-background-position", `${focalX}% ${focalY}%`);
    backdrop.style.setProperty("--sws-mainline-background-origin", `${focalX}% ${focalY}%`);
    backdrop.style.setProperty("--sws-mainline-background-zoom", String(Math.min(220, Math.max(100, plugin.settings.mainlineBackgroundZoom)) / 100));
    backdrop.style.setProperty("--sws-mainline-image-opacity", String(1 - plugin.settings.mainlineBackgroundTransparency / 100));
    rail.style.setProperty("--sws-mainline-overlay-opacity", String(plugin.settings.mainlineBackgroundOverlayStrength / 100));
    rail.style.setProperty("--sws-hero-veil-strength", String(plugin.settings.mainlineBackgroundOverlayStrength / 100));
    rail.win.requestAnimationFrame(() => void applyHeroReadability(plugin, rail));
  }
  const content = rail.createDiv("sws-mainline-content");
  if (data.mainline) {
    const eyebrow = content.createDiv("sws-mainline-title");
    setIcon(eyebrow.createSpan({ cls: "sws-mainline-identity", attr: { "aria-hidden": "true" } }), "target");
    eyebrow.createSpan({ text: "今日主线", cls: "sws-mainline-eyebrow" });
    if (data.mainline.projectName) eyebrow.createSpan({ text: `· ${data.mainline.projectName}`, cls: "sws-mainline-title-text" });
    const project = data.projects.find(item => item.stableId === data.mainline?.projectId);
    const next = data.mainline.ref.kind === "todo"
      ? data.mainline.title
      : (project ? projectNextAction(project.projectTodos) : null) || data.mainline.title;
    const label = content.createDiv("sws-mainline-label");
    label.createSpan({ text: next, cls: "sws-mainline-heading-text" });
    if (data.mainline.completed) {
      const done = label.createSpan({ cls: "sws-mainline-complete", attr: { "aria-label": "已完成" } });
      setIcon(done, "circle-check");
    }
  } else {
    const eyebrow = content.createDiv("sws-mainline-title");
    setIcon(eyebrow.createSpan({ cls: "sws-mainline-identity", attr: { "aria-hidden": "true" } }), "target");
    eyebrow.createSpan({ text: "今日主线", cls: "sws-mainline-eyebrow" });
    content.createDiv({ text: "尚未选择主线", cls: "sws-mainline-label" });
  }
  const body = content.createDiv("sws-mainline-body");
  if (data.mainline) {
    if (data.focusContext?.latestMainlineNote) {
      const last = body.createDiv("sws-mainline-detail");
      setIcon(last.createSpan({ cls: "sws-mainline-detail-icon", attr: { "aria-hidden": "true" } }), "file-check-2");
      last.createSpan({ text: "最近产出", cls: "sws-mainline-detail-label" });
      last.createSpan({ text: data.focusContext.latestMainlineNote, cls: "sws-mainline-detail-value" });
    }
  } else {
    body.createDiv({ text: "从今日待办或今日推进中指定一项", cls: "sws-mainline-empty-copy" });
  }
  const cosmosArea = rail.createDiv("sws-mainline-cosmos");
  if (reuseCosmos) {
    // Preserve its RAF and DOM between focus/mainline changes; do not construct a throwaway animation.
    cosmosArea.appendChild(reuseCosmos);
    const svg = reuseCosmos.querySelector<SVGSVGElement>(".sws-daily-cosmos-svg");
    if (svg) patchDailyCosmos(svg, streakCosmosProgress(data.report.streak.current));
  } else {
    const cosmosButton = cosmosArea.createEl("button", {
      cls: "sws-daily-cosmos-button",
      attr: { type: "button", title: "查看 Streak 连胜成长", "aria-label": "查看 Streak 连续坚持和星体成长" }
    });
    renderDailyCosmos(cosmosButton, streakCosmosProgress(data.report.streak.current), true);
    cosmosButton.addEventListener("click", () => openDailyCosmosDetail(plugin.app, plugin.lastDispatchData?.report ?? data.report));
  }
  cosmosArea.createEl("strong", {
    text: `${data.report.streak.current} 天`,
    cls: "sws-mainline-cosmos-percent"
  });
  cosmosArea.createSpan({ text: "连续坚持 · 点击查看", cls: "sws-mainline-cosmos-caption" });
  const footer = rail.createDiv("sws-mainline-footer");
  footer.createDiv("sws-mainline-live");
  const actions = footer.createDiv("sws-mainline-actions");
  if (data.mainline) {
    createButton(actions, {
      text: plugin.focusController.active ? "打开专注" : "继续专注",
      className: "mod-cta sws-mainline-focus",
      onClick: () => plugin.openFocusForMainline(data.mainline!)
    });
    const more = createButton(actions, {
      text: "更多",
      className: "sws-mainline-more",
      onClick: (event) => openMainlineActionsMenu(plugin, event, data)
    });
    more.setAttribute("aria-label", "今日主线更多操作");
    more.title = "切换主线、选择专注模式或结束专注";
    more.empty();
    setIcon(more, "ellipsis");
  } else {
    createButton(actions, {
      text: "选择主线",
      className: "mod-cta sws-mainline-focus",
      onClick: (event) => openMainlineMenu(plugin, event, data)
    });
  }
  executionRails.set(rail, { data, history: [] });
  patchTodayFocus(plugin, parent);
  void plugin.focusController.store.history().then(history => {
    executionRails.set(rail, { data, history });
    if (rail.isConnected) patchTodayFocus(plugin, parent);
  }).catch(console.error);
}

function openMainlineActionsMenu(plugin: SmartHomepagePlugin, event: MouseEvent, data: ProjectDispatchData): void {
  const menu = new Menu();
  menu.addItem(item => item.setTitle("切换主线").setIcon("repeat-2").onClick(() => openMainlineMenu(plugin, event, data)));
  menu.addSeparator();
  FOCUS_MODES.forEach(mode => menu.addItem(item => item
    .setTitle(`专注模式 · ${mode.label}`)
    .setChecked(mode.value === plugin.focusPreset.mode)
    .onClick(() => void plugin.setFocusPresetMode(mode.value))));
  const active = plugin.focusController.active;
  if (active && data.mainline && matchesFocusMainline(active.session, {
    projectId: data.mainline.projectId,
    todoId: data.mainline.ref.kind === "todo" ? data.mainline.ref.todoId : undefined
  })) {
    menu.addSeparator();
    menu.addItem(item => item.setTitle("结束本次专注").setIcon("square").onClick(() => void plugin.endCurrentFocus()));
  }
  menu.showAtMouseEvent(event);
}

function openMainlineMenu(plugin: SmartHomepagePlugin, event: MouseEvent, data: ProjectDispatchData): void {
  const menu = new Menu();
  const actions = data.projectActions.filter((action) => action.status !== "completed");
  const todos = data.todos.filter((todo) => !todo.completed && todo.stableId);
  if (actions.length) {
    actions.forEach((action) => menu.addItem((item) => item
      .setTitle(`${action.metricName ?? action.title} · ${action.projectName}`)
      .setIcon("target")
      .onClick(() => void plugin.setTodayMainlineProjectAction(action))));
  }
  if (todos.length) {
    if (actions.length) menu.addSeparator();
    todos.forEach((todo) => menu.addItem((item) => item
      .setTitle(todo.text)
      .setIcon("circle")
      .onClick(() => void plugin.setTodayMainlineTodo(todo))));
  }
  if (data.mainline) {
    menu.addSeparator();
    menu.addItem((item) => item.setTitle("取消今日主线").setIcon("x").onClick(() => void plugin.clearTodayMainline()));
  }
  menu.showAtMouseEvent(event);
}

export function renderDispatchModule(plugin: SmartHomepagePlugin, parent: HTMLElement, id: SmartModuleId, data: ProjectDispatchData): HTMLElement | null {
  if (id === "today-todos") {
    const host = parent.createDiv("smart-workspace-module smart-workspace-todos");
    host.dataset.smartModule = id;
    host.dataset.smartModuleState = dispatchModuleState(data);
    renderTodos(plugin, host, data.todos, data.recordSupervisions, data.diaryStatus, data.projectActions, data.projectDispatchPendingIds);
    return host;
  }
  // Decision review moved to the dedicated Review workspace in 0.14.
  if (id === "due-decisions") return null;
  // Kept as a compatibility ID in persisted settings, but no longer rendered in dispatch.
  if (id === "project-progress") return null;
  return null;
}

/** UI preferences are patched locally and do not invalidate business DOM. */
export function dispatchModuleState(data: ProjectDispatchData): string {
  return JSON.stringify({
    todos: data.todos.map(({ file, ...todo }) => [file.path, todo]),
    records: data.recordSupervisions.map(({ file, ...record }) => [file?.path, record]),
    projectActions: data.projectActions.map((action) => [action.id, action]),
    projectDispatchPendingIds: data.projectDispatchPendingIds,
    diaryStatus: data.diaryStatus
  });
}

export function renderFeedbackStrip(plugin: SmartHomepagePlugin, parent: HTMLElement, report: TodayReport, gapHistory: readonly DailyGapHistoryEntry[]): void {
  const showStatusRail = plugin.settings.feedbackEnabled && plugin.settings.showTodayStatusRail;
  const showLegacySummary = plugin.settings.showLegacyDailySummaryEntry;
  if (!showStatusRail && !showLegacySummary) return;
  const strip = parent.createDiv("sws-feedback-strip sws-today-status-rail");
  strip.dataset.smartFeedbackStrip = "true";
  if (showStatusRail) {
    const outcome = strip.createDiv("sws-feedback-strip-item sws-daily-outcome sws-today-grade-indicator");
    outcome.dataset.smartFeedbackOutcome = outcomeVisibleKey(report.outcome);
    outcome.createEl("strong", { text: gradeLabel(report.outcome.grade), cls: `sws-feedback-grade ${gradeClass(report.outcome.grade)}` });
    outcome.createSpan({ text: "评分", cls: "sws-feedback-label" });
    setTodayGradeIndicator(outcome, report.outcome.grade, report.outcome.state === "locked");
    // Streak will have an independent, larger visual surface. No placeholder here.
    renderTodayProgress(plugin, strip, report);
    renderHistoricalGapSummary(strip, pendingHistoricalGapEntries(gapHistory)[0]);
    renderHistoryAttention(plugin, strip, gapHistory);
  }
  if (showLegacySummary) {
    const close = createButton(strip, { text: "收卷", className: "sws-feedback-close", disabled: report.closed, onClick: () => plugin.closeToday() });
    close.dataset.smartFeedbackClose = String(report.closed);
    renderCloseAction(close, report.closed);
  }
  plugin.renderInstrumentation.increment("feedback");
}

export function renderWeeklyStatus(plugin: SmartHomepagePlugin, parent: HTMLElement, days: Array<{ date: string; closed: boolean }>, habits: TodayReport["habits"]): void {
  const axis = buildNaturalWeekAxis();
  const completions = new Map(days.map((day) => [day.date, day.closed]));
  const week = parent.createDiv("smart-natural-week");
  const header = week.createDiv("smart-natural-week-header");
  header.createSpan();
  axis.forEach((day) => {
    const cell = header.createDiv(day.today ? "is-today" : "");
    cell.createSpan({ text: day.weekday });
    cell.createSpan({ text: day.dayOfMonth, cls: "smart-natural-week-date" });
  });
  const roll = week.createDiv("smart-natural-week-row");
  roll.createSpan({ text: "收卷", cls: "smart-natural-week-name" });
  const today = formatDate(new Date());
  axis.forEach((day) => {
    const complete = completions.get(day.date) === true;
    const future = day.date > today;
    const item = roll.createDiv(day.today ? "is-today" : "");
    item.dataset.smartKey = day.date;
    const dot = item.createEl("button", { cls: `smart-workspace-day-dot${complete ? " is-complete" : ""}${future ? " is-future" : ""}`, attr: { title: `${day.date} · ${future ? "未来" : complete ? "已收卷" : "未收卷"}`, "aria-label": day.date } });
    dot.addEventListener("click", () => void plugin.openFile(`${plugin.settings.diaryFolder}/${day.date}.md`));
  });
}

export function patchFeedbackStrip(plugin: SmartHomepagePlugin, strip: HTMLElement, report: TodayReport, gapHistory: readonly DailyGapHistoryEntry[] | undefined = plugin.lastDispatchData?.gapHistory): boolean {
  let changed = false;
  const outcome = strip.querySelector<HTMLElement>("[data-smart-feedback-outcome]");
  const outcomeKey = outcomeVisibleKey(report.outcome);
  if (outcome && visibleStateChanged(outcome.dataset.smartFeedbackOutcome, outcomeKey)) {
    outcome.dataset.smartFeedbackOutcome = outcomeKey;
    setTodayGradeIndicator(outcome, report.outcome.grade, report.outcome.state === "locked");
    changed = true;
  }
  const progress = strip.querySelector<HTMLElement>("[data-smart-today-progress]");
  const progressKey = String(report.outcome.score);
  if (progress && visibleStateChanged(progress.dataset.smartTodayProgress, progressKey)) {
    progress.dataset.smartTodayProgress = progressKey;
    const track = progress.querySelector<HTMLElement>(".sws-today-progress-track");
    if (track) patchDailyFlow(track, report.outcome.score);
    progress.setAttr("aria-label", `今日进度 ${report.outcome.score}%`);
    changed = true;
  }
  // Streak-owned projection, including updates where today’s score is unchanged.
  const cosmosArea = strip.previousElementSibling?.matches(".sws-mainline-rail")
    ? strip.previousElementSibling as HTMLElement : strip.parentElement?.querySelector<HTMLElement>(".sws-mainline-rail");
  const cosmosSvg = cosmosArea?.querySelector<SVGSVGElement>(".sws-daily-cosmos-svg");
  if (cosmosSvg) patchDailyCosmos(cosmosSvg, streakCosmosProgress(report.streak.current));
  const streakNumber = cosmosArea?.querySelector<HTMLElement>(".sws-mainline-cosmos-percent");
  const streakText = `${report.streak.current} 天`;
  if (streakNumber && streakNumber.textContent !== streakText) {
    streakNumber.setText(streakText);
    changed = true;
  }
  const latestGap = pendingHistoricalGapEntries(gapHistory ?? [])[0];
  const gapItem = strip.querySelector<HTMLElement>("[data-smart-daily-gap]");
  const gapKey = latestGap ? historicalGapVisibleKey(latestGap) : "";
  if (gapItem) {
    gapItem.hidden = !latestGap;
    gapItem.style.display = latestGap ? "" : "none";
    if (latestGap && visibleStateChanged(gapItem.dataset.smartDailyGap, gapKey)) {
      gapItem.dataset.smartDailyGap = gapKey;
      gapItem.querySelector<HTMLElement>(".sws-daily-gap-copy")?.setText(historicalGapSummaryText(latestGap));
      gapItem.setAttr("title", historicalGapSummaryTitle(latestGap));
      changed = true;
    }
  }
  const historyButton = strip.querySelector<HTMLButtonElement>("[data-smart-history-attention]");
  if (historyButton && patchHistoryAttention(historyButton, gapHistory ?? [])) changed = true;
  const close = strip.querySelector<HTMLButtonElement>("[data-smart-feedback-close]");
  const closeKey = String(report.closed);
  if (close && close.dataset.smartFeedbackClose !== closeKey) {
    close.dataset.smartFeedbackClose = closeKey;
    close.disabled = report.closed;
    renderCloseAction(close, report.closed);
    changed = true;
  }
  if (changed) plugin.renderInstrumentation.increment("feedback");
  return changed;
}

/** Fast visual-only preview for the Today score while persistence runs. */
export function patchDailyCosmosProgress(strip: HTMLElement, value: number): void {
  if (!Number.isFinite(value)) return;
  const progress = strip.querySelector<HTMLElement>("[data-smart-today-progress]");
  if (!progress) return;
  const previous = Number(progress.dataset.smartTodayProgress);
  progress.dataset.smartTodayProgress = String(value);
  const track = progress.querySelector<HTMLElement>(".sws-today-progress-track");
  if (track) patchDailyFlow(track, value, Number.isFinite(previous) && value > previous);
  const grade = strip.querySelector<HTMLElement>("[data-smart-feedback-outcome]");
  if (grade && !grade.dataset.smartFeedbackOutcome?.endsWith("|locked")) {
    setTodayGradeIndicator(grade, gradeForScore(value), false);
  }
  progress.setAttr("aria-label", "今日进度 " + value + "%");
}

function setTodayGradeIndicator(target: HTMLElement, grade: TodayReport["outcome"]["grade"], locked: boolean): void {
  const label = target.querySelector<HTMLElement>(".sws-feedback-grade");
  if (label) {
    label.setText(gradeLabel(grade));
    label.className = `sws-feedback-grade ${gradeClass(grade)}`;
  }
  target.setAttr("title", `${locked ? "今日最终评分" : "今日实时评分"}：${gradeLabel(grade)}`);
  target.setAttr("aria-label", `${locked ? "今日最终评分" : "今日实时评分"}：${gradeLabel(grade)}`);
}

function renderHistoricalGapSummary(parent: HTMLElement, entry: DailyGapHistoryEntry | undefined): void {
  // The text is a passive status, not a second competing history button.
  // The adjacent compact clock button owns navigation and pending attention.
  const item = parent.createSpan({ cls: "sws-feedback-strip-item sws-daily-gap" });
  item.hidden = !entry;
  item.style.display = entry ? "" : "none";
  if (entry) {
    item.dataset.smartDailyGap = historicalGapVisibleKey(entry);
    item.createSpan({ text: historicalGapSummaryText(entry), cls: "sws-daily-gap-copy" });
    item.setAttr("title", historicalGapSummaryTitle(entry));
  } else {
    item.createSpan({ text: "", cls: "sws-daily-gap-copy" });
  }
}

function renderHistoryAttention(plugin: SmartHomepagePlugin, parent: HTMLElement, entries: readonly DailyGapHistoryEntry[]): void {
  const action = parent.createEl("button", {
    cls: "sws-history-attention",
    attr: { type: "button", "data-smart-history-attention": "true" }
  });
  action.createSpan({ cls: "sws-history-attention-icon", attr: { "aria-hidden": "true" } });
  action.createSpan({ cls: "sws-history-attention-count", attr: { "aria-hidden": "true" } });
  action.addEventListener("click", () => void plugin.openDailyGapHistory());
  patchHistoryAttention(action, entries);
}

function patchHistoryAttention(action: HTMLButtonElement, entries: readonly DailyGapHistoryEntry[]): boolean {
  const state: HistoryAttention = historyAttention(entries);
  const previousCount = action.dataset.smartHistoryCount;
  const previousSignature = action.dataset.smartHistorySignature;
  // Keep the entry point visible even when there are no outstanding gaps.
  // Motion is CSS-driven and applies only to has-pending, never the green tick.
  action.hidden = false;
  action.style.removeProperty("display");
  if (previousCount === String(state.count) && previousSignature === state.signature) return false;
  action.dataset.smartHistoryCount = String(state.count);
  action.dataset.smartHistorySignature = state.signature;
  const pending = state.count > 0;
  action.toggleClass("has-pending", pending);
  action.toggleClass("is-clear", !pending);
  // Do not reconstruct the SVG on every status update: only transitions
  // between the actionable alert and the all-clear state change its symbol.
  if ((previousCount === undefined) || (Number(previousCount) > 0) !== pending) {
    const icon = action.querySelector<HTMLElement>(".sws-history-attention-icon");
    if (icon) setIcon(icon, pending ? "clock-alert" : "circle-check");
  }
  action.querySelector<HTMLElement>(".sws-history-attention-count")?.setText(state.count > 99 ? "99+" : state.count > 0 ? String(state.count) : "");
  const parts = [
    state.commitments ? "待回应 " + state.commitments : "",
    state.unadvancedProjects ? "项目待确认 " + state.unadvancedProjects : "",
    state.missingRecords ? "未写实录 " + state.missingRecords : ""
  ].filter(Boolean);
  const title = state.count
    ? "过去 " + state.affectedDays + " 日存在 " + state.count + " 项缺口（" + parts.join(" · ") + "）；点击查看与处理"
    : "暂无待处理缺口；点击查看缺口记录";
  action.setAttr("aria-label", title);
  action.setAttr("title", title);
  return true;
}

function historicalGapSummaryText(entry: DailyGapHistoryEntry): string {
  const gap = entry.snapshot;
  const prefix = entry.date === previousDateOnly() ? "昨日" : entry.date.slice(5).replace("-", "/");
  if (gap.dayState === "no-commitment") return !historicalRecordWritten(entry)
    ? `${prefix} · 无承诺 · 无实录` : `${prefix} · 无承诺`;
  const parts: string[] = [];
  const pending = historicalPendingResponseCount(gap);
  if (pending > 0) parts.push(`待回应 ${pending}`);
  if (gap.projects.unadvanced > 0) parts.push(`项目未推进 ${gap.projects.unadvanced}`);
  if (!historicalRecordWritten(entry)) parts.push("无实录");
  return `${prefix} · ${parts.length ? parts.join(" · ") : "缺口已回应"}`;
}

function historicalGapSummaryTitle(entry: DailyGapHistoryEntry): string {
  const gap = entry.snapshot;
  return `${entry.date} · 当日未回应 ${gap.commitments.unresolved} · 当前待回应 ${historicalPendingResponseCount(gap)} · 项目未推进 ${gap.projects.unadvanced}（待确认 ${pendingHistoricalProjectCount(gap)}）· 实录 ${historicalRecordLabel(entry)}。点击查看缺口记录。`;
}

function historicalGapVisibleKey(entry: DailyGapHistoryEntry): string {
  const gap = entry.snapshot;
  return `${entry.date}|${gap.dayState}|${gap.commitments.total}|${gap.commitments.completed}|${gap.commitments.deferred}|${gap.commitments.abandoned}|${gap.commitments.unresolved}|${historicalPendingResponseCount(gap)}|${gap.projects.expected}|${gap.projects.advanced}|${gap.projects.unadvanced}|${gap.records.count}|${entry.recordWrittenNow ?? "unknown"}`;
}

function historicalPendingResponseCount(gap: DailyGapHistoryEntry["snapshot"]): number {
  return pendingHistoricalResponseCount(gap);
}

function previousDateOnly(): string {
  const date = new Date();
  date.setDate(date.getDate() - 1);
  return formatDate(date);
}

function renderTodayProgress(plugin: SmartHomepagePlugin, parent: HTMLElement, report: TodayReport): void {
  const value = report.outcome.score;
  const item = parent.createDiv("sws-feedback-strip-item sws-today-progress");
  item.dataset.smartTodayProgress = String(value);
  item.setAttr("aria-label", `今日进度 ${value}%`);
  const track = item.createDiv("sws-today-progress-track");
  const fill = track.createDiv("sws-today-progress-fill");
  fill.style.width = `${value}%`;
  renderDailyFlow(track, fill, value, plugin.settings);
  track.createSpan({ cls: "sws-streak-reference", attr: { title: "Streak 参考线 65%", "aria-label": "Streak 参考线 65%" } });
}

function renderCloseAction(button: HTMLButtonElement, closed: boolean): void {
  button.empty();
  setIcon(button, closed ? "check-check" : "stamp");
  const label = closed ? "今日已收卷" : "今日收卷";
  button.setAttr("aria-label", label);
  button.setAttr("title", label);
}

function formatMainlineFocusDuration(seconds: number): string {
  const minutes = Math.max(0, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `${hours}h ${remainder}m` : `${hours}h`;
}

function streakTitle(report: TodayReport): string {
  const prefix = "连续 " + report.streak.current + " 天";
  if (report.streak.todayState === "pending") return prefix + "；今日尚未结算";
  return prefix + (report.streak.todayQualified ? "；今日计入 Streak" : "；今日未计入 Streak");
}

function streakVisibleKey(report: TodayReport): string {
  return `${report.streak.current}|${report.streak.best}|${report.streak.todayQualified}|${report.streak.todayState}`;
}


export function renderHabitWeekGrid(parent: HTMLElement, habits: TodayReport["habits"], showStreak: boolean, showHeader = true): void {
  const section = parent.createDiv("smart-habit-week");
  if (showHeader) {
    const axis = buildNaturalWeekAxis();
    const head = section.createDiv("smart-natural-week-header");
    head.createSpan();
    axis.forEach((day) => {
      const cell = head.createDiv(day.today ? "is-today" : "");
      cell.createSpan({ text: day.weekday });
      cell.createSpan({ text: day.dayOfMonth, cls: "smart-natural-week-date" });
    });
  }
  if (!habits.length) {
    section.createDiv("smart-homepage-empty").setText("尚未建立习惯。");
    return;
  }
  habits.forEach((habit) => {
    const row = section.createDiv("smart-natural-week-row smart-habit-week-row");
    const name = row.createSpan("smart-natural-week-name smart-habit-week-name");
    name.createSpan({ text: habit.definition.currentName });
    if (showStreak) name.createEl("small", { text: `连续 ${habit.streak} ${habitStreakUnit(habit.definition)}` });
    habit.week.forEach((day) => {
      const cell = row.createDiv(`smart-habit-day is-${day.status}${day.date === formatDate(new Date()) ? " is-today" : ""}`);
      cell.setAttr("title", `${day.date} · ${habitStatusLabel(day.status)}`);
      cell.createSpan({ text: day.status === "completed" ? "●" : day.status === "missed" || day.status === "pending" ? "○" : "·" });
    });
  });
}

function habitStatusLabel(status: TodayReport["habits"][number]["week"][number]["status"]): string {
  return { completed: "已完成", missed: "未完成", pending: "今日待完成", future: "未来", inactive: "未纳入统计", "not-due": "当日无需执行" }[status];
}



function formatAmount(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/** Patch only the execution projection; never rerender Todo inputs or the splitter. */
export function patchTodayFocus(plugin: SmartHomepagePlugin, root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>(".sws-mainline-rail").forEach(rail => {
    const projection = executionRails.get(rail);
    if (!projection) return;
    const { data, history } = projection;
    const active = plugin.focusController.active;
    const mainline = data.mainline ? { projectId: data.mainline.projectId, todoId: data.mainline.ref.kind === "todo" ? data.mainline.ref.todoId : undefined } : null;
    const matches = Boolean(active && matchesFocusMainline(active.session, mainline));
    rail.toggleClass("is-executing", matches);
    root.querySelectorAll<HTMLElement>("[data-focus-project-id]").forEach(row => row.toggleClass("is-focus-active", Boolean(active && active.session.source.kind !== "free" && row.dataset.focusProjectId === active.session.source.projectId)));
    const today = formatDate(new Date());
    // History only changes on commits; a one-second clock tick projects one session.
    if (!projection.committed || projection.date !== today) {
      projection.committed = executionTotals(history, null, today, mainline);
      projection.date = today;
    }
    const liveTotals = executionTotals([], active, today, mainline);
    const totals = {
      mainline: {
        effectiveSeconds: projection.committed.mainline.effectiveSeconds + liveTotals.mainline.effectiveSeconds,
        pomodoroRounds: projection.committed.mainline.pomodoroRounds + liveTotals.mainline.pomodoroRounds
      }
    };
    const visual = focusVisualState(active);
    const renderLive = (target: HTMLElement, executing: boolean, total: number) => {
      const totalText = String(executing && !matches ? "今日" : "主线今日") + " "
        + formatMainlineFocusDuration(total)
        + (matches || !executing ? " · " + totals.mainline.pomodoroRounds + " 轮" : "");
      // When static totals have not changed, avoid rebuilding DOM on every
      // one-second Focus tick. Active session badges still update normally.
      if (!executing && target.childElementCount === 1
        && target.firstElementChild?.classList.contains("sws-focus-live-total")
        && target.firstElementChild.textContent === totalText) return;
      target.empty();
      if (executing && active) {
        const state = createStatusBadge(target, { text: "", tone: "accent", className: "sws-focus-state-chip" });
        setIcon(state.createSpan({ attr: { "aria-hidden": "true" } }), visual.icon);
        state.createSpan({ text: visual.label });
        if (visual.round) createStatusBadge(target, { text: `第 ${visual.round} 轮`, tone: "muted", className: "sws-focus-round-chip" });
        target.createSpan({ text: active.session.subject, cls: "sws-focus-live-subject" });
        target.createEl("strong", { text: visual.roundCompleted ? `${Math.floor(visual.completedSeconds / 60)} min` : plugin.focusController.clock, cls: "sws-focus-live-clock" });
      }
      target.createSpan({ text: totalText, cls: "sws-focus-live-total" });
    };
    const live = rail.querySelector<HTMLElement>(".sws-mainline-live");
    if (live) { renderLive(live, matches, totals.mainline.effectiveSeconds); live.hidden = !mainline; }
    const button = rail.querySelector<HTMLElement>(".sws-mainline-focus");
    const label = active ? "打开专注" : totals.mainline.effectiveSeconds ? "继续专注" : "开始专注";
    if (mainline && button && button.textContent !== label) button.setText(label);
  });
}

export function refreshTodayFocusHistory(plugin: SmartHomepagePlugin, root: HTMLElement): void {
  const rails = Array.from(root.querySelectorAll<HTMLElement>(".sws-mainline-rail"));
  if (!rails.length) return;
  void plugin.focusController.store.history().then(history => {
    rails.forEach(rail => {
      const projection = executionRails.get(rail);
      if (projection) { projection.history = history; projection.committed = undefined; }
    });
    if (root.isConnected) patchTodayFocus(plugin, root);
  }).catch(console.error);
}
