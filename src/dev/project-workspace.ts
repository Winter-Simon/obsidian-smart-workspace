import { t } from "../i18n/messages";
import { renderProjectImage } from '../render/project-cover-image';
import { projectRailProgressLabel } from '../data/project-rail-progress';
import { parseProjectStatisticMemberId } from '../data/project-statistics';
import { uiLanguage } from "../i18n/language";
import { createProjectActionMenu } from "../render/project-data-controls";
import { applyProjectTone, openProjectTone } from '../render/project-tone';
import { isRendererRecord } from "../utils/desktop-runtime";
import { noteOverviewChanges, type OverviewState } from '../render/project-overview';
import { formatDate, todayDateOnly } from '../utils/date';
import { projectEditPath, titleOwnerAvailable } from '../data/project-title';
import { markdownCacheFor } from '../data/markdown-cache';
import { applyProjectLifecycle } from '../data/project-lifecycle';
import { mountProjectPlanEditor } from '../render/project-plan-editor';
import { acquireContexts } from '../data/project-context-store';
import { mountContextPanel } from '../render/project-context-panel';
import { projectContextCards } from '../render/project-context-cards';
import { applyWorkspaceTypography } from "../settings/workspace-typography";
import { closeVerifiedProject } from "../data/project-close";
import { editProjectDetails, reopenPhaseOneProject, setProjectRetention, updateProjectCover, updateProjectDeadline } from "../data/project-non-todo";
import { App, Notice, setIcon, setTooltip } from "obsidian";
import type SmartHomepagePlugin from "../main";
import { DEFAULT_SETTINGS, type SmartHomepageSettings } from "../settings/model";
import { loadProjects, type ProjectItem } from "../data/projects";
import { type ProjectWorkspaceData } from "../data/workspace";
import { projectRemainingTimeLabel } from "../data/project-detail";
import { patchHeaderContext } from "../render/header";
import { bindProjectMetadata, projectOverviewProjection } from "../todo/project-metadata-adapter";
import type { TodoWorkspacePresenter } from "../render/todo-workspace-presenter";
import { renderProjectWorkspace, type ProjectWorkspaceRenderOptions } from "../render/projects";
import { evaluatePhaseOneProject, phaseOneProjectMetrics, projectMetricDisplayValue, projectMetricUnit,
  projectPlanUsesLegacyTodoCompletionRule, type ProjectEvaluationSnapshot } from "../todo/project-metric-phase1";
import { renderCanonicalProjectDossier } from "../render/project-canonical-dossier";
import type { ProjectCanonicalPanel, ProjectExecutionFocusOptions } from '../render/project-canonical-panel';
import { createIconButton, createWorkspaceTabs } from "../ui/primitives";
import { getWorkspaceDisplayName } from "../utils/display";
import { ProjectCoverEditorModal, ProjectCreateModal } from "../actions/modals";
import { ProjectCloseModal } from "../actions/project-close-modal";

function unavailableReason(metric: ProjectEvaluationSnapshot['metrics'][number]): string | undefined {
  const { definition, evaluation } = metric;
  if (definition.projectPolicy?.state === 'archived') return t('projects.memberArchived');
  if (!evaluation) return t(definition.projectPolicy?.preset === 'focus' ? 'taskFocus.unavailableHistory' : 'projects.evaluationUnavailable');
  if (evaluation.satisfied !== null) return;
  const en = uiLanguage() === 'en';
  switch (evaluation.reason) {
    case 'before-validity': return t('projects.newState');
    case 'after-validity': return en ? 'Evaluation period ended' : '评价期已结束';
    case 'recorded-without-target':
    case 'target-required': return t('projects.setTarget');
    case 'coverage-below-minimum': return en ? 'Insufficient coverage' : '记录覆盖不足';
    case 'insufficient-consecutive-history': return en ? 'Insufficient consecutive records' : '连续记录不足';
    default: return t('projects.noRecords');
  }
}

/** Labels are not unique. Only evaluated IDs and legacy root facts identify destinations. */
export function projectCloseTargets(read: () => ProjectEvaluationSnapshot) {
  const metricIds: string[] = [], todoIds: string[] = [], reasons: string[] = [];
  try {
    const snapshot = read();
    const labels = new Set<string>();
    const metrics = new Map(snapshot.metrics.map(item => [item.definition.metricId, item]));
    for (const { member, label, satisfied, progress, statistic } of snapshot.evaluation?.members ?? []) {
      if (!member.requiredForCompletion || satisfied) continue;
      labels.add(label);
      if (member.kind === 'metric') {
        metricIds.push(member.metricId);
        const ref = parseProjectStatisticMemberId(member.metricId);
        const metric = metrics.get(ref?.sourceId ?? member.metricId);
        const reason = !metric ? undefined : !ref || !metric.evaluation || metric.definition.projectPolicy?.state !== 'active'
          ? unavailableReason(metric)
          : statistic?.provisional ? t('projectGoals.missing')
          : statistic?.value == null ? t('projects.noRecords') : statistic.achieved == null ? t('projects.setTarget') : undefined;
        if (reason) reasons.push(label + ' · ' + reason);
      } else if (progress === null) reasons.push(label + ' · ' + t('projects.missingMember'));
      else todoIds.push(member.todoId);
    }
    if (projectPlanUsesLegacyTodoCompletionRule(snapshot.plan)) {
      for (const todo of snapshot.todoFacts) if (!todo.completed) {
        todoIds.push(todo.todoId);
        labels.add(todo.title);
      }
    }
    for (const reason of snapshot.blockers) if (!labels.has(reason)) reasons.push(reason);
  } catch (error) {
    reasons.push(error instanceof Error && error.message ? error.message : t('projects.evaluationUnavailable'));
  }
  return { metricIds, todoIds, reasons, blocked: !!(metricIds.length || todoIds.length || reasons.length) };
}

export interface ProjectWorkspaceController {
  readonly root: HTMLElement;
  show(): void;
  hide(): void;
  openProjectById(projectId: string): void;
  openProjectTask(projectId: string, todoId: string): Promise<boolean>;
  refreshOverview(): void;
  refreshProjects(): void;
  patchHeader(): boolean;
  dispose(): void;
}

/** Mounts the original 1.2.17 Project presentation over read-only metadata and
 * the isolated canonical Todo Presenter and the project metadata owner. */
export function mountProjectWorkspace(
  parent: HTMLElement,
  app: App,
  data: ProjectWorkspaceData | null,
  presenter: TodoWorkspacePresenter,
  settings: SmartHomepageSettings,
  legacyHost?: SmartHomepagePlugin | null,
  focus: ProjectExecutionFocusOptions & Pick<ProjectWorkspaceRenderOptions, 'createProject'|'chooseFolder'|'saveOverview'|'trackProjectWrite'> & { onFocusProject?: (projectId: string, metricId?: string) => void; onOpenFocusLauncher?: (projectId?: string) => void; phaseOneWrites?: boolean; onProjectChanged?: () => void } = {},
): ProjectWorkspaceController {
  const root = parent.createDiv("sws-project-v1-surface");
  applyWorkspaceTypography(root, settings);
  applyProjectTone(root, settings.projectTone);
  root.hidden = true;
  if (!data) {
    root.createDiv({ cls: "sws-project-quiet-empty", text: t("projects.metadataUnavailable") });
    return { root, show: () => { root.hidden = false; }, hide: () => { root.hidden = true; }, openProjectById: () => {},
      openProjectTask: () => Promise.resolve(false),
      refreshOverview: () => {}, refreshProjects: () => {}, patchHeader: () => false, dispose: () => root.remove() };
  }

  const projectUi: OverviewState = { search: "", filter: "active", sort: "due" };
  const displayKey = 'sws-project-overview-display';
  try {
    const saved: unknown = app.loadLocalStorage(displayKey);
    if (isRendererRecord(saved)) {
      for (const key of ['compact', 'showIds', 'absoluteDates'] as const)
        if (typeof saved[key] === 'boolean') projectUi[key] = saved[key];
    }
  } catch { /* Session defaults when vault-local storage is unavailable. */ }
  const projectSettings = { ...structuredClone(DEFAULT_SETTINGS), ...settings };
  let activeProject: ProjectItem | null = null;
  let projectIdentity: HTMLElement | null = null;
  let projectContext: HTMLElement | null = null;
  let activeTab: "执行" | "数据" = "执行";
  let updateOverview: (() => void) | undefined;
  let listCleanup: (() => void) | null = null;
  let execution: ProjectCanonicalPanel | undefined;
  let activeDossierCleanup: (() => void) | null = null;
  let closeProjectMenu: ((restoreFocus?: boolean) => void) | undefined;
  let detailRequest = 0;
  let disposed = false;
  let refreshCloseNotice = () => {};
  let listRefreshPending = false;
  const contexts = acquireContexts(app);
  // Vault-local UI only: never write plugin settings, note bodies or project metadata.
  const contextKey='sws-project-context-rail';
  const contextPrefs: {collapsed?:boolean; width:number} = {width:244};
  try {
    const saved: unknown = app.loadLocalStorage(contextKey);
    if(isRendererRecord(saved) && typeof saved.collapsed==='boolean')contextPrefs.collapsed=saved.collapsed;
    if(isRendererRecord(saved) && typeof saved.width === 'number' && Number.isInteger(saved.width) && saved.width>=172 && saved.width<=560)contextPrefs.width=saved.width;
  } catch { /* unavailable storage: retain session preferences */ }
  const persistContext=()=>{try {app.saveLocalStorage(contextKey,{...contextPrefs});} catch { /* session only */ }};

  const facadeOverrides: Record<string, unknown> = {
    app,
    settings: projectSettings,
    projectUi,
    projectCanonicalPresenter: presenter,
    ensureProjectWorkspaceData: async () => data,
  };
  const facade = new Proxy((legacyHost ?? {}) as SmartHomepagePlugin, {
    get(target, property) {
      if (typeof property === "string" && Object.prototype.hasOwnProperty.call(facadeOverrides, property)) return facadeOverrides[property];
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      const method = value as (...args: unknown[]) => unknown;
      return method.bind(target);
    },
  });

  const bindings = () => new Map(bindProjectMetadata(data.projects).map(binding => [binding.metadata.file, binding]));
  let bindingByFile = bindings();
  const liveNotes = new Map<ProjectItem, Partial<ProjectItem>>();
  const noteChanges = app.metadataCache.on('changed', (file, _body, cache) => {
    const binding = bindingByFile.get(file);
    if (disposed || binding?.status !== 'bound' || !cache.frontmatter) return;
    const project = binding.metadata;
    const next = noteOverviewChanges(project, cache.frontmatter);
    const previous = liveNotes.get(project);
    if (JSON.stringify(previous) === JSON.stringify(next)) return;
    if (next) liveNotes.set(project, next);
    else liveNotes.delete(project);
    listRefreshPending = true;
    flushListRefresh();
  });
  function readEvaluation(project: ProjectItem, asOf?: string, closingAt?: string) {
    const at = closingAt ?? new Date().toISOString();
    const history = focus.confirmedFocusHistory?.();
    return evaluatePhaseOneProject(presenter.runtime.query, project, history?.status === 'ready' ? history.sessions : null,
      at, asOf, closingAt);
  }
  function displayData(): { remaining:Map<string,number>; data: ProjectWorkspaceData; labels: Map<string, string>; notes: Map<string, string>; coverage: Map<string, number>; statistics: Map<string, ProjectEvaluationSnapshot["metrics"]> } {
    const labels = new Map<string, string>();
    const notes = new Map<string, string>();
    const coverage = new Map<string, number>();
    const remaining = new Map<string,number>();
    const statistics = new Map<string, ProjectEvaluationSnapshot["metrics"]>();
    // Only identity gates card access; missing progress is a display state.
    const projects = data!.projects.flatMap(project => {
      const bound = bindingByFile.get(project.file)!;
      if (bound.status !== 'bound') return [];
      const binding = { ...bound, metadata: { ...bound.metadata, metricEvaluations: [] } };
      const projection = projectOverviewProjection(binding, presenter.runtime.query, null);
      remaining.set(project.file.path,projection.activeCount);
      let overallProgress = projection.overallProgress;
      let progressLabel = overallProgress === null ? t("projects.unconfigured") : projection.progressLabel;
      if (binding.projectId) {
        try {
          const current = readEvaluation(project);
          statistics.set(project.file.path, current.metrics.filter(item => item.definition.projectPolicy?.state === 'active'));
          const plan = current.evaluation;
          if (plan) {
            overallProgress = plan.progress === null ? null : plan.progress * 100;
            progressLabel = overallProgress === null ? t("projects.awaitingRecords") : projectRailProgressLabel(overallProgress);
            if (plan.totalWeight) coverage.set(project.file.path, Math.round(plan.knownWeight / plan.totalWeight * 100));
          }
          if (current.blockers.length) notes.set(project.file.path, t("projects.blockers", { items: current.blockers.join(' · ') }));
        } catch {
          overallProgress = null;
          progressLabel = t("projects.reviewProgress");
        }
      }
      labels.set(project.file.path, progressLabel);
      if (overallProgress === null && !notes.has(project.file.path)) {
        notes.set(project.file.path, t("projects.noMeasurableProgress"));
      }
      return [{
        ...project, ...liveNotes.get(project),
        overallProgress,
        effectiveProgress: overallProgress,
        metrics: [], metricRecords: [], metricEvaluations: [], featuredMetricIds: [], primaryMetricId: undefined,
        metricBlockProgress: null,
        todoBlockProgress: projection.todoProgress,
        progressDeltaFromYesterday: null,
        projectTodos: [],
      }];
    });
    return { data: { projects }, labels, notes, coverage, statistics, remaining };
  }

  const shell = (): HTMLElement => parent.closest<HTMLElement>(".smart-homepage-root") ?? parent;
  const clearProjectHeader = (): void => {
    projectIdentity = null;
    projectContext = null;
    const context = shell().querySelector<HTMLElement>(".sws-page-context");
    if (context) {
      context.removeAttribute("data-sw022-project-context");
      context.replaceChildren();
    }
    shell().querySelector<HTMLElement>(".smart-homepage-header")?.removeClass("is-project-header");
  };

  function flushListRefresh(): void {
    if (!listRefreshPending || disposed || activeProject || root.hidden || !root.isConnected) return;
    renderList();
  }

  function editCover(project: ProjectItem): void {
    new ProjectCoverEditorModal(app, project.cover, async nextCover => {
      await updateProjectCover(app, project, nextCover);
      project.cover = nextCover;
      new Notice(t("projects.iconSaved"));
      if (disposed || root.hidden) return;
      if (activeProject === project) await renderDetail(project, activeTab);
      else if (!activeProject) renderList();
    }, settings.projectCoverImageFolder).open();
  }

  type Visit={project:ProjectItem|null;tab:"执行"|"数据";metric?:string};
  const visits:Visit[]=[{project:null,tab:"执行"}];let cursor=0;
  let scrollMarks:{el:HTMLElement;top:number}[]=[];
  function visit(project:ProjectItem|null,tab:"执行"|"数据"="执行",metric?:string, blockedMetricIds?: readonly string[]){
    const prev=visits[cursor];
    if(prev.project!==project || prev.tab!==tab || prev.metric!==metric){
      visits.splice(cursor+1);visits.push({project,tab,metric});cursor++;
    }
    // A menu filter is a one-shot navigation intent, never a project preference.
    return displayVisit(blockedMetricIds);
  }
  function displayVisit(blockedMetricIds?: readonly string[]){
    const v=visits[cursor];
    if(v.project){
      if(!activeProject){
        scrollMarks=[];
        for(let el:HTMLElement|null=root.querySelector('.sws-project-card-grid');el;el=el.parentElement){
          if(el.scrollTop)scrollMarks.push({el,top:el.scrollTop});
        }
      }
      return renderDetail(v.project,v.tab,v.metric,blockedMetricIds);
    }else{
      renderList();
      for(const m of scrollMarks){
        const el=m.el.isConnected?m.el:m.el.classList.length?root.querySelector<HTMLElement>('.'+CSS.escape(m.el.classList[0])):null;
        if(el)el.scrollTop=m.top;
      }
    }
  }
  const navEvents=new AbortController();
  const navigation=(e:MouseEvent)=>{
    if((e.button!==3 && e.button!==4)||root.hidden || disposed || !root.isConnected ||
      !shell().contains(e.target as Node) ||
      root.ownerDocument.querySelector('.modal-container,dialog[open]'))return;
    const next=cursor+(e.button===3?-1:1);
    if(next<0 || next>=visits.length)return;
    e.preventDefault();e.stopImmediatePropagation();
    if(e.type==='auxclick'){cursor=next;void displayVisit();}
  };
  for(const type of ['mousedown','mouseup','auxclick'] as const)
    root.ownerDocument.defaultView!.addEventListener(type,navigation,{capture:true,signal:navEvents.signal});
  function renderList(): void {
    closeProjectMenu?.(false); closeProjectMenu = undefined;
    clearProjectHeader();
    if (!root.hidden) patchHeaderContext(shell(), t("navigation.projects"), "");
    if (disposed || !root.isConnected) return;
    listRefreshPending = false;
    root.classList.remove('is-project-data');
    activeProject = null;
    detailRequest++;
    activeDossierCleanup?.(); activeDossierCleanup = null;
    listCleanup?.(); listCleanup = null;
    root.classList.remove('is-execution-tab');
    root.replaceChildren();
    const view = displayData();
    const cards = projectContextCards(root,contexts.store,p=>view.remaining.get(p.file.path) ?? 0);
    projectSettings.projectOverviewLayout = settings.projectOverviewLayout;
    projectSettings.projectPriority = settings.projectPriority;
    projectSettings.projectTone = settings.projectTone;
    projectSettings.projectGridAutoColumns = settings.projectGridAutoColumns;
    projectSettings.projectGridDensity = settings.projectGridDensity;
    const unmount = renderProjectWorkspace(facade, root, view.data, {
      readOnly: true,
      mountOverviewTools: tools => {
        projectContext = tools;
        patchHeader();
      },
      saveDisplay: () => {
        const { compact, showIds, absoluteDates } = projectUi;
        try { app.saveLocalStorage(displayKey, { compact, showIds, absoluteDates }); }
        catch { /* Keep the session's choices. */ }
      },
      createProject: focus.createProject,
      chooseFolder: focus.chooseFolder,
      saveOverview: focus.saveOverview,
      trackProjectWrite: focus.trackProjectWrite,
      bindOverview: update => { updateOverview = () => update(settings); },
      deadlineWriter: projection => {
        const binding = bindingByFile.get(projection.file);
        const project = binding?.metadata;
        const allowed = () => project && binding?.status === 'bound' && project.legacyReadOnly?.reason === 'missing-sidecar' &&
          (legacyHost?.focusBridgeOnly || focus.phaseOneWrites) && !presenter.runtime.metricWritesDisabled &&
          projection.lifecycleState === 'running' && !projection.completed && !projection.abolished &&
          titleOwnerAvailable(app, project) && titleOwnerAvailable(app, projection);
        if (!project || !allowed()) return;
        const expected = projection.dueDate ? formatDate(projection.dueDate) : null;
        return async next => {
          if (disposed || root.hidden || !allowed() || bindingByFile.get(project.file)?.metadata !== project)
            throw Error(t('projects.notWritable'));
          await updateProjectDeadline(app, project, expected, next);
          liveNotes.delete(project);
          projectUi.folded?.delete(next ? 'next' : 'later');
          if (next) projectUi.folded?.delete('past');
          if (focus.onProjectChanged) focus.onProjectChanged();
          else renderList();
        };
      },
      continuation: (parent, project) => cards.mount(parent, project),
      onEditCover: projection => {
        const project = bindingByFile.get(projection.file)?.metadata;
        if (project) editCover(project);
      },
      onOpenProject: project => {
        const original = data!.projects.find(item => item.file.path === project.file.path);
        if (original) void visit(original, "执行");
      },
      statisticLinks: project => (view.statistics.get(project.file.path) ?? []).map(({ definition, evaluation }) => ({
        id: definition.metricId, name: definition.name,
        text: `${projectMetricDisplayValue(definition, evaluation?.value)} ${projectMetricUnit(definition)}`.trim(),
      })),
      onOpenMetric: (project, id) => {
        const original = data!.projects.find(item => item.file.path === project.file.path);
        if (original) void visit(original, "数据", id);
      },
      progressLabel: project => view.labels.get(project.file.path) ?? null,
      progressNote: project => view.notes.get(project.file.path) ?? null,
      progressCoverage: project => view.coverage.get(project.file.path) ?? null,
    });
    listCleanup = () => {
      updateOverview = undefined;
      cards.dispose();
      unmount();
    };
  }

  async function renderDetail(project: ProjectItem, tab: "执行" | "数据", metricId?: string,
    blockedMetricIds?: readonly string[]): Promise<void> {
    if (disposed || !root.isConnected) return;
    activeProject = project;
    activeTab = tab;
    root.classList.toggle('is-project-data', tab === '数据');
    detailRequest++;
    const request = detailRequest;
    listCleanup?.(); listCleanup = null;
    closeProjectMenu?.(false); closeProjectMenu = undefined;
    activeDossierCleanup?.(); activeDossierCleanup = null;
    root.classList.remove('is-execution-tab');
    root.replaceChildren();

    const header = root.createDiv("smart-dossier-header sws-workspace-header sws-project-v4-header sws-sw022-project-context sws-project-v3-unified-header");
    projectContext = header;
    createIconButton(header, { icon: "arrow-left", label: t("focus.backToProjects"), className: "sws-project-v8-back", onClick: () => { void visit(null); } });
    projectIdentity = header.createDiv("sws-project-v3-identity sws-project-masthead-identity");
    const cover = projectIdentity.createDiv(`sws-project-dossier-cover is-${project.cover.tone ?? "theme"}`);
    if (project.cover.kind === "image" && project.cover.path)
      renderProjectImage(cover, app.vault, project.cover.path);
    else setIcon(cover, project.cover.icon || "folder-kanban");
    const displayName = getWorkspaceDisplayName(project.name);
    const heading = projectIdentity.createDiv('sws-project-title-stack');
    const title = heading.createEl('h2', { text: displayName });
    setTooltip(title, displayName);
    heading.createEl('small', { text: projectRemainingTimeLabel(project.remainingDays) });
    const binding = bindingByFile.get(project.file);
    const current = () => request === detailRequest && !disposed && !root.hidden && root.isConnected && activeProject === project;
    const canChangeProject = () => {
      const live = bindingByFile.get(project.file);
      return current() && !!binding?.projectId && live?.metadata === project && live.projectId === binding.projectId &&
        !!(legacyHost?.focusBridgeOnly || focus.phaseOneWrites) && !presenter.runtime.metricWritesDisabled;
    };
    const isActive = () => !project.retention || project.retention === 'active';

    const tabRow = header.createDiv("smart-dossier-tab-row sws-project-v4-tabs");
    createWorkspaceTabs(tabRow, {
      label: t("projects.views"),
      className: "smart-dossier-tabs sws-project-segmented-tabs",
      active: tab,
      items: (["执行", "数据"] as const).map(id => ({ id, label: t(id === "执行" ? "projects.execution" : "projects.data") })),
      onChange: next => {
        if (next === tab) return;
        void visit(project, next);
        projectContext?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
      },
    });

    const actions = tabRow.createDiv('sws-project-masthead-actions');
    let flushNote: (() => Promise<boolean>) | undefined;
    let openProgress: (() => void) | undefined;
    const allowed = () => canChangeProject() && isActive() && !project.completed && !project.abolished && titleOwnerAvailable(app, project);
    if (allowed()) {
      const reload = async () => {
        markdownCacheFor(app).invalidate(project.file.path);
        const [item] = await loadProjects(app, projectSettings, project.file);
        if (!item || item.stableId !== project.stableId || !titleOwnerAvailable(app, item)) throw Error(t('projects.editConflict'));
        applyProjectLifecycle([item], []);
        if (item.completed || item.abolished) throw Error(t('projects.editConflict'));
        return item;
      };
      const openForm = async (expandProgress = false) => {
          if (edit.disabled) return;
          edit.disabled = true;
          try {
            if (flushNote && !await flushNote()) return;
            if (!allowed()) throw Error(t('projects.editConflict'));
            const source = project.file.path;
            const fresh = await reload();
            if (!allowed() || source !== fresh.file.path) throw Error(t('projects.editConflict'));
            new ProjectCreateModal(app, {
              types: data!.projects.map(item => item.type), folders: [], allowRoot: true, coverFolder: settings.projectCoverImageFolder,
              expandProgress,
              progress: (host, draft) => mountProjectPlanEditor(host, fresh, draft, presenter.runtime.query, () => {
                const history = focus.confirmedFocusHistory?.();
                return history?.status === 'ready' ? history.sessions : null;
              }),
            }, async (value, plan) => {
              const target = projectEditPath(source, value.name);
              const operation = editProjectDetails(app, fresh, value, target, todayDateOnly(), {
                root: projectSettings.projectFolder, source, allowed, plan,
              });
              focus.trackProjectWrite?.(operation);
              await operation;
              try {
                markdownCacheFor(app).invalidate(source);
                const updated = await reload();
                const { runtimeKey, historicalCompletionDate, progressDeltaFromYesterday } = project;
                Object.assign(project, updated, { runtimeKey, historicalCompletionDate, progressDeltaFromYesterday });
                liveNotes.delete(project);
                focus.onProjectChanged?.();
                if (!disposed && activeProject === project && request === detailRequest) await renderDetail(project, tab, metricId);
              } catch {
                new Notice(t('projects.refreshFailed'));
              }
            }, {
              name: getWorkspaceDisplayName(fresh.name), type: fresh.type,
              startDate: fresh.startDate ? formatDate(fresh.startDate) : '', dueDate: fresh.dueDate ? formatDate(fresh.dueDate) : '',
              coverKind: fresh.cover.kind, coverIcon: fresh.cover.icon || 'folder-kanban', coverTone: fresh.cover.tone,
              coverPath: fresh.cover.path || '', description: fresh.description,
            }).open();
          } catch (error) {
            new Notice(error instanceof Error ? error.message : String(error));
          } finally { edit.disabled = false; }
      };
      openProgress = () => { void openForm(true); };
      const edit = createIconButton(actions, {
        icon: 'pencil', label: t('projects.edit'), className: 'sws-project-edit-action',
        onClick: () => { void openForm(); },
      });
    }

    const menu = createProjectActionMenu(actions, t('projects.moreActions'));
    menu.trigger.classList.add('sws-project-menu-action');
    menu.panel.classList.add('sws-project-masthead-menu');
    closeProjectMenu = menu.close;
    const canClose = () => canChangeProject() && isActive() && !project.completed && !project.abolished;
    const targets = () => projectCloseTargets(() => readEvaluation(project));
    const persist = async (operation: Promise<void>) => {
      focus.trackProjectWrite?.(operation);
      await operation;
      liveNotes.delete(project);
      focus.onProjectChanged?.();
    };
    const confirmClose = async () => {
      if (!canClose()) throw Error(t('projects.editConflict'));
      if (flushNote && !await flushNote()) return;
      if (!canClose()) return;
      if (targets().blocked) {
        new Notice(t('projects.reviewProgress'));
        return;
      }
      new ProjectCloseModal(app, project.name, async () => {
        // The writer re-reads the project and evaluates it with refreshed Todo
        // facts at the actual close time, independently of this menu's preview.
        const evaluate = async (fresh: ProjectItem, at: string) => {
          if (!canClose()) throw Error(t('projects.editConflict'));
          return readEvaluation(fresh, undefined, at);
        };
        const close = () => {
          if (!canClose()) throw Error(t('projects.editConflict'));
          return legacyHost ? legacyHost.closeIsolatedProject(project, evaluate)
            : closeVerifiedProject(app, projectSettings, project, evaluate);
        };
        const operation = presenter.runtime.verifyProjectClose
          ? presenter.runtime.verifyProjectClose(close)
          : presenter.runtime.refresh().then(close);
        await persist(operation.then(closed => { Object.assign(project, closed); }));
        if (current()) await renderDetail(project, activeTab);
      }).open();
    };

    const reopen = async () => {
      if (!root.ownerDocument.defaultView?.confirm(t('projects.confirmReopen'))) return;
      if (flushNote && !await flushNote()) return;
      if (!canChangeProject() || !isActive() || !project.completed || project.lastEvaluationSnapshot?.version !== 1)
        throw Error(t('projects.editConflict'));
      await persist(reopenPhaseOneProject(app, project));
      if (current()) await renderDetail(project, activeTab);
    };
    const changeRetention = async (next: 'archived' | 'deleted' | 'active', label: string) => {
      if (!binding?.projectId || !canChangeProject()) throw Error(t('projects.editConflict'));
      const previous = project.retention;
      const todos = presenter.runtime.query.read({ projectId: binding.projectId }).length;
      const metrics = phaseOneProjectMetrics(presenter.runtime.query, binding.projectId).length;
      const message = uiLanguage() === 'en'
        ? `${label} “${project.name}”? Linked tasks: ${todos}. Project metrics: ${metrics}. History is kept.`
        : `${label}「${project.name}」？关联 ${todos} 个待办、${metrics} 个项目指标。历史会保留。`;
      if (!root.ownerDocument.defaultView?.confirm(message)) return;
      if (flushNote && !await flushNote()) return;
      if (!canChangeProject() || project.retention !== previous) throw Error(t('projects.editConflict'));
      await persist(setProjectRetention(app, project, next));
      if (current()) void visit(null);
    };

    const action = (host: HTMLElement, icon: string, text: string, run: () => void | Promise<void>) => {
      const button = host.createEl('button', { attr: { type: 'button' } });
      setIcon(button.createSpan({ cls: 'sws-sr-icon', attr: { 'aria-hidden': 'true' } }), icon);
      button.createSpan({ text });
      const invoke = async () => {
        if (button.disabled || !current()) return;
        try { await run(); }
        catch (error) { new Notice(error instanceof Error ? error.message : String(error)); }
      };
      button.addEventListener('click', () => { void invoke(); });
      return button;
    };
    menu.panel.addEventListener('beforetoggle', (event: ToggleEvent) => {
      if (event.newState !== 'open') return;
      const panel = menu.panel;
      panel.replaceChildren();
      const writable = canChangeProject();
      const pending = isActive() && !project.completed && !project.abolished && binding?.projectId ? targets() : null;
      const status = project.retention === 'archived' ? t('projects.archived') : project.retention === 'deleted' ? t('projects.deleted')
        : project.completed ? t('projects.closed') : project.abolished ? t('projects.abolished')
        : project.status === '暂停' ? t('projects.pausedState') : project.status === '未开始' ? t('projects.newState')
        : project.status === '未知' ? t('projects.unknownState') : pending && !pending.blocked ? t('projects.pendingCompletion') : t('projects.runningState');
      const summary = panel.createDiv('sws-project-masthead-status');
      summary.createSpan({ text: t('projects.status') });
      summary.createSpan({ cls: 'sws-project-status-value', text: status });
      if (pending) {
        const { metricIds, todoIds, reasons, blocked } = pending;
        if (writable) {
          const button = action(panel, 'circle-check', t('projects.confirmClose'), confirmClose);
          button.disabled = blocked;
          button.setAttribute('aria-disabled', String(blocked));
          if (blocked) button.setAttribute('aria-description', t('projects.pendingClose', {
            count: metricIds.length + todoIds.length || reasons.length,
          }));
        }
        const en = uiLanguage() === 'en';
        const n = metricIds.length, m = todoIds.length;
        if (n) action(panel, 'chart-column', en ? `${n} unmet metric${n === 1 ? '' : 's'}` : `${n} 项指标未达标`,
          () => visit(project, '数据', undefined, metricIds)).classList.add('sws-project-masthead-reason');
        if (m) action(panel, 'list-checks', en ? `${m} incomplete task${m === 1 ? '' : 's'}` : `${m} 项待办未完成`, async () => {
          if (activeTab !== '执行' || !execution) await visit(project, '执行');
          if (!disposed && !root.hidden && activeProject === project && activeTab === '执行' && !execution?.revealTasks?.(todoIds))
            new Notice(t('planner.missingTask'));
        }).classList.add('sws-project-masthead-reason');
        for (const reason of reasons) {
          if (openProgress) action(panel, 'alert-circle', reason, openProgress).classList.add('sws-project-masthead-reason');
          else panel.createDiv({ cls: 'sws-project-masthead-reason', text: reason, attr: { tabindex: '0' } });
        }
      }
      const save = focus.saveOverview;
      if (save) {
        panel.createEl('hr');
        action(panel, 'palette', t('projects.pageColors'), () =>
          openProjectTone(root, menu.trigger, settings.projectTone, async projectTone => {
            await save({ projectTone });
            return true;
          }));
      }
      if (!writable) return;
      if (isActive() && project.completed && project.lastEvaluationSnapshot?.version === 1)
        action(panel, 'rotate-ccw', t('projects.reopen'), reopen);
      panel.createEl('hr');
      if (!isActive()) {
        action(panel, 'archive-restore', t('projects.restore'), () => changeRetention('active', t('projects.restore')));
        return;
      }
      const group = panel.createDiv({ attr: { role: 'group', 'aria-label': t('projects.moreActions') } });
      action(group, 'archive', t('projects.archive'), () => changeRetention('archived', t('projects.archive')));
      action(group, 'trash-2', t('projects.delete'), () => changeRetention('deleted', t('projects.delete'))).classList.add('is-danger');
    });
    patchHeader();
    refreshCloseNotice = () => {};
    const snapshot = project.lastEvaluationSnapshot;
    if (project.completed && snapshot?.version === 1 && binding?.projectId) {
      const notice = root.createDiv({ cls: "smart-homepage-muted" });
      const evaluateSignature = (value: typeof snapshot) => JSON.stringify({
        evaluation: value.evaluation, blockers: value.blockers,
        metrics: value.metrics.map(metric => ({ definition: metric.definition, evaluation: metric.evaluation })),
      });
      refreshCloseNotice = () => {
        try {
          const changed = evaluateSignature(readEvaluation(project, snapshot.asOf)) !== evaluateSignature(snapshot);
          notice.hidden = !changed;
          notice.setText(changed ? t("projects.evaluationChanged") : '');
        } catch {
          notice.hidden = false;
          notice.setText(t("projects.cannotEvaluate"));
        }
      };
      refreshCloseNotice();
      const original = root.createEl('details');
      original.createEl('summary', { text: t("projects.reviewAtClose", { date: snapshot.asOf }) });
      const deleted = projectDeletedMetricIds(binding.projectId);
      for (const item of snapshot.metrics) if (!deleted.has(item.definition.metricId) && item.definition.projectPolicy?.state !== 'deleted')
        original.createDiv({ text: `${item.definition.name} · ${projectMetricDisplayValue(item.definition, item.evaluation?.value)} ${projectMetricUnit(item.definition)}` });
      // The frozen points use the source unit at close, even after later edits.
      const saved = snapshot.evaluation;
      if (isRendererRecord(saved) && Array.isArray(saved.members)) {
        for (const row of saved.members) {
          if (!isRendererRecord(row) || !isRendererRecord(row.member) || !isRendererRecord(row.statistic)
            || typeof row.member.metricId !== 'string' || typeof row.label !== 'string') continue;
          const ref = parseProjectStatisticMemberId(row.member.metricId);
          if (!ref || deleted.has(ref.sourceId)) continue;
          const source = snapshot.metrics.find(item => item.definition.metricId === ref.sourceId);
          if (!source) continue;
          const point = typeof row.statistic.value === 'number' ? row.statistic.value : null;
          const unit = source.definition.measurement === 'duration' ? t('projects.dataDesk.minutes') : source.definition.unitCode ?? '';
          original.createDiv({ text: `${row.label} · ${projectMetricDisplayValue(source.definition, point)} ${unit}` });
        }
      }
    }
    // Execution already owns a complete Today workbench. A dossier wrapper
    // would add a second inset around the very same task and capture lanes.
    root.classList.toggle('is-execution-tab', tab === '执行');
    const main = tab === "执行" ? root.createDiv("sws-project-execution-mount")
      : root.createDiv("smart-dossier-split is-sidebar-collapsed is-project-fullwidth").createDiv("smart-dossier-main");
    if (tab === '数据') main.classList.add('sws-project-data-mount');
    main.createDiv({ text: t("projects.loading"), cls: "sws-project-quiet-empty" });

    try {
      if (request !== detailRequest || !root.isConnected) return;
      main.replaceChildren();
      if (tab === "执行") {
        const contextWriteAllowed=()=>bindingByFile.get(project.file)?.projectId===binding?.projectId &&
          !!(legacyHost?.focusBridgeOnly || focus.phaseOneWrites) && !presenter.runtime.metricWritesDisabled &&
          (!project.retention || project.retention==='active');
        const panel = binding?.projectId ? mountContextPanel(main,app,contexts.store,project,binding.projectId,
          contextWriteAllowed,contextPrefs,persistContext) : null;
        flushNote = panel?.flush;
        activeDossierCleanup = () => { execution = undefined; panel?.dispose(); };
        const cleanup = await renderCanonicalProjectDossier(facade, panel?.workbench ?? main, project, presenter, data!, focus, {
          showMetrics: false,
          onExecutionReady: next => { if (request === detailRequest && !disposed) execution = next; },
        });
        if (request !== detailRequest || disposed || !root.isConnected) { panel?.dispose();cleanup(); }
        else activeDossierCleanup = () => { execution = undefined; panel?.dispose(); cleanup(); };
      } else if (tab === "数据") {
        const cleanup = await renderCanonicalProjectDossier(facade, main, project, presenter, data!, focus, {
          metricsOnly: true, readOnly: !isActive(), initialMetricId: metricId, v3: true,
          blockedMetricIds,
        });
        if (request !== detailRequest || disposed || !root.isConnected) cleanup();
        else activeDossierCleanup = cleanup;
      }
    } catch (error) {
      if (request === detailRequest && root.isConnected) {
        activeDossierCleanup?.(); activeDossierCleanup = null;
        main.replaceChildren(main.createDiv({ cls: "sws-project-quiet-empty", text: t("projects.contentError", { error: error instanceof Error ? error.message : String(error) }) }));
      }
    }
  }

  const projectBinding = (id: string) => [...bindingByFile.values()].find(item => item.status === 'bound' && item.projectId === id);
  async function openProjectTask(projectId: string, todoId: string): Promise<boolean> {
    const binding = projectBinding(projectId);
    if (!binding || disposed || root.hidden) return false;
    // Reuse the live note editor and inspector when the right project is already open.
    if (activeProject !== binding.metadata || activeTab !== '执行' || !execution) await visit(binding.metadata);
    return activeProject === binding.metadata && !!execution?.revealTask?.(todoId);
  }
  function openProjectById(projectId: string): void {
    const binding = projectBinding(projectId);
    if (!binding) {
      new Notice(t("projects.ambiguousProject"));
      return;
    }
    void visit(binding.metadata, "执行");
  }

  function projectDeletedMetricIds(projectId: string): Set<string> {
    return new Set(phaseOneProjectMetrics(presenter.runtime.query, projectId, { includeDeleted: true })
      .filter(({ definition }) => definition.projectPolicy?.state === 'deleted').map(({ definition }) => definition.metricId));
  }

  function patchHeader(): boolean {
    if (root.hidden || !projectContext) return false;
    const shell = parent.closest<HTMLElement>(".smart-homepage-root") ?? parent;
    const context = shell.querySelector<HTMLElement>(".sws-page-context");
    if (!context) return false;
    const headerEl = shell.querySelector<HTMLElement>(".smart-homepage-header");
    if (!context.contains(projectContext)) {
      patchHeaderContext(shell, t("navigation.projects"), "");
      if (!activeProject) {
        context.append(projectContext);
        return true;
      }
      context.setAttribute("data-sw022-project-context", "");
      context.replaceChildren(projectContext);
      headerEl?.addClass("is-project-header");
    }
    return true;
  }

  const unsubscribe = presenter.subscribe(change => {
    if (change === 'card-selection' || activeProject || root.hidden) return;
    listRefreshPending = true;
    flushListRefresh();
  });
  return {
    root,
    patchHeader,
    refreshOverview() {
      applyProjectTone(root, settings.projectTone);
      updateOverview?.();
    },
    refreshProjects() {
      bindingByFile = bindings();
      projectSettings.projectFolder = settings.projectFolder;
      projectSettings.projectCoverImageFolder = settings.projectCoverImageFolder;
      // A moved project can be the same stable ID with a new TFile. Rebind
      // history and the open dossier without opening an unrelated project.
      for (const entry of visits) {
        if (entry.project?.hasPersistentId)
          entry.project = projectBinding(entry.project.stableId)?.metadata ?? entry.project;
      }
      if (activeProject && !data.projects.includes(activeProject)) {
        const fresh = projectBinding(activeProject.stableId)?.metadata;
        if (fresh) {
          activeProject = fresh;
          if (!root.hidden) void renderDetail(fresh, activeTab, visits[cursor].metric);
        } else if (!root.hidden) {
          const path = activeProject.file.path;
          renderList();
          root.prepend(root.createDiv({ cls: 'sws-project-quiet-empty', text: t('notes.missing') + ' · ' + path }));
        } else activeProject = null;
        return;
      }
      if (activeProject && projectIdentity) {
        const title = projectIdentity.querySelector('h2');
        if (title) {
          const displayName = getWorkspaceDisplayName(activeProject.name);
          title.textContent = displayName;
          setTooltip(title, displayName);
        }
      }
      listRefreshPending = true;
      flushListRefresh();
    },
    show() {
      root.hidden = false;
      if (activeProject && activeTab === '执行' && activeDossierCleanup) {
        // Refresh the light masthead without remounting a live Markdown component.
        const stack = projectIdentity?.querySelector<HTMLElement>('.sws-project-title-stack');
        if (stack) {
          const small = stack.querySelector('small');
          (small ?? stack.createEl('small')).setText(projectRemainingTimeLabel(activeProject.remainingDays));
        }
        return;
      }
      if (activeProject) void renderDetail(activeProject, activeTab);
      else renderList();
    },
    hide() { root.hidden = true; detailRequest++; closeProjectMenu?.(false); closeProjectMenu = undefined; activeDossierCleanup?.(); activeDossierCleanup = null; },
    openProjectById, openProjectTask,
    dispose() {
      if (disposed) return;
      disposed = true;
      navEvents.abort();contexts.release();
      unsubscribe();
      app.metadataCache.offref(noteChanges);
      liveNotes.clear();
      listCleanup?.();
      closeProjectMenu?.(false); closeProjectMenu = undefined;
      activeDossierCleanup?.();
      if (projectContext?.isConnected) clearProjectHeader();
      if (projectContext?.isConnected) patchHeaderContext(parent.closest<HTMLElement>(".smart-homepage-root") ?? parent, t("navigation.projects"), "");
      root.remove();
    },
  };
}
