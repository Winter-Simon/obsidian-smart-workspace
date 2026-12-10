import { uiDate } from "../i18n/language";
import { t } from "../i18n/messages";
import { Modal } from "obsidian";
import type { App } from "obsidian";
import { parseDateOnly, todayDateOnly } from "../utils/date";
import { createButton, createToolbar } from "../ui/primitives";

export class CalendarPeriodModal extends Modal {
  private year: number;
  private yearInput?: HTMLInputElement;
  private yearLabel?: HTMLElement;
  private monthGrid?: HTMLElement;

  constructor(app: App, private readonly anchor: string, private readonly onSelect: (year: number, month: number) => Promise<void>) {
    super(app);
    this.year = parseDateOnly(anchor)?.year ?? new Date().getFullYear();
  }

  onOpen(): void { this.modalEl.addClass("sws-calendar-period-modal"); this.render(); }

  private render(): void {
    this.contentEl.empty();
    this.contentEl.createEl("h2", { text: t("calendar.jumpMonth") });
    const controls = createToolbar(this.contentEl, { label: t("calendar.yearNavigation"), className: "sws-calendar-period-year-controls" });
    createButton(controls, { text: "‹", label: t("calendar.previousYear"), onClick: () => this.changeYear(-1) });
    const yearField = controls.createEl("label", { cls: "sws-calendar-period-year-field" });
    yearField.createSpan({ text: t("calendar.year") });
    const yearInput = this.yearInput = yearField.createEl("input", {
      attr: { type: "number", min: "100", max: "9999", step: "1", required: "", "aria-label": t("calendar.year") }
    });
    yearInput.value = String(this.year);
    yearInput.addEventListener("input", () => {
      if (!yearInput.validity.valid || !Number.isInteger(yearInput.valueAsNumber)) return;
      this.year = yearInput.valueAsNumber;
      this.renderMonths();
    });
    yearInput.addEventListener("change", () => {
      if (!yearInput.validity.valid || !Number.isInteger(yearInput.valueAsNumber)) yearInput.value = String(this.year);
    });
    yearInput.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      if (!yearInput.reportValidity()) return;
      (this.monthGrid?.querySelector<HTMLButtonElement>("button.is-selected") ?? this.monthGrid?.querySelector<HTMLButtonElement>("button"))?.focus();
    });
    createButton(controls, { text: "›", label: t("calendar.nextYear"), onClick: () => this.changeYear(1) });
    this.yearLabel = this.contentEl.createDiv({ cls: "sws-calendar-period-year-label", attr: { "aria-live": "polite" } });
    this.monthGrid = this.contentEl.createDiv("sws-calendar-period-month-grid");
    this.renderMonths();
    const today = parseDateOnly(todayDateOnly())!;
    createButton(this.contentEl, { text: t("calendar.returnToMonth"), onClick: () => this.select(today.month, today.year) });
    yearInput.focus();
    yearInput.select();
  }

  private changeYear(delta: number): void {
    this.year = Math.max(100, Math.min(9999, this.year + delta));
    if (this.yearInput) this.yearInput.value = String(this.year);
    this.renderMonths();
  }

  private renderMonths(): void {
    const months = this.monthGrid;
    if (!months) return;
    months.empty();
    this.yearLabel?.setText(uiDate(new Date(this.year, 0, 1), { year: "numeric" }));
    const selected = parseDateOnly(this.anchor);
    const today = parseDateOnly(todayDateOnly())!;
    Array.from({ length: 12 }, (_, index) => index + 1).forEach((month) => {
      const active = selected?.year === this.year && selected.month === month;
      const current = today.year === this.year && today.month === month;
      const date = new Date(this.year, month - 1, 1);
      createButton(months, { text: uiDate(date, { month: "long" }), label: uiDate(date, { year: "numeric", month: "long" }), pressed: active, className: `${active ? "is-selected" : ""}${current ? " is-current" : ""}`, onClick: () => this.select(month) });
    });
  }

  private async select(month: number, year?: number): Promise<void> {
    if (year === undefined && this.yearInput && !this.yearInput.reportValidity()) return;
    await this.onSelect(year ?? this.year, month);
    this.close();
  }
}
