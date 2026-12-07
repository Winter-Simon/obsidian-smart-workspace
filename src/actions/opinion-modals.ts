import { App, Modal, Notice, Setting } from "obsidian";
import type { OpinionCreateValue, OpinionItem } from "../data/opinions";

export class OpinionCreateModal extends Modal {
  private titleValue = "";
  private bodyValue = "";
  private cycleValue = 7;
  private cycleSelection = "7";
  private customCycleValue = "7";
  private customCycleSetting: Setting | null = null;
  private busy = false;

  constructor(app: App, private readonly onSubmit: (value: OpinionCreateValue) => Promise<void> | void) { super(app); }

  onOpen(): void {
    this.contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    this.contentEl.addClass("smart-workspace-modal", "sws-opinion-modal");
    this.contentEl.createEl("h2", { text: "新建意见" });
    new Setting(this.contentEl).setName("标题").addText((text) => {
      text.setPlaceholder("意见标题").onChange((value) => { this.titleValue = value; });
      text.inputEl.focus();
    });
    new Setting(this.contentEl).setName("内容").addTextArea((area) => {
      area.setPlaceholder("简要说明意见、依据或希望审议的问题").onChange((value) => { this.bodyValue = value; });
      area.inputEl.rows = 4;
    });
    new Setting(this.contentEl).setName("审议周期").addDropdown((dropdown) => {
      dropdown.addOptions({ "3": "3 天", "7": "7 天", "14": "14 天", "30": "30 天", custom: "自定义" }).setValue(this.cycleSelection).onChange((value) => {
        this.cycleSelection = value;
        if (value !== "custom") this.cycleValue = Number(value);
        this.customCycleSetting?.settingEl.toggle(value === "custom");
      });
    });
    this.customCycleSetting = new Setting(this.contentEl).setName("自定义天数").setDesc("请输入 1–365 的整数。").addText((text) => {
      text.setValue(this.customCycleValue).setPlaceholder("例如 21").onChange((value) => { this.customCycleValue = value; });
    });
    this.customCycleSetting.settingEl.toggle(false);
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText("创建").setCta().onClick(() => void this.submit()))
      .addButton((button) => button.setButtonText("取消").onClick(() => this.close()));
  }

  private async submit(): Promise<void> {
    if (this.busy) return;
    if (!this.titleValue.trim()) { new Notice("意见标题不能为空。", 3000); return; }
    if (this.cycleSelection === "custom") {
      const parsed = Math.trunc(Number(this.customCycleValue));
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 365) {
        new Notice("自定义审议周期须为 1–365 天的整数。", 4000);
        return;
      }
      this.cycleValue = parsed;
    }
    this.busy = true;
    try { await this.onSubmit({ title: this.titleValue.trim(), body: this.bodyValue.trim(), cycleDays: this.cycleValue }); this.close(); }
    catch (error) { this.busy = false; new Notice(error instanceof Error ? error.message : String(error), 5000); }
  }
}

export class OpinionReviewModal extends Modal {
  private note = "";
  private busy = false;
  constructor(app: App, private readonly opinion: OpinionItem, private readonly onSubmit: (note: string) => Promise<void> | void) { super(app); }
  onOpen(): void {
    this.contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    this.contentEl.addClass("smart-workspace-modal", "sws-opinion-modal");
    this.contentEl.createEl("h2", { text: "审议意见" });
    this.contentEl.createDiv({ text: this.opinion.title, cls: "smart-homepage-modal-hint" });
    new Setting(this.contentEl).setName("审议记录").addTextArea((area) => {
      area.setPlaceholder("可选：记录本次审议结论").onChange((value) => { this.note = value; });
      area.inputEl.rows = 3;
    });
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText("完成审议").setCta().onClick(() => void this.submit()))
      .addButton((button) => button.setButtonText("取消").onClick(() => this.close()));
  }
  private async submit(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try { await this.onSubmit(this.note.trim()); this.close(); }
    catch (error) { this.busy = false; new Notice(error instanceof Error ? error.message : String(error), 5000); }
  }
}
