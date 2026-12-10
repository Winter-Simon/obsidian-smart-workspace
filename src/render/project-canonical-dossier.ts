import { t } from "../i18n/messages";
import { isRendererRecord } from "../utils/desktop-runtime";
import { handleAsyncAction } from "../ui/async-action";
import { buildProjectSourceFields, buildProjectStatisticFields, createProjectSetupDialog } from './project-data-setup';
import {createSplitHandle} from './split';
import { projectHasOriginalStatistic, projectStatisticSeries, statisticComparator, type ProjectStatistic } from '../data/project-statistics';
import { projectRailProgress, projectRailProgressLabel } from '../data/project-rail-progress';
import { canEditProjectDay, effectiveProjectMetricComparator, formatProjectDeskRecord, renderProjectDataDesk, renderProjectDayRecord, type DataDeskRecordView, type DataDeskSelection, type ProjectDayRecordSource } from "./project-data-desk";
import { focusMetricObservations, projectFocusSeconds } from "../todo/project-focus-metric";
import { renderDailyProjectMetricTrend } from "./project-metric-chart";
import { addDateOnlyDays } from "../utils/date";
import { type App, Notice, setIcon } from 'obsidian';
import type SmartHomepagePlugin from '../main';
import type { ProjectItem } from '../data/projects';
import type { MetricDefinition, MetricObservation } from '../todo/metric-evaluator';
import type { MetricAggregateState } from '../todo/transactions';
import type { FocusSession } from '../focus/types';
import { FocusStore } from '../focus/store';
import { localDateAt, localDateNoon, metricProgressDirection, projectMetricSampleDue, type MetricAggregate, type MetricComparator } from '../todo/metric-evaluator';
import { evaluateProjectMetric, effectiveProjectMetricDefinition, phaseOneProjectMetrics, projectCompletionBlockers, projectPlanUsesLegacyTodoCompletionRule, projectMetricTerm, projectMetricDisplayValue, projectMetricUnit, PROJECT_METRIC_ZONE } from '../todo/project-metric-phase1';
import { newProjectMetric, type ProjectMetricPreset } from '../todo/quantity-metric';
import { bindProjectMetadata } from '../todo/project-metadata-adapter';
import { mountCanonicalProjectPanel, type ProjectExecutionFocusOptions } from './project-canonical-panel';
import type { TodoWorkspacePresenter } from './todo-workspace-presenter';
import type { ProjectWorkspaceData } from '../data/workspace';
import type { ProjectProgressPlan } from '../data/project-storage';
import { evaluateProjectProgressPlan } from '../todo/project-progress-plan';
import { projectMetricDailySeries, type ProjectMetricRangeDays } from '../data/project-metric-chart';
import { createProjectDataChoice, createProjectDataDialog, createProjectDataPopover, createProjectJudgment, createProjectProperty } from './project-data-controls';
import type { TodoChild } from '../todo/model';
const legacyAggregateLabel = (d: MetricDefinition) => ({
  sum: '累计', average: d.projectPolicy?.bucket === 'week' ? '周均' : '日均', latest: '最近值',
  min: '最小值', max: '最大值', all: '全部满足', any: '任一满足',
})[d.windowAggregate];

interface MetricDraft { date: string; value: string; note: string; correction: string }
interface PendingMetricRecord { observation: MetricObservation; heads: string[] }
const metricDrafts = new WeakMap<TodoWorkspacePresenter, Map<string, MetricDraft>>();
const pendingMetricRecords = new WeakMap<TodoWorkspacePresenter, Map<string, PendingMetricRecord>>();

interface ProjectDataViewPrefs { range: ProjectMetricRangeDays; metricId?: string; }
const PROJECT_DATA_PREFS = "sws:sw043:project-data:";
function saveViewPreference(app: App, key: string, value: unknown): void {
  try { app.saveLocalStorage(key, value); } catch { /* preference only */ }
}

function loadViewPreference(app: App, doc: Document, key: string): unknown {
  try {
    const saved: unknown = app.loadLocalStorage(key);
    if (saved != null) return saved;
    // Import this key on first use. Older installations used unscoped browser storage.
    const raw = doc.defaultView?.localStorage.getItem(key);
    if (raw == null) return null;
    const legacy: unknown = JSON.parse(raw);
    saveViewPreference(app, key, legacy);
    return legacy;
  } catch {
    return null;
  }
}

function readProjectDataPrefs(app: App, doc: Document, key: string): ProjectDataViewPrefs {
  const saved = loadViewPreference(app, doc, key);
  if (!isRendererRecord(saved)) return { range: 30 };
  return {
    range: saved.range === 7 || saved.range === 14 || saved.range === null ? saved.range : 30,
    metricId: typeof saved.metricId === "string" ? saved.metricId : undefined,
  };
}

/** Reuses the existing formal 1.2.17 dossier header, tabs and overview grid.
 * This optional adapter consumes an already-established canonical Runtime.
 * It MUST NOT instantiate or switch Todo writers, repair Project IDs, or
 * read the old Project checklist as active Todo facts. */
export async function renderCanonicalProjectDossier(
  plugin: SmartHomepagePlugin, parent: HTMLElement, project: ProjectItem,
  presenter: TodoWorkspacePresenter, workspaceData?: ProjectWorkspaceData,
  focus: ProjectExecutionFocusOptions = {},
  options: { metricsOnly?: boolean; showMetrics?: boolean; readOnly?: boolean; initialMetricId?: string; v3?: boolean; actionsHost?: HTMLElement; projectTools?: HTMLElement; onDataViewReady?: (toggle: () => void) => void;
    onDataViewChange?: (view: 'record' | 'progress') => void } = {},
): Promise<() => void> {
  const data = workspaceData ?? await plugin.ensureProjectWorkspaceData();
  const doc = parent.ownerDocument;
  const binding = bindProjectMetadata(data.projects).find(value => value.metadata.file.path === project.file.path);
  const canWriteMetrics = Boolean(binding?.projectId && presenter.runtime.createMetric && !options.readOnly && !presenter.runtime.metricWritesDisabled);
  const v3 = options.v3 === true;
  const prefsKey = PROJECT_DATA_PREFS + `${project.file.path}|${binding?.projectId ?? "unbound"}`;
  const prefs = readProjectDataPrefs(plugin.app, doc, prefsKey);
  let selectedMetricId = options.initialMetricId ?? prefs.metricId;
  const savePrefs = () => saveViewPreference(plugin.app, prefsKey, { ...prefs, metricId: selectedMetricId });
  let projectProgressPlan: ProjectProgressPlan = structuredClone(project.phaseOnePlan?.version === 1 || project.phaseOnePlan?.version === 2
    ? project.phaseOnePlan : { version: 1, members: [] });
  const root = parent.createDiv(options.metricsOnly ? `sws-project-v4-data${v3 ? " is-v3" : ""}` : 'sws-project-v4-execution');
  let disposeMetricLayout = () => {};
  if (options.showMetrics !== false) {
  const metricSection = root.createDiv('sws-p3-project-metric-section');
  const actionsHost = options.v3 ? (options.actionsHost ?? metricSection.createDiv('sws-project-v3-data-tools')) : null;
  const metricHeader = v3 ? null : metricSection.createDiv('sws-p3-project-metric-header');
  if (metricHeader) metricHeader.createEl('h3', { text: '项目指标' });
  const metricAdd = canWriteMetrics
    ? (actionsHost ?? metricHeader)!.createEl('button', { cls: v3 ? 'sws-project-data-tool' : '', attr: { type: 'button', 'aria-label': '添加项目指标', title: '添加项目指标' } })
    : null;
  if (metricAdd) setIcon(metricAdd, 'plus');
  const focusTotal = (metricHeader ?? metricSection).createDiv({ cls: v3 ? 'sws-metric-focus-total is-hidden' : 'sws-metric-focus-total' });
  if (metricAdd && !v3) metricHeader!.append(metricAdd);
  const settingsAction = v3 && canWriteMetrics ? actionsHost!.createEl('button', { cls: 'sws-project-progress-action', attr: { type: 'button', 'aria-label': '项目进度构成', title: '项目进度构成', 'aria-haspopup': 'dialog' } }) : null;
  if(settingsAction){setIcon(settingsAction.createSpan(),'sliders-horizontal');settingsAction.createSpan({text:'项目进度构成'});actionsHost?.prepend(settingsAction);}
  let refreshAfterDialog = false;
  const metricEditor = v3 && canWriteMetrics ? createProjectDataDialog(root) : null;
  metricEditor?.dialog.classList.add('sws-project-quick-editor', 'sws-metric-quick-editor');
  const setup = metricEditor ? createProjectSetupDialog(root, () => {
    if (refreshAfterDialog) renderMetrics();
  }) : null;
  const createForm = (metricEditor?.body ?? metricSection).createEl('form', { cls: 'sws-p3-project-metric-create' });
  createForm.hidden = !metricEditor;
  const choice = (host: HTMLElement, label: string, choices: readonly (readonly [string, string])[]) =>
    createProjectDataChoice(host, label, choices);
  const presetGroup = createForm.createDiv({ cls: 'sws-p3-capture-mode', attr: { role: 'group', 'aria-label': '指标类型' } });
  const presets: ProjectMetricPreset[] = ['quantity', 'period', 'focus'];
  const presetLabels: Record<ProjectMetricPreset, string> = { quantity: '数量', period: '评分或测量', focus: '专注时长' };
  let selectedPreset: ProjectMetricPreset = 'quantity';
  let editingDefinition: MetricDefinition | null = null;
  const presetBadge = metricEditor ? createForm.createSpan({ cls: 'sws-metric-type-badge', attr: { hidden: '' } }) : null;
  const presetButtons = new Map<ProjectMetricPreset, HTMLButtonElement>();
  for (const preset of presets) {
    const option = presetGroup.createEl('button', { text: presetLabels[preset], attr: { type: 'button', 'aria-pressed': String(preset === selectedPreset) } });
    option.classList.toggle('is-active', preset === selectedPreset);
    option.addEventListener('click', () => { if (editingDefinition) return; selectedPreset = preset; for (const [key, button] of presetButtons) {
      button.classList.toggle('is-active', key === preset); button.setAttribute('aria-pressed', String(key === preset)); }
      unitInput.hidden = preset === 'focus'; unitInput.value = preset === 'focus' ? '分钟' : unitInput.value || (preset === 'quantity' ? '个' : '次');
      if (preset === 'period' && baselineInput.value === '0') baselineInput.value = '';
      else if (preset !== 'period' && !baselineInput.value.trim()) baselineInput.value = '0';
      samplingSelect.value = preset === 'period' ? 'daily' : 'none';
      aggregateSelect.value = preset === 'period' ? 'latest' : 'sum';
      missingInput.checked = preset === 'period';
      presetSelectSync();
    });
    presetButtons.set(preset, option);
  }
  const presetSelectSync = (): void => {
    unitInput.hidden = selectedPreset === 'focus';
    unitInput.value = selectedPreset === 'focus' ? '分钟' : unitInput.value || (selectedPreset === 'quantity' ? '个' : '次');
    weekdays.hidden = samplingSelect.value !== 'weekly';
    intervalInput.hidden = samplingSelect.value !== 'interval';
    unitInput.readOnly = Boolean(editingDefinition);
    if (legacyUnitValue) legacyUnitValue.hidden = selectedPreset !== 'focus';
    const sourceOnly = v3 && (!editingDefinition || effectiveProjectMetricComparator(editingDefinition) === 'none');
    targetInput.hidden = directionRow.hidden = aggregateRow.hidden = sourceOnly;
    if (v3) {
      goalRow.hidden = !editingDefinition;
      legacyRuleRow!.hidden = sourceOnly;
      if (legacyTargetField) legacyTargetField.parentElement!.hidden = legacyBaselineField!.parentElement!.hidden = sourceOnly;
    }
    targetInput.required = !sourceOnly;
    baselineInput.required = !sourceOnly && editingDefinition?.baseline !== null;
    (additionalRules?.root ?? advanced!).hidden = sourceOnly && !editingDefinition;

    presetGroup.hidden = Boolean(editingDefinition);
    if (presetBadge) {
      presetBadge.hidden = !editingDefinition;
      presetBadge.setText(presetLabels[selectedPreset]);
    }
    weekdays.querySelectorAll<HTMLInputElement>('input').forEach(checkbox => { checkbox.checked = selectedWeekdays.has(Number(checkbox.value)); });
  };
  const nameInput = createForm.createEl('input', { cls: v3 ? 'sws-metric-name-field' : '', attr: { type: 'text', maxlength: '80', placeholder: '指标名称', 'aria-label': '指标名称', required: 'true' } });
  if (v3) {
    createForm.classList.add('sws-metric-setup');
    const identity = createForm.createDiv('sws-metric-editor-identity');
    identity.append(nameInput);
    if (presetBadge) identity.append(presetBadge);
    createForm.prepend(identity);
  }
  const goalRow = createForm.createDiv('sws-project-metric-field-row');
  const targetInput = goalRow.createEl('input', { attr: { type: 'number', step: 'any', placeholder: '目标值', 'aria-label': '目标值', required: 'true' } });
  const unitInput = goalRow.createEl('input', { attr: { type: 'text', maxlength: '24', value: '个', placeholder: '单位', 'aria-label': '单位' } });
  const directionRow = createForm.createDiv('sws-project-metric-field-row');
  const comparatorSelect = createProjectJudgment(directionRow);
  const baselineInput = directionRow.createEl('input', { type: 'number', attr: { step: 'any', placeholder: '初始值', 'aria-label': '初始值', required: 'true' } });
  const samplingDetails = createForm.createEl('details', { cls: 'sws-p3-metric-advanced' });
  samplingDetails.hidden = v3; // Existing sampling policy round-trips without exposing sampling controls here.
  if (!v3) samplingDetails.createEl('summary', { text: '采样设置' });
  const samplingRow = samplingDetails.createDiv('sws-project-metric-field-row');
  const samplingSelect = choice(samplingRow, '采样频率', [['none', '不限采样'], ['daily', '每天'], ['weekly', '每周'], ['interval', '每隔 N 天']]);
  const intervalInput = samplingRow.createEl('input', { attr: { type: 'number', min: '1', max: '365', step: '1', value: '2', 'aria-label': '采样间隔天数' } });
  samplingSelect.addEventListener('change', () => {
    presetSelectSync();
  });
  const weekdays = samplingDetails.createDiv({ cls: 'sws-p3-metric-weekdays', attr: { role: 'group', 'aria-label': '每周采样日' } });
  const selectedWeekdays = new Set([1, 3, 5]);
  for (const [day, label] of [[0, '日'], [1, '一'], [2, '二'], [3, '三'], [4, '四'], [5, '五'], [6, '六']] as const) {
    const check = weekdays.createEl('label'); const input = check.createEl('input', { attr: { type: 'checkbox', value: String(day) } });
    input.checked = selectedWeekdays.has(day); check.append(doc.createTextNode(label)); input.addEventListener('change', () => input.checked ? selectedWeekdays.add(day) : selectedWeekdays.delete(day));
  }
  const aggregateRow = createForm.createDiv('sws-project-metric-field-row');
  const aggregateSelect = choice(aggregateRow, '统计方式', [['sum', '总和'], ['average', '平均'], ['max', '最大值'], ['min', '最小值'], ['latest', '最新值'], ['all', '全部满足'], ['any', '任一满足']]);
  const additionalRules = v3 ? createProjectDataPopover(createForm, 'sws-project-extra-rules', 330) : null;
  additionalRules?.root.classList.add('sws-project-extra-trigger');
  additionalRules?.caption.setText('更多规则');
  const advanced = v3 ? null : createForm.createEl('details', { cls: 'sws-p3-metric-advanced' });
  advanced?.createEl('summary', { text: '高级统计设置' });
  const advancedFields = (additionalRules?.panel ?? advanced!).createDiv('sws-project-editor-advanced-fields');
  const extraField = (title: string) => v3 ? createProjectProperty(advancedFields, title) : advancedFields;
  const windowSelect = choice(advancedFields, '统计范围', [
    ['all', '全部记录'], ['days', '滚动天数'], ['this-week', '当前自然周'], ['weeks', '最近自然周（含本周）'], ['complete-weeks', '最近已结束自然周'], ['periods', '最近采样周期'],
  ]);
  const windowCount = advancedFields.createEl('input', { type: 'number', attr: { min: '1', step: '1', value: '7', 'aria-label': '窗口长度' } });
  const syncWindow = () => { windowCount.hidden = ['all', 'this-week'].includes(windowSelect.value); };
  windowSelect.addEventListener('change', syncWindow);
  syncWindow();
  const independentLabel = advancedFields.createEl('label', { text: '独立期限' });
  const independentInput = independentLabel.createEl('input', { type: 'checkbox' });
  const startInput = extraField('起始日期').createEl('input', { type: 'date', attr: { 'aria-label': '指标起始日期' } });
  const endInput = extraField('截止日期').createEl('input', { type: 'date', attr: { 'aria-label': '指标截止日期' } });
  const syncTerm = () => {
    for (const field of [startInput, endInput]) (v3 ? field.parentElement!.parentElement! : field).hidden = !independentInput.checked;
  };
  independentInput.addEventListener('change', syncTerm);
  syncTerm();
  const missingLabel = advancedFields.createEl('label', { text: '要求完整采样' });
  const missingInput = missingLabel.createEl('input', { type: 'checkbox' });
  missingLabel.hidden = v3;
  const perWeekLabel = advancedFields.createEl('label', { text: '按自然周归并' });
  const perWeekInput = perWeekLabel.createEl('input', { type: 'checkbox' });
  const streakInput = extraField('连续达标日数').createEl('input', { type: 'number', attr: { min: '1', step: '1', value: '1', 'aria-label': '连续达标计划日数' } });
  const activeWeeksInput = extraField('持续周数').createEl('input', { type: 'number', attr: { min: '1', step: '1', placeholder: '不限定', 'aria-label': '每周计划持续周数' } });
  if (v3) activeWeeksInput.parentElement!.parentElement!.hidden = true;
  comparatorSelect.addEventListener('change', presetSelectSync);
  const coverageInput = advancedFields.createEl('input', { attr: { type: 'number', min: '0', max: '100', step: 'any', value: '0', 'aria-label': '最低覆盖率百分比' } });
  coverageInput.hidden = v3;
  const legacyRuleRow = v3 ? createForm.createDiv('sws-rule-fields') : null;
  const legacyBaselineField = v3 ? createProjectProperty(goalRow, '初始值') : undefined;
  const legacyTargetField = v3 ? createProjectProperty(goalRow, '目标值') : undefined;
  const legacyUnitField = v3 ? createProjectProperty(goalRow, '单位') : undefined;
  legacyUnitField?.classList.add('has-unit');
  const legacyUnitValue = legacyUnitField?.createSpan({ cls: 'sws-rule-unit', text: '分钟' });
  if (legacyRuleRow) {
    goalRow.classList.add('sws-rule-fields', 'sws-metric-editor-values');
    legacyRuleRow.classList.add('sws-metric-editor-rules');
    legacyBaselineField!.append(baselineInput);
    legacyTargetField!.append(targetInput);
    legacyUnitField!.prepend(unitInput);
    const range = createProjectProperty(legacyRuleRow, '范围');
    range.classList.add('has-choice');
    range.append(windowSelect.root, windowCount);
    createProjectProperty(legacyRuleRow, '统计方式').append(aggregateSelect.root);
    createProjectProperty(legacyRuleRow, '判定').append(comparatorSelect.root);
    createForm.insertBefore(legacyRuleRow, samplingDetails);
  }
  const editorError = createForm.createDiv({ cls: 'sws-project-data-error', attr: { role: 'alert' } });
  const createActions = createForm.createDiv('sws-project-data-dialog-actions');
  const editorTools = metricEditor ? createActions.createDiv('sws-metric-editor-tools') : null;
  const createSubmit = createActions.createEl('button', { text: '创建指标', cls: 'mod-cta', attr: { type: 'submit' } });
  const metricLifecycle = editorTools?.createSpan('sws-project-metric-lifecycle');
  const reviseLifecycle = async (state: MetricAggregateState, next: 'active' | 'archived' | 'deleted') => {
    if (!presenter.runtime.reviseMetric) throw new Error('指标修订入口不可用');
    const d = state.definition;
    await presenter.runtime.reviseMetric(metricId(), d.metricId, {
      ...d, ruleRevision: d.ruleRevision + 1, ruleRecordedAt: nowIso(), projectPolicy: { ...d.projectPolicy!, state: next },
    }, d.ruleRevision);
  };
  const resetMetricEditor = () => {
    metricLifecycle?.replaceChildren();
    editingDefinition = null;
    metricEditor?.dialog.classList.remove('is-managing-metric');
    if (additionalRules) createForm.insertBefore(additionalRules.root, editorError);
    createForm.reset(); samplingDetails.open=false;
    createForm.querySelectorAll('[aria-invalid]').forEach(field => field.removeAttribute('aria-invalid'));
    selectedPreset = 'quantity';
    selectedWeekdays.clear();
    [1, 3, 5].forEach(day => selectedWeekdays.add(day));
    comparatorSelect.value = '>=';
    samplingSelect.value = 'none';
    aggregateSelect.value = 'sum';
    baselineInput.value = '0';
    windowSelect.value = 'all';
    if (advanced) advanced.open = false;
    additionalRules?.close();
    editorError.empty();
    for (const [key, button] of presetButtons) {
      button.classList.toggle('is-active', key === selectedPreset);
      button.setAttribute('aria-pressed', String(key === selectedPreset));
    }
    presetSelectSync();
    syncTerm();
    syncWindow();
    createSubmit.setText('创建指标');
  };
  if (!metricEditor) createActions.createEl('button', { text: '取消', attr: { type: 'button' } })
    .addEventListener('click', () => { resetMetricEditor(); createForm.hidden = true; });
  const desk: DataDeskSelection = {};
  const rawDesk: DataDeskSelection = {};
  let dataView: 'progress' | 'record' = 'record';
  let renderedView: 'record' | 'progress' = dataView;
  let recordDate = '';
  let progressDate = '';
  let recordMetricId = options.initialMetricId;
  const paneScroll = { record: [0, 0], progress: [0, 0] };
  const splitDataDesk = v3;
  const metricLayout = metricSection.createDiv('sws-project-metric-layout' + (v3 ? ' is-v3 sws-project-ledger-layout' : ''));
  const dataIcon = (host: HTMLElement, name: string, label: string, run: () => void) => {
    const button = host.createEl('button', { cls: 'sws-project-data-tool', attr: { type: 'button', 'aria-label': label, title: label } });
    setIcon(button, name);
    button.onclick = run;
    return button;
  };
  function canLeaveRecord(row?: HTMLElement) {
    const busy = metricLayout.querySelector<HTMLElement>('.sws-desk-day-editor[data-editing]');
    if (!busy || row?.contains(busy)) return true;
    busy.querySelector('input')?.focus({ preventScroll: true });
    return false;
  }
  function canChangeDesk() {
    return canLeaveRecord() && !metricLayout.querySelector('.sws-desk-title-input');
  }
  function toggleDataView() {
    if (metricLayoutDisposed || !canChangeDesk() || metricSection.querySelector('dialog[open]') || metricEditor?.dialog.open || setup?.dialog.open) return;
    dataView = dataView === 'record' ? 'progress' : 'record';
    renderMetrics(true);
  }
  const metricRail = v3 ? metricLayout.createDiv('sws-desk-rail') : metricLayout;
  const railHead = v3 ? metricRail.createDiv('sws-desk-header') : null;
  const railLabel = railHead?.createEl('h4');
  if(railHead && metricAdd)railHead.append(metricAdd);
  const metricList = metricRail.createDiv('sws-p3-project-metric-list');

  if(v3){const key='sws:project-data:rail',initial=.22;let ratio=initial;
    const stored = loadViewPreference(plugin.app, doc, key);
    if (typeof stored === 'number' && stored >= .18 && stored <= .55) ratio = stored;
    createSplitHandle(metricLayout,ratio,next => saveViewPreference(plugin.app, key, next),{minRatio:.18,maxRatio:.55,minLeftPx:165,minRightPx:350,dividerPx:21,resetRatio:initial,defaultLeftPx:224});
  }
  const metricDetail = metricLayout.createDiv('sws-project-metric-detail');
  let dataDeskView: ReturnType<typeof renderProjectDataDesk> | undefined;
  let metricLayoutDisposed = false;
  disposeMetricLayout = () => {
    metricLayoutDisposed = true;
    dataDeskView?.dispose();
    dataDeskView = undefined;
  };
  const drafts = metricDrafts.get(presenter) ?? new Map<string, MetricDraft>();
  const pending = pendingMetricRecords.get(presenter) ?? new Map<string, PendingMetricRecord>();
  metricDrafts.set(presenter, drafts);
  pendingMetricRecords.set(presenter, pending);
  const writing = new Set<string>();
  const progressDialog = settingsAction ? createProjectDataDialog(root, 'wide') : null;
  const progressSection = progressDialog?.body.createDiv('sws-p3-project-progress-plan')
    ?? metricSection.createEl('details', { cls: 'sws-p3-project-progress-plan' });
  if (!v3) progressSection.createEl('summary', { text: '项目进度构成' });
  settingsAction?.addEventListener('click', event => {
    event.stopPropagation();const menu=settingsAction.closest('details');if(menu)menu.open=false;
    renderProgressControls();
    progressDialog?.open('项目进度构成', menu?.querySelector('summary')??settingsAction);
    updateProgressSummary();
  });
  const progressSummary = progressSection.createDiv({ cls: 'sws-p3-project-progress-summary', attr: { 'aria-live': 'polite' } });
  const progressRows = progressSection.createDiv({ cls: 'sws-p3-project-progress-rows' });
  const progressError = progressSection.createDiv({ cls: 'sws-project-data-error', attr: { role: 'alert' } });
  const progressActions = progressSection.createDiv('sws-project-data-dialog-actions');
  const progressSave = progressActions.createEl('button', { text: '保存', cls: 'mod-cta', attr: { type: 'button' } });
  type MemberControl = { kind: 'metric' | 'todo'; id: string; include: HTMLButtonElement; required: HTMLButtonElement; weight: HTMLInputElement };
  let memberControls: MemberControl[] = [];
  const metricId = (): string => doc.defaultView?.crypto?.randomUUID?.() ?? `metric-${Date.now()}-${Math.random()}`;
  const workspaceTimeZone = PROJECT_METRIC_ZONE;
  const nowIso = (): string => new Date().toISOString();
  const workspaceToday = (): string => localDateAt(nowIso(), workspaceTimeZone);
  let creatingMetric = false;
  let focusSessions: FocusSession[] | null = null;
  let focusLoad: Promise<void> | null = null;
  const refreshFocus = (): Promise<void> => {
    if (focusLoad) return focusLoad;
    const history = focus.confirmedFocusHistory?.();
    if (history?.status === 'ready') { focusSessions = [...history.sessions]; renderMetrics(); updateProgressSummary(); return Promise.resolve(); }
    if (history) { focusSessions = null; renderMetrics(); updateProgressSummary(); return Promise.resolve(); }
    focusLoad = new FocusStore(plugin.app.vault.adapter).history().then(sessions => { focusSessions = sessions; renderMetrics(); updateProgressSummary(); })
      .catch(error => { new Notice(`读取 Focus 指标来源失败：${error instanceof Error ? error.message : String(error)}`); })
      .finally(() => { focusLoad = null; });
    return focusLoad;
  };
  const createFreshMetric = async (): Promise<void> => {
    if (!binding?.projectId || (!presenter.runtime.createMetric && !presenter.runtime.reviseMetric)) throw Error('项目指标命令入口不可用');
    const name = nameInput.value.trim();
    if (!name) { nameInput.setAttribute('aria-invalid', 'true'); throw Error('请输入指标名称'); }
    nameInput.removeAttribute('aria-invalid');
    const sourceOnly = v3 && (!editingDefinition || effectiveProjectMetricComparator(editingDefinition) === 'none');
    const targetRaw = sourceOnly ? '' : targetInput.value.trim();
    const requestedComparator = comparatorSelect.value as MetricComparator;
    const unchangedComparison = editingDefinition && requestedComparator === effectiveProjectMetricComparator(editingDefinition)
      ? editingDefinition : null;
    const comparator = sourceOnly ? 'none' : unchangedComparison?.comparator ?? requestedComparator;
    // Undefined enables the evaluator's strict/exact comparator rather than the
    // inclusive override used for an explicitly normalized legacy definition.
    const progressDirection = sourceOnly ? null : unchangedComparison ? unchangedComparison.progressDirection
      : requestedComparator === '>=' ? 'higher' : requestedComparator === '<=' ? 'lower' : undefined;
    const scaleFactor = (editingDefinition ? editingDefinition.measurement === 'duration' : selectedPreset === 'focus') ? 60 : 1;
    const target = !targetRaw ? null : (editingDefinition?.target != null && Number(targetRaw) === Number(editingDefinition.target) / scaleFactor)
      ? Number(editingDefinition.target) : Number(targetRaw) * scaleFactor;
    if (!sourceOnly && (target === null || !Number.isFinite(target))) {
      targetInput.setAttribute('aria-invalid', 'true');
      targetInput.focus();
      throw Error('请设置有效的目标值。');
    }
    targetInput.removeAttribute('aria-invalid');
    const baselineRaw = sourceOnly ? '' : baselineInput.value.trim();
    const explicitBaseline = !baselineRaw ? null : (editingDefinition?.baseline != null && Number(baselineRaw) === editingDefinition.baseline / scaleFactor)
      ? editingDefinition.baseline : Number(baselineRaw) * scaleFactor;
    const increasing = requestedComparator.startsWith('>');
    const baselineError = explicitBaseline === null ? (editingDefinition?.baseline === null ? null : '请填写初始值。')
      : !Number.isFinite(explicitBaseline) ? '请填写有效的初始值。'
      : requestedComparator === '=' || target === null ? null
      : increasing && explicitBaseline >= target ? '初始值需小于目标值。'
      : !increasing && explicitBaseline <= target ? '初始值需大于目标值。' : null;
    if (!sourceOnly && baselineError) {
      baselineInput.setAttribute('aria-invalid', 'true');
      baselineInput.focus();
      throw Error(baselineError);
    }
    baselineInput.removeAttribute('aria-invalid');
    const aggregate = aggregateSelect.value as MetricAggregate;
    const term = independentInput.checked
      ? { validFrom: startInput.value || workspaceToday(), validUntil: endInput.value || null }
      : editingDefinition?.projectPolicy?.term === 'inherit'
        ? { validFrom: editingDefinition.validFrom, validUntil: editingDefinition.validUntil }
        : projectMetricTerm(project, editingDefinition?.validFrom ?? workspaceToday());
    const date = term.validFrom;
    if (samplingSelect.value === 'interval' &&
        (!Number.isInteger(Number(intervalInput.value)) || Number(intervalInput.value) < 1 || Number(intervalInput.value) > 365))
      throw Error('采样间隔必须为 1 至 365 天');
    const oldSampling = editingDefinition?.sampling;
    const interval = samplingSelect.value !== 'none'
      ? samplingSelect.value === 'weekly' ? { kind: 'weekly' as const, weekdays: [...selectedWeekdays].sort(), activeWeeks: activeWeeksInput.value ? Number(activeWeeksInput.value) : null, weekStartsOn: oldSampling?.kind === 'weekly' ? oldSampling.weekStartsOn : 1 }
        : samplingSelect.value === 'interval' ? { kind: 'every-n-days' as const, interval: Number(intervalInput.value), anchorDate: date }
          : { kind: 'every-n-days' as const, interval: 1, anchorDate: date }
      : oldSampling?.kind === 'custom' ? oldSampling : { kind: 'ad-hoc' as const };
    if (interval.kind === 'every-n-days' && oldSampling?.kind === 'every-n-days' && oldSampling.interval === interval.interval)
      interval.anchorDate = oldSampling.anchorDate;
    if (interval.kind === 'weekly' && !interval.weekdays.length) throw Error('每周至少选择一个采样日');
    const window = sourceOnly && editingDefinition ? editingDefinition.window
      : windowSelect.value === 'periods' ? { kind: 'schedule-periods' as const, count: Number(windowCount.value) }
      : windowSelect.value === 'all' ? { kind: 'all-history' as const }
      : windowSelect.value.includes('week') ? { kind: 'calendar-weeks' as const, weeks: windowSelect.value === 'this-week' ? 1 : Number(windowCount.value),
        weekStartsOn: editingDefinition?.window.kind === 'calendar-weeks' ? editingDefinition.window.weekStartsOn : 1, excludeCurrent: windowSelect.value === 'complete-weeks' }
      : { kind: 'rolling-days' as const, days: Number(windowCount.value) };
    const baseDefinition = newProjectMetric({ metricId: editingDefinition?.metricId ?? `metric-${metricId()}`, projectId: binding.projectId,
      name: editingDefinition && splitDataDesk ? editingDefinition.name : name, preset: selectedPreset, target, unitCode: selectedPreset === 'focus' ? 's' : unitInput.value,
      comparator, progressDirection, baseline: explicitBaseline,
      minimumCoverage: editingDefinition && Number(coverageInput.value) === editingDefinition.minimumCoverage * 100
        ? editingDefinition.minimumCoverage : Number(coverageInput.value) / 100, sampling: interval, window, aggregate,
      ...term, consecutivePeriods: Number(streakInput.value), workspaceTimeZone, at: nowIso(),
      projectPolicy: { version: 1, preset: selectedPreset, term: independentInput.checked ? 'independent' : 'inherit',
        missing: missingInput.checked ? 'require-complete' : 'allow', bucket: perWeekInput.checked ? 'week' : 'day',
        ...(editingDefinition && splitDataDesk ? { originalStatisticName: name } : editingDefinition?.projectPolicy?.originalStatisticName ? { originalStatisticName: editingDefinition.projectPolicy.originalStatisticName } : {}),
        ...(editingDefinition?.projectPolicy?.retainOriginalStatistic?{retainOriginalStatistic:true}:{}),
        ...(editingDefinition?.projectPolicy?.statistics ? { statistics: editingDefinition.projectPolicy.statistics } : {}), state: editingDefinition?.projectPolicy?.state ?? 'active' } });
    const definition: MetricDefinition = {
      ...baseDefinition,
      ...(editingDefinition ? {
        ruleRevision: editingDefinition.ruleRevision + 1,
        unitCode: editingDefinition.unitCode,
        sourceMode: editingDefinition.sourceMode,
        measurement: editingDefinition.measurement,
        valueSemantics: editingDefinition.valueSemantics,
        purpose: editingDefinition.purpose,
        periodAggregate: editingDefinition.periodAggregate,
        weekBucketAggregate: editingDefinition.weekBucketAggregate,
        emptyAdHocDeltaAsZero: editingDefinition.emptyAdHocDeltaAsZero,
        workspaceTimeZone: editingDefinition.workspaceTimeZone,
      } : {}),
      baseline: explicitBaseline,
    };
    if (editingDefinition) {
      if (!presenter.runtime.reviseMetric) throw Error('指标定义修订入口不可用');
      await presenter.runtime.reviseMetric(metricId(), definition.metricId, definition, editingDefinition.ruleRevision);
    } else {
      if (!presenter.runtime.createMetric) throw Error('指标创建入口不可用');
      await presenter.runtime.createMetric(metricId(), definition);
    }
    selectedMetricId = definition.metricId;
    if (!editingDefinition || dataView === 'record') recordMetricId = definition.metricId;
    savePrefs();
    metricEditor?.close();
    if (!metricEditor) createForm.hidden = true;
    resetMetricEditor();
    renderMetrics();
    updateProgressSummary();
  };

  function flushMetricRefresh(previous: Element | null) {
    if (!refreshAfterDialog || !root.isConnected) return false;
    renderMetrics();
    updateProgressSummary();
    return previous !== null && !previous.isConnected;
  }
  const canRecordMetric = (source: MetricDefinition) => canWriteMetrics && Boolean(presenter.runtime.recordMetric)
    && source.sourceMode === 'manual' && source.projectPolicy?.state === 'active';
  function recordSource(state: MetricAggregateState, today: string): ProjectDayRecordSource {
    const source = state.definition, id = source.metricId;
    const { definition, evaluation } = evaluateProjectMetric(state, project, focusSessions, today, undefined, true);
    return {
      definition, observations: state.observations,
      days: projectMetricDailySeries(definition, evaluation?.dailyHistory ?? []),
      historyUnavailable: evaluation === null,
      editable: canRecordMetric(source),
      currentRecordSource: date => {
        const latest = metricStates().find(state => state.definition.metricId === id);
        if (!latest || latest.definition.ruleRevision !== source.ruleRevision || !canRecordMetric(latest.definition)) return null;
        const current = effectiveProjectMetricDefinition(latest.definition, project);
        return date >= current.validFrom && (!current.validUntil || date <= current.validUntil) ? latest.observations : null;
      },
      saveRecord: async (date, value, target) => {
        if (!presenter.runtime.recordMetric) throw Error('记录写入不可用');
        const cmd = metricId();
        await presenter.runtime.recordMetric(cmd, id, {
          observationId: cmd, commandId: cmd, metricId: id, definitionRevision: source.ruleRevision, periodKey: date,
          occurredAt: target?.occurredAt ?? localDateNoon(date, workspaceTimeZone), recordedAt: nowIso(),
          value, unitCode: source.unitCode, source: 'manual', ...(target ? { correctsObservationId: target.observationId } : {}),
        }, presenter.runtime.query.store.metricRevision?.(id) ?? []);
      },
    };
  }

  const renderMetrics = (replaceActiveInline = false): void => {
    if (metricLayoutDisposed) return;
    if (metricEditor?.dialog.open || setup?.dialog.open || metricDetail.querySelector('.sws-desk-rule-dialog[open]') ||
        (!replaceActiveInline && metricSection.querySelector('.sws-desk-day-editor[data-editing], .sws-desk-day-editor[data-writing], .sws-desk-title-input'))) {
      refreshAfterDialog = true;
      return;
    }
    refreshAfterDialog = false;
    paneScroll[renderedView] = [metricRail.scrollTop, metricDetail.scrollTop];
    renderedView = dataView;
    metricList.replaceChildren();
    dataDeskView?.dispose();
    dataDeskView = undefined;
    metricDetail.replaceChildren();
    if (splitDataDesk) {
      metricLayout.dataset.dataView = dataView;
      options.onDataViewChange?.(dataView);
      const label = dataView === 'record' ? '新建数据源' : '新建指标';
      if (metricAdd) { metricAdd.setAttribute('aria-label', label); metricAdd.title = label; }
    }
    const restoreScroll = () => {
      [metricRail.scrollTop, metricDetail.scrollTop] = paneScroll[dataView];
    };
    focusTotal.setText(!binding?.projectId || !focusSessions ? '项目专注总时长 · 暂不可用'
      : '项目专注总时长 · ' + (projectFocusSeconds(focusSessions, binding.projectId) / 60).toFixed(1) + ' 分钟');
    const states = metricStates();
    const today = workspaceToday();
    selectedMetricId = states.find(state => state.definition.metricId === selectedMetricId)?.definition.metricId ??
      states.find(state => state.definition.projectPolicy?.state === 'active')?.definition.metricId ?? states[0]?.definition.metricId;
    const selected = states.find(state => state.definition.metricId === selectedMetricId);
    const statusSuffix = (d: MetricDefinition) => d.projectPolicy?.state === 'archived' ? ' · 已归档' : '';
    const planned = new Set(projectProgressPlan.members.flatMap(member => member.kind === 'metric' ? [member.metricId] : []));
    const sourcePriority = (state: MetricAggregateState) => state.definition.projectPolicy?.state !== 'active' ? 2
      : planned.has(state.definition.metricId) ? 0 : 1;
    const activeFirst = [...states].sort((a, b) => sourcePriority(a) - sourcePriority(b));
    if (splitDataDesk && dataView === 'record') {
      let day = recordDate || today;
      railLabel?.setText(t('projects.dataDesk.records'));
      if (metricAdd && railHead) railHead.append(metricAdd);
      const chosenRecord = activeFirst.find(state => state.definition.metricId === recordMetricId) ?? activeFirst[0];
      recordMetricId = chosenRecord?.definition.metricId;
      const feedback = metricList.createDiv({ cls: 'sws-project-record-feedback', attr: { role: 'status' } });
      const list = metricList.createDiv({ cls: 'sws-project-record-rows', attr: { role: 'list', 'aria-label': '当日数据源' } });
      const sources = new Map<string, ProjectDayRecordSource>();
      const rows = new Map<string, { row: HTMLElement; button: HTMLButtonElement }>();
      if (!chosenRecord) renderEmptyDesk('还没有数据源。可点击左栏的「＋」新建。');
      for (const state of activeFirst) {
        const d = state.definition, id = d.metricId;
        const row = list.createDiv({ cls: 'sws-project-record-row', attr: { role: 'listitem', 'data-record-source': id } });
        const label = row.createEl('button', { cls: 'sws-project-record-identity', attr: { type: 'button', 'aria-label': d.name, title: d.name + statusSuffix(d), 'aria-pressed': String(id === recordMetricId) } });
        label.createSpan({ cls: 'sws-project-record-name', text: d.name + statusSuffix(d) });
        if (d.projectPolicy?.preset === 'focus' || d.sourceMode !== 'manual')
          label.createEl('small', { text: d.projectPolicy?.preset === 'focus' ? '专注自动同步' : '外部来源' });
        const source = recordSource(state, today);
        sources.set(id, source);
        rows.set(id, { row, button: label });
        row.classList.toggle('is-selected', id === recordMetricId);
        // Switching the right pane leaves the left rail (including any draft) mounted.
        label.onclick = () => selectRecord(state);
        row.addEventListener('click', event => {
          const target = event.target as Element;
          if (target.closest('button, input, a, .sws-desk-day-editor')) return;
          label.focus({ preventScroll: true });
          selectRecord(state);
        });
        renderRailReading(row, state, source);
      }
      function renderRailReading(row: HTMLElement, state: MetricAggregateState, source: ProjectDayRecordSource) {
        const id = state.definition.metricId;
        row.querySelector(':scope > .sws-desk-reading')?.remove();
        renderProjectDayRecord(row, day, {
          ...source, recordWriteScope: presenter.runtime, rail: true,
          currentRow: () => Array.from(metricList.querySelectorAll<HTMLElement>('[data-record-source]'))
            .find(el => el.dataset.recordSource === id) ?? null,
          canStartEditing: entry => {
            if (!canLeaveRecord(entry) || metricDetail.querySelector('.sws-desk-title-input')) return false;
            feedback.empty();
            selectRecord(state);
            return true;
          },
          refresh: () => { feedback.empty(); renderMetrics(); updateProgressSummary(); },
          flushDeferredRefresh: () => { feedback.empty(); return flushMetricRefresh(row); },
        });
      }
      function selectRecord(state: MetricAggregateState) {
        const id = state.definition.metricId;
        if (recordMetricId === id) return;
        rawDesk.recordPin = undefined;
        rawDesk.recordCalendarScrollLeft = undefined;
        recordMetricId = id;
        for (const [sourceId, { row, button }] of rows) {
          row.classList.toggle('is-selected', sourceId === id);
          button.setAttribute('aria-pressed', String(sourceId === id));
        }
        dataDeskView?.dispose();
        metricDetail.replaceChildren();
        renderRecord(state);
        metricDetail.scrollTop = 0;
      }
      function setDay(next: string, focusLabel: string) {
        if (next > today || (next === day && !rawDesk.recordPin) || !canChangeDesk()) return false;
        rawDesk.recordPin = undefined;
        recordDate = next === today ? '' : next;
        // A date change alone does not invalidate the source projections or panel chrome.
        // Keep the normal rebuild when a deferred refresh, write, or day rollover can change them.
        if (!dataDeskView || refreshAfterDialog || workspaceToday() !== today ||
            metricSection.querySelector('dialog[open], .sws-desk-day-editor[data-writing]')) {
          renderMetrics(true);
        } else {
          const changed = day !== next;
          day = next;
          if (changed) {
            for (const state of activeFirst) {
              const id = state.definition.metricId;
              renderRailReading(rows.get(id)!.row, state, sources.get(id)!);
            }
          }
          dataDeskView.updateRecordDate(day, focusLabel === 'heatmap');
        }
        if (focusLabel === 'heatmap') {
          metricDetail.querySelector<HTMLElement>(`[data-heatmap-date="${next}"]`)?.focus({ preventScroll: true });
        } else (Array.from(metricDetail.querySelectorAll<HTMLElement>('.sws-desk-record-dates button'))
          .find(control => control.getAttribute('aria-label') === focusLabel && !control.matches(':disabled'))
          ?? metricDetail.querySelector<HTMLElement>('.sws-project-record-date-trigger'))?.focus({ preventScroll: true });
        return true;
      }
      function renderRecord(state: MetricAggregateState) {
        const id = state.definition.metricId;
        const source = sources.get(id)!;
        const record: DataDeskRecordView = {
          date: day, navigateDate: setDay,
          canEditDay: date => date <= today && canEditProjectDay(source, date),
          selectHeatmapDate: next => setDay(next, 'heatmap'),
          renderBubbleReading: (host, date) => renderProjectDayRecord(host, date, {
            ...source, recordWriteScope: presenter.runtime,
            currentRow: () => metricDetail.querySelector('.sws-desk-record-bubble:not([hidden])'),
            canStartEditing: entry => canLeaveRecord(entry) && !metricDetail.querySelector('.sws-desk-title-input'),
            refresh: () => { renderMetrics(); updateProgressSummary(); },
            flushDeferredRefresh: () => flushMetricRefresh(host),
          }),
        };
        showDesk(state, source.definition, [...source.days], source.historyUnavailable, record);
      }
      if (chosenRecord) renderRecord(chosenRecord);
      restoreScroll();
      return;
    }
    if (splitDataDesk) {
      railLabel?.setText(t('projects.dataDesk.statistics'));
      // One source may supply several independent calculation entries. The IDs
      // remain projections of the existing definitions; no observations are duplicated.
      const entries = activeFirst.flatMap(state => {
        const d = state.definition;
        const rules = d.projectPolicy?.statistics ?? [];
        if (!rules.length && !projectHasOriginalStatistic(state.definition)) return [];
        const result = evaluateProjectMetric(state, project, focusSessions, today, undefined, true);
        const series = projectMetricDailySeries(result.definition, result.evaluation?.dailyHistory ?? []);
        return [...(projectHasOriginalStatistic(state.definition) ? [undefined] : []), ...rules].map(rule => ({ state, result, series, rule }));
      });
      const entry = entries.find(item => item.state.definition.metricId === selectedMetricId && item.rule?.id === desk.ruleId)
        ?? entries.find(item => item.state.definition.metricId === selectedMetricId) ?? entries[0];
      if (!entry) {
        renderEmptyDesk(states.some(({ definition }) => definition.projectPolicy?.state === 'active')
          ? '还没有统计指标。可点击左栏的「＋」新建。' : '还没有数据源。请先在记录页新建数据源。');
        restoreScroll();
        return;
      }
      selectedMetricId = entry.state.definition.metricId;
      desk.ruleId = entry.rule?.id;
      for (const item of entries) {
        const { state, result, series, rule } = item;
        const d = state.definition;
        const name = (rule?.name ?? d.projectPolicy?.originalStatisticName ?? d.name) + statusSuffix(d);
        const button = metricList.createEl('button', { cls: 'sws-project-metric-ledger-row', attr: {
          type: 'button', 'aria-pressed': String(item === entry), 'aria-label': name, title: name,
          'data-rule-id': rule?.id ?? '', 'data-metric-id': d.metricId,
        } });
        const point = rule ? projectStatisticSeries(rule, series, [today]).find(item => item.periodKey === today) : undefined;
        const value = rule ? point?.value : result.evaluation?.value;
        const percent = projectRailProgress(value, rule ? rule.target : result.definition.target,
          rule ? statisticComparator(rule) : effectiveProjectMetricComparator(result.definition),
          rule ? point?.progress ?? null : result.evaluation?.progressPercent ?? null, d.measurement === 'duration' ? 60 : 1);
        const line = button.createSpan('sws-project-ledger-line');
        line.createSpan({ text: name, cls: 'sws-project-metric-ledger-name' });
        const reading = typeof value === 'number' ? formatProjectDeskRecord(d, value) : '';
        if (reading) line.createSpan({ text: reading, cls: 'sws-project-metric-ledger-value' });
        const context = rule ? d.name : legacyAggregateLabel(d);
        const meta = button.createSpan('sws-desk-source-meta');
        meta.createSpan({ cls: 'sws-desk-source-recency', text: context });
        button.setAttribute('aria-description', [reading, context,
          percent === null ? '' : projectRailProgressLabel(percent), point?.provisional ? '暂定' : ''].filter(Boolean).join(' · '));
        if (percent !== null) {
          const progress = projectRailProgressLabel(percent);
          meta.createSpan({ text: point?.provisional ? `${progress} · 暂定` : progress, cls: 'sws-desk-percent' });
          const track = button.createSpan({ cls: 'sws-desk-progress-track', attr: { 'aria-hidden': 'true' } });
          track.createSpan().style.width = `${Math.max(0, Math.min(100, percent))}%`;
        } else if (point?.provisional) meta.createSpan({ text: '暂定' });
        button.onclick = () => {
          if (button.getAttribute('aria-pressed') === 'true' || !canChangeDesk()) return;
          metricList.querySelector('button[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
          button.setAttribute('aria-pressed', 'true');
          selectedMetricId = d.metricId;
          desk.ruleId = rule?.id;
          dataDeskView?.dispose();
          metricDetail.replaceChildren();
          renderProgressEntry(item);
          metricDetail.scrollTop = 0;
          savePrefs();
        };
      }
      function renderProgressEntry(item: typeof entries[number]) {
        const { state, result, series, rule } = item;
        const { definition, evaluation } = result;
        let legacy: Parameters<typeof renderProjectDataDesk>[0]['legacy'];
        if (!rule) {
          const curve = (end: string, span: number) => Array.from({length:span}, (_, i) => addDateOnlyDays(end, i + 1 - span)!)
            .filter(date => date >= definition.validFrom && (!definition.validUntil || date <= definition.validUntil))
            .map(date => {
              const value = (date === today ? evaluation : evaluateProjectMetric(state, project, focusSessions, date).evaluation)?.value;
              return { periodKey: date, value: typeof value === 'number' ? value / (definition.measurement === 'duration' ? 60 : 1) : null, observationCount: 0 };
            });
          legacy = { name: state.definition.projectPolicy?.originalStatisticName ?? definition.name, method: legacyAggregateLabel(definition),
            unit: projectMetricUnit(definition), curve, target: typeof definition.target === 'number' ? definition.target / (definition.measurement === 'duration' ? 60 : 1) : null };
        }
        showDesk(state, definition, series, evaluation === null, undefined, legacy);
      }
      renderProgressEntry(entry);
      restoreScroll();
      return;
    }
    if (!selected) {
      renderEmptyDesk('尚未建立项目指标。');
      return;
    }
    for (const state of states) {
      const id = state.definition.metricId;
      const name = state.definition.name + statusSuffix(state.definition);
      const button = metricList.createEl('button', { cls: 'sws-project-metric-ledger-row',
        attr: { type: 'button', 'aria-pressed': String(state === selected), 'aria-label': name, title: name } });
      button.classList.add('sws-named-ledger-row');
      button.createSpan({ cls: 'sws-project-metric-ledger-name', text: name });
      button.onclick = () => {
        if (id === selectedMetricId) return;
        selectedMetricId = id;
        renderMetrics(true);
        savePrefs();
        metricList.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus({ preventScroll: true });
      };
    }
    renderLegacyMetric(selected);

    function renderEmptyDesk(text: string) {
      if (options.projectTools) metricDetail.createDiv('sws-desk-header sws-desk-masthead is-empty').append(options.projectTools);
      metricDetail.createDiv({ cls: 'sws-project-quiet-empty', text });
    }
    function showDesk(state: MetricAggregateState, definition: MetricDefinition, days: ReturnType<typeof projectMetricDailySeries>, historyUnavailable: boolean,
      record?: DataDeskRecordView, legacy?: Parameters<typeof renderProjectDataDesk>[0]['legacy']) {
      const source = state.definition;
      const canManage = canWriteMetrics && Boolean(presenter.runtime.reviseMetric);
      const rename = (patch: Partial<MetricDefinition>) => reviseProjectDefinition(state, patch);
      dataDeskView = renderProjectDataDesk({ host: metricDetail, definition, selection: record ? rawDesk : desk, today, record, legacy,
        projectTools: options.projectTools, projectMenu: options.actionsHost, guardAction: canChangeDesk,
        progressDate: record ? undefined : { date: progressDate || today, select: date => { progressDate = date === today ? '' : date; } },
        ...(canManage ? { renameMetric: (name: string) => rename({ name }),
          ...(record ? { manageMetric: (trigger: HTMLElement) => openSourceActions(state, trigger) }
            : legacy ? { manageMetric: (trigger: HTMLElement) => openMetricEditor(state, definition, trigger) } : {}),
        } : {}),
        historyUnavailable, days, editable: canManage && source.projectPolicy?.state === 'active',
        refresh: () => { renderMetrics(); updateProgressSummary(); },
        flushDeferredRefresh: () => flushMetricRefresh(metricDetail.firstElementChild),
        renameLegacy: name => rename({ projectPolicy: { ...source.projectPolicy!, originalStatisticName: name } }),
        saveRules: statistics => saveProjectStatistics(state, statistics),
      });
    }
  };

  const renderLegacyMetric = (state: MetricAggregateState, metricDetail: HTMLElement = metricLayout.querySelector<HTMLElement>('.sws-project-metric-detail')!): void => {
    const id = state.definition.metricId;
    const lifecycle = state.definition.projectPolicy!.state;
    const observedHeads = presenter.runtime.query.store.metricRevision?.(id) ?? [];
    const { definition: effective, evaluation } = evaluateProjectMetric(state, project, focusSessions, workspaceToday(), undefined, true);
    const duration = state.definition.measurement === 'duration';
    const current = projectMetricDisplayValue(effective, evaluation?.value);
    const target = effective.target === null ? '未设置' : projectMetricDisplayValue(effective, effective.target);
    const unit = projectMetricUnit(effective);
    const automatic = focusMetricObservations(effective, focusSessions ?? []);
    const showRatio = typeof effective.target === 'number';
    const reading = showRatio ? [current + ' / ' + target, unit].filter(Boolean).join(' ')
      : current === '—' ? current : [current, unit].filter(Boolean).join(' ');

    const row = metricDetail.createDiv('sws-p3-project-metric-row sws-metric-overview');
    if (!canWriteMetrics && lifecycle === 'active') row.createSpan({ text: '只读' });
    const identity = row.createDiv('sws-p3-project-metric-identity');
    identity.createEl('strong', { text: state.definition.name });
    if (canWriteMetrics && presenter.runtime.reviseMetric) {
      const edit = identity.createEl('button', { attr: { type: 'button', 'aria-label': `编辑指标：${state.definition.name}`, title: '编辑指标' } });
      setIcon(edit, 'pencil');
      edit.addEventListener('click', () => openMetricEditor(state, effective, edit));
    }
    row.createSpan({ cls: 'sws-metric-reading', text: reading });
    const summary = row;
    {
      const statusLabels: Record<string, string> = { 'not-started': '未开始', 'no-target': '待设置目标', 'insufficient-data': '数据不足',
        'in-progress': '进行中', met: '已达标', 'not-met': '未达标', expired: '已过期', recorded: '已记录' };
      const status = evaluation?.status ?? 'not-started';
      summary.createSpan({ text: statusLabels[status] ?? '未开始' });
      if (evaluation?.coverage) summary.createSpan({ text: `覆盖 ${evaluation.coverage.sampled}/${evaluation.coverage.expected}` });
      if (projectMetricSampleDue(effective, workspaceToday()) && !evaluation?.periods.some(period => period.periodKey === workspaceToday() && period.observationCount > 0))
        summary.createSpan({ text: '今日待采样' });
      if (duration && focusSessions === null) summary.createSpan({ text: 'Focus 历史暂不可用' });
      const followingDate = effective.validUntil ? addDateOnlyDays(effective.validUntil, 1) : null;
      if (followingDate && followingDate <= workspaceToday() && state.definition.ruleRecordedAt) {
        const end = new Date(Date.parse(followingDate + 'T00:00:00+08:00') - 1).toISOString();
        const historical = presenter.runtime.query.projectMetricDefinitionAt?.(id, end);
        if (historical) {
          const settlement = evaluateProjectMetric({ ...state, definition: historical,
            observations: state.observations.filter(fact => fact.definitionRevision <= historical.ruleRevision),
          }, project, focusSessions, followingDate, end).evaluation;
          const label = historical.projectPolicy?.term === 'inherit' ? '按当前期限回看到期时已知' : '到期时已知';
          summary.createSpan({ text: `${label} ${projectMetricDisplayValue(historical, settlement?.value)} · 当前结算 ${current} ${unit}` });
        }
      }
    }
    if (canWriteMetrics && presenter.runtime.reviseMetric) {
      const actions = [lifecycle === 'archived' ? ['恢复', 'active'] as const : ['归档', 'archived'] as const, ['删除', 'deleted']] as const;
      const menu = row.createEl('details', { cls: 'sws-metric-more' });
      const menuTrigger = menu.createEl('summary', { attr: { 'aria-label': '更多指标操作', title: '更多指标操作' } });
      setIcon(menuTrigger, 'ellipsis');
      for (const [label, stateName] of actions) {
        const button = menu.createEl('button', { cls: stateName === 'deleted' ? 'is-danger' : '', attr: { type: 'button' } });
        button.createSpan({ text: label });
        button.addEventListener('click', () => {
          menu.open = false;
          const effect = stateName === 'deleted' ? '此指标及其记录将从项目中移除，无法在工作台恢复。' : '历史记录会保留。';
          if (!doc.defaultView?.confirm(`${label}「${state.definition.name}」？${effect}`)) return;
          void reviseLifecycle(state, stateName).catch(error => new Notice(String(error)));
        });
      }
    }
    if (canWriteMetrics && lifecycle === 'active' && state.definition.sourceMode === 'focus' && focus.onFocusProject) {
      const startFocus = row.createEl('button', { attr: { type: 'button', 'aria-label': `开始专注：${state.definition.name}`, title: '开始专注' } });
      setIcon(startFocus, 'play');
      startFocus.addEventListener('click', () => focus.onFocusProject!(binding!.projectId!, id));
    }
    if (canWriteMetrics && lifecycle === 'active' && presenter.runtime.recordMetric) {
      const disclosure = metricDetail.createEl('details', { cls: 'sws-metric-record-entry' });
      disclosure.createEl('summary', { text: '记录数据' });
      const form = disclosure.createEl('form', { cls: 'sws-p3-project-metric-row' });
      const input = form.createEl('input', { type: 'number', attr: { step: 'any', placeholder: '输入数值', 'aria-label': '记录 ' + state.definition.name } });
      const dateControl = form.createDiv('sws-project-record-date');
      setIcon(dateControl.createSpan(), 'calendar-days');
      const dateInput = dateControl.createEl('input', { type: 'date', attr: { max: workspaceToday(), value: workspaceToday(), 'aria-label': '记录日期 ' + state.definition.name } });
      const correctable = state.observations.filter(item => item.value !== null && item.source === 'manual' &&
        !state.observations.some(next => next.correctsObservationId === item.observationId || next.retractsObservationId === item.observationId));
      const correctionLabel = (item: MetricObservation) =>
        (item.periodKey ?? localDateAt(item.occurredAt, workspaceTimeZone)) + ' · ' + projectMetricDisplayValue(effective, item.value);
      const correction = choice(form, '更正已有记录 ' + state.definition.name, [
        ['', '新增记录'], ...correctable.map(item => [item.observationId, correctionLabel(item)] as const),
      ]);
      correction.addEventListener('change', () => {
        const selected = correctable.find(item => item.observationId === correction.value);
        if (!selected) return;
        dateInput.value = selected.periodKey ?? localDateAt(selected.occurredAt, workspaceTimeZone);
        input.value = state.definition.measurement === 'duration' ? String(Number(selected.value) / 60) : String(selected.value);
      });
      const note = duration ? form.createEl('input', { type: 'text', attr: { placeholder: '补记说明', 'aria-label': '专注补记说明' } }) : null;
      const savedDraft = drafts.get(id);
      if (savedDraft) {
        input.value = savedDraft.value; dateInput.value = savedDraft.date; correction.value = savedDraft.correction;
        if (note) note.value = savedDraft.note;
      }
      const remember = () => drafts.set(id, { date: dateInput.value, value: input.value, correction: correction.value, note: note?.value ?? '' });
      form.addEventListener('input', remember);
      form.addEventListener('change', remember);
      const errorMessage = form.createDiv({ cls: 'sws-project-data-error', attr: { role: 'alert' } });
      const intent = form.createDiv({ cls: 'sws-project-record-intent', attr: { 'aria-live': 'polite' } });
      const record = form.createEl('button', { cls: 'mod-cta', attr: { type: 'submit' } });
      const retract = form.createEl('button', { text: '撤销所选记录', attr: { type: 'button', title: '撤销所选记录', 'aria-label': '撤销所选记录' } });
      const reload = form.createEl('button', { text: '重新读取指标', attr: { type: 'button' } });
      reload.hidden = !pending.has(id);
      const findTarget = () => correction.value
        ? correctable.find(item => item.observationId === correction.value)
        : state.definition.valueSemantics === 'period-level'
          ? correctable.filter(item => (item.periodKey ?? localDateAt(item.occurredAt, workspaceTimeZone)) === dateInput.value).at(-1)
          : undefined;
      const syncIntent = () => {
        const target = findTarget();
        const entryUnit = duration ? '分钟' : effective.unitCode ?? '';
        record.setText(target ? '更正记录' : duration ? '补记专注' : '追加记录');
        intent.setText(target ? '将原值 ' + projectMetricDisplayValue(effective, target.value) + ' ' + entryUnit + ' 更正为输入值'
          : (duration ? '手动补记' : '追加一笔记录') + (entryUnit ? ' · ' + entryUnit : ''));
        retract.hidden = !correction.value;
        dateInput.readOnly = Boolean(correction.value);
      };
      const editDraft = () => {
        if (!writing.has(id)) { pending.delete(id); reload.hidden = true; errorMessage.empty(); }
        syncIntent();
      };
      form.addEventListener('input', editDraft);
      correction.addEventListener('change', editDraft);
      const setSaving = (saving: boolean) => {
        record.disabled = retract.disabled = input.disabled = dateInput.disabled = correction.disabled = reload.disabled = saving;
        if (note) note.disabled = saving;
        form.setAttribute('aria-busy', String(saving));

      };
      disclosure.open = Boolean(savedDraft || pending.has(id));
      syncIntent();
      setSaving(writing.has(id));
      const save = (observation: MetricObservation, heads = observedHeads) => {
        pending.set(id, { observation, heads });
        writing.add(id);
        errorMessage.empty();
        setSaving(true);
        void presenter.runtime.recordMetric!(observation.commandId, id, observation, heads).then(() => {
          pending.delete(id);
          drafts.delete(id);
          writing.delete(id);

          if (metricDetail.isConnected) {
            renderMetrics();
            updateProgressSummary();
          }
        }).catch((error: unknown) => {
          errorMessage.setText('指标未保存 · ' + (error instanceof Error ? error.message : String(error)));
          reload.hidden = false;
        }).finally(() => { writing.delete(id); setSaving(false); });
      };
      reload.addEventListener('click', handleAsyncAction(async () => {
        const previous = pending.get(id);
        if (!previous || writing.has(id)) return;
        try {
          await presenter.runtime.refresh();
          const updated = presenter.runtime.query.metric(id);
          if (updated?.observations.some(obs => obs.observationId === previous.observation.observationId)) drafts.delete(id);
          pending.delete(id);

          renderMetrics();
        } catch (error) { errorMessage.setText(String(error)); }
      }));
      retract.addEventListener('click', () => {
        if (record.disabled) return;
        const retry = pending.get(id);
        if (retry?.observation.retractsObservationId) { save(retry.observation, retry.heads); return; }
        const target = correctable.find(item => item.observationId === correction.value);
        if (!target || !doc.defaultView?.confirm('撤销这条记录？原始记录和修订信息会保留。')) return;
        const commandId = metricId();
        const { correctsObservationId: _previous, ...original } = target;
        save({ ...original, observationId: commandId, commandId, value: null, retractsObservationId: target.observationId,
          definitionRevision: state.definition.ruleRevision, recordedAt: nowIso() });
      });
      form.addEventListener('submit', event => {
        event.preventDefault();
        if (record.disabled) return;
        const retry = pending.get(id);
        if (retry && retry.observation.value !== null) { save(retry.observation, retry.heads); return; }
        const value = Number(input.value);
        const periodKey = dateInput.value;
        if (!input.value.trim() || !Number.isFinite(value) || (duration && value < 0) || !periodKey || periodKey > workspaceToday()) {
          input.setAttribute('aria-invalid', 'true'); return;
        }
        input.removeAttribute('aria-invalid');
        if (note && !note.value.trim()) { note.focus(); new Notice('请填写专注补记说明。'); return; }
        if (note && focusSessions === null &&
            !doc.defaultView?.confirm('Focus 历史暂不可用，无法检查时长重叠。确认保存这笔补记？')) return;
        if (note && (automatic.some(fact => fact.periodKey === periodKey) ||
            correctable.some(fact => fact.periodKey === periodKey && fact.observationId !== correction.value)) &&
            !doc.defaultView?.confirm('当天已有时长记录。请确认补记时长与现有记录没有重叠。')) return;
        const recordedAt = nowIso();
        const occurredAt = periodKey === workspaceToday() ? recordedAt : localDateNoon(periodKey, workspaceTimeZone);
        const commandId = metricId();
        const targetObservation = findTarget();
        if (!targetObservation && (periodKey < effective.validFrom || (effective.validUntil && periodKey > effective.validUntil))) {
          new Notice('录入日期须在指标期限内。'); return;
        }
        const observation: MetricObservation = {
          observationId: commandId, commandId, metricId: state.definition.metricId,
          definitionRevision: state.definition.ruleRevision, periodKey, occurredAt: targetObservation?.occurredAt ?? occurredAt,
          recordedAt, value: duration ? Math.round(value * 60) : value,
          unitCode: state.definition.unitCode, source: 'manual', ...(note ? { note: note.value.trim() } : {}),
          ...(targetObservation ? { correctsObservationId: targetObservation.observationId } : {})
        };
        remember();
        save(observation);
      });
    }

    const chart = metricDetail.createDiv('sws-project-metric-trend');
    row.after(chart);
    {
      const points = projectMetricDailySeries(effective, evaluation?.periods ?? []).slice(-35);
      const trendName = '每日统计';
      chart.createEl('h4', { text: trendName });
      if (points.some(point => point.value !== null)) {
        chart.createDiv({ cls: 'sws-metric-caption', text: [points.length === 1 ? points[0].periodKey : points[0].periodKey + ' — ' + points.at(-1)!.periodKey,
          unit, effective.target === null ? '' : '虚线 · 目标 ' + target + ' ' + unit].filter(Boolean).join('　') });
        renderDailyProjectMetricTrend(chart, points, null, trendName);
      } else chart.createDiv({ text: '暂无趋势记录', cls: 'smart-homepage-muted' });
      if (evaluation?.periods.length) {
        const trend = metricDetail.createEl('details');
        trend.createEl('summary', { text: '趋势与采样' });
        for (const period of projectMetricDailySeries(effective, evaluation.periods))
          trend.createDiv({ text: `${period.periodKey} · ${period.value === null ? '缺失' : duration ? Number(period.value) / 60 : period.value}` });
      }
    }
  };

  const openMetricEditor = (state: MetricAggregateState, effective: MetricDefinition, trigger: HTMLElement): void => {
    resetMetricEditor();
    editingDefinition = state.definition;
    const policy = state.definition.projectPolicy!;
    selectedPreset = policy.preset;
    independentInput.checked = policy.term === 'independent';
    startInput.value = effective.validFrom;
    endInput.value = effective.validUntil ?? '';
    syncTerm();
    missingInput.checked = policy.missing === 'require-complete';
    perWeekInput.checked = policy.bucket === 'week';
    streakInput.value = String(state.definition.consecutivePeriods);
    nameInput.value = state.definition.name;
    const scale = state.definition.measurement === 'duration' ? 60 : 1;
    targetInput.value = state.definition.target === null ? '' : String(Number(state.definition.target) / scale);
    unitInput.value = state.definition.measurement === 'duration' ? '分钟' : state.definition.unitCode ?? '';
    const comparator = effectiveProjectMetricComparator(state.definition);
    comparatorSelect.value = comparator === 'none' ? '>=' : comparator;
    baselineInput.value = state.definition.baseline === null ? '' : String(state.definition.baseline / scale);
    coverageInput.value = String(state.definition.minimumCoverage * 100);
    windowSelect.value = state.definition.window.kind === 'all-history' ? 'all'
      : state.definition.window.kind === 'schedule-periods' ? 'periods'
        : state.definition.window.kind === 'rolling-days' ? 'days'
        : state.definition.window.kind === 'calendar-weeks' && state.definition.window.excludeCurrent ? 'complete-weeks'
          : state.definition.window.kind === 'calendar-weeks' && state.definition.window.weeks === 1 ? 'this-week' : 'weeks';
    windowCount.value = String(state.definition.window.kind === 'rolling-days' ? state.definition.window.days
      : state.definition.window.kind === 'calendar-weeks' ? state.definition.window.weeks
        : state.definition.window.kind === 'schedule-periods' ? state.definition.window.count : 7);
    syncWindow();
    if (state.definition.sampling.kind === 'weekly') {
      samplingSelect.value = 'weekly';
      activeWeeksInput.value = String(state.definition.sampling.activeWeeks ?? '');
      selectedWeekdays.clear();
      state.definition.sampling.weekdays.forEach(day => selectedWeekdays.add(day));
    } else if (state.definition.sampling.kind === 'every-n-days') {
      samplingSelect.value = state.definition.sampling.interval === 1 ? 'daily' : 'interval';
      intervalInput.value = String(state.definition.sampling.interval);
    } else samplingSelect.value = 'none';
    aggregateSelect.value = state.definition.windowAggregate;
    for (const [key, button] of presetButtons) {
      button.classList.toggle('is-active', key === selectedPreset);
      button.setAttribute('aria-pressed', String(key === selectedPreset));
    }
    createSubmit.empty();
    setIcon(createSubmit.createSpan({ attr: { 'aria-hidden': 'true' } }), 'check');
    createSubmit.createSpan({ text: '保存指标' });
    createForm.hidden = false;
    metricEditor?.dialog.classList.add('is-managing-metric');
    if (additionalRules) editorTools?.prepend(additionalRules.root);
    presetSelectSync();
    aggregateSelect.value = state.definition.windowAggregate;
    if (metricLifecycle && metricEditor) {
      const archived = policy.state === 'archived';
      const actions = splitDataDesk ? [['删除指标', 'trash-2', 'deleted']] as const : [
        archived ? ['恢复指标', 'archive-restore', 'active'] as const : ['归档指标', 'archive', 'archived'] as const,
        ['删除指标', 'trash-2', 'deleted'],
      ] as const;
      for (const [label, icon, next] of actions) {
        const button = metricLifecycle.createEl('button', {
          cls: 'sws-project-data-tool' + (next === 'deleted' ? ' is-danger' : ''),
          attr: { type: 'button', title: label, 'aria-label': label },
        });
        setIcon(button, icon);
        button.onclick = () => {
          const effect = splitDataDesk ? '只移除这条统计，原始记录和其他统计不变。' : next === 'deleted' ? '此指标及其记录将从项目中移除，无法在工作台恢复。' : '历史记录会保留。';
          if (creatingMetric || !doc.defaultView?.confirm(`${label}「${state.definition.name}」？${effect}`)) return;
          creatingMetric = true;
          editorError.empty();
          createForm.inert = true;
          metricEditor.setBusy(true);
          void (splitDataDesk ? deleteLegacyStatistic(state) : reviseLifecycle(state, next)).then(() => { metricEditor.close(); renderMetrics(); updateProgressSummary(); })
            .catch(error => { editorError.setText(String(error)); })
            .finally(() => { creatingMetric = false; createForm.inert = false; metricEditor.setBusy(false); });
        };
      }
    }
    if (splitDataDesk) nameInput.value = policy.originalStatisticName ?? state.definition.name;
    if (metricEditor) metricEditor.open('管理指标', trigger, undefined, metricAdd ?? undefined);
    else nameInput.focus();
  };

  async function reviseProjectDefinition(state: MetricAggregateState, patch: Partial<MetricDefinition>) {
    if (!presenter.runtime.reviseMetric) throw Error('定义写入不可用。');
    const d = state.definition;
    await presenter.runtime.reviseMetric(metricId(), d.metricId, { ...d, ...patch, ruleRevision: d.ruleRevision + 1, ruleRecordedAt: nowIso() }, d.ruleRevision);
  }
  function saveProjectStatistics(state: MetricAggregateState, statistics: ProjectStatistic[]) {
    const d = state.definition;
    return reviseProjectDefinition(state, { projectPolicy: { ...d.projectPolicy!,
      ...(projectHasOriginalStatistic(state.definition) && effectiveProjectMetricComparator(d) === 'none' ? { retainOriginalStatistic: true } : {}), statistics } });
  }
  function deleteLegacyStatistic(state: MetricAggregateState) {
    const { originalStatisticName: _name, retainOriginalStatistic: _retained, ...policy } = state.definition.projectPolicy!;
    return reviseProjectDefinition(state, { comparator: 'none', progressDirection: null, target: null, baseline: null, purpose: 'record-only', emptyAdHocDeltaAsZero: false,
      projectPolicy: { ...policy, statistics: policy.statistics ?? [] } });
  }
  function openSourceActions(state: MetricAggregateState, trigger: HTMLElement) {
    if (!setup) return;
    const d = state.definition;
    setup.body.replaceChildren();
    setup.body.createEl('p', { cls: 'sws-project-source-label', text: d.name });
    const feedback = setup.body.createDiv({ cls: 'sws-project-data-error', attr: { role: 'alert' } });
    const actions = setup.body.createDiv('sws-project-data-dialog-actions');
    const archive = d.projectPolicy?.state === 'archived' ? ['恢复数据源', 'archive-restore', 'active'] as const : ['归档数据源', 'archive', 'archived'] as const;
    for (const [label, icon, stateName] of [archive, ['删除数据源', 'trash-2', 'deleted'] as const]) {
      const button = dataIcon(actions, icon, label, handleAsyncAction(async () => {
        if (stateName === 'deleted' && !doc.defaultView?.confirm(`删除「${d.name}」？该数据源、原始记录及其关联指标将从项目工作台移除。`)) return;
        setup.setBusy(true);
        actions.inert = true;
        feedback.empty();
        try { await reviseLifecycle(state, stateName); refreshAfterDialog = true; setup.close(); }
        catch (err) { feedback.setText(String(err)); }
        finally { actions.inert = false; setup.setBusy(false); }
      }));
      if (stateName === 'deleted') button.classList.add('is-danger');
    }
    setup.open('管理数据源', trigger, undefined, metricAdd ?? undefined);
  }
  function openSplitSetup(trigger: HTMLElement) {
    if (!setup) return;
    if (dataView === 'record') {
      setup.openSetup('新建数据源', trigger, buildProjectSourceFields, async ({ name, unit, value }) => {
        if (!binding?.projectId || !presenter.runtime.createMetric) throw Error('数据源创建入口不可用。');
        const at = nowIso(), day = localDateAt(at, workspaceTimeZone), id = `metric-${metricId()}`;
        const start = projectMetricTerm(project, day).validFrom;
        const definition = newProjectMetric({ metricId: id, projectId: binding.projectId,
          name, unitCode: unit, preset: 'quantity', target: null, comparator: 'none', baseline: null,
          sampling: { kind: 'ad-hoc' }, window: { kind: 'all-history' }, aggregate: 'sum', minimumCoverage: 0,
          validFrom: start < day ? start : day, validUntil: null, workspaceTimeZone, at,
          projectPolicy: { version: 1, preset: 'quantity', term: 'independent', missing: 'allow', bucket: 'day', state: 'active', statistics: [] },
        });
        const initial: MetricObservation[] = [];
        if (value !== null) {
          const observationId = metricId();
          initial.push({ observationId, commandId: observationId, metricId: id, definitionRevision: 1, periodKey: day,
            occurredAt: at, recordedAt: at, value, unitCode: definition.unitCode, source: 'manual' });
        }
        await presenter.runtime.createMetric(metricId(), definition, initial);
        recordMetricId = id;
        recordDate = '';
        rawDesk.recordPin = undefined;
        rawDesk.recordCalendarScrollLeft = undefined;
        refreshAfterDialog = true;
      });
      return;
    }
    const sources = metricStates().filter(({ definition }) => definition.projectPolicy?.state === 'active');
    if (!sources.length) {
      setup.body.replaceChildren();
      setup.body.createEl('p', { cls: 'sws-project-source-label', text: '先建立数据源，才能从原始记录计算指标。' });
      const button = setup.body.createEl('button', { cls: 'mod-cta', text: '去记录页', attr: { type: 'button' } });
      button.onclick = () => { dataView = 'record'; refreshAfterDialog = true; setup.close(); };
      setup.open('新建指标', trigger, button);
      return;
    }
    setup.openSetup('新建指标', trigger, host => {
      const chooser = createProjectDataChoice(createProjectProperty(host, '基于数据源'), '数据源', sources.map(({ definition }) => [definition.metricId, definition.name]));
      chooser.value = sources.some(({ definition }) => definition.metricId === selectedMetricId) ? selectedMetricId! : sources[0].definition.metricId;
      const source = () => {
        const d = sources.find(({ definition }) => definition.metricId === chooser.value)!.definition;
        return { name: d.name, unit: projectMetricUnit(d), scale: d.measurement === 'duration' ? 60 : 1 };
      };
      const fields = buildProjectStatisticFields(host, source);
      chooser.addEventListener('change', fields.refresh);
      return { focus: chooser.root.querySelector('button')!, read: () => ({ sourceId: chooser.value, rule: fields.read(metricId()) }) };
    }, async ({ sourceId, rule }) => {
      const current = metricStates().find(({ definition }) => definition.metricId === sourceId && definition.projectPolicy?.state === 'active');
      if (!current) throw Error('该数据源已不可用，请关闭后重新选择。');
      const definitions = current.definition.projectPolicy?.statistics ?? [];
      const used = new Set(definitions.map(existing => existing.name));
      if (projectHasOriginalStatistic(current.definition)) used.add(current.definition.projectPolicy?.originalStatisticName ?? current.definition.name);
      const base = rule.name;
      for (let i = 2; used.has(rule.name); i++) { const suffix = ` ${i}`; rule.name = base.slice(0, 80 - suffix.length) + suffix; }
      await saveProjectStatistics(current, [...definitions, rule]);
      selectedMetricId = sourceId;
      desk.ruleId = rule.id;
      savePrefs();
      refreshAfterDialog = true;
    });
  }

  const projectTodos = () => binding?.projectId ? presenter.runtime.query.read({ projectId: binding.projectId }) : [];
  const metricStates = () => binding?.projectId ? phaseOneProjectMetrics(presenter.runtime.query, binding.projectId) : [];
  const metricEvaluations = () => (binding?.projectId
    ? phaseOneProjectMetrics(presenter.runtime.query, binding.projectId, { includeDeleted: true }) : [])
    .map(state => evaluateProjectMetric(state, project, focusSessions, workspaceToday()));
  const currentPlanEvaluation = (plan: ProjectProgressPlan) => evaluateProjectProgressPlan({
    projectId: binding?.projectId ?? '', plan, todos: projectTodos(), metrics: metricEvaluations()
  });
  const buildProgressPlanFromControls = (): ProjectProgressPlan => {
    const next: ProjectProgressPlan = {
      version: 2,
      members: memberControls.map(item => {
        const weight = Number(item.weight.value);
        if (!item.weight.value.trim() || !Number.isFinite(weight) || weight < 0 || weight > 100)
          throw new Error('权重须在 0 至 100 之间。');
        const includeInProgress = item.include.getAttribute('aria-pressed') === 'true';
        const requiredForCompletion = item.required.getAttribute('aria-pressed') === 'true';
        return item.kind === 'metric'
          ? { kind: 'metric', metricId: item.id, includeInProgress, weight, requiredForCompletion }
          : { kind: 'todo', todoId: item.id, includeInProgress, weight, requiredForCompletion };
      }),
    };
    currentPlanEvaluation(next);
    return next;
  };
  const updateProgressSummary = (plan: ProjectProgressPlan = projectProgressPlan, preview = false): void => {
    // This projection can evaluate all metrics; don't build an invisible
    // preview synchronously in the runtime's durable-save notification.
    if (progressDialog && !progressDialog.dialog.open) return;
    try {
      const evaluation = currentPlanEvaluation(plan);
      progressSummary.replaceChildren();
      const score = evaluation.progress === null ? '—' : Math.round(evaluation.progress * 100) + '%';
      const coverage = evaluation.totalWeight ? Math.round(evaluation.knownWeight / evaluation.totalWeight * 100) + '%'
        + ' · ' + evaluation.knownWeight + '/' + evaluation.totalWeight : '—';
      const track = progressSummary.createDiv('sws-project-progress-preview-track');
      const fill = track.createDiv('sws-project-progress-preview-fill');
      fill.style.width = evaluation.progress === null ? '0%' : Math.min(100, Math.max(0, evaluation.progress * 100)) + '%';
      const stats = progressSummary.createDiv('sws-project-progress-stats');
      for (const [name, value] of [[preview ? '预览进度' : '已评价进度', score], ['权重覆盖', coverage]]) {
        const item = stats.createDiv();
        item.createSpan({ text: name });
        item.createEl('strong', { text: value });
      }
      const blockers = projectCompletionBlockers(plan, projectTodos(), evaluation.blockers);
      if (blockers.length) {
        const blocked = progressSummary.createEl('details', { cls: 'sws-project-progress-blockers' });
        blocked.createEl('summary', { text: '结项待完成 · ' + blockers.length });
        const items = blocked.createEl('ul');
        for (const blocker of blockers) items.createEl('li', { text: blocker });
      } else progressSummary.createDiv({ text: '结项条件已满足', cls: 'sws-project-progress-ready' });
    } catch (error) {
      progressSummary.setText(error instanceof Error ? error.message : '进度计划暂不可计算。');
    }
  };
  const previewProgressSummary = (): void => {
    try { updateProgressSummary(buildProgressPlanFromControls(), true); }
    catch (error) {
      progressSummary.replaceChildren();
      progressSummary.createDiv({ cls: 'sws-project-progress-invalid', text: error instanceof Error ? error.message : '请检查权重设置。' });
    }
  };
  const renderProgressControls = (): void => {
    progressRows.replaceChildren();
    progressError.empty();
    memberControls = [];
    const selected = new Map(projectProgressPlan.members.map(member =>
      [`${member.kind}:${member.kind === 'metric' ? member.metricId : member.todoId}`, member]));
    const legacyRequiresAllTodos = projectPlanUsesLegacyTodoCompletionRule(projectProgressPlan);
    const metricGroup = progressRows.createDiv('sws-project-progress-group');
    const todoGroup = progressRows.createDiv('sws-project-progress-group');
    metricGroup.createEl('h3', { text: '指标' });
    todoGroup.createEl('h3', { text: '待办' });
    const addControl = (kind: MemberControl['kind'], id: string, title: string, canInclude = true, description = '', defaultIncluded = false): void => {
      const current = selected.get(kind + ':' + id);
      const currentIncluded = current ? projectProgressPlan.version !== 2 || current.includeInProgress === true
        : projectProgressPlan.version === 1 ? false : defaultIncluded;
      const row = (kind === 'metric' ? metricGroup : todoGroup).createDiv('sws-p3-project-progress-row sws-project-progress-item');
      const include = row.createEl('button', { cls: 'sws-project-progress-toggle', attr: {
        type: 'button', 'aria-label': (currentIncluded ? '移出项目进度 ' : '纳入项目进度 ') + title,
        title: currentIncluded ? '移出项目进度' : canInclude ? '纳入项目进度' : '已归档',
        'aria-pressed': String(currentIncluded),
      } });
      setIcon(include, currentIncluded ? 'check-circle-2' : 'circle');
      include.disabled = !canInclude && !currentIncluded;
      const identity = row.createDiv('sws-project-progress-identity');
      identity.createEl('strong', { text: title });
      if (description) identity.createSpan({ text: description, cls: 'sws-project-progress-description' });
      const controls = row.createDiv('sws-project-progress-controls');
      const weight = controls.createEl('input', { attr: {
        type: 'number', min: '0', max: '100', step: 'any', value: String(current?.weight ?? 1), 'aria-label': title + '权重',
      } });
      const requiredByDefault = kind === 'todo' && legacyRequiresAllTodos || current?.requiredForCompletion === true;
      const required = controls.createEl('button', { cls: 'sws-project-progress-required', attr: {
        type: 'button', 'aria-label': (requiredByDefault ? '取消结项必需 ' : '设为结项必需 ') + title,
        title: requiredByDefault ? '取消结项必需' : '设为结项必需', 'aria-pressed': String(requiredByDefault),
      } });
      setIcon(required, 'flag');
      const sync = (): void => {
        const enabled = include.getAttribute('aria-pressed') === 'true';
        include.disabled = !canInclude && !enabled;
        row.classList.toggle('is-selected', enabled);
        const requiredActive = required.getAttribute('aria-pressed') === 'true';
        required.disabled = !canInclude && !requiredActive;
        required.classList.toggle('is-active', requiredActive);
        required.setAttribute('aria-label', (required.getAttribute('aria-pressed') === 'true' ? '取消结项必需 ' : '设为结项必需 ') + title);
        required.title = required.getAttribute('aria-pressed') === 'true' ? '取消结项必需' : '设为结项必需';
        include.setAttribute('aria-label', (enabled ? '移出项目进度 ' : '纳入项目进度 ') + title);
        include.title = !canInclude && !enabled ? '已归档，无法调整' : enabled ? '移出项目进度' : '纳入项目进度';
      };
      include.addEventListener('click', () => {
        if (include.disabled) return;
        const enabled = include.getAttribute('aria-pressed') !== 'true';
        include.setAttribute('aria-pressed', String(enabled));
        setIcon(include, enabled ? 'check-circle-2' : 'circle');
        sync();
        previewProgressSummary();
      });
      required.addEventListener('click', () => {
        if (required.disabled) return;
        required.setAttribute('aria-pressed', String(required.getAttribute('aria-pressed') !== 'true'));
        sync();
        previewProgressSummary();
      });
      weight.addEventListener('input', previewProgressSummary);
      sync();
      memberControls.push({ kind, id, include, required, weight });
    };
    metricStates().forEach(({ definition }) => {
      if (!projectHasOriginalStatistic(definition)) return;
      const active = definition.projectPolicy?.state === 'active';
      const eligible = metricProgressDirection(definition) !== null;
      const description = !active ? '已归档'
        : eligible ? '已设置归一化进度'
          : '设置初始值与目标后即可计算进度';
      addControl('metric', definition.metricId, definition.projectPolicy?.originalStatisticName ?? definition.name, active, description, active && eligible);
    });
    const visitTodos = (nodes: readonly TodoChild[], prefix = ''): void => {
      nodes.forEach(todo => {
        addControl('todo', todo.todoId, `${prefix}${todo.title}`, true, '任务完成度自动归一化');
        visitTodos(todo.children, `${prefix}↳ `);
      });
    };
    visitTodos(projectTodos());
    if (metricGroup.childElementCount === 1) metricGroup.createDiv({ text: '暂无指标', cls: 'smart-homepage-muted' });
    if (todoGroup.childElementCount === 1) todoGroup.createDiv({ text: '暂无待办', cls: 'smart-homepage-muted' });
    updateProgressSummary(projectProgressPlan);
  };
  progressSave.addEventListener('click', () => {
    let next: ProjectProgressPlan;
    try {
      next = buildProgressPlanFromControls();
    } catch (error) { progressError.setText(error instanceof Error ? error.message : '进度计划无效。'); return; }
    progressError.empty();
    progressSave.disabled = true;
    progressDialog?.setBusy(true);
    progressRows.inert = true;
    void plugin.saveProjectProgressPlan(project, next).then(() => {
      projectProgressPlan = next;
      progressDialog?.close();
      renderMetrics();
      updateProgressSummary();
      new Notice('项目进度构成已保存。');
    }).catch(error => progressError.setText('进度构成未保存 · ' + (error instanceof Error ? error.message : String(error))))
      .finally(() => { progressSave.disabled = false; progressRows.inert = false; progressDialog?.setBusy(false); });
  });
  metricAdd?.addEventListener('click', () => {
    if (!canChangeDesk()) return;
    if (splitDataDesk) { openSplitSetup(metricAdd); return; }
    resetMetricEditor();
    if (metricEditor) metricEditor.open('新增指标', metricAdd, nameInput);
    else { createForm.hidden = !createForm.hidden; if (!createForm.hidden) nameInput.focus(); }
  });
  metricEditor?.dialog.addEventListener('close', () => {
    if (refreshAfterDialog && root.isConnected) {
      renderMetrics();
      metricAdd?.focus({ preventScroll: true });
    }
  });
  resetMetricEditor();
  renderMetrics();
  if (splitDataDesk) options.onDataViewReady?.(toggleDataView);
  progressSection.hidden = !canWriteMetrics || (v3 && !settingsAction);
  if (!v3) renderProgressControls();
  createForm.addEventListener('submit', event => {
    event.preventDefault();
    if (creatingMetric) return;
    creatingMetric = true;
    editorError.empty();
    createSubmit.disabled = true;
    metricEditor?.setBusy(true);
    createForm.inert = true;
    void createFreshMetric().catch(error => editorError.setText(error instanceof Error ? error.message : String(error)))
      .finally(() => {
        creatingMetric = false;
        createSubmit.disabled = false;
        createForm.inert = false;
        metricEditor?.setBusy(false);
        createForm.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      });
  });
  void refreshFocus();
  if (options.metricsOnly) {
    let disposed = false;
    let unsubscribe = () => {};
    const unsubscribeFocus = focus.subscribeFocusHistory?.(() => { void refreshFocus(); }) ?? (() => {});
    const dispose = (): void => { if (disposed) return; disposed = true; unsubscribe(); unsubscribeFocus(); disposeMetricLayout(); root.remove(); };
    unsubscribe = presenter.subscribe(() => { if (disposed) return; if (root.isConnected) { renderMetrics(); updateProgressSummary(); } else dispose(); });
    return dispose;
  }
  }
  // The task area is the shared Today workbench, mounted by the canonical panel.
  const taskArea = root.createDiv('sws-project-v4-execution-tasks');
  const quiet = (message: string): void => { taskArea.createDiv({ cls: 'sws-project-quiet-empty', text: message }); };
  if (!binding || binding.status === 'unbound' || binding.projectId === null) {
    quiet('项目缺少唯一的持久项目 ID。已阻止接入 canonical 待办；请先完成独立身份修复审查。');
    return () => { disposeMetricLayout(); root.remove(); };
  }
  const owner = presenter.runtime.projectPort?.();
  if (!owner) {
    quiet('canonical Todo Owner 未就绪，未执行旧项目待办写入。');
    return () => { disposeMetricLayout(); root.remove(); };
  }
  const panel = mountCanonicalProjectPanel(taskArea, presenter,
    message => new Notice(`项目任务：${message}`, 6000), binding.projectId, focus);
  const info = focus.projects ?? bindProjectMetadata(data.projects)
    .filter(item => item.status === 'bound' && item.projectId !== null)
    .map(item => ({
      id: item.projectId!,
      name: item.metadata.name,
      icon: item.metadata.cover.kind === 'preset' ? item.metadata.cover.icon : 'folder-kanban',
      tone: item.metadata.cover.tone,
    }));
  panel.update(presenter.tasks(), info);
  let disposed = false;
  let unsubscribe = () => {};
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
    disposeMetricLayout();
    panel.dispose();
  };
  unsubscribe = presenter.subscribe(() => {
    if (disposed) return;
    if (!root.isConnected) {
      dispose();
      return;
    }
    panel.update(presenter.tasks(), info);
  });
  return dispose;
}
