import { t } from "../i18n/messages";
import { ScreenResumePrompt } from "./screen-resume";
import { resolveDesktopRuntime } from "../utils/desktop-runtime";
import type { FocusStartProbe } from "./start-latency-probe";
import { FocusCheckpointModal } from "../actions/focus-checkpoint";
import { FocusCheckpointWindow, type NativeCheckpointSettlement, type NativeCheckpointView } from "./desktop-checkpoint";
import { executionTotals, matchesFocusMainline } from "./execution";
import type { FocusMainlineIdentity } from "./statistics";
import { formatDate } from "../utils/date";
import { getIcon, Modal, Notice, type App } from "obsidian";
import { FocusRecoveryModal } from "../actions/focus-modal";
import { FocusTargetReachedModal } from "../actions/focus-checkpoint";
import { bringObsidianToFront } from "../actions/notifications";
import type { SmartHomepageSettings } from "../settings";
import type { InteractionTraceInput } from "../data/interaction-trace";
import { FocusController } from "./controller";
import { SmartFocusTracker } from "./smart-focus-tracker";
import { watchWindowsForeground } from "./windows-foreground";
import { smartFocusEnabled, normalizeSmartFocusOverride } from "./smart-focus-rules";
import { resolveTaskSmartFocus, resourceRuleDefaults } from "./smart-focus-catalog";
import { mountSmartFocusRuleEditor, smartFocusDefaults } from "../render/smart-focus-rule-editor";
import type { FocusTargetGroups } from "./launch-model";
import { destroyOrphanedFocusWindows, FocusDesktopFloat } from "./desktop-float";
import { bindFocusScreenPowerEvents } from "./screen-power";
import { dueStopwatchReminder, type StopwatchReminderKind } from "./time-trace";
import { DiaryFocusJournal, renderFocusJournalEntry } from "./journal";
import { automaticJournal, journalRule, noteWithReflection } from "./journal-rule";
import { DiaryPrompt } from "../notes/diary-prompt";
import type { RememberDiary } from "../notes/diary-write";
import { FocusStore } from "./store";
import { assertLegacyTodoWriteAllowed, legacyDailyTodoFenceEnabled } from "../data/daily-todo-fence";
import { FocusRewardStore, type FocusRewardLedgerEntry } from "./rewards";
import { CollectionEconomyStore, type CollectionBoxType, type CollectionPurchaseResult, type CollectionRewardSnapshot, type CollectionRewardWorkspace, type PhysicsDistrict } from "./collection-economy";
import { DEFAULT_FOCUS_PLAN, type FocusPlan, type FocusSource } from "./types";
import { loadProjects } from "../data/projects";
import { completedFocusRounds, focusSourcePresentation, focusVisualState } from "./presentation";
import type { FocusSession } from "./types";
import { buildFocusStatisticsSummary } from "./statistics";
import { focusRoundNumber } from "./time";
import type { FocusMetricSnapshot } from "./metric-preview";

export interface FocusCoordinatorHost {
  app: App;
  /** True only for the test-only host that must not read legacy project facts. */
  focusBridgeOnly?: boolean;
  settings(): SmartHomepageSettings;
  rememberDiary?: RememberDiary;
  saveSettings(): Promise<void>;
  addStatusBarItem(): HTMLElement;
  registerInterval(id: number): void;
  openGenericLauncher(preferredProjectId?: string): void;
  openLauncher(source?: FocusSource, subject?: string, inApp?: boolean, plan?: FocusPlan, targets?: FocusTargetGroups): void;
  resolveEndSourcePatch(): Promise<Partial<FocusSource>>;
  openContext(): void | Promise<void>;
  openSettings?(): void | Promise<void>;
  /** Current workspace project metadata; null means use the Focus fallback glyph. */
  projectIcon?(source: FocusSource): Promise<string | null>;
  trace(input: InteractionTraceInput): void;
  /** Optional internal gate. Omitted means disabled-by-default. */
  focusRewardsEnabled?(): boolean;
  onRewards?(): void;
  onHistory(): void;
  onTick?(): void;
  mainline?(): Promise<FocusMainlineIdentity | null>;
  projectMetricSnapshot?(source: FocusSource): Promise<FocusMetricSnapshot | null>;
  /** Project/Todo closure uses the existing Markdown owners. */
  settleFocus?(session: FocusSession, settlement: NativeCheckpointSettlement): Promise<void>;
}

/**
 * Plugin-lifetime owner for Focus runtime presentation and lifecycle wiring.
 * FocusController remains the domain truth; main.ts only supplies app-specific
 * navigation/settings callbacks and entry-point UI.
 */
export class FocusCoordinator {
  readonly controller: FocusController;
  private readonly store: FocusStore;
  private readonly smartTracker: SmartFocusTracker;
  private smartDisablePending = false;
  private readonly journal: DiaryFocusJournal;
  private readonly rewardStore: FocusRewardStore;
  private readonly economyStore: CollectionEconomyStore;
  private rewardQueue: Promise<unknown> = Promise.resolve();
  private desktopFloat: FocusDesktopFloat | null = null;
  private statusEl: HTMLElement | null = null;
  private unsubscribe: (() => void) | null = null;
  private heartbeatTimer = 0;
  private recoveryModalOpen = false;
  private disposed = false;
  private checkpointModal: FocusCheckpointModal | null = null;
  private readonly checkpointWindow = new FocusCheckpointWindow();
  private checkpointKey = "";
  private pendingCheckpointKey = "";
  private settling = false;
  private endInFlight = false;
  private globalCheckpointAvailable = true;
  private stopScreenPowerEvents: (() => void) | null = null;
  private screenPauseTask: Promise<void> | null = null;
  private screenPausedSession: string | null = null;
  private screenOff = false;
  private screenResumePromptOpen = false;
  private readonly resumePrompt = new ScreenResumePrompt();
  private resumeFallback?: Modal;
  private claimingStopwatchReminder = false;
  private nextHeartbeatDeadline = 0;
  private persistenceWarningVisible = false;
  private readonly preferenceWrites = new Set<Promise<void>>();
  private preferenceRevision = 0;
  private preferenceFailure?: Error;

  private savePreferences(): Promise<void> {
    const revision = ++this.preferenceRevision;
    const operation = Promise.resolve().then(() => this.host.saveSettings());
    this.preferenceWrites.add(operation);
    void operation.then(() => {
      this.preferenceWrites.delete(operation);
      if (revision === this.preferenceRevision) this.preferenceFailure = undefined;
    }, error => {
      this.preferenceWrites.delete(operation);
      if (revision === this.preferenceRevision) this.preferenceFailure = error instanceof Error ? error : new Error(String(error));
      console.error('[Smart WorkSpace] Focus preferences could not be saved', error);
    });
    return operation;
  }

  constructor(private readonly host: FocusCoordinatorHost) {
    this.store = new FocusStore(host.app.vault.adapter);
    this.rewardStore = new FocusRewardStore(host.app.vault.adapter);
    this.economyStore = new CollectionEconomyStore(host.app.vault.adapter);
    this.journal = new DiaryFocusJournal(host.app, host.settings());
    this.controller = new FocusController(this.store, this.journal, undefined, undefined, undefined, todo => {
      const settings=this.host.settings();
      return resolveTaskSmartFocus(settings.smartFocusCatalog, todo, smartFocusDefaults(settings), settings.smartFocusEnabled);
    });
    this.smartTracker = new SmartFocusTracker({
      observe: (target, observation, graceMs) => this.controller.observeSmartFocus(target.sessionId, target.phaseStartedAt, observation, graceMs),
      error: error => console.error("[Smart WorkSpace] Smart Focus observation failed", error)
    }, callback=>watchWindowsForeground(callback,undefined,handle=>this.desktopFloat?.ownsForegroundHandle(handle)??false));
  }

  private syncSmartTracking(): void {
    const active = this.controller.active;
    const phase = active?.phase;
    const settings = this.host.settings();
    const target = !this.disposed && active && !active.recoveryRequired && phase?.kind === "focus"
      ? { sessionId: active.session.id, phaseStartedAt: phase.startedAt } : null;
    const snapshot = active?.smartFocus?.resolved;
    const todo = active?.smartFocus?.todo;
    const v2 = !!todo?.strategy;
    const base = snapshot?.rules ?? (v2 ? resourceRuleDefaults([]) : {...smartFocusDefaults(settings),todoRules:todo?.rules});
    const enabled = smartFocusEnabled(v2 ? snapshot?.enabled ?? true : settings.smartFocusEnabled === true, v2 ? undefined : todo, active?.smartFocus?.session);
    this.smartTracker.sync(target, {
      ...base,
      enabled,
      sessionRules: active?.smartFocus?.session?.rules,
      graceMs: settings.smartFocusGraceMs,
      browserKey: settings.smartFocusBrowserKey
    });
    if (target && !enabled && phase?.smart && !this.smartDisablePending) {
      this.smartDisablePending = true;
      void this.controller.stopSmartFocus(target.sessionId, target.phaseStartedAt)
        .catch(error => console.error("[Smart WorkSpace] Smart Focus disable failed", error))
        .finally(() => {
          this.smartDisablePending = false;
          // A rapid off/on toggle may have queued a new observation before the
          // previous disable persisted. Re-arm from a fresh foreground sample.
          const current = this.controller.active;
          const strategy = current?.smartFocus?.todo?.strategy;
          if (!this.disposed && smartFocusEnabled(strategy ? current?.smartFocus?.resolved?.enabled ?? true : this.host.settings().smartFocusEnabled === true, strategy?undefined:current?.smartFocus?.todo, current?.smartFocus?.session)) {
            this.smartTracker.dispose();
            this.syncSmartTracking();
          }
        });
    }
  }

  /** Recent committed Focus sources. History ownership remains in FocusCoordinator. */
  async recentArchivedSources(): Promise<Array<Pick<FocusSession, "source" | "endedAt" | "status">>> {
    return (await this.store.history()).filter(session => session.status === "completed" && session.endedAt !== null)
      .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
      .slice(0, 24).map(({ source, endedAt, status }) => ({ source, endedAt, status }));
  }

  private checkpointTypography(): Pick<NativeCheckpointView, "fontBody" | "fontNumeric"> {
    const settings = this.host.settings();
    return { fontBody: settings.focusFontCjk, fontNumeric: settings.focusFontNumeric };
  }

  private createDesktopFloat(): void {
    this.desktopFloat = new FocusDesktopFloat(this.controller, {
      preferences: () => {
        const settings = this.host.settings();
        return {
          enabled: settings.focusFloatEnabled,
          topmost: settings.focusFloatTopmost,
          rememberPosition: settings.focusFloatRememberPosition,
          position: settings.focusFloatPosition,
          density: settings.focusFloatDensity,
          defaultDensity: settings.focusFloatDefaultDensity,
          lastMiniDensity: settings.focusFloatLastMiniDensity,
          stopwatchReferenceMinutes: settings.focusStopwatchReferenceMinutes,
          dockSide: settings.focusFloatDockSide,
          glyph: settings.focusDisplayGlyph,
          iconMode: settings.focusIconMode,
          iconImage: settings.focusIconImage,
          launchAccent: settings.accentColor,
          fontBody: settings.focusFontCjk,
          fontNumeric: settings.focusFontNumeric,
          orbSize: settings.focusOrbSize,
          focusCompactWidth: settings.focusCompactWidth,
          focusSidebarHeight: settings.focusSidebarHeight,
          orbFollowTheme: settings.focusOrbFollowTheme,
          orbAppearance: settings.focusOrbAppearance
        };
      },
      plan: () => this.plan(),
      journalMode: () => this.host.settings().focusJournalMode,
      pinIcon: () => getIcon("pin")?.outerHTML ?? "",
      stateIcon: (icon) => getIcon(icon)?.outerHTML ?? "",
      smartTrackingPresentation:()=>this.smartTrackingPresentation(),
      projectIcon: async (source) => {
        if (this.host.projectIcon) return this.host.projectIcon(source);
        // V1 owns project facts in the test host; never read the legacy project store.
        if (this.host.focusBridgeOnly || !source.projectId) return null;
        const project = (await loadProjects(this.host.app, this.host.settings()))
          .find(item => item.stableId === source.projectId);
        if (project?.cover.kind !== "preset") return null;
        const iconName = project.cover.icon?.trim();
        // Obsidian-created SVG, not project-provided markup.
        return iconName ? getIcon(iconName)?.outerHTML ?? null : null;
      },
      openSettings: () => this.host.openSettings?.(),
      editSmartFocus: () => this.openSmartFocusSessionSettings(),
      checkpoint: () => { this.reopenPendingCheckpoint(); },
      recover: () => { this.openRecovery(); },
      globalCheckpointAvailable: () => this.globalCheckpointAvailable,
      projectMetricSnapshot: (source) => this.host.projectMetricSnapshot?.(source) ?? Promise.resolve(null),
      savePosition: (position) => {
        this.host.settings().focusFloatPosition = position;
        void this.savePreferences();
      },
      savePresentation: (presentation) => {
        const settings = this.host.settings();
        settings.focusFloatDensity = presentation.density;
        settings.focusFloatLastMiniDensity = presentation.lastMiniDensity;
        settings.focusFloatDockSide = presentation.dockSide;
        void this.savePreferences();
      },
      fallback: (draft, targets) => {
        bringObsidianToFront();
        new Notice(t('focus.windowUnavailable'));
        this.host.openLauncher(draft.source, draft.subject, true, draft.plan, targets ?? undefined);
      },
      started: async (plan) => {
        const active = this.controller.active;
        this.host.trace({ event: "focus-start", surface: "focus", category: "execution", action: plan.mode, target: active?.session.source.kind ?? "free", result: "success" });
        this.rememberPlanSafely(plan);
      },
      reminderAction: (sessionId, kind, action) => this.onStopwatchReminderAction(sessionId, kind, action),
      end: (note) => this.end(note),
      context: () => { void this.host.openContext(); }
    });
  }



  async initialize(): Promise<void> {
    if (this.disposed) throw new Error("Focus coordinator disposed");
    destroyOrphanedFocusWindows();
    // Start native renderer work before Focus-store I/O. The hidden Focus surface
    // warms concurrently with store preparation, journal migration, and restore.
    this.createDesktopFloat();
    void this.desktopFloat?.prepare();
    await this.store.prepare();
    // Existing notes stay untouched. Only an approved, unfinished projection is recoverable.
    if (this.disposed) return;
    // The vault adapter may already see an existing note before the workspace
    // can return its TFile. Defer the single recovery scan until both agree.
    const workspace = this.host.app.workspace;
    await this.controller.initialize({ deferJournal: true });
    if (this.disposed) return;
    if (workspace.layoutReady) await this.restoreJournal();
    else workspace.onLayoutReady(() => { if (!this.disposed) void this.restoreJournal(); });
    if (this.disposed) return;
    this.queueRewardSync();


    this.statusEl = this.host.addStatusBarItem();
    this.stopScreenPowerEvents = bindFocusScreenPowerEvents(
      () => this.onScreenOff(),
      () => { void this.onScreenOn(); }
    );
    this.statusEl.addClass("sws-focus-status");
    this.statusEl.addEventListener("click", () => this.host.openGenericLauncher());
    this.unsubscribe = this.controller.subscribe((event) => {
      this.syncSmartTracking();
      this.renderStatus();
      const uiStarted = performance.now();
      try { this.host.onTick?.(); } catch (error) { console.error("[Smart WorkSpace] Today Focus projection failed", error); }
      finally { this.controller.recordPerformance("ui-update", performance.now() - uiStarted); }
      const active = this.controller.active;
      if (event === "persistence-pending" && !this.persistenceWarningVisible) {
        this.persistenceWarningVisible = true;
        new Notice(t('focus.savePending'));
      } else if (event === "persistence-saved" && this.persistenceWarningVisible) {
        this.persistenceWarningVisible = false;
        new Notice(t('focus.saveRestored'));
      }
      if (event === "tick") {
        if (active?.session.plan.mode === "classic" && active.phase?.kind === "focus" && active.phase.notified)
          void this.checkpointWindow.refreshTargetOvertime(active.session.id, this.controller.clock);
        if (active?.session.plan.mode === "stopwatch" && !this.claimingStopwatchReminder) void this.checkStopwatchReminder();
        return;
      }
      if (active?.session.plan.mode === "classic" && active.phase?.kind === "focus" && active.phase.notified) {
        void this.checkpointWindow.refreshTargetOvertime(active.session.id, this.controller.clock);
      }
      if ((!this.controller.active && !this.settling && !this.checkpointModal?.isFinal) || this.controller.active?.recoveryRequired) this.checkpointModal?.close();
      else if (this.controller.active) {
        if (this.checkpointModal?.isFinal) this.checkpointModal.close();
        else this.checkpointModal?.syncPhase(this.controller.active.phase?.kind ?? null);
      }
      if (!this.claimingStopwatchReminder) void this.checkStopwatchReminder();
      if (event === "round-complete") void this.openCheckpoint();
      if (event === "history") {
        this.host.onHistory();
        this.queueRewardSync();
      }
      if (event === "focus-target") void this.openTargetReached();
      if (event === "break-target") {
        const round = focusRoundNumber(this.controller.active);
        const visibleAttention = Boolean(this.checkpointModal) || (this.desktopFloat?.notifyBreakComplete() ?? false);
        if (!visibleAttention) new Notice(round ? t('focus.breakRound', { round }) : t('focus.breakEnd'));
      }
      if (event === "recovery") this.openRecovery();
    });
    // Controller initialization may have retained an archive/clear retry before
    // this subscription existed. Surface that durable pending state immediately.
    if (this.controller.persistencePending && !this.persistenceWarningVisible) {
      this.persistenceWarningVisible = true;
      new Notice(t('focus.savePending'));
    }
    if (this.controller.lifecycle === "recovering") this.openRecovery();
    this.syncSmartTracking();
    this.renderStatus();
    this.nextHeartbeatDeadline = performance.now() + 1000;
    this.heartbeatTimer = window.setInterval(() => {
      const now = performance.now();
      const expected = this.nextHeartbeatDeadline;
      this.nextHeartbeatDeadline = now + 1000;
      void this.controller.heartbeat(expected).catch(error => console.error("[Smart WorkSpace] Focus heartbeat failed", error));
    }, 1000);
    this.host.registerInterval(this.heartbeatTimer);
  }

  plan(): FocusPlan {
    const settings = this.host.settings();
    const mode = settings.focusDefaultMode === "last" ? "classic" : settings.focusDefaultMode;
    return {
      ...DEFAULT_FOCUS_PLAN,
      mode,
      classicMinutes: settings.focusClassicMinutes,
      focusMinutes: settings.focusPomodoroMinutes,
      shortBreakMinutes: settings.focusShortBreakMinutes,
      longBreakMinutes: settings.focusLongBreakMinutes,
      longBreakEvery: settings.focusLongBreakEvery,
      autoStartBreak: settings.focusAutoStartBreak,
      autoStartNextFocus: settings.focusAutoStartNext
    };
  }

  private async checkStopwatchReminder(): Promise<void> {
    if (this.disposed || this.claimingStopwatchReminder) return;
    const active = this.controller.active;
    if (!active || active.recoveryRequired || active.session.plan.mode !== "stopwatch" || active.phase?.kind !== "focus" || active.phase.pausedAt !== null) return;
    const settings = this.host.settings();
    const stand = Math.max(0, Math.min(360, Number(settings.focusStopwatchStandMinutes) || 0));
    const rest = Math.max(0, Math.min(360, Number(settings.focusStopwatchRestMinutes) || 0));
    if (!dueStopwatchReminder(this.controller.seconds, active.stopwatchReminders, stand, rest)) return;
    this.claimingStopwatchReminder = true;
    try {
      const event = await this.controller.claimStopwatchReminder(stand, rest);
      if (!event || this.disposed) return;
      const shown = await this.desktopFloat?.offerStopwatchReminder(event.sessionId, event.kind);
      if (!shown) new Notice(t(event.kind === 'stand' ? 'focus.standDescription' : 'focus.restDescription'), 9000);
    } catch (error) {
      console.warn("[Smart WorkSpace] Stopwatch reminder unavailable", error);
    } finally { this.claimingStopwatchReminder = false; }
  }

  private async onStopwatchReminderAction(sessionId: string, kind: StopwatchReminderKind, action: "done" | "snooze" | "break"): Promise<void> {
    if (this.disposed || this.controller.active?.session.id !== sessionId) return;
    if (action === "snooze") await this.controller.snoozeStopwatchReminder(sessionId, kind);
    else if (action === "break" && kind === "rest" && this.controller.active?.phase?.kind === "focus") await this.controller.nextPhase();
    // Dismissing without snooze retains the next configured effective-time threshold.
  }

  private onScreenOff(): void {
    this.screenOff = true;
    if (this.disposed || this.screenPauseTask) return;
    this.screenPauseTask = this.controller.pauseForScreenOff()
      .then((sessionId) => { if (sessionId) this.screenPausedSession = sessionId; })
      .catch((error) => console.error("[Smart WorkSpace] Screen-off Focus pause failed", error))
      .finally(() => { this.screenPauseTask = null; });
  }

  private async onScreenOn(): Promise<void> {
    this.screenOff = false;
    if (this.disposed || this.screenResumePromptOpen) return;
    await this.screenPauseTask;
    const sessionId = this.screenPausedSession;
    if (this.disposed || this.screenOff || this.screenResumePromptOpen || !sessionId) return;
    if (this.controller.active?.session.id !== sessionId || this.controller.lifecycle !== "paused") {
      this.screenPausedSession = null;
      return;
    }
    this.screenResumePromptOpen = true;
    try {
      const resume = await this.askScreenResume();
      if (this.disposed) return;
      if (!this.screenOff) {
        if (resume) await this.controller.resumeAfterScreenOn(sessionId);
        this.screenPausedSession = null;
      }
    } catch (error) {
      console.error("[Smart WorkSpace] Screen-on Focus prompt failed", error);
    } finally { this.screenResumePromptOpen = false; }
  }

  private async askScreenResume(): Promise<boolean> {
    try {
      const runtime = resolveDesktopRuntime();
      if (runtime?.BrowserWindow) return await this.resumePrompt.ask(runtime, activeDocument.body.classList.contains('theme-dark'));
    } catch (error) {
      console.warn('[Smart WorkSpace] Desktop resume prompt unavailable', error);
    }
    if (this.disposed || this.screenOff) return false;
    bringObsidianToFront();
    return new Promise<boolean>((resolve) => {
      const modal = new Modal(this.host.app);
      this.resumeFallback = modal;
      modal.modalEl.addClass('sws-modal-surface', 'sws-focus-prompt');
      modal.setTitle(t('focus.resumeTitle'));
      modal.contentEl.createEl("p", { cls: 'sws-focus-prompt-description', text: t('focus.resumeHint') });
      const actions = modal.contentEl.createDiv({ cls: "modal-button-container" });
      let settled = false;
      const choose = (continueFocus: boolean) => {
        if (settled) return;
        settled = true;
        modal.close();
        resolve(continueFocus);
      };
      actions.createEl("button", { text: t('focus.stayPaused') }).addEventListener("click", () => choose(false));
      const resume = actions.createEl("button", { text: t('focus.roundContinue') });
      resume.addClass("mod-cta");
      resume.addEventListener("click", () => choose(true));
      modal.onClose = () => {
        this.resumeFallback = undefined;
        if (!settled) { settled = true; resolve(false); }
      };
      modal.open();
    });
  }

  /** Narrow read/subscribe surface for workspace adapters; the controller remains the sole runtime owner. */
  subscribe(listener: (event: import("./controller").FocusEvent) => void): () => void {
    return this.controller.subscribe(listener);
  }
  history(includeDiscarded = false): Promise<FocusSession[]> {
    return this.store.history(includeDiscarded);
  }

  async start(subject: string, source: FocusSource, plan: FocusPlan, probe?: FocusStartProbe): Promise<boolean> {
    if (source.kind === 'todo' && source.owner !== "workspace-v1") assertLegacyTodoWriteAllowed(this.host.app.vault.adapter);
    if (this.checkpointModal?.isFinal) this.checkpointModal.close();
    this.checkpointWindow.clear();
    const started = await this.controller.start(subject, source, plan, this.host.settings().focusJournalMode, probe);
    if (started) {
      this.host.trace({ event: "focus-start", surface: "focus", category: "execution", action: plan.mode, target: source.kind, result: "success" });
      this.rememberPlanSafely(plan);
    }
    return started;
  }

  async rememberPlan(plan: FocusPlan): Promise<void> {
    const settings = this.host.settings();
    settings.focusDefaultMode = plan.mode;
    settings.focusClassicMinutes = plan.classicMinutes;
    settings.focusPomodoroMinutes = plan.focusMinutes;
    settings.focusShortBreakMinutes = plan.shortBreakMinutes;
    settings.focusLongBreakMinutes = plan.longBreakMinutes;
    settings.focusLongBreakEvery = plan.longBreakEvery;
    settings.focusAutoStartBreak = plan.autoStartBreak;
    settings.focusAutoStartNext = plan.autoStartNextFocus;
    await this.savePreferences();
  }

  private rememberPlanSafely(plan: FocusPlan): void {
    // Plan persistence updates the in-memory settings synchronously; its disk
    // write must not delay the first visible Focus frame after a durable start.
    void this.rememberPlan(plan).catch(error => {
      console.error("[Smart WorkSpace] Focus plan preference save failed", error);
      new Notice(t('focus.preferenceFailed'), 5000);
    });
  }

  async end(note = ""): Promise<void> {
    if (this.endInFlight || !this.controller.active) return;
    this.endInFlight = true;
    this.settling = true;
    try {
      const source = this.controller.active?.session.source;
      if (!source) return;
      const sourcePatch = source.owner === "workspace-v1" ? {} : await this.host.resolveEndSourcePatch();
      const session = await this.controller.end(true, note, sourcePatch);
      // A concurrent/duplicate stop must not clear a settlement opened by the
      // first caller. Only the call that actually ended a session owns cleanup.
      if (!session) return;
      if (session.status === "completed") await this.showSettlement(session);
      else { this.checkpointModal?.close(); this.checkpointWindow.clear(); }
      this.pendingCheckpointKey = "";
      this.host.trace({ event: "focus-finish", surface: "focus", category: "execution", action: session.plan.mode, target: session.source.kind, result: "success" });
    } finally { this.settling = false; this.endInFlight = false; }
  }

  /**
   * Classic target reached is a decision point, not a completion. Prefer the
   * same lightweight native detached surface as round/final settlement while
   * the controller keeps counting in the background.
   */
  private async openTargetReached(): Promise<void> {
    const active = this.controller.active;
    if (!active || active.recoveryRequired || active.session.plan.mode !== "classic" || active.phase?.kind !== "focus") return;
    const view: NativeCheckpointView = {
      key: `target:${active.session.id}`,
      kind: "target",
      round: 0,
      subject: active.session.subject,
      context: focusSourcePresentation(active.session.source).label,
      source: active.session.source,
      seconds: active.session.plan.classicMinutes * 60,
      today: 0,
      week: 0,
      mainline: null,
      breakMinutes: 0,
      autoBreak: false,
      overtime: this.controller.clock
      ,...this.checkpointTypography()
    };
    const sessionId = active.session.id;
    const action = async (choice: "break" | "continue" | "end") => {
      if (this.controller.active?.session.id !== sessionId) { this.checkpointWindow.clear(); return; }
      if (choice === "continue") {
        this.checkpointWindow.clear();
        this.desktopFloat?.acknowledgeTarget();
        await this.desktopFloat?.show();
        return;
      }
      if (choice === "end") {
        this.checkpointWindow.clear();
        await this.end();
      }
    };
    if (await this.checkpointWindow.open(view, action)) {
      this.globalCheckpointAvailable = true;
      void this.desktopFloat?.refreshPresentation();
      return;
    }
    this.globalCheckpointAvailable = false;
    const shown = await this.desktopFloat?.show();
    if (shown) return;
    bringObsidianToFront();
    new FocusTargetReachedModal(
      this.host.app,
      active.session.subject,
      focusSourcePresentation(active.session.source).label,
      this.controller.clock,
      () => this.desktopFloat?.acknowledgeTarget(),
      () => { void this.end(); }
    ).open();
  }

  private todoSettlementView(source: FocusSource): Pick<NativeCheckpointView, 'todoCanComplete' | 'nextStepSessionOnly'> {
    const fenced = legacyDailyTodoFenceEnabled(this.host.app.vault.adapter);
    const workspaceOwned = source.owner === "workspace-v1";
    return { todoCanComplete: !workspaceOwned && !fenced && source.kind === 'todo' && Boolean(source.todoId), nextStepSessionOnly: workspaceOwned || fenced };
  }

  private async showSettlement(session: FocusSession): Promise<void> {
    const settings = this.host.settings();
    const rule = journalRule(settings);
    const prompt = this.host.rememberDiary && rule.when !== 'never' ? new DiaryPrompt(
      this.host.app, () => this.host.settings(), 'focus', new Date(session.startedAt),
      reflection => renderFocusJournalEntry({ ...session, note: noteWithReflection(session.note, reflection) },
        undefined, journalRule(this.host.settings())),
      this.host.rememberDiary) : undefined;
    const diary = await prompt?.offer(automaticJournal(session, rule));
    if (this.disposed) return;
    const view = {
      diary,
      key: `ended:${session.id}`,
      kind: "ended" as const, round: completedFocusRounds(session), subject: session.subject,
      context: "", source: session.source,
      seconds: session.effectiveFocusSeconds, today: 0, week: 0, mainline: null,
      breakMinutes: 0, autoBreak: false, loading: true, journalPending: !session.journal.endLogged,
      ...this.checkpointTypography()
    };
    const existing = this.checkpointModal;
    const settle = async (settlement: NativeCheckpointSettlement) => {
      const saved = await this.controller.appendReflection(session, settlement.done);
      if (!saved) throw new Error(t('diary.ineligible'));
      if (settlement.diaryToken && prompt && !saved.journal.written) {
        const request = saved.journal.request ?? await prompt.confirm(settlement.diaryToken, settlement.done);
        try { await this.controller.requestJournal(saved, request); }
        catch {
          this.showJournalRetry();
          throw new Error(t('diary.pending'));
        }
      }
      if (session.source.owner !== "workspace-v1" && (settlement.nextStep.trim() || settlement.completeTodo))
        await this.host.settleFocus?.(saved, settlement);
      if (this.checkpointWindow.hasPending()) {
        this.checkpointWindow.clear();
        return;
      }
    };
    if (await this.checkpointWindow.open(view, async (_action, _note, settlement) => {
      if (settlement) await settle(settlement);
    }, prompt)) {
      const surface = this.checkpointWindow;
      try {
        const history = await this.store.history();
        if (this.disposed || !surface.hasPending()) return;
        const saved = history.find(item => item.id === session.id) ?? session;
        const summary = buildFocusStatisticsSummary(history, formatDate(new Date()));
        await surface.update({ ...view, loading: false, totalsUnavailable: false, journalPending: !saved.journal.endLogged, today: summary.today.effectiveSeconds, week: summary.week.effectiveSeconds, todayRounds: summary.today.pomodoroRounds });
      } catch {
        if (!this.disposed && surface.hasPending()) {
          await surface.update({ ...view, loading: false, totalsUnavailable: true }).catch(() => {});
        }
      }
      return;
    }
    if (existing) existing.setFinal(view, settle, prompt);
    else {
      const modal = new FocusCheckpointModal(this.host.app, view, async () => {}, () => { if (this.checkpointModal === modal) this.checkpointModal = null; }, settle, prompt);
      this.checkpointModal = modal;
      bringObsidianToFront();
      modal.open();
    }
    const surface = this.checkpointModal;
    try {
      const history = await this.store.history();
      if (this.disposed || this.checkpointModal !== surface) return;
      const summary = buildFocusStatisticsSummary(history, formatDate(new Date()));
      surface?.updateTotals(summary.today.effectiveSeconds, summary.week.effectiveSeconds, null, summary.today.pomodoroRounds);
    } catch { surface?.totalsUnavailable(); }
  }

  private async restoreJournal(): Promise<void> {
    try {
      await this.controller.retryJournal();
      if (this.disposed) return;
      const { uncertain, pending } = this.controller.journalStatus;
      if (uncertain) new Notice(t('diary.uncertain', { count: uncertain }), 9000);
      if (pending) this.showJournalRetry();
    } catch {
      if (!this.disposed) this.showJournalRetry();
    }
  }

  private showJournalRetry(): void {
    const fragment = createFragment();
    fragment.append(t('diary.pending') + ' ');
    const retry = fragment.createEl('button', { text: t('notes.retry') });
    const notice = new Notice(fragment, 12000);
    retry.onclick = async () => {
      retry.disabled = true;
      try {
        await this.controller.retryJournal();
        new Notice(t(this.controller.journalStatus.pending ? 'diary.pending' : 'diary.synced'));
      } catch { new Notice(t('diary.pending')); }
      finally { notice.hide(); }
    };
  }

  async setRewardsEnabled(enabled: boolean): Promise<void> {
    if (!enabled) return;
    await this.serializeReward(async () => { await this.syncRewardsFromHistory(); });
  }

  async rewardSnapshot(): Promise<CollectionRewardSnapshot | null> {
    if (this.host.focusRewardsEnabled?.() !== true) return null;
    return this.serializeReward(async () => this.economyStore.snapshot(await this.rewardStore.summary()));
  }

  async rewardWorkspace(): Promise<CollectionRewardWorkspace | null> {
    if (this.host.focusRewardsEnabled?.() !== true) return null;
    return this.serializeReward(async () => this.economyStore.workspace(await this.rewardStore.summary()));
  }

  async purchaseRewardBox(type: CollectionBoxType, district?: PhysicsDistrict, requestId: string = crypto.randomUUID()): Promise<CollectionPurchaseResult | null> {
    if (this.host.focusRewardsEnabled?.() !== true) return null;
    const startedAt = performance.now();
    return this.serializeReward(async () => {
      const result = await this.economyStore.purchaseBox(await this.rewardStore.summary(), { requestId, type, district });
      if (result.status !== "duplicate") {
        this.host.trace({
          event: "collection-box-purchase",
          surface: "focus-reward",
          category: "execution",
          action: type,
          target: district ?? "all",
          result: result.status === "success" ? "success" : "blocked",
          durationMs: performance.now() - startedAt
        });
      }
      if (result.status === "success") this.host.onRewards?.();
      return result;
    });
  }

  async showDesktop(source: FocusSource = { kind: "free" }, subject = "", targets?: FocusTargetGroups, force = false): Promise<boolean> {
    return await this.desktopFloat?.show(source, subject, targets, force) ?? false;
  }

  async updateLaunchTargets(targets: FocusTargetGroups, preferredProjectId?: string): Promise<void> {
    await this.desktopFloat?.updateLaunchTargets(targets, preferredProjectId);
  }

  openGlobalLauncher(preferredProjectId?: string): void {
    this.host.openGenericLauncher(preferredProjectId);
  }

  async showWorkspaceSurface(): Promise<void> {
    const shown = await this.desktopFloat?.show() ?? false;
    if (!shown) this.host.openLauncher();
  }

  refreshPresentation(): void {
    this.syncSmartTracking();
    void this.desktopFloat?.refreshPresentation();
  }

  get browserStatus() { return this.smartTracker.browserStatus; }
  private smartTrackingPresentation(){
    const a=this.smartTracker.currentAssessment;
    const resource=a.kind&&a.match?this.host.settings().smartFocusCatalog.resources.find(r=>r.kind===a.kind&&r.identities.includes(a.match!.value)):undefined;
    return {
      initializing: this.smartTracker.initializing,
      blockedLabel: a.observation === "disallowed" && a.identity
        ? t(a.match?.source === "default" ? "focus.interruptedNotAllowed" : "focus.interruptedBlocked",
          { resource: resource?.name ?? a.identity })
        : undefined,
    };
  }

  /** The user selects the exact target; never infer it from the timer window,
   * which may itself have become the foreground app when its menu opened. */
  openSmartFocusSessionSettings(): void {
    const active = this.controller.active;
    if (!active || active.recoveryRequired || active.session.endedAt !== null) return;
    const sessionId = active.session.id;
    bringObsidianToFront();
    const modal = new Modal(this.host.app);
    modal.setTitle(t('focus.sessionRules'));
    modal.contentEl.createEl("p",{text:t('focus.sessionOverrideHint')});
    const editor = mountSmartFocusRuleEditor(modal.contentEl,{
      scope:"session",
      readCatalog:()=>this.host.settings().smartFocusCatalog,
      readDefaults:()=>{
        const state = this.controller.active?.smartFocus, todo = state?.todo;
        if (todo?.strategy) return {enabled:state?.resolved?.enabled??true,rules:state?.resolved?.rules??resourceRuleDefaults([])};
        return {enabled:this.host.settings().smartFocusEnabled,rules:{...smartFocusDefaults(this.host.settings()),todoRules:todo?.rules},todo};
      },
      save:async value=>{
        if (!await this.controller.setSmartFocusSessionOverride(sessionId,value)) throw Error(t('focus.sessionChanged'));
      }
    });
    editor.update(normalizeSmartFocusOverride(active.smartFocus?.session));
    const unsubscribe=this.controller.subscribe(()=>{
      const state=this.controller.active;
      if (!state || state.session.id!==sessionId || state.session.endedAt!==null) modal.close();
      else editor.update(state.smartFocus?.session);
    });
    modal.onClose=()=>{unsubscribe();editor.dispose();modal.contentEl.empty()};
    modal.open();
  }

  openRecovery(): void {
    if (this.controller.lifecycle !== "recovering" || this.recoveryModalOpen) return;
    this.recoveryModalOpen = true;
    bringObsidianToFront();
    new FocusRecoveryModal(this.host.app, async (choice) => {
      await this.controller.recover(choice);
      const checkpoint = this.reopenPendingCheckpoint();
      if (choice === "discard") this.host.trace({ event: "focus-cancel", surface: "focus", category: "execution", action: "recovery-discard", result: "cancel" });
      if (!checkpoint && choice !== "discard" && choice !== "end-at-heartbeat") await this.desktopFloat?.show();
      if (!checkpoint) new Notice(t(choice === 'discard' ? 'focus.discarded' : 'focus.recovered'));
    }, () => { this.recoveryModalOpen = false; }).open();
  }

  async drain(): Promise<void> {
    await this.screenPauseTask;
    await this.controller.drain();
    await Promise.allSettled([...this.preferenceWrites]);
    if (this.preferenceFailure !== undefined) throw this.preferenceFailure;
    await this.rewardQueue;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.smartTracker.dispose();
    this.resumePrompt.close();
    this.resumeFallback?.close();
    this.stopScreenPowerEvents?.();
    this.stopScreenPowerEvents = null;
    this.screenPausedSession = null;
    if (this.heartbeatTimer) window.clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = 0;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.checkpointModal?.close();
    this.checkpointWindow.dispose();
    this.desktopFloat?.dispose();
    this.desktopFloat = null;
    this.statusEl = null;
  }

  reopenPendingCheckpoint(): boolean {
    const active = this.controller.active;
    if (!active || active.recoveryRequired || active.session.plan.mode !== "pomodoro" || active.phase?.kind === "focus") return false;
    const last = active.session.segments.filter(s => s.kind === "focus").at(-1);
    if (!last || (active.phase && this.pendingCheckpointKey !== `${active.session.id}:${last.endedAt}`)) return false;
    if (!active.phase && active.session.segments.at(-1)?.kind !== "focus" && !this.pendingCheckpointKey) return false;
    if (this.checkpointWindow.hasPending()) { void this.checkpointWindow.reveal(); return true; }
    if (!this.checkpointModal) { this.checkpointKey = ""; void this.openCheckpoint(); }
    return true;
  }

  private async openCheckpoint(): Promise<void> {
    const active = this.controller.active;
    if (!active || active.session.plan.mode !== "pomodoro") return;
    const rounds = active.session.segments.filter(segment => segment.kind === "focus");
    const segment = rounds.at(-1);
    if (!segment) return;
    const key = `${active.session.id}:${segment.endedAt}`;
    if (key === this.checkpointKey) return;
    this.checkpointKey = key;
    this.pendingCheckpointKey = key;
    let opened = false;
    let surface: FocusCheckpointModal | null = null;
    try {
      if (this.disposed) return;
      const view = {
        key,
        kind: "round",
        round: rounds.length, subject: active.session.subject,
        context: focusSourcePresentation(active.session.source).label, source: active.session.source,
        seconds: segment.actualSeconds, today: 0, week: 0, mainline: null, loading: true,
        breakMinutes: rounds.length % active.session.plan.longBreakEvery === 0 ? active.session.plan.longBreakMinutes : active.session.plan.shortBreakMinutes,
        autoBreak: Boolean(active.phase),
        ...this.checkpointTypography()
      } satisfies NativeCheckpointView;
      const action = async (choice: "break" | "continue" | "end", note: string) => {
        this.settling = choice === "end";
        try {
          const patch = choice === "end" && active.session.source.owner !== "workspace-v1" ? await this.host.resolveEndSourcePatch() : {};
          const applied = await this.controller.checkpoint(active.session.id, segment.endedAt, choice, note, patch);
          if (!applied) throw new Error(t('focus.roundChanged'));
          this.pendingCheckpointKey = "";
          if (choice === "end") {
            const session = await this.store.readSession(active.session);
            if (session?.status === 'completed') await this.showSettlement(session);
            else { this.checkpointWindow.clear(); this.checkpointModal?.close(); }
            this.host.trace({ event: "focus-finish", surface: "focus", category: "execution", action: active.session.plan.mode, target: active.session.source.kind, result: "success" });
          } else {
            this.checkpointWindow.clear();
            this.checkpointModal?.close();
            await this.desktopFloat?.show();
          }
        } finally { this.settling = false; }
      };
      if (await this.checkpointWindow.open(view, action)) {
        opened = true;
        await this.checkpointWindow.update({ ...view, ...this.todoSettlementView(active.session.source) });
        this.globalCheckpointAvailable = true;
        void this.desktopFloat?.refreshPresentation();
        const [history, mainline] = await Promise.all([this.store.history(), this.host.mainline?.().catch(() => null) ?? null]);
        if (this.disposed || !this.checkpointWindow.hasPending()) return;
        const totals = executionTotals(history, active, formatDate(new Date(segment.endedAt)), mainline, segment.endedAt);
        await this.checkpointWindow.update({ ...view, today: totals.today.effectiveSeconds, week: totals.week.effectiveSeconds, mainline: matchesFocusMainline(active.session, mainline) ? totals.mainline.effectiveSeconds : null, todayRounds: totals.today.pomodoroRounds, ...this.todoSettlementView(active.session.source), loading: false });
        return;
      }
      this.globalCheckpointAvailable = false;
      this.checkpointModal?.close();
      bringObsidianToFront();
      const modal = new FocusCheckpointModal(this.host.app, view, action,
        () => { if (this.checkpointModal === modal) this.checkpointModal = null; });
      this.checkpointModal = modal;
      surface = modal;
      modal.open();
      opened = true;
      this.globalCheckpointAvailable = true;
      void this.desktopFloat?.refreshPresentation();
      const [history, mainline] = await Promise.all([this.store.history(), this.host.mainline?.().catch(() => null) ?? null]);
      if (this.disposed || this.checkpointModal !== modal || modal.isFinal) return;
      const totals = executionTotals(history, active, formatDate(new Date(segment.endedAt)), mainline, segment.endedAt);
      modal.updateTotals(totals.today.effectiveSeconds, totals.week.effectiveSeconds, matchesFocusMainline(active.session, mainline) ? totals.mainline.effectiveSeconds : null, totals.today.pomodoroRounds);
    } catch (error) {
      this.checkpointKey = "";
      console.error("[Smart WorkSpace] Focus checkpoint failed", error);
      if (opened) {
        if (this.checkpointModal === surface) surface?.totalsUnavailable();
      }
      else {
        this.checkpointModal?.close();
        this.checkpointModal = null;
        this.globalCheckpointAvailable = false;
        const shown = await this.desktopFloat?.show();
        if (!shown) new Notice(t('focus.openSavedRound'));
      }
    }
  }

  private queueRewardSync(): void {
    if (this.host.focusRewardsEnabled?.() !== true) return;
    this.rewardQueue = this.rewardQueue
      .then(() => this.syncRewardsFromHistory())
      .catch((error) => {
        console.warn("[Smart WorkSpace] Focus reward reconciliation skipped", error);
      });
  }

  private serializeReward<T>(operation: () => Promise<T>): Promise<T> {
    const work = this.rewardQueue.then(operation);
    this.rewardQueue = work.catch(() => {});
    return work;
  }

  private async syncRewardsFromHistory(): Promise<void> {
    const activation = await this.economyStore.activate();
    if (activation.created) {
      this.host.trace({ event: "collection-reward-activation", surface: "focus-reward", category: "management", action: "activate", target: "physics-collection", result: "success" });
      this.host.trace({ event: "collection-founding-grant", surface: "focus-reward", category: "execution", action: "tomato-grant", target: "tomato-8", result: "success" });
    }
    const changes = await this.rewardStore.reconcile(await this.store.history(), Date.now(), activation.state.activatedAt);
    for (const entry of changes) this.traceRewardEntry(entry);
    if (activation.created || changes.length > 0) this.host.onRewards?.();
  }

  private traceRewardEntry(entry: FocusRewardLedgerEntry): void {
    this.host.trace({
      event: "focus-reward-ledger",
      surface: "focus-reward",
      category: "execution",
      action: entry.kind === "credit" ? "tomato-credit" : "tomato-revoke",
      target: "tomato-" + entry.tomatoes,
      result: "success"
    });
  }

  private renderStatus(): void {
    if (!this.statusEl) return;
    const active = this.controller.active;
    const clock = this.controller.clock;
    const visual = focusVisualState(active,this.smartTrackingPresentation());
    const status = visual.smartLabel ? visual.label : t("stats.focus");
    const start = t("focus.launch");
    this.statusEl.setText(active ? (clock ? `${status} ${clock}` : status) : start);
    this.statusEl.setAttribute("aria-label", active ? [status, active.session.subject, clock].filter(Boolean).join(" · ") : start);
  }
}
