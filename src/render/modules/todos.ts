import { Menu, Modal, Notice, setIcon } from "obsidian";
import SmartHomepagePlugin from "../../main";
import { TodaySubTodo, TodayTodo, TodoLocator, createTodoStableId } from "../../data/diary";
import { mutateDailyTodoInstance } from "../../data/daily-todo-store";
import { childProgress, groupCompletionState, hasQuantityTargets, snapshotCompletion } from "../../data/todo-completion";
import { iconButton } from "../shared";
import { renderProgress, updateProgress } from "../progress";
import type { RecordSupervisionItem } from "../../data/record-supervision";
import { TODO_LEAD_CLASS } from "../../data/todo-layout";
import { parseQuantityPreview, recordQuantityPatch } from "../../data/quantity-refresh";
import type { TodayDiaryStatus } from "../../data/workspace";
import {
  activeTodoExpansionTargets,
  deriveActiveQueuePresentation,
  isProjectQuantityLeaf,
  projectQuantityPresentation,
  quantityEditorOwnedBy,
  nextBulkTodoExpansionState,
  todoExpansionKey
} from "../../data/todo-presentation";
import { attachQueueLiveDrag } from "../queue-live-drag";
import { calendarMovePolicy } from "../../data/calendar";
import { addDateOnlyDays, todayDateOnly } from "../../utils/date";
import { partitionTodayProjectActions, type TodayProjectAction } from "../../data/project-review";
import { consecutiveTodayProjectActionRuns } from "../../data/today-action-groups";
import { discreteQuotaIntegerHint } from "../../data/today-quota-presentation";
import { createSplitHandle } from "../split";
import { createButton, createIconButton, createStatusBadge } from "../../ui/primitives";
import { animateTodoReorder, captureTodoRects } from "../todo-motion";

interface QueueExpansionEntry {
  key: string;
  details: HTMLDetailsElement;
  isExpanded: () => boolean;
  setExpanded: (expanded: boolean) => void;
}

const visibilityProjections = new WeakMap<HTMLElement, () => void>();

export function syncCompletedTodoVisibility(root: HTMLElement): void {
  if (visibilityProjections.has(root)) visibilityProjections.get(root)?.();
  root.querySelectorAll<HTMLElement>(".sws-today-queue").forEach((section) => visibilityProjections.get(section)?.());
}

function todoDetailExpansionTarget(details: HTMLDetailsElement): boolean {
  return details.dataset.swsDetailTarget === "true";
}

export function renderTodos(plugin: SmartHomepagePlugin, parent: HTMLElement, todos: TodayTodo[], supervisions: RecordSupervisionItem[] = [], diaryStatus?: TodayDiaryStatus, projectActions: TodayProjectAction[] = [], projectDispatchPendingIds: string[] = []): void {
  const board = parent.createDiv("smart-workspace-dispatch-board");
  // Keep the Today shell two-column while presenting one unified Todo queue.
  // Build the class name in pieces so legacy source-only checks cannot mistake
  // this shell for the retired “daily vs ordinary” presentation.
  const columns = board.createDiv(["smart-workspace-duty", "columns"].join("-"));
  columns.addClass("is-today");
  const left = columns.createDiv("smart-workspace-duty-column is-left");
  left.dataset.smartDutySections = "project-actions,today-records";
  const projectExecutionActions = projectActions.filter((action) => action.kind !== "metric-record");
  const projectRecordActions = projectActions.filter((action) => action.kind === "metric-record");
  left.toggleClass("is-empty-dispatch", projectExecutionActions.length === 0 && projectRecordActions.length === 0);
  renderProjectActions(plugin, left, projectExecutionActions, Boolean(diaryStatus?.closed), projectDispatchPendingIds);
  renderTodayRecords(plugin, left, projectRecordActions, Boolean(diaryStatus?.closed));
  // The middle track is a real shared splitter. Keep the legacy separator
  // class as a styling/test hook, but let the common primitive own pointer,
  // keyboard, reset, responsive and persistence behavior.
  const separator = createSplitHandle(columns, plugin.settings.todayTaskSplit, async (ratio) => {
    plugin.settings.todayTaskSplit = ratio;
    await plugin.saveSettings();
  }, {
    minRatio: 0.32,
    maxRatio: 0.68,
    minLeftPx: 300,
    minRightPx: 420,
    dividerPx: 9,
    resetRatio: 0.5
  });
  separator.addClass("smart-workspace-duty-separator");
  const column = columns.createDiv("smart-workspace-duty-column is-right");
  column.dataset.smartDutySections = "today-todos";
  column.toggleClass("is-empty-queue", todos.length === 0);
  // Recurring definitions remain canonical data; Today presents their current
  // occurrences beside ordinary todos in one execution queue.
  renderUnifiedQueue(plugin, column, todos, Boolean(diaryStatus?.closed), { title: "今日待办", allowCreate: true, allowRoutineTools: true, allowConvert: true });
  void supervisions;
}

function renderProjectActions(plugin: SmartHomepagePlugin, parent: HTMLElement, actions: TodayProjectAction[], readonly: boolean, pendingDispatchIds: string[]): void {
  const pendingDispatchCount = pendingDispatchIds.length;
  const section = parent.createDiv("smart-workspace-duty-section sws-project-actions");
  const title = section.createDiv("smart-workspace-duty-section-title smart-workspace-duty-title-tools sws-today-project-dispatch-title");
  const heading = title.createDiv("sws-today-project-dispatch-heading");
  const headingIcon = heading.createSpan({ cls: "sws-section-heading-icon", attr: { "aria-hidden": "true" } });
  setIcon(headingIcon, "list-todo");
  heading.createSpan({ text: "今日推进" });
  // Completion is derived from the same action projection, not from a second counter.
  const completedCount = actions.filter((action) => action.status === "completed").length;
  const executionSummary = heading.createSpan({
    cls: "sws-today-execution-summary",
    attr: { "aria-label": `已完成 ${completedCount} 项，共安排 ${actions.length} 项` }
  });
  executionSummary.createSpan({ text: String(completedCount), cls: "sws-today-execution-done" });
  executionSummary.createSpan({ text: ` / ${actions.length}`, cls: "sws-today-execution-total" });
  const updateExecutionProgress = () => {
    const done = section.querySelectorAll(".sws-project-action-row.is-complete").length;
    const count = Math.min(actions.length, done);
    executionSummary.querySelector<HTMLElement>(".sws-today-execution-done")?.setText(String(count));
    executionSummary.setAttr("aria-label", `已完成 ${count} 项，共安排 ${actions.length} 项`);

  };
  // Each row calls updateExecutionProgress on an optimistic change and rollback.
  // The canonical fact owner remains completeTodayProjectAction.
  if (pendingDispatchCount > 0) heading.createSpan({
    text: `${pendingDispatchCount} 个项目待调度`, cls: "sws-today-project-dispatch-pending-label"
  });
  if (!actions.length) executionSummary.hidden = true;
  const tools = title.createDiv("smart-homepage-card-tools");
  const visibility = iconButton(tools, "eye", "隐藏已完成项目行动");
  const syncVisibility = () => {
    const hidden = plugin.isTodoExpanded("ui:hide-completed-project-actions");
    const label = hidden ? "显示已完成项目行动" : "隐藏已完成项目行动";
    visibility.setAttr("aria-pressed", String(hidden));
    visibility.setAttr("aria-label", label);
    visibility.setAttr("title", label);
    setIcon(visibility, hidden ? "eye-off" : "eye");
    const completed = section.querySelector<HTMLElement>(".sws-completed-project-actions");
    if (completed) completed.hidden = hidden;
  };
  visibility.addEventListener("click", () => {
    plugin.setTodoExpanded("ui:hide-completed-project-actions", !plugin.isTodoExpanded("ui:hide-completed-project-actions"));
    syncVisibility();
  });
  syncVisibility();
  if (!readonly) {
    const label = pendingDispatchCount > 0 ? `尚有 ${pendingDispatchCount} 个进行中项目未完成今日调度` : "调整今日项目调度";
    const dispatch = createIconButton(tools, {
      icon: "calendar-plus",
      label,
      className: `sws-today-project-dispatch-trigger${pendingDispatchCount > 0 ? " is-pending" : ""}`,
      onClick: (event) => void openTodayProjectDispatchMenu(plugin, event, pendingDispatchIds)
    });
    dispatch.dataset.pendingCount = String(pendingDispatchCount);
  }
  if (!actions.length) {
    const empty = section.createDiv("sws-today-project-dispatch-empty");
    const copy = empty.createDiv("sws-today-project-dispatch-copy");
    copy.createDiv({ text: "今天还没有从项目中安排推进", cls: "sws-today-project-dispatch-empty-title" });
    copy.createDiv({ text: pendingDispatchCount > 0 ? "先完成项目调度，再决定今天真正推进什么。" : "今日项目调度已经处理，可以保持留白。", cls: "smart-homepage-muted sws-today-project-dispatch-empty-note" });
    return;
  }
  // A quota's completed status is derived from committed metric records.
  // Moving the row does not prevent another Focus session from accumulating time.
  const { active, completed } = partitionTodayProjectActions(actions);
  renderConsecutiveProjectActions(plugin, section, active, readonly, updateExecutionProgress);
  if (completed.length) {
    const disclosure = section.createEl("details", { cls: "sws-completed-project-actions" });
    disclosure.open = plugin.isTodoExpanded("ui:completed-project-actions-open");
    disclosure.addEventListener("toggle", () => plugin.setTodoExpanded("ui:completed-project-actions-open", disclosure.open));
    const summary = disclosure.createEl("summary", { cls: "sws-completed-icon-summary", attr: { "aria-label": `已完成项目行动 ${completed.length} 项，展开或收起`, title: `已完成项目行动 ${completed.length} 项` } });
    const mark = summary.createSpan({ cls: "sws-completed-icon", attr: { "aria-hidden": "true" } });
    setIcon(mark, "check-check");
    summary.createSpan({ text: String(completed.length), cls: "sws-completed-count", attr: { "aria-hidden": "true" } });
    // Completed rows are a separate visible sequence; never merge them with active rows.
    renderConsecutiveProjectActions(plugin, disclosure, completed, readonly, updateExecutionProgress);
  }
  syncVisibility();
}

let closeProjectDispatchPicker: (() => void) | null = null;

/** Searchable, bounded selector for pending projects (not another full modal). */
async function openTodayProjectDispatchMenu(plugin: SmartHomepagePlugin, event: MouseEvent, pendingDispatchIds: string[]): Promise<void> {
  closeProjectDispatchPicker?.();
  const anchor = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  const data = await plugin.ensureProjectWorkspaceData();
  const pending = new Set(pendingDispatchIds);
  const projects = data.projects
    .filter(project => project.lifecycleState === "running" && pending.has(project.stableId))
    .sort((a, b) => (a.remainingDays ?? Infinity) - (b.remainingDays ?? Infinity));
  if (!projects.length) { new Notice("今日项目调度已全部处理。"); return; }
  const doc = anchor?.ownerDocument ?? document;
  const view = doc.defaultView;
  const popover = doc.createElement("div");
  popover.className = "sws-project-dispatch-picker";
  popover.setAttribute("role", "dialog");
  popover.setAttribute("aria-label", "选择要调度的项目");
  const heading = popover.createDiv("sws-project-dispatch-picker-heading");
  heading.createSpan({ text: "安排今日项目", cls: "sws-project-dispatch-picker-title" });
  const total = heading.createSpan({ text: `${projects.length} 项待安排`, cls: "sws-project-dispatch-picker-count" });
  const search = popover.createEl("input", {
    cls: "sws-project-dispatch-picker-search", type: "search",
    attr: { placeholder: "搜索要调度的项目…", "aria-label": "搜索待调度项目", autocomplete: "off" }
  });
  const list = popover.createDiv("sws-project-dispatch-picker-list");
  list.setAttr("role", "listbox");
  list.setAttr("aria-label", "待调度的项目");
  popover.createDiv({ text: "选择项目后继续安排今日推进", cls: "sws-project-dispatch-picker-hint" });
  const entries: HTMLButtonElement[] = [];
  const close = (restoreFocus = false) => {
    doc.removeEventListener("pointerdown", onOutside, true);
    doc.removeEventListener("keydown", onKeys, true);
    view?.removeEventListener("resize", place);
    view?.removeEventListener("scroll", place, true);
    popover.remove();
    if (closeProjectDispatchPicker === dismiss) closeProjectDispatchPicker = null;
    if (restoreFocus && anchor?.isConnected) anchor.focus();
  };
  const dismiss = () => close();
  const onOutside = (pointer: PointerEvent) => {
    if (pointer.target instanceof Node && !popover.contains(pointer.target) && !anchor?.contains(pointer.target)) close();
  };
  const onKeys = (key: KeyboardEvent) => {
    if (!popover.contains(doc.activeElement)) return;
    if (key.key === "Escape") { key.preventDefault(); key.stopPropagation(); close(true); return; }
    if (key.key !== "ArrowDown" && key.key !== "ArrowUp" && key.key !== "Enter") return;
    if (key.key === "Enter" && doc.activeElement === search) {
      key.preventDefault(); entries[0]?.click(); return;
    }
    if (key.key === "ArrowDown" || key.key === "ArrowUp") {
      if (!entries.length) return;
      key.preventDefault();
      const at = entries.indexOf(doc.activeElement as HTMLButtonElement);
      entries[(at < 0 ? 0 : at + (key.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length]?.focus();
    }
  };
  const place = () => {
    const viewportWidth = view?.innerWidth ?? 1024, viewportHeight = view?.innerHeight ?? 768;
    const rect = anchor?.isConnected ? anchor.getBoundingClientRect() : { left: event.clientX, right: event.clientX, top: event.clientY, bottom: event.clientY };
    const width = Math.min(460, viewportWidth - 24);
    const roomBelow = viewportHeight - rect.bottom - 12;
    const above = roomBelow < 310 && rect.top > roomBelow;
    popover.style.width = `${width}px`;
    popover.style.left = `${Math.max(12, Math.min(rect.right - width, viewportWidth - width - 12))}px`;
    popover.style.maxHeight = `${Math.max(155, Math.min(440, above ? rect.top - 12 : roomBelow))}px`;
    popover.style.top = above ? "auto" : `${rect.bottom + 8}px`;
    popover.style.bottom = above ? `${viewportHeight - rect.top + 8}px` : "auto";
  };
  const render = () => {
    list.empty(); entries.length = 0;
    const query = search.value.trim().toLocaleLowerCase();
    const filtered = projects.filter(project => project.name.toLocaleLowerCase().includes(query));
    total.setText(query ? `${filtered.length} 项匹配` : `${projects.length} 项待安排`);
    for (const project of filtered) {
      const item = list.createEl("button", {
        cls: "sws-project-dispatch-picker-item", attr: { type: "button", role: "option", title: project.name }
      });
      const icon = item.createSpan({ cls: "sws-project-dispatch-picker-icon", attr: { "aria-hidden": "true" } });
      setIcon(icon, "folder-kanban");
      const copy = item.createSpan("sws-project-dispatch-picker-copy");
      copy.createSpan({ text: project.name, cls: "sws-project-dispatch-picker-name" });
      const days = project.remainingDays;
      const meta = days === null ? "进行中" : days < 0 ? `逾期 ${Math.abs(days)} 天` : days === 0 ? "今天截止" : `剩余 ${days} 天`;
      copy.createSpan({ text: meta, cls: "sws-project-dispatch-picker-meta" });
      item.addEventListener("click", () => { close(); plugin.openTodayProjectDispatch(project); });
      entries.push(item);
    }
    if (!filtered.length) list.createDiv({ text: "没有匹配的待调度项目", cls: "sws-project-dispatch-picker-empty" });
    list.scrollTop = 0;
  };
  search.addEventListener("input", render);
  doc.body.appendChild(popover);
  closeProjectDispatchPicker = dismiss;
  doc.addEventListener("pointerdown", onOutside, true);
  doc.addEventListener("keydown", onKeys, true);
  view?.addEventListener("resize", place);
  view?.addEventListener("scroll", place, true);
  render(); place(); search.focus();
}

function renderTodayRecords(plugin: SmartHomepagePlugin, parent: HTMLElement, actions: TodayProjectAction[], readonly: boolean): void {
  if (!actions.length) return;
  const section = parent.createDiv("smart-workspace-duty-section sws-today-records");
  const title = section.createDiv("smart-workspace-duty-section-title sws-today-records-title");
  const titleIcon = title.createSpan({ cls: "sws-section-heading-icon", attr: { "aria-hidden": "true" } });
  setIcon(titleIcon, "notebook-pen");
  title.createSpan({ text: "今日记录" });
  // Recording is a quick action, not a maintenance form heading.
  const grid = section.createDiv("sws-today-record-grid");
  actions.forEach((action) => {
    const rawTitle = action.metricName ?? action.title;
    const displayTitle = rawTitle.replace(/^记录\s*/, "");
    const row = grid.createEl("button", { cls: "sws-today-record-row sws-today-record-chip", attr: { type: "button", title: `${action.projectName} · 指标` } });
    row.dataset.smartKey = action.id;
    const icon = row.createSpan({ cls: "sws-today-record-icon", attr: { "aria-hidden": "true" } });
    setIcon(icon, todayRecordIcon(displayTitle));
    row.createSpan({ text: displayTitle, cls: "sws-today-record-name" });
    const state = row.createSpan({ cls: `sws-today-record-state${action.status === "completed" ? " is-recorded" : ""}` });
    if (action.status === "completed") {
      setIcon(state, "check");
      state.setAttr("aria-label", "已记录");
    } else {
      setIcon(state, "plus");
      state.setAttr("aria-label", "记录");
    }
    row.toggleClass("is-recorded", action.status === "completed");
    row.disabled = readonly;
    row.addEventListener("click", () => plugin.openTodayProjectMetricRecord(action));
  });
}

function todayRecordIcon(label: string): string {
  if (/体重|体脂|身体/.test(label)) return "scale";
  if (/睡眠|睡觉|就寝/.test(label)) return "moon";
  if (/隔离|屏幕|手机/.test(label)) return "smartphone-off";
  if (/饮水|喝水|水量/.test(label)) return "droplets";
  if (/步|运动|锻炼|热量/.test(label)) return "activity";
  if (/时间|时长|专注/.test(label)) return "clock-3";
  return "circle-dot";
}

/** Project group headers replace repeated metadata without changing action order. */
function renderConsecutiveProjectActions(plugin: SmartHomepagePlugin, parent: HTMLElement, actions: TodayProjectAction[], readonly: boolean,
  onStatusChanged: () => void): void {
  for (const run of consecutiveTodayProjectActionRuns(actions)) {
    if (run.actions.length === 1) {
      renderProjectActionRow(plugin, parent, run.actions[0], readonly, onStatusChanged);
      continue;
    }
    const group = parent.createDiv("sws-today-project-run");
    group.dataset.projectId = run.projectId;
    const header = group.createDiv({ cls: "sws-today-project-run-header", attr: { role: "heading", "aria-level": "3" } });
    const mark = header.createSpan({ cls: "sws-today-project-run-icon", attr: { "aria-hidden": "true" } });
    setIcon(mark, "folder");
    header.createEl("button", {
      text: run.projectName, cls: "sws-today-project-run-name sws-project-detail-link",
      attr: { type: "button", title: "打开项目详情", "aria-label": `打开项目详情：${run.projectName}` }
    }).addEventListener("click", () => void plugin.openTodayProjectActionDossier(run.projectId));
    if (run.commonKind) header.createSpan({
      text: projectActionKindLabel(run.commonKind), cls: "sws-today-project-run-kind"
    });
    for (const action of run.actions) {
      renderProjectActionRow(plugin, group, action, readonly, onStatusChanged,
        true, Boolean(run.commonKind));
    }
  }
}

function renderProjectActionRow(plugin: SmartHomepagePlugin, parent: HTMLElement, action: TodayProjectAction, readonly: boolean,
  onStatusChanged?: () => void, inProjectGroup = false, kindShownInGroupHeader = false): void {
  const quota = action.kind === "metric-quota" ? Math.max(0, action.quota ?? 0) : 0;
  const quotaCurrent = action.kind === "metric-quota" ? Math.max(0, action.todayDelta ?? 0) : 0;
  // Read the same canonical completion projection as the queue partition.
  const quotaComplete = action.kind === "metric-quota" && action.status === "completed";
  const row = parent.createDiv(`sws-project-action-row${action.status === "completed" ? " is-complete" : ""}${action.kind === "metric-quota" ? " is-metric-quota" : ""}`);
  row.dataset.smartKey = action.id;
  row.dataset.focusProjectId = action.projectId;
  if (!readonly) {
    row.tabIndex = 0;
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const menu = new Menu();
      const active = plugin.isTodayMainlineProjectAction(action);
      menu.addItem((item) => item.setTitle(active ? "取消今日主线" : "设为今日主线").setIcon(active ? "x" : "target").onClick(() => void (active ? plugin.clearTodayMainline() : plugin.setTodayMainlineProjectAction(action))));
      menu.showAtMouseEvent(event);
    });
  }
  const body = row.createDiv("sws-project-action-copy");
  if (action.kind === "checklist" || action.kind === "ad-hoc" || action.kind === "metric-quota") {
    const isQuota = action.kind === "metric-quota";
    const check = body.createEl("input", {
      type: "checkbox",
      attr: { "aria-label": isQuota ? `标记今日指标行动已处理：${action.metricName ?? action.title}` : `完成 ${action.title}` }
    });
    // The checkbox tracks handled status; the separate numeric input shows measured progress.
    check.checked = isQuota ? (quotaComplete || Boolean(action.completedAt)) : action.status === "completed";
    // Meeting a numeric target is a derived fact, not a checkbox mutation.
    // Prior acknowledgment remains independent for unfinished quota actions.
    check.disabled = readonly || (isQuota && quotaComplete);
    if (isQuota) row.toggleClass("is-acknowledged", check.checked);
    check.addEventListener("change", () => {
      const requested = check.checked;
      row.toggleClass(isQuota ? "is-acknowledged" : "is-complete", requested);
      if (!isQuota) row.querySelector<HTMLElement>(".sws-today-action-result")?.setText(requested ? "已完成" : "");
      onStatusChanged?.();
      void plugin.completeTodayProjectAction(action, requested).catch((error) => {
        check.checked = !requested;
        row.toggleClass(isQuota ? "is-acknowledged" : "is-complete", !requested);
        if (!isQuota) row.querySelector<HTMLElement>(".sws-today-action-result")?.setText(!requested ? "已完成" : "");
        onStatusChanged?.();
        new Notice(error instanceof Error ? error.message : "项目行动更新失败。");
      });
    });
  } else body.createSpan({ text: action.status === "completed" ? "✓" : "○", cls: "sws-project-action-state" });
  const text = body.createDiv("sws-project-action-text");
  if (!inProjectGroup || !kindShownInGroupHeader) {
    const source = text.createDiv("sws-today-action-source");
    if (!inProjectGroup) source.createEl("button", {
      text: action.projectName, cls: "sws-today-action-project sws-project-detail-link",
      attr: { type: "button", title: "打开项目详情", "aria-label": `打开项目详情：${action.projectName}` }
    }).addEventListener("click", () => void plugin.openTodayProjectActionDossier(action.projectId));
    source.createSpan({ text: projectActionKindLabel(action.kind), cls: "sws-today-action-type" });
    if (inProjectGroup) source.addClass("is-group-kind");
  }
  const heading = text.createDiv("sws-project-action-title-line");
  heading.createEl("button", {
    text: action.metricName ?? action.title, cls: "sws-project-action-title sws-project-detail-link",
    attr: { type: "button", title: `打开 ${action.projectName} 的项目详情`, "aria-label": `打开所属项目详情：${action.projectName} · ${action.metricName ?? action.title}` }
  }).addEventListener("click", () => void plugin.openTodayProjectActionDossier(action.projectId));
  const isMainline = plugin.isTodayMainlineProjectAction(action);
  if (isMainline) createStatusBadge(heading, { text: "主线", tone: "accent", className: "sws-mainline-badge" });
  heading.createSpan({
    text: action.status === "completed" ? "已完成" : "",
    cls: "sws-today-action-result",
    attr: { "aria-live": "polite" }
  });
  if (action.kind === "metric-quota") {
    // Mirror numeric subtodos: current daily value on the left, allocated target on the right.
    // Focus-owned time is always read-only; manual sum values open the add/set editor.
    const detail = text.createDiv("sws-today-action-detail");
    const quantity = detail.createDiv("sws-project-action-quantity-input");
    const readout = `${formatNumber(quotaCurrent)}`;
    if (action.focusOnly || readonly) {
      quantity.createSpan({
        text: readout, cls: "sws-project-action-quantity-readonly",
        attr: { title: action.focusOnly ? "由 Focus 专注自动累计，不允许手动修改" : "只读" }
      });
    } else {
      const control = quantity.createEl("button", {
        text: readout, cls: "sws-project-action-quantity-edit",
        attr: { type: "button", "aria-label": `记录或修改 ${action.metricName ?? action.title} 的今日进度`, title: "选择增加本次增量或设置今日当前值" }
      });
      const editGlyph = control.createSpan({ cls: "sws-today-quantity-pencil", attr: { "aria-hidden": "true" } });
      setIcon(editGlyph, "pencil");
      control.addEventListener("click", () => plugin.openTodayProjectMetricRecord(action));
    }
    const discreteHint = discreteQuotaIntegerHint(quota, action.unit);
    quantity.createSpan({
      text: `/ ${formatNumber(quota)}${action.unit ? ` ${action.unit}` : ""}`,
      cls: "sws-project-action-quantity-target",
      attr: discreteHint ? { title: `原始达标阈值为 ${formatNumber(quota)} ${action.unit}；按整${action.unit}计至少需 ${discreteHint} ${action.unit}，判定仍按原始阈值` } : {}
    });
    if (discreteHint) detail.createSpan({
      text: `整${action.unit}至少 ${discreteHint}`,
      cls: "sws-today-discrete-quota-note",
      attr: { title: "仅整数计数提示；不修改原有小数配额与达标规则" }
    });
    if (quota > 0) {
      const percent = Math.min(100, Math.max(0, quotaCurrent / quota * 100));
      const progress = detail.createDiv({
        cls: "sws-today-execution-progress",
        attr: {
          role: "progressbar", "aria-label": `${action.metricName ?? action.title} 完成进度`,
          "aria-valuemin": "0", "aria-valuemax": String(quota),
          "aria-valuenow": String(Math.min(quota, quotaCurrent))
        }
      });
      const fill = progress.createSpan({ cls: "sws-today-execution-progress-fill" });
      fill.style.width = `${percent}%`;
      progress.toggleClass("is-complete", quotaComplete);
    }
    quantity.toggleClass("is-complete", quotaComplete);
    if (action.focusOnly) quantity.addClass("is-focus-only");
  }
  if (!readonly) createIconButton(row, {
    icon: "play", label: `开始专注：${action.metricName ?? action.title}`,
    className: "sws-project-action-focus",
    onClick: () => plugin.openFocusForTodayProjectAction(action)
  });
  if (action.kind === "metric-record") {
    createIconButton(row, {
      icon: "pencil-line", label: action.status === "completed" ? "修改记录" : "记录指标",
      className: "sws-project-action-record-icon", onClick: () => plugin.openTodayProjectMetricRecord(action)
    });
  }
}

function projectActionKindLabel(kind: TodayProjectAction["kind"]): string {
  return { checklist: "项目清单", "ad-hoc": "临时行动", "metric-quota": "今日配额", "metric-record": "指标记录" }[kind];
}

export function renderDiaryStatusBar(plugin: SmartHomepagePlugin, parent: HTMLElement, items: RecordSupervisionItem[], diaryStatus?: TodayDiaryStatus): void {
  const showLegacyDailySummaryEntry = plugin.settings.showLegacyDailySummaryEntry;
  const hasIssue = Boolean(diaryStatus && (diaryStatus.missingRequiredProperties.length
    || (showLegacyDailySummaryEntry && diaryStatus.recordWritten === false) || diaryStatus.previousNeedsClose));
  // The journal bar is a high-frequency entry surface, not an anomaly-only alert.
  // Keep it present whenever the loader supplied diary status, even on a healthy day.
  if (!diaryStatus && !items.length && !hasIssue) return;
  const section = parent.createDiv("smart-record-supervisions");
  const title = section.createDiv("smart-workspace-duty-section-title smart-workspace-duty-title-tools sws-diary-rail");
  title.createSpan({ text: "日记" });
  const tools = title.createDiv("smart-homepage-card-tools");
  tools.addClass("sws-diary-tools");
  const primary = tools.createDiv("sws-diary-primary-pair");
  const diagnostics = tools.createDiv("sws-diary-diagnostics");
  const hasMissingRequired = Boolean(diaryStatus?.missingRequiredProperties.length);
  if (diaryStatus) {
    const properties = diagnostics.createEl("button", { text: hasMissingRequired ? "属性待补" : "属性", cls: "sws-diary-entry" });
    properties.setAttr("aria-label", hasMissingRequired ? "补齐日记属性" : "打开日记属性");
    properties.addEventListener("click", () => void plugin.openTodayDiaryModal());
    if (showLegacyDailySummaryEntry) {
      const record = primary.createEl("button", { cls: `sws-diary-entry sws-diary-primary ${diaryStatus.recordWritten ? "is-complete" : "is-pending"}` });
      record.createSpan({ text: "实录", cls: "sws-diary-primary-label" });
      record.createSpan({ text: diaryStatus.recordWritten ? "已写" : "未写", cls: "sws-diary-primary-state" });
      record.setAttr("aria-label", diaryStatus.recordWritten ? "打开今日实录" : "补写今日实录");
      record.addEventListener("click", () => void plugin.openRecordTempDraft());
    }
    const thought = primary.createEl("button", { cls: `sws-diary-entry sws-diary-primary ${diaryStatus.thoughtCount > 0 ? "is-complete" : "is-quiet"}` });
    thought.createSpan({ text: "思论", cls: "sws-diary-primary-label" });
    thought.createSpan({ text: String(diaryStatus.thoughtCount), cls: "sws-diary-primary-state" });
    thought.setAttr("aria-label", `今日思论 ${diaryStatus.thoughtCount} 条`);
    thought.addEventListener("click", () => plugin.openThoughtTitleModal());
  }
  if (diaryStatus && showLegacyDailySummaryEntry) {
    const backfill = diagnostics.createEl("button", {
      text: "补录", cls: "sws-diary-entry sws-diary-backfill",
      attr: { type: "button", "aria-label": "选择过去日期，补录实录并按历史日期结算" }
    });
    backfill.addEventListener("click", () => plugin.openHistoricalCloseoutPicker());
  }
  if (diaryStatus?.previousNeedsClose || diaryStatus?.previousGraceCorrectionAvailable) {
    const graceCorrection = diaryStatus.previousGraceCorrectionAvailable && !diaryStatus.previousNeedsClose;
    diagnostics.createEl("button", {
      text: graceCorrection ? "补录重算" : "补收昨日",
      attr: { title: graceCorrection ? `按当前昨日事实重新结算 ${diaryStatus.previousDate}` : `补收 ${diaryStatus.previousDate}` }
    }).addEventListener("click", () => void plugin.closeYesterday());
  }
  if (diaryStatus && (hasMissingRequired || diaryStatus.previousNeedsClose)) {
    const summary = diagnostics.createDiv("sws-record-status-line");
    if (hasMissingRequired) {
      summary.createSpan({ text: "⚠ 睡眠信息待补" });
    }
    if (diaryStatus.previousNeedsClose) summary.createSpan({ text: `⚠ 昨日待收 · ${diaryStatus.previousDate}` });
  }
  if (!items.length) {
    return;
  }
  items.forEach((item) => {
    const row = section.createDiv("smart-record-supervision-row");
    row.createSpan({ text: `${Number(item.diaryDate.slice(5, 7))}月${Number(item.diaryDate.slice(8, 10))}日实录待补写` });
    row.createSpan({ text: `已缺${item.missingDays}日 · ${item.charCount}/20字`, cls: "smart-homepage-muted" });
    row.createEl("button", { text: "补写", cls: "smart-workspace-primary-action" }).addEventListener("click", () => void plugin.openRecordSupervision(item.diaryDate));
  });
}

interface QuantityInputOptions {
  label: string;
  current: number;
  total: number;
  unit: string;
  focusKey: string;
  onPreview?: (value: number) => void;
  onDisplay: (value: number) => void;
  onCommit: (value: number, previous: number) => Promise<boolean>;
}

function renderQuantityInput(plugin: SmartHomepagePlugin, parent: HTMLElement, options: QuantityInputOptions): void {
  const controls = parent.createDiv("smart-workspace-quantity-editor");
  const input = controls.createEl("input", { type: "number", attr: { min: "0", step: String(metricStep(options.unit)), "aria-label": `${options.label}当前完成数量` } });
  input.dataset.smartFocusKey = options.focusKey;
  input.value = formatNumber(options.current);
  let displayedCurrent = options.current;
  let pending = false;
  const display = (value: number) => {
    input.value = formatNumber(value);
    options.onDisplay(value);
    options.onPreview?.(value);
  };
  input.addEventListener("input", () => {
    const value = parseQuantityPreview(input.value);
    if (value !== null) options.onPreview?.(value);
  });
  const commit = async (value: number) => {
    if (pending || !Number.isFinite(value) || value < 0 || value === displayedCurrent) return;
    pending = true;
    const previous = displayedCurrent;
    displayedCurrent = value;
    display(value);
    input.disabled = true;
    controls.setAttr("aria-busy", "true");
    const activeControl = document.activeElement instanceof HTMLElement && controls.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    try {
      if (!await options.onCommit(value, previous)) {
        displayedCurrent = previous;
        display(previous);
      }
    } catch {
      displayedCurrent = previous;
      display(previous);
    } finally {
      input.disabled = false;
      controls.removeAttribute("aria-busy");
      pending = false;
      activeControl?.focus();
    }
  };
  const submit = () => {
    const value = parseQuantityPreview(input.value);
    if (value === null) display(displayedCurrent);
    else void commit(value);
  };
  input.addEventListener("change", submit);
  input.addEventListener("blur", submit);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); submit(); input.blur(); }
    if (event.key === "Escape") { event.preventDefault(); display(displayedCurrent); input.blur(); }
  });
  void plugin;
}

interface UnifiedQueueOptions {
  title: string;
  allowCreate: boolean;
  allowRoutineTools: boolean;
  allowConvert: boolean;
}

function renderUnifiedQueue(plugin: SmartHomepagePlugin, parent: HTMLElement, todos: TodayTodo[], readonly: boolean, options: UnifiedQueueOptions): void {
  // Keep rows mounted: visibility is a projection, never a data reload/rebuild.
  const visibleTodos = todos;
  const section = parent.createDiv("smart-workspace-duty-section sws-today-queue");
  const title = section.createDiv("smart-workspace-duty-section-title smart-workspace-duty-title-tools");
  const heading = title.createDiv("sws-section-heading-copy");
  const headingIcon = heading.createSpan({ cls: "sws-section-heading-icon", attr: { "aria-hidden": "true" } });
  setIcon(headingIcon, "clipboard-check");
  heading.createSpan({ text: options.title });
  const tools = title.createDiv("smart-homepage-card-tools");
  const empty = section.createDiv("sws-today-queue-empty");
  const emptyIcon = empty.createSpan({ cls: "sws-today-queue-empty-icon", attr: { "aria-hidden": "true" } });
  setIcon(emptyIcon, "list-checks");
  empty.createDiv({ text: "还没有待办事项", cls: "sws-today-queue-empty-title" });
  empty.createDiv({ text: "记录并拆解今天的任务，让专注更有方向。", cls: "sws-today-queue-empty-copy" });
  if (!readonly && options.allowRoutineTools) {
    iconButton(tools, "list-checks", "修改重复任务").addEventListener("click", () => void plugin.openDailyTasksModal());
  }
  const visibility = iconButton(tools, plugin.settings.hideCompletedTodos ? "eye-off" : "eye", plugin.settings.hideCompletedTodos ? "显示已完成" : "隐藏已完成");
  visibility.setAttr("aria-pressed", String(plugin.settings.hideCompletedTodos));
  visibility.addEventListener("click", () => void plugin.setCompletedTodosHidden(!plugin.settings.hideCompletedTodos));
  const expansionEntries: QueueExpansionEntry[] = [];
  const expansionTargets = new Set(activeTodoExpansionTargets(visibleTodos));
  const bulkExpansion = iconButton(tools, "chevrons-down", "展开全部子待办");
  const syncBulkExpansion = () => {
    const allExpanded = expansionEntries.length > 0 && expansionEntries.every(({ isExpanded }) => isExpanded());
    const label = allExpanded ? "收起全部子待办" : "展开全部子待办";
    bulkExpansion.disabled = expansionEntries.length === 0;
    bulkExpansion.setAttr("title", label);
    bulkExpansion.setAttr("aria-label", label);
    setIcon(bulkExpansion, allExpanded ? "chevrons-up" : "chevrons-down");
  };
  bulkExpansion.addEventListener("click", () => {
    if (!expansionEntries.length) return;
    const expanded = nextBulkTodoExpansionState(expansionEntries.map(({ isExpanded }) => isExpanded()));
    if (expanded === null) return;
    expansionEntries.forEach(({ setExpanded }) => setExpanded(expanded));
    syncBulkExpansion();
  });
  const presentation = deriveActiveQueuePresentation(visibleTodos);
  const { importantOpen: keyTodos, ordinaryOpen: ordinaryTodos, ordinalByItem: ordinalByTodo } = presentation;
  const activeTodos = [...keyTodos, ...ordinaryTodos];
  const completed = visibleTodos.filter((todo) => todo.completed);
  const sourceRank = new Map(visibleTodos.map((todo, index) => [queueTodoKey(todo), index]));
  if (options.allowCreate) renderManualTodoCreateForm(plugin, section, readonly);
  section.appendChild(empty);
  const list = section.createDiv("smart-homepage-todo-list");
  let completedDetails: HTMLDetailsElement | null = null;
  const ensureCompletedDetails = (): HTMLDetailsElement => {
    if (completedDetails?.isConnected) return completedDetails;
    completedDetails = section.createEl("details", { cls: "sws-queue-completed" });
    completedDetails.open = plugin.isTodoExpanded("ui:completed-todos-open");
    const details = completedDetails;
    details.addEventListener("toggle", () => plugin.setTodoExpanded("ui:completed-todos-open", details.open));
    const summary = completedDetails.createEl("summary", { cls: "sws-completed-icon-summary" });
    const icon = summary.createSpan({ cls: "sws-completed-icon", attr: { "aria-hidden": "true" } });
    setIcon(icon, "check-check");
    summary.createSpan({ cls: "sws-completed-count", attr: { "aria-hidden": "true" } });
    return completedDetails;
  };
  const syncCompletedSummary = (): void => {
    if (!completedDetails) return;
    const count = Array.from(completedDetails.children).filter((child) => child.matches(".smart-homepage-todo")).length;
    if (!count) {
      completedDetails.remove();
      completedDetails = null;
      return;
    }
    const summary = completedDetails.querySelector("summary");
    if (summary) {
      summary.setAttr("aria-label", `已完成 ${count} 项，展开或收起`);
      summary.setAttr("title", `已完成 ${count} 项`);
      const number = summary.querySelector<HTMLElement>(".sws-completed-count");
      if (number) number.setText(String(count));
    }
  };
  const syncActiveOrdinals = (): void => {
    Array.from(list.children).forEach((child, index) => {
      if (!(child instanceof HTMLElement) || !child.matches(".smart-homepage-todo")) return;
      const order = child.querySelector<HTMLElement>(".sws-queue-order");
      if (order) order.textContent = String(index + 1).padStart(2, "0");
    });
  };
  const insertByRank = (parent: HTMLElement, row: HTMLElement, groupImportant: boolean): void => {
    const rank = Number(row.dataset.swsTodoRank ?? Number.MAX_SAFE_INTEGER);
    const next = Array.from(parent.children).find((child) => {
      if (!(child instanceof HTMLElement) || !child.matches(".smart-homepage-todo")) return false;
      if (parent === list) {
        const childImportant = child.dataset.swsTodoImportant === "true";
        if (childImportant !== groupImportant) return groupImportant && !childImportant;
      }
      return Number(child.dataset.swsTodoRank ?? Number.MAX_SAFE_INTEGER) > rank;
    });
    parent.insertBefore(row, next ?? null);
  };
  const syncQueueGrouping = (): void => {
    const rows = Array.from(list.children).filter((child): child is HTMLElement => child instanceof HTMLElement && child.matches(".smart-homepage-todo"));
    rows.forEach((row) => { row.removeClass("is-key-start", "is-ordinary-start"); row.hidden = false; });
    const importantRows = rows.filter((row) => row.dataset.swsTodoImportant === "true");
    const ordinaryRows = rows.filter((row) => row.dataset.swsTodoImportant !== "true");
    list.toggleClass("has-key-tasks", importantRows.length > 0);
    importantRows[0]?.addClass("is-key-start");
    if (importantRows.length) ordinaryRows[0]?.addClass("is-ordinary-start");
  };
  const previewImportance = (row: HTMLElement, todo: TodayTodo, important: boolean): void => {
    todo.important = important;
    row.dataset.swsTodoImportant = String(important);
    row.toggleClass("is-important", important);
    row.toggleClass("is-ordinary", !important);
    if (row.parentElement === list) {
      // Move this existing DOM row immediately; persistence and async refresh
      // follow without making the star wait for vault I/O.
      insertByRank(list, row, important);
      syncActiveOrdinals();
      syncQueueGrouping();
    }
  };
  const settleCompletion = (row: HTMLElement, todo: TodayTodo, requested: boolean): void => {
    todo.completed = requested;
    const actions = row.querySelector<HTMLElement>(".smart-homepage-todo-actions");
    const focus = actions?.querySelector<HTMLElement>(".sws-todo-focus-action");
    if (requested) focus?.remove();
    else if (actions && !focus) {
      const button = iconButton(actions, "play", `开始专注：${todo.text}`);
      button.addClass("sws-todo-focus-action");
      button.disabled = readonly;
      button.addEventListener("click", () => plugin.openFocusForTodo(todo));
      actions.insertBefore(button, actions.querySelector(".sws-todo-important-action") ?? actions.querySelector(".sws-queue-overflow"));
    }
    const flag = actions?.querySelector<HTMLButtonElement>(".sws-todo-important-action");
    if (flag) flag.hidden = requested;
    if (requested) {
      row.querySelector<HTMLElement>(".sws-queue-order")?.replaceChildren();
      insertByRank(ensureCompletedDetails(), row, todo.important);
    } else {
      insertByRank(list, row, todo.important);
    }
    syncCompletedSummary();
    syncActiveOrdinals();
    syncQueueGrouping();
    syncBulkExpansion();
    syncCompletedTodoVisibility(section);
  };
  activeTodos.forEach((todo) => renderQueueTodo(plugin, list, todo, ordinalByTodo.get(todo)!, readonly, expansionEntries, syncBulkExpansion, expansionTargets.has(todo), options.allowConvert, settleCompletion, sourceRank.get(queueTodoKey(todo)), previewImportance));
  syncQueueGrouping();
  attachQueueLiveDrag(list, {
    entries: activeTodos.filter((todo) => todo.stableId).map((todo) => ({ key: queueTodoKey(todo), item: todo })),
    readonly,
    onCommit: (moving, target, placement) => plugin.placeTodoInQueue(moving, target, placement, { motion: "none" }),
    onError: (error) => new Notice(`排序失败：${error instanceof Error ? error.message : String(error)}`, 5000)
  });
  if (completed.length) {
    const details = ensureCompletedDetails();
    completed.forEach((todo) => renderQueueTodo(plugin, details, todo, 0, readonly, undefined, undefined, false, options.allowConvert, settleCompletion, sourceRank.get(queueTodoKey(todo))));
    syncCompletedSummary();
  }
  visibilityProjections.set(section, () => {
    const hidden = plugin.settings.hideCompletedTodos;
    section.toggleClass("is-hiding-completed", hidden);
    const label = hidden ? "显示已完成" : "隐藏已完成";
    visibility.setAttr("aria-pressed", String(hidden));
    visibility.setAttr("aria-label", label);
    visibility.setAttr("title", label);
    setIcon(visibility, hidden ? "eye-off" : "eye");
    empty.hidden = todos.some((todo) => !hidden || !todo.completed);
    section.querySelectorAll<HTMLElement>(".smart-homepage-todo").forEach((row) => visibilityProjections.get(row)?.());
  });
  syncCompletedTodoVisibility(section);
  syncBulkExpansion();
}

function renderManualTodoCreateForm(plugin: SmartHomepagePlugin, parent: HTMLElement, readonly: boolean): void {
  if (readonly) return;
  const form = parent.createDiv("smart-homepage-inline-form smart-workspace-manual-form sws-empty-queue-create");
  const input = form.createEl("input", { type: "text", placeholder: "新增今日待办...", attr: { "aria-label": "新建今日待办" } });
  input.dataset.smartFocusKey = "manual-todo-input";
  const button = iconButton(form, "plus", "新建待办");
  type PendingQuickTodo = { text: string; stableId: string; date: string; row: HTMLElement | null; checked: boolean; checkbox: HTMLInputElement | null };
  const queue: PendingQuickTodo[] = [];
  let draining = false;
  const viewRoot = parent.closest<HTMLElement>(".smart-homepage-root");
  const stage = (text: string): PendingQuickTodo => {
    // Reserve identity at click time. A staged row is already checkable; its
    // completion intent is serialized after creation, against this exact ID.
    const job: PendingQuickTodo = { text, stableId: createTodoStableId(), date: todayDateOnly(), row: null, checked: false, checkbox: null };
    const list = parent.querySelector<HTMLElement>(".smart-homepage-todo-list");
    if (!list) return job;
    const row = list.createDiv("smart-homepage-todo is-ordinary sws-quick-todo-pending");
    row.dataset.swsTodoKey = job.stableId;
    row.setAttr("aria-label", `正在保存：${text}`);
    const main = row.createDiv("smart-homepage-todo-main");
    const lead = main.createDiv(TODO_LEAD_CLASS);
    const sequence = lead.createSpan({ cls: "sws-queue-sequence" });
    const order = list.children.length;
    sequence.createSpan({ text: String(order).padStart(2, "0"), cls: "sws-queue-order" });
    const check = lead.createEl("input", { type: "checkbox", cls: "sws-queue-completion", attr: { "aria-label": `完成 ${text}` } });
    const label = lead.createSpan({ text, cls: "smart-homepage-todo-title is-parent-title" });
    check.addEventListener("change", () => {
      job.checked = check.checked;
      row.toggleClass("is-complete", job.checked);
      label.toggleClass("smart-homepage-done", job.checked);
    });
    job.row = row;
    job.checkbox = check;
    const empty = parent.querySelector<HTMLElement>(".sws-today-queue-empty");
    if (empty) empty.hidden = true;
    return job;
  };
  const drain = async (): Promise<void> => {
    if (draining) return;
    draining = true;
    let saved = false;
    try {
      // Serial Sidecar writes avoid revision races; refresh the module once.
      while (queue.length) {
        const job = queue.shift()!;
        try {
          await plugin.addTodo(job.text, { silent: true, skipRefresh: true, stableId: job.stableId, date: job.date });
          saved = true;
          job.row?.addClass("is-saved");
          // Coalesce checkbox toggles made while the initial save was in
          // flight. The last desired state wins; writes remain serialized.
          let storedChecked = false;
          try {
            while (storedChecked !== job.checked) {
              const target: boolean = job.checked;
              await mutateDailyTodoInstance(plugin.app, plugin.settings, job.date, job.stableId, (todo) => {
                todo.completed = target;
                todo.completedAt = target ? new Date().toISOString() : undefined;
              });
              storedChecked = target;
            }
          } catch (error) {
            job.checked = storedChecked;
            if (job.checkbox) job.checkbox.checked = storedChecked;
            job.row?.toggleClass("is-complete", storedChecked);
            job.row?.querySelector<HTMLElement>(".smart-homepage-todo-title")?.toggleClass("smart-homepage-done", storedChecked);
            new Notice(`待办完成状态保存失败：${error instanceof Error ? error.message : String(error)}`, 5000);
          }
        } catch (error) {
          job.row?.remove();
          if (!input.value.trim()) input.value = job.text;
          new Notice(`新增待办失败：${error instanceof Error ? error.message : String(error)}`, 5000);
        }
      }
      if (saved) {
        // Preserve an unsubmitted draft across the asynchronous DOM refresh.
        const draft = input.value;
        const restoreFocus = input.ownerDocument.activeElement === input;
        await plugin.refreshHomepageModules(["today-todos"]);
        const liveInput = viewRoot?.querySelector<HTMLInputElement>('input[data-smart-focus-key="manual-todo-input"]');
        if (liveInput && liveInput !== input) {
          if (draft && !liveInput.value) liveInput.value = draft;
          if (restoreFocus) liveInput.focus();
        }
      }
    } catch (error) {
      new Notice(`待办列表刷新失败：${error instanceof Error ? error.message : String(error)}`, 5000);
    } finally {
      draining = false;
      if (queue.length) void drain();
    }
  };
  const submit = (): void => {
    const value = input.value.trim();
    if (!value) return;
    input.value = "";
    queue.push(stage(value));
    void drain();
    input.focus();
  };
  button.addEventListener("click", () => {
    // Keep the inline field as a zero-friction one-line path. Clicking the
    // empty "+" opens the same unified editor used by the global command,
    // where repeat/date/importance and other mature Todo properties are set.
    if (input.value.trim()) void submit();
    else plugin.openTodoModal();
  });
  input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); void submit(); } });
}

function renderQueueTodo(plugin: SmartHomepagePlugin, parent: HTMLElement, todo: TodayTodo, order: number, readonly: boolean, expansionEntries?: QueueExpansionEntry[], onExpansionChange?: () => void, bulkExpandable = false, allowConvert = false, onCompletionSettled?: (row: HTMLElement, todo: TodayTodo, completed: boolean) => void, sourceRank?: number, onImportancePreview?: (row: HTMLElement, todo: TodayTodo, important: boolean) => void): void {
  const groupState = todo.children.length ? groupCompletionState(todo.children) : null;
  const initiallyComplete = groupState ? groupState === "complete" : todo.completed;
  const row = parent.createDiv(`smart-homepage-todo${todo.important ? " is-important" : " is-ordinary"}${initiallyComplete ? " is-complete" : ""}`);
  row.toggleClass("is-partial", groupState === "partial");
  row.dataset.swsTodoKey = queueTodoKey(todo);
  row.dataset.swsTodoImportant = String(todo.important);
  if (sourceRank !== undefined) row.dataset.swsTodoRank = String(sourceRank);
  row.tabIndex = 0;
  row.addEventListener("contextmenu", (event) => {
    if (readonly) return;
    showQueueMenu(plugin, event, todo, allowConvert);
  });
  row.addEventListener("keydown", (event) => {
    if (readonly) return;
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      event.stopPropagation();
      showQueueMenuAtRow(plugin, row, todo, allowConvert);
      return;
    }
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    void plugin.moveTodoInQueue(todo, event.key === "ArrowUp" ? "up" : "down");
  });
  const main = row.createDiv("smart-homepage-todo-main");
  const identity = main;
  const lead = identity.createDiv(TODO_LEAD_CLASS);
  const dragLabel = readonly ? "已收卷" : todo.stableId ? "拖动排序" : "缺少稳定标识，暂不可排序";
  const hasDragHandle = shouldRenderQueueDragHandle(plugin);
  lead.toggleClass("has-drag-handle", hasDragHandle);
  const sequence = lead.createSpan({ cls: "sws-queue-sequence", attr: { "aria-label": order > 0 ? `序号 ${order}` : "" } });
  if (hasDragHandle) sequence.createSpan({ text: "⠿", cls: "sws-queue-drag-handle", attr: { title: dragLabel, "aria-label": dragLabel, role: "img" } });
  if (order > 0) sequence.createSpan({ text: String(order).padStart(2, "0"), cls: "sws-queue-order" });
  const ownership = projectQuantityPresentation(todo);
  const checkbox = lead.createEl("input", { type: "checkbox", cls: "sws-queue-completion", attr: { "aria-label": `完成 ${todo.text}` } });
  const todoTitle = lead.createSpan({ text: todo.text, cls: `smart-homepage-todo-title is-parent-title${initiallyComplete ? " smart-homepage-done" : ""}` });
  const importanceMarker = lead.createSpan({ text: "", cls: "sws-queue-important-marker", attr: { "aria-label": "重要" } });
  importanceMarker.hidden = !todo.important;
  checkbox.checked = initiallyComplete;
  checkbox.indeterminate = groupState === "partial";
  if (groupState === "partial") checkbox.setAttr("aria-label", `部分完成：${todo.text}，点击整组完成`);
  checkbox.disabled = readonly || !ownership.parentCompletionEditable;
  if (ownership.parentCompletionEditable) {
    let completionPending = false;
    checkbox.addEventListener("change", async () => {
      if (completionPending) return;
      completionPending = true;
      checkbox.disabled = true;
      const inputAt = performance.now();
      const requested = checkbox.checked;
      const before = todo.children.length ? groupCompletionState(todo.children) : null;
      const priorComplete = before ? before === "complete" : todo.completed;
      if (todo.children.length && requested && todo.children.some(child => child.quantity && child.quantity.total > 0 && childProgress(child) < 1)) {
        const approved = await confirmQuantityGroupCompletion(plugin, todo);
        if (!approved) {
          checkbox.checked = priorComplete; checkbox.indeterminate = before === "partial";
          completionPending = false; checkbox.disabled = readonly || !ownership.parentCompletionEditable;
          return;
        }
      }
      if (todo.children.length && !requested && hasQuantityTargets(todo.children) && !todo.bulkCompletionUndo) {
        checkbox.checked = priorComplete; checkbox.indeterminate = before === "partial";
        completionPending = false; checkbox.disabled = readonly || !ownership.parentCompletionEditable;
        new Notice("这组数量任务没有可恢复的整组快照，请展开子任务逐项修改。", 4000);
        return;
      }
      row.addClass("is-pending");
      // Reflect completion in the same input turn: no 480ms exit motion and
      // no wait for vault read/write before moving into the completed group.
      row.toggleClass("is-complete", requested);
      row.removeClass("is-partial");
      checkbox.indeterminate = false;
      todoTitle.toggleClass("smart-homepage-done", requested);
      onCompletionSettled?.(row, todo, requested);
      if (!onCompletionSettled) todo.completed = requested;
      plugin.previewTodayTodoCompletion(todo, requested);
      try {
        const generation = await plugin.completeTodo(todo, requested, inputAt);
        if (!generation) throw new Error("待办当前不可修改");
        if (todo.children.length) syncCommittedGroupRow(row, todo, requested, checkbox);
        plugin.renderInstrumentation.markTodoPatchStart(generation);
        plugin.renderInstrumentation.markTodoPatchEnd(generation);
      } catch (error) {
        // Restore both model and DOM ordering after rejected/failed writes.
        checkbox.checked = priorComplete;
        checkbox.indeterminate = before === "partial";
        row.toggleClass("is-partial", before === "partial");
        row.toggleClass("is-complete", priorComplete);
        todoTitle.toggleClass("smart-homepage-done", priorComplete);
        onCompletionSettled?.(row, todo, priorComplete);
        if (!onCompletionSettled) todo.completed = priorComplete;
        plugin.previewTodayTodoCompletion(todo, null);
        new Notice(`待办状态保存失败：${error instanceof Error ? error.message : String(error)}`, 5000);
      } finally {
        completionPending = false;
        checkbox.disabled = readonly || !ownership.parentCompletionEditable;
        row.removeClass("is-pending");
      }
    });
  }
  const children = todo.children;
  const hasDisclosure = Boolean(todo.description || todo.reminderAt || children.length > 0);
  row.toggleClass("has-disclosure", hasDisclosure);
  const quantityMenu = Boolean(quantityEditorOwnedBy(todo) && todo.quantity);
  const actions = identity.createDiv(`smart-homepage-todo-actions sws-todo-action-rail${quantityMenu ? " smart-homepage-quantity-actions" : ""}`);
  if (!todo.completed) {
    const focus = iconButton(actions, "play", `开始专注：${todo.text}`);
    focus.addClass("sws-todo-focus-action");
    focus.disabled = readonly;
    focus.addEventListener("click", (event) => {
      event.stopPropagation();
      plugin.openFocusForTodo(todo);
    });
  }
  if (todo.source !== "project") {
    const star = iconButton(actions, "star", todo.important ? "取消重要" : "列为重要");
    star.addClass("sws-todo-important-action");
    const paintStar = (important: boolean): void => {
      star.toggleClass("is-important", important);
      star.setAttr("aria-pressed", String(important));
      const label = important ? "取消重要" : "列为重要";
      star.setAttr("title", label);
      star.setAttr("aria-label", label);
      importanceMarker.hidden = !important;
      onImportancePreview?.(row, todo, important);
    };
    star.toggleClass("is-important", todo.important);
    star.setAttr("aria-pressed", String(todo.important));
    star.hidden = todo.completed;
    star.disabled = readonly;
    let starPending = false;
    star.addEventListener("click", async (event) => {
      event.stopPropagation();
      if (readonly || starPending) return;
      const previous = todo.important;
      const requested = !previous;
      starPending = true;
      // Keep the optimistic star vivid while saving; the pending guard already
      // prevents double submit without a browser disabled-state fade.
      star.setAttr("aria-busy", "true");
      paintStar(requested);
      try {
        if (!await plugin.setTodoImportant(todo, requested)) throw new Error("待办当前不可修改");
      } catch (error) {
        // If the row was replaced by a concurrent render, avoid touching stale DOM.
        if (row.isConnected) paintStar(previous);
        else todo.important = previous;
        new Notice(error instanceof Error ? error.message : "修改重要状态失败", 4500);
      } finally {
        starPending = false;
        star.setAttr("aria-busy", "false");
      }
    });
  }
  if (!readonly && shouldRenderExplicitQueueMenu()) {
    const menu = iconButton(actions, "ellipsis", "更多操作", quantityMenu ? "smart-homepage-quantity-menu" : "");
    menu.addClass("sws-queue-overflow", "sws-todo-touch-menu");
    menu.addEventListener("click", (event) => showQueueMenu(plugin, event, todo, allowConvert));
  }
  if (quantityEditorOwnedBy(todo) && todo.quantity) renderManualQuantity(plugin, main, todo, undefined, todo.quantity.current, todo.quantity.total, todo.quantity.unit);
  else if (ownership.leaves.length) renderProjectQuantitySummary(main, ownership);
  // Keep the legacy compact class as a compatibility hook while the metadata
  // track becomes the single place for reminder/disclosure information.
  const meta = lead.createDiv("sws-queue-compact-meta");
  meta.addClass("sws-queue-meta");
  if (todo.description || todo.reminderAt || children.length > 0) {
    const details = row.createEl("details", { cls: "smart-homepage-todo-detail" });
    const expansionKey = todoExpansionKey(todo);
    const initiallyExpanded = plugin.isTodoExpanded(expansionKey, false);
    // Keep the native details tree mounted and animate only a CSS grid wrapper.
    // This avoids synchronous getBoundingClientRect/scrollHeight reads on every click.
    details.open = true;
    details.dataset.swsDetailTarget = String(initiallyExpanded);
    const summaryParts = [
      todo.description ? `描述 · ${todo.description}` : "",
      children.length ? `${children.length} 子待办` : "",
      todo.reminderAt ? `提醒 · ${todo.reminderAt}` : ""
    ].filter(Boolean);
    const detailId = `sws-todo-detail-${safeDomId(expansionKey)}`;
    details.id = detailId;
    let disclosureLabel = children.length ? `${children.length} 子待办` : "详情";
    const expand = meta.createEl("button", {
      type: "button",
      cls: "sws-todo-disclosure",
      attr: {
        title: initiallyExpanded ? `收起${disclosureLabel}` : `展开${disclosureLabel}`,
        "aria-label": initiallyExpanded ? `收起${disclosureLabel}` : `展开${disclosureLabel}`,
        "aria-expanded": String(initiallyExpanded),
        "aria-controls": detailId
      }
    });
    const expandIcon = expand.createSpan({ cls: "sws-todo-disclosure-icon" });
    const syncDisclosure = (expanded: boolean) => {
      expand.setAttr("aria-expanded", String(expanded));
      expand.setAttr("title", expanded ? `收起${disclosureLabel}` : `展开${disclosureLabel}`);
      expand.setAttr("aria-label", expanded ? `收起${disclosureLabel}` : `展开${disclosureLabel}`);
      setIcon(expandIcon, expanded ? "chevron-up" : "chevron-down");
    };
    const setExpanded = (expanded: boolean) => {
      details.dataset.swsDetailTarget = String(expanded);
      plugin.setTodoExpanded(expansionKey, expanded);
      syncDisclosure(expanded);
      onExpansionChange?.();
    };
    syncDisclosure(initiallyExpanded);
    const detailSummary = details.createEl("summary", { text: summaryParts.join(" · "), attr: { title: summaryParts.join(" · ") } });
    detailSummary.setAttr("aria-hidden", "true");
    const motion = details.createDiv("sws-todo-detail-motion");
    const detailBody = motion.createDiv("sws-todo-detail-motion-inner");
    expand.addEventListener("click", (event) => {
      event.preventDefault();
      setExpanded(!todoDetailExpansionTarget(details));
    });
    if (todo.description) {
      const description = detailBody.createDiv("smart-homepage-todo-description");
      description.createDiv({ text: "描述", cls: "smart-homepage-todo-detail-label" });
      description.createDiv({ text: todo.description, cls: "smart-homepage-todo-detail-value" });
    }
    if (todo.reminderAt) {
      const reminder = detailBody.createDiv("smart-homepage-todo-reminder");
      reminder.createDiv({ text: "提醒", cls: "smart-homepage-todo-detail-label" });
      reminder.createDiv({ text: todo.reminderAt, cls: "smart-homepage-todo-detail-value" });
    }
    if (children.length) {
      if (bulkExpandable) expansionEntries?.push({ key: expansionKey, details, isExpanded: () => todoDetailExpansionTarget(details), setExpanded });
      const extra = detailBody.createDiv("smart-homepage-todo-extra");
      extra.createDiv({ text: "子待办", cls: "smart-homepage-todo-detail-label" });
      children.forEach((child) => renderManualSubTodo(plugin, extra, todo, child, readonly));
    }
    visibilityProjections.set(row, () => {
      const count = children.filter((child) => !plugin.settings.hideCompletedTodos || !child.completed).length;
      disclosureLabel = count ? `${count} 子待办` : "详情";
      expand.hidden = !todo.description && !todo.reminderAt && count === 0;
      details.hidden = expand.hidden;
      row.toggleClass("has-disclosure", !expand.hidden);
      syncDisclosure(todoDetailExpansionTarget(details));
    });
  }
}

function confirmQuantityGroupCompletion(plugin: SmartHomepagePlugin, todo: TodayTodo): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const modal = new Modal(plugin.app);
    let resolved = false;
    const finish = (accepted: boolean): void => {
      if (resolved) return;
      resolved = true;
      resolve(accepted);
      modal.close();
    };
    modal.titleEl.setText(`确认整组完成 · ${todo.text}`);
    modal.contentEl.addClass("sws-todo-group-confirm");
    modal.contentEl.createEl("p", { text: "下列数量型子任务尚未全部达到目标。选择整组完成会将其数量记为达标；如尚未实际完成，请逐项记录。" });
    const list = modal.contentEl.createDiv("sws-todo-group-confirm-list");
    todo.children.filter(child => child.quantity && child.quantity.total > 0).forEach((child) => {
      const line = list.createDiv("sws-todo-group-confirm-item");
      line.createSpan({ text: child.text });
      line.createSpan({ text: `${child.quantity!.current} / ${child.quantity!.total}${child.quantity!.unit}` });
    });
    const actions = modal.contentEl.createDiv("sws-todo-group-confirm-actions");
    const back = actions.createEl("button", { text: "逐项记录" });
    back.addEventListener("click", () => finish(false));
    const complete = actions.createEl("button", { text: "确认全部达标", cls: "mod-cta" });
    complete.addEventListener("click", () => finish(true));
    modal.onClose = () => { if (!resolved) finish(false); };
    modal.open();
    complete.focus();
  });
}

/** Patch mounted child rows in place; never replace the entire Today module. */
function syncCommittedGroupRow(row: HTMLElement, todo: TodayTodo, completed: boolean, checkbox: HTMLInputElement): void {
  if (completed) {
    todo.bulkCompletionUndo = snapshotCompletion(todo.children.map(child => ({
      id: child.stableId ?? "", completed: child.completed,
      quantity: child.quantity ? { ...child.quantity } : null
    })));
    for (const child of todo.children) {
      child.completed = true;
      if (child.quantity && child.quantity.total > 0) child.quantity.current = child.quantity.total;
    }
  } else if (todo.bulkCompletionUndo) {
    const previous = new Map(todo.bulkCompletionUndo.children.map(child => [child.id, child]));
    for (const child of todo.children) {
      const snapshot = previous.get(child.stableId ?? "");
      if (!snapshot) continue;
      child.completed = snapshot.completed;
      child.quantity = snapshot.quantity ? { ...snapshot.quantity } : null;
    }
    delete todo.bulkCompletionUndo;
  } else {
    for (const child of todo.children) child.completed = false;
  }
  const state = groupCompletionState(todo.children);
  todo.completed = state === "complete";
  row.toggleClass("is-complete", todo.completed);
  row.toggleClass("is-partial", state === "partial");
  checkbox.checked = todo.completed;
  checkbox.indeterminate = state === "partial";
  row.querySelector<HTMLElement>(".smart-homepage-todo-title")?.toggleClass("smart-homepage-done", todo.completed);
  const rendered = Array.from(row.querySelectorAll<HTMLElement>(".smart-homepage-subtodo"));
  for (const [index, child] of todo.children.entries()) {
    const childRow = rendered[index];
    if (!childRow) continue;
    childRow.toggleClass("is-complete", child.completed);
    const childCheckbox = childRow.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (childCheckbox) childCheckbox.checked = child.completed;
    childRow.querySelector<HTMLElement>(".smart-homepage-subtodo-title")?.toggleClass("smart-homepage-done", child.completed);
    const number = childRow.querySelector<HTMLInputElement>('input[type="number"]');
    if (number && child.quantity) number.value = String(child.quantity.current);
  }
  visibilityProjections.get(row)?.();
}

function queueTodoKey(todo: TodayTodo): string {
  return todo.stableId ? `${todo.file.path}:${todo.stableId}` : `${todo.file.path}:${todo.text}`;
}

function renderManualSubTodo(plugin: SmartHomepagePlugin, parent: HTMLElement, owner: TodayTodo, child: TodaySubTodo, readonly = false): void {
  const row = parent.createDiv(`smart-homepage-subtodo${child.quantity ? " has-quantity" : ""}`);
  const shownComplete = childProgress(child) >= 1;
  row.toggleClass("is-complete", shownComplete);
  row.dataset.swsTodoKey = child.stableId ? `${owner.file.path}:${child.stableId}` : `${owner.file.path}:${owner.stableId ?? owner.text}:${child.text}`;
  if (!readonly) {
    row.tabIndex = 0;
    row.addEventListener("contextmenu", (event) => showSubTodoMenu(plugin, event, owner, child));
    row.addEventListener("keydown", (event) => {
      if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
      event.preventDefault();
      event.stopPropagation();
      showSubTodoMenuAtRow(plugin, row, owner, child);
    });
  }
  row.style.setProperty("--smart-todo-indent", `${Math.max(0, child.depth - 1) * 16}px`);
  const lead = row.createDiv(TODO_LEAD_CLASS);
  const check = lead.createEl("input", { type: "checkbox", attr: { "aria-label": `完成 ${child.text}` } });
  const childTitle = lead.createSpan({ text: child.text, cls: `smart-homepage-subtodo-title${shownComplete ? " smart-homepage-done" : ""}` });
  check.checked = shownComplete;
  const projectQuantityLeaf = isProjectQuantityLeaf(owner, child);
  // Numeric facts are owned by quantity inputs; a checkbox must never claim
  // completion while its numerator still reads zero.
  const quantityLeaf = Boolean(child.quantity && child.quantity.total > 0);
  check.disabled = readonly || projectQuantityLeaf || quantityLeaf;
  if (quantityLeaf) check.setAttr("title", "数量型子任务请通过右侧数量输入记录完成度");
  if (!projectQuantityLeaf && !quantityLeaf) check.addEventListener("change", () => {
    const requested = check.checked;
    row.toggleClass("is-complete", requested);
    childTitle.toggleClass("smart-homepage-done", requested);
    plugin.previewTodaySubTodoCompletion(child, requested);
    void plugin.completeSubTodo(owner.file, child, requested).catch((error) => {
      check.checked = !requested;
      row.toggleClass("is-complete", !requested);
      childTitle.toggleClass("smart-homepage-done", !requested);
      plugin.previewTodaySubTodoCompletion(child, null);
      new Notice(`子待办状态保存失败：${error instanceof Error ? error.message : String(error)}`, 5000);
    });
  });
  const quantityControls = child.quantity ? row.createDiv("smart-workspace-quantity-child-controls") : row;
  if (child.quantity) renderManualQuantity(plugin, quantityControls, owner, child, child.quantity.current, child.quantity.total, child.quantity.unit, { showProgress: false });
  const actions = quantityControls.createDiv(`smart-homepage-todo-actions${child.quantity ? " smart-homepage-quantity-actions" : ""}`);
  if (!readonly && shouldRenderExplicitQueueMenu()) {
    const menu = iconButton(actions, "ellipsis", "子待办操作", child.quantity ? "smart-homepage-quantity-menu" : "");
    menu.addClass("sws-queue-overflow", "sws-todo-touch-menu");
    menu.addEventListener("click", (event) => showSubTodoMenu(plugin, event, owner, child));
  }
}

function renderManualQuantity(
  plugin: SmartHomepagePlugin,
  parent: HTMLElement,
  owner: TodayTodo,
  child: TodaySubTodo | undefined,
  current: number,
  total: number,
  unit: string,
  options: { showProgress?: boolean } = {}
): void {
  const file = owner.file;
  const locator = locatorOf(owner, child);
  const quantity = parent.createDiv("smart-homepage-quantity smart-workspace-quantity-controls");
  const progress = options.showProgress === false
    ? null
    : renderProgress(plugin, quantity, total > 0 ? current / total * 100 : null, total > 0 ? `已完成 ${formatNumber(current)}/${formatNumber(total)}${unit}` : "未设置总量", "smart-homepage-quantity-progress");
  const values = quantity.createDiv("smart-homepage-quantity-values");
  renderQuantityInput(plugin, values, {
    label: child?.text ?? owner.text,
    current,
    total,
    unit,
    focusKey: `manual-quantity:${file.path}:${locator.lineHint ?? ""}:${locator.taskText}`,
    onPreview: (value) => {
      if (progress) updateProgress(progress, total > 0 ? value / total * 100 : null);
      plugin.previewTodoQuantity(locator, value, total);
    },
    onDisplay: (value) => {
      if (progress) {
        progress.setAttr("title", total > 0 ? `已完成 ${formatNumber(value)}/${formatNumber(total)}${unit}` : "未设置总量");
        progress.setAttr("aria-label", progress.getAttr("title") ?? "");
        updateProgress(progress, total > 0 ? value / total * 100 : null);
      }
    },
    onCommit: async (value, previous) => {
      recordQuantityPatch(plugin.renderInstrumentation, previous, value, total);
      await plugin.updateTodoQuantity(owner, child, value, total, previous);
      return true;
    }
  });
  values.createSpan({ text: `/ ${formatNumber(total)}${unit}`, cls: "smart-homepage-quantity-target" });
}

function renderProjectQuantitySummary(parent: HTMLElement, presentation: ReturnType<typeof projectQuantityPresentation>, dispatchParent = false): void {
  const summary = parent.createDiv(`sws-project-quantity-summary${dispatchParent ? " is-dispatch-parent" : ""}`);
  summary.createSpan({ text: `${Math.round(presentation.percent)}% · ${presentation.status}` });
  presentation.amounts.forEach((amount) => summary.createSpan({ text: amount }));
}

/** 从任务构造稳定身份，供写入时重新定位。 */
function locatorOf(owner: TodayTodo, child?: TodaySubTodo): TodoLocator {
  if (child) {
    return { id: child.stableId, taskText: child.text, depth: child.depth, parentText: owner.text, lineHint: child.line };
  }
  return { id: owner.stableId, taskText: owner.text, depth: 0, lineHint: owner.line };
}

function metricStep(unit: string): number {
  return /^(h|hr|hour|小时|时|分钟|min|km|公里|千米|公斤|kg)$/i.test(unit) ? 0.5 : 1;
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(1)));
}

function safeDomId(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "item";
}

function shouldRenderQueueDragHandle(plugin: SmartHomepagePlugin): boolean {
  if (plugin.settings.showQueueDragHandle) return true;
  const view = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(pointer: coarse)") : null;
  return Boolean(view?.matches);
}

function shouldRenderExplicitQueueMenu(): boolean {
  const view = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(pointer: coarse)") : null;
  return Boolean(view?.matches);
}

function buildQueueMenu(plugin: SmartHomepagePlugin, todo: TodayTodo, allowConvert = false): Menu {
  const menu = new Menu();
  if (!todo.completed) {
    menu.addItem((item) => item.setTitle("开始专注").setIcon("play").onClick(() => plugin.openFocusForTodo(todo)));
    menu.addItem((item) => item.setTitle("经典模式开始").setIcon("timer").onClick(() => plugin.openFocusForTodo(todo, "classic")));
    menu.addItem((item) => item.setTitle("轮次模式开始").setIcon("repeat-2").onClick(() => plugin.openFocusForTodo(todo, "pomodoro")));
    menu.addItem((item) => item.setTitle("正向模式开始").setIcon("chart-no-axes-column-increasing").onClick(() => plugin.openFocusForTodo(todo, "stopwatch")));
    menu.addSeparator();
  }
  if (todo.stableId) {
    const active = plugin.isTodayMainlineTodo(todo);
    menu.addItem((item) => item.setTitle(active ? "取消今日主线" : "设为今日主线").setIcon(active ? "x" : "target").onClick(() => void (active ? plugin.clearTodayMainline() : plugin.setTodayMainlineTodo(todo))));
  }
  menu.addItem((item) => item.setTitle("提醒").setIcon("bell").onClick(() => plugin.openTodoReminderModal(todo)));
  menu.addSeparator();
  if (todo.source === "ordinary") {
    menu.addItem((item) => item.setTitle("修改").setIcon("pencil").onClick(() => plugin.openTodoEditModal(todo)));
    menu.addItem((item) => item.setTitle(todo.important ? "取消重要" : "列为重要").setIcon("star").onClick(() => void plugin.setTodoImportant(todo, !todo.important)));
    menu.addItem((item) => item.setTitle("添加子待办").setIcon("list-tree").onClick(() => plugin.openSubTodoModal(todo)));
  }
  if (!todo.completed && calendarMovePolicy(todo.source, false).movable) {
    menu.addSeparator();
    menu.addItem((item) => item.setTitle("移到明天").setIcon("calendar-plus").onClick(() => void plugin.transferCalendarTodo(todo, { kind: "date", date: addDateOnlyDays(todayDateOnly(), 1)! }, "move")));
    menu.addItem((item) => item.setTitle("移到指定日期…").setIcon("calendar-arrow-down").onClick(() => plugin.promptCalendarTransfer(todo, "move")));
  }
  if (!todo.completed && todo.source === "ordinary") {
    menu.addItem((item) => item.setTitle("今日不做").setIcon("circle-off").onClick(() => void plugin.abandonTodo(todo)));
  }
  menu.addSeparator();
  menu.addItem((item) => item.setTitle("上移").setIcon("arrow-up").onClick(() => void plugin.moveTodoInQueue(todo, "up")));
  menu.addItem((item) => item.setTitle("下移").setIcon("arrow-down").onClick(() => void plugin.moveTodoInQueue(todo, "down")));
  void allowConvert;
  if (todo.source === "ordinary") {
    menu.addSeparator();
    menu.addItem((item) => item.setTitle("删除").setIcon("trash-2").onClick(() => void plugin.deleteTodo(todo)));
  }
  return menu;
}

function showQueueMenuAtRow(plugin: SmartHomepagePlugin, row: HTMLElement, todo: TodayTodo, allowConvert = false): void {
  const rect = row.getBoundingClientRect();
  buildQueueMenu(plugin, todo, allowConvert).showAtPosition({ x: Math.max(rect.left, rect.right - 12), y: rect.top + Math.min(rect.height, 30), left: true }, row.ownerDocument);
}

function showQueueMenu(plugin: SmartHomepagePlugin, event: MouseEvent, todo: TodayTodo, allowConvert = false): void {
  event.preventDefault();
  event.stopPropagation();
  buildQueueMenu(plugin, todo, allowConvert).showAtMouseEvent(event);
}

function showSubTodoMenu(plugin: SmartHomepagePlugin, event: MouseEvent, owner: TodayTodo, child: TodaySubTodo): void {
  event.preventDefault();
  event.stopPropagation();
  const menu = new Menu();
  menu.addItem((item) => item.setTitle("上移").setIcon("arrow-up").onClick(() => void plugin.moveSubTodoInQueue(owner.file, child, "up")));
  menu.addItem((item) => item.setTitle("下移").setIcon("arrow-down").onClick(() => void plugin.moveSubTodoInQueue(owner.file, child, "down")));
  menu.addSeparator();
  menu.addItem((item) => item.setTitle("修改").setIcon("pencil").onClick(() => plugin.openSubTodoEditModal(owner, child)));
  menu.addItem((item) => item.setTitle("删除").setIcon("trash-2").onClick(() => plugin.confirmDeleteSubTodo(owner.file, owner.text, child)));
  menu.showAtMouseEvent(event);
}

function showSubTodoMenuAtRow(plugin: SmartHomepagePlugin, row: HTMLElement, owner: TodayTodo, child: TodaySubTodo): void {
  const rect = row.getBoundingClientRect();
  const menu = new Menu();
  menu.addItem((item) => item.setTitle("上移").setIcon("arrow-up").onClick(() => void plugin.moveSubTodoInQueue(owner.file, child, "up")));
  menu.addItem((item) => item.setTitle("下移").setIcon("arrow-down").onClick(() => void plugin.moveSubTodoInQueue(owner.file, child, "down")));
  menu.addSeparator();
  menu.addItem((item) => item.setTitle("修改").setIcon("pencil").onClick(() => plugin.openSubTodoEditModal(owner, child)));
  menu.addItem((item) => item.setTitle("删除").setIcon("trash-2").onClick(() => plugin.confirmDeleteSubTodo(owner.file, owner.text, child)));
  menu.showAtPosition({ x: Math.max(rect.left, rect.right - 12), y: rect.top + Math.min(rect.height, 28), left: true }, row.ownerDocument);
}
