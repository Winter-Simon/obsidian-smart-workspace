import { Modal, setIcon } from "obsidian";
import { createButton, createStatusBadge } from "../ui/primitives";
import type { FocusSource } from "../focus/types";
import { focusSourcePresentation } from "../focus/presentation";
import type { NativeCheckpointSettlement } from "../focus/desktop-checkpoint";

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
  nextStepSessionOnly?: boolean;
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
    const facts: Array<[string, number | string]> = this.isFinal
      ? [["今日专注总时长", this.totalsFailed || this.view.loading ? "—" : duration(this.view.today)]]
      : this.totalsFailed
        ? [["累计", "暂不可用"]]
        : this.view.loading
          ? [["累计", "读取中"]]
          : [["今日累计", duration(this.view.today)], ["本周累计", duration(this.view.week)]];
    if (!this.isFinal && !this.totalsFailed && !this.view.loading && this.view.mainline !== null)
      facts.push(["主线今日", duration(this.view.mainline)]);
    for (const [label, value] of facts) {
      const fact = this.totalsEl.createDiv();
      fact.createSpan({ text: label });
      fact.createEl("strong", { text: String(value) });
    }
    if (!this.isFinal && this.milestoneEl && this.view.todayRounds)
      createStatusBadge(this.milestoneEl, { text: `今日 ${this.view.todayRounds} 轮`, tone: "muted" });
  }
  constructor(app: Modal["app"], private view: RoundCheckpointView,
    private choose: (action: "break" | "continue" | "end", note: string, settlement?: NativeCheckpointSettlement) => Promise<void>,
    private onClosed: () => void,
    private settle?: (settlement: NativeCheckpointSettlement) => Promise<void>) { super(app); }
  onOpen(): void {
    const root = this.contentEl;
    root.empty();
    this.modalEl.addClass("sws-modal-surface");
    root.addClass("smart-workspace-modal", "sws-focus-checkpoint");
    if (this.view.fontDisplay) root.style.setProperty("--sws-focus-font-display", this.view.fontDisplay);
    if (this.view.fontCjk) root.style.setProperty("--sws-focus-font-cjk", this.view.fontCjk);
    if (this.view.fontLatin) root.style.setProperty("--sws-focus-font-latin", this.view.fontLatin);
    root.dataset.completionKind = this.isFinal ? "ended" : "round";
    const hero = root.createDiv("sws-focus-completion-hero");
    const glyph = hero.createDiv("sws-focus-completion-glyph");
    setIcon(glyph, "circle-check");
    glyph.hidden = this.isFinal;
    hero.createEl("h2", { text: this.isFinal ? "专注完成" : `第 ${this.view.round} 轮完成` });
    hero.createDiv({ text: this.isFinal ? "本次专注时长" : "本轮有效专注", cls: "sws-focus-duration-label" });
    hero.createDiv({ text: duration(this.view.seconds), cls: "sws-focus-checkpoint-duration" });
    const track = hero.createDiv({ cls: "sws-focus-completion-track", attr: { role: "progressbar", "aria-label": "已保存专注", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "100" } });
    track.hidden = this.isFinal;
    track.createSpan();
    root.createEl("strong", { text: this.view.subject, cls: "sws-focus-completion-subject" });
    const source = root.createDiv("sws-focus-source-identity");
    source.hidden = this.isFinal;
    setIcon(source.createSpan({ attr: { "aria-hidden": "true" } }), this.view.source ? focusSourcePresentation(this.view.source).icon : "timer");
    source.createSpan({ text: this.view.context });
    const persistence = root.createDiv({ text: this.isFinal ? (this.view.journalPending ? "专注记录已保存 · 实录同步待重试" : "已记入今日专注 · 实录已同步") : "本轮已记入今日专注 · 会话结束后同步实录", cls: "sws-focus-persistence-copy", attr: { role: "status" } });
    persistence.hidden = this.isFinal;
    this.metricReceiptEl = root.createDiv({ text: this.view.metricReceipt ?? "", cls: "sws-focus-metric-receipt" });
    this.metricReceiptEl.hidden = !this.isFinal || !this.view.metricReceipt;
    this.milestoneEl = root.createDiv("sws-focus-milestones");
    this.totalsEl = root.createDiv("sws-focus-checkpoint-totals");
    this.renderTotals();
    if (this.isFinal) {
      const field = root.createDiv("sws-focus-settlement-reflection");
      const label = field.createEl("label", { text: "心得", cls: "sws-focus-output-label" });
      const reflection = label.createEl("textarea", { attr: {
        rows: "2", maxlength: "500", placeholder: "记录一点心得…", "aria-label": "心得"
      } });
      bindAutoGrow(reflection);
      const error = root.createDiv({ cls: "sws-focus-settlement-error", attr: { role: "status" } });
      error.hidden = true;
      const actions = root.createDiv("smart-homepage-settings-modal-actions sws-focus-settlement-actions");
      let busy = false;
      const save = createButton(actions, { text: this.settle ? "保存心得" : "完成", className: "mod-cta", onClick: () => void submit() });
      const submit = async (): Promise<void> => {
        if (busy) return;
        if (!this.settle) { this.close(); return; }
        busy = true;
        save.disabled = true;
        try {
          // The final surface records one reflection; it does not create Todo side effects.
          const value: NativeCheckpointSettlement = { done: reflection.value.trim(), nextStep: "", completeTodo: false };
          await this.settle(value);
          this.close();
        } catch (reason) {
          error.hidden = false;
          error.setText(reason instanceof Error ? reason.message : "保存失败，请重试。");
          busy = false;
          save.disabled = false;
        }
      };
      reflection.addEventListener("keydown", event => {
        if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        void submit();
      });
      const focus = () => reflection.focus({ preventScroll: true });
      if (typeof reflection.win.requestAnimationFrame === "function") reflection.win.requestAnimationFrame(focus); else focus();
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
    this.modalEl.addClass("sws-modal-surface");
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
    textarea.style.removeProperty("height");
    textarea.classList.add("sws-measure-text-height");
    const max = 132;
    const scroll = Number(textarea.scrollHeight) || 44;
    textarea.style.height = `${Math.min(max, Math.max(44, scroll))}px`;
    textarea.classList.remove("sws-measure-text-height");
    textarea.style.overflowY = scroll > max ? "auto" : "hidden";
  };
  textarea.addEventListener("input", grow);
  grow();
}

function duration(seconds: number): string {
  const value = Math.max(0, Math.floor(seconds));
  return `${Math.floor(value / 60)} min${value % 60 ? ` ${value % 60} s` : ""}`;
}
