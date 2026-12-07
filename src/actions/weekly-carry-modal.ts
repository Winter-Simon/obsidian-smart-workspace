import { handleAsyncAction } from "../ui/async-action";
import { Modal } from "obsidian";
import type { App } from "obsidian";
import type { ProjectItem } from "../data/projects";
import type { WeeklyFocusEntry } from "../data/weekly-focus";

export interface WeeklyCarryItem { entry: WeeklyFocusEntry; project?: ProjectItem; }

export class WeeklyCarryModal extends Modal {
  constructor(
    app: App,
    private readonly items: WeeklyCarryItem[],
    private readonly onCarry: (item: WeeklyCarryItem) => void,
    private readonly onDrop: (item: WeeklyCarryItem) => Promise<void>
  ) { super(app); }

  onOpen(): void {
    this.modalEl.addClass("sws-weekly-carry-modal");
    this.contentEl.empty();
    this.contentEl.createEl("h2", { text: "处理上周未收束" });
    const list = this.contentEl.createDiv("sws-weekly-carry-list");
    this.items.forEach((item) => {
      const row = list.createDiv("sws-weekly-carry-row");
      const copy = row.createDiv("sws-weekly-carry-copy");
      copy.createEl("strong", { text: item.project?.name ?? "项目已不存在" });
      copy.createSpan({ text: item.entry.outcome, cls: "smart-homepage-muted" });
      const actions = row.createDiv("sws-weekly-carry-actions");
      const carry = actions.createEl("button", { text: "延续到本周", attr: { type: "button" } });
      carry.disabled = !item.project;
      carry.addEventListener("click", () => { this.close(); this.onCarry(item); });
      actions.createEl("button", { text: "结束", attr: { type: "button" } }).addEventListener("click", handleAsyncAction(async () => {
        await this.onDrop(item);
        row.remove();
        if (!list.childElementCount) this.close();
      }));
    });
  }
}
