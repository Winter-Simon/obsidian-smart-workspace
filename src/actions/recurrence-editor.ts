import { uiDate } from "../i18n/language";
import { t } from "../i18n/messages";
import { normalizeRecurrenceDraft, recurrenceSummary, type RecurrenceRule } from "../data/recurrence";
import { openSharedDatePicker, type SharedDatePickerHandle } from "../render/shared-date-picker";
import { createButton } from "../ui/primitives";
import { Menu, setIcon } from "obsidian";

/** Shared draft editor. The source owner decides how/when to persist the revision. */
export class RecurrenceEditor {
  private draft: RecurrenceRule;
  private preview: HTMLElement;
  private picker: SharedDatePickerHandle | null = null;
  constructor(parent: HTMLElement, initial: RecurrenceRule, private effectiveDate: string, allowCarryover = false, private sharedDates = false) {
    this.draft = { ...initial, weekdays: [...initial.weekdays] };
    const root = parent.createDiv("sws-recurrence-editor");
    const sentence = root.createDiv("sws-recurrence-sentence");
    if(sharedDates) sentence.createSpan({text:t("recurrence.heading"),cls:"sws-hb-row-label"});
    const kind = sentence.createEl("select", { attr: { "aria-label": t("recurrence.mode") } });
    const choices: [RecurrenceRule["kind"], string][] = [["daily", t("recurrence.daily")], ["interval-days", t("recurrence.intervalDays")], ["weekly", t("recurrence.selectedDays")], ["workdays", t("recurrence.workdays")]];
    for (const [value, text] of choices) kind.createEl("option", { value, text: sharedDates ? text : value === "interval-days" ? t("recurrence.everyNDays") : value === "weekly" ? t("recurrence.everyNWeeks") : text });
    kind.value = initial.kind;
    let kindButton: HTMLButtonElement | undefined;
    if (sharedDates) {
      kind.hidden = true;
      kindButton = createButton(sentence,{text:"",label:t("recurrence.schedule"),className:"sws-hb-kind-control",onClick:()=>{
        const menu=new Menu();
        for(const [value,text] of choices) menu.addItem(item=>item.setTitle(text).setChecked(value===this.draft.kind).onClick(()=>{this.draft.kind=value;kind.value=value;sync();}));
        const bounds=kindButton!.getBoundingClientRect();menu.showAtPosition({x:bounds.left,y:bounds.bottom+4});
      }});
      kindButton.setAttribute("aria-haspopup","menu");
    }
    const interval = sentence.createEl("input", { type: "number", value: String(initial.interval), attr: { min: "1", max: "3660", step: "1", "aria-label": t("recurrence.intervalLabel") } });
    const unit = sentence.createSpan();
    const days = root.createDiv("sws-recurrence-weekdays");
    for (let index = 0; index < 7; index++) {
      const date = new Date(Date.UTC(2024, 0, 1 + index));
      const label = uiDate(date, { weekday: "short", timeZone: "UTC" });
      const day = index + 1;
      const button = days.createEl("button", { text: label, attr: { type: "button", "aria-label": uiDate(date, { weekday: "long", timeZone: "UTC" }), "aria-pressed": String(this.draft.weekdays.includes(day)) } });
      button.addEventListener("click", () => {
        this.draft.weekdays = this.draft.weekdays.includes(day) ? this.draft.weekdays.filter((item) => item !== day) : [...this.draft.weekdays, day].sort();
        button.setAttr("aria-pressed", String(this.draft.weekdays.includes(day))); this.updatePreview();
      });
    }
    const range = root.createDiv("sws-definition-fields");
    if(sharedDates) range.addClass("sws-hb-date-range");
    const dateInput = (isStart: boolean, value: string, change: (value: string) => void) => {
      const label = t(isStart ? "recurrence.startShort" : sharedDates ? "recurrence.endShort" : "recurrence.optionalEndDate");
      const field = range.createEl("label"); field.createSpan({ text: label });
      if (sharedDates) {
        let selected = value;
        const button = createButton(field, {text: selected || t("planner.selectDate"), label, className: "sws-hb-date-control", onClick: () => {
          this.picker?.dispose();
          this.picker = openSharedDatePicker({anchor: button,currentDate:selected || null,onConfirm: date => {
            if (!date && isStart) return;
            selected = date || ""; paint(); change(selected); this.updatePreview();
          }});
        }});
        const paint = () => {
          button.empty();
          const glyph = button.createSpan(); setIcon(glyph, "calendar-days");
          button.createSpan({text:selected || t("recurrence.noEnd")});
          button.setAttribute("aria-label", t("recurrence.dateLabel", { label, date: selected || t("recurrence.noEnd") }));
        };
        paint();
        return;
      }
      const input = field.createEl("input", { type: "date", value });
      input.addEventListener("change", () => { change(input.value); this.updatePreview(); });
    };
    dateInput(true, initial.activeFrom || initial.anchorDate, (value) => { this.draft.activeFrom = value; this.draft.anchorDate = value || this.effectiveDate; });
    dateInput(false, initial.activeUntil || "", (value) => { this.draft.activeUntil = value || undefined; });
    if (allowCarryover) {
      const advanced = root.createEl("details"); advanced.createEl("summary", { text: t("focus.advanced") });
      const label = advanced.createEl("label", { cls: "sws-recurrence-carryover" });
      const checkbox = label.createEl("input", { type: "checkbox" }); checkbox.checked = Boolean(initial.carryover);
      label.createSpan({ text: t("recurrence.carryOver") });
      checkbox.addEventListener("change", () => { this.draft.carryover = checkbox.checked; });
    }
    this.preview = root.createDiv("smart-homepage-modal-hint");
    const sync = () => {
      if(kindButton){kindButton.empty();const icon=kindButton.createSpan();setIcon(icon,"repeat");const text=choices.find(([value])=>value===this.draft.kind)?.[1]??t("recurrence.daily");kindButton.createSpan({text});const arrow=kindButton.createSpan();setIcon(arrow,"chevron-down");kindButton.title=t("recurrence.scheduleLabel", { schedule: text });kindButton.setAttribute("aria-label",kindButton.title); }
      interval.hidden = !["interval-days", "weekly"].includes(this.draft.kind);
      unit.hidden = interval.hidden; unit.setText(t(this.draft.kind === "weekly" ? (this.draft.interval === 1 ? "recurrence.week" : "recurrence.weeks") : (this.draft.interval === 1 ? "recurrence.day" : "recurrence.days")));
      days.hidden = this.draft.kind !== "weekly";
      this.updatePreview();
    };
    kind.addEventListener("change", () => { this.draft.kind = kind.value as RecurrenceRule["kind"]; sync(); });
    interval.addEventListener("input", () => { this.draft.interval = Number(interval.value); this.updatePreview(); });
    sync();
  }
  dispose(): void { this.picker?.dispose(); this.picker = null; }
  value(): RecurrenceRule { return normalizeRecurrenceDraft(this.draft, this.effectiveDate); }
  private updatePreview(): void {
    try {
      const summary = recurrenceSummary(this.value());
      this.preview.setText(summary);
      this.preview.hidden = this.sharedDates;
    } catch (error) {
      this.preview.hidden = false;
      this.preview.setText(error instanceof Error ? error.message : String(error));
    }
  }
}
