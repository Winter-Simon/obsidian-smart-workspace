import { Menu, setIcon } from "obsidian";
import type SmartHomepagePlugin from "../main";
import type { TodayTodo } from "../data/todo-types";
import { selectedTaskId, showActionError, type TaskSelectionCallbacks } from "./r1-task";
import { calculateR1TaskProgress, taskWeight } from "../data/r1-task-progress";
import { createTodayTaskCardElements } from "./today-card-elements";

/** Today's task card is a presentation of the original owner, not another task model. */
export function renderTodayTaskCard(
  plugin: SmartHomepagePlugin, parent: HTMLElement, todo: TodayTodo,
  callbacks: TaskSelectionCallbacks & { onImportanceChange?: (todo: TodayTodo, next: boolean, row: HTMLElement) => Promise<void> }
): HTMLElement {
  const { row, check, body, title, meta, actions } = createTodayTaskCardElements(parent);
  row.dataset.taskId = todo.stableId ?? "";
  row.toggleClass("is-selected", Boolean(todo.stableId && selectedTaskId(plugin) === todo.stableId));
  row.toggleClass("is-complete", todo.completed);
  row.toggleClass("is-important", todo.important);
  row.addEventListener("contextmenu", event => {
    if (todo.source !== "ordinary" || !todo.stableId) return;
    event.preventDefault();
    const menu = new Menu();
    menu.addItem(entry => entry.setTitle("删除待办…").setIcon("trash-2").onClick(() =>
      plugin.confirmDeleteTodayTask(todo)));
    menu.showAtMouseEvent(event);
  });
  // The card body is the only drag surface. Never add a separate grip/placeholder.
  if (todo.source === "ordinary" && todo.stableId && !todo.completed)
    row.dataset.swsTodoKey = `${todo.file.path}|${todo.stableId}`;

  const canComplete = !todo.children.length && todo.source !== "project";
  check.setAttribute("aria-label", todo.completed ? `重新打开${todo.text}` : `完成${todo.text}`);
  setIcon(check, todo.completed ? "check-square" : "square");
  check.disabled = !canComplete;
  check.setAttr("aria-disabled", String(!canComplete));
  if (!canComplete) check.title = todo.children.length ? "父任务由子任务状态自动聚合" : "该任务由项目来源管理";
  check.addEventListener("click", () => {
    check.disabled = true;
    void plugin.setCalendarTodoCompleted(todo, !todo.completed)
      .catch(showActionError).finally(() => { if (check.isConnected) check.disabled = !canComplete; });
  });

  body.title = todo.text; body.setAttribute("aria-label", `查看任务：${todo.text}`);
  title.textContent = todo.text;
  if (todo.linkedProjectId) {
    const name = plugin.lastDispatchData?.projects.find(project => project.stableId === todo.linkedProjectId)?.name;
    meta.createSpan({ cls: "sws-r1-card-project", text: name || "关联项目" });
  }
  else if (todo.source === "daily-template") meta.createSpan({ cls: "sws-r1-card-project", text: "每日任务" });
  // All cards on this surface already share the same date; show it only in Inspector.
  // Time estimates live in Inspector; SP-style cards show title and owner only.
  if (todo.children.length) {
    const finished = todo.children.filter(child => child.completed).length;
    meta.createSpan({ cls: "sws-r1-card-subcount", text: `${finished}/${todo.children.length}` });
  }
  // Weight remains a domain property but is intentionally not a row label.
  if (!meta.children.length) meta.hidden = true;
  if (todo.children.length) {
    const fill = body.createSpan("sws-r1-card-child-progress");
    const span = fill.createSpan();
    span.style.width = `${calculateR1TaskProgress([todo]).percentage}%`;
  }
  body.addEventListener("click", () => callbacks.onSelect(todo));

  if (todo.source === "ordinary" && !todo.completed) {
    const important = actions.createEl("button", { cls: "sws-r1-task-star", attr: {
      type: "button", "aria-label": todo.important ? "取消重要" : "设为重要", title: todo.important ? "取消重要" : "设为重要"
    } });
    setIcon(important, "star");
    important.toggleClass("is-important", todo.important);
    important.addEventListener("click", () => {
      important.disabled = true;
      void (callbacks.onImportanceChange
        ? callbacks.onImportanceChange(todo, !todo.important, row)
        : plugin.setTodoImportant(todo, !todo.important).then(() => undefined)).catch(showActionError)
        .finally(() => { if (important.isConnected) important.disabled = false; });
    });
  }
  if (!todo.completed) {
    const focus = actions.createEl("button", { cls: "sws-r1-task-focus", attr: {
      type: "button", "aria-label": `开始专注：${todo.text}`, title: "开始专注"
    } });
    setIcon(focus, "play");
    focus.addEventListener("click", () => plugin.openFocusForTodo(todo));
  }
  return row;
}
