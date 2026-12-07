import { handleAsyncAction } from "../ui/async-action";
import { App, Modal } from "obsidian";
export class ProjectCloseModal extends Modal {
  constructor(app: App, private projectName: string, private submit: () => Promise<void>) { super(app); }
  onOpen(): void {
    this.contentEl.empty(); this.modalEl.addClass("sws-modal-surface"); this.contentEl.addClass("smart-workspace-modal", "sws-definition-editor");
    this.contentEl.createEl("h2", { text: "确认项目结项" });
    const body = this.contentEl.createDiv("sws-definition-body");
    body.createEl("p", { text: `“${this.projectName}”确认结项后，将保留项目正文、待办、指标数据与历史。` });
    const error = body.createDiv("smart-workspace-modal-error");
    const footer = this.contentEl.createDiv("sws-definition-footer");
    footer.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    const confirm = footer.createEl("button", { text: "确认结项", cls: "mod-cta" });
    confirm.addEventListener("click", handleAsyncAction(async () => {
      if (confirm.disabled) return; confirm.disabled = true;
      try { await this.submit(); this.close(); }
      catch (reason) { error.setText(reason instanceof Error ? reason.message : String(reason)); confirm.disabled = false; }
    }));
  }
}
