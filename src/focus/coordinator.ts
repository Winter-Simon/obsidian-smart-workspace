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
import type { FocusTargetGroups } from "./launch-model";
import { destroyOrphanedFocusWindows, FocusDesktopFloat } from "./desktop-float";
import { bindFocusScreenPowerEvents } from "./screen-power";
import { dueStopwatchReminder, type StopwatchReminderKind } from "./time-trace";
import { DiaryFocusJournal } from "./journal";
import { FocusStore } from "./store";
import { FocusRewardStore, type FocusRewardLedgerEntry } from "./rewards";
import { CollectionEconomyStore, type CollectionBoxType, type CollectionPurchaseResult, type CollectionRewardSnapshot, type CollectionRewardWorkspace, type PhysicsDistrict } from "./collection-economy";
import { DEFAULT_FOCUS_PLAN, type FocusPlan, type FocusSource } from "./types";
import { completedFocusRounds, focusSourcePresentation } from "./presentation";
import type { FocusSession } from "./types";
import { buildFocusStatisticsSummary } from "./statistics";
import { focusRoundNumber } from "./time";
import { focusMetricReceiptText, type FocusMetricSnapshot } from "./metric-preview";

export interface FocusCoordinatorHost {
  app: App;
  settings(): SmartHomepageSettings;
  saveSettings(): Promise<void>;
  addStatusBarItem(): HTMLElement;
  registerInterval(id: number): void;
  openGenericLauncher(): void;
  openLauncher(source?: FocusSource, subject?: string, inApp?: boolean, plan?: FocusPlan, targets?: FocusTargetGroups): void;
  resolveEndSourcePatch(): Promise<Partial<FocusSource>>;
  openContext(): void | Promise<void>;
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
  private globalCheckpointAvailable = true;
  private stopScreenPowerEvents: (() => void) | null = null;
  private screenPauseTask: Promise<void> | null = null;
  private screenPausedSession: string | null = null;
  private screenOff = false;
  private screenResumePromptOpen = false;
  private claimingStopwatchReminder = false;

  constructor(private readonly host: FocusCoordinatorHost) {
    this.store = new FocusStore(host.app.vault.adapter);
    this.rewardStore = new FocusRewardStore(host.app.vault.adapter);
    this.economyStore = new CollectionEconomyStore(host.app.vault.adapter);
    this.journal = new DiaryFocusJournal(host.app, host.settings());
    this.controller = new FocusController(this.store, this.journal);
  }

  /** Recent committed Focus sources. History ownership remains in FocusCoordinator. */
  async recentArchivedSources(): Promise<Array<Pick<FocusSession, "source" | "endedAt" | "status">>> {
    return (await this.store.history()).filter(session => session.status === "completed" && session.endedAt !== null)
      .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
      .slice(0, 24).map(({ source, endedAt, status }) => ({ source, endedAt, status }));
  }

  private checkpointTypography(): Pick<NativeCheckpointView, "fontDisplay" | "fontCjk" | "fontLatin"> {
    const settings = this.host.settings();
    return { fontDisplay: settings.focusFontDisplay, fontCjk: settings.focusFontCjk, fontLatin: settings.focusFontLatin };
  }

  async initialize(): Promise<void> {
    if (this.disposed) throw new Error("Focus coordinator disposed");
    destroyOrphanedFocusWindows();
    const storedActive = await this.store.active();
    try {
      await this.journal.migrateLegacy([...(await this.store.history(true)), ...(storedActive ? [storedActive.session] : [])]);
    } catch (error) {
      console.error("[Smart WorkSpace] Focus journal repair pending", error);
      new Notice("旧专注标记清理待重试；日记原文与备份已保留。");
    }

    await this.controller.initialize();
    this.queueRewardSync();
    this.desktopFloat = new FocusDesktopFloat(this.controller, {
      preferences: () => {
        const settings = this.host.settings();
        return {
          enabled: settings.focusFloatEnabled,
          topmost: settings.focusFloatTopmost,
          rememberPosition: settings.focusFloatRememberPosition,
          position: settings.focusFloatPosition,
          density: settings.focusFloatDensity,
          dockSide: settings.focusFloatDockSide,
          glyph: settings.focusDisplayGlyph,
          fontDisplay: settings.focusFontDisplay,
          fontCjk: settings.focusFontCjk,
          fontLatin: settings.focusFontLatin
        };
      },
      plan: () => this.plan(),
      pinIcon: () => getIcon("pin")?.outerHTML ?? "",
      stateIcon: (icon) => getIcon(icon)?.outerHTML ?? "",
      checkpoint: () => { this.reopenPendingCheckpoint(); },
      globalCheckpointAvailable: () => this.globalCheckpointAvailable,
      projectMetricSnapshot: (source) => this.host.projectMetricSnapshot?.(source) ?? Promise.resolve(null),
      savePosition: (position) => {
        this.host.settings().focusFloatPosition = position;
        void this.host.saveSettings();
      },
      savePresentation: (presentation) => {
        const settings = this.host.settings();
        settings.focusFloatDensity = presentation.density;
        settings.focusFloatDockSide = presentation.dockSide;
        void this.host.saveSettings();
      },
      fallback: (draft, targets) => {
        bringObsidianToFront();
        new Notice("桌面专注窗口不可用，已切换到应用内控制。");
        this.host.openLauncher(draft.source, draft.subject, true, draft.plan, targets ?? undefined);
      },
      started: async (plan) => {
        const active = this.controller.active;
        this.host.trace({ event: "focus-start", surface: "focus", category: "execution", action: plan.mode, target: active?.session.source.kind ?? "free", result: "success" });
        await this.rememberPlan(plan);
      },
      reminderAction: (sessionId, kind, action) => this.onStopwatchReminderAction(sessionId, kind, action),
      end: (note) => this.end(note),
      context: () => { void this.host.openContext(); }
    });

    this.statusEl = this.host.addStatusBarItem();
    this.stopScreenPowerEvents = bindFocusScreenPowerEvents(
      () => this.onScreenOff(),
      () => { void this.onScreenOn(); }
    );
    this.statusEl.addClass("sws-focus-status");
    this.statusEl.addEventListener("click", () => this.host.openGenericLauncher());
    this.unsubscribe = this.controller.subscribe((event) => {
      this.renderStatus();
      try { this.host.onTick?.(); } catch (error) { console.error("[Smart WorkSpace] Today Focus projection failed", error); }
      const active = this.controller.active;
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
        if (!visibleAttention) new Notice(`休息结束${round ? ` · 第 ${round} 轮` : ""}。`);
      }
      if (event === "recovery") this.openRecovery();
    });
    if (this.controller.lifecycle === "recovering") this.openRecovery();
    this.renderStatus();
    this.heartbeatTimer = window.setInterval(() => void this.controller.heartbeat(), 1000);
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
      if (!shown) new Notice(event.kind === "stand" ? "已持续专注，建议起身活动 1–2 分钟。" : "已持续专注较久，建议主动休息 5 分钟。", 9000);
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
    if (this.disposed || this.screenOff || !sessionId) return;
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
    // Prefer a real OS dialog: the user may have switched away from Obsidian.
    try {
      const require = (window as unknown as { require?: (id: string) => any }).require;
      const electron = require?.("electron");
      const remote = electron?.remote ?? require?.("@electron/remote");
      const dialog = remote?.dialog;
      if (dialog?.showMessageBox) {
        const result = await dialog.showMessageBox({
          type: "question", title: "Smart WorkSpace · 专注",
          message: "屏幕已恢复，是否继续专注计时？",
          detail: "休眠或锁屏期间的时间不会计入专注。",
          buttons: ["保持暂停", "继续计时"], defaultId: 0, cancelId: 0, noLink: true
        });
        return (typeof result === "number" ? result : result?.response) === 1;
      }
    } catch (error) {
      console.warn("[Smart WorkSpace] Native resume prompt unavailable", error);
    }
    bringObsidianToFront();
    return new Promise<boolean>((resolve) => {
      const modal = new Modal(this.host.app);
      modal.setTitle("屏幕已恢复");
      modal.contentEl.createEl("p", { text: "专注已自动暂停。是否继续计时？" });
      const actions = modal.contentEl.createDiv({ cls: "modal-button-container" });
      let settled = false;
      const choose = (continueFocus: boolean) => {
        if (settled) return;
        settled = true;
        modal.close();
        resolve(continueFocus);
      };
      actions.createEl("button", { text: "保持暂停" }).addEventListener("click", () => choose(false));
      const resume = actions.createEl("button", { text: "继续计时" });
      resume.addClass("mod-cta");
      resume.addEventListener("click", () => choose(true));
      modal.onClose = () => choose(false);
      modal.open();
    });
  }

  async start(subject: string, source: FocusSource, plan: FocusPlan): Promise<boolean> {
    if (this.checkpointModal?.isFinal) this.checkpointModal.close();
    this.checkpointWindow.clear();
    const started = await this.controller.start(subject, source, plan);
    if (started) {
      this.host.trace({ event: "focus-start", surface: "focus", category: "execution", action: plan.mode, target: source.kind, result: "success" });
      await this.rememberPlan(plan);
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
    await this.host.saveSettings();
  }

  async end(note = ""): Promise<void> {
    this.settling = true;
    try {
      const session = await this.controller.end(true, note, await this.host.resolveEndSourcePatch());
      if (session?.status === "completed") await this.showSettlement(session);
      else { this.checkpointModal?.close(); this.checkpointWindow.clear(); }
      this.pendingCheckpointKey = "";
      this.host.trace({ event: "focus-finish", surface: "focus", category: "execution", action: session?.plan.mode ?? "unknown", target: session?.source.kind ?? "free", result: "success" });
    } finally { this.settling = false; }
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

  private async showSettlement(session: FocusSession): Promise<void> {
    const view = {
      key: `ended:${session.id}`,
      kind: "ended" as const, round: completedFocusRounds(session), subject: session.subject,
      context: focusSourcePresentation(session.source).label, source: session.source,
      seconds: session.effectiveFocusSeconds, today: 0, week: 0, mainline: null,
      breakMinutes: 0, autoBreak: false, note: session.note, loading: true, journalPending: !session.journal.endLogged,
      todoCanComplete: session.source.kind === "todo" && Boolean(session.source.todoId),
      ...this.checkpointTypography()
    };
    const existing = this.checkpointModal;
    const settle = async (settlement: NativeCheckpointSettlement) => {
      const updated = await this.controller.appendCompletedOutcome(session.id, settlement.done, settlement.nextStep);
      const saved = updated ?? session;
      await this.host.settleFocus?.(saved, settlement);
      if (this.checkpointWindow.hasPending()) {
        this.checkpointWindow.clear();
        return;
      }
    };
    if (await this.checkpointWindow.open(view as NativeCheckpointView, async (_action, _note, settlement) => {
      if (settlement) await settle(settlement);
    })) {
      const surface = this.checkpointWindow;
      try {
        const history = await this.store.history();
        if (this.disposed || !surface.hasPending()) return;
        const saved = history.find(item => item.id === session.id) ?? session;
        const summary = buildFocusStatisticsSummary(history, formatDate(new Date()));
        const metricSnapshot = session.source.metricId
          ? await this.host.projectMetricSnapshot?.(session.source).catch(() => null) : null;
        const metricReceipt = metricSnapshot ? focusMetricReceiptText(metricSnapshot, saved.effectiveFocusSeconds) : undefined;
        await surface.update({ ...view, metricReceipt, loading: false, totalsUnavailable: false, journalPending: !saved.journal.endLogged, today: summary.today.effectiveSeconds, week: summary.week.effectiveSeconds, todayRounds: summary.today.pomodoroRounds, todoCanComplete: view.todoCanComplete });
      } catch {
        if (!this.disposed && surface.hasPending()) {
          await surface.update({ ...view, loading: false, totalsUnavailable: true }).catch(() => {});
        }
      }
      return;
    }
    if (existing) existing.setFinal(view);
    else {
      const modal = new FocusCheckpointModal(this.host.app, view, async () => {}, () => { if (this.checkpointModal === modal) this.checkpointModal = null; }, settle);
      this.checkpointModal = modal;
      bringObsidianToFront();
      modal.open();
    }
    const surface = this.checkpointModal;
    try {
      const history = await this.store.history();
      if (this.disposed || this.checkpointModal !== surface) return;
      const saved = history.find(item => item.id === session.id) ?? session;
      surface?.setFinal({ ...view, journalPending: !saved.journal.endLogged });
      const summary = buildFocusStatisticsSummary(history, formatDate(new Date()));
      surface?.updateTotals(summary.today.effectiveSeconds, summary.week.effectiveSeconds, null, summary.today.pomodoroRounds);
      const metricSnapshot = session.source.metricId
        ? await this.host.projectMetricSnapshot?.(session.source).catch(() => null) : null;
      if (this.checkpointModal === surface && metricSnapshot) surface?.setMetricReceipt(focusMetricReceiptText(metricSnapshot, saved.effectiveFocusSeconds));
    } catch { surface?.totalsUnavailable(); }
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

  refreshPresentation(): void {
    void this.desktopFloat?.refreshPresentation();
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
      if (!checkpoint) new Notice(choice === "discard" ? "已放弃本次专注。" : "专注记录已恢复处理。");
    }, () => { this.recoveryModalOpen = false; }).open();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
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
      const action = async (choice: "break" | "continue" | "end", note: string, settlement?: NativeCheckpointSettlement) => {
        this.settling = choice === "end";
        try {
          const patch = choice === "end" ? await this.host.resolveEndSourcePatch() : {};
          const settlementNote = choice === "end" && settlement ? [note.trim(), settlement.done.trim() ? `本次做到：${settlement.done.trim()}` : "", settlement.nextStep.trim() ? `下一步：${settlement.nextStep.trim()}` : ""].filter(Boolean).join("\n") : note;
          const applied = await this.controller.checkpoint(active.session.id, segment.endedAt, choice, settlementNote, patch);
          if (!applied) throw new Error("本轮状态已改变，请关闭后打开当前专注。");
          this.pendingCheckpointKey = "";
          if (choice === "end") {
            const session = (await this.store.history()).find(s => s.id === active.session.id);
            if (session) {
              if (settlement) {
                const updated = await this.controller.appendCompletedOutcome(session.id, settlement.done, settlement.nextStep);
                await this.host.settleFocus?.(updated ?? session, settlement);
                this.checkpointWindow.clear();
                this.checkpointModal?.close();
              } else await this.showSettlement(session);
            }
            this.host.trace({ event: "focus-finish", surface: "focus", category: "execution", action: active.session.plan.mode, target: active.session.source.kind, result: "success" });
          } else { this.checkpointWindow.clear(); this.checkpointModal?.close(); await this.desktopFloat?.show(); }
        } finally { this.settling = false; }
      };
      if (await this.checkpointWindow.open(view, action)) {
        opened = true;
        this.checkpointWindow.update({ ...view, todoCanComplete: active.session.source.kind === "todo" && Boolean(active.session.source.todoId) });
        this.globalCheckpointAvailable = true;
        void this.desktopFloat?.refreshPresentation();
        const [history, mainline] = await Promise.all([this.store.history(), this.host.mainline?.().catch(() => null) ?? null]);
        if (this.disposed || !this.checkpointWindow.hasPending()) return;
        const totals = executionTotals(history, active, formatDate(new Date(segment.endedAt)), mainline, segment.endedAt);
        await this.checkpointWindow.update({ ...view, today: totals.today.effectiveSeconds, week: totals.week.effectiveSeconds, mainline: matchesFocusMainline(active.session, mainline) ? totals.mainline.effectiveSeconds : null, todayRounds: totals.today.pomodoroRounds, todoCanComplete: active.session.source.kind === "todo" && Boolean(active.session.source.todoId), loading: false });
        return;
      }
      this.globalCheckpointAvailable = false;
      this.checkpointModal?.close();
      bringObsidianToFront();
      const modal = new FocusCheckpointModal(this.host.app, view, async (choice, note) => {
        this.settling = choice === "end";
        try {
          const patch = choice === "end" ? await this.host.resolveEndSourcePatch() : {};
          const applied = await this.controller.checkpoint(active.session.id, segment.endedAt, choice, note, patch);
          if (!applied) throw new Error("本轮状态已改变，请关闭后打开当前专注。");
          this.pendingCheckpointKey = "";
          if (choice === "end") {
            const session = (await this.store.history()).find(s => s.id === active.session.id);
            if (session) await this.showSettlement(session);
            this.host.trace({ event: "focus-finish", surface: "focus", category: "execution", action: active.session.plan.mode, target: active.session.source.kind, result: "success" });
          } else await this.desktopFloat?.show();
        } finally { this.settling = false; }
      }, () => { if (this.checkpointModal === modal) this.checkpointModal = null; }, async (settlement) => {
        const session = (await this.store.history()).find(item => item.id === active.session.id);
        if (session) {
          const updated = await this.controller.appendCompletedOutcome(session.id, settlement.done, settlement.nextStep);
          await this.host.settleFocus?.(updated ?? session, settlement);
        }
      });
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
        if (!shown) new Notice("本轮已保存，请打开专注查看本轮记录。");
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
    this.statusEl.setText(active ? (clock ? `专注 ${clock}` : "专注") : "开始专注");
    this.statusEl.setAttribute("aria-label", active ? `专注：${active.session.subject}${clock ? `，${clock}` : ""}` : "开始专注");
  }
}
