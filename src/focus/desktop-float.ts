import { readFocusLaunchColors } from './launch-colors';
import { uiLanguage } from "../i18n/language";
import { t } from "../i18n/messages";
import { messages } from "../i18n/catalog";
import { focusTimerDigits } from "./time";
import { createDetachedEl } from "../ui/create-detached-el";
import type { BrowserWindow, MenuItemConstructorOptions } from "electron";
import { rendererCommands, isRendererRecord, resolveDesktopRuntime, type DesktopRuntime } from "../utils/desktop-runtime";
import { focusStartProbeFor, type FocusStartProbe } from "./start-latency-probe";
import { focusVisualState, focusSourcePresentation } from "./presentation";
import type { FocusController } from "./controller";
import { normalizeFocusPlan, type FocusPlan, type FocusSource, type FocusJournalMode } from "./types";
import { createFocusLaunchDraft, type FocusLaunchDraft, type FocusTargetGroups } from "./launch-model";
import { keepDesktopOwnerAwake } from "../utils/desktop-awake";
import { stopwatchTrace, type StopwatchReminderKind } from "./time-trace";
import { stopwatchOrbProgress } from "./stopwatch-progress";
import { todoBudgetEstimate, todoTimeBudgetView } from "./todo-time-budget";

import { focusMetricLiveText, type FocusMetricSnapshot } from "./metric-preview";

export type FocusFloatDensity = "standard" | "compact" | "sidebar" | "orb";
export type FocusMiniDensity = Exclude<FocusFloatDensity, "standard">;
export type FocusFloatDockSide = "left" | "right";
export interface FloatPreferences extends FocusTimerSizePreferences { enabled: boolean; topmost: boolean; rememberPosition: boolean; position?: { x: number; y: number }; density?: FocusFloatDensity; defaultDensity?: FocusFloatDensity; lastMiniDensity?: FocusMiniDensity; stopwatchReferenceMinutes?: number; dockSide?: FocusFloatDockSide; glyph?: string; iconMode?: 'project' | 'default'; iconImage?: string; launchAccent?: string; fontBody?: string; fontNumeric?: string; orbSize?: number; orbFollowTheme?: boolean; orbAppearance?: FocusOrbAppearance; }
export interface FloatBridge {
  preferences(): FloatPreferences;
  plan(): FocusPlan;
  journalMode?(): FocusJournalMode;
  pinIcon?(): string;
  stateIcon?(icon: string): string;
  smartTrackingPresentation?():{initializing:boolean;blockedLabel?:string};
  projectIcon?(source: FocusSource): Promise<string | null>;
  checkpoint?(): void;
  recover?(): void;
  globalCheckpointAvailable?(): boolean;
  projectMetricSnapshot?(source: FocusSource): Promise<FocusMetricSnapshot | null>;
  savePosition(position: { x: number; y: number }): void;
  savePresentation?(presentation: { density: FocusFloatDensity; lastMiniDensity: FocusMiniDensity; dockSide: FocusFloatDockSide }): void;
  fallback(draft: FocusLaunchDraft, targets?: FocusTargetGroups | null): void;
  end(note: string): Promise<void>;
  context(): void;
  openSettings?(): void | Promise<void>;
  editSmartFocus?(): void;
  started?(plan: FocusPlan): Promise<void>;
  reminderAction?(sessionId: string, kind: StopwatchReminderKind, action: "done" | "snooze" | "break"): Promise<void>;
}

import { focusFloatHtml, FOCUS_ORB_SIZE } from "./desktop-view";
import { normalizeFocusOrbSize, normalizeFocusOrbAppearance, type FocusOrbAppearance } from "./orb-appearance";
import { focusOrbDetailHtml, focusOrbDetailSize } from "./desktop-orb-details";
import { FOCUS_RAIL_THICKNESS, focusReminderBounds, normalizeFocusTimerDimension } from "./timer-window-size";
export { FOCUS_FLOAT_HTML } from "./desktop-view";

export const FOCUS_FLOAT_WINDOW_TITLE = messages["focus.shell"][0];

/** Resolved Obsidian colors must be sampled in its host document:
 * the separate Electron BrowserWindow does not inherit theme CSS variables. */
export interface FocusOrbTheme { surface: string; ink: string; muted: string; accent: string; divider: string; }
export function sampleFocusOrbTheme(host: Document | null = typeof activeDocument === "undefined" ? null : activeDocument): FocusOrbTheme | null {
  if (!host) return null;
  const body = host.body;
  const view = host.defaultView;
  if (!body?.appendChild || !view?.getComputedStyle) return null;
  const probe = createDetachedEl(host, "span");
  probe.classList.add("sws-orb-theme-probe");
  try {
    body.appendChild(probe);
    const computed = view.getComputedStyle(probe);
    const color = (value: string) => /^(?:#[0-9a-f]{3,8}|rgba?\(|hsla?\(|color\()/i.test(value.trim());
    if (![computed.backgroundColor, computed.color, computed.borderTopColor].every(color)) return null;
    return {
      surface: computed.backgroundColor,
      ink: computed.color,
      muted: color(computed.borderBottomColor) ? computed.borderBottomColor : computed.color,
      accent: computed.borderTopColor,
      divider: color(computed.borderRightColor) ? computed.borderRightColor : computed.backgroundColor
    };
  } catch {
    return null;
  } finally {
    probe.remove();
  }
}

type FocusHostLifecycleTarget = {
  addEventListener?: (type: string, listener: () => void, options?: boolean | AddEventListenerOptions) => void;
  removeEventListener?: (type: string, listener: () => void, options?: boolean | EventListenerOptions) => void;
};

/** Close renderer-owned native UI before the vault renderer itself disappears. */
export function bindFocusHostLifecycleCleanup(cleanup: () => void, target: FocusHostLifecycleTarget | null = typeof window === "undefined" ? null : window): () => void {
  if (!target?.addEventListener || !target.removeEventListener) return () => {};
  // beforeunload can be cancelled by another listener; keep this callback
  // reusable so a later real pagehide still destroys any recreated float.
  const onHostUnload = () => cleanup();
  target.addEventListener("beforeunload", onHostUnload, true);
  target.addEventListener("pagehide", onHostUnload, true);
  return () => {
    target.removeEventListener?.("beforeunload", onHostUnload, true);
    target.removeEventListener?.("pagehide", onHostUnload, true);
  };
}

// All vaults share Electron's BrowserWindow list. A title alone never proves
// ownership. A reload keeps the host webContents id within this app process.
export function focusOwnerFragment(runtime: DesktopRuntime | null): string {
  try {
    const id = runtime?.getCurrentWebContents?.()?.id;
    return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? "#sws-focus-owner-" + id : "";
  } catch { return ""; }
}

/** Destroy only native Focus windows left by this host renderer. */
export function destroyOrphanedFocusWindows(runtime: DesktopRuntime | null = resolveDesktopRuntime()): number {
  const owner = focusOwnerFragment(runtime);
  if (!owner) return 0;
  const windows = runtime?.BrowserWindow?.getAllWindows?.() ?? [];
  let destroyed = 0;
  for (const win of windows) {
    try {
      if (win?.isDestroyed?.()) continue;
      if (!messages["focus.shell"].some(title => title === win?.getTitle?.())) continue;
      const url = win.webContents.getURL();
      if (!url.startsWith("data:text/html;charset=utf-8,") || !url.endsWith(owner)) continue;
      // destroy() bypasses the old window's close-to-hide handler.
      win.destroy();
      destroyed++;
    } catch { /* Startup cleanup must never block plugin load. */ }
  }
  return destroyed;
}

export function clampFloatPosition(position: { x: number; y: number } | undefined, area: { x: number; y: number; width: number; height: number }, width: number, height: number): { x: number; y: number } {
  return { x: Math.round(Math.max(area.x, Math.min(position?.x ?? area.x + area.width - width - 16, area.x + Math.max(0, area.width - width)))), y: Math.round(Math.max(area.y, Math.min(position?.y ?? area.y + 16, area.y + Math.max(0, area.height - height)))) };
}

export function dockFloatPosition(area: { x: number; y: number; width: number; height: number }, width: number, height: number, side: FocusFloatDockSide, y?: number): { x: number; y: number } {
  const x = side === "left" ? area.x : area.x + Math.max(0, area.width - width);
  const nextY = Math.max(area.y, Math.min(y ?? area.y + 16, area.y + Math.max(0, area.height - height)));
  return { x: Math.round(x), y: Math.round(nextY) };
}

/** OS draggable regions suppress DOM hover. Use the full native window bounds instead. */
export function pointInsideFocusWindow(
  point: { x: number; y: number },
  bounds: { x: number; y: number; width: number; height: number }
): boolean {
  return point.x >= bounds.x && point.x < bounds.x + bounds.width
    && point.y >= bounds.y && point.y < bounds.y + bounds.height;
}

/** One compact launcher envelope, shared by creation and subsequent viewport checks. */
export function focusLauncherBounds(area: { width: number; height: number }): { width: number; height: number } {
  return { width: Math.min(588, Math.max(1, area.width - 24)), height: Math.min(500, Math.max(1, area.height - 24)) };
}

/** New sessions begin flush with the work-area top, retaining horizontal placement. */
export function compactTopPosition(area: { x: number; y: number; width: number; height: number }, width: number, x: number): { x: number; y: number } {
  return { x: Math.round(Math.max(area.x, Math.min(x, area.x + Math.max(0, area.width - width)))), y: Math.round(area.y) };
}

type FocusIsland = "compact" | "sidebar";

interface FocusTimerSizePreferences {
  focusCompactWidth?: number;
  focusSidebarHeight?: number;
}

export function focusIslandBounds(density: FocusIsland, preferences: FocusTimerSizePreferences = {}): { width: number; height: number } {
  return density === "compact"
    ? { width: normalizeFocusTimerDimension("focusCompactWidth", preferences.focusCompactWidth), height: FOCUS_RAIL_THICKNESS }
    : { width: FOCUS_RAIL_THICKNESS, height: normalizeFocusTimerDimension("focusSidebarHeight", preferences.focusSidebarHeight) };
}

export class FocusDesktopFloat {
  private window: BrowserWindow | null = null;
  /** Match exact native HWNDs, never the entire Obsidian process. */
  ownsForegroundHandle(handle:string):boolean {
    for(const win of [this.window,this.orbDetailWindow]){
      try{
        if(!win||win.isDestroyed?.())continue;
        const bytes=win.getNativeWindowHandle?.();
        if(!bytes||bytes.length<4)continue;
        let value="";
        for(let i=bytes.length-1;i>=0;i--)value+=Number(bytes[i]).toString(16).padStart(2,"0");
        if(value.replace(/^0+/,"")===(handle.toLowerCase().replace(/^0+/,"")))return true;
      }catch{ continue; }
    }
    return false;
  }
  private runtime: DesktopRuntime | null = null;
  private ready: Promise<void> | null = null;
  private prepareTask: Promise<void> | null = null;
  private timer: number | null = null;
  private hoverTimer: number | null = null;
  private nativeOrbWindow = false;
  private orbTheme: FocusOrbTheme | null = null;
  private orbThemeCheckedAt = 0;
  private nativeOrbSize = FOCUS_ORB_SIZE;
  private orbSize(): number { return normalizeFocusOrbSize(this.bridge.preferences().orbSize); }
  private orbProjectIconSession = "";
  private orbProjectIcon = "";
  private orbDetailWindow: BrowserWindow | null = null;
  private orbDetailReady: Promise<void> | null = null;
  private orbHoveredAt: number | null = null;
  private orbOutsideAt: number | null = null;
  private orbDetailLeavingAt: number | null = null;
  private nextNativePosition: { x: number; y: number } | null = null;
  private nativeMoving = false;
  private menuOpen = false;
  private menuCommands: { sessionId: string; action: string }[] = [];
  private rendererReads = new WeakMap<object, { sessionId: string | undefined; result: Promise<Record<string, unknown>[]> }>();
  private nativeHover = false;
  private nativeHoverOutsideSince: number | null = null;
  private busy = false;
  private disposed = false;
  private density: FocusFloatDensity | "expanded" = "standard";
  private dockSide: FocusFloatDockSide = "right";
  private returnDensity: FocusFloatDensity = "standard";
  private lastMiniDensity: FocusMiniDensity = "compact";
  private hidden = false;
  private forceVisible = false;
  private sessionId = "";
  private projectMetric: FocusMetricSnapshot | null = null;
  private draft: FocusLaunchDraft;
  private targets: FocusTargetGroups | null = null;
  private pinned: boolean;
  private minimized = false;
  private screenCleanup: (() => void) | null = null;
  private error = "";
  private ending = false;
  private continuedPhase: number | null = null;
  private breakAttentionUntil = 0;
  private reminder: { sessionId: string; kind: StopwatchReminderKind; height?: number; origin?: { x: number; y: number } } | null = null;
  private reminderReturnDensity: FocusMiniDensity | null = null;
  private releaseAwake: (() => void) | null = null;
  private hostLifecycleCleanup: (() => void) | null = null;
  private positionSettleTimer: number | null = null;
  private lastSavedPosition = "";
  private positionPersistenceArmed = false;
  private unsubscribe: () => void;
  private focus: FocusController;
  private bridge: FloatBridge;
  private updateTask: Promise<void> | null = null;
  private updatePending = false;
  constructor(focus: FocusController, bridge: FloatBridge) {
    this.focus = focus; this.bridge = bridge;
    this.draft = createFocusLaunchDraft({ kind: "free" }, "", bridge.plan());
    const preferences = bridge.preferences();
    this.pinned = preferences.topmost;
    this.density = resolveFocusMiniDensity(preferences);
    this.lastMiniDensity = resolveFocusMiniDensity(preferences);
    this.returnDensity = this.density;
    this.dockSide = preferences.dockSide === "left" ? "left" : "right";
    this.unsubscribe = focus.subscribe(() => { this.syncAwakeLease(); void this.update(); });
    this.hostLifecycleCleanup = bindFocusHostLifecycleCleanup(() => this.destroyNativeWindow());
  }
  /** Disable renderer throttling only while a real Focus session is active. */
  private syncAwakeLease(): void {
    if (!this.focus.active) {
      this.releaseAwake?.();
      this.releaseAwake = null;
      return;
    }
    if (!this.releaseAwake && this.runtime) {
      const contents = this.runtime.getCurrentWebContents?.();
      if (contents) this.releaseAwake = keepDesktopOwnerAwake(contents);
    }
  }
  /** Warm the hidden native renderer before the first user-triggered session. */
  prepare(): Promise<void> {
    if (this.disposed || !this.bridge.preferences().enabled) return this.ready ?? Promise.resolve();
    if (this.prepareTask) return this.prepareTask;
    if (this.focus.active || this.ready) return this.ready ?? Promise.resolve();
    this.hidden = true;
    // The Todo Play action starts the preferred timer directly. An orb cannot
    // reuse an opaque BrowserWindow, so warm its actual renderer while idle.
    const warmOrb = this.preferredSessionDensity() === "orb";
    this.density = warmOrb ? "orb" : "standard";
    const started = performance.now();
    this.prepareTask = (async () => {
      try {
        await this.ensurePresentationWindow(warmOrb);
        if (this.disposed || !this.hidden || this.focus.active) return;
        this.resize();
        await this.paint(true);
      } catch {
        // Prewarming is opportunistic; the normal show path retains its fallback.
      } finally {
        this.focus.recordPerformance?.("launcher-prepare", performance.now() - started);
      }
    })().finally(() => { this.prepareTask = null; });
    return this.prepareTask;
  }
  async show(source: FocusSource = { kind: "free" }, subject = "", targets?: FocusTargetGroups, force = false): Promise<boolean> {
    if (!this.focus.active) this.targets = targets ? structuredClone(targets) : null;
    if (!this.focus.active && (targets || subject || source.kind !== "free" || !this.draft.subject)) this.draft = createFocusLaunchDraft(source, subject, this.bridge.plan());
    if (!this.bridge.preferences().enabled && !force) return false;
    // If startup prewarming is still painting the hidden renderer, let it finish
    // before changing visibility or issuing a competing first paint.
    const probe = focusStartProbeFor(this.focus);
    if (this.prepareTask) { probe?.mark("float-explicit-prepare-wait"); await this.prepareTask; probe?.mark("float-explicit-prepare-ok"); }
    this.syncAwakeLease();
    if (force) this.forceVisible = true;
    if (!this.focus.active) this.density = "standard";
    else if (!this.sessionId) this.density = this.preferredSessionDensity();
    this.dockSide = this.bridge.preferences().dockSide === "left" ? "left" : "right";
    if (!this.focus.active) this.ending = false;
    this.hidden = false;
    const started = performance.now();
    try {
      const recreated = await this.ensurePresentationWindow();
      probe?.mark(recreated ? "float-explicit-window-created" : "float-explicit-window-reused");
      this.resize(); this.armPositionPersistence();
      await this.paint(true, false, false, probe, "explicit");
      if (!this.window || this.window.isDestroyed()) return false;
      if (this.window.isMinimized?.()) this.window.restore();
      this.minimized = false;
      if (this.focus.active) { this.window.showInactive(); probe?.mark("float-explicit-show-return"); }
      else { this.window.show(); this.window.focus(); }
      this.reapplyTopmost();
      return true;
    }
    catch {
      this.forceVisible = false;
      if (!force) { this.bridge.fallback(structuredClone(this.draft), this.targets ? structuredClone(this.targets) : null); return true; }
      return false;
    } finally { this.focus.recordPerformance?.("launcher-open", performance.now() - started); }
  }
  async updateLaunchTargets(targets: FocusTargetGroups, preferredProjectId?: string): Promise<void> {
    if (this.disposed || this.focus.active) return;
    this.targets = structuredClone(targets);
    let draftChanged = false;
    if (preferredProjectId && this.draft.source.kind === "free" && !this.draft.subject.trim()) {
      const choice = targets.projects.find(item => item.source.projectId === preferredProjectId);
      if (choice) {
        this.draft = createFocusLaunchDraft(choice.source, choice.subject, this.draft.plan);
        draftChanged = true;
      }
    }
    if (this.window && !this.window.isDestroyed?.()) await this.paint(false, true, draftChanged);
  }
  /** Transparency is immutable in Electron; swap only the native projection when entering/leaving the orb. */
  private wantsTransparentOrb(): boolean {
    return Boolean(this.focus.active && this.density === "orb" && !this.reminder);
  }
  private async ensurePresentationWindow(shouldBeOrb = this.wantsTransparentOrb()): Promise<boolean> {
    const recreated = !this.window || this.nativeOrbWindow !== shouldBeOrb || (shouldBeOrb && this.nativeOrbSize !== this.orbSize());
    if (this.window && (this.nativeOrbWindow !== shouldBeOrb || (shouldBeOrb && this.nativeOrbSize !== this.orbSize()))) {
      // A never-shown prewarm must not supply the initial position for a
      // different presentation (e.g. the rectangular global launcher).
      const unusedOrb = this.nativeOrbWindow && !shouldBeOrb && !this.focus.active && !this.positionPersistenceArmed;
      const position = unusedOrb ? null : this.window.getPosition?.();
      if (Array.isArray(position)) this.nextNativePosition = { x: position[0], y: position[1] };
      this.destroyNativeWindow();
    }
    await this.ensureWindow(shouldBeOrb);
    return recreated;
  }
  private async applyPresentationChange(restore?: { x: number; y: number }): Promise<void> {
    const recreated = await this.ensurePresentationWindow();
    this.resize(restore);
    if (!this.hidden && !this.minimized) this.armPositionPersistence();
    await this.paint(recreated);
    if (recreated && !this.hidden && !this.minimized) this.window?.showInactive?.();
  }

  private async ensureWindow(orbWindow: boolean): Promise<void> {
    if (this.disposed) throw new Error("Float disposed");
    if (this.ready) return this.ready;
    this.ready = (async () => {
      this.runtime = resolveDesktopRuntime();
      if (!this.runtime?.BrowserWindow) throw new Error("Native window unavailable");
      // Prewarming is idle UI work; renderer throttling is disabled only when
      // a real session is active, including the first click after this window warms.
      this.syncAwakeLease();
      const prefs = this.bridge.preferences();
      const area = this.runtime.screen.getDisplayNearestPoint(this.runtime.screen.getCursorScreenPoint()).workArea;
      this.nativeOrbSize = this.orbSize();
      const position = this.nextNativePosition ?? (prefs.rememberPosition ? prefs.position : undefined);
      this.nextNativePosition = null;
      const monitor = position ? this.runtime.screen.getDisplayNearestPoint(position).workArea : area;
      const initial = orbWindow ? { width: this.nativeOrbSize, height: this.nativeOrbSize }
        : !this.focus.active ? focusLauncherBounds(monitor) : { width: 300, height: FOCUS_RAIL_THICKNESS };
      // Keep existing rectangular views opaque. Only this separate
      // native orb surface needs per-pixel transparency and no Windows chrome/shadow.
      const win = new this.runtime.BrowserWindow({
        ...clampFloatPosition(position, monitor, initial.width, initial.height),
        title: t("focus.shell"), width: initial.width, height: initial.height,
        ...(orbWindow ? { minWidth: this.nativeOrbSize, maxWidth: this.nativeOrbSize, minHeight: this.nativeOrbSize, maxHeight: this.nativeOrbSize } : {}),
        show: false,
        frame: false, transparent: orbWindow, roundedCorners: !orbWindow, hasShadow: !orbWindow,
        // The launcher is a fixed-size frameless surface. Its former native
        // resize/maximize hit zones caused accidental growth on Windows.
        resizable: false, movable: true, focusable: true,
        maximizable: false, skipTaskbar: false,
        alwaysOnTop: this.pinned, backgroundColor: orbWindow ? "#00000000" : "#fbfaff",
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false }
      });
      this.window = win;
      this.positionPersistenceArmed = false;
      this.nativeOrbWindow = orbWindow;
      this.orbThemeCheckedAt = 0;
      // Prewarming must not trigger synchronous native IPC while the workspace
      // animates. Only a visible window can receive commands and pointer hovers.
      const shown = () => {
        if (this.window !== win || this.disposed) return;
        if (this.timer === null) this.timer = window.setInterval(() => void this.poll(), orbWindow ? 50 : 100);
        if (this.hoverTimer === null) {
          this.hoverTimer = window.setInterval(() => {
            if (this.nativeMoving || this.minimized || this.hidden) return;
            this.syncCompactNativeHover();
            this.syncOrbDetailsHover();
          }, 90);
        }
        this.reapplyTopmost();
      };
      win.on("show", shown);
      win.on("hide", () => {
        if (this.window !== win) return;
        this.stopWindowPolling();
        this.closeOrbDetailWindow();
      });
      win.on("restore", () => { this.minimized = false; shown(); });
      win.on("minimize", () => { this.minimized = true; });
      win.on("unmaximize", () => { this.resize(); this.reapplyTopmost(); });
      this.screenCleanup?.();
      const screen = this.runtime.screen;
      const displayChanged = () => { if (this.window === win && !win.isDestroyed()) { this.resize(); this.reapplyTopmost(); } };
      for (const event of ["display-metrics-changed", "display-removed", "display-added"] as const) screen.on?.(event, displayChanged);
      this.screenCleanup = () => { for (const event of ["display-metrics-changed", "display-removed", "display-added"] as const) screen.removeListener?.(event, displayChanged); };
      win.on("closed", () => {
        if (this.window !== win) return;
        this.nativeMoving = false;
        this.nativeOrbWindow = false;
        this.window = null; this.ready = null; this.screenCleanup?.(); this.screenCleanup = null;
        this.stopWindowPolling();
      });
      win.on("close", (event) => {
        if (this.disposed || this.window !== win) return;
        this.hidden = true;
        this.forceVisible = false;
        // The host may already have closed a remote BrowserWindow by the
        // time the native close event reaches the vault renderer.
        try {
          event.preventDefault();
          if (!win.isDestroyed()) win.hide();
        } catch { /* The closed event releases polling and the window. */ }
      });
      const settlePosition = () => {
        if (this.positionSettleTimer) window.clearTimeout(this.positionSettleTimer);
        this.positionSettleTimer = null;
        this.nativeMoving = false;
        if (this.window !== win || win.isDestroyed()) return;
        const bounds = win.getContentBounds?.();
        const [x, y] = bounds ? [bounds.x, bounds.y] : win.getPosition();
        const fallback = this.density === "compact" || this.density === "sidebar"
          ? focusIslandBounds(this.density, this.bridge.preferences())
          : this.nativeOrbWindow ? { width: this.nativeOrbSize, height: this.nativeOrbSize } : { width: 380, height: 168 };
        const width = bounds?.width ?? fallback.width;
        const height = bounds?.height ?? fallback.height;
        const area = screen.getDisplayNearestPoint({ x, y }).workArea;
        const position = clampFloatPosition({ x, y }, area, width, height);
        // Moving a frameless window via setPosition at fractional DPI can round
        // its size up on every move event. A one-DIP difference is already settled.
        if (Math.abs(x - position.x) > 1 || Math.abs(y - position.y) > 1) {
          if (!this.nativeOrbWindow && win.setContentBounds) win.setContentBounds({ ...position, width, height });
          else win.setPosition(position.x, position.y);
        }
        const key = String(position.x) + "," + String(position.y);
        if (!this.positionPersistenceArmed || this.reminder?.origin) {
          // Native creation, prewarm and initial layout are not user movement.
          this.lastSavedPosition = key;
          return;
        }
        if (this.bridge.preferences().rememberPosition && key !== this.lastSavedPosition) {
          this.lastSavedPosition = key;
          this.bridge.savePosition(position);
        }
      };
      const schedulePositionSettle = () => {
        if (this.positionSettleTimer) window.clearTimeout(this.positionSettleTimer);
        this.positionSettleTimer = window.setTimeout(settlePosition, 120);
      };
      // Keep the float on-screen without magnetic edge snapping. Continuous move
      // events are debounced so dragging cannot trigger settings writes at frame rate.
      win.on("will-move", () => {
        if (this.nativeMoving) return;
        if (this.reminder) this.reminder.origin = undefined;
        this.nativeMoving = true;
        if (this.positionSettleTimer) window.clearTimeout(this.positionSettleTimer);
        this.positionSettleTimer = null;
        this.closeOrbDetailWindow();
      });
      win.on("move", () => { if (!this.nativeMoving) schedulePositionSettle(); });
      win.on("moved", () => { this.nativeMoving = false; schedulePositionSettle(); });
      this.bindNativeContextMenu(win);
      win.webContents.on("will-navigate", (event) => event.preventDefault());
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("render-process-gone", () => { if (this.window === win) this.destroyNativeWindow(); });
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(focusFloatHtml(uiLanguage()))}${focusOwnerFragment(this.runtime)}`);
      if (this.disposed) { win.destroy(); return; }
    })().catch(error => { this.window?.destroy(); this.window = null; this.ready = null; throw error; });
    return this.ready;
  }
  private armPositionPersistence(): void {
    const win = this.window;
    if (!win || win.isDestroyed?.()) return;
    const [x, y] = win.getPosition();
    this.lastSavedPosition = String(x) + "," + String(y);
    this.positionPersistenceArmed = true;
  }
  private reapplyTopmost(): void {
    const level = this.pinned && typeof process !== "undefined" && process.platform === "win32" ? "pop-up-menu" : "normal";
    for (const win of [this.window, this.orbDetailWindow]) {
      if (!win || win.isDestroyed?.()) continue;
      try { win.setAlwaysOnTop?.(this.pinned, level); }
      catch { try { win.setAlwaysOnTop?.(this.pinned); } catch { continue; } }
      try { if (this.pinned && win.isVisible?.()) win.moveTop?.(); } catch { /* Native window can close during restore. */ }
    }
  }
  private resize(restore?: { x: number; y: number }): void {
    const win = this.window;
    if (!win || win.isDestroyed() || !this.runtime) return;
    if (this.nativeOrbWindow) {
      // Electron transparent/non-resizable BrowserWindows must retain the native
      // fixed FOCUS_ORB_SIZE dimensions chosen at construction. Running the common setMinimumSize /
      // setResizable / setContentSize path can grow this Windows window to
      // hundreds of pixels during a normal move (especially at high DPI).
      // The orb's resize path is therefore position-only.
      const [x, y] = win.getPosition();
      const area = this.runtime.screen.getDisplayNearestPoint(restore ?? { x, y }).workArea;
      this.enforceOrbBounds();
      const next = clampFloatPosition(restore ?? { x, y }, area, this.nativeOrbSize, this.nativeOrbSize);
      if (next.x !== x || next.y !== y) win.setPosition(next.x, next.y);
      return;
    }
    if (this.window?.isMaximized?.()) win.unmaximize?.();
    // Launcher mode changes are entirely local UI work: one stable envelope
    // prevents a delayed host resize from hitching Classic/Pomodoro/Stopwatch.
    const [x,y] = win.getPosition();
    const area = this.runtime.screen.getDisplayNearestPoint(restore ?? {x,y}).workArea;
    const launcher = focusLauncherBounds(area);
    const active = this.focus.active;
    const island = Boolean(active && (this.density === "compact" || this.density === "sidebar"));
    const timer = !active ? launcher : island
      ? focusIslandBounds(this.density as FocusIsland, this.bridge.preferences())
      : { width: 380, height: 168 };
    const reminder = active && this.reminder?.sessionId === active.session.id && !this.ending ? this.reminder : null;
    const bounds = reminder ? focusReminderBounds(timer, uiLanguage(), reminder.height) : timer;
    const width = Math.min(bounds.width, area.width);
    const height = Math.min(bounds.height, area.height);
    win.setMinimumSize?.(!active ? Math.min(540, width) : 48, !active ? Math.min(510, height) : 48);
    win.setResizable?.(false);
    win.setMaximizable?.(false);
    const anchor = restore ?? reminder?.origin ?? { x, y };
    const current = win.getContentBounds?.();
    const target = clampFloatPosition(anchor, area, width, height);
    const needsSize = !current || !Number.isFinite(current.width) || !Number.isFinite(current.height) ||
      Math.abs(current.width - width) > 1 || Math.abs(current.height - height) > 1;
    if (win.setContentBounds) {
      if (needsSize || x !== target.x || y !== target.y) win.setContentBounds({ ...target, width, height });
    } else if (needsSize) {
      if (win.setContentSize) win.setContentSize(width, height);
      else win.setSize(width, height);
    }
    // The Windows minimum can be larger than a 48px rail. Clamp using the
    // actual size, without feeding rounded dimensions back into another move.
    const actual = win.getContentBounds?.();
    const next = clampFloatPosition(anchor, area, actual?.width || width, actual?.height || height);
    if (Math.abs((actual?.x ?? x) - next.x) > 1 || Math.abs((actual?.y ?? y) - next.y) > 1) {
      if (win.setContentBounds) win.setContentBounds({ ...next, width, height });
      else win.setPosition(next.x, next.y);
    }
  }

  private enforceOrbBounds(): void {
    if (!this.nativeOrbWindow || !this.window) return;
    const bounds = this.window.getBounds?.();
    if (!bounds || (bounds.width === this.nativeOrbSize && bounds.height === this.nativeOrbSize)) return;
    // Repair an unexpected platform geometry change without applying the
    // standard layout's broad content minimums to this transparent window.
    this.window.setBounds?.({ x: bounds.x, y: bounds.y, width: this.nativeOrbSize, height: this.nativeOrbSize });
  }
  private update(): Promise<void> {
    if (this.updateTask) { this.updatePending = true; return this.updateTask; }
    const started = performance.now();
    const task = this.performUpdate();
    const wrapped = task.finally(() => {
      this.focus.recordPerformance?.("ui-update", performance.now() - started);
      this.updateTask = null;
      if (this.updatePending && !this.disposed) {
        this.updatePending = false;
        void this.update();
      }
    });
    this.updateTask = wrapped;
    return wrapped;
  }
  private performUpdate(): Promise<void> {
    const probe = focusStartProbeFor(this.focus);
    const observed = probe?.observePassive();
    return observed ? this.performPresentationUpdate(probe).finally(observed) : this.performPresentationUpdate();
  }
  private async performPresentationUpdate(probe?: FocusStartProbe): Promise<void> {
    if (this.prepareTask) { probe?.mark("float-passive-prepare-wait"); await this.prepareTask; probe?.mark("float-passive-prepare-ok"); }
    const active = this.focus.active;
    if (!active) {
      if (this.sessionId) {
        this.sessionId = "";
        this.hidden = true;
        this.forceVisible = false;
        this.window?.hide();
      }
      return;
    }
    if ((!this.bridge.preferences().enabled && !this.forceVisible) || this.disposed) { this.window?.hide(); return; }
    const isNew = active.session.id !== this.sessionId;
    if (isNew) { this.projectMetric = null; this.reminder = null; this.reminderReturnDensity = null; this.sessionId = active.session.id; this.hidden = false; this.density = this.preferredSessionDensity(); this.returnDensity = this.density; this.dockSide = this.bridge.preferences().dockSide === "left" ? "left" : "right"; this.ending = false; this.continuedPhase = null; this.breakAttentionUntil = 0; }
    try {
      const recreated = await this.ensurePresentationWindow();
      if (this.disposed || !this.focus.active) return;
      probe?.mark(recreated ? "float-passive-window-created" : "float-passive-window-reused");
      if (!this.nativeMoving) await this.paint(recreated, false, false, probe, "passive");
      if (isNew && active.session.source.metricId && this.bridge.projectMetricSnapshot) {
        const sessionId = active.session.id;
        void this.bridge.projectMetricSnapshot(active.session.source)
          .then(snapshot => {
            if (this.focus.active?.session.id !== sessionId || this.disposed) return;
            this.projectMetric = snapshot;
            void this.paint();
          })
          .catch(error => console.warn("[Smart WorkSpace] Focus metric preview unavailable", error));
      }
      if (!this.window || this.window.isDestroyed()) return;
      if (isNew || recreated) {
        // A maximized launcher must return to an actual compact OS window.
        if (isNew && this.window.isMaximized?.()) this.window.unmaximize?.();
        this.resize();
        if (this.runtime && isNew && this.density === "compact" && !(this.bridge.preferences().rememberPosition && this.bridge.preferences().position)) {
          const [x, y] = this.window.getPosition();
          const area = this.runtime.screen.getDisplayNearestPoint({ x, y }).workArea;
          const top = compactTopPosition(area, focusIslandBounds("compact", this.bridge.preferences()).width, x);
          this.window.setPosition(top.x, top.y);
        }
        if (!this.hidden && !this.minimized) {
          this.armPositionPersistence();
          this.window.showInactive();
          probe?.mark("float-passive-show-return");
        }
      }
    } catch { /* Passive native failures never interfere with Focus persistence. */ }
  }
  private fallbackRoundAvailable(): boolean {
    const active = this.focus.active;
    if (this.bridge.globalCheckpointAvailable?.() !== false || !active || active.recoveryRequired ||
        active.session.plan.mode !== "pomodoro" || active.phase?.kind === "focus") return false;
    const lastRound = active.session.segments.filter(segment => segment.kind === "focus").at(-1);
    return Boolean(lastRound && `${active.session.id}:${lastRound.endedAt}` !== this.fallbackRoundAcknowledged);
  }
  private fallbackRoundAcknowledged = "";
  private refreshOrbTheme(): boolean {
    if (!this.nativeOrbWindow) return false;
    const now = Date.now();
    if (now - this.orbThemeCheckedAt < 1200) return false;
    this.orbThemeCheckedAt = now;
    const next = sampleFocusOrbTheme();
    if (JSON.stringify(next) === JSON.stringify(this.orbTheme)) return false;
    this.orbTheme = next;
    return true;
  }

  private async paint(initialize = false, targetsChanged = false, draftChanged = false,
    probe?: FocusStartProbe, branch: "explicit" | "passive" = "passive"): Promise<void> {
    if (!this.window || this.window.isDestroyed()) return;
    const active = this.focus.active; const phase = active?.phase; const lifecycle = this.focus.lifecycle;
    const checkpoint = Boolean(phase?.kind === "focus" && phase.pausedAt === null && phase.smart?.state.kind !== "interrupted" && phase.notified && this.continuedPhase !== phase.startedAt);
    const awaiting = lifecycle === "awaiting";
    const visual = focusVisualState(active,this.bridge.smartTrackingPresentation?.());
    const lastRound = active?.session.segments.filter(s => s.kind === "focus").at(-1);
    // The detached round surface owns completion unless it is unavailable.
    const fallbackCompleted = this.fallbackRoundAvailable();
    const roundCompleted = fallbackCompleted;
    const phaseMinutes = !phase ? 0 : phase.kind === "long-break" ? active?.session.plan.longBreakMinutes : phase.kind === "short-break" ? active?.session.plan.shortBreakMinutes : active?.session.plan.mode === "classic" ? active.session.plan.classicMinutes : active?.session.plan.focusMinutes;
    const prefs = this.bridge.preferences();
    this.refreshOrbTheme();
    const trace = active?.session.plan.mode === "stopwatch" ? stopwatchTrace(this.focus.seconds) : null;
    const todoBudget = active ? todoTimeBudgetView(active.session, this.focus.seconds) : null;
    const orbProgress = trace ? stopwatchOrbProgress(this.focus.seconds, null,
      prefs.stopwatchReferenceMinutes ?? 25) : null;
    const metric = active && this.projectMetric
      && active.session.source.projectId === this.projectMetric.projectId
      && active.session.source.metricId === this.projectMetric.metricId
      ? focusMetricLiveText(this.projectMetric, this.focus.seconds) : "";
    const source = active?.session.source ?? this.draft.source;
    const iconSession = prefs.iconMode === 'default' ? '' : JSON.stringify([active?.session.id, source.projectId]);
    if (iconSession !== this.orbProjectIconSession) {
      this.orbProjectIconSession = iconSession;
      this.orbProjectIcon = "";
      if (iconSession && source.projectId && this.bridge.projectIcon) {
        void this.bridge.projectIcon(source).then(svg => {
          if (this.disposed || this.orbProjectIconSession !== iconSession) return;
          this.orbProjectIcon = svg ?? "";
          void this.paint().catch(() => {});
        }).catch(() => {});
      }
    }
    const launchColors = active ? undefined : readFocusLaunchColors(activeDocument, prefs.launchAccent);
    const payload = { launchColors, todoBudget, ending: this.ending, orbSize: this.nativeOrbSize, orbFollowTheme: prefs.orbFollowTheme !== false, orbAppearance: normalizeFocusOrbAppearance(prefs.orbAppearance), orbProgress: orbProgress?.percent ?? 0, orbProgressHint: orbProgress?.hint ?? '', orbProgressDetail: orbProgress?.detail ?? '', orbProjectIcon: this.orbProjectIcon, iconImage: prefs.iconImage, hasProject: Boolean(active?.session.source.projectId), trace, metric, orbTheme: this.nativeOrbWindow ? this.orbTheme : null, reminder: !this.ending && this.reminder?.sessionId === active?.session.id ? this.reminder?.kind ?? null : null, mode: active?.session.plan.mode ?? null, active: Boolean(active), density: this.density, dockSide: this.dockSide, dark: activeDocument.body.classList.contains("theme-dark"), glyph: prefs.glyph ?? "🍅", fontBody: prefs.fontBody ?? "", fontNumeric: prefs.fontNumeric ?? "", pinIcon: this.bridge.pinIcon?.() ?? "", subject: active?.session.subject ?? "", context: active ? focusSourcePresentation(active.session.source).label : t('focus.noAssociation'), clock: active?.recoveryRequired ? focusTimerDigits(active, active.lastHeartbeatAt) : this.focus.clock, state: lifecycle === "recovering" ? t('focus.recovery') : checkpoint ? t('focus.goalReached') : awaiting ? "" : lifecycle === "paused" ? t('focus.paused') : phase?.kind === "long-break" ? t('focus.longBreak') : phase?.kind === "short-break" ? t('focus.shortBreak') : active?.session.plan.mode === "stopwatch" ? t('focus.stopwatch') : t('focus.working'), roundNumber: roundCompleted ? active!.session.segments.filter(s => s.kind === "focus").length : visual.round, breakAlreadyEnded: fallbackCompleted && !phase && active?.session.segments.at(-1)?.kind !== "focus", roundCompleted, completedSeconds: roundCompleted ? lastRound?.actualSeconds ?? 0 : 0, visualKind: visual.kind, smartFeedback: visual.smartFeedback, smartLabel: visual.smartLabel ? visual.label : "", manualPaused: visual.manualPaused, stateIcon: this.bridge.stateIcon?.(visual.icon) ?? "", roundFallback: this.bridge.globalCheckpointAvailable?.() === false, breakAttention: Date.now() < this.breakAttentionUntil, phaseKind: phase?.kind ?? "focus", phaseMinutes, paused: lifecycle === "paused", break: Boolean(phase && phase.kind !== "focus"), awaiting, recovery: lifecycle === "recovering", checkpoint, topmost: this.pinned, hasContext: Boolean(active?.session.source.todoPath || active?.session.source.projectId), initialize, targetsChanged, draftChanged, draft: this.draft, targets: active ? null : this.targets, error: this.error };
    const script = `window.render(${JSON.stringify(payload)})`;
    if (!probe) await this.waitForRenderer(this.window.webContents.executeJavaScript(script));
    else {
      probe.mark(`float-${branch}-paint-send`);
      try {
        const result = await this.waitForRenderer(Promise.resolve(this.window.webContents.executeJavaScript(script)).then(() => true));
        probe.mark(result ? `float-${branch}-paint-ack` : `float-${branch}-paint-timeout`);
      } catch (error) { probe.mark(`float-${branch}-paint-error`); throw error; }
    }
    if (this.orbDetailWindow && !this.orbDetailWindow.isDestroyed?.()) {
      const details=this.orbDetailWindow;
      const size=focusOrbDetailSize(payload.subject,Boolean(todoBudget),Boolean(payload.smartLabel||payload.manualPaused||payload.recovery||payload.awaiting||payload.roundCompleted));
      let anchorScript="";
      try{
        const current=details.getBounds();
        if(current.width!==size.width||current.height!==size.height){
          const {target,above,anchor}=this.orbDetailPlacement(size);
          details.setBounds({...target,...size},false);
          anchorScript=`window.setPanelAnchor(${JSON.stringify(above?"above":"below")},${anchor});`;
        }
      }catch{/* A transient native geometry failure must not stop the clock. */}
      void Promise.resolve(details.webContents.executeJavaScript(`${anchorScript}window.render(${JSON.stringify(payload)})`)).catch(() => {});
    }
  }
  async offerStopwatchReminder(sessionId: string, kind: StopwatchReminderKind): Promise<boolean> {
    if (this.disposed || !this.isAttentionVisible() || this.focus.active?.session.id !== sessionId) return false;
    const position = this.window?.getPosition?.();
    this.reminder = { sessionId, kind, origin: this.reminder?.origin ??
      (position ? { x: position[0], y: position[1] } : undefined) };
    if (this.density === "sidebar" || this.density === "orb") {
      this.reminderReturnDensity = this.density;
      this.density = "compact";
    }
    await this.applyPresentationChange();
    return true;
  }

  isAttentionVisible(): boolean {
    if (!this.window || this.window.isDestroyed?.() || this.hidden || this.minimized) return false;
    return typeof this.window.isVisible === "function" ? this.window.isVisible() : true;
  }
  notifyBreakComplete(): boolean {
    if (!this.isAttentionVisible()) return false;
    this.breakAttentionUntil = Date.now() + 1200;
    void this.paint();
    return true;
  }
  acknowledgeTarget(): void {
    const phase = this.focus.active?.phase;
    if (phase?.kind !== "focus") return;
    this.continuedPhase = phase.startedAt;
    void this.paint();
  }
  async refreshPresentation(): Promise<void> {
    const preferences = this.bridge.preferences();
    this.dockSide = preferences.dockSide === "left" ? "left" : "right";
    this.lastMiniDensity = resolveFocusMiniDensity(preferences);
    if (this.focus.active && !this.ending && !this.reminder) this.density = this.lastMiniDensity;
    if (this.window && !this.window.isDestroyed()) await this.applyPresentationChange();
    else if (!this.focus.active && preferences.enabled) void this.prepare();
    else await this.paint();
  }
  /** A separate, fixed native surface keeps the 60px orb's geometry immutable. */
  private syncOrbDetailsHover(now = Date.now()): void {
    const win = this.window;
    if (!win || !this.runtime) { this.closeOrbDetailWindow(); return; }
    const eligible = this.nativeOrbWindow && this.density === "orb" && Boolean(this.focus.active)
      && !this.hidden && !this.minimized && !this.ending && !this.nativeMoving
      && Boolean(win && !win.isDestroyed?.() && (win.isVisible?.() ?? true));
    if (this.menuOpen) return;
    if (!eligible) { if (this.orbDetailWindow) this.closeOrbDetailWindow(); return; }
    if(this.focus.active?.phase?.smart?.state.kind==="interrupted"||this.focus.active?.phase?.pausedAt!=null){
      this.orbOutsideAt=null;
      if(this.orbDetailLeavingAt!==null)this.setOrbDetailVisibility(true);
      if(!this.orbDetailWindow)void this.openOrbDetailWindow();
      return;
    }
    try {
      const cursor = this.runtime.screen.getCursorScreenPoint();
      const insideOrb = pointInsideFocusWindow(cursor, win.getBounds());
      const insideDetails = Boolean(this.orbDetailWindow && !this.orbDetailWindow.isDestroyed?.()
        && pointInsideFocusWindow(cursor, this.orbDetailWindow.getBounds()));
      if ((insideOrb || insideDetails) && this.orbDetailLeavingAt !== null) this.setOrbDetailVisibility(true);
      if (insideOrb) {
        this.orbOutsideAt = null;
        this.orbHoveredAt ??= now;
        if (!this.orbDetailWindow && now - this.orbHoveredAt >= 170) void this.openOrbDetailWindow();
      } else if (insideDetails) {
        this.orbOutsideAt = null;
      } else {
        this.orbHoveredAt = null;
        this.orbOutsideAt ??= now;
        const outside = now - this.orbOutsideAt;
        if (outside >= 180 && this.orbDetailLeavingAt === null && this.orbDetailWindow) this.setOrbDetailVisibility(false, now);
        if (this.orbDetailLeavingAt !== null && now - this.orbDetailLeavingAt >= 190) this.closeOrbDetailWindow();
      }
    } catch { this.closeOrbDetailWindow(); }
  }
  private orbDetailPlacement(detailSize:{width:number;height:number}){
    if (!this.window || !this.runtime) throw new Error("Focus window closed");
    const position=this.window.getBounds();
    const area=this.runtime.screen.getDisplayNearestPoint({x:position.x,y:position.y}).workArea;
    const gap=1,below=position.y+position.height+gap,above=below+detailSize.height>area.y+area.height;
    const target=clampFloatPosition({
      x:position.x+(position.width-detailSize.width)/2+14,
      y:above?position.y-detailSize.height-gap:below
    },area,detailSize.width,detailSize.height);
    const anchor=Math.max(16,Math.min(detailSize.width-22,position.x+position.width/2-target.x-3));
    return {target,above,anchor};
  }
  private async openOrbDetailWindow(): Promise<void> {
    if (!this.runtime || this.orbDetailWindow || !this.window || !this.nativeOrbWindow || this.nativeMoving || this.disposed) return;
    try {
      const active = this.focus.active;
      const detailSize=focusOrbDetailSize(active?.session.subject??"",Boolean(active&&todoBudgetEstimate(active.session.source)!==null),
        Boolean(active?.recoveryRequired||!active?.phase||active?.phase?.smart?.state.kind==="interrupted"||active?.phase?.smart?.state.kind==="grace"||active?.phase?.pausedAt!=null));
      const {target}=this.orbDetailPlacement(detailSize);
      const details = new this.runtime.BrowserWindow({
        ...target, ...detailSize, title: t("focus.shell"),
        show: false, frame: false, transparent: true, roundedCorners: false, hasShadow: false,
        resizable: false, maximizable: false, skipTaskbar: true, focusable: true,
        alwaysOnTop: this.pinned, backgroundColor: "#00000000",
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false }
      });
      this.orbDetailWindow = details;
      details.on("closed", () => {
        if (this.orbDetailWindow === details) {
          this.orbDetailWindow = null; this.orbDetailReady = null;
        }
      });
      this.bindNativeContextMenu(details);
      details.webContents.on("will-navigate", (event) => event.preventDefault());
      details.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      this.orbDetailReady = Promise.resolve(details.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(focusOrbDetailHtml())}`)).then(async () => {
        if (this.orbDetailWindow !== details || !this.nativeOrbWindow || this.hidden || this.minimized || this.nativeMoving || this.disposed) return;
        await this.paint();
        if (this.orbDetailWindow === details) {
          const {above,anchor}=this.orbDetailPlacement(details.getBounds());
          await details.webContents.executeJavaScript(`window.setPanelAnchor(${JSON.stringify(above ? "above" : "below")},${anchor})`);
          if (this.orbDetailWindow !== details) return;
          details.showInactive(); this.reapplyTopmost();
          if (this.orbDetailLeavingAt === null) this.setOrbDetailVisibility(true);
        }
      }).catch(() => { if (this.orbDetailWindow === details) this.closeOrbDetailWindow(); });
      await this.orbDetailReady;
    } catch { this.closeOrbDetailWindow(); }
  }
  private setOrbDetailVisibility(visible: boolean, now = Date.now()): void {
    const details = this.orbDetailWindow;
    this.orbDetailLeavingAt = visible ? null : now;
    if (details && !details.isDestroyed?.()) void Promise.resolve(details.webContents.executeJavaScript(`window.setPanelVisibility(${visible})`)).catch(() => {});
  }
  private closeOrbDetailWindow(): void {
    const details = this.orbDetailWindow;
    this.orbDetailWindow = null; this.orbDetailReady = null;
    this.orbHoveredAt = null; this.orbOutsideAt = null; this.orbDetailLeavingAt = null;
    try { if (details && !details.isDestroyed?.()) details.destroy(); } catch { /* Presentation only. */ }
  }
  private syncCompactNativeHover(now = Date.now()): void {
    const win = this.window;
    if (!win || this.disposed || this.menuOpen || win.isDestroyed?.()) return;
    const island = (this.density === "compact" || this.density === "sidebar") && !this.reminder && !this.ending;
    const eligible = island && !this.hidden && !this.minimized && (win.isVisible?.() ?? true);
    let inside = false;
    try {
      if (eligible) {
        const cursor = this.runtime?.screen?.getCursorScreenPoint?.();
        const bounds = win.getBounds?.();
        if (cursor && bounds) inside = pointInsideFocusWindow(cursor, bounds);
      }
    } catch { /* Transient display/window changes must not break the timer. */ }

    // Give the pointer time to cross the boundary while the buttons slide in.
    let next = this.nativeHover;
    if (!eligible) {
      next = false;
      this.nativeHoverOutsideSince = null;
    } else if (inside) {
      this.nativeHoverOutsideSince = null;
      next = true;
    } else if (next) {
      this.nativeHoverOutsideSince ??= now;
      if (now - this.nativeHoverOutsideSince >= 180) {
        next = false;
        this.nativeHoverOutsideSince = null;
      }
    }
    if (next === this.nativeHover) return;
    this.nativeHover = next;
    try {
      void Promise.resolve(win.webContents.executeJavaScript(
        `document.body.classList.toggle("compact-native-hover", ${next})`
      )).catch(() => { /* Window is closing or renderer is reloading. */ });
    } catch { /* Hover is presentation only, never a session mutation. */ }
  }

  private async waitForRenderer<T>(result: Promise<T>): Promise<T | undefined> {
    let timer: number | undefined;
    try {
      return await Promise.race([result, new Promise<undefined>(resolve => {
        timer = window.setTimeout(() => resolve(undefined), 500);
      })]);
    } finally { if (timer !== undefined) window.clearTimeout(timer); }
  }

  private async readRendererCommands(win: BrowserWindow, limit: number): Promise<Record<string, unknown>[]> {
    let pending = this.rendererReads.get(win);
    if (!pending) {
      pending = { sessionId: this.focus.active?.session.id,
        result: Promise.resolve(win.webContents.executeJavaScript(`window.commands.splice(0,${limit})`)).then(rendererCommands).catch(() => []) };
      this.rendererReads.set(win, pending);
    }
    const commands = await this.waitForRenderer(pending.result);
    if (!commands) return [];
    this.rendererReads.delete(win);
    return pending.sessionId === this.focus.active?.session.id && (win === this.window || win === this.orbDetailWindow)
      ? commands : [];
  }

  private async poll(): Promise<void> {
    if (this.busy || !this.window || this.disposed || (this.hidden && !this.focus.active)) return;
    this.busy = true;
    try {
      const sessionId = this.focus.active?.session.id;
      const commands: Record<string, unknown>[] = this.menuCommands.splice(0).filter(command => command.sessionId === sessionId);
      if (!commands.length) {
        const reads = [this.readRendererCommands(this.window, 20)];
        if (!this.nativeMoving && this.orbDetailWindow && !this.orbDetailWindow.isDestroyed?.())
          reads.push(this.readRendererCommands(this.orbDetailWindow, 10));
        commands.push(...(await Promise.all(reads)).flat());
      }
      for (const command of commands) {
        if (command.sessionId && command.sessionId !== this.focus.active?.session.id) continue;
        switch (command.action) {
          case "draft": if (!this.focus.active) {
            this.draft = createFocusLaunchDraft(focusSourceFromCommand(command.source, this.draft.source), String(command.subject), normalizeFocusPlan(isRendererRecord(command.plan) ? command.plan : this.draft.plan));
            // Native dimensions intentionally stay unchanged for draft modes.
          } break;
          case "start": {
            this.draft = createFocusLaunchDraft(focusSourceFromCommand(command.source, this.draft.source), String(command.subject), normalizeFocusPlan(isRendererRecord(command.plan) ? command.plan : this.draft.plan));
            if (await this.focus.start(this.draft.subject, this.draft.source, this.draft.plan, this.bridge.journalMode?.())) {
              await this.bridge.started?.(this.draft.plan);
            }
            break;
          }
          case "recover": this.bridge.recover?.(); break;
          case "checkpoint": this.bridge.checkpoint?.(); break;
          case "round-break":
          case "round-continue": {
            const active = this.focus.active;
            const segment = active?.session.segments.filter(s => s.kind === "focus").at(-1);
            if (active && segment && await this.focus.checkpoint(active.session.id, segment.endedAt, command.action === "round-break" ? "break" : "continue")) this.fallbackRoundAcknowledged = `${active.session.id}:${segment.endedAt}`;
            break;
          }
          case "reminder-size": {
            const height = command.height;
            if (this.reminder && this.reminder.sessionId === sessionId && !this.ending &&
              typeof height === "number" && Number.isFinite(height) && height > 0 && height !== this.reminder.height) {
              this.reminder.height = height;
              this.resize();
            }
            break;
          }
          case "reminder-done":
          case "reminder-snooze":
          case "reminder-break": {
            const reminder = this.reminder;
            if (!reminder || this.focus.active?.session.id !== reminder.sessionId) break;
            this.reminder = null;
            if (this.reminderReturnDensity) { this.density = this.reminderReturnDensity; this.reminderReturnDensity = null; }
            await this.applyPresentationChange(reminder.origin);
            await this.bridge.reminderAction?.(reminder.sessionId, reminder.kind, command.action === "reminder-snooze" ? "snooze" : command.action === "reminder-break" ? "break" : "done");
            break;
          }
          case "pause": if (!this.ending) await this.focus.pauseResume(); break;
          case "next": await this.focus.nextPhase(); this.continuedPhase = null; break;
          case "continue": this.continuedPhase = this.focus.active?.phase?.startedAt ?? null; break;
          case "end":
          case "end-form": // Older renderers may still enqueue this action; end immediately.
            if (!this.focus.active || this.ending || this.focus.lifecycle === "recovering") break;
            this.ending = true;
            try { await this.bridge.end(typeof command.note === "string" ? command.note.slice(0, 500) : ""); }
            finally { this.ending = false; }
            break;
          case "context": this.bridge.context(); break;
          case "settings": await this.bridge.openSettings?.(); break;
          case "smart-focus": this.bridge.editSmartFocus?.(); break;
          case "hide": this.hidden = true; this.forceVisible = false; this.window.hide(); break;
          case "pin": this.pinned = !this.pinned; this.reapplyTopmost(); break;
          case "minimize": this.minimized = true; this.window.minimize(); break;
          case "compact": await this.chooseTimer("compact"); break;
          case "sidebar": await this.chooseTimer("sidebar"); break;
          case "orb": await this.chooseTimer("orb"); break;
          case "dock-left": await this.chooseTimer("sidebar", "left"); break;
          case "dock-right": await this.chooseTimer("sidebar", "right"); break;
        }
      }
      if (commands.length) this.error = "";
      if (commands.length || (!this.nativeMoving && this.refreshOrbTheme())) await this.paint();
    } catch (error) { this.error = error instanceof Error ? error.message : String(error); await this.paint().catch(()=>{}); }
    finally { this.busy = false; }
  }
  private stopWindowPolling(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    if (this.hoverTimer !== null) window.clearInterval(this.hoverTimer);
    this.timer = this.hoverTimer = null;
    this.nativeHover = false;
    this.nativeHoverOutsideSince = null;
  }
  private destroyNativeWindow(): void {
    this.closeOrbDetailWindow();
    this.nativeMoving = false;
    this.menuOpen = false;
    this.nativeOrbWindow = false;
    this.screenCleanup?.(); this.screenCleanup = null;
    if (this.positionSettleTimer) window.clearTimeout(this.positionSettleTimer);
    this.positionSettleTimer = null;
    this.stopWindowPolling();
    const win = this.window;
    this.window = null;
    this.ready = null;
    try { if (win && !win.isDestroyed?.()) win.destroy(); } catch { /* Renderer teardown must remain best-effort. */ }
  }
  private preferredSessionDensity(): FocusFloatDensity {
    return this.lastMiniDensity;
  }
  private async chooseTimer(density: FocusMiniDensity, dockSide?: FocusFloatDockSide): Promise<void> {
    if (!this.focus.active || this.ending) return;
    if (dockSide) this.dockSide = dockSide;
    this.lastMiniDensity = this.returnDensity = density;
    this.bridge.savePresentation?.({ density, lastMiniDensity: density, dockSide: this.dockSide });
    if (this.reminder) {
      this.reminderReturnDensity = density === "compact" ? null : density;
      return;
    }
    this.density = density;
    await this.applyPresentationChange();
    if (dockSide) this.dockToSide(dockSide);
  }
  private dockToSide(side: FocusFloatDockSide): void {
    if (!this.runtime || !this.window || this.window.isDestroyed()) return;
    const [x, y] = this.window.getPosition();
    const bounds = this.window.getContentBounds?.();
    const width = bounds?.width ?? 62;
    const height = bounds?.height ?? 360;
    const area = this.runtime.screen.getDisplayNearestPoint({ x, y }).workArea;
    const position = dockFloatPosition(area, width, height, side, y);
    this.window.setPosition(position.x, position.y);
  }
  private bindNativeContextMenu(win: BrowserWindow): void {
    const open = () => this.openContextMenu(win);
    const vm = this.runtime?.require?.("node:vm");
    if (vm?.compileFunction) {
      // Obsidian holds an Electron remote proxy. Suppress the Windows menu
      // synchronously in the window's process before notifying this renderer.
      // The compiled source is static; no session or runtime values are interpolated.
      const wire = vm.compileFunction(
        "win.on('system-context-menu', event => { event.preventDefault(); open(); });",
        ["win", "open"]
      ) as (window: BrowserWindow, onOpen: () => void) => void;
      wire(win, open);
    } else {
      win.on("system-context-menu", (event: { preventDefault(): void }) => { event.preventDefault(); open(); });
    }
    win.webContents.on("context-menu", () => this.openContextMenu(win));
  }
  private openContextMenu(win: BrowserWindow): void {
    const active = this.focus.active;
    const Menu = this.runtime?.Menu;
    if (!active || this.ending || this.menuOpen || win.isDestroyed?.() || !Menu?.buildFromTemplate ||
        (win !== this.window && win !== this.orbDetailWindow)) return;
    const phase = active.phase;
    const lifecycle = this.focus.lifecycle;
    const recovering = lifecycle === "recovering";
    const awaiting = lifecycle === "awaiting";
    const fallbackRound = this.fallbackRoundAvailable();
    const checkpoint = Boolean(phase?.kind === "focus" && phase.pausedAt === null &&
      phase.smart?.state.kind !== "interrupted" && phase.notified && this.continuedPhase !== phase.startedAt);
    const enqueue = (action: string) => this.menuCommands.push({ sessionId: active.session.id, action });
    const item = (label: string, action: string) => ({ label, click: () => enqueue(action) });
    const template: MenuItemConstructorOptions[] = [
      ...([[t("focus.horizontal"), "compact"], [t("focus.vertical"), "sidebar"], [t("focus.circle"), "orb"]] as const)
        .map(([label, action]) => ({ ...item(label, action), type: "radio" as const, checked: this.density === action })),
      { type: "separator" },
      ...(recovering ? [item(t("focus.recover"), "recover")] : [
        ...(checkpoint ? [item(t("focus.roundContinue"), "continue")] : []),
        fallbackRound ? item(t("focus.continue"), "round-continue") :
          awaiting ? item(t("focus.continue"), "next") : item(phase?.pausedAt != null ? t("focus.continue") : t("focus.pause"), "pause"),
        ...(fallbackRound ? phase ? [] : [{ ...item(t("focus.startRest"), "round-break"),
          enabled: active.session.segments.at(-1)?.kind === "focus" }] : !awaiting ? [item(checkpoint ? t("focus.startRest") : phase?.kind === "focus" ? t("focus.rest") : t("focus.skipBreak"), "next")] : []),
        ...(!fallbackRound && active.session.segments.some(segment => segment.kind === "focus") ? [item(t("focus.viewRound"), "checkpoint")] : []),
        item(t("focus.endFocus"), "end")
      ]),
      { type: "separator" },
      ...(!recovering && this.bridge.editSmartFocus ? [item(t("focus.sessionRules"), "smart-focus")] : []),
      item(t("focus.settings"), "settings"),
      { type: "separator" },
      { ...item(t("focus.alwaysOnTop"), "pin"), type: "checkbox", checked: this.pinned },
      ...(active.session.source.todoPath || active.session.source.projectId ? [item(t("focus.openContext"), "context")] : [])
    ];
    this.menuOpen = true;
    try {
      Menu.buildFromTemplate(template).popup({ window: win, callback: () => { this.menuOpen = false; } });
    } catch { this.menuOpen = false; }
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true; this.unsubscribe();
    this.hostLifecycleCleanup?.(); this.hostLifecycleCleanup = null;
    this.destroyNativeWindow();
    this.releaseAwake?.(); this.releaseAwake = null;
  }
}

function focusSourceFromCommand(input: unknown, fallback: FocusSource): FocusSource {
  if (!input || typeof input !== "object") return fallback;
  const kind = (input as { kind?: unknown }).kind;
  if (kind !== "free" && kind !== "todo" && kind !== "project" && kind !== "weekly-focus") return fallback;
  return structuredClone(input as FocusSource);
}

export function resolveFocusMiniDensity(preferences: Pick<FloatPreferences, "lastMiniDensity" | "density" | "defaultDensity">): FocusMiniDensity {
  return [preferences.lastMiniDensity, preferences.density, preferences.defaultDensity]
    .find((value): value is FocusMiniDensity => value === "compact" || value === "sidebar" || value === "orb") ?? "compact";
}
