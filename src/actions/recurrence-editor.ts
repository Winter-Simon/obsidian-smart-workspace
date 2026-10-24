import { normalizeRecurrenceDraft, recurrenceSummary, type RecurrenceRule } from "../data/recurrence";

/** Shared draft editor. The source owner decides how/when to persist the revision. */
export class RecurrenceEditor {
  private draft: RecurrenceRule;
  private preview: HTMLElement;
  constructor(parent: HTMLElement, initial: RecurrenceRule, private effectiveDate: string, allowCarryover = false) {
    this.draft = { ...initial, weekdays: [...initial.weekdays] };
    const root = parent.createDiv("sws-recurrence-editor");
    const sentence = root.createDiv("sws-recurrence-sentence");
    const kind = sentence.createEl("select", { attr: { "aria-label": "重复方式" } });
    for (const [value, text] of [["daily", "每天"], ["interval-days", "每隔 N 天"], ["weekly", "每 N 周的指定星期"], ["workdays", "工作日"]]) kind.createEl("option", { value, text });
    kind.value = initial.kind;
    const interval = sentence.createEl("input", { type: "number", value: String(initial.interval), attr: { min: "1", max: "3660", step: "1", "aria-label": "重复间隔" } });
    const unit = sentence.createSpan();
    const days = root.createDiv("sws-recurrence-weekdays");
    ["一", "二", "三", "四", "五", "六", "日"].forEach((label, index) => {
      const day = index + 1;
      const button = days.createEl("button", { text: label, attr: { type: "button", "aria-label": `星期${label}`, "aria-pressed": String(this.draft.weekdays.includes(day)) } });
      button.addEventListener("click", () => {
        this.draft.weekdays = this.draft.weekdays.includes(day) ? this.draft.weekdays.filter((item) => item !== day) : [...this.draft.weekdays, day].sort();
        button.setAttr("aria-pressed", String(this.draft.weekdays.includes(day))); this.updatePreview();
      });
    });
    const range = root.createDiv("sws-definition-fields");
    const dateInput = (label: string, value: string, change: (value: string) => void) => {
      const field = range.createEl("label"); field.createSpan({ text: label });
      const input = field.createEl("input", { type: "date", value });
      input.addEventListener("change", () => { change(input.value); this.updatePreview(); });
    };
    dateInput("开始", initial.activeFrom || initial.anchorDate, (value) => { this.draft.activeFrom = value; this.draft.anchorDate = value || this.effectiveDate; });
    dateInput("结束（可空）", initial.activeUntil || "", (value) => { this.draft.activeUntil = value || undefined; });
    if (allowCarryover) {
      const advanced = root.createEl("details"); advanced.createEl("summary", { text: "高级设置" });
      const label = advanced.createEl("label", { cls: "sws-recurrence-carryover" });
      const checkbox = label.createEl("input", { type: "checkbox" }); checkbox.checked = Boolean(initial.carryover);
      label.createSpan({ text: "未完成则结转（每次执行独立保留）" });
      checkbox.addEventListener("change", () => { this.draft.carryover = checkbox.checked; });
    }
    this.preview = root.createDiv("smart-homepage-modal-hint");
    const sync = () => {
      interval.hidden = !["interval-days", "weekly"].includes(this.draft.kind);
      unit.hidden = interval.hidden; unit.setText(this.draft.kind === "weekly" ? "周" : "天");
      days.hidden = this.draft.kind !== "weekly";
      this.updatePreview();
    };
    kind.addEventListener("change", () => { this.draft.kind = kind.value as RecurrenceRule["kind"]; sync(); });
    interval.addEventListener("input", () => { this.draft.interval = Number(interval.value); this.updatePreview(); });
    sync();
  }
  value(): RecurrenceRule { return normalizeRecurrenceDraft(this.draft, this.effectiveDate); }
  private updatePreview(): void {
    try { this.preview.setText(recurrenceSummary(this.value())); }
    catch (error) { this.preview.setText(error instanceof Error ? error.message : String(error)); }
  }
}
