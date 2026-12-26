import { formatFocusDuration as duration } from "../focus/duration";
import { mountDiaryPicker, type DiaryPicker } from "../notes/diary-picker";
import type { DiaryPrompt, DiaryOffer } from "../notes/diary-prompt";
import { Modal, Notice, setIcon } from "obsidian";
import { createButton, createStatusBadge } from "../ui/primitives";
import type { FocusSource } from "../focus/types";
import { focusSourcePresentation } from "../focus/presentation";
import type { NativeCheckpointSettlement } from "../focus/desktop-checkpoint";
import { t } from '../i18n/messages';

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
  diary?: DiaryOffer;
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
  private picker?: DiaryPicker;
  private submitted = false;
  setFinal(view: RoundCheckpointView, settle = this.settle, prompt?: DiaryPrompt): void {
    this.settle = settle;
    this.prompt = prompt;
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
    this.breakButton.setText(kind === "focus" ? t('focus.nextRoundStarted') : kind ? `${t('focus.breaking')} ${this.view.breakMinutes} min` : this.view.autoBreak ? t('focus.breakEnded') : `${t('focus.startRest')} ${this.view.breakMinutes} min`);
  }
  private renderTotals(): void {
    if (!this.totalsEl) return;
    this.totalsEl.empty();
    this.milestoneEl?.empty();
    const facts: Array<[string, number | string]> = this.isFinal
      ? [[t('focus.todayTotal'), this.totalsFailed || this.view.loading ? "—" : duration(this.view.today)]]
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
    private settle?: (settlement: NativeCheckpointSettlement) => Promise<void>, private prompt?: DiaryPrompt) { super(app); }
  onOpen(): void {
    this.picker?.dispose();
    this.submitted = false;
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
    hero.createEl("h2", { text: this.isFinal ? t('focus.completed') : t('focus.roundComplete', { round: this.view.round }) });
    hero.createDiv({ text: this.isFinal ? t('focus.sessionDuration') : t('focus.effectiveRound'), cls: "sws-focus-duration-label" });
    hero.createDiv({ text: duration(this.view.seconds), cls: "sws-focus-checkpoint-duration" });
    const track = hero.createDiv({ cls: "sws-focus-completion-track", attr: { role: "progressbar", "aria-label": t('focus.saved'), "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "100" } });
    track.hidden = this.isFinal;
    track.createSpan();
    root.createEl("strong", { text: this.view.subject, cls: "sws-focus-completion-subject" });
    const source = root.createDiv("sws-focus-source-identity");
    source.hidden = this.isFinal;
    setIcon(source.createSpan({ attr: { "aria-hidden": "true" } }), this.view.source ? focusSourcePresentation(this.view.source).icon : "timer");
    source.createSpan({ text: this.view.context });
    const persistence = root.createDiv({ text: this.isFinal ? t('diary.saved') : t('diary.round'), cls: "sws-focus-persistence-copy", attr: { role: "status" } });
    persistence.hidden = this.isFinal;
    this.metricReceiptEl = root.createDiv({ text: this.view.metricReceipt ?? "", cls: "sws-focus-metric-receipt" });
    this.metricReceiptEl.hidden = !this.isFinal || !this.view.metricReceipt;
    this.milestoneEl = root.createDiv("sws-focus-milestones");
    this.totalsEl = root.createDiv("sws-focus-checkpoint-totals");
    this.renderTotals();
    if (this.isFinal) {
      const field = root.createDiv("sws-focus-settlement-reflection");
      const label = field.createEl("label", { text: t('focus.reflection'), cls: "sws-focus-output-label" });
      const reflection = label.createEl("textarea", { attr: {
        rows: "2", maxlength: "500", placeholder: t('focus.writeReflection'), "aria-label": t('focus.reflection')
      } });
      bindAutoGrow(reflection);
      const choice = root.createDiv();
      const error = root.createDiv({ cls: "sws-focus-settlement-error", attr: { role: "status" } });
      error.hidden = true;
      const actions = root.createDiv("smart-homepage-settings-modal-actions sws-focus-settlement-actions");
      let busy = false;
      const save = createButton(actions, { text: this.settle ? t('focus.saveReflection') : t('focus.done'), className: "mod-cta", onClick: () => void submit() });
      const refresh = () => {
        save.disabled = busy || !!this.picker && !this.picker.ready();
        save.setText(this.picker?.enabled() ? t('diary.confirm') : reflection.value.trim() ? t('focus.saveReflection') : t('focus.done'));
      };
      const prompt = this.prompt;
      if (this.view.diary && prompt) {
        this.picker = mountDiaryPicker(choice, this.view.diary, () => reflection.value.trim(),
          input => void prompt.preview(input).then(result => this.picker?.paint(result)),
          () => queueMicrotask(refresh));
        reflection.addEventListener('input', () => { this.picker?.reflect(); refresh(); });
      } else choice.hidden = true;
      const submit = async (): Promise<void> => {
        if (busy || this.picker && !this.picker.ready()) return;
        if (!this.settle) { this.close(); return; }
        busy = this.submitted = true;
        save.disabled = true;
        try {
          // The final surface records one reflection; it does not create Todo side effects.
          const value: NativeCheckpointSettlement = { diaryToken: this.picker?.token(), done: reflection.value.trim(), nextStep: "", completeTodo: false };
          await this.settle(value);
          this.close();
        } catch (reason) {
          error.hidden = false;
          error.setText(reason instanceof Error ? reason.message : t('focus.saveFailed'));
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
    const label = root.createEl("label", { text: t('focus.roundOutput'), cls: "sws-focus-output-label" });
    const note = label.createEl("textarea", { attr: { rows: "2", maxlength: "500", placeholder: t('focus.roundPrompt') } });
    bindAutoGrow(note);
    root.createDiv({ text: t('focus.saveWithSession'), cls: "sws-focus-output-help" });
    const error = root.createDiv({ attr: { role: "status" } });
    const actions = root.createDiv("smart-homepage-settings-modal-actions");
    let busy = false;
    const submit = async (action: "break" | "continue" | "end") => {
      if (busy) return;
      busy = true;
      actions.querySelectorAll("button").forEach(button => button.disabled = true);
      try { await this.choose(action, note.value); if (!this.isFinal) this.close(); }
      catch (reason) {
        error.setText(reason instanceof Error ? reason.message : t('focus.actionFailed'));
        busy = false;
        actions.querySelectorAll("button").forEach(button => button.disabled = false);
        this.syncPhase(this.phaseKind);
      }
    };
    createButton(actions, { text: t('focus.end'), className: "sws-focus-end-quiet", onClick: () => submit("end") });
    createButton(actions, { text: t('focus.continue'), onClick: () => submit("continue") });
    this.breakButton = createButton(actions, { text: `${this.view.autoBreak ? t('focus.breaking') : t('focus.startRest')} ${this.view.breakMinutes} min`, className: "mod-cta", onClick: () => submit("break") });
    if (this.view.autoBreak) root.createDiv({ text: "已按方案自动开始休息。", cls: "smart-homepage-muted" });
  }
  onClose(): void {
    const token = this.picker?.token();
    if (!this.submitted && token && this.view.diary?.automatic && this.view.diary.initial?.token === token)
      void this.settle?.({ diaryToken: token, done: '', nextStep: '', completeTodo: false })
        .catch(() => new Notice(t('diary.pending')));
    this.picker?.dispose();
    this.contentEl.empty();
    this.onClosed();
  }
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
    root.createEl("h2", { text: t('focus.goalReached') });
    root.createEl("strong", { text: this.subject, cls: "sws-focus-target-subject" });
    root.createDiv({ text: this.context, cls: "smart-homepage-muted" });
    if (this.overtime) root.createDiv({ text: this.overtime, cls: "sws-focus-target-overtime" });
    const actions = root.createDiv("smart-homepage-settings-modal-actions");
    createButton(actions, { text: t('focus.roundContinue'), onClick: () => { this.onContinue(); this.close(); } });
    createButton(actions, { text: t('focus.endOrganize'), className: "mod-cta", onClick: () => { this.onEnd(); this.close(); } });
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
