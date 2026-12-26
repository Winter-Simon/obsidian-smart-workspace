import { t } from '../i18n/messages';
import { App, Modal, Notice, Setting, TFile, TextAreaComponent, TextComponent, getIconIds, setIcon } from "obsidian";
import { addDays, formatDate, formatTime, parseDateOnly, todayDateOnly } from "../utils/date";
import type { ProjectCreateOptions, ProjectCreateValue } from "../data/projects";
import { projectIconCover, validateProjectDateRange } from "../data/project-create";
import type { HealthFinding } from "../data/health-check";
import type { SubTodoDetailsValue, TodoDetailsValue } from "../data/todo-types";
import type { TodoReminderDraft } from "../data/todo-reminder";
import { serializeReminderDraft } from "../data/todo-reminder";
import type { ProjectCover } from "../data/project-storage";
import { addModalActions, createModalHeader, type ModalActionSpec } from "../ui/primitives";
import { decisionReviewNeedsFollowUp, decisionReviewValidationMessage, recommendDecisionReviewConclusion } from "../data/decision-review";

export interface ReviewWizardOptions {
  execution: string[];
  effect: string[];
  conclusion: string[];
}

export interface ReviewWizardContext {
  decisionName: string;
  nature: string;
  supervision: string;
  decisionDate: string;
  daysSinceReview: number | null;
  previousReview: {
    date: string;
    execution: string;
    effect: string;
    conclusion: string;
  } | null;
}

export interface ReviewWizardResult {
  execution: string;
  effect: string;
  conclusion: string;
  problem: string;
  followUp: string;
}

export interface ProjectAdjustmentValue {
  input: number | null;
  output: number | null;
}

export function resizeTodoDescription(input: HTMLTextAreaElement): void {
  const style = window.getComputedStyle(input);
  const lineHeight = Number.parseFloat(style.lineHeight) || 22;
  const minHeight = lineHeight * 2 + 2;
  const maxHeight = lineHeight * 6 + 2;
  input.style.removeProperty("height");
  input.classList.add("sws-measure-text-height");
  input.style.height = `${Math.min(maxHeight, Math.max(minHeight, input.scrollHeight))}px`;
  input.classList.remove("sws-measure-text-height");
  input.style.overflowY = input.scrollHeight > maxHeight ? "auto" : "hidden";
}

function createQuantityInput(
  parent: HTMLElement,
  label: string,
  ariaLabel: string,
  initial: number | null,
  onChange: (value: number) => void
): HTMLInputElement {
  const field = parent.createDiv("sws-todo-quantity-field");
  field.createSpan({ text: label, cls: "sws-todo-quantity-field-label" });
  const input = field.createEl("input", {
    type: "number",
    value: initial === null ? "" : String(initial),
    attr: { min: "0", step: "any", "aria-label": ariaLabel }
  });
  input.addEventListener("input", () => onChange(Math.max(0, Number(input.value) || 0)));
  return input;
}

export class TodoEditModal extends Modal {
  private value: TodoDetailsValue;
  private type: "normal" | "quantity";
  private busy = false;
  private errorEl: HTMLElement | null = null;
  private quantityGroup: HTMLElement | null = null;
  private initialHadQuantity: boolean;
  private childrenEl: HTMLElement | null = null;

  constructor(
    app: App,
    initial: TodoDetailsValue,
    private onSubmit: (value: TodoDetailsValue) => Promise<void> | void,
    private options: { reminderDraft?: TodoReminderDraft; correction?: boolean } = {}
  ) {
    super(app);
    this.value = {
      ...initial,
      quantity: initial.quantity ? { ...initial.quantity } : null,
      children: initial.children?.map((child) => ({ ...child, quantity: child.quantity ? { ...child.quantity } : null }))
    };
    this.type = initial.quantity ? "quantity" : "normal";
    this.initialHadQuantity = Boolean(initial.quantity);
  }

  onOpen(): void {
    this.contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    this.contentEl.addClass("smart-workspace-modal", "sws-todo-rich-edit-modal");
    this.contentEl.createEl("h2", { text: "修改待办" });
    new Setting(this.contentEl).setName("标题").addText((text) => {
      text.setValue(this.value.title).onChange((value) => (this.value.title = value));
      text.inputEl.addClass("smart-homepage-modal-input");
      text.inputEl.focus();
      text.inputEl.select();
    });
    new Setting(this.contentEl).setName("描述").setDesc("办理标准、背景或注意事项。").addTextArea((area) => {
      area.setValue(this.value.description).setPlaceholder("可选").onChange((value) => (this.value.description = value));
      area.inputEl.rows = 2;
      area.inputEl.addClass("smart-homepage-modal-input");
      const resize = () => resizeTodoDescription(area.inputEl);
      area.inputEl.addEventListener("input", resize);
      window.setTimeout(resize, 0);
    });

    this.quantityGroup = this.contentEl.createDiv("sws-todo-quantity-editor");
    this.quantityGroup.createDiv({ text: "数量进度", cls: "sws-todo-quantity-label" });
    const quantityFields = this.quantityGroup.createDiv("sws-todo-quantity-fields");
    const current = createQuantityInput(quantityFields, "当前", "当前完成数量", this.value.quantity?.current ?? 0, (value) => {
      (this.value.quantity ??= { current: 0, total: 0, unit: "" }).current = value;
    });
    const target = createQuantityInput(quantityFields, "目标", "目标数量", this.value.quantity?.total && this.value.quantity.total > 0 ? this.value.quantity.total : null, (value) => {
      (this.value.quantity ??= { current: 0, total: 0, unit: "" }).total = value;
    });
    const unit = quantityFields.createDiv("sws-todo-quantity-field");
    unit.createSpan({ text: "单位", cls: "sws-todo-quantity-field-label" });
    const unitInput = unit.createEl("input", { type: "text", value: this.value.quantity?.unit ?? "", attr: { "aria-label": "数量单位", placeholder: "如 页" } });
    unitInput.addEventListener("input", () => { (this.value.quantity ??= { current: 0, total: 0, unit: "" }).unit = unitInput.value.trim(); });

    this.renderChildrenEditor();

    const more = this.contentEl.createEl("details", { cls: "sws-todo-edit-more" });
    more.createEl("summary", { text: "更多属性" });
    new Setting(more).setName("类型").addDropdown((dropdown) => dropdown
      .addOption("normal", "普通")
      .addOption("quantity", "数量")
      .setValue(this.type)
      .onChange((value) => {
        this.type = value as "normal" | "quantity";
        if (this.type === "quantity" && !this.value.quantity) this.value.quantity = { current: 0, total: 0, unit: "" };
        if (this.type === "quantity") {
          current.value = String(this.value.quantity?.current ?? 0);
          target.value = this.value.quantity?.total && this.value.quantity.total > 0 ? String(this.value.quantity.total) : "";
          unitInput.value = this.value.quantity?.unit ?? "";
        }
        this.updateQuantityVisibility();
      }));
    if (!this.options.correction) this.renderReminderFields(more);
    new Setting(more).setName("当日要事").addToggle((toggle) => toggle.setValue(this.value.important).onChange((value) => (this.value.important = value)));
    if (!this.options.correction) {
      new Setting(more).setName("关联项目 ID").setDesc("可选；待办仍归属日记，不会复制到项目清单。").addText((text) => text.setValue(this.value.linkedProjectId ?? "").onChange((value) => { this.value.linkedProjectId = value.trim(); }));
      new Setting(more).setName("预计时间（分钟）").setDesc("可选，用于实际专注时间校准。").addText((text) => { text.inputEl.type = "number"; text.inputEl.min = "1"; text.setValue(this.value.estimatedMinutes ? String(this.value.estimatedMinutes) : "").onChange((value) => { const minutes = Math.round(Number(value)); this.value.estimatedMinutes = Number.isFinite(minutes) && minutes > 0 ? minutes : null; }); });
    }
    if (this.options.correction) {
      this.quantityGroup.addClass("is-hidden");
      more.addClass("is-hidden");
      this.contentEl.createDiv({ text: "历史修正只允许标题、描述与子待办文字/顺序；完成、数量、要事与结算信息保持锁定。", cls: "smart-homepage-modal-hint" });
    }
    this.updateQuantityVisibility();
    this.errorEl = this.contentEl.createDiv("smart-workspace-modal-error");
    addModalActions(this.contentEl, [
      { label: "保存", cta: true, onClick: () => this.submit() },
      { label: "取消", onClick: () => this.close() }
    ]);
  }

  private updateQuantityVisibility(): void {
    this.quantityGroup?.toggleClass("is-hidden", this.options.correction || this.type !== "quantity");
  }

  private renderReminderFields(parent: HTMLElement): void {
    const initial = this.options.reminderDraft ?? splitReminderValue(this.value.reminderAt);
    let date = initial.date;
    let time = initial.time;
    const row = parent.createDiv("sws-todo-reminder-fields");
    const sync = () => { this.value.reminderAt = date && time ? (serializeReminderDraft({ date, time }) ?? "") : ""; };
    new Setting(row).setName("提醒日期").addText((text) => {
      text.inputEl.type = "date";
      text.setValue(date).onChange((value) => { date = value; sync(); });
    });
    new Setting(row).setName("提醒时间").setDesc("新增提醒只需选择时间。").addText((text) => {
      text.inputEl.type = "time";
      text.setValue(time).onChange((value) => { time = value; sync(); });
    });
  }

  private renderChildrenEditor(): void {
    const section = this.contentEl.createDiv("sws-todo-children-editor");
    section.createDiv({ text: "子待办", cls: "sws-todo-quantity-label" });
    this.childrenEl = section.createDiv("sws-todo-children-list");
    section.createEl("button", { text: "+ 新建子待办", cls: "sws-todo-child-add" }).addEventListener("click", () => this.openChildEditor(-1));
    this.renderChildrenDraft();
  }

  private renderChildrenDraft(): void {
    if (!this.childrenEl) return;
    this.childrenEl.empty();
    const children = this.value.children ?? [];
    children.forEach((child, index) => {
      const row = this.childrenEl!.createDiv("sws-todo-child-draft");
      row.createSpan({ text: child.completed ? "●" : "○", cls: child.completed ? "is-completed" : "" });
      row.createSpan({ text: child.title, cls: "sws-todo-child-title" });
      row.createSpan({ text: child.quantity ? `${child.quantity.current}/${child.quantity.total}${child.quantity.unit} · 数量` : "普通", cls: "smart-homepage-muted" });
      const up = row.createEl("button", { text: "↑", attr: { "aria-label": "子待办上移" } });
      const down = row.createEl("button", { text: "↓", attr: { "aria-label": "子待办下移" } });
      up.disabled = index === 0;
      down.disabled = index === children.length - 1;
      up.addEventListener("click", () => this.moveChild(index, -1));
      down.addEventListener("click", () => this.moveChild(index, 1));
      const edit = row.createEl("button", { cls: "sws-todo-child-edit-action", attr: { type: "button", title: "编辑子待办", "aria-label": `编辑子待办：${child.title}` } });
      setIcon(edit, "pencil");
      edit.addEventListener("click", () => this.openChildEditor(index));
      row.createEl("button", { text: "删除" }).addEventListener("click", () => { children.splice(index, 1); this.renderChildrenDraft(); });
    });
    if (!children.length) this.childrenEl.createDiv({ text: "暂无子待办", cls: "smart-homepage-empty" });
  }

  private moveChild(index: number, delta: number): void {
    const children = this.value.children ?? [];
    const target = index + delta;
    if (target < 0 || target >= children.length) return;
    [children[index], children[target]] = [children[target], children[index]];
    this.renderChildrenDraft();
  }

  private openChildEditor(index: number): void {
    const children = (this.value.children ??= []);
    const current = children[index];
    if (this.options.correction) {
      new TextInputModal(this.app, current ? "修改子待办" : "新建子待办", "子待办内容", false, (title) => {
        if (current) current.title = title;
        else children.push({ title, quantity: null, completed: false, depth: 1 });
        this.renderChildrenDraft();
      }, undefined, { initialValue: current?.title ?? "" }).open();
      return;
    }
    new SubtaskEditModal(this.app, this.value.title, current ?? { title: "", quantity: null }, (value) => {
      if (current) Object.assign(current, value);
      else children.push({ ...value, completed: false, depth: 1 });
      this.renderChildrenDraft();
    }).open();
  }

  private async submit(): Promise<void> {
    const title = this.value.title.trim();
    if (this.busy || !title) return this.showError("标题不能为空。");
    const nextQuantity = this.options.correction ? this.value.quantity : this.type === "quantity" ? this.value.quantity : null;
    if (this.type === "quantity" && (!nextQuantity || !Number.isFinite(nextQuantity.total) || nextQuantity.total <= 0)) return this.showError("数量待办需要大于 0 的目标值。");
    const value: TodoDetailsValue = { ...this.value, title, description: this.value.description.trim(), quantity: nextQuantity ? { ...nextQuantity } : null };
    const commit = async () => {
      this.busy = true;
      try { await this.onSubmit(value); this.close(); }
      catch (error) { this.busy = false; this.showError(error instanceof Error ? error.message : String(error)); }
    };
    if (this.initialHadQuantity && this.type === "normal") {
      new ConfirmActionModal(this.app, "保存为普通待办？", "保存后该待办将不再保留数量进度，其他属性保持不变。", "确认保存", commit).open();
      return;
    }
    await commit();
  }

  private showError(message: string): void {
    this.errorEl?.setText(message);
    if (!this.errorEl) new Notice(message);
  }
}

export class DateInputModal extends Modal {
  private value: string;
  private busy = false;

  constructor(app: App, private titleText: string, initial: string, private onSubmit: (value: string) => Promise<void> | void) {
    super(app);
    this.value = initial;
  }

  onOpen(): void {
    this.contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    this.contentEl.addClass("smart-workspace-modal");
    this.contentEl.createEl("h2", { text: this.titleText });
    new Setting(this.contentEl).setName("日期").addText((text) => {
      text.inputEl.type = "date";
      text.setValue(this.value).onChange((value) => (this.value = value));
      text.inputEl.focus();
    });
    addModalActions(this.contentEl, [
      { label: "确定", cta: true, onClick: () => this.submit() },
      { label: "取消", onClick: () => this.close() }
    ]);
  }

  private async submit(): Promise<void> {
    if (this.busy || !parseDateOnly(this.value)) return;
    this.busy = true;
    await this.onSubmit(this.value);
    this.close();
  }
}

export class DiaryMergeConflictModal extends Modal {
  constructor(
    app: App,
    private official: string,
    private draft: string,
    private onResolve: (choice: "keep-official" | "use-draft" | "merge") => Promise<void> | void
  ) {
    super(app);
  }

  onOpen(): void {
    this.contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    this.contentEl.addClass("smart-workspace-modal", "sws-diary-merge-conflict-modal");
    this.contentEl.createEl("h2", { text: "实录临时稿冲突" });
    this.contentEl.createDiv({ text: "正式日记和实录临时稿都有不同内容，请选择收卷方式。", cls: "smart-homepage-modal-hint" });
    const grid = this.contentEl.createDiv("sws-diary-merge-preview");
    const official = grid.createDiv();
    official.createEl("h3", { text: "正式日记" });
    official.createEl("textarea", { text: this.official, attr: { readonly: "true", rows: "8" } });
    const draft = grid.createDiv();
    draft.createEl("h3", { text: "临时稿" });
    draft.createEl("textarea", { text: this.draft, attr: { readonly: "true", rows: "8" } });
    addModalActions(this.contentEl, [
      { label: "保留正式", onClick: () => this.resolve("keep-official") },
      { label: "采用临时稿", onClick: () => this.resolve("use-draft") },
      { label: "合并", cta: true, onClick: () => this.resolve("merge") },
      { label: "取消", onClick: () => this.close() }
    ]);
  }

  private async resolve(choice: "keep-official" | "use-draft" | "merge"): Promise<void> {
    await this.onResolve(choice);
    this.close();
  }
}

export class ConfirmActionModal extends Modal {
  private busy = false;

  constructor(app: App, private titleText: string, private message: string, private confirmText: string, private onConfirm: () => Promise<void> | void) {
    super(app);
  }

  onOpen(): void {
    this.contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    this.contentEl.addClass("smart-workspace-modal");
    this.contentEl.createEl("h2", { text: this.titleText });
    this.contentEl.createEl("p", { text: this.message });
    addModalActions(this.contentEl, [
      { label: this.confirmText, warning: true, onClick: () => this.confirm() },
      { label: "取消", onClick: () => this.close() }
    ]);
  }

  private async confirm(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    await this.onConfirm();
    this.close();
  }
}

export class ProjectAdjustmentModal extends Modal {
  private inputValue: number | null;
  private outputValue: number | null;
  private submitted = false;

  constructor(
    app: App,
    private projectName: string,
    input: { label: string; value: number; unit: string } | null,
    output: { label: string; value: number; unit: string } | null,
    private onSubmit: (value: ProjectAdjustmentValue) => Promise<void> | void
  ) {
    super(app);
    this.inputValue = input?.value ?? null;
    this.outputValue = output?.value ?? null;
    this.input = input;
    this.output = output;
  }

  private input: { label: string; value: number; unit: string } | null;
  private output: { label: string; value: number; unit: string } | null;

  onOpen(): void {
    this.contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    this.contentEl.addClass("smart-workspace-modal");
    this.contentEl.createEl("h2", { text: "调整今日额度" });
    this.contentEl.createDiv("smart-homepage-modal-hint").setText(this.projectName);
    if (this.input) this.addMetric("输入", this.input, (value) => (this.inputValue = value));
    if (this.output) this.addMetric("输出", this.output, (value) => (this.outputValue = value));
    addModalActions(this.contentEl, [
      { label: "调整后编入", cta: true, onClick: () => this.submit() },
      { label: "取消", onClick: () => this.close() }
    ]);
  }

  private addMetric(kind: string, metric: { label: string; value: number; unit: string }, set: (value: number) => void): void {
    new Setting(this.contentEl)
      .setName(`${kind} · ${metric.label}`)
      .setDesc(`系统建议 ${metric.value}${metric.unit}`)
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "0";
        text.inputEl.step = "any";
        text.setValue(String(metric.value)).onChange((raw) => {
          const value = Number(raw);
          if (Number.isFinite(value) && value >= 0) set(value);
        });
      });
  }

  private async submit(): Promise<void> {
    if (this.submitted) return;
    this.submitted = true;
    await this.onSubmit({ input: this.inputValue, output: this.outputValue });
    this.close();
  }
}

export class ProjectDeadlineModal extends Modal {
  private value: string;
  private submitted = false;

  constructor(app: App, private projectName: string, initial: string, private onSubmit: (value: string) => Promise<void> | void) {
    super(app);
    this.value = initial;
  }

  onOpen(): void {
    this.contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    this.contentEl.addClass("smart-workspace-modal");
    this.contentEl.createEl("h2", { text: "延后截止日期" });
    this.contentEl.createDiv("smart-homepage-modal-hint").setText(this.projectName);
    new Setting(this.contentEl).setName("新计划日期").addText((text) => {
      text.inputEl.type = "date";
      text.setValue(this.value).onChange((value) => (this.value = value));
    });
    addModalActions(this.contentEl, [
      { label: "确认延期", cta: true, onClick: () => this.submit() },
      { label: "取消", onClick: () => this.close() }
    ]);
  }

  private async submit(): Promise<void> {
    if (this.submitted || !/^\d{4}-\d{2}-\d{2}$/.test(this.value)) return;
    this.submitted = true;
    await this.onSubmit(this.value);
    this.close();
  }
}

export class TextInputModal extends Modal {
  private value = "";
  private submitted = false;

  constructor(
    app: App,
    private titleText: string,
    private placeholder: string,
    private multiline: boolean,
    private onSubmit: (value: string) => Promise<void> | void,
    private afterClose?: (submitted: boolean) => void,
    private options: { rows?: number; className?: string; initialValue?: string; keepOpenOnError?: boolean; errorMessage?: string; submitLabel?: string } = {}
  ) {
    super(app);
  }

  onClose(): void {
    this.afterClose?.(this.submitted);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    contentEl.addClass("smart-workspace-modal");
    if (this.options.className) {
      this.modalEl.addClass(this.options.className);
      contentEl.addClass(this.options.className);
    }
    contentEl.createEl("h2", { text: this.titleText });
    contentEl.createDiv("smart-homepage-modal-time").setText(t("modal.currentTime", { time: formatTime(new Date()) }));

    if (this.multiline) {
      new Setting(contentEl).addTextArea((area: TextAreaComponent) => {
        area.setPlaceholder(this.placeholder);
        this.value = this.options.initialValue ?? "";
        area.setValue(this.value);
        area.inputEl.rows = this.options.rows ?? 5;
        area.inputEl.addClass("smart-homepage-modal-input");
        area.onChange((value) => (this.value = value));
        area.inputEl.addEventListener("keydown", (event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            void this.submit();
          }
        });
        area.inputEl.focus();
      });
    } else {
      new Setting(contentEl).addText((text: TextComponent) => {
        text.setPlaceholder(this.placeholder);
        this.value = this.options.initialValue ?? "";
        text.setValue(this.value);
        text.inputEl.addClass("smart-homepage-modal-input");
        text.onChange((value) => (this.value = value));
        text.inputEl.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void this.submit();
          }
        });
        text.inputEl.focus();
      });
    }

    addModalActions(contentEl, [
      { label: this.options.submitLabel ?? t("modal.write"), cta: true, onClick: () => this.submit() },
      { label: t("create.cancel"), onClick: () => this.close() }
    ]);
  }

  private async submit(): Promise<void> {
    const value = this.value.trim();
    if (!value || this.submitted) return;
    this.submitted = true;
    try {
      await this.onSubmit(value);
      this.close();
    } catch (error) {
      if (!this.options.keepOpenOnError) throw error;
      this.submitted = false;
      console.error("[Smart WorkSpace] text input submission failed", error);
      new Notice(this.options.errorMessage ?? "写入失败，原文仍保留，可重试。", 7000);
    }
  }
}


export class TodoInputModal extends Modal {
  private titleValue = "";
  private submitted = false;
  private errorEl: HTMLElement | null = null;

  constructor(
    app: App,
    private onSubmit: (title: string) => Promise<void> | void,
    private headingText = "今日待办"
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    contentEl.addClass("smart-workspace-modal");
    contentEl.createEl("h2", { text: this.headingText });
    contentEl.createDiv("smart-homepage-modal-time").setText(`当前时间：${formatTime(new Date())}`);

    new Setting(contentEl)
      .setName("任务")
      .addText((text: TextComponent) => {
        text.setPlaceholder("要办理的事...");
        text.inputEl.addClass("smart-homepage-modal-input");
        text.onChange((value) => (this.titleValue = value));
        text.inputEl.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void this.submit();
          }
        });
        text.inputEl.focus();
      });

    addModalActions(contentEl, [
      { label: "创建待办", cta: true, onClick: () => this.submit() },
      { label: "取消", onClick: () => this.close() }
    ]);
    this.errorEl = contentEl.createDiv("smart-workspace-modal-error");
  }

  private async submit(): Promise<void> {
    const title = this.titleValue.trim();
    if (!title || this.submitted) return;
    this.submitted = true;
    this.errorEl?.setText("");
    try {
      await this.onSubmit(title);
      this.close();
    } catch (error) {
      this.submitted = false;
      this.errorEl?.setText(error instanceof Error ? error.message : String(error));
    }
  }
}

export type TodayTodoRepeat = "once" | "daily" | "weekly" | "custom";

export interface TodayTodoCreateValue extends TodoDetailsValue {
  date: string;
  repeat: TodayTodoRepeat;
  repeatInterval: number;
}

/** One Today entry point for one-time and recurring Todo definitions. */
export class TodayTodoCreateModal extends Modal {
  private value: TodayTodoCreateValue = {
    title: "", description: "", quantity: null, reminderAt: "", important: false,
    children: [], date: todayDateOnly(), repeat: "once", repeatInterval: 1
  };
  private submitted = false;
  private errorEl: HTMLElement | null = null;
  private repeatSelect: HTMLSelectElement | null = null;
  private customInterval: HTMLInputElement | null = null;

  constructor(app: App, private onSubmit: (value: TodayTodoCreateValue) => Promise<void> | void) { super(app); }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    contentEl.addClass("smart-workspace-modal", "sws-today-todo-create-modal");
    contentEl.createEl("h2", { text: "新建待办" });
    new Setting(contentEl).setName("标题").addText((text) => {
      text.setPlaceholder("今天要完成的事…").onChange((value) => { this.value.title = value; });
      text.inputEl.addClass("smart-homepage-modal-input");
      text.inputEl.focus();
    });
    new Setting(contentEl).setName("日期").addText((text) => {
      text.inputEl.type = "date";
      text.setValue(this.value.date).onChange((value) => { this.value.date = value; });
    });
    new Setting(contentEl).setName("重复").addDropdown((dropdown) => {
      dropdown.addOption("once", "不重复").addOption("daily", "每日").addOption("weekly", "每周").addOption("custom", "自定义");
      dropdown.setValue(this.value.repeat).onChange((value) => {
        this.value.repeat = value as TodayTodoRepeat;
        this.updateRepeatVisibility();
      });
      this.repeatSelect = dropdown.selectEl;
    });
    const custom = contentEl.createDiv("sws-today-todo-repeat-custom");
    new Setting(custom).setName("间隔天数").addText((text) => {
      text.inputEl.type = "number"; text.inputEl.min = "1"; text.inputEl.step = "1"; text.setValue("1");
      text.onChange((value) => { this.value.repeatInterval = Math.max(1, Math.trunc(Number(value) || 1)); });
      this.customInterval = text.inputEl;
    });
    this.updateRepeatVisibility();
    new Setting(contentEl).setName("重要").addToggle((toggle) => toggle.setValue(false).onChange((value) => { this.value.important = value; }));
    new Setting(contentEl).setName("关联项目 ID").setDesc("可选；待办保持日记归属。").addText((text) => text.setPlaceholder("项目稳定 ID").onChange((value) => { this.value.linkedProjectId = value.trim(); }));
    new Setting(contentEl).setName("预计时间（分钟）").addText((text) => { text.inputEl.type = "number"; text.inputEl.min = "1"; text.onChange((value) => { const minutes = Math.round(Number(value)); this.value.estimatedMinutes = Number.isFinite(minutes) && minutes > 0 ? minutes : null; }); });
    new Setting(contentEl).setName("描述").addTextArea((area) => {
      area.setPlaceholder("可选").onChange((value) => { this.value.description = value; });
      area.inputEl.rows = 2;
      area.inputEl.addClass("smart-homepage-modal-input");
    });
    const quantity = contentEl.createDiv("sws-today-todo-create-quantity");
    quantity.createEl("h3", { text: "数量（可选）" });
    const quantityFields = quantity.createDiv("sws-todo-quantity-fields");
    new Setting(quantityFields).setName("目标").addText((text) => {
      text.inputEl.type = "number"; text.inputEl.min = "0"; text.inputEl.step = "any";
      text.onChange((raw) => {
        const total = Math.max(0, Number(raw) || 0);
        this.value.quantity = total > 0 ? { current: 0, total, unit: this.value.quantity?.unit ?? "" } : null;
      });
    });
    new Setting(quantityFields).setName("单位").addText((text) => text.setPlaceholder("如 页").onChange((unit) => {
      if (this.value.quantity) this.value.quantity.unit = unit.trim();
    }));
    new Setting(contentEl).setName("子待办").addTextArea((area) => {
      area.setPlaceholder("每行一项，可留空").onChange((value) => {
        this.value.children = value.split(/\r?\n/).map((title) => title.trim()).filter(Boolean).map((title) => ({ title, quantity: null, completed: false, depth: 1 }));
      });
      area.inputEl.rows = 3;
      area.inputEl.addClass("smart-homepage-modal-input");
    });
    this.errorEl = contentEl.createDiv("smart-workspace-modal-error");
    addModalActions(contentEl, [
      { label: "创建", cta: true, onClick: () => this.submit() },
      { label: "取消", onClick: () => this.close() }
    ]);
  }

  private updateRepeatVisibility(): void {
    const custom = this.repeatSelect?.closest(".setting-item")?.nextElementSibling as HTMLElement | null;
    const visible = this.value.repeat === "custom";
    if (custom) custom.toggleClass("is-hidden", !visible);
    if (this.customInterval) this.customInterval.disabled = !visible;
  }

  private async submit(): Promise<void> {
    if (this.submitted) return;
    const title = this.value.title.trim();
    if (!title) { this.errorEl?.setText("标题不能为空。"); return; }
    if (!parseDateOnly(this.value.date)) { this.errorEl?.setText("请选择有效日期。"); return; }
    this.submitted = true;
    try {
      await this.onSubmit({ ...this.value, title, description: this.value.description.trim() });
      this.close();
    } catch (error) {
      this.submitted = false;
      this.errorEl?.setText(error instanceof Error ? error.message : String(error));
    }
  }
}

export class SubtaskInputModal extends Modal {
  private value: SubTodoDetailsValue = { title: "", quantity: null };
  private type: "normal" | "quantity" = "normal";
  private busy = false;
  private inputEl: HTMLInputElement | null = null;
  private quantityGroup: HTMLElement | null = null;
  private errorEl: HTMLElement | null = null;

  constructor(
    app: App,
    private parentTitle: string,
    private onSubmit: (value: SubTodoDetailsValue) => Promise<void> | void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    contentEl.addClass("smart-workspace-modal");
    contentEl.createEl("h2", { text: "添加子待办" });
    contentEl.createDiv("smart-homepage-modal-hint").setText(this.parentTitle);

    new Setting(contentEl)
      .setName("子待办")
      .addText((text: TextComponent) => {
        text.setPlaceholder("下一步要办理的细项...");
        text.inputEl.addClass("smart-homepage-modal-input");
        this.inputEl = text.inputEl;
        text.onChange((value) => (this.value.title = value));
        text.inputEl.addEventListener("keydown", (event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            this.close();
            return;
          }
          if (event.key === "Enter") {
            event.preventDefault();
            void this.submit();
          }
        });
        text.inputEl.focus();
      });

    new Setting(contentEl).setName("类型").addDropdown((dropdown) => dropdown
      .addOption("normal", "普通")
      .addOption("quantity", "数量")
      .setValue(this.type)
      .onChange((value) => {
        this.type = value as "normal" | "quantity";
        if (this.type === "quantity" && !this.value.quantity) this.value.quantity = { current: 0, total: 0, unit: "" };
        this.quantityGroup?.toggleClass("is-hidden", this.type !== "quantity");
      }));
    this.quantityGroup = contentEl.createDiv("sws-todo-quantity-fields is-hidden");
    new Setting(this.quantityGroup).setName("目标").addText((text) => {
      text.inputEl.type = "number"; text.inputEl.min = "0"; text.inputEl.step = "any";
      text.onChange((value) => { (this.value.quantity ??= { current: 0, total: 0, unit: "" }).total = Math.max(0, Number(value) || 0); });
    });
    new Setting(this.quantityGroup).setName("单位").addText((text) => text.onChange((value) => { (this.value.quantity ??= { current: 0, total: 0, unit: "" }).unit = value.trim(); }));

    addModalActions(contentEl, [
      { label: "写入", cta: true, onClick: () => this.submit() },
      { label: "退出", onClick: () => this.close() }
    ]);
    this.errorEl = contentEl.createDiv("smart-workspace-modal-error");
    contentEl.createDiv("smart-homepage-modal-hint").setText("Enter 连续写入下一条，Esc 退出。");
  }

  private async submit(): Promise<void> {
    const title = this.value.title.trim();
    if (!title || this.busy) return;
    const quantity = this.type === "quantity" ? this.value.quantity : null;
    if (quantity && quantity.total <= 0) { this.errorEl?.setText("数量子待办需要大于 0 的目标值。"); return; }
    this.busy = true;
    try {
      await this.onSubmit({ title, quantity: quantity ? { current: 0, total: quantity.total, unit: quantity.unit } : null });
      this.value = { title: "", quantity: this.type === "quantity" ? { current: 0, total: quantity?.total ?? 0, unit: quantity?.unit ?? "" } : null };
      this.errorEl?.setText("");
      if (this.inputEl) {
        this.inputEl.value = "";
        this.inputEl.focus();
      }
    } catch (error) {
      this.errorEl?.setText(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy = false;
    }
  }
}

export class SubtaskEditModal extends Modal {
  private value: SubTodoDetailsValue;
  private type: "normal" | "quantity";
  private busy = false;
  private errorEl: HTMLElement | null = null;
  private quantityGroup: HTMLElement | null = null;
  private initialHadQuantity: boolean;

  constructor(app: App, private parentTitle: string, initial: SubTodoDetailsValue, private onSubmit: (value: SubTodoDetailsValue) => Promise<void> | void, private options: { definition?: boolean; onDelete?: () => Promise<void> | void } = {}) {
    super(app);
    this.value = { ...initial, quantity: initial.quantity ? { ...initial.quantity } : null };
    this.type = initial.quantity ? "quantity" : "normal";
    this.initialHadQuantity = Boolean(initial.quantity);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    contentEl.addClass("smart-workspace-modal", "sws-subtodo-edit-modal");
    contentEl.createEl("h2", { text: "修改子待办" });
    contentEl.createDiv("smart-homepage-modal-hint").setText(this.parentTitle);
    new Setting(contentEl).setName("内容").addText((text) => {
      text.setValue(this.value.title).onChange((value) => (this.value.title = value));
      text.inputEl.addClass("smart-homepage-modal-input"); text.inputEl.focus(); text.inputEl.select();
    });
    new Setting(contentEl).setName("类型").addDropdown((dropdown) => dropdown
      .addOption("normal", "普通").addOption("quantity", "数量").setValue(this.type)
      .onChange((value) => {
        this.type = value as "normal" | "quantity";
        if (this.type === "quantity" && !this.value.quantity) this.value.quantity = { current: 0, total: 0, unit: "" };
        this.quantityGroup?.toggleClass("is-hidden", this.type !== "quantity");
      }));
    this.quantityGroup = contentEl.createDiv(`sws-todo-quantity-fields${this.type === "quantity" ? "" : " is-hidden"}`);
    if (!this.options.definition) new Setting(this.quantityGroup).setName("当前").addText((text) => {
      text.inputEl.type = "number"; text.inputEl.min = "0"; text.inputEl.step = "any";
      text.setValue(String(this.value.quantity?.current ?? 0)).onChange((value) => { (this.value.quantity ??= { current: 0, total: 0, unit: "" }).current = Math.max(0, Number(value) || 0); });
    });
    new Setting(this.quantityGroup).setName("目标").addText((text) => {
      text.inputEl.type = "number"; text.inputEl.min = "0"; text.inputEl.step = "any";
      text.setValue(String(this.value.quantity?.total ?? 0)).onChange((value) => { (this.value.quantity ??= { current: 0, total: 0, unit: "" }).total = Math.max(0, Number(value) || 0); });
    });
    new Setting(this.quantityGroup).setName("单位").addText((text) => text.setValue(this.value.quantity?.unit ?? "").onChange((value) => { (this.value.quantity ??= { current: 0, total: 0, unit: "" }).unit = value.trim(); }));
    this.errorEl = contentEl.createDiv("smart-workspace-modal-error");
    const actions: ModalActionSpec[] = [];
    if (this.options.onDelete) actions.push({ label: "删除子待办", warning: true, onClick: async () => {
      if (this.busy) return;
      this.busy = true;
      try { await this.options.onDelete!(); this.close(); }
      catch (error) { this.errorEl?.setText(String(error)); this.busy = false; }
    } });
    actions.push(
      { label: "保存", cta: true, onClick: () => this.submit() },
      { label: "取消", onClick: () => this.close() }
    );
    addModalActions(contentEl, actions);
  }

  private async submit(): Promise<void> {
    const title = this.value.title.trim();
    if (!title || this.busy) return this.errorEl?.setText("内容不能为空。");
    const quantity = this.type === "quantity" ? this.value.quantity : null;
    if (quantity && quantity.total <= 0) return this.errorEl?.setText("数量子待办需要大于 0 的目标值。");
    const commit = async () => {
      this.busy = true;
      try { await this.onSubmit({ title, quantity: quantity ? { ...quantity, current: this.options.definition ? 0 : quantity.current } : null }); this.close(); }
      catch (error) { this.busy = false; this.errorEl?.setText(error instanceof Error ? error.message : String(error)); }
    };
    if (this.initialHadQuantity && this.type === "normal") {
      new ConfirmActionModal(this.app, "改为普通子待办？", "当前值、目标值和单位将被删除。", "确认转换", commit).open();
      return;
    }
    await commit();
  }
}

export class TodoReminderModal extends Modal {
  private dateValue = "";
  private timeValue = "";
  private errorEl: HTMLElement | null = null;
  private submitted = false;

  constructor(
    app: App,
    private todoTitle: string,
    private initialValue: TodoReminderDraft,
    private onSubmit: (value: string | null) => Promise<void> | void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    contentEl.addClass("smart-workspace-modal");
    contentEl.createEl("h2", { text: "设置待办提醒" });
    contentEl.createDiv("smart-homepage-modal-hint").setText(this.todoTitle);
    const initial = this.initialValue;
    this.dateValue = initial.date;
    this.timeValue = initial.time;

    const calendar = contentEl.createDiv("smart-homepage-reminder-calendar");
    const dateLabel = calendar.createEl("label");
    dateLabel.setText("日期");
    const dateInput = dateLabel.createEl("input", { attr: { type: "date" } });
    dateInput.value = this.dateValue;
    dateInput.addClass("smart-homepage-modal-input");
    dateInput.addEventListener("change", () => (this.dateValue = dateInput.value));
    dateInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void this.submit();
      }
    });

    const timeLabel = calendar.createEl("label");
    timeLabel.setText("时间");
    const timeInput = timeLabel.createEl("input", { attr: { type: "time" } });
    timeInput.value = this.timeValue;
    timeInput.addClass("smart-homepage-modal-input");
    timeInput.addEventListener("change", () => (this.timeValue = timeInput.value));
    timeInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void this.submit();
      }
    });
    timeInput.focus();

    this.errorEl = contentEl.createDiv("smart-homepage-modal-error");

    addModalActions(contentEl, [
      { label: "设定", cta: true, onClick: () => this.submit() },
      { label: "清除", onClick: () => this.clear() },
      { label: "取消", onClick: () => this.close() }
    ]);
  }

  private async submit(): Promise<void> {
    if (this.submitted) return;
    const normalized = serializeReminderDraft({ date: this.dateValue, time: this.timeValue });
    if (!normalized) {
      this.errorEl?.setText("时间格式未识别。");
      return;
    }
    this.submitted = true;
    await this.onSubmit(normalized);
    this.close();
  }

  private async clear(): Promise<void> {
    if (this.submitted) return;
    this.submitted = true;
    await this.onSubmit(null);
    this.close();
  }
}

type ReviewChoiceKey = "execution" | "effect" | "conclusion";

export class ReviewWizardModal extends Modal {
  private submitted = false;
  private values: ReviewWizardResult = {
    execution: "",
    effect: "",
    conclusion: "",
    problem: "",
    followUp: ""
  };

  constructor(
    app: App,
    private context: ReviewWizardContext,
    private options: ReviewWizardOptions,
    private onSubmit: (value: ReviewWizardResult) => Promise<void> | void
  ) {
    super(app);
  }

  onOpen(): void {
    this.render();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    contentEl.addClass("smart-workspace-modal");
    this.modalEl.addClass("sws-review-wizard-shell");
    contentEl.addClass("sws-review-wizard-modal");
    createModalHeader(contentEl, {
      title: "决议审议",
      meta: `审议日期：${formatDate(new Date())} ${formatTime(new Date())}`,
      description: this.context.decisionName
    });

    this.renderContext(contentEl);

    const grid = contentEl.createDiv("sws-review-wizard-grid");
    this.renderChoiceGroup(grid, "execution", "执行情况", "这项决议实际上落实到了什么程度？", this.options.execution);
    this.renderChoiceGroup(grid, "effect", "效果评价", "落实之后，实际效果如何？", this.options.effect);
    this.renderChoiceGroup(grid, "conclusion", "审查结论", "本次审议后，这项决议应如何处置？", this.options.conclusion);

    const recommendation = recommendDecisionReviewConclusion(this.values.execution, this.values.effect);
    if (recommendation) {
      const hint = contentEl.createDiv("sws-review-wizard-recommendation");
      hint.createSpan({ text: "建议" });
      hint.createEl("strong", { text: recommendation });
      hint.createSpan({ text: "仅作提示，仍需手动确认结论。" });
    }

    const needsFollowUp = decisionReviewNeedsFollowUp(this.values);
    if (needsFollowUp) this.renderFollowUp(contentEl);

    const ready = this.canSubmit();
    const state = contentEl.createDiv("sws-review-wizard-state");
    state.setAttr("aria-live", "polite");
    state.setText(decisionReviewValidationMessage(this.values));

    addModalActions(contentEl, [
      { label: "确认审议", cta: true, disabled: !ready, onClick: () => void this.submit() },
      { label: "取消", onClick: () => this.close() }
    ]);
  }

  private renderContext(parent: HTMLElement): void {
    const box = parent.createDiv("sws-review-wizard-context");
    const meta = box.createDiv("sws-review-wizard-context-meta");
    [
      this.context.nature || "性质未定",
      this.context.supervision || "默认监督周期",
      this.context.decisionDate ? `形成于 ${this.context.decisionDate}` : ""
    ].filter(Boolean).forEach((item) => meta.createSpan({ text: item }));

    const previous = box.createDiv("sws-review-wizard-previous");
    previous.createSpan({ text: "上次审议", cls: "sws-review-wizard-previous-label" });
    if (!this.context.previousReview) {
      previous.createSpan({ text: "从未审议", cls: "sws-review-wizard-previous-value is-empty" });
      return;
    }

    const review = this.context.previousReview;
    previous.createSpan({
      text: [
        review.date,
        review.execution,
        review.effect,
        review.conclusion,
        this.context.daysSinceReview === null ? "" : `${this.context.daysSinceReview} 天前`
      ].filter(Boolean).join(" · "),
      cls: "sws-review-wizard-previous-value"
    });
  }

  private renderChoiceGroup(parent: HTMLElement, key: ReviewChoiceKey, label: string, desc: string, options: string[]): void {
    const section = parent.createDiv("sws-review-wizard-group");
    section.createDiv({ text: label, cls: "sws-review-wizard-group-title" });
    section.createDiv({ text: desc, cls: "sws-review-wizard-group-desc" });
    const choices = section.createDiv("sws-review-wizard-choices");
    options.forEach((option) => {
      const button = choices.createEl("button", { text: option, cls: "sws-review-wizard-choice" });
      button.type = "button";
      const active = this.values[key] === option;
      if (active) button.addClass("is-active");
      button.setAttribute("aria-pressed", active ? "true" : "false");
      button.addEventListener("click", () => {
        this.values[key] = option;
        this.render();
      });
    });
  }

  private renderFollowUp(parent: HTMLElement): void {
    const section = parent.createDiv("sws-review-wizard-followup");
    const heading = section.createDiv("sws-review-wizard-followup-head");
    heading.createDiv({ text: "异常处理", cls: "sws-review-wizard-followup-title" });
    heading.createDiv({ text: "只在出现偏差或需要改变决议时记录。", cls: "sws-review-wizard-followup-desc" });

    const problemField = section.createDiv("sws-review-wizard-field");
    problemField.createEl("label", { text: "问题" });
    const problem = problemField.createEl("textarea");
    problem.rows = 3;
    problem.placeholder = "为什么没有按预期运行？";
    problem.value = this.values.problem;
    problem.addEventListener("input", () => {
      this.values.problem = problem.value;
      this.syncSubmitState();
    });

    const followUpField = section.createDiv("sws-review-wizard-field");
    followUpField.createEl("label", { text: "后续" });
    const followUp = followUpField.createEl("textarea");
    followUp.rows = 3;
    followUp.placeholder = "下一步准备怎么处理？";
    followUp.value = this.values.followUp;
    followUp.addEventListener("input", () => {
      this.values.followUp = followUp.value;
      this.syncSubmitState();
    });
  }

  private syncSubmitState(): void {
    const button = this.contentEl.querySelector<HTMLButtonElement>(".sws-modal-actions button.mod-cta");
    if (button) button.disabled = !this.canSubmit();
    const state = this.contentEl.querySelector<HTMLElement>(".sws-review-wizard-state");
    if (state) state.setText(decisionReviewValidationMessage(this.values));
  }

  private canSubmit(): boolean {
    return decisionReviewValidationMessage(this.values) === "判断完整，可以确认审议。";
  }

  private async submit(): Promise<void> {
    if (this.submitted || !this.canSubmit()) {
      if (!this.canSubmit()) new Notice("请先完成本次审议判断。", 2200);
      return;
    }
    this.submitted = true;
    await this.onSubmit({
      ...this.values,
      problem: this.values.problem.trim(),
      followUp: this.values.followUp.trim()
    });
    this.close();
  }
}

function splitReminderValue(value: string): { date: string; time: string } {
  const normalized = normalizeReminderInput(value);
  const match = normalized ? /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})$/.exec(normalized) : null;
  if (match) return { date: match[1], time: match[2] };
  return { date: todayDateOnly(), time: "" };
}

function normalizeReminderInput(value: string): string | null {
  const raw = value.trim();
  const now = new Date();
  let year = now.getFullYear();
  let month: number;
  let day: number;
  let hour: number;
  let minute: number;

  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})$/.exec(raw);
  if (match) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
    hour = Number(match[4]);
    minute = Number(match[5]);
  } else {
    match = /^(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})$/.exec(raw);
    if (match) {
      month = Number(match[1]);
      day = Number(match[2]);
      hour = Number(match[3]);
      minute = Number(match[4]);
    } else {
      match = /^(\d{1,2}):(\d{2})$/.exec(raw);
      if (!match) return null;
      month = now.getMonth() + 1;
      day = now.getDate();
      hour = Number(match[1]);
      minute = Number(match[2]);
    }
  }

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }

  let date = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (Number.isNaN(date.getTime()) || date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  if (/^\d{1,2}:\d{2}$/.test(raw) && date.getTime() <= now.getTime()) {
    date = addDays(date, 1);
  }
  if (/^\d{1,2}-\d{1,2}\s+\d{1,2}:\d{2}$/.test(raw) && date.getTime() <= now.getTime()) {
    date.setFullYear(date.getFullYear() + 1);
  }

  return `${formatDate(date)} ${formatTime(date)}`;
}

/** 创建项目时填写基本属性。 */
export class ProjectCreateModal extends Modal {
  private value: ProjectCreateValue;
  private submitted = false;

  constructor(
    app: App,
    private options: ProjectCreateOptions,
    private onSubmit: (value: ProjectCreateValue) => Promise<void> | void,
    initial?: Partial<ProjectCreateValue>,
    private onDelete?: () => void,
    private onEditCover?: () => void
  ) {
    super(app);
    this.value = {
      name: "",
      folder: "",
      type: "未分类",
      nature: "普通项目",
      parent: "",
      startDate: "",
      dueDate: "",
      description: "",
      coverKind: "preset",
      coverIcon: "folder-kanban",
      coverPath: "",
      ...initial
    };
  }

  onOpen(): void {
    this.contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    this.contentEl.addClass("smart-workspace-modal");
    const editing = Boolean(this.value.name);
    if (editing) {
      this.modalEl.addClass("sws-project-edit-modal");
      this.renderEditForm();
      return;
    }
    this.modalEl.addClass("sws-project-create-modal");
    const header = createModalHeader(this.contentEl, { title: t('projects.create') });
    const icon = header.createEl('button', {cls:'sws-project-create-icon',attr:{type:'button','aria-label':t('projects.chooseIcon'),'data-sw063':'icon'}});
    const renderIcon = () => {
      if (icon.dataset.tone) icon.classList.remove('is-' + icon.dataset.tone);
      icon.dataset.tone = this.value.coverTone ?? 'theme';
      icon.classList.add('sws-project-cover-tone', 'is-' + icon.dataset.tone);
      icon.empty();
      setIcon(icon, this.value.coverKind === 'image' ? 'image' : this.value.coverIcon);
    };
    renderIcon();
    icon.addEventListener('click', () => new ProjectCoverEditorModal(this.app, {
      kind:this.value.coverKind, icon:this.value.coverIcon, tone:this.value.coverTone, path:this.value.coverPath
    }, cover => {
      this.value.coverChosen = true;
      this.value.coverKind = cover.kind; this.value.coverIcon = cover.icon || 'folder-kanban';
      this.value.coverTone = cover.tone; this.value.coverPath = cover.path || '';
      renderIcon();
    }).open());
    // Identity is the main input; metadata is optional and stays in the reading flow.
    const nameField = this.contentEl.createEl('label',{cls:'sws-create-name-field'});
    nameField.createSpan({text:t('projects.name')});
    const name = nameField.createEl('input',{attr:{type:'text',placeholder:t('projects.namePlaceholder'),'data-sw063':'name',required:''}});
    name.addEventListener('input',()=>{ this.value.name = name.value.trim(); });
    const properties = this.contentEl.createDiv('sws-create-properties');
    const propertyRow = (glyph:string,text:string) => {
      const row = properties.createDiv('sws-project-create-row');
      const caption = row.createSpan({cls:'sws-create-caption'});
      setIcon(caption.createSpan({attr:{'aria-hidden':'true'}}),glyph);
      caption.createSpan({text});
      return row;
    };
    const typeRow = propertyRow('tag',t('projects.typeEntry'));
    const type = typeRow.createEl('input',{attr:{type:'text','aria-label':t('projects.typeEntry'),
      'data-sw063':'type',list:'sws-project-type-options',placeholder:t('projects.uncategorized')}});
    const types = this.contentEl.createEl('datalist'); types.id = 'sws-project-type-options';
    for (const value of new Set(this.options.types)) if (value && value !== '未分类') types.createEl('option',{value});
    type.oninput = () => { this.value.type = type.value.trim() || '未分类'; };
    const dueRow = propertyRow('calendar',t('projects.dueDate'));
    const dueButton = dueRow.createEl('button',{text:t('projects.chooseDate'),attr:{type:'button','data-sw063':'choose-due'}});
    const due = dueRow.createEl('input',{attr:{type:'date','aria-label':t('projects.dueDate'),'data-sw063':'due'}});
    due.hidden = true;
    dueButton.addEventListener('click', () => {
      due.hidden = false; due.focus();
      try { due.showPicker(); } catch { /* Native inline fallback. */ }
    });
    due.addEventListener('change', () => {
      this.value.dueDate = due.value; dueButton.setText(due.value || t('projects.chooseDate')); due.hidden = true; dueButton.focus();
    });
    due.addEventListener('blur', () => { due.hidden = true; });
    const parentRow = propertyRow('folder',t('projects.parentFolder'));
    const label = parentRow.createSpan({text:this.options.rootLabel || t('projects.rootFolder'),attr:{'data-sw063':'parent-path'}});
    label.title = label.textContent || this.options.rootLabel || t('projects.rootFolder');
    const change = parentRow.createEl('button',{text:t('projects.changeFolder'),attr:{type:'button','data-sw063':'change-parent'}});
    const folder = parentRow.createEl('input',{attr:{type:'text','aria-label':t('projects.relativeFolder'),'data-sw063':'parent',list:'sws-project-folder-options',placeholder:t('projects.rootFolderPlaceholder')}});
    folder.hidden = true;
    change.addEventListener('click', () => { folder.hidden = false; folder.focus(); });
    folder.addEventListener('input', () => {
      this.value.folder = folder.value.trim();
      const path = [this.options.rootLabel || t('projects.rootFolder'),this.value.folder].filter(Boolean).join('/');
      label.setText(path); label.title = path;
    });
    folder.addEventListener('blur', () => { folder.hidden = true; });
    folder.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); change.focus(); } });
    const description = this.contentEl.createEl('textarea',{attr:{rows:'2','data-sw063':'description',
      'aria-label':t('projects.descriptionLabel'),placeholder:t('projects.descriptionPlaceholder')}});
    description.oninput = () => { this.value.description = description.value; };
    const preview = this.contentEl.createDiv({cls:'sws-create-preview',attr:{'aria-live':'polite'}});
    const updatePreview = () => {
      const { folder, name } = this.value;
      const path = [this.options.rootLabel,folder,name,name+'.md'].filter(Boolean).join('/');
      preview.setText(name ? t('projects.preview',{path}) : t('projectNotes.writeMain'));
    };
    name.addEventListener('input',updatePreview);
    folder.addEventListener('input',updatePreview);
    name.addEventListener('keydown',event=>{
      if(event.key==='Enter' && !event.isComposing){event.preventDefault();void this.submit();}
    });
    updatePreview();
    const datalist = this.contentEl.createEl('datalist'); datalist.id = 'sws-project-folder-options';
    this.options.folders.forEach(folder => datalist.createEl('option',{value:folder}));
    const footer = addModalActions(this.contentEl, [
      { label: t('create.cancel'), onClick: () => this.close() },
      { label: t('projects.createSubmit'), cta: true, onClick: () => this.submit() },
    ]);
    footer.settingEl.addClass("sws-create-footer");
    name.focus();
    // Modal.open applies its native first-control focus after onOpen returns.
    // Correct only that default; never pull focus back from another control or dialog.
    queueMicrotask(() => {
      const doc = name.ownerDocument;
      if (!name.isConnected || doc?.activeElement !== icon) return;
      const stack = doc.querySelectorAll('.modal-container');
      if (stack[stack.length - 1] === this.containerEl) name.focus({preventScroll:true});
    });
  }

  private renderEditForm(): void {
    this.contentEl.empty();
    createModalHeader(this.contentEl, { title: t('projects.edit'), description: t('projects.editHelp') });
    const body = this.contentEl.createDiv("sws-project-edit-body");

    new Setting(body).setName(t('projects.name')).addText((text) => {
      text.setValue(this.value.name).onChange((raw) => { this.value.name = raw.trim(); });
      text.inputEl.placeholder = t('projects.namePlaceholder');
    });
    new Setting(body).setName(t('projects.descriptionLabel')).setDesc(t('projects.descriptionHelp'))
      .addTextArea((area) => {
        area.inputEl.rows = 2;
        area.inputEl.classList.add("sws-project-description-input");
        area.setValue(this.value.description).setPlaceholder(t('projects.descriptionPlaceholder')).onChange((raw) => { this.value.description = raw; });
      });
    new Setting(body).setName(t('projects.dueDate')).addText((text) => {
      text.inputEl.type = "date";
      text.setValue(this.value.dueDate).onChange((raw) => { this.value.dueDate = raw; });
    });
    if (this.onEditCover) new Setting(body).setName(t('projects.cover')).setDesc(t('projects.coverHelp'))
      .addButton((button) => button.setButtonText(t('projects.editCover')).onClick(() => { this.close(); this.onEditCover?.(); }));

    const more = body.createEl("details", { cls: "sws-project-edit-more" });
    more.createEl("summary", { text: t('projects.moreSettings') });
    const advanced = more.createDiv("sws-project-edit-advanced");
    new Setting(advanced).setName(t('projects.folder')).setDesc(t('projects.folderHelp'))
      .addText((text) => text.setValue(this.value.folder).onChange((raw) => { this.value.folder = raw.trim(); }));
    new Setting(advanced).setName(t('projects.type')).addDropdown((dropdown) => {
      for (const type of this.options.types) {
        dropdown.addOption(type, type);
      }
      dropdown.setValue(this.value.type).onChange((raw) => { this.value.type = raw; });
    });
    new Setting(advanced).setName(t('projects.nature')).addDropdown((dropdown) => {
      for (const nature of this.options.natures) {
        const label = nature === "普通项目" ? t("projects.regularCategory")
          : nature === "主项目" ? t("projects.mainCategory") : nature;
        dropdown.addOption(nature, label);
      }
      dropdown.setValue(this.value.nature).onChange((raw) => { this.value.nature = raw; });
    });
    new Setting(advanced).setName(t('projects.parent')).addDropdown((dropdown) => {
      dropdown.addOption("", t('projects.noParent'));
      for (const name of this.options.projects) {
        dropdown.addOption(name, name);
      }
      dropdown.setValue(this.value.parent ?? "").onChange((raw) => { this.value.parent = raw; });
    });
    new Setting(advanced).setName(t('projects.startDate')).addText((text) => {
      text.inputEl.type = "date";
      text.setValue(this.value.startDate).onChange((raw) => { this.value.startDate = raw; });
    });
    const footer = this.contentEl.createDiv("sws-project-edit-footer");
    footer.addClass("sws-modal-footer");
    if (this.onDelete) {
      const danger = this.contentEl.createDiv("sws-modal-danger-zone");
      danger.createDiv({ text: t('projects.dangerZone'), cls: "setting-item-name" });
      danger.createEl("button", { text: t('projects.delete'), cls: "mod-warning", attr: { type: "button" } }).addEventListener("click", () => this.onDelete?.());
    }
    footer.createEl("button", { text: t('create.cancel'), attr: { type: "button" } }).addEventListener("click", () => this.close());
    footer.createEl("button", { text: t('projects.save'), cls: "mod-cta", attr: { type: "button" } }).addEventListener("click", () => void this.submit());
  }

  private async submit(): Promise<void> {
    if (this.submitted) return;
    this.contentEl.querySelectorAll(".smart-workspace-modal-error").forEach(item => item.remove());
    if (!this.value.name) {
      this.contentEl.createDiv("smart-workspace-modal-error").setText(t('projects.nameRequired'));
      return;
    }
    if (!this.value.folder && !this.options.allowRoot) {
      this.contentEl.createDiv("smart-workspace-modal-error").setText(t('projects.folderRequired'));
      return;
    }
    const dateError = validateProjectDateRange(this.value.startDate, this.value.dueDate);
    if (dateError) {
      this.contentEl.querySelectorAll(".smart-workspace-modal-error").forEach((item) => item.remove());
      this.contentEl.createDiv("smart-workspace-modal-error").setText(dateError);
      return;
    }
    this.submitted = true;
    const submit = this.contentEl.querySelector<HTMLButtonElement>('button.mod-cta');
    if (submit) submit.disabled = true;
    try {
      await this.onSubmit({ ...this.value });
      this.close();
    } catch (error) {
      this.submitted = false;
      if (submit) submit.disabled = false;
      this.contentEl.createDiv("smart-workspace-modal-error").setText(error instanceof Error ? error.message : String(error));
    }
  }
}

export const PROJECT_COVER_TONES: ReadonlyArray<{ key: NonNullable<ProjectCover["tone"]>; label: string }> = [
  { key: "slate", label: "中性灰" },
  { key: "violet", label: "紫" },
  { key: "indigo", label: "靛蓝" },
  { key: "blue", label: "蓝" },
  { key: "sky", label: "天蓝" },
  { key: "cyan", label: "青" },
  { key: "green", label: "绿" },
  { key: "mint", label: "薄荷" },
  { key: "yellow", label: "黄" },
  { key: "amber", label: "琥珀" },
  { key: "orange", label: "橙" },
  { key: "red", label: "红" },
  { key: "rose", label: "玫红" },
  { key: "pink", label: "粉" },
  { key: "brown", label: "棕" }
];

const PROJECT_COVER_IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"]);
export const DEFAULT_PROJECT_COVER_IMAGE_FOLDER = "Attachments/Smart WorkSpace";

export function projectCoverImageInFolder(path: string, folder: string): boolean {
  const normalizeCoverPath = (value: string) => value.replace(/\\/g, "/").replace(/\/+/g, "/");
  const normalizedPath = normalizeCoverPath(path);
  const normalizedFolder = normalizeCoverPath(folder.trim() || DEFAULT_PROJECT_COVER_IMAGE_FOLDER).replace(/\/+$/, "");
  return normalizedPath === normalizedFolder || normalizedPath.startsWith(`${normalizedFolder}/`);
}

export type ProjectIconCategoryKey = "common" | "work" | "documents" | "data" | "time" | "people" | "life" | "creative" | "technology" | "nature" | "status" | "layout" | "other" | "all";

export const PROJECT_ICON_CATEGORIES: ReadonlyArray<{ key: ProjectIconCategoryKey; label: string; aliases: readonly string[] }> = [
  { key: "common", label: "常用", aliases: ["常用", "推荐", "common"] },
  { key: "work", label: "项目 / 工作", aliases: ["项目", "工作", "任务", "办公", "project", "work"] },
  { key: "documents", label: "文档 / 知识", aliases: ["文档", "笔记", "知识", "学习", "科研", "document", "knowledge"] },
  { key: "data", label: "数据 / 图表", aliases: ["数据", "图表", "统计", "趋势", "data", "chart"] },
  { key: "time", label: "时间 / 日历", aliases: ["时间", "日历", "日期", "提醒", "time", "calendar"] },
  { key: "people", label: "人物 / 沟通", aliases: ["人物", "团队", "沟通", "消息", "people", "message"] },
  { key: "life", label: "健康 / 生活", aliases: ["健康", "运动", "生活", "饮食", "health", "life"] },
  { key: "creative", label: "创意 / 媒体", aliases: ["创意", "图片", "音乐", "媒体", "设计", "creative", "media"] },
  { key: "technology", label: "科技 / 工具", aliases: ["科技", "设备", "代码", "工具", "technology", "tool"] },
  { key: "nature", label: "自然 / 出行", aliases: ["自然", "天气", "旅行", "交通", "nature", "travel"] },
  { key: "status", label: "状态 / 符号", aliases: ["状态", "符号", "警告", "徽章", "status", "symbol"] },
  { key: "layout", label: "方向 / 布局", aliases: ["方向", "箭头", "布局", "对齐", "direction", "layout"] },
  { key: "other", label: "其他", aliases: ["其他", "其它", "other"] },
  { key: "all", label: "全部", aliases: ["全部", "所有", "all"] }
];

const PROJECT_COMMON_ICON_IDS = new Set([
  "activity", "award", "book-open", "brain", "briefcase-business", "calendar-days", "chart-no-axes-combined",
  "circle-check", "clock", "dumbbell", "flag", "folder-kanban", "graduation-cap", "heart-pulse", "house",
  "landmark", "lightbulb", "list-checks", "notebook-pen", "rocket", "settings", "star", "target", "trophy", "users"
]);

const PROJECT_ICON_CATEGORY_KEYWORDS: Record<Exclude<ProjectIconCategoryKey, "common" | "other" | "all">, readonly string[]> = {
  work: ["briefcase", "folder", "kanban", "clipboard", "list", "check", "target", "flag", "milestone", "rocket", "building", "factory", "package", "archive"],
  documents: ["book", "notebook", "file", "text", "library", "graduation", "school", "pen", "pencil", "brain", "lightbulb", "quote", "language", "flask", "test-tube", "microscope", "atom", "dna"],
  data: ["chart", "graph", "trending", "gauge", "activity", "database", "table", "calculator", "sigma", "percent", "binary", "analytics"],
  time: ["calendar", "clock", "timer", "alarm", "hourglass", "history", "watch", "sunrise", "sunset"],
  people: ["user", "contact", "message", "mail", "phone", "send", "share", "hand", "speech", "smile", "frown"],
  life: ["heart", "pulse", "dumbbell", "bike", "footprints", "apple", "salad", "coffee", "bed", "house", "baby", "bath", "utensils", "stethoscope", "pill", "hospital"],
  creative: ["image", "camera", "video", "music", "mic", "palette", "brush", "paint", "film", "audio", "volume", "shapes", "wand", "sparkles"],
  technology: ["monitor", "laptop", "smartphone", "tablet", "cpu", "code", "terminal", "wifi", "bluetooth", "battery", "server", "cloud", "bot", "chip", "cable", "wrench", "hammer", "tool"],
  nature: ["tree", "leaf", "flower", "sun", "moon", "cloud", "rain", "snow", "mountain", "globe", "map", "compass", "plane", "car", "ship", "tent", "train"],
  status: ["alert", "info", "help", "check", "circle-x", "plus", "minus", "star", "award", "trophy", "badge", "shield", "lock", "unlock", "eye", "bookmark"],
  layout: ["arrow", "chevron", "align", "move", "expand", "shrink", "rotate", "corner", "panel", "rows", "columns", "menu", "maximize", "minimize"]
};

function projectIconName(iconId: string): string {
  return iconId.replace(/^lucide-/, "");
}

function iconMatchesCategory(iconId: string, category: ProjectIconCategoryKey): boolean {
  const normalized = projectIconName(iconId).toLocaleLowerCase();
  if (category === "all") return true;
  if (category === "common") return PROJECT_COMMON_ICON_IDS.has(normalized);
  const semanticCategories = Object.entries(PROJECT_ICON_CATEGORY_KEYWORDS) as [keyof typeof PROJECT_ICON_CATEGORY_KEYWORDS, readonly string[]][];
  if (category === "other") return !semanticCategories.some(([, keywords]) => keywords.some((keyword) => normalized.includes(keyword)));
  return PROJECT_ICON_CATEGORY_KEYWORDS[category].some((keyword) => normalized.includes(keyword));
}

export function filterProjectIconIds(iconIds: readonly string[], category: ProjectIconCategoryKey, query: string): string[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length) {
    return iconIds.filter((iconId) => terms.every((term) => {
      if (iconId.toLocaleLowerCase().includes(term)) return true;
      return PROJECT_ICON_CATEGORIES.some((candidate) => candidate.aliases.some((alias) => alias.toLocaleLowerCase().includes(term)) && iconMatchesCategory(iconId, candidate.key));
    }));
  }
  return iconIds.filter((iconId) => iconMatchesCategory(iconId, category));
}

function preferredProjectIconCategory(iconId: string): ProjectIconCategoryKey {
  if (iconMatchesCategory(iconId, "common")) return "common";
  return (Object.keys(PROJECT_ICON_CATEGORY_KEYWORDS) as (keyof typeof PROJECT_ICON_CATEGORY_KEYWORDS)[])
    .find((category) => iconMatchesCategory(iconId, category)) ?? "other";
}

export function isProjectCoverImagePath(path: string): boolean {
  return PROJECT_COVER_IMAGE_EXTENSIONS.has(path.split(".").pop()?.toLocaleLowerCase() ?? "");
}

/** One editor owns both canonical Project cover sources; selection stays local until Save. */
export class ProjectCoverEditorModal extends Modal {
  private source: ProjectCover["kind"];
  private selectedIcon: string;
  private selectedTone: ProjectCover["tone"];
  private selectedImagePath: string;
  private query = "";
  private iconQuery = "";
  private imageQuery = "";
  private limit = 120;
  private iconCategory: ProjectIconCategoryKey;
  private iconIds: string[] | null = null;
  private panelEl: HTMLElement | null = null;
  private saveButton: HTMLButtonElement | null = null;
  private sourceButtons = new Map<ProjectCover["kind"], HTMLElement>();
  private imageFiles: TFile[] | null = null;

  constructor(app: App, initial: ProjectCover, private onSubmit: (cover: ProjectCover) => Promise<void> | void, private imageFolder = DEFAULT_PROJECT_COVER_IMAGE_FOLDER) {
    super(app);
    this.source = initial.kind;
    this.selectedIcon = initial.icon || "folder-kanban";
    this.selectedTone = initial.tone;
    this.selectedImagePath = initial.path || "";
    this.iconCategory = preferredProjectIconCategory(this.selectedIcon);
  }

  onOpen(): void {
    this.modalEl.addClass("smart-workspace-modal", "sws-project-cover-editor-modal");
    const registerEvent = (this as unknown as { registerEvent?: (eventRef: unknown) => void }).registerEvent;
    if (registerEvent && this.app.vault?.on) {
      const vaultOn = this.app.vault.on.bind(this.app.vault) as (eventName: string, callback: () => void) => unknown;
      (["create", "modify", "delete", "rename"] as const).forEach((eventName) => {
        registerEvent.call(this, vaultOn(eventName, () => { this.imageFiles = null; }));
      });
    }
    this.render();
  }

  onClose(): void {
    this.panelEl = null;
    this.saveButton = null;
    this.sourceButtons.clear();
    this.imageFiles = null;
  }

  private render(): void {
    this.contentEl.empty();
    this.contentEl.createEl("h2", { text: t('projects.cover') });
    const tabs = this.contentEl.createDiv("sws-project-cover-source-tabs");
    this.sourceButtons.clear();
    ([ ["preset", t('projects.icon')], ["image", t('projects.vaultImage')] ] as const).forEach(([source, label]) => {
      const button = tabs.createEl("button", {
        text: label,
        cls: this.source === source ? "is-active" : "",
        attr: { type: "button", "aria-pressed": String(this.source === source) }
      });
      this.sourceButtons.set(source, button);
      button.addEventListener("click", () => this.switchSource(source));
    });
    this.panelEl = this.contentEl.createDiv("sws-project-cover-panel");
    this.renderCurrentPanel();
    const footer = this.contentEl.createDiv("sws-project-cover-footer");
    footer.createEl("button", { text: t('create.cancel'), attr: { type: "button" } }).addEventListener("click", () => this.close());
    this.saveButton = footer.createEl("button", { text: t('projects.saveCover'), cls: "mod-cta", attr: { type: "button" } });
    this.saveButton.disabled = this.source === "image" && !this.selectedImagePath;
    this.saveButton.addEventListener("click", () => void this.save());
  }

  private switchSource(source: ProjectCover["kind"]): void {
    if (this.source === source || !this.panelEl) return;
    if (this.source === "image") this.imageQuery = this.query;
    else this.iconQuery = this.query;
    this.source = source;
    this.query = source === "image" ? this.imageQuery : this.iconQuery;
    this.limit = 120;
    this.sourceButtons.forEach((button, key) => {
      const active = key === source;
      button.toggleClass("is-active", active);
      button.setAttr("aria-pressed", String(active));
    });
    this.renderCurrentPanel();
    this.updateSaveState();
  }

  private renderCurrentPanel(): void {
    if (!this.panelEl) return;
    this.panelEl.empty();
    if (this.source === "image") this.renderImagePanel(this.panelEl);
    else this.renderIconPanel(this.panelEl);
  }

  private updateSaveState(): void {
    if (this.saveButton) this.saveButton.disabled = this.source === "image" && !this.selectedImagePath;
  }

  private renderIconPanel(parent: HTMLElement): void {
    const search = parent.createEl("input", { cls: "sws-project-icon-search", attr: { type: "search", placeholder: t('projects.searchIconsPlaceholder'), "aria-label": t('projects.searchIcons') } });
    search.value = this.query;
    const categories = parent.createDiv({ cls: "sws-project-icon-categories", attr: { role: "group", "aria-label": t('projects.iconCategories') } });
    PROJECT_ICON_CATEGORIES.forEach(({ key }) => {
      categories.createEl("button", {
        text: t(`projects.iconCategory.${key}`),
        cls: key === this.iconCategory ? "is-active" : "",
        attr: { type: "button", "aria-pressed": String(key === this.iconCategory) }
      }).addEventListener("click", () => {
        this.iconCategory = key;
        this.query = "";
        this.iconQuery = "";
        this.limit = 120;
        this.renderCurrentPanel();
      });
    });
    const browser = parent.createDiv("sws-project-icon-browser");
    const iconIds = this.iconIds ??= getIconIds();
    const draw = (): void => {
      browser.empty();
      const all = filterProjectIconIds(iconIds, this.iconCategory, this.query);
      browser.createDiv({
        text: this.query
          ? t("projects.iconResults", { count: all.length })
          : t("projects.iconsInCategory", {
            category: t(`projects.iconCategory.${this.iconCategory}`),
            count: all.length,
          }),
        cls: "sws-project-icon-result-count"
      });
      const grid = browser.createDiv("sws-project-icon-grid");
      const selectedId = iconIds.includes(this.selectedIcon) ? this.selectedIcon
        : iconIds.find(id => projectIconName(id) === projectIconName(this.selectedIcon));
      all.slice(0, this.limit).forEach((id) => {
        const button = grid.createEl("button", { cls: id === selectedId ? "is-active" : "", attr: { type: "button", "data-icon-id": id, title: id, "aria-label": t("projects.selectIcon", { id }), "aria-pressed": String(id === selectedId) } });
        setIcon(button, id);
        button.addEventListener("click", () => {
          if (button.getAttribute("aria-pressed") === "true") return;
          this.selectedIcon = id;
          Array.from(grid.children).forEach((raw) => {
            const item = raw as HTMLElement;
            const active = item.dataset.iconId === id;
            item.toggleClass("is-active", active);
            item.setAttr("aria-pressed", String(active));
          });
          this.updateSaveState();
        });
      });
      if (!all.length) grid.createDiv({ text: t('projects.noIcons'), cls: "smart-homepage-empty" });
      if (all.length > this.limit) browser.createEl("button", { text: t("projects.moreIcons", { count: Math.min(120, all.length - this.limit) }), cls: "sws-project-icon-more", attr: { type: "button" } })
        .addEventListener("click", () => { this.limit += 120; draw(); });
    };
    search.addEventListener("input", () => { this.query = search.value.trim(); this.iconQuery = this.query; this.limit = 120; draw(); });
    draw();
    const toneSection = parent.createDiv("sws-project-cover-tone-section");
    const heading = toneSection.createDiv("sws-project-tone-heading");
    heading.createEl("h3", { text: t('projects.tone') });
    const follow = heading.createEl("button", { cls: "sws-project-follow-accent", attr: { type: "button" } });
    const indicator = follow.createSpan({ attr: { "aria-hidden": "true" } });
    follow.createSpan({ text: t('projects.followAccent') });
    const tones = toneSection.createDiv("sws-project-cover-tone-grid");
    const chooseTone = (tone?: ProjectCover["tone"]) => {
      this.selectedTone = tone;
      follow.setAttr("aria-pressed", String(!tone));
      setIcon(indicator, tone ? "rotate-ccw" : "check");
      tones.querySelectorAll("button").forEach(item => {
        const active = item.dataset.toneKey === tone;
        item.toggleClass("is-active", active);
        item.setAttr("aria-pressed", String(active));
      });
    };
    follow.addEventListener("click", () => chooseTone());
    PROJECT_COVER_TONES.forEach(({ key }) => {
      const label = t(`projects.coverTone.${key}`);
      const button = tones.createEl("button", { cls: `sws-project-cover-tone is-${key}`, attr: { type: "button", "data-tone-key": key, "aria-label": t("projects.toneLabel", { label }), title: label } });
      button.createSpan({ cls: "sws-project-cover-tone-swatch", attr: { "aria-hidden": "true" } });
      button.createSpan({ text: label });
      button.addEventListener("click", () => chooseTone(key));
    });
    chooseTone(this.selectedTone);
  }

  private renderImagePanel(parent: HTMLElement): void {
    const search = parent.createEl("input", { cls: "sws-project-icon-search", attr: { type: "search", placeholder: t('projects.searchImagesPlaceholder'), "aria-label": t('projects.searchImages') } });
    search.value = this.query;
    const browser = parent.createDiv("sws-project-image-browser");
    const getImageFiles = (): TFile[] => this.imageFiles ??= this.app.vault.getFiles()
      .filter((file: TFile) => projectCoverImageInFolder(file.path, this.imageFolder) && isProjectCoverImagePath(file.path));
    const draw = (): void => {
      browser.empty();
      const normalized = this.query.toLocaleLowerCase();
      const all = getImageFiles().filter((file: TFile) => !normalized || file.path.toLocaleLowerCase().includes(normalized));
      const grid = browser.createDiv("sws-project-image-grid");
      all.slice(0, this.limit).forEach((file: TFile) => {
        const button = grid.createEl("button", { cls: file.path === this.selectedImagePath ? "is-active" : "", attr: { type: "button", "data-image-path": file.path, title: file.path, "aria-label": `选择库内图片 ${file.path}`, "aria-pressed": String(file.path === this.selectedImagePath) } });
        const viewport = button.createDiv("sws-project-image-viewport");
        viewport.createEl("img", { attr: { src: this.app.vault.adapter.getResourcePath(file.path), alt: "" } });
        button.createSpan({ text: file.basename, cls: "sws-project-image-name" });
        button.addEventListener("click", () => {
          const previous = this.selectedImagePath;
          this.selectedImagePath = file.path;
          Array.from(grid.children).forEach((raw) => {
            const item = raw as HTMLElement;
            const active = item.dataset.imagePath === file.path;
            item.toggleClass("is-active", active);
            item.setAttr("aria-pressed", String(active));
          });
          if (previous !== file.path) this.updateSaveState();
        });
      });
      if (!all.length) grid.createDiv({ text: t('projects.noImages'), cls: "smart-homepage-empty" });
      if (all.length > this.limit) browser.createEl("button", { text: t('projects.moreImages'), cls: "sws-project-icon-more", attr: { type: "button" } })
        .addEventListener("click", () => { this.limit += 120; draw(); });
    };
    search.addEventListener("input", () => { this.query = search.value.trim(); this.imageQuery = this.query; this.limit = 120; draw(); });
    draw();
  }

  private async save(): Promise<void> {
    if (this.source === "image" && !this.selectedImagePath) return;
    if (this.saveButton?.disabled) return;
    if (this.saveButton) this.saveButton.disabled = true;
    try {
      await this.onSubmit(this.source === "image"
        ? { kind: "image", path: this.selectedImagePath }
        : projectIconCover(this.selectedIcon, this.selectedTone));
      this.close();
    } catch (error) {
      new Notice(`项目图标未保存：${error instanceof Error ? error.message : String(error)}`);
      if (this.saveButton) this.saveButton.disabled = false;
    }
  }
}

export class HealthCheckModal extends Modal {
  private findings: HealthFinding[];

  constructor(app: App, findings: HealthFinding[], private onRepairProjectIds?: () => void, private onSyncHistoricalCompletions?: () => void) {
    super(app);
    this.findings = findings;
  }

  onOpen(): void {
    this.modalEl.addClass("smart-workspace-modal", "smart-health-check-modal");
    this.contentEl.empty();
    this.contentEl.createEl("h2", { text: "Smart WorkSpace 健康检查" });
    const summary = this.contentEl.createDiv("smart-health-check-summary");
    const errors = this.findings.filter((item) => item.severity === "错误").length;
    const warnings = this.findings.filter((item) => item.severity === "警告").length;
    summary.setText(`错误 ${errors} 项，警告 ${warnings} 项`);
    const list = this.contentEl.createDiv("smart-health-check-list");
    this.findings.forEach((finding) => {
      const row = list.createDiv(`smart-health-check-row is-${severityClass(finding.severity)}`);
      row.createSpan({ cls: "smart-health-check-severity", text: finding.severity });
      const detail = row.createDiv("smart-health-check-detail");
      detail.createDiv({ cls: "smart-health-check-message", text: finding.message });
      const paths = finding.relatedPaths?.length ? finding.relatedPaths : finding.path ? [finding.path] : [];
      paths.forEach((path) => detail.createEl("code", { text: path }));
    });
    const actions: ModalActionSpec[] = [];
    if (this.onRepairProjectIds && this.findings.some((finding) => finding.code === "duplicate-project-id")) {
      actions.push({ label: "修复重复项目ID", warning: true, onClick: () => { this.close(); this.onRepairProjectIds?.(); } });
    }
    if (this.onSyncHistoricalCompletions && this.findings.some((finding) => finding.code === "historical-project-completion")) {
      actions.push({ label: "同步历史结项事实", onClick: () => { this.close(); this.onSyncHistoricalCompletions?.(); } });
    }
    actions.push({ label: "关闭", cta: true, onClick: () => this.close() });
    addModalActions(this.contentEl, actions);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

function severityClass(value: HealthFinding["severity"]): string {
  if (value === "错误") return "error";
  if (value === "警告") return "warning";
  return "ok";
}
