import { Modal, Notice, setIcon } from "obsidian";
import type { App } from "obsidian";
import type { ProjectItem } from "../data/projects";
import { projectNextAction } from "../data/project-detail";
import { addModalActions, createModalHeader, createModalNotice } from "../ui/primitives";

export type WeeklyFocusModalMode = "add" | "edit" | "carry";

export interface WeeklyFocusModalOptions {
  mode: WeeklyFocusModalMode;
  projects: ProjectItem[];
  selected?: ProjectItem;
  excludedProjectIds?: ReadonlySet<string>;
  initialOutcome?: string;
  activeCount: number;
  onConfirm: (project: ProjectItem, outcome: string) => Promise<void>;
}

/** Compact vertical form shared by Week and Project weekly-focus actions. */
export class WeeklyFocusModal extends Modal {
  private query = "";
  private outcome: string;
  private selected: ProjectItem | null;
  private submitting = false;
  private listEl: HTMLElement | null = null;
  private outcomeInput: HTMLTextAreaElement | null = null;

  constructor(app: App, private readonly options: WeeklyFocusModalOptions) {
    super(app);
    this.selected = options.selected ?? null;
    this.outcome = options.initialOutcome ?? "";
  }

  onOpen(): void {
    this.modalEl.addClass("smart-workspace-modal", "sws-weekly-focus-modal");
    this.render();
  }

  private render(): void {
    this.contentEl.empty();
    this.listEl = null;
    createModalHeader(this.contentEl, {
      title: this.options.mode === "carry" ? "延续到本周" : this.options.mode === "edit" ? "编辑本周成果" : "列入本周",
      description: "选择要推进的项目，并写下一句周末可以判断是否兑现的成果。"
    });
    const body = this.contentEl.createDiv("sws-weekly-focus-modal-body");
    const projectField = body.createDiv("sws-weekly-focus-field");
    projectField.createEl("label", { text: this.options.mode === "add" ? "选择项目" : "项目" });
    if (this.options.mode === "add" && !this.selected) {
      const search = projectField.createEl("input", { cls: "sws-weekly-focus-search", attr: { type: "search", placeholder: "搜索进行中的项目…", "aria-label": "搜索进行中的项目" } });
      search.addEventListener("input", () => { this.query = search.value; this.renderCandidates(); });
      this.listEl = projectField.createDiv("sws-weekly-focus-project-picker");
      this.renderCandidates();
      search.win.requestAnimationFrame(() => search.focus());
    } else if (this.selected) this.renderSelectedProject(projectField, this.selected, this.options.mode === "add");
    if (this.options.activeCount >= 4 && this.options.mode === "add") {
      createModalNotice(body, "本周已达到 4 个推进项目；仍可继续列入，但建议先收束已有承诺。", "warning");
    }
    const outcomeField = body.createDiv("sws-weekly-focus-field");
    outcomeField.createEl("label", { text: "本周成果", attr: { for: "sws-weekly-focus-outcome" } });
    outcomeField.createDiv({ text: "用一句话说明，到周末什么结果算兑现。", cls: "smart-homepage-muted" });
    const outcome = outcomeField.createEl("textarea", { cls: "sws-weekly-focus-outcome-input", attr: { id: "sws-weekly-focus-outcome", rows: "3", placeholder: "例如：完成第一章框架并可供审阅" } });
    outcome.value = this.outcome;
    outcome.addEventListener("input", () => { this.outcome = outcome.value; });
    outcome.addEventListener("keydown", (event) => { if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); void this.submit(); } });
    this.outcomeInput = outcome;
    const footer = addModalActions(this.contentEl, [
      { label: "取消", onClick: () => this.close() },
      { label: this.options.mode === "carry" ? "延续" : this.options.mode === "edit" ? "保存成果" : "列入本周", cta: true, onClick: () => this.submit() }
    ]);
    footer.settingEl.addClass("sws-weekly-focus-modal-footer");
    if (this.options.mode !== "add" || this.selected) outcome.win.requestAnimationFrame(() => { outcome.focus(); outcome.setSelectionRange(outcome.value.length, outcome.value.length); });
  }

  private renderCandidates(): void {
    const list = this.listEl;
    if (!list) return;
    list.empty();
    const query = this.query.trim().toLocaleLowerCase();
    const candidates = this.options.projects.filter((project) => {
      if (project.lifecycleState !== "running") return false;
      if (this.options.excludedProjectIds?.has(project.stableId)) return false;
      const next = projectNextAction(project.projectTodos);
      return !query || `${project.name} ${project.description} ${next ?? ""}`.toLocaleLowerCase().includes(query);
    });
    if (!candidates.length) { list.createDiv({ text: "没有可列入的进行中项目。", cls: "smart-homepage-muted" }); return; }
    candidates.forEach((project) => {
      const button = list.createEl("button", { cls: `sws-weekly-focus-project-option${this.selected?.stableId === project.stableId ? " is-selected" : ""}`, attr: { type: "button", "aria-pressed": String(this.selected?.stableId === project.stableId) } });
      const icon = button.createSpan("sws-weekly-focus-project-icon");
      setIcon(icon, project.cover.icon || "folder-kanban");
      const copy = button.createSpan("sws-weekly-focus-project-copy");
      copy.createEl("strong", { text: project.name, cls: "sws-weekly-focus-project-title" });
      const context = projectNextAction(project.projectTodos) ?? project.description.trim();
      if (context) copy.createSpan({ text: context, cls: "smart-homepage-muted sws-weekly-focus-project-context" });
      button.addEventListener("click", () => { this.selected = project; this.render(); });
    });
  }

  private renderSelectedProject(parent: HTMLElement, project: ProjectItem, allowChange = false): void {
    const selected = parent.createDiv("sws-weekly-focus-selected-project");
    const icon = selected.createSpan("sws-weekly-focus-project-icon");
    setIcon(icon, project.cover.icon || "folder-kanban");
    selected.createEl("strong", { text: project.name, cls: "sws-weekly-focus-project-title" });
    if (allowChange) selected.createEl("button", { text: "更换", cls: "sws-weekly-focus-change-project", attr: { type: "button" } }).addEventListener("click", () => { this.selected = null; this.render(); });
  }

  private async submit(): Promise<void> {
    const project = this.selected;
    const outcome = this.outcome.trim();
    if (!project) { new Notice("请选择一个项目。"); return; }
    if (!outcome) { new Notice("请填写本周成果。"); this.outcomeInput?.focus(); return; }
    if (this.submitting) return;
    this.submitting = true;
    try { await this.options.onConfirm(project, outcome); this.close(); }
    catch (error) { this.submitting = false; console.error("[Smart WorkSpace] Weekly Focus action failed", error); new Notice(error instanceof Error ? error.message : "保存本周承诺失败。"); }
  }
}
