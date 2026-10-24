import { App, Modal, Notice, Setting } from "obsidian";
import type { DailyTemplateSubtask, DailyTemplateTask, DailyTemplateTaskDraft } from "../data/daily-tasks";
import { normalizeRecurrenceDraft, recurrenceRuleOn, recurrenceSummary, reviseRecurrence } from "../data/recurrence";
import { formatDate } from "../utils/date";
import { RecurrenceEditor } from "./recurrence-editor";
import { resizeTodoDescription, SubtaskEditModal } from "./modals";
import { addModalActions, createButton, createModalHeader, createModalSection } from "../ui/primitives";

export interface DailyTaskModalActions {
  update: (task: DailyTemplateTask, value: DailyTemplateTaskDraft) => Promise<DailyTemplateTask[]>;
  remove: (task: DailyTemplateTask, archiveHabit: boolean) => Promise<DailyTemplateTask[]>;
  create: (value: DailyTemplateTaskDraft) => Promise<DailyTemplateTask[]>;
  setHabitActive?: (taskId: string, active: boolean) => Promise<void>;
}

export class DailyTasksModal extends Modal {
  constructor(app: App, private tasks: DailyTemplateTask[], private habitIds: Set<string>, private actions: DailyTaskModalActions, private focusTaskId = "", private archivedHabitIds = new Set<string>()) { super(app); }
  onOpen(): void {
    this.render();
    const focused = this.tasks.find((task) => task.id === this.focusTaskId);
    if (focused) this.openEditor(focused);
  }
  private render(): void {
    this.contentEl.empty(); this.contentEl.addClass("smart-workspace-modal", "smart-daily-tasks-modal");
    this.contentEl.createEl("h2", { text: "每日任务" });
    const list = this.contentEl.createDiv("smart-daily-task-list");
    this.tasks.forEach((task) => {
      const row = list.createDiv("smart-daily-task-row");
      const label = row.createDiv();
      const summary = label.createDiv("smart-daily-task-summary");
      summary.createSpan({ text: task.text });
      label.createEl("small", { text: [this.habitIds.has(task.id) ? (this.archivedHabitIds.has(task.id) ? "习惯 · 已停用" : "习惯") : "", recurrenceSummary(recurrenceRuleOn(task.recurrence, formatDate(new Date())))].filter(Boolean).join(" · ") });
      if (task.description || task.subtasks.length) {
        label.createEl("small", { text: [task.description, task.subtasks.length ? `${task.subtasks.length} 项子待办` : ""].filter(Boolean).join(" · ") });
      }
      createButton(row, { text: "修改", onClick: () => this.openEditor(task) });
      if (this.habitIds.has(task.id) && this.actions.setHabitActive) {
        const active = !this.archivedHabitIds.has(task.id);
        const lifecycle = createButton(row, { text: active ? "停用习惯" : "重新启用", onClick: async () => {
          if (lifecycle.disabled) return;
          lifecycle.disabled = true;
          try {
            await this.actions.setHabitActive!(task.id, !active);
            if (active) this.archivedHabitIds.add(task.id); else this.archivedHabitIds.delete(task.id);
            this.render();
          } catch (error) { new Notice(String(error)); lifecycle.disabled = false; }
        } });
      }
      createButton(row, { text: "删除", className: "smart-workspace-danger-button", onClick: () => this.remove(task) });
    });
    if (!this.tasks.length) list.createDiv("smart-homepage-empty").setText("模板中尚无每日任务。");
    addModalActions(this.contentEl, [
      { label: "新建每日任务", cta: true, onClick: () => new DailyTaskEditorModal(this.app, "新建每日任务", null, async (value) => { this.tasks = await this.actions.create(value); this.render(); }).open() },
      { label: "关闭", onClick: () => this.close() }
    ]);
  }
  private openEditor(task: DailyTemplateTask): void {
    new DailyTaskEditorModal(this.app, "修改每日任务", task, async (value) => {
      this.tasks = await this.actions.update(task, value);
      this.render();
    }).open();
  }
  private remove(task: DailyTemplateTask): void {
    if (!this.habitIds.has(task.id)) {
      void this.actions.remove(task, false).then((tasks) => { this.tasks = tasks; this.render(); });
      return;
    }
    new HabitTaskDeleteModal(this.app, task.text, async () => {
      this.tasks = await this.actions.remove(task, true);
      this.habitIds.delete(task.id);
      this.render();
    }).open();
  }
}

export class DailyTaskEditorModal extends Modal {
  private value: DailyTemplateTaskDraft;
  private submitted = false;
  private errorEl: HTMLElement | null = null;
  private selectedSubtask = 0;
  private recurrenceEditor!: RecurrenceEditor;
  private effectiveDate = formatDate(new Date());
  private saveButton!: HTMLButtonElement;

  constructor(app: App, private titleText: string, private initial: DailyTemplateTask | null, private onSubmit: (value: DailyTemplateTaskDraft) => Promise<void>) {
    super(app);
    this.value = initial ? { text: initial.text, description: initial.description, quantity: initial.quantity ? { ...initial.quantity } : null, subtasks: initial.subtasks.map(cloneSubtask), recurrence: initial.recurrence } : { text: "", description: "", subtasks: [] };
  }

  onOpen(): void {
    this.contentEl.empty();
    this.contentEl.addClass("smart-workspace-modal", "smart-daily-task-editor-modal", "sws-definition-editor");
    createModalHeader(this.contentEl, { title: this.titleText, description: "定义任务内容、重复规则和可选子待办。" });
    const body = this.contentEl.createDiv("sws-definition-body");
    const nameLabel = body.createEl("label", { cls: "sws-definition-field" });
    nameLabel.createSpan({ text: "任务名称" });
    const name = nameLabel.createEl("input", { type: "text", value: this.value.text });
    name.addEventListener("input", () => { this.value.text = name.value; });
    const descriptionLabel = body.createEl("label", { cls: "sws-definition-field" });
    descriptionLabel.createSpan({ text: "描述" });
    const description = descriptionLabel.createEl("textarea", { cls: "sws-todo-description-input" });
    description.rows = 2; description.value = this.value.description;
    description.addEventListener("input", () => { this.value.description = description.value; resizeTodoDescription(description); });
    const workload = body.createDiv("sws-subtask-selector");
    const amount = workload.createSpan();
    const showAmount = () => amount.setText(this.value.quantity ? `每次目标 ${this.value.quantity.total} ${this.value.quantity.unit}` : "普通待办");
    showAmount();
    createButton(workload, { text: "修改数量类型", onClick: () => {
      new SubtaskEditModal(this.app, this.value.text || "每日任务", { title: this.value.text || "每日任务", quantity: this.value.quantity ?? null }, (value) => {
        this.value.text = value.title; name.value = value.title;
        this.value.quantity = value.quantity ? { ...value.quantity, current: 0 } : null; showAmount();
      }, { definition: true }).open();
    } });
    const recurrenceSection = createModalSection(body, { title: "重复", className: "smart-daily-task-editor-section" });
    this.recurrenceEditor = new RecurrenceEditor(recurrenceSection, recurrenceRuleOn(this.value.recurrence, this.effectiveDate) || normalizeRecurrenceDraft({}, this.effectiveDate), this.effectiveDate);
    const section = createModalSection(body, { title: "子待办", className: "smart-daily-task-editor-section" });
    const selector = section.createDiv("sws-subtask-selector");
    this.renderSubtaskSelector(selector);
    this.errorEl = body.createDiv("smart-workspace-modal-error");
    const footer = this.contentEl.createDiv("sws-definition-footer");
    footer.addClass("sws-modal-footer");
    createButton(footer, { text: "取消", onClick: () => this.close() });
    this.saveButton = createButton(footer, { text: "保存", className: "mod-cta", onClick: () => this.submit() });
    requestAnimationFrame(() => { if (description.isConnected) resizeTodoDescription(description); });
    name.focus();
  }

  private renderSubtaskSelector(parent: HTMLElement): void {
    parent.empty();
    const select = parent.createEl("select", { attr: { "aria-label": "选择已有子待办" } });
    if (!this.value.subtasks.length) select.createEl("option", { text: "尚无子待办", value: "" });
    this.value.subtasks.forEach((child, index) => select.createEl("option", { text: child.text, value: String(index) }));
    this.selectedSubtask = Math.min(this.selectedSubtask, Math.max(0, this.value.subtasks.length - 1));
    select.value = this.value.subtasks.length ? String(this.selectedSubtask) : "";
    select.addEventListener("change", () => { this.selectedSubtask = Number(select.value); });
    createButton(parent, { text: "编辑子待办", disabled: !this.value.subtasks.length, onClick: () => this.editSubtask(parent, this.selectedSubtask) });
    createButton(parent, { text: "+ 新建子待办", onClick: () => this.editSubtask(parent, null) });
  }

  private editSubtask(parent: HTMLElement, index: number | null): void {
    const original = index === null ? null : this.value.subtasks[index];
    new SubtaskEditModal(this.app, this.value.text || "每日任务", { title: original?.text || "", quantity: original?.quantity ? { ...original.quantity, current: 0 } : null }, (value) => {
      const child: DailyTemplateSubtask = { ...(original || { indent: "    ", metadata: "" }), text: value.title, completed: false, quantity: value.quantity ? { ...value.quantity, current: 0 } : null };
      if (index === null) { this.value.subtasks.push(child); this.selectedSubtask = this.value.subtasks.length - 1; }
      else this.value.subtasks[index] = child;
      this.renderSubtaskSelector(parent);
    }, { definition: true, ...(index === null ? {} : { onDelete: () => { this.value.subtasks.splice(index, 1); this.renderSubtaskSelector(parent); } }) }).open();
  }

  private async submit(): Promise<void> {
    if (this.submitted) return;
    if (!this.value.text.trim()) { this.errorEl?.setText("请填写任务名称。"); return; }
    try {
      const rule = this.recurrenceEditor.value();
      const recurrence = reviseRecurrence(this.initial?.recurrence, rule, formatDate(new Date()), this.initial ? "daily" : "once");
      this.submitted = true; this.saveButton.disabled = true;
      await this.onSubmit({ ...this.value, text: this.value.text.trim(), description: this.value.description.trim(), subtasks: this.value.subtasks.map(cloneSubtask), recurrence });
      this.close();
    } catch (error) {
      this.submitted = false; this.saveButton.disabled = false;
      this.errorEl?.setText(error instanceof Error ? error.message : String(error));
    }
  }
}
function cloneSubtask(subtask: DailyTemplateSubtask): DailyTemplateSubtask {
  return { ...subtask, quantity: subtask.quantity ? { ...subtask.quantity } : null };
}

class HabitTaskDeleteModal extends Modal {
  constructor(app: App, private taskName: string, private onConfirm: () => Promise<void>) { super(app); }
  onOpen(): void {
    this.contentEl.empty(); this.contentEl.addClass("smart-workspace-modal"); this.contentEl.createEl("h2", { text: `删除习惯任务“${this.taskName}”` });
    this.contentEl.createEl("p", { text: "删除以后，明日起不再生成该每日任务；已有历史不会删除；该习惯将进入习惯库“已归档”。" });
    addModalActions(this.contentEl, [
      { label: "确认删除并归档", warning: true, onClick: async () => { await this.onConfirm(); this.close(); } },
      { label: "取消", onClick: () => this.close() }
    ]);
  }
}

export class HabitCreateModal extends Modal {
  private selected = new Set<string>(); private submitted = false;
  constructor(app: App, private tasks: DailyTemplateTask[], private habitIds: Set<string>, private onSubmit: (ids: string[]) => Promise<void>, private lifecycle?: { archivedIds: Set<string>; setActive: (id: string, active: boolean) => Promise<void> }) { super(app); }
  onOpen(): void {
    this.contentEl.empty(); this.contentEl.addClass("smart-workspace-modal"); this.contentEl.createEl("h2", { text: "建立习惯" });
    this.tasks.forEach((task) => {
      const registered = this.habitIds.has(task.id);
      const archived = this.lifecycle?.archivedIds.has(task.id) ?? false;
      const row = new Setting(this.contentEl).setName(task.text).setDesc(registered ? (archived ? "习惯已停用，历史保留" : "习惯进行中") : "");
      if (registered && this.lifecycle) row.addButton((button) => button.setButtonText(archived ? "重新启用" : "停用习惯").onClick(async () => {
        button.setDisabled(true);
        try {
          await this.lifecycle!.setActive(task.id, archived);
          if (archived) this.lifecycle!.archivedIds.delete(task.id); else this.lifecycle!.archivedIds.add(task.id);
          this.onOpen();
        } catch (error) { new Notice(String(error)); button.setDisabled(false); }
      }));
      else row.addToggle((toggle) => { toggle.setDisabled(registered).setValue(this.selected.has(task.id)); toggle.onChange((value) => { if (value) this.selected.add(task.id); else this.selected.delete(task.id); }); });
    });
    if (!this.tasks.length) this.contentEl.createDiv("smart-homepage-empty").setText("请先通过“修改每日任务”建立任务。");
    addModalActions(this.contentEl, [
      { label: "确定", cta: true, disabled: !this.tasks.some((task) => !this.habitIds.has(task.id)), onClick: () => this.submit() },
      { label: "取消", onClick: () => this.close() }
    ]);
  }
  private async submit(): Promise<void> { if (this.submitted || !this.selected.size) return; this.submitted = true; await this.onSubmit(Array.from(this.selected)); this.close(); }
}
