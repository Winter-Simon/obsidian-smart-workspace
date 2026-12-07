import { Menu, Notice, setIcon } from "obsidian";
import type SmartHomepagePlugin from "../main";
import type { TodayTodo } from "../data/todo-types";
import { calendarMovePolicy } from "../data/calendar";
import { parseDateOnly, todayDateOnly } from "../utils/date";
import { taskWeight } from "../data/r1-task-progress";
import type { TodaySubTodo } from "../data/todo-types";
import { TodayQuickAddQueue } from "./today-quick-add";

/** Selection is UI-only; the owner remains Project Markdown / DailySidecar. */
const selectedIds = new WeakMap<SmartHomepagePlugin, string>();
export function selectedTaskId(plugin: SmartHomepagePlugin): string { return selectedIds.get(plugin) ?? ""; }
export function rememberTaskSelection(plugin: SmartHomepagePlugin, todo: TodayTodo): void {
  if (todo.stableId) selectedIds.set(plugin, todo.stableId);
}
export function clearTaskSelection(plugin: SmartHomepagePlugin): void { selectedIds.delete(plugin); }

export interface TaskSelectionCallbacks {
  onSelect(todo: TodayTodo): void;
  afterChange(): Promise<void>;
  compact?: boolean;
}

/** Light-weight, keyboard-operable task row shared by Today and Planning. */
export function renderR1TaskRow(plugin: SmartHomepagePlugin, parent: HTMLElement, todo: TodayTodo, callbacks: TaskSelectionCallbacks): HTMLElement {
  const row = parent.createDiv("sws-r1-task-row");
  row.dataset.taskId = todo.stableId ?? "";
  row.toggleClass("is-selected", Boolean(todo.stableId && selectedTaskId(plugin) === todo.stableId));
  row.toggleClass("is-complete", todo.completed);
  row.addEventListener("contextmenu", event => {
    if (todo.source !== "ordinary" || !todo.stableId) return;
    event.preventDefault();
    const menu = new Menu();
    menu.addItem(entry => entry.setTitle("删除待办…").setIcon("trash-2").onClick(() =>
      plugin.confirmDeleteTodayTask(todo)));
    menu.showAtMouseEvent(event);
  });
  if (!callbacks.compact && todo.source === "ordinary" && todo.stableId && !todo.completed) {
    row.dataset.swsTodoKey = `${todo.file.path}|${todo.stableId}`;
    row.createSpan({ cls: "sws-r1-task-drag-handle", text: "⠿", attr: {
      "aria-hidden": "true", title: "拖拽排序"
    } });
  }
  const canCheck = todo.children.length === 0 && todo.source !== "project";
  const mark = row.createEl("button", {
    cls: "sws-r1-task-check", text: todo.completed ? "✓" : "○",
    attr: { type: "button", "aria-label": todo.completed ? "重新打开任务" : "完成任务", "aria-disabled": String(!canCheck) }
  });
  mark.disabled = !canCheck;
  if (!canCheck) mark.setAttr("title", todo.children.length ? "父任务由子任务完成状态自动聚合" : "请从项目来源更新完成状态");
  mark.addEventListener("click", () => {
    mark.disabled = true;
    void plugin.setCalendarTodoCompleted(todo, !todo.completed)
      .catch(showActionError).finally(() => { if (mark.isConnected) mark.disabled = !canCheck; });
  });
  const text = row.createEl("button", {
    cls: "sws-r1-task-select", text: todo.text,
    attr: { type: "button", title: todo.text, "aria-label": "查看任务：" + todo.text }
  });
  text.addEventListener("click", () => callbacks.onSelect(todo));
  if (!todo.completed && !callbacks.compact) {
    row.createEl("button", { cls: "sws-r1-task-focus", text: "▶", attr: {
      type: "button", "aria-label": `开始专注：${todo.text}`, title: "开始专注"
    } }).addEventListener("click", () => plugin.openFocusForTodo(todo));
  }
  if (todo.source === "ordinary" && !callbacks.compact) {
    const importance = row.createEl("button", { cls: "sws-r1-task-star", text: todo.important ? "★" : "☆",
      attr: { type: "button", "aria-label": `${todo.important ? "取消重要" : "标记重要"}：${todo.text}`, title: "重要任务" } });
    importance.addEventListener("click", () => {
      importance.disabled = true;
      void plugin.setTodoImportant(todo, !todo.important)
        .catch(showActionError).finally(() => { importance.disabled = false; });
    });
  }
  if (todo.estimatedMinutes && !callbacks.compact) row.createSpan({ cls: "sws-r1-task-estimate", text: `${todo.estimatedMinutes}m` });
  if (taskWeight(todo.weight) > 1) row.createSpan({ cls: "sws-r1-task-kind", text: `×${taskWeight(todo.weight)}` });
  if (todo.important) row.createSpan({ cls: "sws-r1-task-important", text: "重要" });
  if (todo.source === "project") row.createSpan({ cls: "sws-r1-task-kind", text: "项目" });
  if (todo.children.length) row.createSpan({
    cls: "sws-r1-task-kind", text: `${todo.children.filter(child => child.completed).length}/${todo.children.length}`
  });
  if (callbacks.compact) row.addClass("is-compact");
  return row;
}

export function renderR1TaskInspector(
  plugin: SmartHomepagePlugin, parent: HTMLElement, todo: TodayTodo | null,
  actions: { close?: () => void; changed: () => Promise<void> }
): void {
  const active = parent.ownerDocument.activeElement;
  const keepChildFocus = active?.instanceOf(HTMLInputElement) && parent.contains(active)
    && active.getAttribute("aria-label") === "新建子任务";
  const childDraft = keepChildFocus ? (active).value : "";
  parent.empty();
  parent.addClass("sws-r1-inspector");
  const head = parent.createDiv("sws-r1-inspector-heading");
  head.createSpan({ text: "任务详情", cls: "sws-r1-inspector-label" });
  if (actions.close) head.createEl("button", { text: "×", cls: "sws-r1-inspector-close", attr: { type: "button", "aria-label": "关闭任务详情" } })
    .addEventListener("click", actions.close);
  if (!todo) {
    parent.createDiv({ cls: "sws-r1-inspector-empty", text: "选择一项任务，查看及修改详情。" });
    return;
  }
  parent.dataset.taskId = todo.stableId ?? "";
  parent.createEl("h3", { text: todo.text, cls: "sws-r1-inspector-title" });
  const facts = parent.createDiv("sws-r1-inspector-facts");
  const fact = (label: string, value: string) => {
    const row = facts.createDiv("sws-r1-inspector-fact");
    row.createSpan({ text: label }); row.createSpan({ text: value });
  };
  fact("完成状态", todo.completed ? "已完成" : todo.children.length ? "由子任务聚合" : "未完成");
  fact("规划日期", todo.scheduleDate || todo.file.basename || "未规划");
  fact("项目", todo.source === "project" ? "项目来源" : todo.linkedProjectId || "未关联");
  fact("任务权重", String(taskWeight(todo.weight)));
  if (todo.estimatedMinutes) fact("预计时间", todo.estimatedMinutes + " 分钟");
  if (todo.quantity) fact("数量", `${todo.quantity.current}/${todo.quantity.total}${todo.quantity.unit}`);
  if (todo.reminderAt) fact("提醒", todo.reminderAt);
  if (todo.description) parent.createDiv({ cls: "sws-r1-inspector-description", text: todo.description });
  if (todo.children.length) {
    const children = parent.createDiv("sws-r1-inspector-children");
    children.createEl("h4", { text: `子任务 · ${todo.children.filter(child => child.completed).length}/${todo.children.length}` });
    for (const child of todo.children) {
      const line = children.createDiv("sws-r1-inspector-child");
      line.style.paddingInlineStart = `${Math.max(0,child.depth-1)*12}px`;
      const editable = todo.source !== "project";
      const toggle = line.createEl("button", {
        cls: "sws-r1-child-check", text: child.completed ? "✓" : "○",
        attr: { type: "button", "aria-label": `${child.completed ? "重新打开" : "完成"}子任务：${child.text}` }
      });
      toggle.disabled = !editable;
      toggle.addEventListener("click", () => {
        toggle.disabled = true;
        void plugin.completeSubTodo(todo.file, child, !child.completed)
          .catch(showActionError).finally(() => { if (toggle.isConnected) toggle.disabled = !editable; });
      });
      line.createSpan({ text: child.text, cls: "sws-r1-child-name" });
      if (child.quantity && editable) {
        const quantity = line.createEl("input", { type: "number", cls: "sws-r1-child-quantity",
          attr: { min: "0", max: String(child.quantity.total), step: "1", "aria-label": `${child.text} 的已完成数量` } });
        quantity.value = String(child.quantity.current);
        const commit = () => {
          const requested = Number(quantity.value);
          if (!Number.isFinite(requested) || requested < 0 || requested > child.quantity!.total) {
            showActionError(new Error("数量必须介于 0 与目标数量之间")); return;
          }
          quantity.disabled = true;
          void plugin.setCalendarSubTodoQuantity(todo, child, requested)
            .catch(showActionError).finally(() => { if (quantity.isConnected) quantity.disabled = false; });
        };
        quantity.addEventListener("change", commit);
        line.createSpan({ text: `/ ${child.quantity.total}${child.quantity.unit}`, cls: "sws-r1-child-unit" });
      }
      if (todo.storage === "daily-sidecar" && child.stableId) {
        const childWeight = line.createEl("input", { type: "number", cls: "sws-r1-child-weight", attr: {
          min: "1", max: "10", step: "1", "aria-label": `${child.text} 的权重（1–10）` }
        });
        childWeight.value = String(taskWeight(child.weight));
        const saveChild = line.createEl("button", { text: "保存", attr: { type: "button", "aria-label": `保存${child.text}的权重` } });
        saveChild.addEventListener("click", () => {
          saveChild.disabled = true;
          void plugin.setTaskWeight(todo, Number(childWeight.value), child.stableId)
            .catch(showActionError).finally(() => { saveChild.disabled = false; });
        });
      }
    }
  }
  if (todo.source === "ordinary") {
    const creation = parent.createDiv("sws-r1-inspector-sub-create");
    const add = creation.createEl("button", { text: "+ 添加子任务", attr: { type: "button" } });
    const form = creation.createEl("form");
    form.hidden = true;
    const input = form.createEl("input", { type: "text", placeholder: "子任务名称",
      attr: { "aria-label": "新建子任务" } });
    const pendingHost = creation.createDiv("sws-r1-inspector-subtask-pending-host");
    const pendingInteractionIds: number[] = [];
    const queue = new TodayQuickAddQueue<TodaySubTodo>(async title => {
      const interactionId = pendingInteractionIds.shift();
      if (interactionId) plugin.renderInstrumentation.markInteractionPhase(interactionId, "queue-start");
      const created = await plugin.addSubTodo(todo, { title, quantity: null }, {
        skipTodaySurfaceRefresh: todo.storage === "daily-sidecar", interactionId
      });
      if (!created?.stableId) throw new Error("子任务未创建，请检查任务日期和存储权限。");
      return created;
    });
    let composing = false;
    add.addEventListener("click", () => { add.hidden = true; form.hidden = false; input.focus({ preventScroll: true }); });
    input.addEventListener("compositionstart", () => { composing = true; });
    input.addEventListener("compositionend", () => { composing = false; });
    input.addEventListener("keydown", event => {
      if ((event.isComposing || composing) && event.key === "Enter") { event.preventDefault(); return; }
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); form.hidden = true; add.hidden = false; input.value = ""; }
    });
    const enqueue = (title: string, existingPreview?: HTMLElement): void => {
      const preview = existingPreview ?? pendingHost.createDiv("sws-r1-today-subtask-pending");
      if (!existingPreview) preview.createSpan({ text: title });
      const interactionId = plugin.renderInstrumentation.beginInteraction("task-inspector", "subtask-add");
      pendingInteractionIds.push(interactionId);
      plugin.renderInstrumentation.markInteractionPhase(interactionId, "optimistic");
      void queue.enqueue(title).then(() => {
        preview.remove();
        plugin.renderInstrumentation.finishInteraction(interactionId, "success");
      }).catch(error => {
        plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-start");
        preview.addClass("is-failed");
        const retry = preview.createEl("button", { text: "重试", cls: "sws-r1-today-subtask-retry", attr: { type: "button" } });
        retry.addEventListener("click", () => { retry.remove(); preview.removeClass("is-failed"); enqueue(title, preview); });
        plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-end");
        plugin.renderInstrumentation.finishInteraction(interactionId, "error");
        showActionError(error);
      });
    };
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (composing) return;
      const title = input.value.trim();
      if (!title || title.length > 500) return;
      input.value = "";
      input.focus({ preventScroll: true });
      enqueue(title);
    });
    if (keepChildFocus) {
      input.value = childDraft;
      form.hidden = false;
      add.hidden = true;
      input.focus({ preventScroll: true });
    }
  }

  const buttons = parent.createDiv("sws-r1-inspector-actions");
  if (todo.source === "ordinary") {
    buttons.createEl("button", { text: "编辑任务", attr: { type: "button" } })
      .addEventListener("click", () => plugin.openTodoEditModal(todo));
  } else {
    parent.createDiv({
      cls: "sws-r1-inspector-hint",
      text: "此任务由项目或模板管理；本轮保留原始数据所有权，不允许从通用面板直接改写其定义。"
    });
  }
  if (todo.storage === "daily-sidecar" && todo.stableId) {
    const weightRow = parent.createDiv("sws-r1-inspector-weight");
    const label = weightRow.createEl("label", { text: "任务权重（1–10）" });
    const weightInput = weightRow.createEl("input", { type: "number", attr: { min: "1", max: "10", step: "1", "aria-label": "编辑任务权重" } });
    weightInput.value = String(taskWeight(todo.weight));
    const update = weightRow.createEl("button", { text: "保存", attr: { type: "button" } });
    update.addEventListener("click", () => {
      update.disabled = true;
      void plugin.setTaskWeight(todo, Number(weightInput.value))
        .catch(showActionError).finally(() => { update.disabled = false; });
    });
    void label;
  }
  if (todo.source === "ordinary" && todo.stableId) {
    const tools = parent.createDiv("sws-r1-inspector-quick");
    const importance = tools.createEl("button", { text: todo.important ? "取消重要" : "标记重要", attr: { type: "button" } });
    importance.addEventListener("click", () => {
      importance.disabled = true;
      void plugin.setTodoImportant(todo, !todo.important).catch(showActionError)
        .finally(() => { importance.disabled = false; });
    });
    for (const [direction, label] of [["up", "上移"], ["down", "下移"]] as const) {
      const button = tools.createEl("button", { text: label, attr: { type: "button", "aria-label": `${label}：${todo.text}` } });
      button.addEventListener("click", () => {
        button.disabled = true;
        void plugin.moveTodoInQueue(todo, direction).catch(showActionError)
          .finally(() => { button.disabled = false; });
      });
    }
  }
  if (!todo.completed) {
    buttons.createEl("button", { text: "开始专注", attr: { type: "button" } })
      .addEventListener("click", () => plugin.openFocusForTodo(todo));
  }
  if (todo.children.length) parent.createDiv({
    cls: "sws-r1-inspector-hint", text: "父任务完成状态由子任务自动聚合，不能在此强制勾选。"
  });
  // A1: moving a root task changes its single planned date, never duplicates it.
  if (todo.source === "ordinary" && todo.stableId && calendarMovePolicy(todo.source, false).movable) {
    const move = parent.createDiv("sws-r1-inspector-move");
    move.createEl("label", { text: "重新安排到" });
    const date = move.createEl("input", { type: "date", attr: { "aria-label": "新的规划日期" } });
    date.value = todo.scheduleDate || todo.file.basename || todayDateOnly();
    const save = move.createEl("button", { text: "安排", attr: { type: "button" } });
    save.addEventListener("click", () => {
      if (!parseDateOnly(date.value)) { showActionError(new Error("请选择有效的日期")); return; }
      if (date.value === (todo.scheduleDate || todo.file.basename)) return;
      save.disabled = true;
      void (async () => {
        await plugin.transferCalendarTodo(todo, { kind: "date", date: date.value }, "move");
      })().catch(showActionError).finally(() => { save.disabled = false; });
    });
  }
}
/** Project Markdown stays the owner. Today/Project share the same Inspector visual grammar. */
export function renderR1ProjectTaskInspector(
  parent: HTMLElement,
  task: {
    text: string; detail?: string; completed: boolean;
    children: Array<{ text: string; completed: boolean; stableId?: string }>;
  },
  callbacks: {
    close(): void;
    toggle(): Promise<void>;
    rename(title: string): Promise<void>;
    updateDetail(description: string): Promise<void>;
    toggleChild(child: { text: string; completed: boolean; stableId?: string }, completed: boolean): Promise<void>;
    addChild(title: string, interactionId?: number): Promise<void>;
    weight: number;
    saveWeight(value: number): Promise<void>;
  },
  plugin: SmartHomepagePlugin
): void {
  const active = parent.ownerDocument.activeElement;
  const keepChildFocus = active?.instanceOf(HTMLInputElement) && parent.contains(active)
    && active.getAttribute("aria-label") === "添加项目子任务";
  const childDraft = keepChildFocus ? (active).value : "";
  parent.empty();
  parent.addClass("sws-r1-inspector", "sws-r1-today-inspector", "sws-project-task-inspector-v2");
  const head = parent.createDiv("sws-r1-today-detail-summary");
  const heading = head.createDiv("sws-r1-inspector-heading");
  heading.createSpan({ text: "项目任务", cls: "sws-r1-inspector-label" });
  heading.createEl("button", { text: "×", cls: "sws-r1-inspector-close", attr: { type: "button", "aria-label": "关闭项目任务详情" } })
    .addEventListener("click", () => callbacks.close());
  const title = head.createEl("input", {
    type: "text", cls: "sws-r1-today-title-direct sws-project-inspector-title",
    attr: { "aria-label": "项目任务名称（Enter 或失焦保存）", maxlength: "500" }
  });
  title.value = task.text;
  parent.createDiv({ cls: "sws-r1-inspector-hint sws-project-inspector-source", text: "来源：项目 Markdown" });
  let titleSaving = false;
  const saveTitle = async (): Promise<void> => {
    const next = title.value.trim();
    if (titleSaving || next === task.text) return;
    if (!next) { title.value = task.text; showActionError(new Error("任务名称不能为空")); return; }
    titleSaving = true;
    try { await callbacks.rename(next); }
    catch (error) { if (title.isConnected) title.value = task.text; showActionError(error); }
    finally { titleSaving = false; }
  };
  title.addEventListener("keydown", event => {
    if (event.isComposing || event.key === "Process") return;
    if (event.key === "Enter") { event.preventDefault(); title.blur(); }
    if (event.key === "Escape") { event.stopPropagation(); title.value = task.text; title.blur(); }
  });
  title.addEventListener("blur", () => { void saveTitle(); });

  const section = (name: string, icon: string): HTMLElement => {
    const group = parent.createEl("details", { cls: "sws-r1-today-detail-section" });
    group.open = true;
    const label = group.createEl("summary", { cls: "sws-r1-today-detail-section-head" });
    const symbol = label.createSpan("sws-r1-today-detail-section-icon");
    setIcon(symbol, icon);
    label.createSpan({ text: name });
    return group;
  };

  const description = section("任务描述", "file-text");
  // Keep one editable text surface mounted at all times. This preserves text
  // selection and caret position and never changes the Inspector's width.
  const note = description.createEl("textarea", {
    cls: "sws-r1-today-note-input sws-project-inspector-note",
    attr: { rows: "4", "aria-label": "项目任务描述", spellcheck: "false" }
  });
  note.value = task.detail ?? "";
  const fitNote = () => {
    if (!note.isConnected) return;
    note.style.removeProperty("height");
    note.classList.add("sws-measure-text-height");
    note.style.height = Math.max(112, Math.min(note.scrollHeight, 360)) + "px";
    note.classList.remove("sws-measure-text-height");
    note.style.overflowY = note.scrollHeight > 360 ? "auto" : "hidden";
  };
  let noteSaving = false;
  let saveRequestedDuringWrite = false;
  const saveNote = async () => {
    if (noteSaving) { saveRequestedDuringWrite = true; return; }
    noteSaving = true;
    try {
      do {
        saveRequestedDuringWrite = false;
        const next = note.value;
        if (next === (task.detail ?? "")) break;
        await callbacks.updateDetail(next);
        task.detail = next;
      } while (saveRequestedDuringWrite && note.isConnected);
    } catch (error) { showActionError(error); }
    finally { noteSaving = false; }
  };
  note.addEventListener("input", fitNote);
  note.addEventListener("blur", () => { void saveNote(); });
  note.addEventListener("keydown", event => {
    if (event.isComposing || event.key === "Process") return;
    if (event.key === "Escape") {
      event.stopPropagation();
      note.value = task.detail ?? "";
      fitNote();
      note.blur();
    }
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault(); note.blur();
    }
  });
  fitNote();



  const children = section("子任务", "list-todo");
  if (task.children.length) {
    const list = children.createDiv("sws-r1-today-detail-children");
    task.children.forEach(child => {
      const line = list.createDiv("sws-r1-today-detail-child");
      const button = line.createEl("button", {
        cls: "sws-r1-today-inspector-icon", attr: {
          type: "button", "aria-label": (child.completed ? "重新打开" : "完成") + "子任务：" + child.text
        }
      });
      setIcon(button, child.completed ? "check-square" : "square");
      button.addEventListener("click", () => {
        button.disabled = true;
        void callbacks.toggleChild(child, !child.completed).catch(showActionError)
          .finally(() => { if (button.isConnected) button.disabled = false; });
      });
      line.createSpan({ text: child.text, cls: child.completed ? "is-complete" : "" });
    });
  }
  const add = children.createEl("form", { cls: "sws-r1-today-child-entry" });
  const childName = add.createEl("input", { type: "text",
    attr: { placeholder: "＋ 添加子任务，按 Enter 创建", "aria-label": "添加项目子任务" } });
  let childQueue: Promise<void> = Promise.resolve();
  add.addEventListener("submit", event => {
    event.preventDefault();
    const text = childName.value.trim();
    if (!text || text.length > 500) return;
    childName.value = "";
    childName.focus({ preventScroll: true });
    // Never disable the input while the Project Owner is writing: the Inspector
    // is recreated from the owner snapshot and must retain continuous focus.
    const interactionId = plugin.renderInstrumentation.beginInteraction("project-inspector", "subtask-add");
    plugin.renderInstrumentation.markInteractionPhase(interactionId, "optimistic");
    childQueue = childQueue.catch(() => undefined).then(async () => {
      plugin.renderInstrumentation.markInteractionPhase(interactionId, "queue-start");
      await callbacks.addChild(text, interactionId);
      plugin.renderInstrumentation.finishInteraction(interactionId, "success");
    }).catch(error => {
      plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-start");
      plugin.renderInstrumentation.markInteractionPhase(interactionId, "dom-patch-end");
      plugin.renderInstrumentation.finishInteraction(interactionId, "error");
      showActionError(error);
    });
  });
  if (keepChildFocus) {
    childName.value = childDraft;
    childName.focus({ preventScroll: true });
  }

  if (task.children.length) parent.createDiv({
    cls: "sws-r1-inspector-hint", text: "父任务由子任务自动聚合完成状态"
  });
  else {
    const button = parent.createEl("button", {
      text: task.completed ? "重新打开任务" : "标记任务完成",
      cls: "sws-project-inspector-complete", attr: { type: "button" }
    });
    button.addEventListener("click", () => {
      button.disabled = true;
      void callbacks.toggle().catch(showActionError).finally(() => { if (button.isConnected) button.disabled = false; });
    });
  }

  const advanced = parent.createEl("details", { cls: "sws-project-inspector-advanced" });
  advanced.createEl("summary", { text: "更多设置 · 任务权重" });
  const field = advanced.createDiv("sws-r1-inspector-weight");
  field.createEl("label", { text: "权重（1–10）" });
  const weight = field.createEl("input", {
    type: "number", attr: { min: "1", max: "10", step: "1", "aria-label": "项目任务权重" }
  });
  weight.value = String(callbacks.weight);
  const save = field.createEl("button", { text: "保存", attr: { type: "button" } });
  save.addEventListener("click", () => {
    save.disabled = true;
    void callbacks.saveWeight(Number(weight.value)).catch(showActionError)
      .finally(() => { if (save.isConnected) save.disabled = false; });
  });
}

export function showActionError(error: unknown): void {
  new Notice("任务操作失败：" + (error instanceof Error ? error.message : String(error)), 5000);
}
