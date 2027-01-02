import type { CalendarDisplayPatch } from '../render/todo-calendar';
import { InteractionTraceService, readRecentInteractionTrace, type InteractionTraceInput } from '../data/interaction-trace';
import { renameFocusedTask } from '../render/task-title-editor';
import { Component, Scope, FileSystemAdapter, getLanguage, ItemView, MarkdownRenderer, moment, Notice, Plugin, TFile, normalizePath, type App, type WorkspaceLeaf } from 'obsidian';
import { join, resolve } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import { prepareBrowserExtension } from '../focus/prepare-browser-extension';
import { openPortableEnvironment, portableHistory } from './portable-environment';
import { portableApp } from '../portable/adapter';
import { exportVerified, lastVerified, type LocalAnchor } from '../portable/directory';
import { observeWorkspace } from '../portable/observe';
import { WorkspaceSyncModal, syncName, statusText } from './workspace-sync';
import type { Choice } from '../portable/async/protocol';
import { hasAsyncData } from '../portable/async/directory';
import { hasVisibleExchangeHeader } from '../portable/async/exchange';
import { EXCHANGE_PATHS } from '../portable/shared';
import { isProjectBodyPath } from '../data/project-path';
import { markdownCacheFor } from '../data/markdown-cache';
import { refreshProjectImages } from '../render/project-cover-image';
import { PORTABLE_ROOT, PREVIEW_ROOT, TRIAL_ROOT, PortableError } from '../portable/format';
import { readCatalog, savePreferences } from '../portable/settings';
import { isUiLanguage } from '../i18n/language';
import { readRecoveryHistory } from './recovery-history';
import { renderReadOnlyHistory } from './workspace-unavailable';
import { hasProjectDescriptionDrafts } from '../render/project-canonical-panel';
import { armFocusStartProbe, takeFocusStartProbe, type FocusStartProbe } from '../focus/start-latency-probe';
import type { TodoWorkspaceRuntime } from '../todo/workspace-runtime';
import { startTodoRecurrenceClock } from '../todo/recurrence-clock';
import { registerNativeTooltipGuards } from '../ui/native-tooltip-guard';
import { refreshOpenProjectPickers } from '../render/today-project-picker';
import { mountInheritedTodoWorkspace } from '../render/inherited-todo-workspace';
import type { TodoWorkspaceViewOptions } from '../render/todo-workspace';
import { TodoWorkspacePresenter } from '../render/todo-workspace-presenter';
import type { SmartHomepageSettings, SmartOpenMode } from '../settings/model';
import { mountHeaderPagePicker } from '../render/header-page-picker';
import { createRibbonEntries, orderedWorkspacePages, ribbonPages, syncRibbonPageVisibility, syncWorkspaceLauncher, WORKSPACE_PAGES, workspacePageLabel, type WorkspaceDestination, cyclePrimaryRibbon, syncPrimaryRibbonNavigation, type PrimaryWorkspaceLevel } from '../render/primary-ribbon-navigation';
import { setUiLanguage, uiLanguage } from '../i18n/language';
import { desktopStartup, mainWorkspaceLeaves } from '../settings/desktop-startup';
import { t } from '../i18n/messages';
import { formatDate, todayDateOnly } from '../utils/date';
import { DiaryPaths } from '../notes/diary-paths';
import { WritingStore, type WritingPort } from '../notes/writing-history';
import { installWriting } from '../notes/writing-editor';
import { NoteActions } from '../notes/actions';
import { revealNoteTask } from '../notes/task-navigation';
import { refreshReviews, registerReview } from '../notes/review-view';
import { KeyEventDialog, NoteWarning } from '../notes/dialogs';

import { HabitStore } from '../habits/store';
import { HabitDashboardPage } from '../habits/dashboard-modal';
import { recordBackgroundShutdown, waitForPreviousBackgroundShutdown } from '../utils/background-tasks';
import { saveDiaryKeyEvent, loadDiaryHistoryForDate, loadDiaryKeyEventsForDate } from '../data/diary';
import { loadCalendarProjectDeadlinesReadOnly } from '../data/calendar-project-deadlines';
import { DEFAULT_SETTINGS, PROJECT_OVERVIEW_KEYS, type OverviewPreferences } from '../settings/model';
import { ActiveWorkspaceSettingsTab, mergeActiveWorkspaceSettings, normalizeActiveWorkspaceSettings, type ActiveWorkspaceSettingsPatch } from '../settings/active-workspace-tab';
import { readObsidianDiaryConfig } from '../settings/obsidian-diary-folder';
import { cleanWorkspaceCalendarSettings, readFocusSettingsFallback } from '../settings/focus-settings-fallback';
import { applyWorkspaceTypography, syncDialogFonts, WORKSPACE_FONT_DEFAULTS, WORKSPACE_FONT_FIELDS } from '../settings/workspace-typography';
import { isBrandingImagePath } from '../data/branding';
import { createTodoWorkspaceFocusBindings, resolveFocusWorkspacePortFromOwner, resolveLegacyFocusPlugin, type TodoWorkspaceFocusBindings } from '../focus/todo-workspace-adapter';
import type { FocusWorkspacePort } from '../focus/workspace-bridge';
import { countSmartFocusResourceReferences, countSmartFocusTemplateReferences } from '../focus/smart-focus-references';
import { enableLegacyDailyTodoFence } from '../data/daily-todo-fence';
import { loadProjectWorkspaceData, type ProjectWorkspaceData } from '../data/workspace';
import { bindProjectMetadata } from '../todo/project-metadata-adapter';
import { phaseOneProjectMetrics } from '../todo/project-metric-phase1';
import type { FocusTargetChoice, FocusTargetGroups } from '../focus/launch-model';
import { mountProjectWorkspace, type ProjectWorkspaceController } from './project-workspace';
import type SmartHomepagePlugin from '../main';
import { TodoReminderService, reminderMailSettings } from '../todo/reminder-service';
import { pendingTodoReminderUpdates, setTodoReminderPanelContext } from '../render/todo-reminder-panel';
import { sendSmartNotification } from '../actions/notifications';
import { encryptMailSecret, decryptMailSecret, hasMatchingMailCredential,
  mailCredentialFingerprint, mailCredentialStorageAvailable } from '../actions/email-reminder';

declare const __SWS_FOCUS_START_PROBE__: boolean;
const focusStartProbeEnabled = typeof __SWS_FOCUS_START_PROBE__ !== 'undefined' && __SWS_FOCUS_START_PROBE__;
const viewType = 'smart-workspace-desktop-view';
const commandId = 'open-workspace';

class IsolatedTodoView extends ItemView {
  private host: IsolatedTodoPlugin;
  private mounted: ReturnType<typeof mountInheritedTodoWorkspace> | null = null;
  private pagePicker: ReturnType<typeof mountHeaderPagePicker> | null = null;
  private projectSurface: ProjectWorkspaceController | null = null;
  private projectChoices: IsolatedTodoPlugin['projects'] = [];
  private removeFlush: (() => void) | null = null;
  constructor(leaf: WorkspaceLeaf, host: IsolatedTodoPlugin) {
    super(leaf);
    this.host = host;
    this.scope = new Scope(this.app.scope);
    this.scope.register([], 'F2', event => {
      if (!event.isComposing && renameFocusedTask(this.contentEl)) return false;
    });
  }
  getViewType(): string { return viewType; }
  getDisplayText(): string { return this.host.manifest.name; }
  getIcon(): string { return 'sun'; }
  // A restored background tab can finish revealLeaf before its project data
  // arrives. Keep the actual mount promise so the first note click can wait.
  private mounting: Promise<void> | null = null;
  private waiting = false;
  onOpen(): Promise<void> {
    if (this.host.renderWaitingView(this.contentEl)) {
      this.waiting = true;
      return Promise.resolve();
    }
    this.waiting = false;
    this.mounting = this.mountWorkspace();
    return this.mounting;
  }
  refreshReceivedData(): void {
    this.mounted?.refreshHabits();
    this.mounted?.refreshDiarySources();
  }
  private problem?: HTMLElement;
  showProblem(): void {
    if (this.waiting) { this.host.renderWaitingView(this.contentEl); return; }
    this.clearProblem();
    const el = this.contentEl.createEl('aside', {cls:'sws-local-recovery', attr:{role:'status'}});
    this.problem = el;
    this.contentEl.classList.add('sws-has-recovery');
    this.contentEl.prepend(el);
    this.host.renderProblem(el);
  }
  clearProblem(): void {
    this.contentEl.classList.remove('sws-has-recovery');
    this.problem?.remove();
    this.problem = undefined;
  }
  async resumeWaitingView(): Promise<void> {
    if (this.waiting) await this.onOpen();
  }
  private async mountWorkspace(): Promise<void> {
    this.contentEl.empty();
    void this.host.wakeTodoRecurrence();
    try { await this.host.ensureProjectWorkspaceData(); }
    catch (error) { new Notice(`项目元数据暂不可读取：${error instanceof Error ? error.message : String(error)}。项目页将保持安全降级。`); }
    if (!this.mounting) return; // Closed during the asynchronous metadata read.
    const calendarSettings = () => this.host.workspaceSettings();
    const display = calendarSettings();
    const diaryFile = (date: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
      try {
        const file = this.host.app.vault.getAbstractFileByPath(this.host.diaryPath(date));
        return file instanceof TFile ? file : null;
      } catch { return null; }
    };
    this.projectChoices = this.host.projects;
    this.mounted = mountInheritedTodoWorkspace(this.contentEl, this.host.runtime, {
      preferenceKey: this.host.environmentRoot,
      planner: { saveQueueCollapsed: collapsed => this.host.savePlannerQueueCollapsed(collapsed) },
      projects: this.projectChoices,
      openProjectCreation: this.host.openProjectCreation,
      onOpenProject: projectId => this.openProjectById(projectId),
      patchProjectHeader: () => this.projectSurface?.patchHeader() ?? false,
      initialDrafts: this.host.drafts,
      presenter: this.host.presenter,
      noteActions: this.host.noteActions,
      writing: this.host.writing,
      appearance: {
        ...this.host.visualProfile.appearance,
        headerKicker: display.headerKicker,
        titlePrimary: display.titlePrimary,
        titleSecondary: display.titleSecondary,
        brandingMode: display.brandingMode,
        brandingImagePath: display.brandingImagePath,
        calendarHideOtherRecipients: display.calendarHideOtherRecipients,
        calendarColors: display.calendarColors,
        calendarMonthShowKeyEvents: display.calendarMonthShowKeyEvents,
        calendarProjectDeadlinesEnabled: display.calendarProjectDeadlinesEnabled,
        calendarReviewDisplayLayers: display.calendarReviewDisplayLayers,
      },
      // Resolve the latest binding at action time. A late Focus-host startup must
      // not leave this already-mounted workspace permanently disconnected.
      onFocus: todoId => this.host.runTodoFocusStart(todoId),
      confirmedFocusMinutes: todoId => this.host.focusBindings?.confirmedFocusMinutes(todoId) ?? null,
      confirmedTodoFocus: todoId => this.host.focusBindings?.confirmedTodoFocus(todoId) ?? { status: 'loading' },
      confirmedFocusSessions: todoId => this.host.focusBindings?.confirmedFocusSessions(todoId) ?? null,
      smartFocusSettings: () => this.host.workspaceSettings(),
      confirmedFocusHistory: window => this.host.focusBindings?.confirmedHistory(window) ?? { status: 'loading' },
      retryFocusHistory: () => this.host.retryFocusHistory(),
      onFocusProject: projectId => this.host.runFocusAction(bindings => bindings.onFocusProject(projectId)),
      confirmedProjectFocusMinutes: projectId => this.host.focusBindings?.confirmedProjectFocusMinutes(projectId) ?? null,
      subscribeFocusHistory: listener => this.host.subscribeFocusHistory(listener),
      subscribeFocusTimer: listener => this.host.subscribeFocusTimer(listener),
      openWorkspaceFlashnote: () => {
        const owner = this.host.legacyProjectHost;
        if (owner) void owner.openFocusedFlashnoteCapture('', undefined, 'command');
        else new Notice('闪念暂不可用。');
      },
      openGlobalFocus: () => this.host.runFocusAction(bindings => bindings.openGlobalLauncher()),
      mountHabitPage: (parent, back) => this.host.mountHabitPage(parent, back),
      onHabitVisibility: (active, previous, inbox) => {
        if (active) { this.projectSurface?.hide(); this.syncPage('habits'); }
        else { if (previous === 'projects' && !inbox) this.projectSurface?.show(); this.syncPage(inbox ? 'inbox' : previous); }
      },
      brandingResource: this.host.brandingResourcePath(),
      resolveBrandingResource: () => this.host.brandingResourcePath(),
      fallbackBrandingResource: () => this.host.defaultBrandingResourcePath(),
      reportBrandingFailure: () => this.host.reportBrandingFailure(),
      onUnavailable: message => { new Notice(message); },
      onNavigate: level => this.onWorkspaceNavigate(level),
      externalProjectSurface: true,
      saveCalendarDisplay: patch => this.host.saveCalendarDisplay(patch),
      readCalendarHistory: async date => loadDiaryHistoryForDate(this.host.app, calendarSettings(), date, this.host.diaryPath(date)),
      getDiarySource: date => diaryFile(date)?.path ?? null,
      openDiarySource: path => {
        const file = this.host.app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile) void this.host.app.workspace.getLeaf('tab').openFile(file);
      },
      openDiaryLink: (link, path, newTab) => { void this.host.app.workspace.openLinkText(link, path, newTab); },
      renderDiaryMarkdown: async (markdown, parent, date) => {
        // Relative links must resolve against a real diary TFile, never an
        // assumed path or the generic plugin Component shared by all renders.
        const file = diaryFile(date);
        if (!file) {
          parent.createDiv({ text: '当天的日记文件不存在，无法渲染日记。', cls: 'smart-homepage-muted' });
          return;
        }
        // addChild loads the child when the owning plugin is loaded. Each
        // invocation gets an independent Component; removeChild unloads it,
        // including every MarkdownRenderer-created child. No global handle.
        const component = this.host.addChild(new Component());
        let released = false;
        const dispose = () => {
          if (released) return;
          released = true;
          this.host.removeChild(component);
        };
        try {
          await MarkdownRenderer.render(this.host.app, markdown, parent, file.path, component);
          return { sourcePath: file.path, dispose };
        } catch (error) {
          dispose();
          throw error;
        }
      },
      saveKeyEvent: async (date, title, edit) => saveDiaryKeyEvent(this.host.app, calendarSettings(), date, title, edit, this.host.diaryPath(date)),
      readCalendarKeyEvents: async date => loadDiaryKeyEventsForDate(this.host.app, calendarSettings(), date, this.host.diaryPath(date)),
      readProjectDeadlines: () => loadCalendarProjectDeadlinesReadOnly(this.host.app, calendarSettings()),
    });
    const body = this.contentEl.querySelector<HTMLElement>('.sws-workspace-body')!;
    body.dataset.mainRailHidden = 'true';
    body.querySelector('.sws-workspace-rail')?.remove();
    const header = body.querySelector<HTMLElement>('.smart-homepage-header')!;
    this.pagePicker = mountHeaderPagePicker(header, this.activeDestination(), level => void this.navigate(level),
      () => this.host.workspaceSettings().workspacePageOrder);
    this.registerDomEvent(this.contentEl.ownerDocument, 'keydown', event => {
      if (this.host.app.workspace.getActiveViewOfType(IsolatedTodoView) !== this || !this.mounted) return;
      this.host.cycleRibbon(event, this.contentEl, this.mounted.activeDestination(), level => void this.navigate(level));
    }, true);
    const mounted = this.mounted;
    const flush = () => mounted.flush();
    this.host.flushers.add(flush);
    this.removeFlush = () => { this.host.flushers.delete(flush); };
  }
  activeDestination() { return this.mounted?.activeDestination() ?? 'dispatch'; }
  private syncPage(page: WorkspaceDestination): void {
    this.pagePicker?.select(page);
    if (this.host.app.workspace.getActiveViewOfType(IsolatedTodoView) === this) this.host.syncNavigation(page);
  }
  private onWorkspaceNavigate(level: PrimaryWorkspaceLevel): void {
    this.syncPage(this.activeDestination());
    const mounted = this.mounted;
    if (!mounted) return;
    if (level === 'projects') {
      const parent = mounted.root.parentElement;
      if (parent && !this.projectSurface) this.projectSurface = mountProjectWorkspace(
        parent, this.host.app, this.host.projectWorkspaceData, this.host.presenter,
        this.host.projectSettings, this.host.legacyProjectHost, {
          onProjectChanged: () => this.host.notifyProjectViews(),
          createProject: this.host.openProjectCreation,
          chooseFolder: () => this.host.openProjectFolderSettings(),
          saveOverview: patch => this.host.saveProjectOverview(patch),
          trackProjectWrite: operation => {
            const flush = () => operation;
            this.host.flushers.add(flush);
            void operation.then(() => this.host.flushers.delete(flush), () => this.host.flushers.delete(flush));
          },
          noteActions: this.host.noteActions,
          projects: this.projectChoices,
          onFocus: id => this.host.runTodoFocusStart(id),
          onFocusProject: (id, metricId) => this.host.runFocusAction(bindings => bindings.onFocusProject(id, metricId)),
          onOpenFocusLauncher: projectId => this.host.runFocusAction(bindings => bindings.openGlobalLauncher(projectId)),
          confirmedFocusHistory: window => this.host.focusBindings?.confirmedHistory(window) ?? { status: 'loading' },
          confirmedTodoFocus: id => this.host.focusBindings?.confirmedTodoFocus(id) ?? { status: 'loading' },
          confirmedFocusSessions: id => this.host.focusBindings?.confirmedFocusSessions(id) ?? null,
          smartFocusSettings: () => this.host.workspaceSettings(),
          retryFocusHistory: () => this.host.retryFocusHistory(),
          subscribeFocusHistory: listener => this.host.subscribeFocusHistory(listener),
          subscribeFocusTimer: listener => this.host.subscribeFocusTimer(listener),
        }
      );
      mounted.root.hidden = true;
      this.projectSurface?.show();
    } else {
      this.projectSurface?.hide();
      mounted.root.hidden = false;
    }
  }
  refreshProjectOverview(): void { this.projectSurface?.refreshOverview(); }
  refreshProjects(choices: IsolatedTodoPlugin['projects']): void {
    // Mounted Planner, Today and Project inspectors retain this array; do not remount drafts.
    this.projectChoices.splice(0, this.projectChoices.length, ...choices);
    refreshOpenProjectPickers(this.projectChoices);
    this.projectSurface?.refreshProjects();
  }
  async navigate(level: WorkspaceDestination): Promise<void> {
    if (level === 'inbox') this.mounted?.openInbox();
    else if (level === 'habits') this.mounted?.openHabits();
    else if (level !== 'journey') await this.mounted?.headerHost.setWorkspaceLevel(level);
  }
  openProjectById(projectId: string): void { this.projectSurface?.openProjectById(projectId); }
  async openNoteTask(id: string): Promise<void> {
    await this.mounting;
    const workspace = this.mounted;
    if (!this.mounting || !workspace) return;
    await revealNoteTask(this.host.runtime.query.get(id), {
      project: async (projectId, todoId) => {
        if (!this.projectChoices.some(project => project.id === projectId)) return false;
        if (this.activeDestination() !== 'projects') await this.navigate('projects');
        return this.projectSurface?.openProjectTask(projectId, todoId) ?? false;
      },
      calendar: async (date, todoId) => {
        await workspace.openScheduledDate(date);
        workspace.revealTodo(todoId);
      },
      inbox: todoId => {
        workspace.openInbox();
        workspace.revealTodo(todoId);
      },
    });
  }
  openFocusTodoDetail(todoId: string): void { this.mounted?.openTodoDetail(todoId, { outsideToday: true }); }
  updateTypography(appearance: Partial<SmartHomepageSettings>): void {
    this.mounted?.updateTypography(appearance);
    if (this.projectSurface) applyWorkspaceTypography(this.projectSurface.root, this.host.workspaceSettings());
  }
  applyCalendarDisplay(patch: CalendarDisplayPatch): void { this.mounted?.applyCalendarDisplay(patch); }
  updateKeyEvents(date: string, titles: string[]): void { this.mounted?.updateKeyEvents(date, titles); }
  hasUnconfirmedDrafts(): boolean {
    return !!this.mounted?.snapshotDrafts().some(([,draft]) => draft.dirty || draft.error);
  }
  async refreshDiarySources(): Promise<void> {
    await this.mounted?.flush();
    this.mounted?.refreshDiarySources();
  }
  async onClose(): Promise<void> {
    this.clearProblem();
    this.waiting = false;
    this.mounting = null;
    const mounted = this.mounted; if (!mounted) return;
    try { await mounted.flush(); } catch (error) { new Notice('未存修改仍保留在当前隔离会话；请重开后重试。没有确认保存成功。'); console.error('[Todo isolation] close unconfirmed', error); }
    this.host.drafts = mounted.snapshotDrafts();
    this.removeFlush?.();
    this.projectSurface?.dispose(); this.projectSurface = null;
    this.pagePicker?.dispose(); this.pagePicker = null;
    mounted.dispose(); this.mounted = null;
  }
}

/** Separate development entry only. No Settings, real Vault discovery, or
 * production command enables this experimental UI. */
export default class IsolatedTodoPlugin extends Plugin {
  private traceService?: InteractionTraceService;

  recordInteractionTrace(input: InteractionTraceInput): void {
    this.traceService?.trace(input);
  }

  private syncTraceSurface(): void {
    const view = this.app.workspace.getActiveViewOfType(IsolatedTodoView);
    if (!this.app.workspace.containerEl.ownerDocument.hidden && view)
      this.traceService?.transitionSurface('workspace:' + view.activeDestination());
    else this.traceService?.closeSurface();
  }

  private async configureTrace(): Promise<void> {
    if (this.workspaceSettings().interactionTraceEnabled && !this.stopping) {
      this.traceService ??= new InteractionTraceService(this.app.vault.adapter, () => true);
      this.syncTraceSurface();
    } else {
      const previous = this.traceService;
      this.traceService = undefined;
      previous?.closeSurface();
      await previous?.flush();
    }
  }

  runtime!: TodoWorkspaceRuntime;
  presenter!: TodoWorkspacePresenter;
  private writingStore?: WritingStore;
  writing?: WritingPort;
  noteActions!: NoteActions;
  private todoRecurrenceClock: ReturnType<typeof startTodoRecurrenceClock> | null = null;
  private todoRecurrenceOpened = false;
  wakeTodoRecurrence(): Promise<void> {
    if (this.stopping || this.recoveryReason) return Promise.resolve();
    this.todoRecurrenceOpened = true;
    return this.armTodoRecurrence().wake();
  }
  private armTodoRecurrence() {
    if (this.todoRecurrenceClock) return this.todoRecurrenceClock;
    const armedDay = todayDateOnly();
    const clock = startTodoRecurrenceClock({
      checkOnStart: false,
      runToday: () => this.backgroundAllowed() ? this.runtime.materializeTodayRecurrences() : Promise.resolve(false),
      onError: error => {
        console.error('[Todo V1] Could not check today’s recurring Todos', error);
        new Notice('未能检查今天的重复待办。重新打开工作台或返回窗口后会重试。');
      },
    });
    this.todoRecurrenceClock = clock;
    const resume = () => { if (this.todoRecurrenceOpened || todayDateOnly() !== armedDay) void clock.wake(); };
    this.registerDomEvent(window, 'focus', resume);
    this.registerDomEvent(this.app.workspace.containerEl.ownerDocument, 'visibilitychange', () => { if (!this.app.workspace.containerEl.ownerDocument.hidden) resume(); });
    return clock;
  }
  private reminderService: TodoReminderService | null = null;
  private habits: HabitStore | null = null;
  mountHabitPage(parent: HTMLElement, back: () => void): HabitDashboardPage {
    if (this.stopping || !this.habits) throw Error('习惯系统未就绪');
    return new HabitDashboardPage(this.app, this.habits, parent, back, () => this.workspaceSettings());
  }
  get pendingReminderCount(): number { return pendingTodoReminderUpdates(); }
  private reminderPluginData: Record<string, unknown> = {};
  private pluginDataQueue: Promise<void> = Promise.resolve();
  private persistPluginData(patch: Record<string, unknown>): Promise<void> {
    const operation = this.pluginDataQueue.then(async () => {
      const next = { ...this.reminderPluginData, ...patch };
      savePreferences(this.portable!.workspace,next);
      this.reminderPluginData = next;
    });
    this.pluginDataQueue = operation.catch(() => {});
    return operation;
  }
  protected async readFocusSettingsFallback(): Promise<unknown> {
    return readFocusSettingsFallback(this.reminderPluginData, this.app.vault.adapter, this.app.vault.configDir,
      fallback => this.persistPluginData({ focusSettingsFallback: fallback }));
  }
  private saveWorkspaceAppearance(patch: ActiveWorkspaceSettingsPatch, refresh = true): Promise<void> {
    const operation = this.pluginDataQueue.then(async () => {
      const effective = this.workspaceSettings();
      const previousDiaryFolder = effective.diaryFolder;
      const currentAppearance = { ...this.visualProfile.appearance };
      if (patch.focusOrbAppearance) currentAppearance.focusOrbAppearance = effective.focusOrbAppearance;
      if (patch.calendarColors) currentAppearance.calendarColors = effective.calendarColors;
      const appearance = mergeActiveWorkspaceSettings(currentAppearance, patch);
      const next = { ...this.reminderPluginData, activeWorkspaceAppearance: appearance };
      savePreferences(this.portable!.workspace,next);
      this.reminderPluginData = next;
      this.visualProfile = { ...this.visualProfile, appearance: { ...this.visualProfile.appearance, ...appearance, diaryConfirmation: appearance.diaryConfirmation } };
      Object.assign(this.projectSettings, appearance, { projectFolder: this.projectSettings.projectFolder });
      if ('showScrollbars' in patch || 'accentColor' in patch || 'homepageFontFamily' in patch || WORKSPACE_FONT_FIELDS.some(([key]) => key in patch))
        this.syncModalAppearance();
      if (patch.noteIncludePaste !== undefined) this.writingStore?.notify();
      if (patch.interactionTraceEnabled !== undefined) await this.configureTrace();
      if (PROJECT_OVERVIEW_KEYS.some(key => patch[key] !== undefined)) {
        for (const { view } of this.app.workspace.getLeavesOfType(viewType)) {
          if (view instanceof IsolatedTodoView) view.refreshProjectOverview();
        }
        if (Object.keys(patch).every(key => PROJECT_OVERVIEW_KEYS.some(field => field === key))) return;
      }
      if (!refresh) return;
      if (patch.workspaceRibbonMode !== undefined || patch.workspaceRibbonPages !== undefined)
        this.syncNavigationVisibility();
      if (Object.keys(patch).every(key => key.startsWith('workspaceRibbon') || key === 'workspacePageOrder')) return;
      this.onWorkspaceSettingsChanged();
      for (const leaf of this.app.workspace.getLeavesOfType(viewType)) {
        if (leaf.view instanceof IsolatedTodoView) {
          leaf.view.updateTypography(appearance);
          if (this.workspaceSettings().diaryFolder !== previousDiaryFolder || patch.flashnoteFilename || patch.diaryLocation || patch.calendarColors || patch.calendarReviewDisplayLayers
            || patch.calendarMonthShowKeyEvents !== undefined || patch.calendarProjectDeadlinesEnabled !== undefined)
            await leaf.view.refreshDiarySources();
        }
      }
    });
    this.pluginDataQueue = operation.catch(() => {});
    return operation;
  }
  async saveCalendarDisplay(patch: CalendarDisplayPatch): Promise<void> {
    await this.saveWorkspaceAppearance(patch, false);
    for (const leaf of this.app.workspace.getLeavesOfType(viewType)) {
      if (leaf.view instanceof IsolatedTodoView) leaf.view.applyCalendarDisplay(patch);
    }
  }
  saveProjectOverview(patch: Partial<OverviewPreferences>) {
    return this.saveWorkspaceAppearance(patch, false).then(() => this.activeSettingsTab?.refreshProjectPreferences());
  }
  savePlannerQueueCollapsed(collapsed: boolean): Promise<void> {
    return this.saveWorkspaceAppearance({ plannerQueueCollapsed: collapsed }, false);
  }
  visualProfile = { appearance: {} as Partial<SmartHomepageSettings>, hasBranding: false, referenceShellOnly: false };
  // Obsidian mounts dialogs beside the workspace, outside its theme scope.
  private readonly modalDocuments = new Set<Document>();
  private syncModalAppearance(): void {
    const settings = this.workspaceSettings();
    const accent = settings.accentColor;
    for (const doc of this.modalDocuments) {
      if (!doc.body) continue;
      syncDialogFonts(doc, settings);
      doc.body.classList.toggle('sws-hide-scrollbars', !settings.showScrollbars);
      if (accent === DEFAULT_SETTINGS.accentColor) doc.body.style.removeProperty('--sws-modal-accent');
      else doc.body.style.setProperty('--sws-modal-accent', accent || 'var(--interactive-accent)');
    }
  }
  private clearModalAppearance(doc: Document): void {
    syncDialogFonts(doc);
    doc.body?.classList.remove('sws-hide-scrollbars');
    doc.body?.style.removeProperty('--sws-modal-accent');
  }
  private obsidianDiaryFolder: string | undefined;
  private diaryFormat?: string;
  private diaryConfigInvalid = false;
  diaryPaths(): DiaryPaths {
    const settings = this.workspaceSettings();
    if (this.diaryConfigInvalid && settings.diaryLocation === 'obsidian') throw new NoteWarning(t('notes.badPath'));
    return new DiaryPaths(moment, settings.diaryFolder,
      settings.diaryLocation === 'obsidian' ? this.diaryFormat : undefined, settings.flashnoteFilename);
  }
  diaryPath(date: string): string {
    return this.diaryPaths().path(date, path => !!this.app.vault.getAbstractFileByPath(path));
  }
  async openNoteTask(id: string): Promise<void> {
    const target = this.runtime.query.get(id);
    if (!target || target.deleted) return;
    const view = await this.open('keep');
    await view?.openNoteTask(id);
  }
  private openingTaskEvent = false;
  private taskEventDialog?: KeyEventDialog;
  async recordTaskEvent(id: string): Promise<void> {
    // Keyboard activation and double-clicks can arrive while the path is resolving.
    if (this.stopping || this.openingTaskEvent || this.taskEventDialog) return;
    this.openingTaskEvent = true;
    try { await this.refreshDiaryConfig(); }
    finally { this.openingTaskEvent = false; }
    if (this.stopping) return;
    const todo = this.runtime.query.get(id);
    if (!todo?.completed || !todo.completedAt) return;
    const date = formatDate(new Date(todo.completedAt));
    let path: string;
    try { path = this.diaryPath(date); }
    catch { new Notice(t('notes.badPath')); return; }
    const target = this.app.vault.getAbstractFileByPath(path);
    const dialog = new KeyEventDialog(this.app, path, todo.title, async title => {
      await this.refreshDiaryConfig();
      const latest = this.runtime.query.get(id);
      if (this.stopping || this.diaryConfigInvalid || this.presenter.isPending(id) || !latest?.completed || latest.completedAt !== todo.completedAt ||
        this.diaryPath(date) !== path || this.app.vault.getAbstractFileByPath(path) !== target)
        throw new NoteWarning(t('notes.eventChanged'));
      const titles = await saveDiaryKeyEvent(this.app, this.workspaceSettings(), date, title, undefined, path);
      for (const { view } of this.app.workspace.getLeavesOfType(viewType))
        if (view instanceof IsolatedTodoView) view.updateKeyEvents(date, titles);
      new Notice(t('notes.eventSaved', { date }));
    }, () => { this.taskEventDialog = undefined; });
    dialog.open();
    this.taskEventDialog = dialog;
  }
  hasFlashnoteDiary(): boolean {
    const settings = this.workspaceSettings();
    return settings.diaryLocation === 'root' || !!settings.diaryFolder;
  }
  async rememberDiary(preferences: import('../notes/diary-write').DiaryPreferences): Promise<void> {
    await this.saveWorkspaceAppearance(preferences);
  }
  private activeProjectFolder: string | undefined;
  workspaceSettings(): SmartHomepageSettings {
    const appearance = this.visualProfile.appearance;
    const diaryLocation = appearance.diaryLocation ?? (appearance.diaryFolder !== undefined
      ? appearance.diaryFolder ? 'custom' : 'root' : 'obsidian');
    return { ...DEFAULT_SETTINGS, ...this.legacyProjectHost?.settings,
      uiLanguage: uiLanguage(), headerKicker: t('navigation.workspace'), startupOpenMode: 'keep',
      flashnoteDisplayName: t('flashnote.defaultName'),
      ...appearance, diaryLocation,
      diaryFolder: diaryLocation === 'obsidian' ? this.obsidianDiaryFolder ?? '' : appearance.diaryFolder ?? '',
      diaryConfirmation: appearance.diaryConfirmation,
      interactionTraceEnabled: this.visualProfile.appearance.interactionTraceEnabled === true,
      ...(this.activeProjectFolder !== undefined ? { projectFolder: this.activeProjectFolder } : {}) };
  }

  // Re-read on explicit review and key-event actions, including a second
  // check before a write. No timer or per-key reads of the configuration.
  async refreshDiaryConfig(): Promise<void> {
    const previous = this.workspaceSettings().diaryFolder, format = this.diaryFormat;
    const invalid = this.diaryConfigInvalid;
    await this.loadObsidianDiaryFolder();
    if (this.stopping || (previous === this.workspaceSettings().diaryFolder &&
      format === this.diaryFormat && invalid === this.diaryConfigInvalid)) return;
    for (const { view } of this.app.workspace.getLeavesOfType(viewType)) {
      if (view instanceof IsolatedTodoView) await view.refreshDiarySources();
    }
  }
  private async loadObsidianDiaryFolder(): Promise<void> {
    try {
      const config = await readObsidianDiaryConfig(this.app.vault.adapter, this.app.vault.configDir);
      this.obsidianDiaryFolder = config.folder;
      this.diaryFormat = config.format;
      this.diaryConfigInvalid = 'folder' in config && config.folder === undefined;
    } catch (error) {
      this.diaryConfigInvalid = true;
      console.error('[Todo V1] Could not read Obsidian daily notes configuration', error);
      new Notice(t('notes.configError'));
    }
  }
  brandingResourcePath(): string | null {
    const settings = this.workspaceSettings();
    if (settings.brandingMode === 'hidden') return null;
    if (settings.brandingMode === 'custom') {
      const file = isBrandingImagePath(settings.brandingImagePath)
        ? this.app.vault.getAbstractFileByPath(normalizePath(settings.brandingImagePath)) : null;
      if (file instanceof TFile) return this.app.vault.adapter.getResourcePath(file.path);
      this.reportBrandingFailure();
    }
    return this.defaultBrandingResourcePath();
  }
  private brandingWarningPath: string | null = null;
  reportBrandingFailure(): void {
    const { brandingImagePath: path, brandingMode } = this.workspaceSettings();
    if (brandingMode !== 'custom' || this.brandingWarningPath === path) return;
    this.brandingWarningPath = path;
    new Notice('题头插图不可用，已回退内置插图。请在外观设置中重新选择库内图片。');
  }
  defaultBrandingResourcePath(): string | null {
    return this.visualProfile.hasBranding
      ? this.app.vault.adapter.getResourcePath(`${this.manifest.dir}/assets/branding.png`)
      : null;
  }
  environmentRoot = '';
  drafts: NonNullable<TodoWorkspaceViewOptions['initialDrafts']> = [];
  flushers = new Set<() => Promise<void>>();
  projectSettings: SmartHomepageSettings = structuredClone(DEFAULT_SETTINGS);
  projectWorkspaceData: ProjectWorkspaceData | null = null;
  private projectWorkspacePromise: Promise<ProjectWorkspaceData> | null = null;
  testVaultMode = false;
  focusPort: FocusWorkspacePort | null = null;
  focusBindings: TodoWorkspaceFocusBindings | null = null;
  private removeFocusContextHandler: (() => void) | null = null;
  private removeFocusTargetsProvider: (() => void) | null = null;
  private removeSmartFocusReferenceProvider: (() => void) | null = null;
  private stopping = false;
  // Obsidian does not await onunload; the deployment transport must await this
  // barrier before replacing bundles or loading the next runtime generation.
  backgroundShutdown: Promise<void> = Promise.resolve();
  private focusConnectionTask: Promise<boolean> | null = null;
  private startupTask: Promise<void> | null = null;
  private recoveryReason: unknown = null;
  private viewRegistered = false;
  private hostApp?: App;
  private observer?: ReturnType<typeof observeWorkspace>;
  private checking?: Promise<void>;
  private projectFilesChanged = false;
  // The notice belongs to the plugin lifetime, even if a popout closes.
  private problemLater?: ReturnType<typeof setTimeout>;
  private problemShown = false;
  private firstEntry?: HTMLElement;
  private openRegistered = false;
  private anchor?: LocalAnchor;
  private receiving = false;
  private backgroundEnabled = true;
  private sharedDevice = false;
  private syncDialog?:WorkspaceSyncModal;
  private syncBadge?:HTMLElement;
  private restartForSync=false;
  private joiningSync=false;
  private joinTask?: Promise<void>;
  private showSyncFolder = false;
  private hideSyncFolder = false;
  private readonly showSyncFolderKey = 'smart-workspace-desktop:show-sync-folder';
  protected portable?: Awaited<ReturnType<typeof openPortableEnvironment>>;
  private workspaceLauncher?: HTMLElement;
  private navigation = new Map<WorkspaceDestination, HTMLElement>();

  protected get ownsFocusRuntime(): boolean { return false; }
  protected validateFocusRuntime(): void {}
  protected async startFocusRuntime(): Promise<void> {}
  protected stopFocusRuntime(): Promise<void> { return Promise.resolve(); }
  protected onWorkspaceSettingsChanged(): void {}
  private activeSettingsTab: ActiveWorkspaceSettingsTab | null = null;
  openFocusSettingsTab(category: 'focus' | 'data' | 'projects' = 'focus'): void {
    const setting = (this.app as unknown as { setting?: { open?: () => void; openTabById?: (id: string) => void } }).setting;
    setting?.open?.();
    setting?.openTabById?.(this.manifest.id);
    // Desktop may restore the previous tab during open(), then mount it again.
    // Select the field on the final tab or queue it for its first render.
    this.activeSettingsTab?.selectCategory(category, category === 'data' ? 'diaryLocation' :
      category === 'projects' ? 'projectFolder' : undefined);
  }

  openProjectFolderSettings(): void {
    this.openFocusSettingsTab('projects');
  }

  get legacyProjectHost(): SmartHomepagePlugin | null {
    const registry = (this.app as unknown as { plugins?: { plugins?: Record<string, unknown> } }).plugins?.plugins;
    const candidate = registry?.['smart-workspace'];
    return candidate && typeof candidate === 'object' ? candidate as SmartHomepagePlugin : null;
  }

  /** Public bridge: Focus can resolve live Todo/series references and cascade deletion if load order skipped registration. */
  smartFocusResourceTodoReferences(id: string): number | null {
    try {
      const store = this.runtime?.query.store;
      return store ? countSmartFocusResourceReferences(store.snapshot(), id, store.seriesSnapshot()) : null;
    } catch { return null; }
  }

  smartFocusTemplateTodoReferences(id: string): number | null {
    try {
      const store = this.runtime?.query.store;
      return store ? countSmartFocusTemplateReferences(store.snapshot(), id, store.seriesSnapshot()) : null;
    } catch { return null; }
  }

  smartFocusDeleteResourceReferences(id: string, persistCatalog: () => Promise<void>): Promise<number> {
    const runtime = this.runtime;
    if (!runtime) return Promise.reject(new Error("Todo runtime unavailable; cannot safely delete Smart Focus resource."));
    const assertAllowed = (): void => {
      const host = this.legacyProjectHost;
      if (!host) throw new Error("Focus runtime unavailable; cannot verify active session.");
      try {
        if (host.focusController.active) throw new Error("请先结束当前专注，再删除资源。");
      } catch (error) {
        if (error instanceof Error && error.message === "请先结束当前专注，再删除资源。") throw error;
        throw new Error("无法确认专注状态，暂不能安全删除资源。");
      }
    };
    return runtime.removeSmartFocusResourceReferences(id, assertAllowed, () => {
      const host = this.legacyProjectHost;
      if (!host) return Promise.reject(new Error("无法确认专注状态，暂不能安全删除资源。"));
      // Only the final catalog write owns the Focus queue; the full Todo scans do not block a new start.
      return host.focusController.whileIdle(persistCatalog);
    });
  }

  get projects(): Array<{ id: string; name: string; icon?: string; tone?: string }> {
    if (!this.projectWorkspaceData) return [];
    return bindProjectMetadata(this.projectWorkspaceData.projects)
      .filter(binding => binding.status === 'bound' && binding.projectId !== null &&
        (!binding.metadata.retention || binding.metadata.retention === 'active'))
      .map(binding => ({
        id: binding.projectId!, name: binding.metadata.name,
        icon: binding.metadata.cover.kind === 'preset' ? binding.metadata.cover.icon : 'folder-kanban',
        tone: binding.metadata.cover.tone,
      }));
  }

  readonly openProjectCreation?: () => void;

  notifyProjectViews(): void {
    refreshReviews(this);
    const choices = this.projects;
    for (const { view } of this.app.workspace.getLeavesOfType(viewType)) {
      if (view instanceof IsolatedTodoView) view.refreshProjects(choices);
    }
  }

  private projectReadSettings(): SmartHomepageSettings {
    const legacySettings = this.legacyProjectHost?.settings;
    const { diaryFolder, projectFolder } = this.workspaceSettings();
    return { ...structuredClone(DEFAULT_SETTINGS), ...(legacySettings ?? {}), ...this.visualProfile.appearance,
      diaryFolder, projectFolder };
  }


  async ensureProjectWorkspaceData(): Promise<ProjectWorkspaceData> {
    if (this.projectWorkspaceData) return this.projectWorkspaceData;
    if (this.projectWorkspacePromise) return this.projectWorkspacePromise;
    const settings = this.projectReadSettings();
    this.projectSettings = settings;
    const promise = loadProjectWorkspaceData(this.app, settings, { readOnlyHistory: true }).then(data => {
      this.projectWorkspaceData = data;
      return data;
    });
    this.projectWorkspacePromise = promise;
    try { return await promise; }
    finally { if (this.projectWorkspacePromise === promise) this.projectWorkspacePromise = null; }
  }

  onload(): Promise<void> {
    this.hostApp = this.app;
    const app = this.app;
    try { this.showSyncFolder = app.loadLocalStorage?.(this.showSyncFolderKey) === true; }
    catch { /* Keep the default on this PC. */ }
    app.workspace.onLayoutReady(() => {
      if (this.stopping || !app.workspace.containerEl) return;
      this.updateExplorer();
      this.registerEvent(app.workspace.on('layout-change', () => this.updateExplorer()));
    });
    // A tiny device-local watermark survives plug-in reinstallation and an
    // accidental rollback of both synchronized files and local recovery files.
    if (app.loadLocalStorage && app.saveLocalStorage) {
      const key = 'smart-workspace-desktop:last-accepted';
      this.anchor = {
        read() {
          const value = app.loadLocalStorage(key) as ReturnType<LocalAnchor['read']> | null;
          if (value == null) return;
          if (typeof value.id!=='string' || typeof value.tip!=='string') throw new PortableError('local');
          return value;
        },
        save(value) { app.saveLocalStorage(key, value); },
      };
    }
    this.startupTask = this.initializeWorkspace().then(() => {
      if (this.stopping) return;
      this.addCommand({id:'workspace-sync',name:syncName(),callback:()=>this.openSyncDialog()});
      this.paintSync();
      this.observer = observeWorkspace(this.environmentRoot, async changed => {
        // Older sequential files can arrive ahead of the exchange. While a
        // code is being entered, don't open those files as a writable vault.
        if (!this.portable && this.syncDialog?.enteringCode &&
          !hasAsyncData(this.environmentRoot, this.pluginFolder)) return;
        await this.recheckFiles();
        if (changed && !this.stopping) this.syncDialog?.refresh(true);
      },
        () => this.recoveryReason !== null);
      this.watchProjectFiles();
      this.observer.request();
      const doc = app.workspace.containerEl?.ownerDocument;
      if (doc) {
        const active = (event: Event) => {
          if (this.recoveryReason || this.receiving || !this.portable) {
            this.observer?.request();
            return;
          }
          if (this.backgroundEnabled) return;
          if (this.sharedDevice && !(event.target as Element | null)?.closest?.('.sws-workspace-main, .sws-p3-isolated, .sws-workspace-settings')) return;
          if (!this.portable.workspace.disk.isCurrent()) { this.observer?.request(); return; }
          this.backgroundEnabled = true;
          if (this.todoRecurrenceOpened) void this.todoRecurrenceClock?.wake();
        };
        this.registerDomEvent(doc,'pointerdown',active,true);
        this.registerDomEvent(doc,'keydown',active,true);
        this.registerDomEvent(doc,'visibilitychange',()=>{
          if (!doc.hidden) this.observer?.request();
          else this.runtime?.cancelMaintenance();
        });
        if (doc.defaultView) {
          this.registerDomEvent(doc.defaultView,'focus',()=>this.observer?.request());
          this.registerDomEvent(doc.defaultView,'blur',()=>{
            this.runtime?.cancelMaintenance();
            if (this.sharedDevice) this.backgroundEnabled=false;
          });
        }
      }
    });
    return this.startupTask;
  }

  private watchProjectFiles(): void {
    const vault = this.hostApp!.vault;
    const changed = (path: string) => {
      if (this.stopping || !this.portable) return;
      if (isBrandingImagePath(path)) {
        for (const doc of this.modalDocuments) refreshProjectImages(doc, vault, path);
        if (path === this.visualProfile.appearance.quickCaptureIdentityImagePath)
          this.activeSettingsTab?.refreshProjectPreferences();
      }
      if (!this.projectWorkspaceData || !path.toLowerCase().endsWith('.md') ||
          !isProjectBodyPath(this.projectSettings.projectFolder, path)) return;
      markdownCacheFor(this.app).invalidate(path);
      this.projectFilesChanged = true;
      this.observer?.request(550);
    };
    this.registerEvent(vault.on('create', file => changed(file.path)));
    this.registerEvent(vault.on('delete', file => changed(file.path)));
    this.registerEvent(vault.on('rename', (file, oldPath) => { changed(oldPath); changed(file.path); }));
    this.registerEvent(vault.on('modify', file => {
      if (this.sharedDevice || isBrandingImagePath(file.path)) changed(file.path);
    }));
  }
  private backgroundAllowed(): boolean {
    return !this.stopping && !this.receiving && !this.recoveryReason && this.backgroundEnabled;
  }
  private get pluginFolder() {
    return join(this.hostApp!.vault.configDir,'plugins',this.manifest.id);
  }
  private canReceive(managing = false): boolean {
    const syncAllowed = managing || !!this.syncDialog?.allowsBackground;
    if (
      this.stopping ||
      (!syncAllowed && this.syncDialog) ||
      this.hasUnconfirmedWork() ||
      this.reminderService?.busy ||
      this.activeSettingsTab?.isSaving ||
      this.pendingReminderCount
    )
      return false;
    // Project inputs and native dialogs have drafts outside the Todo presenter.
    // Include Obsidian pop-outs without blocking search, selection or scrolling.
    for (const doc of this.modalDocuments) {
      const modals = syncAllowed ? '.modal-container .modal:not(.sws-sync-dialog), ' : '.modal-container .modal, ';
      if (
        doc.querySelector(
          modals +
            'dialog[open], .sws-desk-day-editor[data-editing], ' +
            '.sws-desk-day-editor[data-writing], .sws-desk-title-field:not([readonly]), .sws-desk-title-field[aria-busy=true]'
        )
      )
        return false;
    }
    return true;
  }
  private recheckFiles(create = false): Promise<void> {
    if (this.stopping || this.joiningSync || this.restartForSync) return Promise.resolve();
    if (this.checking) return this.checking;
    this.checking = this.acceptChanges(create)
      .catch((error) => {
        if (error instanceof PortableError && error.code === 'busy' && this.portable?.exchange) {
          this.observer?.request(1200);
          return;
        }
        if (!this.stopping) this.pauseStartup(error);
      })
      .finally(() => {
        this.checking = undefined;
        this.paintSync();
      });
    return this.checking;
  }
  private async acceptChanges(create: boolean, managing = false, choice?: Choice): Promise<void> {
    const env = this.portable;
    if (!env) {
      await this.initializeWorkspace(create);
      return;
    }
    if (!managing && env.workspace.disk.isCurrent() && !this.recoveryReason) {
      if (this.projectFilesChanged) {
        if (this.canReceive()) await this.reloadProjectSources();
        else this.observer?.request(1250);
      }
      return;
    }
    this.receiving = true;
    try {
      await this.pluginDataQueue;
      if (!this.canReceive(managing)) {
        if (managing) throw new PortableError('busy');
        this.observer?.request(1250);
        return;
      }
      if (env.exchange && this.writingStore?.pendingCounts) {
        if (!choice && !env.exchange.pollTransport()) {
          if (this.projectFilesChanged) await this.reloadProjectSources();
          return;
        }
        await this.writingStore.savePending();
        if (this.writingStore.pendingCounts) throw new PortableError('busy');
      }
      const before = env.workspace.revision;
      const pendingCounts = this.writingStore?.pendingCounts;
      if (pendingCounts) env.workspace.preserveCounts(pendingCounts);
      const data = await env.receive(
        () => this.canReceive(managing) && this.writingStore?.pendingCounts === pendingCounts,
        choice
      );
      if (this.stopping) return;
      if (env.exchange && before === env.workspace.revision && !this.recoveryReason) {
        if (this.projectFilesChanged) await this.reloadProjectSources();
        return;
      }
      this.reminderPluginData = data;
      this.reminderService?.receive(data.sw020Reminders);
      this.writingStore?.receive(env.workspace.resumeCounts(), pendingCounts);
      this.reportRecoveredCounts();
      const appearance = normalizeActiveWorkspaceSettings(data.activeWorkspaceAppearance);
      this.visualProfile.appearance = { ...WORKSPACE_FONT_DEFAULTS, ...appearance };
      this.activeProjectFolder = appearance.projectFolder ?? DEFAULT_SETTINGS.projectFolder;
      const catalog = readCatalog(env.workspace);
      if (catalog && this.legacyProjectHost) this.legacyProjectHost.settings.smartFocusCatalog = catalog;
      this.onWorkspaceSettingsChanged();
      this.clearProblem();
      this.sharedDevice = env.workspace.disk.shared;
      this.backgroundEnabled = !this.sharedDevice;
      await this.loadObsidianDiaryFolder();
      if (this.stopping) return;
      await this.reloadProjectSources();
      if (this.focusBindings) await this.focusBindings.initialize(true);
      for (const { view } of this.app.workspace.getLeavesOfType(viewType))
        if (view instanceof IsolatedTodoView) view.refreshReceivedData();
      this.activeSettingsTab?.refreshProjectPreferences();
    } finally {
      this.receiving = false;
    }
  }
  private reportRecoveredCounts() {
    const path = this.portable?.workspace.writingRecovery;
    if (path) new Notice(uiLanguage() === 'en'
      ? 'Writing counts changed on both devices. The local counts were saved separately in ' + path
      : '两端的字数统计都有变化，本机计数已单独保留在 ' + path, 14000);
  }
  private async reloadProjectSources() {
    if (this.projectWorkspacePromise) await this.projectWorkspacePromise;
    const previous = this.projectWorkspaceData;
    if (!previous || this.stopping) return;
    this.projectFilesChanged = false;
    const settings = this.projectReadSettings();
    const data = await loadProjectWorkspaceData(this.app, settings, { readOnlyHistory: true });
    if (this.stopping) return;
    if (!this.canReceive() || this.projectFilesChanged) {
      this.projectFilesChanged = true;
      this.observer?.request(1250);
      return;
    }
    // Editor callbacks retain the project object. Reuse it for a matching
    // file and ID so unrelated remote edits cannot invalidate those callbacks.
    const originals = new Map(previous.projects.map(project => [project.file, project]));
    data.projects = data.projects.map(project => {
      const old = originals.get(project.file);
      if (!old || old.stableId !== project.stableId || old.retention !== project.retention ||
          old.completed !== project.completed || old.abolished !== project.abolished ||
          JSON.stringify(old.cover) !== JSON.stringify(project.cover)) return project;
      return Object.assign(old, { phaseOnePlanInvalid: undefined }, project);
    });
    Object.assign(previous, data);
    Object.assign(this.projectSettings, settings);
    this.notifyProjectViews();
  }

  private hasUnconfirmedWork(): boolean {
    const views = this.app.workspace.getLeavesOfType(viewType).map(leaf => leaf.view)
      .filter((view): view is IsolatedTodoView => view instanceof IsolatedTodoView);
    // Keep failed commands in the existing presenter for explicit retry.
    // They cannot succeed until the complete incoming data is admitted.
    const capturing = this.presenter && [...this.presenter.projectCaptures.values()].some(entry => !entry.failed);
    return !!(this.presenter?.pendingCount || capturing ||
      this.writingStore?.isSaving || hasProjectDescriptionDrafts(this.presenter) ||
      (views.length ? views.some(view => view.hasUnconfirmedDrafts()) :
        this.drafts.some(([,draft]) => draft.dirty || draft.error)) ||
      (this.portable?.workspace.disk.provisional && this.legacyProjectHost?.focusController?.active?.session.endedAt === null));
  }

  private clearProblem(): void {
    this.recoveryReason = null;
    clearTimeout(this.problemLater);
    this.problemLater = undefined;
    if (this.problemShown) {
      for (const {view} of this.app.workspace.getLeavesOfType(viewType))
        if (view instanceof IsolatedTodoView) view.clearProblem();
    }
    this.problemShown = false;
    this.firstEntry?.remove();
    this.firstEntry = undefined;
  }
  private pauseStartup(error: unknown): void {
    if(error instanceof PortableError&&error.code==='switch'){
      this.restartForSync=true;
      this.runtime?.pauseWrites();
      this.paintSync();
    }
    this.recoveryReason = error ?? new PortableError('invalid');
    this.backgroundEnabled = false;
    if (!this.portable && !this.openRegistered) {
      this.registerOpenCommand();
      this.firstEntry = this.addRibbonIcon('sun', t('navigation.openWorkspace'), () => void this.openEntry());
      this.app.workspace.onLayoutReady(() => {
        if (!this.stopping) this.ensureWorkspaceView();
      });
    }
    if (error instanceof PortableError && error.code === 'waiting') return;
    if (!this.problemShown && !this.problemLater) {
      this.problemLater = setTimeout(() => {
        this.problemLater = undefined;
        if (this.stopping || !this.recoveryReason) return;
        this.problemShown = true;
        for (const {view} of this.app.workspace.getLeavesOfType(viewType))
          if (view instanceof IsolatedTodoView) view.showProblem();
      }, 8000);
    }
    if (error instanceof PortableError && (error.code==='busy' || error.code==='changed'))
      this.observer?.request(1300);
  }

  private async initializeWorkspace(create=false,asyncJoin?:string, beforeJoin?: () => void): Promise<void> {
    const host=this.hostApp!;
    const adapter = host.vault.adapter;
    await waitForPreviousBackgroundShutdown(adapter);
    if (this.stopping) return;
    this.validateFocusRuntime();
    if (!(adapter instanceof FileSystemAdapter) || process.platform !== 'win32') {
      new Notice('Smart WorkSpace 需要 Windows 桌面版和本地库。');
      throw Error('A local Windows vault is required');
    }
    this.environmentRoot = resolve(adapter.getBasePath());
    try {
      // The old plug-in directory may have come from another machine. Once
      // portable, use only this profile's preferences and the shared facts.
      const portable = hasAsyncData(this.environmentRoot, this.pluginFolder) || await adapter.exists(PORTABLE_ROOT + '/manifest.json') ||
        await adapter.exists(PREVIEW_ROOT) || await adapter.exists(TRIAL_ROOT);
      const data = portable ? null : await this.loadData() as Record<string, unknown> | null;
      const prior = data?.swLocalDevice ? null : data;
      const startup=await desktopStartup(prior,adapter,host.vault.configDir,this.manifest.id,getLanguage());
      if (this.stopping) return;
      setUiLanguage(startup.language);
      const environment = await openPortableEnvironment({
        adapter, vaultRoot: this.environmentRoot, configDir:host.vault.configDir, pluginId:this.manifest.id,
        pluginData:startup.data,language:startup.language,create,deferCreation:true,anchor:this.anchor,asyncJoin,beforeJoin,
      });
      if (this.stopping) { await environment.close(); return; }
      this.portable=environment;
      if(environment.exchange)environment.exchange.onStatus=()=>this.paintSync();
      this.app=portableApp(host,environment.adapter,environment.workspace);
      this.runtime = environment.runtime;
      this.runtime.allowMaintenance = () => this.backgroundAllowed() && this.app.workspace.containerEl.ownerDocument.hasFocus() && this.canReceive();
      this.reminderPluginData = environment.pluginData;
      const language=(environment.pluginData.activeWorkspaceAppearance as {uiLanguage?:unknown})?.uiLanguage;
      if (isUiLanguage(language)) setUiLanguage(language);
      this.clearProblem();
      this.sharedDevice = environment.workspace.disk.shared;
      this.backgroundEnabled = !this.sharedDevice;
      environment.workspace.disk.onPause=error=>{
        if (this.stopping) return;
        this.runtime.pauseWrites();
        this.pauseStartup(error);
        this.observer?.request();
      };
    } catch (error) {
      // The handoff dialog owns its own retry and cancellation. Leave the
      // last known startup state intact when an attempt is abandoned.
      if (asyncJoin) throw error;
      if (!this.stopping) this.pauseStartup(error);
      return;
    }
    if (this.stopping) return;
    const uncertain = this.runtime.uncertainProjectOrders();
    if (uncertain.length) new Notice(uiLanguage() === 'en'
      ? 'Some older project orders are unknown. Original records are intact. Drag to confirm the order in each project. ' + uncertain.join(', ')
      : '部分旧项目缺少原始排序依据，已保留全部记录。请在项目内拖动待办确认顺序。' + uncertain.join('、'), 16000);
    // In-memory, adapter-scoped fence: Project metadata can now be read through
    // the legacy compatibility projection without running migration or any old Todo writer.
    enableLegacyDailyTodoFence(this.app.vault.adapter);
    this.habits = new HabitStore(this.portable.workspace.habits, todayDateOnly, undefined, () => this.workspaceSettings().habitAllowBackfill === true);
    this.presenter = new TodoWorkspacePresenter(this.runtime);
    this.removeSmartFocusReferenceProvider = this.legacyProjectHost?.registerWorkspaceSmartFocusReferenceProvider({
      resourceTodoReferences: id => this.smartFocusResourceTodoReferences(id),
      templateTodoReferences: id => this.smartFocusTemplateTodoReferences(id),
      deleteResourceReferences: (id, persistCatalog) => this.smartFocusDeleteResourceReferences(id, persistCatalog),
    }) ?? null;
    const appearance = cleanWorkspaceCalendarSettings(this.reminderPluginData.activeWorkspaceAppearance);
    if (appearance !== this.reminderPluginData.activeWorkspaceAppearance)
      await this.persistPluginData({ activeWorkspaceAppearance: appearance });
    this.visualProfile = { ...this.visualProfile, appearance: { ...this.visualProfile.appearance,
      ...(this.visualProfile.referenceShellOnly ? {} : WORKSPACE_FONT_DEFAULTS),
      ...normalizeActiveWorkspaceSettings(this.reminderPluginData.activeWorkspaceAppearance) } };
    if (this.stopping) return;
    try {
      await this.loadObsidianDiaryFolder();
      if (this.stopping) return;
      await this.startFocusRuntime();
      this.activeProjectFolder = this.workspaceSettings().projectFolder;
    } catch (error) {
      await this.runtime.close();
      throw error;
    }
    if (this.stopping) return;
    const service = new TodoReminderService({
      canDeliver:(id,channel)=>this.portable?.exchange?.canNotify(id,channel==='mail')??true,
      ownsMail:()=>this.portable?.exchange?.owner??true,
      canScan: () => this.backgroundAllowed(),
      assertAllowed: () => this.portable!.workspace.check(),
      readTodos: () => this.runtime.query.read({includeCompleted:false}),
      readTodo: id => this.runtime.query.get(id),
      projectName: id => this.projects.find(project => project.id === id)?.name ?? '',
      persist: state => this.persistPluginData({ sw020Reminders: state }),
      credentialStatus: (settings, data) => {
        if (!mailCredentialStorageAvailable()) return t('reminder.secureUnavailable');
        if (!data.credential.encryptedSecret) return t('reminder.noPassword');
        if (!hasMatchingMailCredential(data.credential, settings)) return t('reminder.changedCredential');
        try { decryptMailSecret(data.credential, settings); return null; }
        catch (error) { return error instanceof Error ? error.message : t('reminder.decryptFailed'); }
      },
      credential: (settings, data) => decryptMailSecret(data.credential, settings),
      notifySystem: (title, body, todoId) => sendSmartNotification(title, body, true, undefined, () => {
        void this.openWithFocus().then(() => this.presenter.select(todoId));
      }),
    }, this.reminderPluginData.sw020Reminders);
    this.reminderService = service;
    setTodoReminderPanelContext({ service, notifyScheduleFailure: (operation, todoId) => {
      const title = this.runtime.query.get(todoId)?.title;
      const action = operation === 'clear' ? '清除' : '保存';
      new Notice(`${title ? '「' + title + '」的' : ''}提醒${action}失败。打开该任务的提醒可重试。`);
    }, saveCredential: async secret => {
      const settings = service.snapshot().settings;
      const recipient = settings.personalRecipient || settings.defaultRecipients[0] || settings.smtp.from;
      const mail = reminderMailSettings(settings, recipient);
      const encryptedSecret = encryptMailSecret(secret);
      await service.setCredential(encryptedSecret, mailCredentialFingerprint(mail));
    } });
    // Exactly one owner-level scheduler. Every shared Inspector only subscribes
    // to it; no renderer, tab or Project page creates an additional timer.
    try { await service.start(); }
    catch { new Notice('提醒初始化未完成，未发送邮件；请检查隔离插件数据存储。'); }
    // A disposable native fixture opens its first seeded Today task so the Inspector is visible to read-only evidence collectors.
    const now = new Date(), today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    this.presenter.select(this.runtime.query.read({ date: today })[0]?.todoId ?? null);
    if (!this.visualProfile.referenceShellOnly) {
      this.armTodoRecurrence();
      this.activeSettingsTab = new ActiveWorkspaceSettingsTab(
      this.app,
      this,
      () => {
        const settings = this.workspaceSettings();
        return { ...settings, projectFolder: this.visualProfile.appearance.projectFolder ?? settings.projectFolder };
      },
      patch => this.saveWorkspaceAppearance(patch),
      {
        focusShortcutStatus: () => this.legacyProjectHost?.globalFocusShortcutStatus(),
        setFocusShortcutEnabled: enabled => this.legacyProjectHost?.setGlobalFocusShortcutEnabled(enabled) ?? Promise.resolve(false),
        updateFocusShortcut: accelerator => this.legacyProjectHost?.updateGlobalFocusShortcut(accelerator) ?? Promise.resolve(false),
        globalFlashnoteShortcutStatus: () => this.legacyProjectHost?.flashnoteShortcutPort?.getStatus()
          ?? { enabled: false, supported: false, registered: false, accelerator: '' },
        setGlobalFlashnoteShortcutEnabled: async enabled => {
          const host = this.legacyProjectHost;
          return host?.flashnoteShortcutPort ? host.flashnoteShortcutPort.update({ enabled }) : false;
        },
        resetFlashnoteShortcut: () => this.legacyProjectHost?.flashnoteShortcutPort.update({ enabled:false, accelerator:'' }) ?? Promise.resolve(false),
        updateGlobalFlashnoteShortcut: async accelerator => {
          const host = this.legacyProjectHost;
          return host?.flashnoteShortcutPort ? host.flashnoteShortcutPort.update({ accelerator }) : false;
        },
      },
      {
        save: async (patch, beforeSave) => {
          const host = this.legacyProjectHost;
          if (!host) throw Error("Focus runtime unavailable");
          await host.updateFocusProductSettings(patch, beforeSave);
        },
        status: () => this.legacyProjectHost?.smartFocusBrowserStatus() ?? "off",
        openExtensionFolder: async () => {
          const folder = join(this.environmentRoot, this.manifest.dir ?? join(this.app.vault.configDir, 'plugins', this.manifest.id), 'extensions', 'smart-focus');
          const host = window as Window & { require?: (id: "electron") => Pick<typeof import("electron"), "shell"> };
          if (!host.require) throw new Error("浏览器扩展目录需要在桌面版打开。");
          await prepareBrowserExtension(folder);
          return host.require("electron").shell.openPath(folder);
        },
        resourceTodoReferences: id => this.smartFocusResourceTodoReferences(id),
        templateTodoReferences: id => this.smartFocusTemplateTodoReferences(id),
        deleteResourceReferences: (id, persistCatalog) => this.smartFocusDeleteResourceReferences(id, persistCatalog),
        resourceDeletionBlocked: () => {
          const host = this.legacyProjectHost;
          if (!host) return true;
          try { return Boolean(host.focusController.active); } catch { return true; }
        },
      },
      () => readRecentInteractionTrace(this.app.vault.adapter, 30),
      () => this.hasFlashnoteDiary(),
      date => this.diaryPath(formatDate(date)),
      async () => (await this.ensureProjectWorkspaceData()).projects,
      {
        name: syncName,
        open: () => this.openSyncDialog(),
        description: () => {
          if (this.recoveryReason instanceof PortableError) return this.recoveryReason.describe(uiLanguage() === 'en');
          const path = this.portable?.exchange?.status.path;
          return path ? t('settings.workspaceStorageAsync', {path}) : t('settings.workspaceStorageHelp');
        },
      },
    );
      this.addSettingTab(this.activeSettingsTab);
      const warn = () => { new Notice(t('writing.failure')); };
      const store = await WritingStore.open(this.portable.workspace.writing, todayDateOnly(), warn).catch(() => { warn(); return undefined; });
      if (this.stopping) { await store?.close(); return; }
      if (store) {
        this.writingStore = store;
        this.reportRecoveredCounts();
        this.writing = installWriting(this, store, () => this.visualProfile.appearance.noteIncludePaste === true);
      }
    }
    this.noteActions = new NoteActions(this);
    registerReview(this);
    this.registerWorkspaceEntries();
    for (const { view } of this.app.workspace.getLeavesOfType(viewType)) {
      if (view instanceof IsolatedTodoView) await view.resumeWaitingView();
    }
    this.syncNavigationVisibility();
    this.registerEvent(this.app.workspace.on('active-leaf-change', leaf => {
      this.syncNavigation(leaf?.view instanceof IsolatedTodoView ? leaf.view.activeDestination() : null);
    }));
    for (const page of WORKSPACE_PAGES) this.addCommand({
      id: 'open-page-' + page.id, name: t('navigation.openPage', { page: workspacePageLabel(page.id, page.label) }),
      callback: async () => { const view = await this.open(this.workspaceSettings().manualOpenMode); await view?.navigate(page.id); },
    });
    this.registerDomEvent(this.app.workspace.containerEl.ownerDocument, 'visibilitychange', () => this.syncTraceSurface());
    await this.configureTrace();
    this.runtime.onCommandCommitted = action => this.recordInteractionTrace({
      event: 'todo-command', category: 'execution', surface: 'workspace:todos', action, result: 'success',
    });
    const initialView = this.app.workspace.getActiveViewOfType(IsolatedTodoView);
    this.syncNavigation(initialView?.activeDestination() ?? null);
    if (focusStartProbeEnabled && this.testVaultMode && this.ownsFocusRuntime) this.addCommand({
      id: 'arm-focus-start-latency-probe', name: '诊断：记录下一次待办专注启动耗时',
      callback: () => { armFocusStartProbe(); new Notice('分段诊断已准备：请在 30 秒内点击待办的专注按钮。'); },
    });
    const workspace = this.app.workspace;
    registerNativeTooltipGuards(this);
    this.modalDocuments.add(workspace.containerEl.ownerDocument);
    workspace.iterateAllLeaves(leaf => { this.modalDocuments.add(leaf.view.containerEl.ownerDocument); });
    this.syncModalAppearance();
    this.registerEvent(workspace.on('window-open', (_owner, win) => {
      this.modalDocuments.add(win.document);
      this.syncModalAppearance();
    }));
    this.registerEvent(workspace.on('window-close', (_owner, win) => {
      this.clearModalAppearance(win.document);
      this.modalDocuments.delete(win.document);
    }));
    this.register(() => {
      for (const doc of this.modalDocuments) this.clearModalAppearance(doc);
      this.modalDocuments.clear();
    });
    workspace.onLayoutReady(() => {
      if (this.stopping) return;
      this.registerEvent(workspace.on('layout-change', () => this.openWhenWorkspaceEmpty()));
      const settings = this.workspaceSettings();
      if (settings.openOnStartup) void this.openWithFocus(settings.startupOpenMode);
      else this.openWhenWorkspaceEmpty();
    });
  }

  renderWaitingView(parent: HTMLElement): boolean {
    if (this.presenter) return false;
    parent.empty();
    if (this.problemShown) this.renderProblem(parent);
    else if (this.recoveryReason instanceof PortableError && this.recoveryReason.code === 'waiting') {
      // Restoring a tab does not authorize creating an independent workspace.
      parent.createEl('p', {text:uiLanguage()==='en' ? 'Choose how to start on this PC.' : '请选择如何在这台电脑上开始使用。'});
      parent.createEl('button', {text:syncName(), cls:'mod-cta'}).onclick=()=>this.openSyncDialog();
    } else parent.createEl('progress');
    return true;
  }

  renderProblem(parent: HTMLElement): void {
    const reason=this.recoveryReason instanceof PortableError?this.recoveryReason:undefined;
    let exchanging=!!this.portable?.exchange;
    try{exchanging ||= hasAsyncData(this.environmentRoot,this.pluginFolder)}catch{/* invalid local profile */}
    if(exchanging||reason?.code==='join'||reason?.code==='exchangePath'||this.restartForSync){
      parent.empty();
      parent.createEl('p',{text:(reason??new PortableError('local')).describe(uiLanguage()==='en')});
      if(reason?.code==='join'||this.portable?.exchange)
        parent.createEl('button',{text:syncName(),cls:'mod-cta'}).onclick=()=>this.openSyncDialog();
      else if(!this.restartForSync)
        parent.createEl('p',{text:uiLanguage()==='en'?
          'Keep the local plugin folder and sync folder. Restore a verified export into a separate empty vault.':
          '请保留本机插件目录和同步目录。可用已核验的恢复包在独立空库中接入。'});
      return;
    }
    let hasCopy = false;
    try { hasCopy = !!lastVerified(this.environmentRoot, this.pluginFolder); } catch { /* Preserve damaged files. */ }
    const source = this.hostApp!.vault.adapter;
    renderReadOnlyHistory(parent, this.recoveryReason,
      async () => await portableHistory(this.environmentRoot, source, this.pluginFolder, this.app.vault.configDir) ??
        readRecoveryHistory(this.environmentRoot,source),
      hasCopy ? ()=>exportVerified(this.environmentRoot,this.pluginFolder) : undefined);
  }

  private updateExplorer() {
    for (const leaf of this.hostApp?.workspace.getLeavesOfType('file-explorer') ?? []) {
      leaf.view.containerEl.classList.toggle('sws-hide-sync-folder', !this.stopping && this.hideSyncFolder);
    }
  }
  private paintSync() {
    if (this.stopping) return;
    const s = this.portable?.exchange?.status;
    const join = this.recoveryReason instanceof PortableError && this.recoveryReason.code === 'join';
    const hide = !this.showSyncFolder && (s
      ? s.path === EXCHANGE_PATHS.visible && !s.orphaned && !s.pathConflict
      : (join || this.restartForSync) && hasVisibleExchangeHeader(this.environmentRoot));
    if (hide !== this.hideSyncFolder) {
      this.hideSyncFolder = hide;
      this.updateExplorer();
    }
    this.syncDialog?.refresh();
    if (!s && !join && !this.restartForSync) return;
    if (!this.syncBadge && typeof this.addStatusBarItem === 'function') {
      const bar = this.addStatusBarItem();
      const item = bar.createEl('button', {
        cls: 'sws-sync-status clickable-icon',
        attr: { 'aria-label': syncName() },
      });
      this.registerDomEvent(item, 'click', () => this.openSyncDialog());
      this.syncBadge = item;
    }
    if (this.syncBadge) {
      this.syncBadge.textContent =
        'SW · ' +
        (s ? statusText(s) : this.restartForSync ? (uiLanguage() === 'en' ? 'Restart' : '请重启') : syncName());
      this.syncBadge.classList.toggle(
        'is-pending',
        !s || !!(s.suspended || s.conflicts.length || s.missing || s.damaged || s.orphaned)
      );
    }
  }
  private openSyncDialog() {
    if (this.stopping || this.syncDialog) return;
    const ready = async () => {
      if (this.checking) await this.checking;
      await this.pluginDataQueue;
      if (this.receiving || !this.canReceive(true)) throw new PortableError('busy');
      if (this.writingStore?.pendingCounts) await this.writingStore.savePending();
      if (this.writingStore?.pendingCounts || !this.canReceive(true)) throw new PortableError('busy');
    };
    const modal: WorkspaceSyncModal = new WorkspaceSyncModal(this.hostApp!, {
      mode: () =>
        this.restartForSync
          ? this.recoveryReason instanceof PortableError && this.recoveryReason.code === 'switch'
            ? 'switch'
            : 'restart'
          : this.portable?.exchange
            ? 'active'
            : this.recoveryReason instanceof PortableError && this.recoveryReason.code === 'join'
              ? 'join'
              : this.recoveryReason instanceof PortableError && this.recoveryReason.code === 'waiting'
                ? 'fresh'
                : this.portable && !this.recoveryReason ? 'start' : 'waiting',
      status: () => this.portable?.exchange?.status,
      showFolder: () => this.showSyncFolder,
      setShowFolder: (show) => {
        this.showSyncFolder = show;
        try { this.hostApp!.saveLocalStorage?.(this.showSyncFolderKey, show); }
        catch { /* Keep the choice for this session. */ }
        this.paintSync();
      },
      readTodo: (id) => this.runtime.query.get(id) ?? undefined,
      create: async () => {
        if (this.checking) await this.checking;
        if (this.stopping || this.portable || !(this.recoveryReason instanceof PortableError) ||
          this.recoveryReason.code !== 'waiting') throw new PortableError('changed');
        await this.recheckFiles(true);
        if (this.recoveryReason) throw this.recoveryReason;
        if (!this.portable || this.stopping) throw new PortableError('changed');
        await this.openWithFocus();
      },
      start: async (location) => {
        await ready();
        if (!this.portable || this.legacyProjectHost?.focusController?.active) throw new PortableError('busy');
        const code = await this.portable.enableAsyncSync(location);
        this.restartForSync = true;
        this.pauseStartup(new PortableError('restart'));
        this.activeSettingsTab?.refreshProjectPreferences();
        this.paintSync();
        return code;
      },
      join: (code, attempt) => {
        const current = () => !this.stopping && this.syncDialog === modal && (attempt?.current() ?? true);
        if (!current() || this.portable || this.joiningSync) return Promise.reject(new PortableError('busy'));
        this.joiningSync = true;
        let saving = false;
        // Register before waiting for a previous scan. The same attempt must
        // still own the dialog when the synchronous ledger commit starts.
        const task = Promise.resolve().then(async () => {
          if (this.checking) await this.checking;
          if (!current() || this.portable) throw new PortableError('changed');
          if (this.recoveryReason instanceof PortableError && this.recoveryReason.code === 'waiting' &&
              !hasAsyncData(this.environmentRoot, this.pluginFolder)) throw new PortableError('incomplete');
          await this.initializeWorkspace(false, code, () => {
            if (!current()) throw new PortableError('changed');
            saving = true;
            attempt?.saving();
          });
          if (!this.portable && !saving) throw new PortableError('changed');
          if (!this.stopping && this.syncDialog !== modal)
            new Notice(uiLanguage() === 'en' ? 'This PC has joined the workspace.' : '这台电脑已接入工作台。');
        }).finally(() => {
          this.joinTask = undefined;
          this.joiningSync = false;
          if (!this.stopping) {
            this.paintSync();
            if (this.portable) this.observer?.request();
          }
        });
        this.joinTask = task;
        return task;
      },
      check: async (choice) => {
        await ready();
        if (!this.portable?.exchange) throw new PortableError('changed');
        this.joiningSync = true;
        try {
          await this.acceptChanges(false, true, choice);
        } finally {
          this.joiningSync = false;
          this.paintSync();
        }
      },
      invite: async () => {
        await ready();
        return this.portable!.exchange!.invitation();
      },
      recover: async () => {
        await ready();
        return this.portable!.workspace.exportVerified();
      },
      repair: async () => {
        await ready();
        this.portable!.exchange!.repair();
        this.observer?.request();
      },
      cleanup: async (key) => {
        await ready();
        if (!this.portable?.exchange) throw new PortableError('changed');
        try { return this.portable.exchange.cleanup(key); }
        finally { this.observer?.request(); }
      },
      closed: () => {
        this.syncDialog = undefined;
        this.observer?.request();
      },
    });
    this.syncDialog = modal;
    modal.open();
  }
  private registerOpenCommand() {
    if (this.openRegistered) return;
    this.openRegistered = true;
    this.addCommand({ id:commandId, name:t('navigation.openWorkspace'), callback:()=>void this.openEntry() });
  }
  private async openEntry() {
    if (!this.portable || this.recoveryReason) {
      if (this.checking) await this.checking;
      if (!this.portable && this.recoveryReason instanceof PortableError && ['waiting','join'].includes(this.recoveryReason.code)) {
        this.openSyncDialog();
        return;
      }
      if (!this.portable || this.recoveryReason) await this.recheckFiles();
      if (!this.portable || this.recoveryReason) {
        const leaf = this.app.workspace.getLeavesOfType(viewType)[0] ?? this.app.workspace.getLeaf('tab');
        if (!(leaf.view instanceof IsolatedTodoView)) await leaf.setViewState({ type:viewType,active:true });
        await this.app.workspace.revealLeaf(leaf);
        if (this.problemShown && leaf.view instanceof IsolatedTodoView) leaf.view.showProblem();
        return;
      }
    }
    await this.openWithFocus();
  }

  private ensureWorkspaceView(): void {
    if (this.viewRegistered) return;
    this.registerView(viewType, leaf => new IsolatedTodoView(leaf, this));
    this.viewRegistered = true;
  }

  private registerWorkspaceEntries(): void {
    this.ensureWorkspaceView();
    this.registerOpenCommand();
    if (this.openProjectCreation) this.addCommand({ id: 'new-project', name: t('projects.create'), callback: this.openProjectCreation });
  }

  private async initializeFocus(): Promise<void> {
    if (this.stopping) throw new Error('V1 工作台正在卸载，拒绝建立新的 Focus 连接。');
    if (this.focusBindings) return;
    const pluginManager = (this.app as unknown as { plugins?: unknown }).plugins;
    const owner = this.ownsFocusRuntime ? this.legacyProjectHost : resolveLegacyFocusPlugin(pluginManager);
    if (!owner) throw new Error('Obsidian PluginManager 未找到已启用的 smart-workspace Focus Host。');
    const focus = resolveFocusWorkspacePortFromOwner(owner);
    if (typeof owner.registerWorkspaceFocusContextHandler !== 'function')
      throw new Error('旧版 Smart WorkSpace 不支持从专注返回工作台。');

    const bindings = createTodoWorkspaceFocusBindings(
      focus,
      todoId => {
        const todo = this.runtime.query.get(todoId);
        return todo ? {
          todoId: todo.todoId,
          title: todo.title,
          projectId: todo.projectId,
          estimatedMinutes: todo.estimatedMinutes,
          smartFocus: todo.smartFocus,
          completed: todo.completed
        } : null;
      },
      undefined,
      projectId => {
        const project = this.projects.find(item => item.id === projectId);
        return project ? { projectId: project.id, name: project.name } : null;
      }
    );
    const removeContextHandler = owner.registerWorkspaceFocusContextHandler(() => this.openActiveFocusContext());
    this.removeFocusContextHandler = removeContextHandler;
    if (typeof owner.registerWorkspaceFocusTargetsProvider === 'function') {
      this.removeFocusTargetsProvider = owner.registerWorkspaceFocusTargetsProvider(() => this.focusTargetGroups());
    }
    this.focusPort = focus;
    this.focusBindings = bindings;
    this.removeFocusContextHandler = removeContextHandler;
    // History is a read-only projection. Its failure must not disable the
    // independent Focus start/pause/end commands or call any Todo writer.
    void bindings.initialize().catch(error => {
      console.error('[Todo V1] Focus is connected, but confirmed history could not initialize', error);
      new Notice('专注引擎已连接，但历史记录暂不可读取；启动、暂停和结束仍可使用。');
    });
  }

  private async openActiveFocusContext(): Promise<void> {
    const source = this.focusPort?.getSnapshot().active?.session.source;
    if (!source) return;
    const view = await this.open();
    if (!view) return;
    if (source.todoId) {
      await view.navigate('dispatch');
      view.openFocusTodoDetail(source.todoId);
    } else if (source.projectId) {
      await view.navigate('projects');
      view.openProjectById(source.projectId);
    }
  }

  cycleRibbon(event: KeyboardEvent, root: HTMLElement, current: WorkspaceDestination, navigate: (level: WorkspaceDestination) => void): void {
    if (event.key !== 'Tab') return;
    const settings = this.workspaceSettings();
    // With no row of page shortcuts to follow, cycle in the header menu's order.
    const menuOrder = settings.workspaceRibbonMode === 'all' ? undefined
      : orderedWorkspacePages(settings.workspacePageOrder).map(page => page.id);
    cyclePrimaryRibbon(event, root, current, this.navigation, navigate, menuOrder);
  }
  private syncNavigationVisibility(): void {
    const settings = this.workspaceSettings();
    this.workspaceLauncher = syncWorkspaceLauncher({
      addRibbonIcon: (icon, title, action) => this.addRibbonIcon(icon, title, action),
      openWorkspace: () => void this.openWithFocus(),
    }, this.workspaceLauncher, settings.workspaceRibbonMode);
    // Obsidian owns each button until unload. Register only requested pages, once.
    const pages = ribbonPages(settings);
    const missing = pages.filter(page => !this.navigation.has(page.id));
    if (missing.length) {
      const additions = createRibbonEntries<WorkspaceDestination>({
        leftRibbon: this.app.workspace.leftRibbon,
        registerCleanup: callback => this.register(callback),
        addRibbonIcon: (icon, title, action) => this.addRibbonIcon(icon, title, action),
        navigate: async level => { const view = await this.open(this.workspaceSettings().manualOpenMode); await view?.navigate(level); },
        prefetch: async () => {},
      }, missing);
      for (const [id, action] of additions) this.navigation.set(id, action);
    }
    syncRibbonPageVisibility(this.navigation, pages);
    const active = this.app.workspace.getActiveViewOfType(IsolatedTodoView);
    this.syncNavigation(active?.activeDestination() ?? null);
  }
  syncNavigation(level: WorkspaceDestination | null): void {
    const accent = this.visualProfile.appearance.accentColor ?? DEFAULT_SETTINGS.accentColor;
    const fill = this.visualProfile.appearance.railFillColor || (accent === '#140bc0' ? 'var(--sws-default-blue,#140bc0)' : accent);
    syncPrimaryRibbonNavigation(this.navigation, level, fill);
    if (level && !this.app.workspace.containerEl.ownerDocument.hidden) this.traceService?.transitionSurface('workspace:' + level);
    else this.traceService?.closeSurface();
  }

  private focusTargetGroups(): Promise<FocusTargetGroups> {
    const projects = this.projects;
    const eligibleFocus = (projectId: string) => phaseOneProjectMetrics(this.runtime.query, projectId)
      .filter(state => state.definition.projectPolicy?.state === 'active'
        && (state.definition.sourceMode === 'focus' || state.definition.sourceMode === 'mixed')
        && state.definition.measurement === 'duration' && state.definition.unitCode === 's');

    const projectChoices: FocusTargetChoice[] = [];
    for (const project of projects) {
      const states = eligibleFocus(project.id);
      if (states.length > 1) {
        for (const state of states) {
          projectChoices.push({
            id: `project:${project.id}:metric:${state.definition.metricId}`,
            title: `${project.name} · ${state.definition.name}`,
            meta: '累计专注',
            source: { kind: 'project', projectId: project.id, metricId: state.definition.metricId, projectNameSnapshot: project.name, owner: 'workspace-v1' },
            subject: project.name,
          });
        }
      } else {
        const sole = states[0];
        projectChoices.push({
          id: `project:${project.id}`,
          title: project.name,
          meta: sole ? '专注指标' : '进行中项目',
          source: { kind: 'project', projectId: project.id, ...(sole ? { metricId: sole.definition.metricId } : {}), projectNameSnapshot: project.name, owner: 'workspace-v1' },
          subject: project.name,
        });
      }
    }

    const todoChoices: FocusTargetChoice[] = [];
    for (const todo of this.presenter.tasks({includeCompleted:false})) {
      const projectName = todo.projectId ? projects.find(item => item.id === todo.projectId)?.name : '';
      const states = todo.projectId ? eligibleFocus(todo.projectId) : [];
      const estimatedMinutes = typeof todo.estimatedMinutes === 'number' && todo.estimatedMinutes > 0 ? todo.estimatedMinutes : undefined;
      if (states.length > 1) {
        for (const state of states) {
          todoChoices.push({
            id: `todo:${todo.todoId}:metric:${state.definition.metricId}`,
            title: `${todo.title} · ${state.definition.name}`,
            meta: projectName ? `待办 · ${projectName}` : '待办',
            source: { kind: 'todo', todoId: todo.todoId, projectId: todo.projectId ?? undefined, metricId: state.definition.metricId,
              owner: 'workspace-v1', todoTitleSnapshot: todo.title, ...(todo.smartFocus ? { smartFocus: todo.smartFocus } : {}), ...(estimatedMinutes !== undefined ? { estimatedMinutes } : {}) },
            subject: todo.title,
          });
        }
      } else {
        const sole = states[0];
        todoChoices.push({
          id: `todo:${todo.todoId}`,
          title: todo.title,
          meta: todo.important ? '今日要事' : projectName ? `待办 · ${projectName}` : '待办',
          source: { kind: 'todo', todoId: todo.todoId, projectId: todo.projectId ?? undefined, ...(sole ? { metricId: sole.definition.metricId } : {}),
            owner: 'workspace-v1', todoTitleSnapshot: todo.title, ...(todo.smartFocus ? { smartFocus: todo.smartFocus } : {}), ...(estimatedMinutes !== undefined ? { estimatedMinutes } : {}) },
          subject: todo.title,
        });
      }
    }
    return Promise.resolve({ todos: todoChoices, projects: projectChoices, recentIds: [] });
  }

  runTodoFocusStart(todoId: string): void {
    const probe = focusStartProbeEnabled && this.testVaultMode && this.ownsFocusRuntime ? takeFocusStartProbe() : undefined;
    this.runFocusAction(bindings => bindings.onFocus(todoId, probe), probe);
  }

  runFocusAction(action: (bindings: TodoWorkspaceFocusBindings) => void, probe?: FocusStartProbe): void {
    if (this.stopping) { probe?.finish('not-started'); return; }
    const current = this.focusBindings;
    if (current) { probe?.mark('binding-ready'); action(current); return; }
    probe?.mark('binding-wait');
    void this.ensureFocusConnected().then(connected => {
      const bindings = this.focusBindings;
      if (connected && bindings) { probe?.mark('binding-ready'); action(bindings); return; }
      probe?.finish('not-started');
      new Notice('专注引擎尚未连接；没有调用旧版 Todo Writer。请确认 Focus Host 已启用后重试。');
    }).catch(error => {
      probe?.finish('error');
      console.error('[Todo V1] Focus action could not connect to the existing engine', error);
      new Notice(`专注连接失败：${error instanceof Error ? error.message : String(error)}`);
    });
  }

  subscribeFocusTimer(listener: Parameters<TodoWorkspaceFocusBindings['subscribeTimer']>[0]): () => void {
    if (this.stopping) return () => {};
    if (this.focusBindings) return this.focusBindings.subscribeTimer(listener);
    let cancelled = false;
    let unsubscribe = () => {};
    void this.ensureFocusConnected().then(() => {
      if (!cancelled && !this.stopping && this.focusBindings) unsubscribe = this.focusBindings.subscribeTimer(listener);
    }).catch(error => console.error('[Smart WorkSpace] Timer status unavailable', error));
    return () => { cancelled = true; unsubscribe(); };
  }

  subscribeFocusHistory(listener: () => void): () => void {
    if (this.stopping) return () => {};
    let disposed = false;
    let unsubscribe = () => {};
    const attach = () => {
      const bindings = this.focusBindings;
      if (!disposed && bindings) {
        unsubscribe = bindings.subscribeHistory(listener);
        listener();
      }
    };
    if (this.focusBindings) attach();
    else void this.ensureFocusConnected().then(connected => { if (connected) attach(); }).catch(error => {
      console.error('[Todo V1] Focus history subscription could not connect', error);
    });
    return () => { disposed = true; unsubscribe(); };
  }

  async retryFocusHistory(): Promise<void> {
    if (!await this.ensureFocusConnected() || !this.focusBindings)
      throw new Error('Focus Host 尚未连接。');
    await this.focusBindings.initialize();
  }

  private async ensureFocusConnected(): Promise<boolean> {
    if (this.stopping) return false;
    if (this.focusBindings) return true;
    if (this.focusConnectionTask) return this.focusConnectionTask;
    const task = (async () => {
      const pluginManager = (this.app as unknown as { plugins?: { enabledPlugins?: Set<string> } }).plugins;
      const legacyEnabled = this.ownsFocusRuntime || pluginManager?.enabledPlugins?.has('smart-workspace');
      let lastError: unknown = legacyEnabled === false ? new Error('旧版 Smart WorkSpace Focus Host 未启用。') : null;
      if (legacyEnabled !== false) {
        for (let attempt = 0; attempt < 30; attempt++) {
          if (this.stopping) return false;
          try {
            await this.initializeFocus();
            if (this.focusBindings) return true;
          } catch (error) {
            lastError = error;
            if (attempt < 29) await new Promise(resolve => window.setTimeout(resolve, 100));
          }
        }
      }
      console.error('[Todo V1] Existing Focus owner is unavailable', lastError ?? 'legacy plugin is disabled');
      return false;
    })();
    this.focusConnectionTask = task;
    try { return await task; }
    finally { if (this.focusConnectionTask === task) this.focusConnectionTask = null; }
  }

  private async openWithFocus(mode: SmartOpenMode = this.workspaceSettings().manualOpenMode): Promise<void> {
    if (this.stopping) return;
    // Mount the workspace immediately; the Focus bridge connects independently
    // and its callbacks resolve the latest binding when the user acts.
    await this.open(mode);
    const connected = await this.ensureFocusConnected();
    if (!connected) new Notice('V1 工作台已打开，但 Focus Host 尚未就绪；连接失败时不会调用旧版 Todo Writer。');
  }

  private openingWorkspace: Promise<IsolatedTodoView | null> | null = null;

  private checkWorkspace(full=false): boolean {
    if (this.recoveryReason!==null) { this.observer?.request(); return false; }
    try { this.portable!.workspace.check(full); return true; }
    catch(error) {
      if (!(error instanceof PortableError)) this.pauseStartup(error);
      return false;
    }
  }

  private openWhenWorkspaceEmpty(): void {
    if (this.stopping || this.openingWorkspace || !this.workspaceSettings().openWhenEmpty) return;
    const leaves = mainWorkspaceLeaves(this.app.workspace);
    if (leaves.length === 1 && leaves[0].getViewState().type === 'empty')
      void this.openWithFocus('replace-current');
  }

  private open(mode: SmartOpenMode = 'keep'): Promise<IsolatedTodoView | null> {
    if (this.stopping || !this.checkWorkspace(true)) return Promise.resolve(null);
    if (this.openingWorkspace) return this.openingWorkspace;
    const operation = Promise.resolve().then(async () => {
      if (this.stopping) return null;
      const workspace = this.app.workspace;
      let leaf = workspace.getLeavesOfType(viewType)[0];
      if (!leaf) {
        if (mode === 'replace-all') {
          const leaves = mainWorkspaceLeaves(workspace);
          leaf = leaves[0] ?? workspace.getLeaf(false);
          await leaf.setViewState({ type: viewType, active: true });
          if (this.stopping || !(leaf.view instanceof IsolatedTodoView)) return null;
          for (const other of leaves.slice(1)) other.detach();
        } else {
          leaf = workspace.getLeaf(mode === 'keep' ? 'tab' : false);
          await leaf.setViewState({ type: viewType, active: true });
        }
      }
      if (this.stopping) return null;
      await workspace.revealLeaf(leaf);
      if (this.stopping || !(leaf.view instanceof IsolatedTodoView)) return null;
      workspace.setActiveLeaf(leaf, { focus: true });
      return leaf.view;
    });
    this.openingWorkspace = operation.finally(() => { this.openingWorkspace = null; });
    return this.openingWorkspace;
  }

  onunload(): void {
    if (this.stopping) return;
    this.stopping = true;
    this.updateExplorer();
    this.syncDialog?.close();
    this.observer?.close();
    clearTimeout(this.problemLater);
    this.taskEventDialog?.close();
    this.todoRecurrenceClock?.dispose();
    this.todoRecurrenceClock = null;
    const habitDrain = this.habits?.sealAndDrain();
    const writingDrain = this.writingStore?.close();
    const reminderDrain = this.reminderService?.stop();
    this.reminderService = null;
    setTodoReminderPanelContext(null);
    this.navigation.clear();
    this.workspaceLauncher = undefined;
    this.removeFocusContextHandler?.();
    this.removeFocusContextHandler = null;
    this.removeFocusTargetsProvider?.();
    this.removeFocusTargetsProvider = null;
    this.removeSmartFocusReferenceProvider?.();
    this.removeSmartFocusReferenceProvider = null;
    this.focusBindings = null;
    this.focusPort = null;
    const focusDrain = this.stopFocusRuntime();
    const flushes = [...this.flushers].map(flush => Promise.resolve().then(flush));
    if (this.startupTask) flushes.push(this.startupTask.catch(error => {
      // A failed open has no pending writes. A failed startup after opening
      // storage still participates in the shutdown barrier.
      if (this.runtime) throw error;
    }));
    if (this.checking) flushes.push(this.checking);
    if (this.joinTask) flushes.push(this.joinTask.catch(error => {
      // An abandoned handoff before storage opened is not a failed save.
      if (this.portable) throw error;
    }));
    if (reminderDrain) flushes.push(reminderDrain);
    if (writingDrain) flushes.push(writingDrain);
    if (habitDrain) flushes.push(habitDrain.then(() => undefined));
    flushes.push(focusDrain);
    this.backgroundShutdown = (async () => {
      const outcomes = await Promise.allSettled(flushes);
      outcomes.push(...await Promise.allSettled([this.stopFocusRuntime()]));
      // Flushers and the reminder service may enqueue final writes. Drain them
      // after the producers settle, then close even if a draft failed to save.
      outcomes.push(...await Promise.allSettled([this.presenter?.drain(), this.pluginDataQueue]));
      this.presenter?.dispose();
      outcomes.push(...await Promise.allSettled([this.portable?.close() ?? this.runtime?.close()]));
      outcomes.push(...await Promise.allSettled([this.configureTrace()]));
      const failures = outcomes.filter((outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected');
      if (failures.length) throw new AggregateError(failures.map((outcome): unknown => outcome.reason), 'V1 shutdown contains failed operations');
    })();
    recordBackgroundShutdown(this.hostApp?.vault.adapter ?? this.app.vault.adapter, this.backgroundShutdown);
    void this.backgroundShutdown.catch(error => console.error('[Todo isolation] unload retained unconfirmed UI drafts; not crash-durable', error));
  }
}
