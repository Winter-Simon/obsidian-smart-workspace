import { readFocusLaunchColors } from '../focus/launch-colors';
import { handleAsyncAction } from "../ui/async-action";
import { Modal, Notice, setIcon } from "obsidian";
import { localizedFocusLaunchOptions, focusPickerProjects, focusPickerRecent, focusPickerMatches, focusProjectMetricOptions, focusSourceWithMetricChoice, focusChoiceKeepsSubject, type FocusTargetChoice, type FocusTargetGroups } from "../focus/launch-model";
import type { FocusMode, FocusPlan, FocusRecoveryChoice, FocusSource } from "../focus/types";
import { DEFAULT_FOCUS_CJK_FONT, DEFAULT_FOCUS_NUMERIC_FONT } from "../focus/display";
import { t } from '../i18n/messages';
import { uiLanguage } from '../i18n/language';

export interface FocusLaunchValue { subject: string; source: FocusSource; plan: FocusPlan; }

/** Compact keyboard-first launcher used by every in-app Focus entry. */
export class FocusStartModal extends Modal {
  private subject = "";
  private mode: FocusMode;
  private plan: FocusPlan;
  private source: FocusSource;
  private submitting = false;
  private headingIcon?: HTMLElement;
  private sourcePickerCleanup?: () => void;
  constructor(
    app: Modal["app"],
    initialSubject: string,
    plan: FocusPlan,
    private glyph: string,
    private appearance: { body: string; numeric: string; accent?: string },
    initialSource: FocusSource,
    private targets: FocusTargetGroups | null,
    private onSubmit: (value: FocusLaunchValue) => Promise<void>,
    private paintIcon?: (el: HTMLElement, source: FocusSource) => void
  ) {
    super(app);
    this.subject = initialSubject;
    this.plan = { ...plan };
    this.mode = plan.mode;
    this.source = structuredClone(initialSource);
  }
  onOpen(): void {
    const content = this.contentEl; content.empty(); this.modalEl.addClass("sws-modal-surface"); content.addClass("smart-workspace-modal", "sws-focus-launcher");
    this.modalEl.addClass("sws-focus-launch-modal");
    const colors = readFocusLaunchColors(content.ownerDocument, this.appearance.accent);
    content.style.setProperty("--interactive-accent", colors.accent);
    content.style.setProperty("--sws-focus-selected-text", colors.ink);
    const bodyFont = this.appearance.body || DEFAULT_FOCUS_CJK_FONT;
    const numericFont = this.appearance.numeric || DEFAULT_FOCUS_NUMERIC_FONT;
    content.style.setProperty("--sws-focus-font-display", bodyFont);
    content.style.setProperty("--sws-focus-font-cjk", bodyFont);
    content.style.setProperty("--sws-focus-font-latin", numericFont);
    content.style.setProperty("--sws-font-numeric", numericFont);
    const heading = content.createDiv("sws-focus-launch-heading");
    this.headingIcon = heading.createSpan({ text: this.glyph, cls: "sws-focus-display-glyph", attr: { "aria-hidden": "true" } });
    this.paintIcon?.(this.headingIcon, this.source);
    const headingCopy = heading.createDiv("sws-focus-launch-heading-copy");
    headingCopy.createEl("h2", { text: t('focus.launch') });

    const subjectField = content.createEl("label", { cls: "sws-focus-launch-field" });
    subjectField.createSpan({ text: t('focus.task'), cls: "sws-focus-field-label" });
    const subject = subjectField.createEl("input", { type: "text", cls: "sws-focus-subject-input", attr: { placeholder: t('focus.enterTask'), "aria-label": t('focus.task'), maxlength: "500" } });
    subject.value = this.subject; subject.addEventListener("input", () => { this.subject = subject.value; });
    this.renderSourceControl(content, subject);
    const modeField = content.createDiv("sws-focus-launch-field");
    modeField.createSpan({ text: t('focus.mode'), cls: "sws-focus-field-label" });
    const modes = modeField.createDiv("sws-focus-mode-tabs");
    modes.setAttr("aria-label", t('focus.plan'));
    const { fields, modes: launchModes } = localizedFocusLaunchOptions(uiLanguage());
    const modeButtons = launchModes.map(({ value: mode, label }) => {
      const button = modes.createEl("button", { text: label, attr: { type: "button" } });
      button.addEventListener("click", () => { this.mode = mode; advanced.open = false; syncMode(); renderOptions(); });
      return { mode, button };
    });
    const syncMode = () => modeButtons.forEach(({ mode, button }) => {
      const active = this.mode === mode;
      button.toggleClass("is-active", active);
      button.setAttr("aria-pressed", String(active));
    });
    const timing = content.createDiv("sws-focus-timing");
    const timingSummary = timing.createDiv("sws-focus-timing-summary");
    timingSummary.createSpan({ cls: "sws-focus-timing-copy", text: "00:00", attr: { "aria-label": t('focus.timerPreview') } });
    const timingFields = timing.createDiv("sws-focus-timing-fields");
    const advanced = content.createEl("details", { cls: "sws-focus-advanced" });
    advanced.createEl("summary", { text: t('focus.advanced') });
    const options = advanced.createDiv("sws-focus-launch-options");
    const renderOptions = () => {
      timingSummary.hidden = this.mode !== "stopwatch";
      timingFields.hidden = this.mode === "stopwatch";
      timingFields.empty();
      const numberFields = fields.filter(field => field.mode === this.mode && field.type === "number");
      timingFields.toggleClass("is-single", numberFields.length === 1);
      numberFields.forEach(field => {
        const label = timingFields.createDiv("sws-focus-timing-field");
        label.createSpan({ text: field.label });
        const value = label.createSpan("sws-focus-timing-value sws-focus-stepper");
        const decrement = value.createEl("button", { text: "−", cls: "sws-focus-stepper-button", attr: { type: "button", "aria-label": t('focus.decrease', { field: field.label }) } });
        const input = value.createEl("input", { type: "number", attr: { min: "1", max: String(field.max ?? 360), step: "1", "aria-label": field.label } });
        input.value = String(this.plan[field.key]);
        input.dataset.field = field.key;
        input.addEventListener("focus", () => input.select());
        input.addEventListener("wheel", (event) => event.preventDefault(), { passive: false });
        const increment = value.createEl("button", { text: "+", cls: "sws-focus-stepper-button", attr: { type: "button", "aria-label": t('focus.increase', { field: field.label }) } });
        if (field.unit) value.createSpan({ text: field.unit, cls: "sws-focus-stepper-unit" });
        const commit = (candidate: number) => {
          const next = Math.max(1, Math.min(field.max ?? 360, Math.round(candidate) || 1));
          input.value = String(next);
          this.plan = { ...this.plan, [field.key]: next };
        };
        input.addEventListener("blur", () => commit(Number(input.value)));
        input.addEventListener("keydown", (event) => {
          if (event.isComposing || event.key !== "Enter") return;
          event.preventDefault();
          event.stopPropagation();
          commit(Number(input.value));
          input.blur();
        });
        decrement.addEventListener("click", () => commit(Number(input.value) - 1));
        increment.addEventListener("click", () => commit(Number(input.value) + 1));
      });
      options.empty();
      const advancedFields = fields.filter(field => field.mode === this.mode && field.type === "checkbox");
      advanced.hidden = advancedFields.length === 0;
      advancedFields.forEach(field => {
        const toggle = options.createEl("button", { cls: "sws-focus-option-toggle", attr: {
          type: "button", "aria-label": field.label, "aria-pressed": String(Boolean(this.plan[field.key]))
        } });
        toggle.createSpan({ text: field.label });
          const state = toggle.createSpan({ text: this.plan[field.key] ? t('focus.on') : t('focus.off'), cls: "sws-focus-option-state" });
        toggle.addEventListener("click", () => {
          const next = !this.plan[field.key];
          this.plan = { ...this.plan, [field.key]: next };
          toggle.setAttr("aria-pressed", String(next));
          state.setText(next ? t('focus.on') : t('focus.off'));
        });
      });
    };
    const actions = content.createDiv("smart-homepage-settings-modal-actions sws-focus-launch-actions");
    actions.createEl("button", { text: t('focus.cancel') }).addEventListener("click", () => this.close());
    const start = actions.createEl("button", { cls: "mod-cta sws-focus-start-cta" });
    const startIcon = start.createSpan({ cls: "sws-focus-start-icon", attr: { "aria-hidden": "true" } });
    setIcon(startIcon, "play");
    start.createSpan({ text: t('focus.launch') });
    start.addEventListener("click", () => void this.submit(start));
    content.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.isComposing && event.target === subject) { event.preventDefault(); void this.submit(start); } });
    syncMode(); renderOptions(); content.ownerDocument.defaultView?.requestAnimationFrame(() => subject.focus());
  }
  private renderSourceControl(content: HTMLElement, subject: HTMLInputElement): void {
    const groups = this.targets ?? { todos: [], projects: [] };
    const choices = [...groups.todos, ...groups.projects];
    const row = content.createDiv("sws-focus-source-row");
    row.createSpan({ text: t('focus.project'), cls: "sws-focus-source-label" });
    if (!choices.length) { row.createSpan({ text: focusSourceContext(this.source), cls: "sws-focus-source-summary" }); return; }
    const picker = row.createDiv("sws-focus-source-picker"), doc = picker.ownerDocument, view = doc.defaultView;
    const trigger = picker.createEl("button", { cls: "sws-focus-source-trigger",
      attr: { type: "button", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": t('focus.selectSource') } });
    const triggerText = trigger.createSpan("sws-focus-source-trigger-text");
    trigger.createSpan({ text: "⌄", cls: "sws-focus-source-trigger-icon", attr: { "aria-hidden": "true" } });
    // Stay inside Obsidian's modal focus trap.
    const panel = content.createDiv("sws-focus-source-popover sws-focus-picker-compact");
    panel.setAttr("role", "dialog"); panel.setAttr("aria-label", t('focus.selectSource')); panel.hidden = true;
    const search = panel.createEl("input", { cls: "sws-focus-picker-search", type: "search",
      attr: { placeholder: t('focus.search'), "aria-label": t('focus.searchSource'), autocomplete: "off" } });
    const tabs = panel.createDiv("sws-focus-picker-tabs"), results = panel.createDiv("sws-focus-picker-results");
    results.setAttr("role", "listbox"); results.setAttr("aria-label", t('focus.availableSource'));
    const recent = focusPickerRecent(groups), projects = focusPickerProjects(groups.projects);
    type Tab = "recent" | "today" | "projects";
    let tab: Tab = recent.length ? "recent" : "projects", detail: string | null = null;
    const tabButtons = ([
      ["recent", t('focus.recent')], ["today", t('focus.todayTasks')], ["projects", t('navigation.projects')]
    ] as const).map(([value, label]) => ({ value, button: tabs.createEl("button", { text: label, attr: { type: "button" } }) }));
    const options: HTMLButtonElement[] = [];
    const currentId = () => matchingFocusTargetId(choices, this.source) ?? "free";
    const updateTrigger = () => {
      const match = choices.find(choice => choice.id === currentId());
      const ambiguous = this.source.projectId && !this.source.metricId && focusProjectMetricOptions(groups, this.source.projectId).length > 1;
      triggerText.setText(match?.title ?? (ambiguous ? t('focus.chooseMetric') : focusSourceContext(this.source)));
    };
    const titleFor = (choice: FocusTargetChoice) =>
      choice.source.kind === "project" && choice.source.metricId && choice.title.includes(" · ")
        ? choice.title.split(" · ").slice(1).join(" · ") : choice.title;
    const place = () => {
      if (panel.hidden) return;
      const rect = trigger.getBoundingClientRect(), height = view?.innerHeight ?? 768, width = Math.min(560, (view?.innerWidth ?? 1024) - 32);
      const below = height - rect.bottom - 14, above = below < 300 && rect.top > below;
      panel.style.width = width + "px";
      panel.style.left = Math.max(12, Math.min(rect.left, (view?.innerWidth ?? 1024) - width - 12)) + "px";
      panel.style.maxHeight = Math.max(150, Math.min(456, above ? rect.top - 14 : below)) + "px";
      panel.style.top = above ? "auto" : rect.bottom + 5 + "px";
      panel.style.bottom = above ? height - rect.top + 5 + "px" : "auto";
    };
    const close = (restore = false) => { panel.hidden = true; trigger.setAttr("aria-expanded", "false"); if (restore) trigger.focus(); };
    const choose = (id: string) => {
      if (id === "free") this.source = { kind: "free" };
      else {
        const choice = choices.find(item => item.id === id); if (!choice) return;
        const keep = focusChoiceKeepsSubject(this.source, choice.source);
        this.source = focusSourceWithMetricChoice(this.source, choice.source);
        if (!keep) { this.subject = choice.subject; subject.value = choice.subject; }
      }
      if (this.headingIcon) this.paintIcon?.(this.headingIcon, this.source);
      updateTrigger(); close(true);
    };
    const option = (id: string, title: string, meta = "") => {
      const el = results.createEl("button", { cls: "sws-focus-source-option",
        attr: { type: "button", role: "option", "data-id": id } });
      const copy = el.createSpan("sws-focus-source-option-copy");
      copy.createSpan({ text: title, cls: "sws-focus-source-option-title" });
      if (meta) copy.createSpan({ text: meta, cls: "sws-focus-source-option-meta" });
      el.toggleClass("is-selected", currentId() === id); el.setAttr("aria-selected", String(currentId() === id));
      el.addEventListener("click", () => choose(id)); options.push(el);
    };
    const render = () => {
      results.empty(); options.length = 0;
      tabButtons.forEach(item => {
        item.button.toggleClass("is-active", item.value === tab);
        item.button.setAttr("aria-pressed", String(item.value === tab));
      });
      const query = search.value.trim();
      if (detail && !query) {
        const group = projects.find(item => item.projectId === detail);
        if (group) {
          const back = results.createEl("button", { text: "‹  " + group.title, cls: "sws-focus-picker-back",
            attr: { type: "button", "aria-label": t('focus.backToProjects') } });
          back.addEventListener("click", () => { detail = null; render(); search.focus(); });
          group.choices.forEach(choice => option(choice.id, titleFor(choice), choice.meta ?? t('focus.trackMetric')));
        }
      } else if (query) {
        choices.filter(choice => focusPickerMatches(query, choice.title, choice.meta, choice.source.projectNameSnapshot, choice.subject))
          .forEach(choice => option(choice.id, choice.title, choice.meta ?? ""));
      } else if (tab === "recent" || tab === "today") {
        option("free", t('focus.noAssociation'), t('focus.unlinkedHint'));
        (tab === "recent" ? recent : groups.todos).forEach(choice => option(choice.id, choice.title, choice.meta ?? ""));
      } else {
        option("free", t('focus.noAssociation'), t('focus.unlinkedHint'));
        projects.forEach(group => {
          if (group.choices.length === 1) {
            const choice = group.choices[0];
            option(choice.id, group.title, choice.source.metricId ? t('focus.accrue') + ' · ' + titleFor(choice) : "");
          } else {
            const button = results.createEl("button", { cls: "sws-focus-source-option sws-focus-picker-project",
              attr: { type: "button", "aria-label": group.title + ' · ' + t('focus.chooseMetric') } });
            const copy = button.createSpan("sws-focus-source-option-copy");
            copy.createSpan({ text: group.title, cls: "sws-focus-source-option-title" });
            copy.createSpan({ text: t('focus.metricCount', { count: group.choices.length }), cls: "sws-focus-source-option-meta" });
            setIcon(button.createSpan({ cls: "sws-focus-picker-chevron", attr: { "aria-hidden": "true" } }), "chevron-right");
            button.addEventListener("click", () => { detail = group.projectId; render(); search.focus(); });
          }
        });
      }
      if (!results.childElementCount) results.createDiv({ text: t(query ? 'focus.noMatches' : 'focus.noResults'), cls: "sws-focus-picker-empty" });
      results.scrollTop = 0;
    };
    tabButtons.forEach(item => item.button.addEventListener("click", () => {
      tab = item.value; detail = null; search.value = ""; render(); search.focus();
    }));
    search.addEventListener("input", () => { detail = null; render(); });
    const open = () => { panel.hidden = false; trigger.setAttr("aria-expanded", "true");
      detail = null; search.value = ""; render(); place(); search.focus(); };
    trigger.addEventListener("click", () => panel.hidden ? open() : close());
    trigger.addEventListener("keydown", event => { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); open(); } });
    panel.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation();
        if (detail) { detail = null; render(); search.focus(); } else close(true);
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault(); if (!options.length) return;
        const index = options.indexOf(doc.activeElement as HTMLButtonElement);
        const next = index < 0 ? 0 : (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
        options[next]?.focus(); options[next]?.scrollIntoView({ block: "nearest" });
      } else if (event.key === "Enter" && doc.activeElement === search) { event.preventDefault(); options[0]?.click(); }
    });
    const deferClose = () => view?.setTimeout(() => {
      if (!picker.contains(doc.activeElement) && !panel.contains(doc.activeElement)) close();
    }, 0);
    picker.addEventListener("focusout", deferClose); panel.addEventListener("focusout", deferClose);
    const outside = (event: PointerEvent) => {
      if (!panel.hidden && event.targetNode?.instanceOf(Node) && !panel.contains(event.targetNode) && !picker.contains(event.targetNode)) close();
    };
    doc.addEventListener("pointerdown", outside, true); view?.addEventListener("resize", place);
    this.sourcePickerCleanup = () => {
      doc.removeEventListener("pointerdown", outside, true); view?.removeEventListener("resize", place); panel.remove();
    };
    updateTrigger();
  }
  private async submit(button: HTMLButtonElement): Promise<void> {
    if (this.submitting) return;
    if (!this.subject.trim()) { new Notice(t('focus.enterTask')); return; }
    if (this.source.projectId && !this.source.metricId) {
      const candidates = focusProjectMetricOptions(this.targets ?? { projects: [], todos: [] }, this.source.projectId);
      if (candidates.length > 1) { new Notice(t('focus.metricRequired')); return; }
    }
    this.submitting = true; button.disabled = true;
    try { await this.onSubmit({ subject: this.subject.trim(), source: structuredClone(this.source), plan: { ...this.plan, mode: this.mode } }); this.close(); }
    catch (error) { new Notice(error instanceof Error ? error.message : t('focus.startFailed')); button.disabled = false; this.submitting = false; }
  }
  onClose(): void { this.sourcePickerCleanup?.(); this.sourcePickerCleanup = undefined; this.modalEl.removeClass("sws-focus-launch-modal"); this.contentEl.empty(); }
}

function matchingFocusTargetId(choices: FocusTargetChoice[], source: FocusSource): string | null {
  const match = choices.find((choice) => {
    if (source.kind === "todo") return Boolean(choice.source.kind === "todo" && source.todoId && choice.source.todoId === source.todoId
      && choice.source.metricId === source.metricId);
    if (source.kind === "project" || source.kind === "weekly-focus") return Boolean(choice.source.kind === "project"
      && source.projectId && choice.source.projectId === source.projectId && choice.source.metricId === source.metricId);
    return false;
  });
  return match?.id ?? null;
}

function focusSourceContext(source: FocusSource): string {
  if (source.kind === 'free') return t('focus.noAssociation');
  const label = t(source.kind === 'todo' ? 'focus.todayTasks' : source.kind === 'weekly-focus' ? 'focus.weeklySource' : 'focus.projectSource');
  return [label, source.projectNameSnapshot].filter(Boolean).join(' · ');
}

/** Explicit recovery choice prevents a sleep/crash gap becoming silent focus time. */
export class FocusRecoveryModal extends Modal {
  constructor(app: Modal["app"], private onChoose: (choice: FocusRecoveryChoice) => Promise<void>, private onClosed: () => void = () => {}) { super(app); }
  onOpen(): void {
    this.modalEl.addClass('sws-modal-surface', 'sws-focus-prompt');
    this.setTitle(t('focus.recoverTitle'));
    this.contentEl.createEl('p', { cls: 'sws-focus-prompt-description', text: t('focus.recoverHint') });
    const actions = this.contentEl.createDiv('sws-focus-prompt-choices');
    const choices: [FocusRecoveryChoice, string, string][] = [
      ['pause-gap', 'pause', t('focus.pauseGap')],
      ['count-gap', 'timer', t('focus.countGap')],
      ['end-at-heartbeat', 'square', t('focus.endAtLast')],
      ['discard', 'trash-2', t('focus.discardSession')],
    ];
    for (const [choice, icon, label] of choices) {
      const button = actions.createEl('button', { attr: { type: 'button', 'data-choice': choice } });
      setIcon(button.createSpan({ attr: { 'aria-hidden': 'true' } }), icon);
      button.createSpan({ text: label });
      button.addEventListener('click', handleAsyncAction(async () => {
        actions.querySelectorAll('button').forEach(item => item.disabled = true);
        try { await this.onChoose(choice); this.close(); }
        catch (error) {
          new Notice(error instanceof Error ? error.message : t('focus.recoverError'));
          actions.querySelectorAll('button').forEach(item => item.disabled = false);
        }
      }));
    }
  }
  onClose(): void { this.contentEl.empty(); this.onClosed(); }
}
