import { Modal, setIcon } from "obsidian";
import { createButton, createStatusBadge } from "../ui/primitives";
import type { FocusSource } from "../focus/types";
import { focusSourcePresentation } from "../focus/presentation";
import { settlementPersistenceFeedback, type NativeCheckpointSettlement } from "../focus/desktop-checkpoint";

export interface RoundCheckpointView {
  kind?: "round" | "ended";
  round: number;
  subject: string;
  context: string;
  source?: FocusSource;
  seconds: number;
  today: number;
  week: number;
  mainline: number | null;
  breakMinutes: number;
  autoBreak: boolean;
  loading?: boolean;
  todayRounds?: number;
  note?: string;
  journalPending?: boolean;
  metricReceipt?: string;
  todoCanComplete?: boolean;
  fontDisplay?: string;
  fontCjk?: string;
  fontLatin?: string;
}
/** One detached completion surface for both a committed round and final settlement. */
export class FocusCheckpointModal extends Modal {
  private totalsEl: HTMLElement | null = null;
  private milestoneEl: HTMLElement | null = null;
  private metricReceiptEl: HTMLElement | null = null;
  setMetricReceipt(text: string): void {
    this.view.metricReceipt = text;
    if (this.metricReceiptEl) { this.metricReceiptEl.setText(text); this.metricReceiptEl.hidden = !text; }
  }
  private breakButton: HTMLButtonElement | null = null;
  private phaseKind: string | null = null;
  private totalsFailed = false;
  get isFinal(): boolean { return this.view.kind === "ended"; }
  setFinal(view: RoundCheckpointView): void {
    this.view = { ...view, kind: "ended" };
    this.breakButton = null;
    this.onOpen();
  }
  updateTotals(today: number, week: number, mainline: number | null, todayRounds?: number): void {
    Object.assign(this.view, { today, week, mainline, todayRounds, loading: false });
    this.totalsFailed = false;
    this.renderTotals();
  }
  totalsUnavailable(): void { this.totalsFailed = true; this.renderTotals(); }
  syncPhase(kind: string | null): void {
    this.phaseKind = kind;
    if (!this.breakButton) return;
    this.breakButton.disabled = kind === "focus" || (!kind && this.view.autoBreak);
    this.breakButton.setText(kind === "focus" ? "下一轮已开始" : kind ? `休息中 ${this.view.breakMinutes} min` : this.view.autoBreak ? "休息已结束" : `开始休息 ${this.view.breakMinutes} min`);
  }
  private renderTotals(): void {
    if (!this.totalsEl) return;
    this.totalsEl.empty();
    this.milestoneEl?.empty();
    if (this.totalsFailed) { this.totalsEl.setText("累计暂不可用，本次记录已保存。"); return; }
    if (this.view.loading) { this.totalsEl.setText("正在读取今日与本周累计…"); return; }
    const facts: Array<[string, number]> = [["今日累计", this.view.today], ["本周累计", this.view.week]];
    if (this.view.mainline !== null) facts.push(["主线今日", this.view.mainline]);
    for (const [label, seconds] of facts) {
      const fact = this.totalsEl.createDiv();
      fact.createSpan({ text: label });
      fact.createEl("strong", { text: duration(seconds) });
    }
    if (this.milestoneEl && this.view.todayRounds) createStatusBadge(this.milestoneEl, { text: `今日 ${this.view.todayRounds} 轮`, tone: "muted" });
  }
  constructor(app: Modal["app"], private view: RoundCheckpointView,
    private choose: (action: "break" | "continue" | "end", note: string, settlement?: NativeCheckpointSettlement) => Promise<void>,
    private onClosed: () => void,
    private settle?: (settlement: NativeCheckpointSettlement) => Promise<void>) { super(app); }
  onOpen(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass("smart-workspace-modal", "sws-focus-checkpoint");
    if (this.view.fontDisplay) root.style.setProperty("--sws-focus-font-display", this.view.fontDisplay);
    if (this.view.fontCjk) root.style.setProperty("--sws-focus-font-cjk", this.view.fontCjk);
    if (this.view.fontLatin) root.style.setProperty("--sws-focus-font-latin", this.view.fontLatin);
    root.dataset.completionKind = this.isFinal ? "ended" : "round";
    const hero = root.createDiv("sws-focus-completion-hero");
    setIcon(hero.createDiv("sws-focus-completion-glyph"), "circle-check");
    hero.createEl("h2", { text: this.isFinal ? "本次专注已保存" : `第 ${this.view.round} 轮完成` });
    hero.createDiv({ text: this.isFinal ? "本次总有效专注" : "本轮有效专注", cls: "sws-focus-duration-label" });
    hero.createDiv({ text: duration(this.view.seconds), cls: "sws-focus-checkpoint-duration" });
    const track = hero.createDiv({ cls: "sws-focus-completion-track", attr: { role: "progressbar", "aria-label": "已保存专注", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "100" } });
    track.createSpan();
    root.createEl("strong", { text: this.view.subject, cls: "sws-focus-completion-subject" });
    const source = root.createDiv("sws-focus-source-identity");
    setIcon(source.createSpan({ attr: { "aria-hidden": "true" } }), this.view.source ? focusSourcePresentation(this.view.source).icon : "timer");
    source.createSpan({ text: this.view.context });
    const persistence = root.createDiv({ text: this.isFinal ? (this.view.journalPending ? "专注记录已保存 · 实录同步待重试" : "已记入今日专注 · 实录已同步") : "本轮已记入今日专注 · 会话结束后同步实录", cls: "sws-focus-persistence-copy", attr: { role: "status" } });
    this.metricReceiptEl = root.createDiv({ text: this.view.metricReceipt ?? "", cls: "sws-focus-metric-receipt" });
    this.metricReceiptEl.hidden = !this.isFinal || !this.view.metricReceipt;
    this.milestoneEl = root.createDiv("sws-focus-milestones");
    this.totalsEl = root.createDiv("sws-focus-checkpoint-totals");
    this.renderTotals();
    if (this.isFinal) {
      const output = root.createDiv("sws-focus-settlement-output");
      output.createSpan({ text: `完成 ${this.view.round} 轮`, cls: "smart-homepage-muted" });
      output.createDiv({ text: this.view.note || "这一段投入已留下记录。", cls: "sws-focus-output-summary" });
      const closure = root.createDiv("sws-focus-closure");
      closure.createDiv({ text: this.view.source?.projectId ? "可选填写 · 下一步保存后会进入关联项目待办" : "可选填写 · 未关联项目时，下一步只随本次 Focus 记录保存", cls: "sws-focus-output-help" });
      const done = closure.createEl("label", { text: "本次做到（可选）", cls: "sws-focus-settlement-field" });
      const doneInput = done.createEl("textarea", { attr: { rows: "2", maxlength: "500", placeholder: "这次实际完成了什么？" } });
      bindAutoGrow(doneInput);
      const next = closure.createEl("label", { text: "下一步（可选）", cls: "sws-focus-settlement-field" });
      const nextInput = next.createEl("textarea", { attr: { rows: "2", maxlength: "500", placeholder: "下一次从哪里继续？" } });
      bindAutoGrow(nextInput);
      let completeTodo: HTMLInputElement | null = null;
      if (this.view.todoCanComplete) {
        const label = closure.createEl("label", { cls: "sws-focus-settlement-todo" });
        completeTodo = label.createEl("input", { type: "checkbox" });
        label.createSpan({ text: "当前待办已完成" });
      }
      const actions = closure.createDiv("smart-homepage-settings-modal-actions");
      createButton(actions, { text: this.settle ? "保存并完成" : "完成", className: "mod-cta", onClick: () => {
        if (!this.settle) { this.close(); return; }
        const value: NativeCheckpointSettlement = { done: doneInput.value, nextStep: nextInput.value, completeTodo: Boolean(completeTodo?.checked) };
        void this.settle(value).then(() => {
          persistence.setText(settlementPersistenceFeedback(this.view.source, value));
          this.close();
        }).catch((reason) => {
          const message = reason instanceof Error ? reason.message : "保存失败，请重试。";
          root.createDiv({ text: message, cls: "sws-focus-settlement-error", attr: { role: "status" } });
        });
      } });
      return;
    }
    const label = root.createEl("label", { text: "本轮产出（可选）", cls: "sws-focus-output-label" });
    const note = label.createEl("textarea", { attr: { rows: "2", maxlength: "500", placeholder: "这一轮留下了什么？下一步停在哪里？" } });
    bindAutoGrow(note);
    root.createDiv({ text: "随本次专注保存，结束后进入现有实录。", cls: "sws-focus-output-help" });
    const error = root.createDiv({ attr: { role: "status" } });
    const actions = root.createDiv("smart-homepage-settings-modal-actions");
    let busy = false;
    const submit = async (action: "break" | "continue" | "end") => {
      if (busy) return;
      busy = true;
      actions.querySelectorAll("button").forEach(button => button.disabled = true);
      try { await this.choose(action, note.value); if (!this.isFinal) this.close(); }
      catch (reason) {
        error.setText(reason instanceof Error ? reason.message : "操作失败，请重试。");
        busy = false;
        actions.querySelectorAll("button").forEach(button => button.disabled = false);
        this.syncPhase(this.phaseKind);
      }
    };
    createButton(actions, { text: "结束", className: "sws-focus-end-quiet", onClick: () => submit("end") });
    createButton(actions, { text: "继续专注", onClick: () => submit("continue") });
    this.breakButton = createButton(actions, { text: `${this.view.autoBreak ? "休息中" : "开始休息"} ${this.view.breakMinutes} min`, className: "mod-cta", onClick: () => submit("break") });
    if (this.view.autoBreak) root.createDiv({ text: "已按方案自动开始休息。", cls: "smart-homepage-muted" });
  }
  onClose(): void { this.contentEl.empty(); this.onClosed(); }
}

/** Fallback only: classic target reached is a decision, not a completion. */
export class FocusTargetReachedModal extends Modal {
  constructor(
    app: Modal["app"],
    private subject: string,
    private context: string,
    private overtime: string,
    private onContinue: () => void,
    private onEnd: () => void
  ) { super(app); }
  onOpen(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass("smart-workspace-modal", "sws-focus-target-reached");
    setIcon(root.createDiv("sws-focus-target-glyph"), "timer");
    root.createEl("h2", { text: "目标已到 · 仍在计时" });
    root.createEl("strong", { text: this.subject, cls: "sws-focus-target-subject" });
    root.createDiv({ text: this.context, cls: "smart-homepage-muted" });
    if (this.overtime) root.createDiv({ text: this.overtime, cls: "sws-focus-target-overtime" });
    const actions = root.createDiv("smart-homepage-settings-modal-actions");
    createButton(actions, { text: "继续计时", onClick: () => { this.onContinue(); this.close(); } });
    createButton(actions, { text: "结束并整理", className: "mod-cta", onClick: () => { this.onEnd(); this.close(); } });
  }
  onClose(): void { this.contentEl.empty(); }
}
function bindAutoGrow(textarea: HTMLTextAreaElement): void {
  const grow = () => {
    textarea.style.height = "auto";
    const max = 132;
    const scroll = Number(textarea.scrollHeight) || 44;
    textarea.style.height = `${Math.min(max, Math.max(44, scroll))}px`;
    textarea.style.overflowY = scroll > max ? "auto" : "hidden";
  };
  textarea.addEventListener("input", grow);
  grow();
}

function duration(seconds: number): string {
  const value = Math.max(0, Math.floor(seconds));
  return `${Math.floor(value / 60)} min${value % 60 ? ` ${value % 60} s` : ""}`;
}
