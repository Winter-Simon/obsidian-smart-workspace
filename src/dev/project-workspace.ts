import { t } from "../i18n/messages";
import { createDetachedEl } from "../ui/create-detached-el";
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
import { evaluatePhaseOneProject, phaseOneProjectMetrics, projectMetricDisplayValue, projectMetricUnit, type ProjectEvaluationSnapshot } from "../todo/project-metric-phase1";
import { renderCanonicalProjectDossier } from "../render/project-canonical-dossier";
import type { ProjectCanonicalPanel, ProjectExecutionFocusOptions } from '../render/project-canonical-panel';
import { createButton, createIconButton, createWorkspaceTabs } from "../ui/primitives";
import { getWorkspaceDisplayName } from "../utils/display";
import { ProjectCoverEditorModal, ProjectCreateModal } from "../actions/modals";
import { ProjectCloseModal } from "../actions/project-close-modal";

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
  let menuEvents: AbortController | null = null;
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
            progressLabel = overallProgress === null ? t("projects.awaitingRecords") : `${Math.round(overallProgress)}%`;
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
  function visit(project:ProjectItem|null,tab:"执行"|"数据"="执行",metric?:string){
    const prev=visits[cursor];
    if(prev.project!==project || prev.tab!==tab || prev.metric!==metric){
      visits.splice(cursor+1);visits.push({project,tab,metric});cursor++;
    }
    return displayVisit();
  }
  function displayVisit(){
    const v=visits[cursor];
    if(v.project){
      if(!activeProject){
        scrollMarks=[];
        for(let el:HTMLElement|null=root.querySelector('.sws-project-card-grid');el;el=el.parentElement){
          if(el.scrollTop)scrollMarks.push({el,top:el.scrollTop});
        }
      }
      return renderDetail(v.project,v.tab,v.metric);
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
    menuEvents?.abort(); menuEvents = null;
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

  async function renderDetail(project: ProjectItem, tab: "执行" | "数据", metricId?: string): Promise<void> {
    if (disposed || !root.isConnected) return;
    activeProject = project;
    activeTab = tab;
    root.classList.toggle('is-project-data', tab === '数据');
    detailRequest++;
    const request = detailRequest;
    listCleanup?.(); listCleanup = null;
    menuEvents?.abort(); menuEvents = null;
    activeDossierCleanup?.(); activeDossierCleanup = null;
    root.classList.remove('is-execution-tab');
    root.replaceChildren();

    const header = root.createDiv("smart-dossier-header sws-workspace-header sws-project-v4-header sws-sw022-project-context sws-project-v3-unified-header");
    projectContext = header;
    createIconButton(header, { icon: "arrow-left", label: t("focus.backToProjects"), className: "sws-project-v8-back", onClick: () => { void visit(null); } });
    projectIdentity = header.createDiv("sws-project-v3-identity sws-project-masthead-identity");
    const cover = projectIdentity.createDiv(`sws-project-dossier-cover is-${project.cover.tone ?? "theme"}`);
    if (project.cover.kind === "image" && project.cover.path)
      cover.createEl("img", { attr: { src: app.vault.adapter.getResourcePath(project.cover.path), alt: "" } });
    else setIcon(cover, project.cover.icon || "folder-kanban");
    const displayName = getWorkspaceDisplayName(project.name);
    const heading = projectIdentity.createDiv('sws-project-title-stack');
    const title = heading.createEl('h2', { text: displayName });
    setTooltip(title, displayName);
    if (project.remainingDays != null) heading.createEl('small',{text:projectRemainingTimeLabel(project.remainingDays)});
    const binding = bindingByFile.get(project.file);
    const canChangeProject = Boolean(binding?.projectId && (legacyHost?.focusBridgeOnly || focus.phaseOneWrites) && !presenter.runtime.metricWritesDisabled);
    const retained = !project.retention || project.retention === 'active';

    const tabRow = header.createDiv("smart-dossier-tab-row sws-project-v4-tabs");
    createWorkspaceTabs(tabRow, {
      label: t("projects.views"),
      className: "smart-dossier-tabs sws-project-segmented-tabs",
      active: tab,
      items: (["执行", "数据"] as const).map(id => ({ id, label: t(id === "执行" ? "projects.execution" : "projects.data") })),
      onChange: next => { void visit(project, next); },
    });

    let flushNote: (() => Promise<boolean>) | undefined;
    const writable = () => binding?.status === 'bound' && bindingByFile.get(project.file)?.metadata === project &&
      canChangeProject && !presenter.runtime.metricWritesDisabled && retained && !project.completed && !project.abolished &&
      titleOwnerAvailable(app, project);
    if (writable()) {
      const allowed = () => request === detailRequest && !disposed && !root.hidden && writable();
      const reload = async () => {
        markdownCacheFor(app).invalidate(project.file.path);
        const [item] = await loadProjects(app, projectSettings, project.file);
        if (!item || item.stableId !== project.stableId || !titleOwnerAvailable(app, item)) throw Error(t('projects.editConflict'));
        applyProjectLifecycle([item], []);
        if (item.completed || item.abolished) throw Error(t('projects.editConflict'));
        return item;
      };
      const openForm = async () => {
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
      const edit = createIconButton(tabRow, {
        icon: 'pencil', label: t('projects.edit'), className: 'sws-project-edit-action',
        onClick: () => { void openForm(); },
      });
    }

    function createDataTools(doc: Document) {
      const actions = createDetachedEl(doc, 'div');
      actions.className = 'sws-project-v8-source-actions sws-project-v3-actions sws-project-desk-tools';
      let toggleDataView: (() => void) | undefined;
      const viewButton = createIconButton(actions, {
        icon: 'chart-no-axes-combined', label: t("projects.showStats"), className: 'sws-project-data-tool sws-project-view-switch',
        onClick: () => toggleDataView?.(),
      });
      function onDataViewChange(view: 'record' | 'progress') {
        if (viewButton.dataset.view === view) return;
        viewButton.dataset.view = view;
        viewButton.title = view === 'record' ? t("projects.showStats") : t("projects.showRecords");
        viewButton.setAttribute('aria-label', viewButton.title);
        viewButton.replaceChildren();
        setIcon(viewButton, view === 'record' ? 'chart-no-axes-combined' : 'pencil');
      }
      const more = actions.createEl("details", { cls: "sws-project-more" });
      const moreTrigger = more.createEl("summary", { attr: { "aria-label": t("projects.moreActions"), title: t("projects.moreActions") } });
      setIcon(moreTrigger, "ellipsis");
      more.addEventListener('toggle', () => actions.classList.toggle('has-open-menu', more.open));
      const menu = more.createDiv("sws-project-more-items");
      menu.setAttribute('popover', 'auto');
      const win = root.ownerDocument.defaultView;
      if (win) {
        const events = menuEvents = new AbortController();
        const positionMenu = () => {
          if (!more.isConnected) return;
          if (!more.open) { if (menu.matches(':popover-open')) menu.hidePopover(); return; }
          if (!menu.matches(':popover-open')) menu.showPopover();
          const bounds = moreTrigger.getBoundingClientRect();
          let top = 0, bottom = root.ownerDocument.documentElement.clientHeight;
          for (let pane = more.parentElement; pane; pane = pane.parentElement) {
            if (!/^(auto|clip|hidden|scroll)$/.test(win.getComputedStyle(pane).overflowY)) continue;
            const frame = pane.getBoundingClientRect();
            top = Math.max(top, frame.top + pane.clientTop);
            bottom = Math.min(bottom, frame.top + pane.clientTop + pane.clientHeight);
          }
          // Leave the four-pixel trigger gap and a small breathing space at the pane edge.
          const below = Math.max(0, bottom - bounds.bottom - 8);
          const above = Math.max(0, bounds.top - top - 8);
          const naturalHeight = menu.scrollHeight + menu.offsetHeight - menu.clientHeight;
          const flip = naturalHeight > below && above > below;
          menu.classList.toggle('opens-above', flip);
          menu.style.setProperty('--sws-project-menu-room', Math.round(flip ? above : below) + 'px');
          const x = Math.max(8, bounds.right - menu.offsetWidth);
          menu.style.left = `${x}px`;
          menu.style.top = `${flip ? bounds.top - 4 - menu.offsetHeight : bounds.bottom + 4}px`;
        };
        more.addEventListener('toggle', positionMenu, { signal: events.signal });
        menu.addEventListener('toggle', () => {
          if (!menu.matches(':popover-open')) more.open = false;
        }, { signal: events.signal });
        win.addEventListener('resize', positionMenu, { signal: events.signal });
        win.addEventListener('scroll', positionMenu, { capture: true, passive: true, signal: events.signal });
      }
      menu.addEventListener("click", event => {
        const button = (event.target as Element).closest("button");
        if (button && button.getAttribute("aria-disabled") !== "true") {
          more.open = false;
          moreTrigger.focus({ preventScroll: true });
        }
      });
      more.addEventListener("keydown", event => {
        if (event.key === "Escape" && more.open) {
          event.preventDefault();
          event.stopPropagation();
          more.open = false;
          moreTrigger.focus({ preventScroll: true });
        }
      });
      const menuAction = (host: HTMLElement, icon: string, text: string, onClick: () => void | Promise<void>, className?: string) => {
        const button = createButton(host, { text: "", className, onClick });
        setIcon(button.createSpan(), icon);
        button.createSpan({ text });
        return button;
      };
      // The guarded close/reopen transition is the only status control. The
      // completion flag in older Markdown remains an input to the same state.
      const status = menu.createDiv({cls:'sws-project-status',attr:{role:'group','aria-label':t('projects.statusLabel')}});
      const currentStatus = project.completed ? t('projects.closedState') : project.abolished ? t('projects.abolished')
        : project.status === '暂停' ? t('projects.pausedState') : project.status === '未开始' ? t('projects.newState')
        : project.status === '未知' ? t('projects.unknownState') : t('projects.runningState');
      status.createSpan({cls:'sws-project-status-value',text:t('projects.statusLabel') + ' · ' + currentStatus});
      if (canChangeProject && retained && !project.completed && !project.abolished) {
        const blockers = () => {
          try { return readEvaluation(project).blockers; }
          catch { return [t("projects.evaluationUnavailable")]; }
        };
        const closeAction = menuAction(status, 'circle-check', t("projects.confirmClose"), () => {
          if (refreshCloseAction()) return;
          new ProjectCloseModal(app, project.name, async () => {
            const evaluate = async (fresh: ProjectItem, at: string) => readEvaluation(fresh, undefined, at);
            const close = () => legacyHost
              ? legacyHost.closeIsolatedProject(project, evaluate)
              : closeVerifiedProject(app, projectSettings, project, evaluate);
            const closed = presenter.runtime.verifyProjectClose
              ? await presenter.runtime.verifyProjectClose(close)
              : await presenter.runtime.refresh().then(close);
            Object.assign(project, closed);
            if (!disposed && activeProject === project) await renderDetail(project, activeTab);
          }).open();
        });
        const closeReason = status.createDiv({ cls: 'sws-project-close-reason', attr: { 'aria-live': 'polite' } });
        const refreshCloseAction = () => {
          const reasons = blockers();
          closeAction.setAttribute('aria-disabled', String(reasons.length > 0));
          closeAction.setAttribute('aria-description', reasons.join('、'));
          closeReason.hidden = reasons.length === 0;
          closeReason.setText(reasons.length ? t("projects.closeBlocked") + reasons.join('、') : '');
          return reasons.length > 0;
        };
        moreTrigger.addEventListener('click', refreshCloseAction);
        more.addEventListener('toggle', () => { if (more.open) refreshCloseAction(); });
        refreshCloseAction();
      }
      if (canChangeProject && retained && project.completed && project.lastEvaluationSnapshot?.version === 1)
        menuAction(status, 'rotate-ccw', t("projects.reopen"), async () => {
          if (!actions.ownerDocument.defaultView?.confirm(t("projects.confirmReopen"))) return;
          try { await reopenPhaseOneProject(app, project); await renderDetail(project, activeTab); }
          catch (error) { new Notice(String(error)); }
        });
      const retentionActions = menu.createDiv('sws-project-retention-actions');
      if (canChangeProject && binding?.projectId) {
        const projectId = binding.projectId;
        const commands = retained ? [[t("projects.archive"), 'archived'], [t("projects.delete"), 'deleted']] as const : [[t("projects.restore"), 'active']] as const;
        for (const [label, next] of commands) {
          const icon = next === 'deleted' ? 'trash-2' : next === 'active' ? 'archive-restore' : 'archive';
          menuAction(retentionActions, icon, label, async () => {
            const todos = presenter.runtime.query.read({ projectId });
            const metrics = phaseOneProjectMetrics(presenter.runtime.query, projectId);
            if (!actions.ownerDocument.defaultView?.confirm(label + '「' + project.name + '」？关联 ' + todos.length + ' 个待办、'
              + metrics.length + ' 个项目指标。历史会保留，可在项目列表恢复。')) return;
            try { await setProjectRetention(app, project, next); renderList(); }
            catch (error) { new Notice(String(error)); }
          }, next === 'deleted' ? 'is-danger' : undefined);
        }
      }
      if (retentionActions.childElementCount) menu.append(retentionActions);
      else retentionActions.remove();
      menu.querySelectorAll("button[aria-label]").forEach(button => {
        if (!button.textContent?.trim()) button.append(button.getAttribute("aria-label")!);
      });
      return { actionsHost: menu, projectTools: actions, onDataViewChange,
        onDataViewReady: (toggle: () => void) => { toggleDataView = toggle; } };
    }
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
          metricsOnly: true, readOnly: !retained, initialMetricId: metricId, v3: true, ...createDataTools(root.ownerDocument),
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
    refreshOverview() { updateOverview?.(); },
    refreshProjects() {
      bindingByFile = bindings();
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
          if (activeProject.remainingDays == null) small?.remove();
          else (small ?? stack.createEl('small')).setText(projectRemainingTimeLabel(activeProject.remainingDays));
        }
        return;
      }
      if (activeProject) void renderDetail(activeProject, activeTab);
      else renderList();
    },
    hide() { root.hidden = true; detailRequest++; menuEvents?.abort(); menuEvents = null; activeDossierCleanup?.(); activeDossierCleanup = null; },
    openProjectById, openProjectTask,
    dispose() {
      if (disposed) return;
      disposed = true;
      navEvents.abort();contexts.release();
      unsubscribe();
      app.metadataCache.offref(noteChanges);
      liveNotes.clear();
      listCleanup?.();
      menuEvents?.abort(); menuEvents = null;
      activeDossierCleanup?.();
      if (projectContext?.isConnected) clearProjectHeader();
      if (projectContext?.isConnected) patchHeaderContext(parent.closest<HTMLElement>(".smart-homepage-root") ?? parent, t("navigation.projects"), "");
      root.remove();
    },
  };
}
