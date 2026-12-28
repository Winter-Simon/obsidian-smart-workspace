import { t } from '../i18n/messages';
import { projectChartWindow } from '../data/project-record-calendar';
import type { GoalReading, TrendSpan } from './project-goal-view';
import { buildProjectStatisticFields } from './project-data-setup';
import { renderProjectRecordCalendar } from './project-record-calendar';
import { formatProjectReadingNumber as textNumber } from './project-reading-format';
import { Notice, setIcon } from 'obsidian';
import type { MetricDefinition, MetricObservation, MetricPeriodValue } from '../todo/metric-evaluator';
import { localDateAt } from '../todo/metric-evaluator';
import type { ProjectStatistic } from '../data/project-statistics';
import { drawDeskChart } from './project-data-desk-chart';
import { addDateOnlyDays } from '../utils/date';
import { projectDateField, createProjectActionMenu, createProjectDataDialog, createProjectProperty, projectSegments } from './project-data-controls';

export interface DataDeskSelection {
  ruleId?: string;
  statisticSpan?: TrendSpan;
  recordSpan?: 'week' | 'month';
  recordCalendarScrollLeft?: number;
  recordPin?: { sourceId: string; date: string };
}

export interface DataDeskRecordView {
  date: string;
  selectHeatmapDate(date: string): boolean;
  canEditDay(date: string): boolean;
  renderBubbleReading(host: HTMLElement, date: string): (() => void) | null;
  navigateDate(date: string, focusLabel: string): boolean;
  renderDay(host: HTMLElement, date: string): void;
}
// Prevent two writes for the same metric/day even if a view is replaced.
const pendingRecordWrites = new WeakMap<object, Set<string>>();

interface DeskOptions {
  host: HTMLElement;
  selection: DataDeskSelection;
  definition: MetricDefinition;
  days: MetricPeriodValue[];
  today: string;
  record?: DataDeskRecordView;
  progressDate?: { date: string; select(date: string): void };
  guardAction(): boolean;
  tools: HTMLElement;
  editable: boolean;
  historyUnavailable: boolean;
  renameLegacy(name: string): Promise<void>;
  goal?: GoalReading & { required: boolean; share: number | null };
  goRecord(): void;
  openProgress?: () => void;
  removeGoal?: () => Promise<void>;
  changeSpan(): void;
  refresh(): void;
  flushDeferredRefresh(): boolean;
  renameMetric?: (name: string) => Promise<void>;
  manageMetric?: (trigger: HTMLElement) => void;
  saveRules(rules: ProjectStatistic[]): Promise<void>;
}
function icon(parent: HTMLElement, name: string, label: string, run: () => void) {
  const button = parent.createEl('button', {
    cls: 'sws-project-data-tool',
    attr: { type: 'button', 'aria-label': label, title: label },
  });
  setIcon(button, name);
  button.addEventListener('click', run);
  return button;
}
export function formatProjectDeskRecord(d: MetricDefinition, value: number): string {
  return d.measurement === 'duration' ? textNumber(value / 60) + ' ' + t('projects.dataDesk.minutes')
    : [textNumber(value), d.unitCode ?? ''].filter(Boolean).join(' ');
}

/** A legacy explicit progress direction takes precedence in the evaluator. */
export function effectiveProjectMetricComparator(d: MetricDefinition): MetricDefinition['comparator'] {
  return d.progressDirection === 'higher' ? '>=' : d.progressDirection === 'lower' ? '<=' : d.comparator;
}

function restoreEditorFocus(trigger: HTMLElement | null, region: HTMLElement | null) {
  const name = trigger?.getAttribute('aria-label');
  const buttons = Array.from(region?.querySelectorAll<HTMLElement>('button[aria-label]') ?? []);
  const next = trigger?.isConnected ? trigger : buttons.find(button => button.getAttribute('aria-label') === name)
    ?? region?.querySelector<HTMLElement>('.sws-desk-reading-trigger, .sws-desk-title-field') ?? buttons[0];
  next?.focus({ preventScroll: true });
}

export interface ProjectDayRecordSource {
  definition: MetricDefinition;
  days: readonly MetricPeriodValue[];
  observations: readonly MetricObservation[];
  editable: boolean;
  historyUnavailable: boolean;
  currentRecordSource(date: string): readonly MetricObservation[] | null;
  saveRecord(date: string, value: number, replaces?: MetricObservation): Promise<void>;
}

function activeProjectDayRecords(observations: readonly MetricObservation[], date: string, d: MetricDefinition) {
  const superseded = new Set(observations.flatMap(p => [p.correctsObservationId, p.retractsObservationId]));
  return observations.filter(p => p.value !== null && !superseded.has(p.observationId) &&
    (p.periodKey ?? localDateAt(p.occurredAt, d.workspaceTimeZone)) === date);
}

const isSingleManualReading = (records: readonly MetricObservation[]) =>
  records.length <= 1 && records.every(p => p.source === 'manual');

export function canEditProjectDay(source: ProjectDayRecordSource, date: string): boolean {
  return isEditableProjectDay(source, date, activeProjectDayRecords(source.observations, date, source.definition));
}

function isEditableProjectDay(source: ProjectDayRecordSource, date: string, active: readonly MetricObservation[]): boolean {
  const d = source.definition;
  return source.editable && !source.historyUnavailable && d.projectPolicy?.preset !== 'focus' &&
    date >= d.validFrom && (!d.validUntil || date <= d.validUntil) &&
    isSingleManualReading(active);
}

export function renderProjectDayRecord(row: HTMLElement, date: string, o: ProjectDayRecordSource & {
  recordWriteScope: object;
  rail?: boolean;
  refresh(): void;
  flushDeferredRefresh(): boolean;
  currentRow(): HTMLElement | null;
  canStartEditing(row: HTMLElement): boolean;
}) {
  const { definition: d, days } = o;
  const scale = d.measurement === 'duration' ? 60 : 1;
  const unit = scale === 60 ? t('projects.dataDesk.minutes') : (d.unitCode ?? '');
  const pending = pendingRecordWrites.get(o.recordWriteScope) ?? new Set<string>();
  pendingRecordWrites.set(o.recordWriteScope, pending);
  let write: { status: 'writing' | 'saved'; value: number } | undefined;
  const writeKey = JSON.stringify([d.metricId, date]);
  const point = days.find((p) => p.periodKey === date);
  const old = typeof point?.value === 'number' && point.observationCount ? point.value : null;
  const outsideTerm = (day: string) => day < d.validFrom || (!!d.validUntil && day > d.validUntil);
  const emptyLabel = (day: string) =>
    outsideTerm(day) ? t('projects.dataDesk.notApplicable') : o.historyUnavailable ? t('projects.dataDesk.historyUnavailable') : t('projects.dataDesk.unrecorded');
  const body = row.createDiv('sws-desk-reading');
  const slot = body.createDiv('sws-desk-entry-slot');
  const active = activeProjectDayRecords(o.observations, date, d);
  const writable = isEditableProjectDay(o, date, active);
  if (!writable) {
    slot.createDiv('sws-desk-entry-display').createEl('strong', { cls: 'sws-desk-reading-value',
      text: old === null ? emptyLabel(date) : formatProjectDeskRecord(d, old) });
    return null;
  }
  slot.classList.add('has-editor');
  const line = slot.createDiv(`sws-desk-inline sws-desk-day-editor${o.rail ? ' is-rail-reading' : ''}`);

  const affordance = line.createSpan('sws-desk-reading-affordance');
  const field = affordance.createSpan('sws-desk-reading-field');
  const input = field.createEl('input', { cls: 'sws-desk-reading-trigger sws-desk-editor-input', attr: {
    type: 'number', inputmode: 'decimal', step: 'any', placeholder: t('projects.dataDesk.enterValue'), 'aria-label': old === null ? t('projects.dataDesk.enterDailyValue') : t('projects.dataDesk.editDailyValue'),
  } });
  const suffix = affordance.createSpan({ cls: 'sws-desk-edit-unit', text: unit, attr: { 'aria-hidden': 'true' } });
  const feedback = (o.rail ? field : slot).createSpan({ cls: 'sws-desk-saving-status', attr: { role: 'status' } });
  input.setAttribute('aria-description', `${d.name} · ${date} · ${unit}`);
  const preview = line.createSpan({ cls: 'sws-desk-edit-message', attr: { 'aria-live': 'polite' } });
  function showReading() {
    delete line.dataset.editing; delete line.dataset.expand;
    input.readOnly = true;
    refreshReading();
    slot.classList.remove('is-editing');
    preview.empty();
    input.setAttribute('aria-label', old === null ? t('projects.dataDesk.enterDailyValue') : t('projects.dataDesk.editDailyValue'));
  }
  function editor() {
    if (write || line.hasAttribute('data-editing') || !o.canStartEditing(row)) return;
    if (pending.has(writeKey)) { new Notice(`${date} · ${t('projects.dataDesk.saving')}`); return; }
    if (o.rail) {
      // Resolve a constrained end width before animating. Clipping a full 30px
      // transition with flex shrink makes the rail stop moving well before the title.
      const style = row.ownerDocument.defaultView!.getComputedStyle(line);
      const inset = parseFloat(style.paddingInlineStart) + parseFloat(style.paddingInlineEnd);
      const unitWidth = suffix.hidden ? 0 : suffix.getBoundingClientRect().width + parseFloat(style.columnGap);
      const room = line.getBoundingClientRect().width - inset - unitWidth;
      field.style.setProperty('--sws-reading-open-limit', `${Math.max(0, room)}px`);
    }
    delete line.dataset.expand; line.dataset.editing = '';
    slot.classList.add('is-editing');
    input.readOnly = false;
    input.setAttribute('aria-label', t('projects.dataDesk.newDailyValue'));
    let expected = active[0];
    const next = () => input.valueAsNumber * scale;
    const restore = () => restoreEditorFocus(input, o.currentRow());
    let needsExplicitConfirm = false;
    // Blur happens during pointerdown, before the destination activates. A fast
    // write must not replace the destination before its click can be delivered.
    const doc = row.ownerDocument;
    const win = doc.defaultView!;
    let pointerId: number | undefined;
    let afterPointer: (() => void) | undefined;
    let refreshTimer: number | undefined;
    const gestures = new AbortController();
    function finishGesture() {
      pointerId = undefined;
      if (refreshTimer !== undefined) win.clearTimeout(refreshTimer);
      refreshTimer = undefined;
      if (!line.hasAttribute('data-editing') || !row.isConnected) gestures.abort();
      const done = afterPointer;
      afterPointer = undefined;
      if (done) win.setTimeout(done, 0);
    }
    doc.addEventListener('pointerdown', event => {
      if (!row.isConnected) { gestures.abort(); return; }
      if (event.isPrimary) pointerId = event.pointerId;
    }, { capture: true, signal: gestures.signal });
    for (const type of ['pointerup', 'pointercancel'] as const) {
      doc.addEventListener(type, event => { if (event.pointerId === pointerId) finishGesture(); }, { capture: true, signal: gestures.signal });
    }
    function afterBlurRefresh(run: () => void) {
      if (pointerId === undefined) {
        gestures.abort();
        win.setTimeout(run, 0);
      } else {
        afterPointer = run;
        refreshTimer = win.setTimeout(finishGesture, 1500);
      }
    }
    const cancel = (returnFocus: boolean) => {
      showReading();
      if (returnFocus) { gestures.abort(); o.flushDeferredRefresh(); restore(); }
      else afterBlurRefresh(() => { if (row.isConnected) o.flushDeferredRefresh(); });
    };
    function commit(explicit: boolean) {
      if (!line.hasAttribute('data-editing') || write) return;
      if (input.validity.badInput || !input.value.trim() || !Number.isFinite(next())) {
        if (explicit) preview.setText(t('projectGoals.checkNumber'));
        else cancel(false);
        return;
      }
      if (needsExplicitConfirm && !explicit) { cancel(false); return; }
      if (pending.has(writeKey)) { preview.setText(`${date} · ${t('projects.dataDesk.saving')}`); return; }
      // A different day may advance the same metric's event heads without
      // changing this draft's base. A same-day change requires re-confirmation.
      const latest = o.currentRecordSource(date);
      if (!latest) { preview.setText(t('projectGoals.sourceChanged')); input.focus(); return; }
      const current = activeProjectDayRecords(latest, date, d);
      if (!isSingleManualReading(current)) { preview.setText(t('projectGoals.dayChanged')); input.focus(); return; }
      if (current[0]?.observationId !== expected?.observationId) {
        expected = current[0];
        needsExplicitConfirm = true;
        const baseReading = typeof expected?.value === 'number' ? expected.value : null;
        const confirmedValue = baseReading === null ? t('projects.dataDesk.unrecorded') : formatProjectDeskRecord(d, baseReading);
        const mergedValue = formatProjectDeskRecord(d, next());
        preview.setText(t('projectGoals.confirmCorrection', { confirmedValue, mergedValue }));
        input.focus();
        return;
      }
      const value = next();
      // Closing an unchanged correction isn't a write. Still check the
      // latest same-day observation above so a stale edit never skips CAS.
      if (expected && value === expected.value) { cancel(explicit); return; }
      pending.add(writeKey);
      write = { status: 'writing', value };
      line.dataset.writing = '';
      // Keep the editor draft mounted until persistence confirms. The displayed
      // reading acknowledges the action immediately, with an explicit pending cue.
      const restoreFocus = explicit && line.contains(row.ownerDocument.activeElement);
      showReading();
      if (explicit) gestures.abort();
      if (restoreFocus) restore();
      void o.saveRecord(date, value, expected).then(() => {
        pending.delete(writeKey);
        const projectSavedReading = () => {
          if (!row.isConnected) return;
          delete line.dataset.writing;
          write = { status: 'saved', value };
          refreshReading();
          const hadFocus = slot.contains(row.ownerDocument.activeElement);
          o.refresh();
          if (hadFocus) restore();
        };
        if (explicit) projectSavedReading();
        else afterBlurRefresh(projectSavedReading);
      }, (err) => {
        pending.delete(writeKey);
        delete line.dataset.writing;
        if (!row.isConnected || !line.isConnected) { new Notice(`${d.name} · ${date} · ${t('projectGoals.notSaved')} · ${String(err)}`); return; }
        write = undefined;
        refreshReading();
        const hadFocus = slot.contains(row.ownerDocument.activeElement);
        line.dataset.editing = ''; line.dataset.expand = '';
        input.readOnly = false;
        input.value = String(value / scale);
        input.setAttribute('aria-label', t('projects.dataDesk.newDailyValue'));
        slot.classList.add('is-editing');
        needsExplicitConfirm = true;
        preview.setText(`${t('projectGoals.notSaved')} · ${String(err)}`);
        if (hadFocus) input.focus({ preventScroll: true });
      });
    }
    input.oninput = () => preview.setText('');
    input.onkeydown = (e) => {
      if (e.defaultPrevented || e.isComposing || !line.hasAttribute('data-editing')) return;
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Enter') commit(true);
        else cancel(true);
      }
    };
    input.onblur = () => commit(false);
    input.focus({ preventScroll: true });
  }
  // The rail commits to editing on click, like the detail title. Keep the
  // existing press-to-edit behavior in the chart bubble.
  if (!o.rail) input.addEventListener('pointerdown', e => { if (e.isPrimary && e.button === 0) editor(); });
  function expand() { editor(); if (!input.readOnly) line.dataset.expand = ''; }
  input.addEventListener('click', expand);
  input.addEventListener('keydown', e => {
    if (!e.isComposing && e.key !== 'Process' && !line.hasAttribute('data-editing') && !['Tab', 'Escape'].includes(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === 'Enter' || e.key === ' ') e.preventDefault();
      expand();
    }
  });
  const hitsReadingAffordance = (e: MouseEvent) => e.button === 0 && e.target !== input && !preview.contains(e.target as Node);
  let pressedAffordance: EventTarget | null = null;
  line.addEventListener('pointerdown', e => {
    if (!e.isPrimary) return;
    pressedAffordance = null;
    if (!hitsReadingAffordance(e)) return;
    e.preventDefault();
    if (o.rail) pressedAffordance = e.target;
    else expand();
  });
  if (o.rail) {
    line.addEventListener('pointercancel', () => { pressedAffordance = null; });
    line.addEventListener('click', e => {
      // A press and release over different children can dispatch a click on
      // their common ancestor. Only accept the original pressed affordance.
      const pressed = pressedAffordance;
      pressedAffordance = null;
      if (e.target === pressed && hitsReadingAffordance(e)) expand();
    });
  }
  input.addEventListener('paste', expand);
  const refreshReading = () => {
    const value = write ? write.value : old;
    input.value = value === null ? '' : String(value / scale);
    field.style.setProperty('--sws-reading-rest', input.value ? `calc(${Math.max(2, input.value.length)}ch + 12px)` : 'calc(2em + 12px)');
    input.readOnly = true;
    const saving = write?.status === 'writing';
    suffix.hidden = !unit;
    feedback.setText(saving ? t('projects.dataDesk.saving') : '');
    slot.classList.toggle('is-saving', saving);
  };
  refreshReading();
  return expand;
}

export function renderProjectDataDesk(o: DeskOptions) {
  const { host, selection, definition: d, days, record } = o,
    scale = d.measurement === 'duration' ? 60 : 1,
    unit = scale === 60 ? t('projects.dataDesk.minutes') : (d.unitCode ?? '');
  const section = host.createDiv(`sws-data-desk ${record ? 'is-record-desk' : 'is-progress-desk'}`);
  const header = section.createDiv('sws-desk-header sws-desk-masthead');
  const identity = header.createDiv('sws-desk-identity');
  const title = identity.createEl('h3', { text: d.name });
  const titleError = identity.createDiv({ cls: 'sws-project-data-error', attr: { role: 'alert' } });
  const goal = o.goal;
  const rules = d.projectPolicy?.statistics ?? [];
  const selected = record ? undefined : rules.find(rule => rule.id === selection.ruleId);
  title.setText(goal?.name ?? d.name);
  let date = record?.date ?? o.progressDate?.date ?? o.today;
  const dateLabel = t('projectGoals.date');
  const dates = identity.createDiv({ cls: 'sws-desk-actions sws-desk-record-dates', attr: { role: 'group', 'aria-label': dateLabel } });
  const navigateDate = (next: string, focusLabel: string) => {
    if (next > o.today || next === date) return;
    if (record) { record.navigateDate(next, focusLabel); return; }
    if (!o.guardAction()) return;
    o.progressDate?.select(next);
  };
  const moveDate = (days: number, label: string) => {
    const next = addDateOnlyDays(date, days);
    if (next) navigateDate(next, label);
  };
  const prevLabel = t('projectGoals.prev'), nextLabel = t('projectGoals.next');
  icon(dates, 'chevron-left', prevLabel, () => moveDate(-7, prevLabel));
  const pickerInput = projectDateField(dates, dateLabel);
  pickerInput.required = true;
  pickerInput.max = o.today;
  const pickerButton = dates.querySelector<HTMLButtonElement>('button.sws-sr-dates')!;
  pickerButton.classList.add('sws-project-record-date-trigger');
  pickerButton.addEventListener('click', event => { if (!o.guardAction()) event.preventDefault(); });
  pickerInput.addEventListener('change', () => {
    navigateDate(pickerInput.value, dateLabel);
    if (pickerInput.isConnected && pickerInput.value !== date) pickerInput.value = date;
  });
  const nextWeek = icon(dates, 'chevron-right', nextLabel, () => moveDate(7, nextLabel));
  const reset = icon(dates, 'sun', t('projectGoals.today'), () => {
    navigateDate(o.today, dateLabel);
    if (reset.disabled) pickerButton.focus({ preventScroll: true });
  });
  function updateDateControls() {
    pickerInput.value = date;
    nextWeek.disabled = addDateOnlyDays(date, 7)! > o.today;
    reset.disabled = date === o.today;
  }
  updateDateControls();
  header.append(o.tools);
  const upper = record ? section.createDiv('sws-record-upper') : undefined;
  const updateCalendar = record && renderProjectRecordCalendar(upper!, {
    date: record.date, today: o.today, validFrom: d.validFrom, series: days, scale, unit,
    scrollLeft: selection.recordCalendarScrollLeft,
    saveScrollLeft: left => { selection.recordCalendarScrollLeft = left; },
    select: day => { record.selectHeatmapDate(day); },
  });
  const daily = upper?.createDiv('sws-record-daily');
  if (record && daily) record.renderDay(daily, date);
  if (goal) {
    const summary = section.createDiv('sws-goal-summary');
    const amount = summary.createDiv('sws-goal-amount');
    amount.createEl('strong', { text: goal.value });
    amount.createSpan({ text: [goal.target ? '/ ' + goal.target : '', goal.unit].filter(Boolean).join(' ') });
    amount.createEl('small', { cls: goal.met ? 'is-met' : '', text: goal.detail });
    const factors = summary.createDiv('sws-goal-factors');
    if (goal.required) {
      const flag = factors.createSpan();
      setIcon(flag.createSpan(), 'flag');
      flag.createSpan({ text: t('projectGoals.required') });
    }
    factors.createSpan({ text: goal.share == null ? t('projectGoals.excluded')
      : t('projectGoals.share', { share: textNumber(goal.share * 100) + '%' }) });
  }
  const chart = section.createDiv('sws-desk-chart');
  const rangeHost = chart.createDiv('sws-desk-header sws-desk-chart-bar');
  const label = rangeHost.createEl('h4', { cls: 'sws-desk-record-chart-label', text: t(record ? 'projects.dataDesk.dailyBars' : 'projectGoals.trend') });
  if (record && unit) label.createSpan({ text: ' (' + unit + ')' });
  if (goal?.target) rangeHost.createSpan({ cls: 'sws-goal-key', text: t('chart.target', { value: goal.target }) + ' ' + goal.unit });
  const range = rangeHost.createDiv('sws-goal-range');
  const rangeItems = (record ? [7, 30] : [7, 14, 28]).map(n => ({ id: String(n), label: t('projectGoals.shortDays', { n }) }));
  const segments = projectSegments(range, t('projectGoals.period'), rangeItems,
    record ? selection.recordSpan === 'month' ? '30' : '7' : String(selection.statisticSpan ?? 14), id => {
      if (!o.guardAction()) {
        segments.set(record ? selection.recordSpan === 'month' ? '30' : '7' : String(selection.statisticSpan ?? 14));
        return;
      }
      if (record) {
        selection.recordSpan = id === '30' ? 'month' : 'week';
        selection.recordPin = undefined;
      } else selection.statisticSpan = Number(id) as TrendSpan;
      o.changeSpan();
      renderChart();
    });
  const chartContent = chart.createDiv('sws-desk-chart-content');
  const readings = record && new Map(days.map(p => [p.periodKey, { ...p, value: typeof p.value === 'number' ? p.value / scale : null }]));
  let disposePlot: (() => void) | undefined;
  function renderChart() {
    disposePlot?.();
    chartContent.replaceChildren();
    if (record) {
      const { end, length } = projectChartWindow(date, o.today, selection.recordSpan ?? 'week');
      const period = Array.from({ length }, (_, i) => readings?.get(addDateOnlyDays(end, i + 1 - length)!))
        .filter((point): point is NonNullable<typeof point> => point !== undefined);
      disposePlot = drawDeskChart(chartContent, period, end, length, unit, null, {
        anchorDate: record.date, canInspect: () => o.guardAction(), editable: day => record.canEditDay(day),
        pinnedDate: selection.recordPin?.sourceId === d.metricId ? selection.recordPin.date : undefined,
        renderReading: (host, date) => record.renderBubbleReading(host, date),
        setPinned: day => { selection.recordPin = day ? { sourceId: d.metricId, date: day } : undefined; },
      }).dispose;
    } else if (goal) {
      const span = selection.statisticSpan ?? 14;
      disposePlot = drawDeskChart(chartContent, goal.curve(span), date, span, goal.unit, goal.reference).dispose;
    }
  }
  renderChart();
  const editor = selected && o.editable ? createProjectDataDialog(host) : null;
  let ruleTrigger: HTMLElement | null = null;
  if (editor) {
    editor.dialog.classList.add('sws-desk-rule-dialog', 'sws-project-quick-editor', 'sws-project-setup-dialog');
    editor.dialog.addEventListener('close', () => {
      if (section.isConnected && o.flushDeferredRefresh()) restoreEditorFocus(ruleTrigger, host);
    });
  }
  function edit(trigger: HTMLElement, existing: ProjectStatistic) {
    if (!editor) return;
    const editBox = editor.body;
    editBox.replaceChildren();
    const fields = editBox.createDiv('sws-rule-fields has-multiple-fields');
    createProjectProperty(fields, t('projectGoals.source')).createSpan({ cls: 'sws-rule-unit', text: d.name });
    const composer = buildProjectStatisticFields(fields, () => ({ name: d.name, unit, scale }), existing);
    const error = editBox.createSpan({ cls: 'sws-project-data-error', attr: { role: 'alert' } });
    const footer = editBox.createDiv('sws-project-data-dialog-actions');
    const remove = icon(footer, 'trash-2', t('projectGoals.removeGoal'), () => {
      if (!host.ownerDocument.defaultView?.confirm(t('projectGoals.confirmRemove', { name: existing.name }))) return;
      persist(rules.filter(rule => rule.id !== existing.id));
    });
    remove.classList.add('is-danger');
    const submit = footer.createEl('button', { cls: 'mod-cta', text: t('projectGoals.save'), attr: { type: 'button' } });
    function persist(next: ProjectStatistic[]) {
      submit.disabled = remove.disabled = true;
      fields.inert = true;
      editor!.setBusy(true);
      error.empty();
      void o.saveRules(next).then(() => {
        editor!.close();
        o.refresh();
        restoreEditorFocus(ruleTrigger, host);
      }).catch(err => {
        error.setText(String(err));
        submit.disabled = remove.disabled = fields.inert = false;
        editor!.setBusy(false);
      });
    }
    submit.onclick = () => {
      try {
        const rule = composer.read(existing.id);
        persist(rules.map(r => r.id === existing.id ? rule : r));
      } catch (err) { error.setText(err instanceof Error ? err.message : String(err)); }
    };
    fields.onkeydown = event => {
      if (event.key === 'Enter' && !event.isComposing && !event.defaultPrevented &&
          (event.target as Element).matches('input:not([type=checkbox])')) {
        event.preventDefault();
        submit.click();
      }
    };
    ruleTrigger = trigger;
    editor.setBusy(false);
    editor.open(t('projectGoals.editGoal'), trigger, composer.focus);
  }
  let nameEvents: AbortController | undefined;
  function rename(current: string, save: (name: string) => Promise<void>) {
    if (!o.editable) return;
    title.empty();
    const prefix = t(record ? 'projectGoals.editSource' : 'projectGoals.editGoal') + ' · ';
    const label = t(record ? 'projectGoals.sourceName' : 'projectGoals.goalName');
    title.classList.add('has-title-field');
    const field = title.createSpan('sws-desk-title-box');
    const measure = field.createSpan({cls:'sws-desk-title-measure', attr:{'aria-hidden':'true'}});
    const input = field.createEl('input', { cls: 'sws-desk-title-field sws-desk-editor-input', attr: { type: 'text', maxlength: '80' } });
    let saving = false;
    function busy(value: boolean) {
      saving = value;
      if (value) input.setAttribute('aria-busy', 'true'); else input.removeAttribute('aria-busy');
      input.readOnly = value;
    }
    function submit() {
      if (saving || input.readOnly) return;
      const name = input.value.trim();
      if (!name) { titleError.setText(t('projectGoals.nameRequired')); input.focus(); return; }
      if (name === current) { cancelEdit(); return; }
      busy(true);
      void save(name).then(() => {
        if (!input.isConnected) return;
        busy(false); current = name; rest();
        o.refresh(); restoreEditorFocus(input, host);
      }).catch(err => {
        if (!input.isConnected) return;
        busy(false); titleError.setText(String(err)); input.focus();
      });
    }
    function rest() {
      nameEvents?.abort(); titleError.empty(); input.value = current; input.readOnly = true;
      delete field.dataset.editing;
      measure.setText(current);
      input.classList.remove('sws-desk-title-input'); input.setAttribute('aria-label', prefix + current);
      title.setAttribute('aria-label', current);
    }
    function abandon() {
      if (saving || input.readOnly || !input.isConnected) return;
      rest(); o.flushDeferredRefresh();
    }
    function cancelEdit() { abandon(); restoreEditorFocus(input, host); }
    function begin() {
      if (saving || (input.readOnly && record && !o.guardAction())) return false;
      if (!input.readOnly) return true;
      titleError.empty(); input.readOnly = false; input.classList.add('sws-desk-title-input');
      field.dataset.editing = '';
      input.setAttribute('aria-label', label);
      nameEvents = new AbortController();
      title.ownerDocument.addEventListener('pointerdown', e => { if (!title.contains(e.target as Node)) abandon(); }, { capture: true, signal: nameEvents.signal });
      title.addEventListener('focusout', e => { if (!title.contains(e.relatedTarget as Node | null)) abandon(); }, { signal: nameEvents.signal });
      return true;
    }
    // Keep the same input under the pointer while the browser places the caret.
    input.onclick = () => { begin(); };
    input.onkeydown = e => {
      if (e.isComposing || e.key === 'Process' || saving) return;
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (input.readOnly) begin(); else submit(); }
      else if (e.key === 'Escape' && !input.readOnly) { e.preventDefault(); e.stopPropagation(); cancelEdit(); }
    };
    rest();
  }
  if (goal && !selected) rename(goal.name, name => o.renameLegacy(name));
  else if (selected) rename(selected.name, name => o.saveRules(rules.map(rule => rule.id === selected.id ? { ...rule, name } : rule)));
  else if (o.renameMetric) rename(d.name, o.renameMetric);
  if (goal) {
    const links = section.createDiv('sws-goal-links');
    const openEdit = (trigger: HTMLElement) => {
      if (!o.editable || !o.guardAction()) return;
      if (selected && editor) edit(trigger, selected);
      else o.manageMetric?.(trigger);
    };
    if (o.editable) {
      const menu = createProjectActionMenu(identity, t('projectGoals.goalMenu'));
      menu.trigger.classList.add('sws-goal-more');
      const action = (glyph: string, text: string, run: () => void) => {
        const item = icon(menu.panel, glyph, text, run);
        item.classList.remove('sws-project-data-tool');
        item.createSpan({ text });
        return item;
      };
      action('pencil', t('projectGoals.editGoal'), () => openEdit(menu.trigger));
      if (o.openProgress) action('sliders-horizontal', t('projectGoals.adjust'), o.openProgress);
      if (o.removeGoal) {
        menu.panel.createEl('hr');
        const remove = action('trash-2', t('projectGoals.removeGoal'), () => {
          if (!o.guardAction() || !host.ownerDocument.defaultView?.confirm(t('projectGoals.confirmRemove', { name: goal.name }))) return;
          remove.disabled = true;
          void o.removeGoal!().then(o.refresh).catch(error => { remove.disabled = false; new Notice(String(error)); });
        });
        remove.classList.add('is-danger');
      }
    }
    const link = (label: string, value: string, action: string, glyph: string) => {
      const row = links.createEl('button', { cls: 'sws-goal-link', attr: { type: 'button' } });
      row.createSpan({ text: label });
      row.createEl('strong', { text: value });
      const end = row.createSpan({ text: action });
      if (action) setIcon(end.createSpan(), glyph);
      return row;
    };
    const condition = link(t('projectGoals.condition'), goal.condition, o.editable ? t('projectGoals.edit') : t('projectGoals.readOnly'), 'pencil');
    condition.disabled = !o.editable;
    condition.onclick = () => openEdit(condition);
    const reading = days.find(day => day.periodKey === date && day.observationCount > 0);
    const current = typeof reading?.value === 'number' ? formatProjectDeskRecord(d, reading.value)
      : t(o.historyUnavailable ? 'projects.dataDesk.historyUnavailable' : 'projects.dataDesk.unrecorded');
    const source = link(t('projectGoals.source'), d.name + ' · ' + current, t('projectGoals.goRecord'), 'arrow-up-right');
    source.onclick = o.goRecord;
  }
  return {
    updateRecordDate(next: string, fromHeatmap: boolean) {
      if (!record) return;
      date = record.date = next;
      updateCalendar?.(date, !fromHeatmap);
      if (daily) { daily.empty(); record.renderDay(daily, date); }
      updateDateControls();
      renderChart();
    },
    dispose() { nameEvents?.abort(); disposePlot?.(); },
  };
}
