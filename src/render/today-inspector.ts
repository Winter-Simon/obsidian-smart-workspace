import { setIcon } from "obsidian";
import type SmartHomepagePlugin from "../main";
import type { TodaySubTodo, TodayTodo } from "../data/todo-types";
import { parseDateOnly, todayDateOnly } from "../utils/date";
import { showActionError } from "./r1-task";
import { todayDraftsFor } from "./today-drafts";
import { createTodayInspectorChildRow, createTodayInspectorSection as section } from "./today-inspector-elements";

interface InspectorActions { close(): void; changed(): Promise<void>; subtasksChanged?(): Promise<void>; }

function iconButton(parent: HTMLElement, icon: string, label: string): HTMLButtonElement {
  const button = parent.createEl("button", { cls: "sws-r1-today-inspector-icon", attr: {
    type: "button", "aria-label": label, title: label
  } });
  setIcon(button, icon);
  return button;
}

function saveAction(button: HTMLButtonElement, task: () => Promise<unknown>): void {
  if (button.disabled) return;
  button.disabled = true;
  void task().catch(showActionError).finally(() => { if (button.isConnected) button.disabled = false; });
}

const rememberedSections = new WeakMap<SmartHomepagePlugin, Map<string, Map<string, boolean>>>();
const noteResizeCleanups = new WeakMap<HTMLElement, () => void>();
/** Today-only rich Inspector. All mutations remain routed through V1's existing task Owner API. */
export function renderTodayTaskInspector(
  plugin: SmartHomepagePlugin, parent: HTMLElement, todo: TodayTodo | null, actions: InspectorActions
): void {
  const drafts = todayDraftsFor(plugin);
  const key = todo ? drafts.key(todo) : "";
  const previousKey = parent.dataset.draftKey ?? "";
  const priorScroll = previousKey === key ? parent.scrollTop : 0;
  const focused = parent.ownerDocument.activeElement;
  const focusField = previousKey === key && focused instanceof HTMLElement && parent.contains(focused)
    ? (focused.getAttribute("aria-label") ?? "") : "";
  const unfinishedChildDraft = focusField === "新增子任务" && focused instanceof HTMLInputElement ? focused.value : null;
  if (previousKey) {
    let store = rememberedSections.get(plugin);
    if (!store) { store = new Map(); rememberedSections.set(plugin, store); }
    const sections = store.get(previousKey) ?? new Map<string, boolean>();
    parent.querySelectorAll<HTMLDetailsElement>(".sws-r1-today-detail-section").forEach(section => {
      sections.set(section.dataset.sectionName ?? "", section.open);
    });
    store.set(previousKey, sections);
    void drafts.flushKey(previousKey).catch(showActionError);
  }
  noteResizeCleanups.get(parent)?.();
  noteResizeCleanups.delete(parent);
  parent.empty();
  parent.addClass("sws-r1-today-inspector");
  parent.dataset.taskId = todo?.stableId ?? "";
  parent.dataset.draftKey = key;
  if (!todo) { parent.scrollTop = 0; return; }

  // SP-style direct inline input: no pen button, no popup, no mode switch.
  const summary = parent.createDiv("sws-r1-today-detail-summary");
  const titleRow = summary.createDiv("sws-r1-today-detail-title-row");
  if (todo.source === "ordinary" && todo.storage === "daily-sidecar" && todo.stableId) {
    const titleInput = titleRow.createEl("input", {
      type: "text", cls: "sws-r1-today-title-direct",
      attr: { "aria-label": "任务名称（直接修改，Enter 或失焦保存）", maxlength: "500" }
    });
    const initial = drafts.snapshot(todo, "title", todo.text);
    titleInput.value = initial.value;
    const error = summary.createDiv({ cls: "sws-r1-today-title-error", attr: { "aria-live": "polite" } });
    const retry = summary.createEl("button", { cls: "sws-r1-today-draft-retry", text: "重试保存任务名", attr: { type: "button" } });
    const mark = (failed: boolean) => {
      error.setText(failed ? "保存失败，草稿已保留" : "");
      titleInput.toggleAttribute("aria-invalid", failed);
      retry.hidden = !failed;
    };
    mark(initial.error);
    const saveName = async () => {
      const next = titleInput.value.trim();
      if (!next) { error.setText("任务名称不能为空"); titleInput.setAttr("aria-invalid", "true"); return; }
      if (next === todo.text && !drafts.snapshot(todo, "title", todo.text).error) { mark(false); return; }
      drafts.stage(todo, "title", next, todo.text);
      error.setText("保存中…");
      try { await drafts.save(todo, "title"); if (titleInput.isConnected) mark(false); }
      catch (cause) { showActionError(cause); if (titleInput.isConnected) mark(true); }
    };
    retry.addEventListener("click", () => { void saveName(); });
    titleInput.addEventListener("input", () => {
      drafts.stage(todo, "title", titleInput.value, todo.text);
      mark(false);
    });
    titleInput.addEventListener("compositionstart", () => drafts.setComposing(todo, "title", true));
    titleInput.addEventListener("compositionend", () => {
      drafts.setComposing(todo, "title", false);
      drafts.stage(todo, "title", titleInput.value, todo.text);
    });
    titleInput.addEventListener("keydown", event => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key === "Enter") { event.preventDefault(); void saveName(); }
      if (event.key === "Escape") {
        event.preventDefault(); event.stopPropagation();
        drafts.discard(todo, "title"); titleInput.value = todo.text; mark(false); titleInput.blur();
      }
    });
    titleInput.addEventListener("blur", () => { void saveName(); });
  } else if (todo.source === "ordinary") {
    // Legacy Markdown tasks retain their original file owner; no obsolete popup.
    titleRow.createEl("h3", { text: todo.text, cls: "sws-r1-today-detail-title",
      attr: { title: "旧版 Markdown 任务请在原始文件中修改" } });
  } else titleRow.createEl("h3", { text: todo.text, cls: "sws-r1-today-detail-title" });
  // Task descriptions are plain-text notes. Preserve legacy Markdown syntax
  // literally; this field does not parse or rewrite the user's content.
  const description = section(parent, "任务描述", "file-text");
  if (todo.source === "ordinary" && todo.storage === "daily-sidecar") {
    // One persistent text surface: selection, copy, caret and editing never
    // swap DOM nodes or change the width of the surrounding Inspector.
    const initialNote = drafts.snapshot(todo, "description", todo.description);
    const note = description.createEl("textarea", {
      cls: "sws-r1-today-note-input",
      attr: { "aria-label": "任务描述", rows: "4", spellcheck: "false" }
    });
    note.value = initialNote.value;
    const fitNote = () => {
      if (!note.isConnected || !description.open) return;
      note.setCssStyles({ height: "auto" });
      const contentHeight = note.scrollHeight;
      note.style.height = `${Math.max(112, Math.min(contentHeight, 360))}px`;
      note.style.overflowY = contentHeight > 360 ? "auto" : "hidden";
    };
    const status = description.createDiv({ cls: "sws-r1-today-note-status", attr: { "aria-live": "polite" } });
    const retry = description.createEl("button", { cls: "sws-r1-today-draft-retry",
      text: "重试保存笔记", attr: { type: "button" } });
    const mark = (failed: boolean) => {
      status.setText(failed ? "保存失败，草稿已保留" : "");
      retry.hidden = !failed;
      note.toggleAttribute("aria-invalid", failed);
    };
    mark(initialNote.error);
    const saveNote = async () => {
      if (note.value === todo.description && !drafts.snapshot(todo, "description", todo.description).error) {
        drafts.discard(todo, "description");
        mark(false);
        return;
      }
      drafts.stage(todo, "description", note.value, todo.description);
      try {
        await drafts.save(todo, "description");
        if (note.isConnected) mark(false);
      } catch (cause) {
        showActionError(cause);
        if (note.isConnected) mark(true);
      }
    };
    retry.addEventListener("click", () => { void saveNote(); });
    note.addEventListener("input", () => {
      fitNote();
      drafts.stage(todo, "description", note.value, todo.description);
      mark(false);
    });
    note.addEventListener("compositionstart", () => drafts.setComposing(todo, "description", true));
    note.addEventListener("compositionend", () => {
      drafts.setComposing(todo, "description", false);
      fitNote();
      drafts.stage(todo, "description", note.value, todo.description);
    });
    note.addEventListener("blur", () => { void saveNote(); });
    note.addEventListener("keydown", event => {
      if (event.isComposing || event.key === "Process") return;
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault(); void saveNote();
      }
      if (event.key === "Escape") {
        event.preventDefault(); event.stopPropagation();
        drafts.discard(todo, "description"); note.value = todo.description;
        fitNote(); mark(false); note.blur();
      }
    });
    description.addEventListener("toggle", () => { if (description.open) fitNote(); });
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(fitNote);
      observer.observe(description);
      noteResizeCleanups.set(parent, () => observer.disconnect());
    }
    fitNote();
  } else {
    // Legacy/project-owned notes are read-only but text remains selectable.
    const view = description.createDiv("sws-r1-today-note-preview");
    view.textContent = todo.description ?? "";
  }
  const completed = todo.children.filter(child => child.completed).length;
  const subtasks = section(parent, "子任务", "list-todo", `${completed} / ${todo.children.length}`);
  if (todo.children.length) {
    const items = subtasks.createDiv("sws-r1-today-detail-children");
    const flatSiblings = todo.children.every(sibling => sibling.depth === 1);
    for (const child of todo.children) {
      const index = todo.children.indexOf(child);
      const row = createTodayInspectorChildRow(items, {
        title: child.text, completed: child.completed, depth: child.depth,
        canComplete: todo.source !== "project",
        canEdit: todo.source === "ordinary" && Boolean(child.stableId),
        canMove: todo.source === "ordinary" && flatSiblings && todo.children.length > 1,
        canDelete: todo.source === "ordinary",
        moveUpDisabled: index === 0, moveDownDisabled: index === todo.children.length - 1
      });
      const item = row.element, check = row.toggle;
      check.addEventListener("click", () => saveAction(check, async () => {
        await plugin.completeSubTodo(todo.file, child, !child.completed,
          { skipTodaySurfaceRefresh: todo.storage === "daily-sidecar",
            ownerId: todo.storage === "daily-sidecar" ? todo.stableId : undefined });
        await (actions.subtasksChanged?.() ?? actions.changed());
      }));
      const name = row.titleInput;
      if (name) {
        name.value = child.text;
        let renaming = false, canceled = false;
        const saveRename = async () => {
          const next = name.value.trim();
          if (canceled || renaming || next === child.text) return;
          if (!next) { showActionError(new Error("子任务名称不能为空")); return; }
          renaming = true; name.disabled = true;
          try {
            await plugin.renameTodaySubTodo(todo, child, next,
              { skipTodaySurfaceRefresh: todo.storage === "daily-sidecar" });
            await (actions.subtasksChanged?.() ?? actions.changed());
          }
          catch (error) { showActionError(error); name.disabled = false; renaming = false; }
        };
        name.addEventListener("keydown", event => {
          if (event.isComposing || event.key === "Process") return;
          if (event.key === "Enter") { event.preventDefault(); void saveRename(); }
          if (event.key === "Escape") {
            event.preventDefault(); event.stopPropagation();
            canceled = true; name.value = child.text; name.blur();
          }
        });
        name.addEventListener("input", () => { canceled = false; });
        name.addEventListener("blur", () => { void saveRename(); });
      }
      if (todo.source === "ordinary") {
        row.moveUp.addEventListener("click", () => saveAction(row.moveUp, async () => {
          if (item.previousElementSibling) item.parentElement?.insertBefore(item, item.previousElementSibling);
          try {
            await plugin.moveSubTodoInQueue(todo.file, child, "up",
              { skipTodaySurfaceRefresh: todo.storage === "daily-sidecar",
                ownerId: todo.storage === "daily-sidecar" ? todo.stableId : undefined });
          } finally { await (actions.subtasksChanged?.() ?? actions.changed()); }
        }));
        row.moveDown.addEventListener("click", () => saveAction(row.moveDown, async () => {
          if (item.nextElementSibling) item.parentElement?.insertBefore(item.nextElementSibling, item);
          try {
            await plugin.moveSubTodoInQueue(todo.file, child, "down",
              { skipTodaySurfaceRefresh: todo.storage === "daily-sidecar",
                ownerId: todo.storage === "daily-sidecar" ? todo.stableId : undefined });
          } finally { await (actions.subtasksChanged?.() ?? actions.changed()); }
        }));
        row.remove.addEventListener("click", () => plugin.confirmDeleteSubTodo(todo.file, todo.text, child));
      }
      if (child.quantity && todo.source !== "project") {
        const quantity = item.createEl("input", { type: "number", cls: "sws-r1-today-child-quantity", attr: {
          min: "0", max: String(child.quantity.total), step: "1", "aria-label": `${child.text} 已完成数量`
        } });
        quantity.value = String(child.quantity.current);
        quantity.addEventListener("change", () => {
          const next = Number(quantity.value);
          if (!Number.isFinite(next) || next < 0 || next > child.quantity!.total) {
            showActionError(new Error("数量应在 0 与目标值之间")); return;
          }
          quantity.disabled = true;
          void plugin.setCalendarSubTodoQuantity(todo, child, next).catch(showActionError)
            .finally(() => { if (quantity.isConnected) quantity.disabled = false; });
        });
        item.createSpan({ cls: "sws-r1-today-child-unit", text: `/${child.quantity.total}${child.quantity.unit}` });
      }
    }
  }
  if (todo.source === "ordinary") {
    const composer = subtasks.createDiv("sws-r1-today-detail-child-composer");
    const form = composer.createEl("form", { cls: "sws-r1-today-child-entry" });
    const input = form.createEl("input", { type: "text",
      placeholder: "＋ 添加子任务，按 Enter 创建",
      attr: { "aria-label": "新增子任务" } });
    // The capture line must never disappear or become disabled during Owner I/O.
    // Queue rapid Enter presses; optimistic rows are UI-only until the Sidecar confirms.
    let childCreateTail: Promise<void> = Promise.resolve();
    let pendingChildSaves = 0;
    const childInteractions: Array<{ id: number; result: "success" | "error" }> = [];
    form.addEventListener("submit", event => {
      event.preventDefault();
      const title = input.value.trim();
      if (!title || title.length > 500) return;
      input.value = "";
      input.focus({ preventScroll: true });
      const interactionId = plugin.renderInstrumentation.beginInteraction("today-inspector", "subtask-add");
      const interaction = { id: interactionId, result: "success" as "success" | "error" };
      childInteractions.push(interaction);
      const pending = subtasks.createDiv("sws-r1-today-subtask-pending");
      pending.createSpan({ text: title });
      plugin.renderInstrumentation.markInteractionPhase(interactionId, "optimistic");
      pendingChildSaves++;
      childCreateTail = childCreateTail.catch(() => undefined).then(async () => {
        plugin.renderInstrumentation.markInteractionPhase(interactionId, "queue-start");
        await plugin.addSubTodo(todo, { title, quantity: null },
          { skipTodaySurfaceRefresh: todo.storage === "daily-sidecar", interactionId });
      }).catch(error => {
        interaction.result = "error";
        pending.remove();
        showActionError(error);
      }).finally(async () => {
        pendingChildSaves--;
        if (pendingChildSaves === 0) {
          childInteractions.forEach(item => plugin.renderInstrumentation.markInteractionPhase(item.id, "dom-patch-start"));
          try { await (actions.subtasksChanged?.() ?? actions.changed()); }
          catch (error) {
            childInteractions.forEach(item => { item.result = "error"; });
            showActionError(error);
          } finally {
            childInteractions.forEach(item => {
              plugin.renderInstrumentation.markInteractionPhase(item.id, "dom-patch-end");
              plugin.renderInstrumentation.finishInteraction(item.id, item.result);
            });
            childInteractions.length = 0;
          }
        }
      });
    });
    input.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.stopPropagation(); input.value = ""; }
    });
  }

  const schedule = section(parent, "时间安排", "calendar-clock");
  const timeFacts = schedule.createDiv("sws-r1-today-detail-fields");
  const estimate = timeFacts.createDiv("sws-r1-today-detail-field");
  estimate.createSpan({ text: "预计时间" });
  if (todo.source === "ordinary" && todo.storage === "daily-sidecar") {
    const field = estimate.createDiv("sws-r1-today-field-input-wrap");
    const input = field.createEl("input", { type: "number", cls: "sws-r1-today-field-input",
      attr: { min: "0", step: "1", "aria-label": "预计分钟数", placeholder: "—" } });
    input.value = todo.estimatedMinutes ? String(todo.estimatedMinutes) : "";
    field.createSpan({ text: "分钟" });
    input.addEventListener("keydown", event => {
      if (event.key === "Enter") { event.preventDefault(); input.blur(); }
      if (event.key === "Escape") {
        event.stopPropagation(); input.value = todo.estimatedMinutes ? String(todo.estimatedMinutes) : ""; input.blur();
      }
    });
    input.addEventListener("change", () => {
      const next = input.value.trim() ? Number(input.value) : 0;
      if (!Number.isSafeInteger(next) || next < 0) {
        showActionError(new Error("请输入非负整数分钟")); input.value = todo.estimatedMinutes ? String(todo.estimatedMinutes) : ""; return;
      }
      if (next === (todo.estimatedMinutes ?? 0) || input.disabled) return;
      input.disabled = true;
      void plugin.updateTodayTaskFields(todo, { estimatedMinutes: next || null })
        .catch(error => { showActionError(error); input.value = todo.estimatedMinutes ? String(todo.estimatedMinutes) : ""; })
        .finally(() => { if (input.isConnected) input.disabled = false; });
    });
  } else estimate.createSpan({ text: todo.estimatedMinutes ? `${todo.estimatedMinutes} 分钟` : "未设置" });
  const dateRow = timeFacts.createDiv("sws-r1-today-detail-field");
  dateRow.createSpan({ text: "计划日期" });
  if (todo.source === "ordinary" && todo.stableId) {
    const input = dateRow.createEl("input", { type: "date", cls: "sws-r1-today-field-input sws-r1-today-date-direct",
      attr: { "aria-label": "计划日期" } });
    input.value = todo.scheduleDate || todo.file.basename || todayDateOnly();
    input.addEventListener("keydown", event => {
      if (event.key === "Enter") { event.preventDefault(); input.blur(); }
      if (event.key === "Escape") {
        event.stopPropagation(); input.value = todo.scheduleDate || todo.file.basename || todayDateOnly(); input.blur();
      }
    });
    input.addEventListener("change", () => {
      if (!parseDateOnly(input.value)) { showActionError(new Error("请选择有效日期")); return; }
      if (input.value === (todo.scheduleDate || todo.file.basename) || input.disabled) return;
      input.disabled = true;
      void drafts.flushKey(drafts.key(todo)).then(() => plugin.transferCalendarTodo(todo, { kind: "date", date: input.value }, "move"))
        .catch(error => { showActionError(error); input.value = todo.scheduleDate || todo.file.basename || todayDateOnly(); })
        .finally(() => { if (input.isConnected) input.disabled = false; });
    });
  } else dateRow.createSpan({ text: todo.scheduleDate || "未规划" });
  if (todo.reminderAt) {
    const reminder = timeFacts.createDiv("sws-r1-today-detail-field");
    reminder.createSpan({ text: "提醒" });
    reminder.createSpan({ text: todo.reminderAt });
  }

  if (todo.linkedProjectId) {
    const project = section(parent, "关联项目", "folder");
    const projectName = plugin.lastDispatchData?.projects.find(item => item.stableId === todo.linkedProjectId)?.name;
    project.createDiv({ text: projectName || "已关联项目", cls: "sws-r1-today-detail-help" });
  }
  if (todo.source === "ordinary") {
    // Preserve delete and today's disposition without advertising destructive
    // actions alongside the one primary rename affordance.
    const management = parent.createEl("details", { cls: "sws-r1-today-management" });
    management.createEl("summary", { text: "更多操作" });
    const actionsRow = management.createDiv("sws-r1-today-management-items");
    const abandon = actionsRow.createEl("button", { cls: "sws-r1-today-management-action", attr: { type: "button" } });
    const abandonIcon = abandon.createSpan({ attr: { "aria-hidden": "true" } });
    setIcon(abandonIcon, "calendar-x-2");
    abandon.createSpan({ text: "今日不做" });
    abandon.addEventListener("click", () => void plugin.abandonTodo(todo).catch(showActionError));
    const remove = actionsRow.createEl("button", { cls: "sws-r1-today-management-action is-destructive", attr: {
      type: "button", "aria-label": "删除当前任务"
    } });
    const deleteIcon = remove.createSpan({ attr: { "aria-hidden": "true" } });
    setIcon(deleteIcon, "trash-2");
    remove.createSpan({ text: "删除任务" });
    remove.addEventListener("click", () => plugin.confirmDeleteTodayTask(todo));
  }
  const saved = rememberedSections.get(plugin)?.get(key);
  parent.querySelectorAll<HTMLDetailsElement>(".sws-r1-today-detail-section").forEach(section => {
    const remembered = saved?.get(section.dataset.sectionName ?? "");
    if (remembered !== undefined) section.open = remembered;
  });
  if (focusField) {
    const restored = Array.from(parent.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea"))
      .find(input => input.getAttribute("aria-label") === focusField);
    if (unfinishedChildDraft !== null && restored instanceof HTMLInputElement) restored.value = unfinishedChildDraft;
    restored?.focus({ preventScroll: true });
  }
  parent.scrollTop = priorScroll;
}
