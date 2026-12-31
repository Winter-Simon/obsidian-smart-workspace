import { setIcon } from 'obsidian';
import { t } from '../i18n/messages';
import { parseDate } from '../utils/date';
import type { ProjectCreateValue, ProjectItem } from '../data/projects';
import type { ProjectProgressPlan } from '../data/project-storage';
import { projectRailProgressLabel } from '../data/project-rail-progress';
import { statisticProgress } from '../data/project-statistics';
import { ruleSentence } from './project-rule-composer';
import type { TodoChild } from '../todo/model';
import type { TodoQuery } from '../todo/store';
import type { FocusSession } from '../focus/types';
import { metricProgressDirection } from '../todo/metric-evaluator';
import { evaluatePhaseOneProject, phaseOneProjectMetrics, projectMetricUnit,
  projectPlanUsesLegacyTodoCompletionRule } from '../todo/project-metric-phase1';
import { automaticProjectProgressPlan, projectPlanMetricIndex, projectStatisticHasTarget, usesAutomaticProjectWeights } from '../todo/project-progress-plan';

/** Draft only. Opening the disclosure alone must never upgrade a legacy plan. */
export function mountProjectPlanEditor(host: HTMLElement, project: ProjectItem, draft: ProjectCreateValue,
  query: TodoQuery, sessions: () => readonly FocusSession[] | null) {
  const projectTodos = () => query.read({ projectId: project.stableId });
  const sources = phaseOneProjectMetrics(query, project.stableId, { includeDeleted: true });
  const automaticPlan = (previous?: ProjectProgressPlan) =>
    automaticProjectProgressPlan(project.stableId, projectTodos(), sources, previous);
  const stored = project.phaseOnePlan;
  const projectProgressPlan = !stored || usesAutomaticProjectWeights(stored) ? automaticPlan(stored) : stored;
  let automatic = !!projectProgressPlan.automaticWeights;
  let dirty = false;
  const progressSummary = host.createDiv({ cls: 'sws-p3-project-progress-summary', attr: { 'aria-live': 'polite' } });
  const mode = host.createEl('button', { cls: 'sws-project-plan-mode', attr: {
    type: 'button', 'data-plan-mode': 'automatic', 'aria-pressed': String(automatic),
  } });
  mode.createSpan({ text: t('projects.automaticWeights') });
  const modeIcon = mode.createSpan();
  const details = host.createEl('details', { cls: 'sws-project-plan-options' });
  const options = details.createEl('summary');
  const progressRows = details.createDiv('sws-p3-project-progress-rows');
  details.createDiv({ cls: 'sws-project-flag-hint', text: t('projects.closeFlagHint') });
  type MemberControl = { row: HTMLElement; kind: 'metric' | 'todo'; id: string; include: HTMLButtonElement; required: HTMLButtonElement; weight: HTMLInputElement };
  const memberControls: MemberControl[] = [];
  const currentPlanEvaluation = (plan: ProjectProgressPlan) => evaluatePhaseOneProject(query, {
    ...project, phaseOnePlan: plan, startDate: parseDate(draft.startDate), dueDate: parseDate(draft.dueDate),
  }, sessions(), new Date().toISOString());
  const buildProgressPlanFromControls = (): ProjectProgressPlan => {
    const next: ProjectProgressPlan = {
      version: 2,
      members: memberControls.filter(item => !item.include.disabled || !item.required.disabled).map(item => {
        const weight = automatic ? 0 : Number(item.weight.value);
        if (!automatic && (!item.weight.value.trim() || !Number.isFinite(weight) || weight < 0 || weight > 100))
          throw new Error(t('projects.invalidWeight'));
        const includeInProgress = item.include.getAttribute('aria-pressed') === 'true';
        const requiredForCompletion = item.required.getAttribute('aria-pressed') === 'true';
        return item.kind === 'metric'
          ? { kind: 'metric', metricId: item.id, includeInProgress, weight, requiredForCompletion }
          : { kind: 'todo', todoId: item.id, includeInProgress, weight, requiredForCompletion };
      }),
    };
    return automatic ? automaticPlan(next) : next;
  };
  const updateProgressSummary = (plan: ProjectProgressPlan = projectProgressPlan, preview = false): void => {
    try {
      const snapshot = currentPlanEvaluation(plan);
      const evaluation = snapshot.evaluation;
      progressSummary.replaceChildren();
      const score = evaluation.progress === null ? '—' : projectRailProgressLabel(evaluation.progress * 100);
      const weights = { todo: 0, metric: 0 };
      for (const { member, progress } of evaluation.members) {
        if (progress !== null && (plan.version !== 2 || member.includeInProgress)) weights[member.kind] += member.weight;
      }
      const total = weights.metric + weights.todo;
      const todos = automatic && weights.metric && weights.todo ? 50 : total ? Math.round(100 * weights.todo / total) : 0;
      const track = progressSummary.createDiv('sws-project-progress-preview-track');
      const fill = track.createDiv('sws-project-progress-preview-fill');
      fill.style.width = evaluation.progress === null ? '0%' : Math.min(100, Math.max(0, evaluation.progress * 100)) + '%';
      const stats = progressSummary.createDiv('sws-project-progress-stats');
      stats.createEl('strong', { text: (preview ? t('projects.planPreview') : t('projects.planScore')) + ' ' + score });
      if (total) stats.createSpan({ text: t('projects.weightSplit', { todos, statistics: 100 - todos }) });
      if (automatic) progressSummary.createDiv({ cls: 'sws-project-weight-hint', text: t('projects.equalGroups') });
      const blockers = snapshot.blockers;
      if (blockers.length) {
        const blocked = progressSummary.createEl('details', { cls: 'sws-project-progress-blockers' });
        blocked.createEl('summary', { text: t('projects.pendingClose', { count: blockers.length }) });
        const items = blocked.createEl('ul');
        for (const blocker of blockers) items.createEl('li', { text: blocker });
      } else progressSummary.createDiv({ text: t('projects.canClose'), cls: 'sws-project-progress-ready' });
    } catch (error) {
      progressSummary.setText(error instanceof Error ? error.message : t('projects.planInvalid'));
    }
  };
  const previewProgressSummary = (): void => {
    dirty = true;
    try { updateProgressSummary(buildProgressPlanFromControls(), true); }
    catch (error) {
      progressSummary.replaceChildren();
      progressSummary.createDiv({ cls: 'sws-project-progress-invalid', text: error instanceof Error ? error.message : t('projects.invalidWeight') });
    }
  };
  const renderProgressControls = (): void => {
    const selected = new Map(projectProgressPlan.members.map(member =>
      [`${member.kind}:${member.kind === 'metric' ? member.metricId : member.todoId}`, member]));
    const legacyRequiresAllTodos = projectPlanUsesLegacyTodoCompletionRule(projectProgressPlan);
    const metricGroup = progressRows.createDiv('sws-project-progress-group');
    const todoGroup = progressRows.createDiv('sws-project-progress-group');
    metricGroup.createEl('h3', { text: t('projects.membersMetrics') });
    todoGroup.createEl('h3', { text: t('projects.membersTodos') });
    const addControl = (kind: MemberControl['kind'], id: string, title: string, description: string,
      { canInclude = true, canRequire = true, defaultRequired = false, unavailable = description } = {}): void => {
      const current = selected.get(kind + ':' + id);
      const currentIncluded = !!current && (projectProgressPlan.version !== 2 || current.includeInProgress === true);
      const row = (kind === 'metric' ? metricGroup : todoGroup).createDiv('sws-p3-project-progress-row sws-project-progress-item');
      row.setAttribute('data-member-kind', kind);
      row.setAttribute('data-member-id', id);
      const include = row.createEl('button', { cls: 'sws-project-progress-toggle', attr: {
        type: 'button', 'aria-pressed': String(currentIncluded),
      } });
      setIcon(include, currentIncluded ? 'check-circle-2' : 'circle');
      const identity = row.createDiv('sws-project-progress-identity');
      identity.createEl('strong', { text: title });
      if (description) identity.createSpan({ text: description, cls: 'sws-project-progress-description' });
      const controls = row.createDiv('sws-project-progress-controls');
      const weight = controls.createEl('input', { attr: {
        type: 'number', min: '0', max: '100', step: 'any', value: String(current?.weight ?? 1), 'aria-label': title + ' · ' + t('projects.weight'),
      } });
      const requiredByDefault = defaultRequired || current?.requiredForCompletion === true;
      const required = controls.createEl('button', { cls: 'sws-project-progress-required', attr: {
        type: 'button', 'aria-pressed': String(requiredByDefault),
      } });
      setIcon(required, 'flag');
      const sync = (): void => {
        const enabled = include.getAttribute('aria-pressed') === 'true';
        include.disabled = !canInclude && !enabled;
        row.classList.toggle('is-selected', enabled);
        const requiredActive = required.getAttribute('aria-pressed') === 'true';
        weight.disabled = !canInclude;
        required.disabled = !canRequire && !requiredActive;
        row.hidden = automatic && required.disabled;
        required.classList.toggle('is-active', requiredActive);
        required.setAttribute('aria-label', (requiredActive ? t('projects.unrequire') : t('projects.require')) + ' ' + title);
        required.title = required.disabled ? unavailable : requiredActive ? t('projects.unrequire') : t('projects.require');
        include.setAttribute('aria-label', (enabled ? t('projects.removeMember') : t('projects.includeMember')) + ' ' + title);
        include.title = include.disabled ? unavailable : enabled ? t('projects.removeMember') : t('projects.includeMember');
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
      memberControls.push({ row, kind, id, include, required, weight });
    };
    const metrics = projectPlanMetricIndex(project.stableId, sources);
    for (const [id, { source: { definition }, label, rule }] of metrics.choices) {
      const active = definition.projectPolicy?.state === 'active';
      const normalized = rule ? statisticProgress(rule, rule.target) !== null : metricProgressDirection(definition) !== null;
      const targeted = projectStatisticHasTarget(definition, rule);
      const status = !active ? t('projects.memberArchived') : !targeted ? t('projects.setTarget')
        : normalized ? t('projects.normalized') : t('projects.confirmBaseline');
      const { measurement, unitCode } = definition;
      const description = rule ? [definition.name, ruleSentence(rule, measurement === 'duration' ? 60 : 1,
        projectMetricUnit({ measurement, unitCode })), ...(!active || !normalized ? [status] : [])].join(' · ') : status;
      addControl('metric', id, label, description, { canInclude: active && normalized, canRequire: active && targeted, unavailable: status });
    }
    const visitTodos = (nodes: readonly TodoChild[], prefix = ''): void => {
      nodes.forEach(todo => {
        addControl('todo', todo.todoId, `${prefix}${todo.title}`, t('projects.autoProgress'), { defaultRequired: !prefix && legacyRequiresAllTodos });
        visitTodos(todo.children, `${prefix}↳ `);
      });
    };
    visitTodos(projectTodos());
    // An unavailable member stays visible until explicitly removed. A change to
    // another weight must not silently drop its closing requirement.
    const visible = new Set(memberControls.map(item => item.kind + ':' + item.id));
    for (const [key, member] of selected) {
      if (member.kind === 'metric' && metrics.removed(member.metricId)) continue;
      if (!visible.has(key)) addControl(member.kind, member.kind === 'metric' ? member.metricId : member.todoId,
        t('projects.missingMember'), key, { canInclude: false, canRequire: false, unavailable: t('projects.missingMember') });
    }
    if (metricGroup.childElementCount === 1) metricGroup.createDiv({ text: t('projects.noMembersMetrics'), cls: 'smart-homepage-muted' });
    if (todoGroup.childElementCount === 1) todoGroup.createDiv({ text: t('projects.noMembersTodos'), cls: 'smart-homepage-muted' });
    updateProgressSummary(projectProgressPlan);
  };
  const displayMode = () => {
    mode.setAttribute('aria-pressed', String(automatic));
    setIcon(modeIcon, automatic ? 'toggle-right' : 'toggle-left');
    options.setText(t(automatic ? 'projects.closeFlags' : 'projects.manualMembers'));
    details.open = !automatic;
    progressRows.classList.toggle('is-automatic', automatic);
    for (const { row, weight, include, required } of memberControls) {
      weight.hidden = include.hidden = automatic;
      row.hidden = automatic && required.disabled;
    }
  };
  renderProgressControls();
  displayMode();
  mode.addEventListener('click', () => {
    automatic = !automatic;
    displayMode();
    previewProgressSummary();
  });
  return {
    refresh() {
      if (dirty) previewProgressSummary();
      else updateProgressSummary();
    },
    read() {
      if (!dirty) return;
      const next = buildProgressPlanFromControls();
      currentPlanEvaluation(next);
      return next;
    },
  };
}
