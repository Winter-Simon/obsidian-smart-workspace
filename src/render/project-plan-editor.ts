import { setIcon } from 'obsidian';
import { t } from '../i18n/messages';
import { parseDate } from '../utils/date';
import type { ProjectCreateValue, ProjectItem } from '../data/projects';
import type { ProjectProgressPlan } from '../data/project-storage';
import { projectHasOriginalStatistic } from '../data/project-statistics';
import type { TodoChild } from '../todo/model';
import type { TodoQuery } from '../todo/store';
import type { FocusSession } from '../focus/types';
import { localDateAt, metricProgressDirection } from '../todo/metric-evaluator';
import { evaluateProjectMetric, phaseOneProjectMetrics, projectCompletionBlockers,
  projectPlanUsesLegacyTodoCompletionRule, PROJECT_METRIC_ZONE } from '../todo/project-metric-phase1';
import { evaluateProjectProgressPlan } from '../todo/project-progress-plan';

/** Draft only. Opening the disclosure alone must never upgrade a legacy plan. */
export function mountProjectPlanEditor(host: HTMLElement, project: ProjectItem, draft: ProjectCreateValue,
  query: TodoQuery, sessions: () => readonly FocusSession[] | null) {
  const projectProgressPlan: ProjectProgressPlan = project.phaseOnePlan?.version
    ? project.phaseOnePlan : { version: 1, members: [] };
  const projectTodos = () => query.read({ projectId: project.stableId });
  const metricStates = () => phaseOneProjectMetrics(query, project.stableId);
  const metricEvaluations = () => {
    const preview = { ...project, startDate: parseDate(draft.startDate), dueDate: parseDate(draft.dueDate) };
    const asOf = localDateAt(new Date().toISOString(), PROJECT_METRIC_ZONE);
    const history = sessions();
    return phaseOneProjectMetrics(query, project.stableId, { includeDeleted: true })
      .map(state => evaluateProjectMetric(state, preview, history, asOf));
  };
  let dirty = false;
  const progressSummary = host.createDiv({ cls: 'sws-p3-project-progress-summary', attr: { 'aria-live': 'polite' } });
  const progressRows = host.createDiv('sws-p3-project-progress-rows');
  type MemberControl = { kind: 'metric' | 'todo'; id: string; include: HTMLButtonElement; required: HTMLButtonElement; weight: HTMLInputElement };
  const memberControls: MemberControl[] = [];
  const currentPlanEvaluation = (plan: ProjectProgressPlan) => evaluateProjectProgressPlan({
    projectId: project.stableId, plan, todos: projectTodos(), metrics: metricEvaluations()
  });
  const buildProgressPlanFromControls = (): ProjectProgressPlan => {
    const next: ProjectProgressPlan = {
      version: 2,
      members: memberControls.map(item => {
        const weight = Number(item.weight.value);
        if (!item.weight.value.trim() || !Number.isFinite(weight) || weight < 0 || weight > 100)
          throw new Error(t('projects.invalidWeight'));
        const includeInProgress = item.include.getAttribute('aria-pressed') === 'true';
        const requiredForCompletion = item.required.getAttribute('aria-pressed') === 'true';
        return item.kind === 'metric'
          ? { kind: 'metric', metricId: item.id, includeInProgress, weight, requiredForCompletion }
          : { kind: 'todo', todoId: item.id, includeInProgress, weight, requiredForCompletion };
      }),
    };
    return next;
  };
  const updateProgressSummary = (plan: ProjectProgressPlan = projectProgressPlan, preview = false): void => {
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
      for (const [name, value] of [[preview ? t('projects.planPreview') : t('projects.planScore'), score], [t('projects.planCoverage'), coverage]]) {
        const item = stats.createDiv();
        item.createSpan({ text: name });
        item.createEl('strong', { text: value });
      }
      const blockers = projectCompletionBlockers(plan, projectTodos(), evaluation.blockers);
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
    const addControl = (kind: MemberControl['kind'], id: string, title: string, canInclude = true, description = '', defaultIncluded = false): void => {
      const current = selected.get(kind + ':' + id);
      const currentIncluded = current ? projectProgressPlan.version !== 2 || current.includeInProgress === true
        : projectProgressPlan.version === 1 ? false : defaultIncluded;
      const row = (kind === 'metric' ? metricGroup : todoGroup).createDiv('sws-p3-project-progress-row sws-project-progress-item');
      const include = row.createEl('button', { cls: 'sws-project-progress-toggle', attr: {
        type: 'button', 'aria-label': (currentIncluded ? t('projects.removeMember') + ' ' : t('projects.includeMember') + ' ') + title,
        title: currentIncluded ? t('projects.removeMember') : canInclude ? t('projects.includeMember') : t('projects.memberArchived'),
        'aria-pressed': String(currentIncluded),
      } });
      setIcon(include, currentIncluded ? 'check-circle-2' : 'circle');
      include.disabled = !canInclude && !currentIncluded;
      const identity = row.createDiv('sws-project-progress-identity');
      identity.createEl('strong', { text: title });
      if (description) identity.createSpan({ text: description, cls: 'sws-project-progress-description' });
      const controls = row.createDiv('sws-project-progress-controls');
      const weight = controls.createEl('input', { attr: {
        type: 'number', min: '0', max: '100', step: 'any', value: String(current?.weight ?? 1), 'aria-label': title + ' · ' + t('projects.weight'),
      } });
      const requiredByDefault = kind === 'todo' && legacyRequiresAllTodos || current?.requiredForCompletion === true;
      const required = controls.createEl('button', { cls: 'sws-project-progress-required', attr: {
        type: 'button', 'aria-label': (requiredByDefault ? t('projects.unrequire') + ' ' : t('projects.require') + ' ') + title,
        title: requiredByDefault ? t('projects.unrequire') : t('projects.require'), 'aria-pressed': String(requiredByDefault),
      } });
      setIcon(required, 'flag');
      const sync = (): void => {
        const enabled = include.getAttribute('aria-pressed') === 'true';
        include.disabled = !canInclude && !enabled;
        row.classList.toggle('is-selected', enabled);
        const requiredActive = required.getAttribute('aria-pressed') === 'true';
        required.disabled = !canInclude && !requiredActive;
        required.classList.toggle('is-active', requiredActive);
        required.setAttribute('aria-label', (required.getAttribute('aria-pressed') === 'true' ? t('projects.unrequire') + ' ' : t('projects.require') + ' ') + title);
        required.title = required.getAttribute('aria-pressed') === 'true' ? t('projects.unrequire') : t('projects.require');
        include.setAttribute('aria-label', (enabled ? t('projects.removeMember') + ' ' : t('projects.includeMember') + ' ') + title);
        include.title = !canInclude && !enabled ? t('projects.memberArchived') : enabled ? t('projects.removeMember') : t('projects.includeMember');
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
      const description = !active ? t('projects.memberArchived')
        : eligible ? t('projects.normalized')
          : t('projects.setTarget');
      addControl('metric', definition.metricId, definition.projectPolicy?.originalStatisticName ?? definition.name, active, description, active && eligible);
    });
    const visitTodos = (nodes: readonly TodoChild[], prefix = ''): void => {
      nodes.forEach(todo => {
        addControl('todo', todo.todoId, `${prefix}${todo.title}`, true, t('projects.autoProgress'));
        visitTodos(todo.children, `${prefix}↳ `);
      });
    };
    visitTodos(projectTodos());
    // An unavailable member stays visible until explicitly removed. A change to
    // another weight must not silently drop its closing requirement.
    const visible = new Set(memberControls.map(item => item.kind + ':' + item.id));
    for (const [key, member] of selected) {
      if (!visible.has(key)) addControl(member.kind, member.kind === 'metric' ? member.metricId : member.todoId,
        t('projects.missingMember'), false, key);
    }
    if (metricGroup.childElementCount === 1) metricGroup.createDiv({ text: t('projects.noMembersMetrics'), cls: 'smart-homepage-muted' });
    if (todoGroup.childElementCount === 1) todoGroup.createDiv({ text: t('projects.noMembersTodos'), cls: 'smart-homepage-muted' });
    updateProgressSummary(projectProgressPlan);
  };
  renderProgressControls();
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
