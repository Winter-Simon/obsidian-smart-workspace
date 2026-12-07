import { App, Modal, Setting, SuggestModal, TFile } from "obsidian";
import type { AchievementConditionType, AchievementDefinition, AchievementFacts } from "../feedback/achievements/types";
import { createAchievementId } from "../feedback/achievements/markdown";
import { vaultAchievementImages } from "../data/achievement-image";
import { canEditAchievementCondition } from "../feedback/achievements/permissions";
import { resolveProjectSource } from "../data/project-identity";
import { honorAchievementDateError } from "../feedback/achievements/honor";
import { formatDate } from "../utils/date";
import type { ProjectAchievementGroup } from "../feedback/achievements/grouping";
import type { ProjectAchievementDisplayOverride } from "../feedback/achievements/markdown";
import { addModalActions } from "../ui/primitives";

export class AchievementImageModal extends SuggestModal<TFile> {
  constructor(app: App, private select: (path: string) => void) { super(app); this.setPlaceholder("选择 Vault 内的成就图片"); }
  getSuggestions(query: string): TFile[] {
    const needle = query.trim().toLocaleLowerCase();
    return vaultAchievementImages(this.app).filter((file) => !needle || file.path.toLocaleLowerCase().includes(needle));
  }
  renderSuggestion(file: TFile, el: HTMLElement): void {
    el.createDiv({ text: file.basename });
    el.createEl("small", { text: file.path });
  }
  onChooseSuggestion(file: TFile): void { this.select(file.path); }
}

export class AchievementImagePreviewModal extends Modal {
  constructor(
    app: App,
    private imageSrc: string,
    private caption: string,
    private trigger: HTMLElement
  ) { super(app); }

  onOpen(): void {
    this.modalEl.addClass("smart-workspace-modal", "sws-achievement-image-preview");
    this.contentEl.empty();
    this.contentEl.createEl("h2", { text: "成就图片" });
    const figure = this.contentEl.createEl("figure", { cls: "sws-achievement-image-preview-figure" });
    const stage = figure.createDiv("sws-achievement-image-preview-stage");
    const image = stage.createEl("img", { cls: "sws-achievement-image-preview-image", attr: { src: this.imageSrc, alt: this.caption } });
    const error = stage.createDiv({ text: "图片暂时无法显示。", cls: "sws-achievement-image-preview-error" });
    error.hidden = true;
    image.addEventListener("error", () => { image.hidden = true; error.hidden = false; }, { once: true });
    figure.createEl("figcaption", { text: this.caption });
    const actions = this.contentEl.createDiv("sws-achievement-image-preview-actions");
    actions.createEl("button", { text: "关闭", attr: { type: "button" } }).addEventListener("click", () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
    window.setTimeout(() => { if (this.trigger.isConnected) this.trigger.focus(); }, 0);
  }
}

/** Edits presentation only; project identity and unlock facts are intentionally absent. */
export class ProjectAchievementDisplayModal extends Modal {
  private title: string;
  private description: string;
  private imagePath: string;
  private busy = false;

  constructor(
    app: App,
    private group: ProjectAchievementGroup,
    private onSubmit: (value: ProjectAchievementDisplayOverride) => Promise<void>
  ) {
    super(app);
    this.title = group.projectName;
    this.description = group.projectDescription;
    this.imagePath = group.imagePath;
  }

  onOpen(): void { this.render(); }

  private render(): void {
    this.contentEl.empty();
    this.modalEl.addClass("smart-workspace-modal", "sws-achievement-editor");
    this.contentEl.createEl("h2", { text: "编辑项目成就展示" });
    this.contentEl.createDiv({ text: "只修改成就墙展示；项目 ID、结项日期和已解锁事实保持不变。", cls: "smart-homepage-muted" });
    new Setting(this.contentEl).setName("展示名称").addText((input) => input.setValue(this.title).onChange((value) => this.title = value));
    new Setting(this.contentEl).setName("说明").addTextArea((input) => { input.inputEl.rows = 3; input.setValue(this.description).onChange((value) => this.description = value); });
    const image = new Setting(this.contentEl).setName("图片").setDesc(this.imagePath || "尚未选择 Vault 内图片");
    image.addButton((button) => button.setButtonText(this.imagePath ? "更换" : "选择图片").onClick(() => {
      new AchievementImageModal(this.app, (path) => { this.imagePath = path; this.render(); }).open();
    }));
    if (this.imagePath) image.addButton((button) => button.setButtonText("移除").onClick(() => { this.imagePath = ""; this.render(); }));
    addModalActions(this.contentEl, [
      { label: "取消", onClick: () => this.close() },
      { label: "保存展示", cta: true, onClick: () => this.submit() }
    ]);
  }

  private async submit(): Promise<void> {
    if (this.busy || !this.title.trim()) return;
    this.busy = true;
    try {
      await this.onSubmit({ title: this.title.trim(), description: this.description.trim(), imagePath: this.imagePath });
      this.close();
    } finally { this.busy = false; }
  }
}

export class AchievementEditorModal extends Modal {
  private kind: AchievementDefinition["kind"];
  private title: string;
  private description: string;
  private type: AchievementConditionType;
  private target: number;
  private sourceId: string;
  private sourcePath: string;
  private importance: AchievementDefinition["importance"];
  private imagePath: string;
  private achievedAt: string;
  private honorSourcePath: string;
  private error = "";
  private busy = false;

  constructor(
    app: App,
    private facts: AchievementFacts,
    private existing: AchievementDefinition | null,
    private onSubmit: (definition: AchievementDefinition) => Promise<void>,
    private existingUnlocked = false
  ) {
    super(app);
    this.kind = existing?.kind ?? "tracked";
    this.title = existing?.title ?? "";
    this.description = existing?.description ?? "";
    this.type = existing?.condition?.type ?? "guard-days";
    this.target = existing?.condition?.target ?? 30;
    this.sourceId = existing?.condition?.sourceId ?? "";
    this.sourcePath = existing?.condition?.sourcePath ?? "";
    this.importance = existing?.importance ?? "minor";
    this.imagePath = existing?.imagePath ?? "";
    this.achievedAt = existing?.achievedAt ?? formatDate(new Date());
    this.honorSourcePath = existing?.sourcePath ?? "";
  }

  onOpen(): void { this.render(); }

  private render(): void {
    this.contentEl.empty();
    this.modalEl.addClass("smart-workspace-modal", "sws-achievement-editor");
    this.contentEl.createEl("h2", { text: this.existing ? "修改成就" : "新建成就" });
    new Setting(this.contentEl).setName("类型").setDesc(this.kind === "honor" ? "登记已经真实发生的成果" : "由系统事实持续追踪目标").addDropdown((dropdown) => {
      dropdown.addOptions({ tracked: "追踪目标", honor: "记录荣誉" }).setValue(this.kind).onChange((value) => {
        if (this.existing) return;
        this.kind = value as AchievementDefinition["kind"];
        this.error = "";
        this.render();
      });
      dropdown.setDisabled(Boolean(this.existing));
    });
    new Setting(this.contentEl).setName("名称").addText((input) => input.setValue(this.title).onChange((value) => this.title = value));
    new Setting(this.contentEl).setName("说明").addTextArea((input) => { input.inputEl.rows = 3; input.setValue(this.description).onChange((value) => this.description = value); });
    if (this.kind === "honor") this.renderHonorFields();
    else this.renderTrackedFields();
    new Setting(this.contentEl).setName("级别").addDropdown((dropdown) => dropdown.addOptions({ minor: "普通", major: "重要", landmark: "重大" }).setValue(this.importance).onChange((value) => this.importance = value as AchievementDefinition["importance"]));
    this.renderImageField();
    if (this.kind === "tracked") {
      const preview = this.contentEl.createDiv("sws-achievement-preview");
      const current = this.currentValue();
      preview.setText(`当前进度：${current} / ${this.target}${current >= this.target ? " · 保存后将立即达成" : ""}`);
    } else {
      this.contentEl.createDiv({ text: "荣誉保存后即作为已发生事实写入年表，不参与自动进度或解锁庆祝。", cls: "smart-homepage-muted" });
    }
    if (this.error) this.contentEl.createDiv({ text: this.error, cls: "sws-achievement-editor-error" });
    addModalActions(this.contentEl, [
      { label: "取消", onClick: () => this.close() },
      { label: "保存", cta: true, onClick: () => this.submit() }
    ]);
  }

  private renderTrackedFields(): void {
    if (this.type.startsWith("finance-")) {
      new Setting(this.contentEl).setName("条件").setDesc("该旧版条件已退役；定义与既有达成记录仅作历史保留。");
      return;
    }
    const conditionLocked = Boolean(this.existing) && !canEditAchievementCondition(this.existing, this.existingUnlocked);
    if (conditionLocked) this.contentEl.createDiv({ text: "达成后条件锁定；仍可修改名称、说明、图片和级别。", cls: "smart-homepage-muted" });
    new Setting(this.contentEl).setName("条件").addDropdown((dropdown) => {
      dropdown
      .addOptions({
        "guard-days": "Streak 达到", "habit-streak": "指定习惯连续达到",
        "project-complete": "指定项目结项", "record-count": "累计实录达到", "closure-count": "累计收卷达到"
      })
      .setValue(this.type).onChange((value) => {
        if (conditionLocked) return;
        this.type = value as AchievementConditionType;
        this.sourceId = ""; this.sourcePath = "";
        if (this.type === "project-complete") this.target = 1;
        this.render();
      });
      dropdown.setDisabled(conditionLocked);
    });
    if (this.type === "habit-streak") this.renderHabitSource();
    if (this.type === "project-complete") this.renderProjectSource();
    if (this.type !== "project-complete") new Setting(this.contentEl).setName("目标").addText((input) => {
      input.inputEl.type = "number"; input.inputEl.min = "1"; input.setValue(String(this.target)).onChange((value) => {
        if (!conditionLocked) this.target = Math.max(1, Number(value) || 1);
      });
      input.setDisabled(conditionLocked);
    });
  }

  private renderHonorFields(): void {
    new Setting(this.contentEl).setName("达成日期").setDesc("可填写过去日期，不得晚于今天").addText((input) => {
      input.inputEl.type = "date";
      input.inputEl.max = formatDate(new Date());
      input.setValue(this.achievedAt).onChange((value) => this.achievedAt = value);
    });
    new Setting(this.contentEl).setName("来源（可选）").setDesc("可填写 Vault 内相关 Markdown 路径").addText((input) => {
      input.setPlaceholder("例如：项目/毕业设计.md").setValue(this.honorSourcePath).onChange((value) => this.honorSourcePath = value.trim());
    });
  }

  private renderImageField(): void {
    const image = new Setting(this.contentEl).setName("图片").setDesc(this.imagePath || "尚未选择 Vault 内图片");
    image.addButton((button) => button.setButtonText(this.imagePath ? "更换" : "选择图片").onClick(() => {
      new AchievementImageModal(this.app, (path) => { this.imagePath = path; this.render(); }).open();
    }));
    if (this.imagePath) image.addButton((button) => button.setButtonText("移除").onClick(() => { this.imagePath = ""; this.render(); }));
  }

  private renderHabitSource(): void {
    const habits = this.facts.habits;
    if (!this.sourceId && habits[0]) this.sourceId = habits[0].id;
    new Setting(this.contentEl).setName("习惯").addDropdown((dropdown) => {
      for (const habit of habits) {
        dropdown.addOption(habit.id, habit.name);
      }
      const locked = Boolean(this.existing) && !canEditAchievementCondition(this.existing, this.existingUnlocked);
      dropdown.setValue(this.sourceId).onChange((value) => { if (!locked) this.sourceId = value; });
      dropdown.setDisabled(locked);
    });
  }

  private renderProjectSource(): void {
    const projects = this.facts.projects;
    if (!this.sourceId && projects[0]) { this.sourceId = projects[0].id; this.sourcePath = projects[0].path; }
    const selected = resolveProjectSource(projects, this.sourceId, this.sourcePath);
    new Setting(this.contentEl).setName("项目").addDropdown((dropdown) => {
      for (const project of projects) {
        dropdown.addOption(project.runtimeKey ?? project.id, `${project.name} · ${project.path.split("/").slice(0, -1).join("/") || "根目录"}`);
      }
      const locked = Boolean(this.existing) && !canEditAchievementCondition(this.existing, this.existingUnlocked);
      dropdown.setValue(selected?.runtimeKey ?? selected?.id ?? "").onChange((value) => {
        if (locked) return;
        const project = projects.find((item) => (item.runtimeKey ?? item.id) === value);
        this.sourceId = project?.id ?? "";
        this.sourcePath = project?.path ?? "";
      });
      dropdown.setDisabled(locked);
    });
  }

  private currentValue(): number {
    if (this.type === "guard-days") return Math.max(this.facts.guardCurrent, this.facts.guardBest);
    if (this.type === "record-count") return this.facts.records;
    if (this.type === "closure-count") return this.facts.closures;
    if (this.type === "finance-reconcile-streak") return this.facts.finance.reconcileBest;
    if (this.type === "finance-positive-months") return this.facts.finance.positiveMonthCount;
    if (this.type === "finance-emergency-fund") return this.facts.finance.currentMonth.emergencyFundProgress ?? 0;
    if (this.type === "habit-streak") return this.facts.habits.find((item) => item.id === this.sourceId)?.current ?? 0;
    const project = resolveProjectSource(this.facts.projects, this.sourceId, this.sourcePath);
    return this.type === "project-complete" ? (project?.completed ? 1 : 0) : project?.progress ?? 0;
  }

  private async submit(): Promise<void> {
    if (this.busy) return;
    if (!this.title.trim()) { this.error = "请填写名称。"; this.render(); return; }
    if (this.kind === "honor") {
      const dateError = honorAchievementDateError(this.achievedAt, formatDate(new Date()));
      if (dateError) { this.error = dateError; this.render(); return; }
    } else if ((this.type === "habit-streak" || this.type.startsWith("project-")) && !this.sourceId) {
      this.error = "请选择追踪来源。"; this.render(); return;
    }
    this.busy = true;
    try {
      const common = {
        id: this.existing?.id ?? createAchievementId(), title: this.title.trim(), description: this.description.trim(),
        category: "custom" as const, importance: this.importance, builtIn: false, imagePath: this.imagePath,
        archived: this.existing?.archived ?? false
      };
      const definition: AchievementDefinition = this.kind === "honor"
        ? { ...common, kind: "honor", achievedAt: this.achievedAt, sourcePath: this.honorSourcePath }
        : { ...common, kind: "tracked", condition: this.existingUnlocked && this.existing?.kind === "tracked" && this.existing.condition
          ? this.existing.condition
          : { type: this.type, target: this.type === "project-complete" ? 1 : this.target, sourceId: this.sourceId, sourcePath: this.sourcePath } };
      await this.onSubmit(definition);
      this.close();
    } finally { this.busy = false; }
  }
}
