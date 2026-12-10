import { t } from '../i18n/messages';
import { projectChartWindow } from '../data/project-record-calendar';
import { ruleSentence, projectStatisticMethodName } from './project-rule-composer';
import { buildProjectStatisticFields } from './project-data-setup';
import { renderProjectRecordCalendar } from './project-record-calendar';
import { formatProjectReadingNumber as textNumber } from './project-reading-format';
import { Notice, setIcon } from 'obsidian';
import type { MetricDefinition, MetricObservation, MetricPeriodValue } from '../todo/metric-evaluator';
import { localDateAt } from '../todo/metric-evaluator';
import {
  projectStatisticSeries,
  type ProjectStatistic,
} from '../data/project-statistics';
import { drawDeskChart } from './project-data-desk-chart';
import { addDateOnlyDays } from '../utils/date';
import { openSharedDatePicker, type SharedDatePickerHandle } from './shared-date-picker';
import { createProjectDataDialog, createProjectProperty } from './project-data-controls';

export interface DataDeskSelection {
  ruleId?: string;
  statisticSpan?: 'week' | 'month';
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
  projectTools?: HTMLElement;
  projectMenu?: HTMLElement;
  editable: boolean;
  historyUnavailable: boolean;
  renameLegacy(name: string): Promise<void>;
  legacy?: {
    name: string;
    method: string;
    target: number | null;
    unit: string;
    curve(end: string, span: number): MetricPeriodValue[];
  };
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
  return d.measurement === 'duration' ? textNumber(value / 60) + ' 分钟'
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
    if (pending.has(writeKey)) { new Notice(`${date} 的读数正在保存，请稍候。`); return; }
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
        if (explicit) preview.setText('请输入有效数字。');
        else cancel(false);
        return;
      }
      if (needsExplicitConfirm && !explicit) { cancel(false); return; }
      if (pending.has(writeKey)) { preview.setText(`${date} 的读数正在保存，请稍候。`); return; }
      // A different day may advance the same metric's event heads without
      // changing this draft's base. A same-day change requires re-confirmation.
      const latest = o.currentRecordSource(date);
      if (!latest) { preview.setText('指标或期限已更新；请取消后重新打开再录入。'); input.focus(); return; }
      const current = activeProjectDayRecords(latest, date, d);
      if (!isSingleManualReading(current)) { preview.setText('该日读数已变化，请取消后在记录页核对该日读数。'); input.focus(); return; }
      if (current[0]?.observationId !== expected?.observationId) {
        expected = current[0];
        needsExplicitConfirm = true;
        const baseReading = typeof expected?.value === 'number' ? expected.value : null;
        const confirmedValue = baseReading === null ? t('projects.dataDesk.unrecorded') : formatProjectDeskRecord(d, baseReading);
        const mergedValue = formatProjectDeskRecord(d, next());
        preview.setText(`该日已更新为 ${confirmedValue}。本次将保存 ${mergedValue}，请核对后按 Enter 保存。`);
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
        if (!row.isConnected || !line.isConnected) { new Notice(`${d.name} · ${date} 读数未确认保存：${String(err)}`); return; }
        write = undefined;
        refreshReading();
        const hadFocus = slot.contains(row.ownerDocument.activeElement);
        line.dataset.editing = ''; line.dataset.expand = '';
        input.readOnly = false;
        input.value = String(value / scale);
        input.setAttribute('aria-label', t('projects.dataDesk.newDailyValue'));
        slot.classList.add('is-editing');
        needsExplicitConfirm = true;
        preview.setText(`未保存 · ${String(err)}`);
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
    if (!line.hasAttribute('data-editing') && !['Tab', 'Escape'].includes(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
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
  const actions = o.projectTools ?? identity.createDiv('sws-desk-actions');
  const rules = d.projectPolicy?.statistics ?? [];
  const selected = record || o.legacy ? undefined : rules.find(rule => rule.id === selection.ruleId);
  title.setText(o.legacy?.name ?? selected?.name ?? d.name);
  let date = record?.date ?? o.progressDate?.date ?? o.today;
  const dateLabel = record ? '记录日期' : '指标日期';
  const dateControlLabel = `选择${dateLabel}`;
  const dates = identity.createDiv({ cls: 'sws-desk-actions sws-desk-record-dates', attr: { role: 'group', 'aria-label': dateLabel } });
  let picker: SharedDatePickerHandle | undefined;
  const navigateDate = (next: string, focusLabel: string) => {
    if (next > o.today || next === date) return;
    if (record) { record.navigateDate(next, focusLabel); return; }
    if (!o.guardAction()) return;
    date = next;
    o.progressDate?.select(next);
    updateDateControls();
    renderChart();
    // Pressing next can disable itself on arrival, so keep focus in the date controls.
    if (dates.ownerDocument.activeElement !== pickerButton && nextWeek.disabled && focusLabel === nextLabel)
      pickerButton.focus({ preventScroll: true });
  };
  const moveDate = (days: number, label: string) => {
    const next = addDateOnlyDays(date, days);
    if (next) navigateDate(next, label);
  };
  const prevLabel = '跳转至前一周', nextLabel = '跳转至后一周';
  icon(dates, 'chevron-left', prevLabel, () => moveDate(-7, prevLabel));
  const pickerButton = dates.createEl('button', { cls: 'sws-project-record-date-trigger', attr: { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' } });
  setIcon(pickerButton.createSpan(), 'calendar');
  const dateText = pickerButton.createSpan();
  pickerButton.onclick = () => {
    if (picker) { picker.dispose(); return; }
    if (!o.guardAction()) return;
    pickerButton.setAttribute('aria-expanded', 'true');
    picker = openSharedDatePicker({ anchor: pickerButton, currentDate: date, maxDate: o.today, clearLabel: false,
      dateInputLabel: `输入${dateLabel}`,
      onClose: () => { picker = undefined; pickerButton.setAttribute('aria-expanded', 'false'); },
      onConfirm: value => { if (value) navigateDate(value, dateControlLabel); },
    });
  };
  const nextWeek = icon(dates, 'chevron-right', nextLabel, () => moveDate(7, nextLabel));
  const reset = icon(dates, 'sun', '回到今天', () => {
    navigateDate(o.today, dateControlLabel);
    if (reset.disabled) pickerButton.focus({ preventScroll: true });
  });
  const dayLabel = (day: string) => day.replaceAll('-', '/');
  function updateDateControls() {
    dateText.setText(dayLabel(date));
    pickerButton.setAttribute('aria-label', `${dateControlLabel}：${dayLabel(date)}`);
    nextWeek.disabled = addDateOnlyDays(date, 7)! > o.today;
    reset.disabled = date === o.today;
  }
  updateDateControls();
  if (o.projectTools) header.append(o.projectTools);
  const updateCalendar = record && renderProjectRecordCalendar(section, {
    date: record.date, today: o.today, validFrom: d.validFrom, series: days, scale, unit,
    scrollLeft: selection.recordCalendarScrollLeft,
    saveScrollLeft: left => { selection.recordCalendarScrollLeft = left; },
    select: day => { record.selectHeatmapDate(day); },
  });
  const chart = section.createDiv('sws-desk-chart');
  if (record) {
    const rangeHost = chart.createDiv('sws-desk-header sws-desk-chart-bar');
    const label = rangeHost.createEl('h4', { cls: 'sws-desk-record-chart-label', text: t('projects.dataDesk.dailyBars') });
    if (unit) label.createSpan({ text: `（${unit}）` });
  }
  const activeRange = () => (record ? selection.recordSpan : selection.statisticSpan) ?? 'week';
  const otherRange = () => activeRange() === 'week' ? 'month' : 'week';
  const rangeGlyph = () => activeRange() === 'week' ? 'calendar-range' : 'calendar-days';
  let shownGlyph = rangeGlyph();
  const rangeControl = icon(dates, shownGlyph, '', () => {
    if (!o.guardAction()) return;
    const next = otherRange();
    if (record) {
      selection.recordSpan = next;
      selection.recordPin = undefined;
    } else selection.statisticSpan = next;
    renderChart();
  });
  const labelRange = (range: 'week' | 'month') => range === 'week' ? t('projects.dataDesk.days', { days: 7 }) : t('projects.dataDesk.days', { days: 30 });
  const chartContent = chart.createDiv('sws-desk-chart-content');
  const readings = record && new Map(days.map(p => [p.periodKey, { ...p, value: typeof p.value === 'number' ? p.value / scale : null }]));
  let disposePlot: (() => void) | undefined;
  function renderChart() {
    disposePlot?.();
    disposePlot = undefined;
    chartContent.replaceChildren();
    const {end:chartEnd, length:span} = projectChartWindow(date, o.today, activeRange());
    const rangeLabel = t('projects.dataDesk.chartRange', {
      chart: t(record ? 'projects.dataDesk.dailyBars' : 'projects.dataDesk.metricProgress'),
      current: labelRange(activeRange()),
      next: labelRange(otherRange()),
    });
    rangeControl.title = rangeLabel;
    rangeControl.setAttribute('aria-label', rangeLabel);
    const rangeIcon = rangeGlyph();
    if (shownGlyph !== rangeIcon) {
      rangeControl.replaceChildren();
      setIcon(rangeControl, rangeIcon);
      shownGlyph = rangeIcon;
    }
    if (record) {
      const period = Array.from({ length: span }, (_, i) => readings?.get(addDateOnlyDays(chartEnd, i + 1 - span)!))
        .filter((point): point is NonNullable<typeof point> => point !== undefined);
      disposePlot = drawDeskChart(chartContent, period,
        chartEnd, span, unit, null, {
          anchorDate: record.date, canInspect: () => o.guardAction(), editable: date => record.canEditDay(date),
          pinnedDate: selection.recordPin?.sourceId === d.metricId ? selection.recordPin.date : undefined,
          renderReading: (host, date) => record.renderBubbleReading(host, date),
          setPinned: day => { selection.recordPin = day ? { sourceId: d.metricId, date: day } : undefined; },
        }).dispose;
    } else if (o.legacy) {
      const legacy = o.legacy;
      const w = d.window;
      const scope = w.kind === 'rolling-days' ? `近 ${w.days} 天`
        : w.kind === 'calendar-weeks' ? `近 ${w.weeks} 个自然周${w.excludeCurrent ? '（不含本周）' : ''}`
        : w.kind === 'schedule-periods' ? `最近 ${w.count} 个采样周期` : '全部历史';
      const comparator = effectiveProjectMetricComparator(d);
      const predicate = comparator === '>=' ? '≥' : comparator === '<=' ? '≤' : comparator;
      showPrinciple(legacy.method, scope + ' · ' + (d.projectPolicy?.missing === 'require-complete' ? '要求完整采样' : '允许缺测') +
        (legacy.target === null || comparator === 'none' ? '' : ` · 目标 ${predicate} ${textNumber(legacy.target)} ${legacy.unit}`));
      disposePlot = drawDeskChart(chartContent, legacy.curve(chartEnd, span), chartEnd, span, legacy.unit, comparator === 'none' ? null : legacy.target).dispose;
    } else if (selected) {
      const dates = Array.from({ length: span }, (_, i) => addDateOnlyDays(chartEnd, i + 1 - span)!)
        .filter(date => date >= d.validFrom && (!d.validUntil || date <= d.validUntil));
      const curve = projectStatisticSeries(selected, days, dates);
      const last = curve.find(p => p.periodKey === chartEnd);
      const suffix = unit + (selected.method === 'daily-average' ? t('projects.dataDesk.perDay')
        : selected.method === 'weekly-average' ? t('projects.dataDesk.perWeek') : '');
      showPrinciple(projectStatisticMethodName(selected.method), ruleSentence(selected, scale, unit) +
        (last?.provisional ? ' · ' + t('projects.dataDesk.provisional', {
          observed: last.observedDays,
          expected: selected.windowDays ?? 0,
        }) : last?.achieved === true ? ' · ' + t('projects.dataDesk.achieved') : ''));
      disposePlot = drawDeskChart(chartContent, curve.map(p => ({ ...p, value: typeof p.value === 'number' ? p.value / scale : null })),
        chartEnd, span, suffix, selected.target === null ? null : selected.target / scale).dispose;
    }
  }
  function showPrinciple(method: string, description: string) {
    chartContent.createDiv({ cls: 'sws-desk-rule-caption', text: description, attr: { title: d.name + ' · ' + method } });
  }
  renderChart();
  const editor = selected && o.editable ? createProjectDataDialog(host) : null;
  let manage: HTMLButtonElement | undefined;
  if (o.manageMetric || (selected && editor)) {
    const label = record ? '管理数据源' : '管理指标';
    const button = icon(actions, 'sliders-horizontal', label, () => {
      if (!o.guardAction()) return;
      if (selected && editor) edit(button, selected);
      else o.manageMetric?.(button);
    });
    manage = button;
    actions.prepend(manage);
    manage.setAttribute('aria-haspopup', 'dialog');
  }
  if (!actions.childElementCount) actions.remove();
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
    createProjectProperty(fields, '数据源').createSpan({ cls: 'sws-rule-unit', text: d.name });
    const composer = buildProjectStatisticFields(fields, () => ({ name: d.name, unit, scale }), existing);
    const error = editBox.createSpan({ cls: 'sws-project-data-error', attr: { role: 'alert' } });
    const footer = editBox.createDiv('sws-project-data-dialog-actions');
    const remove = icon(footer, 'trash-2', '删除指标', () => {
      if (!host.ownerDocument.defaultView?.confirm(`删除「${existing.name}」？原始记录和其他指标不变。`)) return;
      persist(rules.filter(rule => rule.id !== existing.id));
    });
    remove.classList.add('is-danger');
    const submit = footer.createEl('button', { cls: 'mod-cta', text: '保存', attr: { type: 'button' } });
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
        const rule = composer.read(existing.id, existing.name);
        persist(rules.map(r => r.id === existing.id ? rule : r));
      } catch (err) { error.setText(err instanceof Error ? err.message : String(err)); }
    };
    composer.focus.onkeydown = event => {
      if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); submit.click(); }
    };
    ruleTrigger = trigger;
    editor.setBusy(false);
    editor.open('编辑指标', trigger, composer.focus);
  }
  let nameEvents: AbortController | undefined;
  function rename(current: string, save: (name: string) => Promise<void>) {
    if (!o.editable) return;
    title.empty();
    const prefix = record ? '重命名数据源：' : '重命名统计项：';
    const label = record ? '数据源名称' : '统计项名称';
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
      if (!name) { titleError.setText('请输入名称。'); input.focus(); return; }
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
  if (o.legacy) rename(o.legacy.name, name => o.renameLegacy(name));
  else if (selected) rename(selected.name, name => o.saveRules(rules.map(rule => rule.id === selected.id ? { ...rule, name } : rule)));
  else if (o.renameMetric) rename(d.name, o.renameMetric);
  const menu = o.projectMenu;
  const menuSummary = menu?.parentElement?.querySelector<HTMLElement>('summary');
  const editRule = selected && editor && menu && menuSummary ? menu.createEl('button', {
    text: '编辑指标', attr: {type:'button', 'aria-haspopup':'dialog'},
  }) : null;
  if (editRule && selected && menuSummary) {
    // Let the existing menu dismiss and restore its trigger before the dialog takes focus.
    editRule.onclick = () => queueMicrotask(() => { if (section.isConnected) edit(menuSummary, selected); });
  }
  return {
    updateRecordDate(next: string, fromHeatmap: boolean) {
      if (!record) return;
      picker?.dispose();
      date = record.date = next;
      updateCalendar?.(date, !fromHeatmap);
      updateDateControls();
      renderChart();
    },
    dispose() { manage?.remove(); picker?.dispose(); nameEvents?.abort(); rangeControl.remove(); editRule?.remove(); disposePlot?.(); },
  };
}
