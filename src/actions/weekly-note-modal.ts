import { handleAsyncAction } from "../ui/async-action";
import { Modal, Notice } from "obsidian";
import type { App } from "obsidian";
import { WEEKLY_NOTE_MAX_LENGTH, normalizeWeeklyNote } from "../data/weekly-focus";

export class WeeklyNoteModal extends Modal {
  constructor(app: App, private readonly initialValue: string, private readonly onSave: (value: string) => Promise<void>) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("sws-weekly-note-modal");
    this.contentEl.empty();
    this.contentEl.createEl("h2", { text: "本周一句话" });
    this.contentEl.createDiv({ text: "给自己一个方向。", cls: "smart-homepage-muted" });
    const input = this.contentEl.createEl("textarea", {
      cls: "sws-weekly-note-input",
      attr: { rows: "3", maxlength: String(WEEKLY_NOTE_MAX_LENGTH), placeholder: "稳住节奏，在关键的事情上取得看得见的进展。" }
    });
    input.value = this.initialValue;
    const footer = this.contentEl.createDiv("sws-weekly-note-footer");
    footer.createEl("button", { text: "取消", attr: { type: "button" } }).addEventListener("click", () => this.close());
    const save = footer.createEl("button", { text: "保存", cls: "mod-cta", attr: { type: "button" } });
    save.addEventListener("click", handleAsyncAction(async () => {
      if (save.disabled) return;
      save.disabled = true;
      try {
        await this.onSave(normalizeWeeklyNote(input.value));
        this.close();
      } catch (error) {
        save.disabled = false;
        new Notice(error instanceof Error ? error.message : "保存本周方向失败。");
      }
    }));
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
}
