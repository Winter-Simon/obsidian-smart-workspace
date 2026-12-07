import { propertyText } from "../utils/property-text";
import { App, Modal, Setting } from "obsidian";
import { diaryPropertyCommitPatch, normalizeDiaryTime, shiftDiaryTimeByMinutes, tokenizeDiaryListInput } from "../data/diary-capture";
import type { DiaryPropertyPatchValue, DiaryRelayPropertyKey } from "../data/diary-capture";
import { addModalActions } from "../ui/primitives";

export class DiaryRelayModal extends Modal {
  private inputs = new Map<keyof DiaryPropertyPatchValue, HTMLInputElement>();
  private errorEl: HTMLElement | null = null;
  private composing = false;
  private busy = false;

  constructor(
    app: App,
    private frontmatter: Record<string, unknown>,
    private suggestions: Partial<Record<DiaryRelayPropertyKey, string[]>>,
    private onCommit: (value: DiaryPropertyPatchValue) => Promise<Record<string, unknown>>
  ) {
    super(app);
  }

  onOpen(): void {
    this.contentEl.empty();
    this.inputs.clear();
    this.modalEl.addClass("sws-modal-surface");
    this.contentEl.addClass("smart-workspace-modal", "sws-diary-property-modal");
    this.contentEl.createEl("h2", { text: "今日属性" });
    const fields: Array<[keyof DiaryPropertyPatchValue, string, string]> = [
      ["sleepTime", "睡觉时间", "例如 02:30 或 230"],
      ["wakeTime", "起床时间", "例如 08:30 或 830"],
      ["keywords", "关键词", "阅读 工作 复盘"],
      ["people", "人物", "syk 父亲 导师"]
    ];
    fields.forEach(([key, label, placeholder], index) => {
      new Setting(this.contentEl).setName(label).addText((text) => {
        const input = text.inputEl;
        input.setAttr("aria-label", label);
        input.placeholder = placeholder;
        input.value = this.initialValue(key);
        input.dataset.smartDiaryProperty = key;
        this.inputs.set(key, input);
        input.addEventListener("compositionstart", () => { this.composing = true; });
        input.addEventListener("compositionend", () => { this.composing = false; });
        input.addEventListener("keydown", (event) => this.onKeydown(event, key, index, fields.length));
        if (key === "keywords" || key === "people") this.attachSuggestions(input, label === "关键词" ? "关键词" : "人物");
      });
    });
    this.errorEl = this.contentEl.createDiv("sws-diary-relay-error");
    addModalActions(this.contentEl, [
      { label: "保存", cta: true, onClick: () => this.submit() },
      { label: "取消", onClick: () => this.close() }
    ]);
    window.setTimeout(() => this.focusInitial(), 0);
  }

  private initialValue(key: keyof DiaryPropertyPatchValue): string {
    if (key === "sleepTime") return normalizeDiaryTime(propertyText(this.frontmatter["睡觉时间"] ?? ""));
    if (key === "wakeTime") return normalizeDiaryTime(propertyText(this.frontmatter["起床时间"] ?? ""));
    const source = key === "keywords" ? this.frontmatter["关键词"] : this.frontmatter["人物"];
    return Array.isArray(source) ? source.map(propertyText).join(" ") : propertyText(source ?? "").trim();
  }

  private attachSuggestions(input: HTMLInputElement, key: "关键词" | "人物"): void {
    const values = this.suggestions[key] ?? [];
    if (!values.length) return;
    const id = `sws-diary-${key}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const list = this.contentEl.createEl("datalist", { attr: { id } });
    values.slice(0, 80).forEach((value) => list.createEl("option", { value }));
    input.setAttr("list", id);
  }

  private onKeydown(event: KeyboardEvent, key: keyof DiaryPropertyPatchValue, index: number, total: number): void {
    if (event.isComposing || this.composing || event.key === 'Process') return;
    if (event.key === "Escape") {
      event.preventDefault();
      this.close();
      return;
    }
    if ((key === "sleepTime" || key === "wakeTime") && event.key.toLowerCase() === "n" && !this.inputs.get(key)?.value.trim()) {
      event.preventDefault();
      const input = this.inputs.get(key);
      if (input) input.value = new Date().toTimeString().slice(0, 5);
      return;
    }
    if ((key === "sleepTime" || key === "wakeTime") && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      const input = this.inputs.get(key);
      const shifted = shiftDiaryTimeByMinutes(input?.value ?? "", event.key === "ArrowUp" ? 5 : -5);
      if (input && shifted) input.value = shifted;
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (index < total - 1) {
        this.inputs.get(["sleepTime", "wakeTime", "keywords", "people"][index + 1] as keyof DiaryPropertyPatchValue)?.focus();
      } else {
        void this.submit();
      }
    }
  }

  private focusInitial(): void {
    const sleep = this.inputs.get("sleepTime");
    const wake = this.inputs.get("wakeTime");
    const target = !normalizeDiaryTime(sleep?.value ?? "") ? sleep : !normalizeDiaryTime(wake?.value ?? "") ? wake : this.inputs.get("keywords");
    target?.focus();
    target?.select();
  }

  private async submit(): Promise<void> {
    if (this.busy) return;
    const value = this.value();
    const preview: Record<string, unknown> = {};
    const error = diaryPropertyCommitPatch(preview, value);
    if (error) {
      this.errorEl?.setText(error);
      return;
    }
    this.busy = true;
    try {
      this.frontmatter = await this.onCommit(value);
      this.close();
    } catch (error) {
      this.errorEl?.setText(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy = false;
    }
  }

  private value(): DiaryPropertyPatchValue {
    return {
      sleepTime: this.inputs.get("sleepTime")?.value ?? "",
      wakeTime: this.inputs.get("wakeTime")?.value ?? "",
      keywords: tokenizeDiaryListInput(this.inputs.get("keywords")?.value ?? "").join(" "),
      people: tokenizeDiaryListInput(this.inputs.get("people")?.value ?? "").join(" ")
    };
  }
}
