import { App, Modal, Setting, TFile } from "obsidian";
import { addModalActions } from "../ui/primitives";

export class ThoughtTitleModal extends Modal {
  private value = "";
  private busy = false;

  constructor(app: App, private onSubmit: (title: string) => Promise<void> | void) {
    super(app);
  }

  onOpen(): void {
    this.contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    this.contentEl.addClass("smart-workspace-modal", "sws-thought-title-modal");
    this.contentEl.createEl("h2", { text: "新建思论" });
    new Setting(this.contentEl).setName("题目").addText((text) => {
      text.setPlaceholder("题目，Enter 创建...");
      text.onChange((value) => { this.value = value; });
      text.inputEl.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          void this.submit();
        }
      });
      window.setTimeout(() => text.inputEl.focus(), 0);
    });
    addModalActions(this.contentEl, [
      { label: "创建", cta: true, onClick: () => this.submit() },
      { label: "取消", onClick: () => this.close() }
    ]);
  }

  private async submit(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.onSubmit(this.value);
      this.close();
    } finally {
      this.busy = false;
    }
  }
}

export interface ThoughtDraftChoice {
  title: string;
  file: TFile;
}

export class ThoughtDraftPickerModal extends Modal {
  private selectedIndex = 0;
  private rows: HTMLElement[] = [];

  constructor(
    app: App,
    private drafts: ThoughtDraftChoice[],
    private onOpenDraft: (draft: ThoughtDraftChoice) => Promise<void> | void,
    private onCreateDraft: () => void
  ) {
    super(app);
    this.selectedIndex = Math.max(0, drafts.findIndex((draft) => draft.file.stat.mtime === Math.max(...drafts.map((item) => item.file.stat.mtime))));
  }

  onOpen(): void {
    this.contentEl.empty();
    this.modalEl.addClass("sws-modal-surface");
    this.contentEl.addClass("smart-workspace-modal", "sws-thought-draft-picker");
    this.contentEl.createEl("h2", { text: "今日思论" });
    const list = this.contentEl.createDiv("sws-thought-draft-list");
    this.rows = this.drafts.map((draft, index) => {
      const row = list.createEl("button", { cls: "sws-thought-draft-row", attr: { type: "button" } });
      row.createSpan({ text: draft.title, cls: "sws-thought-draft-title" });
      row.createSpan({ text: formatDraftMtime(draft.file.stat.mtime), cls: "sws-thought-draft-time" });
      row.addEventListener("click", () => { this.selectedIndex = index; void this.openSelected(); });
      return row;
    });
    const actions = this.contentEl.createDiv("sws-thought-draft-actions");
    actions.createEl("button", { text: "+ 新建思论", cls: "mod-cta" }).addEventListener("click", () => {
      this.close();
      this.onCreateDraft();
    });
    actions.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    this.contentEl.addEventListener("keydown", this.handleKeydown);
    this.renderSelection();
    window.setTimeout(() => this.rows[this.selectedIndex]?.focus(), 0);
  }

  onClose(): void {
    this.contentEl.removeEventListener("keydown", this.handleKeydown);
  }

  private handleKeydown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      this.close();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      this.selectedIndex = (this.selectedIndex + delta + this.drafts.length) % this.drafts.length;
      this.renderSelection();
      this.rows[this.selectedIndex]?.focus();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      void this.openSelected();
      return;
    }
    if (event.key.toLowerCase() === "n") {
      event.preventDefault();
      this.close();
      this.onCreateDraft();
    }
  };

  private renderSelection(): void {
    this.rows.forEach((row, index) => {
      row.toggleClass("is-selected", index === this.selectedIndex);
      row.setAttr("aria-selected", String(index === this.selectedIndex));
    });
  }

  private async openSelected(): Promise<void> {
    const draft = this.drafts[this.selectedIndex];
    if (!draft) return;
    await this.onOpenDraft(draft);
    this.close();
  }
}

function formatDraftMtime(value: number): string {
  const date = new Date(value);
  return `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}
