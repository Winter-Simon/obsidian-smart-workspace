import { focusVisualState, focusSourcePresentation } from "./presentation";
import type { FocusController } from "./controller";
import { normalizeFocusPlan, type FocusPlan, type FocusSource } from "./types";
import { createFocusLaunchDraft, type FocusLaunchDraft, type FocusTargetGroups } from "./launch-model";
import { focusRoundNumber } from "./time";
import { keepDesktopOwnerAwake } from "../utils/desktop-awake";
import { stopwatchTrace, type StopwatchReminderKind } from "./time-trace";
import { effectiveSeconds } from "./time";
import { focusMetricLiveText, type FocusMetricSnapshot } from "./metric-preview";

export type FocusFloatDensity = "standard" | "compact" | "sidebar";
export type FocusFloatDockSide = "left" | "right";
export interface FloatPreferences { enabled: boolean; topmost: boolean; rememberPosition: boolean; position?: { x: number; y: number }; density?: FocusFloatDensity; dockSide?: FocusFloatDockSide; glyph?: string; fontDisplay?: string; fontCjk?: string; fontLatin?: string; }
export interface FloatBridge {
  preferences(): FloatPreferences;
  plan(): FocusPlan;
  pinIcon?(): string;
  stateIcon?(icon: string): string;
  checkpoint?(): void;
  globalCheckpointAvailable?(): boolean;
  projectMetricSnapshot?(source: FocusSource): Promise<FocusMetricSnapshot | null>;
  savePosition(position: { x: number; y: number }): void;
  savePresentation?(presentation: { density: FocusFloatDensity; dockSide: FocusFloatDockSide }): void;
  fallback(draft: FocusLaunchDraft, targets?: FocusTargetGroups | null): void;
  end(note: string): Promise<void>;
  context(): void;
  started?(plan: FocusPlan): Promise<void>;
  reminderAction?(sessionId: string, kind: StopwatchReminderKind, action: "done" | "snooze" | "break"): Promise<void>;
}

import { FOCUS_FLOAT_HTML } from "./desktop-view";
export { FOCUS_FLOAT_HTML } from "./desktop-view";

export const FOCUS_FLOAT_WINDOW_TITLE = "Smart WorkSpace · 专注";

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

function resolveFocusDesktopRuntime(): any {
  if (typeof window === "undefined") return null;
  const require = (window as unknown as { require?: (id: string) => any }).require;
  const electron = require?.("electron");
  return electron?.remote ?? require?.("@electron/remote") ?? null;
}

/** Destroy native Focus windows orphaned by a vault/plugin renderer reload. */
export function destroyOrphanedFocusWindows(runtime: any = resolveFocusDesktopRuntime()): number {
  const windows = runtime?.BrowserWindow?.getAllWindows?.() ?? [];
  let destroyed = 0;
  for (const win of windows) {
    try {
      if (win?.isDestroyed?.()) continue;
      if (win?.getTitle?.() !== FOCUS_FLOAT_WINDOW_TITLE) continue;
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

/** New sessions begin flush with the work-area top, retaining horizontal placement. */
export function compactTopPosition(area: { x: number; y: number; width: number; height: number }, width: number, x: number): { x: number; y: number } {
  return { x: Math.round(Math.max(area.x, Math.min(x, area.x + Math.max(0, area.width - width)))), y: Math.round(area.y) };
}

type FocusIsland = "compact" | "sidebar";
type FloatRect = { x: number; y: number; width: number; height: number };

/** Deliberate corner-grip resize, not the OS frameless edge hit zone. */
export function manualFocusIslandBounds(
  density: FocusIsland, side: FocusFloatDockSide, start: FloatRect,
  from: { x: number; y: number }, to: { x: number; y: number }, area: FloatRect
): FloatRect {
  const rightAnchor = density === "sidebar" && side === "right";
  const right = start.x + start.width;
  const width = Math.round(Math.max(density === "compact" ? Math.min(300, area.width) : Math.min(62, area.width),
    Math.min(rightAnchor ? right - area.x : area.x + area.width - start.x,
      start.width + (rightAnchor ? from.x - to.x : to.x - from.x))));
  const height = Math.round(Math.max(Math.min(density === "sidebar" ? 300 : 62, area.height),
    Math.min(area.y + area.height - start.y, start.height + to.y - from.y)));
  return { x: rightAnchor ? right - width : start.x, y: start.y, width, height };
}

/** Electron owns only window geometry. FocusController owns all session mutations/time. */
export class FocusDesktopFloat {
  private window: any = null;
  private runtime: any = null;
  private ready: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private hoverTimer: ReturnType<typeof setInterval> | null = null;
  private resizeTimer: ReturnType<typeof setInterval> | null = null;
  private resizeQueryBusy = false;
  private resizeGesture: { id: number; startedAt: number; density: FocusIsland; side: FocusFloatDockSide; bounds: FloatRect; from: { x: number; y: number }; area: FloatRect } | null = null;
  private islandSizes: Record<FocusIsland, { width: number; height: number }> = {
    compact: { width: 300, height: 62 }, sidebar: { width: 62, height: 300 }
  };
  private nativeHover = false;
  private nativeHoverShownAt = 0;
  private nativeHoverOutsideSince: number | null = null;
  private busy = false;
  private disposed = false;
  private density: FocusFloatDensity | "expanded" = "standard";
  private dockSide: FocusFloatDockSide = "right";
  private returnDensity: FocusFloatDensity = "standard";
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
  private checkpointPhase: number | null = null;
  private breakAttentionUntil = 0;
  private reminder: { sessionId: string; kind: StopwatchReminderKind } | null = null;
  private reminderReturnDensity: FocusFloatDensity | "expanded" | null = null;
  private releaseAwake: (() => void) | null = null;
  private hostLifecycleCleanup: (() => void) | null = null;
  private positionSettleTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSavedPosition = "";
  private unsubscribe: () => void;
  private focus: FocusController;
  private bridge: FloatBridge;
  constructor(focus: FocusController, bridge: FloatBridge) {
    this.focus = focus; this.bridge = bridge;
    this.draft = createFocusLaunchDraft({ kind: "free" }, "", bridge.plan());
    const preferences = bridge.preferences();
    this.pinned = preferences.topmost;
    this.density = normalizePreferredDensity(preferences.density);
    this.returnDensity = this.density;
    this.dockSide = preferences.dockSide === "left" ? "left" : "right";
    this.unsubscribe = focus.subscribe(() => { void this.update(); });
    this.hostLifecycleCleanup = bindFocusHostLifecycleCleanup(() => this.destroyNativeWindow());
  }
  async show(source: FocusSource = { kind: "free" }, subject = "", targets?: FocusTargetGroups, force = false): Promise<boolean> {
    if (!this.focus.active) this.targets = targets ? structuredClone(targets) : null;
    if (!this.focus.active && (targets || subject || source.kind !== "free" || !this.draft.subject)) this.draft = createFocusLaunchDraft(source, subject, this.bridge.plan());
    if (!this.bridge.preferences().enabled && !force) return false;
    if (force) this.forceVisible = true;
    if (!this.focus.active) this.density = "standard";
    else if (!this.sessionId) this.density = "compact";
    this.dockSide = this.bridge.preferences().dockSide === "left" ? "left" : "right";
    this.ending = false; this.hidden = false;
    try { await this.ensureWindow(); await this.paint(true); this.resize(); if (this.window.isMinimized?.()) this.window.restore(); this.minimized = false; this.window.show(); this.reapplyTopmost(); this.window.focus(); return true; }
    catch {
      this.forceVisible = false;
      if (!force) { this.bridge.fallback(structuredClone(this.draft), this.targets ? structuredClone(this.targets) : null); return true; }
      return false;
    }
  }
  private async ensureWindow(): Promise<void> {
    if (this.disposed) throw new Error("Float disposed");
    if (this.ready) return this.ready;
    this.ready = (async () => {
      this.runtime = resolveFocusDesktopRuntime();
      if (!this.runtime?.BrowserWindow) throw new Error("Native window unavailable");
      // Obsidian otherwise throttles its renderer timers when another app is
      // foreground. The native view owns no clock; keep the canonical owner awake.
      this.releaseAwake ??= keepDesktopOwnerAwake(this.runtime.getCurrentWebContents?.());
      const prefs = this.bridge.preferences();
      const area = this.runtime.screen.getDisplayNearestPoint(this.runtime.screen.getCursorScreenPoint()).workArea;
      const position = prefs.rememberPosition ? prefs.position : undefined;
      const monitor = position ? this.runtime.screen.getDisplayNearestPoint(position).workArea : area;
      const win = new this.runtime.BrowserWindow({ ...clampFloatPosition(position, monitor, 300, 62), title: FOCUS_FLOAT_WINDOW_TITLE, width: 300, height: 62, show: false, frame: false, resizable: true, maximizable: true, skipTaskbar: false, alwaysOnTop: this.pinned, backgroundColor: "#fbfaff", webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } });
      this.window = win;
      win.on("show", () => this.reapplyTopmost());
      win.on("restore", () => { this.minimized = false; this.reapplyTopmost(); });
      win.on("minimize", () => { this.minimized = true; });
      win.on("blur", () => { this.endManualResize(); });
      win.on("unmaximize", () => { this.resize(); this.reapplyTopmost(); });
      this.screenCleanup?.();
      const screen = this.runtime.screen;
      const displayChanged = () => { if (this.window === win && !win.isDestroyed()) { this.resize(); this.reapplyTopmost(); } };
      for (const event of ["display-metrics-changed", "display-removed", "display-added"]) screen.on?.(event, displayChanged);
      this.screenCleanup = () => { for (const event of ["display-metrics-changed", "display-removed", "display-added"]) screen.removeListener?.(event, displayChanged); };
      win.on("closed", () => {
        if (this.window !== win) return;
        this.endManualResize();
        this.window = null; this.ready = null; this.screenCleanup?.(); this.screenCleanup = null;
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        if (this.hoverTimer) clearInterval(this.hoverTimer);
        this.hoverTimer = null;
        this.nativeHover = false;
        this.nativeHoverShownAt = 0;
        this.nativeHoverOutsideSince = null;
      });
      win.on("close", (event: any) => { if (!this.disposed) { event.preventDefault(); this.hidden = true; this.forceVisible = false; win.hide(); } });
      const settlePosition = () => {
        if (this.positionSettleTimer) clearTimeout(this.positionSettleTimer);
        this.positionSettleTimer = null;
        if (this.window !== win || win.isDestroyed()) return;
        const [x, y] = win.getPosition();
        const bounds = win.getContentBounds?.();
        const width = bounds?.width ?? (this.density === "sidebar" ? this.islandSizes.sidebar.width : this.density === "compact" ? this.islandSizes.compact.width : 560);
        const height = bounds?.height ?? (this.density === "sidebar" ? this.islandSizes.sidebar.height : this.density === "compact" ? this.islandSizes.compact.height : 224);
        const area = this.runtime.screen.getDisplayNearestPoint({ x, y }).workArea;
        const position = clampFloatPosition({ x, y }, area, width, height);
        if (x !== position.x || y !== position.y) win.setPosition(position.x, position.y);
        if (this.bridge.preferences().rememberPosition) {
          const key = `${position.x},${position.y}`;
          if (key !== this.lastSavedPosition) {
            this.lastSavedPosition = key;
            this.bridge.savePosition(position);
          }
        }
      };
      const schedulePositionSettle = () => {
        if (this.resizeGesture) return; // Avoid settings writes and clamp jitter during resizing.
        if (this.positionSettleTimer) clearTimeout(this.positionSettleTimer);
        this.positionSettleTimer = setTimeout(settlePosition, 120);
      };
      // Keep the float on-screen without magnetic edge snapping. Continuous move
      // events are debounced so dragging cannot trigger settings writes at frame rate.
      win.on("move", schedulePositionSettle);
      win.on("moved", schedulePositionSettle);
      win.webContents.on("will-navigate", (event: any) => event.preventDefault());
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("render-process-gone", () => { win.destroy(); this.window = null; this.ready = null; if (this.timer) clearInterval(this.timer); this.timer = null; });
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(FOCUS_FLOAT_HTML)}`);
      if (this.disposed) { win.destroy(); return; }
      this.timer = setInterval(() => void this.poll(), 100);
      // Whole-card hover (including the vertical island) is a DOM projection.
      // OS drag regions suppress :hover; native cursor bounds drive controls.
      this.hoverTimer = setInterval(() => this.syncCompactNativeHover(), 70);
    })().catch(error => { this.window?.destroy(); this.window = null; this.ready = null; throw error; });
    return this.ready;
  }
  private reapplyTopmost(): void {
    if (!this.window || this.window.isDestroyed()) return;
    try { this.window.setAlwaysOnTop(this.pinned, this.pinned && typeof process !== "undefined" && process.platform === "win32" ? "pop-up-menu" : "normal"); }
    catch { this.window.setAlwaysOnTop(this.pinned); }
  }
  private resize(): void {
    if (this.window?.isMaximized?.()) {
      if (this.focus.active && (this.density === "compact" || this.density === "sidebar")) this.window.unmaximize?.();
      else return;
    }
    // Launcher mode changes are entirely local UI work: one stable envelope
    // prevents a delayed host resize from hitching Classic/Pomodoro/Stopwatch.
    const phase = this.focus.active?.phase;
    const checkpoint = Boolean(!this.ending && phase?.kind === "focus" && phase.notified && this.continuedPhase !== phase.startedAt);
    const [x,y] = this.window.getPosition();
    const area = this.runtime.screen.getDisplayNearestPoint({x,y}).workArea;
    const launcher = { width: Math.min(650, Math.max(1, area.width - 24)), height: Math.min(565, Math.max(1, area.height - 24)) };
    const bounds = !this.focus.active ? launcher : this.density === "compact" ? this.islandSizes.compact : this.density === "sidebar" ? this.islandSizes.sidebar : checkpoint ? { width: 520, height: 190 } : this.ending ? { width: 500, height: 220 } : this.density === "expanded" ? { width: 560, height: 250 } : { width: 560, height: 224 }; const width = Math.min(bounds.width, area.width); const height = Math.min(bounds.height + (this.reminder && this.focus.active && !this.ending ? 112 : 0), area.height);
    // Apply native minimums before every shape transition. Leaving the launcher
    // minimum in place would prevent shrinking back to the 300×62 Focus island.
    // The whole island remains a native drag surface. Its dedicated corner grip
    // performs deliberate resizing while OS edge resizing stays disabled.
    const island = Boolean(this.focus.active && (this.density === "compact" || this.density === "sidebar") && !this.reminder);
    if (this.window.setMinimumSize) this.window.setMinimumSize(
      !this.focus.active ? Math.min(610, launcher.width) : island ? Math.min(this.density === "compact" ? 300 : 62, area.width) : 62,
      !this.focus.active ? Math.min(560, launcher.height) : island ? Math.min(this.density === "sidebar" ? 300 : 62, area.height) : 62
    );
    if (this.window.setResizable) this.window.setResizable(!island);
    if (this.window.setMaximizable) this.window.setMaximizable(!island);
    if (this.window.setContentSize) this.window.setContentSize(width, height); else this.window.setSize(width, height);
    const actual = this.window.getContentBounds?.();
    if (actual && (Math.abs(actual.width - width) > 1 || Math.abs(actual.height - height) > 1)) throw new Error("专注窗口尺寸未正确应用。");
    const next = clampFloatPosition({x,y}, area, width, height); this.window.setPosition(next.x,next.y);
  }

  private beginManualResize(command: { id?: number; x?: number; y?: number }): void {
    if (!this.window || this.disposed || !this.focus.active || this.reminder ||
        (this.density !== "compact" && this.density !== "sidebar")) return;
    const from = { x: Number(command.x), y: Number(command.y) };
    const bounds = this.window.getBounds?.();
    if (!bounds || !Number.isFinite(from.x) || !Number.isFinite(from.y) || !Number.isInteger(command.id)) return;
    this.endManualResize();
    if (this.positionSettleTimer) clearTimeout(this.positionSettleTimer);
    this.positionSettleTimer = null;
    const area = this.runtime.screen.getDisplayNearestPoint({x:bounds.x,y:bounds.y}).workArea;
    this.resizeGesture = { id:Number(command.id), startedAt:Date.now(), density:this.density, side:this.dockSide, bounds, from, area };
    // Pointer capture in the renderer controls the drag lifetime. The native
    // host must not extrapolate the OS cursor after mouseup outside the window.
    this.resizeTimer = setInterval(() => void this.pollManualResize(), 33);
    void this.pollManualResize();
  }

  private async pollManualResize(): Promise<void> {
    if (!this.resizeGesture || this.resizeQueryBusy || !this.window) return;
    const gesture = this.resizeGesture;
    if (Date.now() - gesture.startedAt > 12000) { this.endManualResize(); return; }
    this.resizeQueryBusy = true;
    try {
      const state = await this.window.webContents.executeJavaScript("window.focusResizeState");
      if (this.resizeGesture !== gesture) return; // No stale reply may resume a released drag.
      if (!state?.active || state.id !== gesture.id) { this.endManualResize(); return; }
      this.applyManualResize({ x:Number(state.x), y:Number(state.y) });
    } catch { if (this.resizeGesture === gesture) this.endManualResize(); }
    finally { this.resizeQueryBusy = false; }
  }

  private applyManualResize(cursor: { x: number; y: number }): void {
    const gesture = this.resizeGesture;
    if (!gesture || !Number.isFinite(cursor.x) || !Number.isFinite(cursor.y) || !this.window || this.window.isDestroyed?.()) return;
    if (this.density !== gesture.density || this.hidden || this.minimized) { this.endManualResize(); return; }
    const next = manualFocusIslandBounds(gesture.density, gesture.side, gesture.bounds, gesture.from, cursor, gesture.area);
    const current = this.window.getBounds?.();
    if (current && current.x === next.x && current.y === next.y &&
        current.width === next.width && current.height === next.height) return;
    this.window.setBounds?.(next);
    this.islandSizes[gesture.density] = { width:next.width, height:next.height };
  }

  private endManualResize(command?: { id?: number; x?: number; y?: number }): void {
    if (this.resizeGesture && command?.id !== undefined && command.id !== this.resizeGesture.id) return;
    const hadGesture = Boolean(this.resizeGesture);
    if (this.resizeGesture && Number.isFinite(command?.x) && Number.isFinite(command?.y)) {
      this.applyManualResize({ x:Number(command!.x), y:Number(command!.y) });
    }
    if (this.resizeTimer) clearInterval(this.resizeTimer);
    this.resizeTimer = null;
    this.resizeGesture = null;
    // Persist the final position once; intermediate setBounds events never save.
    const win = this.window;
    if (hadGesture && win && !win.isDestroyed?.() && this.bridge.preferences().rememberPosition) {
      const position = win.getPosition?.();
      if (position) {
        const key = position.join(",");
        if (key !== this.lastSavedPosition) {
          this.lastSavedPosition = key;
          this.bridge.savePosition({ x:position[0], y:position[1] });
        }
      }
    }
  }
  private async update(): Promise<void> {
    const active = this.focus.active;
    if (!active) { if (this.sessionId) { this.sessionId = ""; this.forceVisible = false; this.window?.hide(); } return; }
    if ((!this.bridge.preferences().enabled && !this.forceVisible) || this.disposed) { this.window?.hide(); return; }
    const isNew = active.session.id !== this.sessionId;
    if (isNew) { this.projectMetric = null; this.reminder = null; this.reminderReturnDensity = null; this.sessionId = active.session.id; this.hidden = false; this.density = "compact"; this.returnDensity = "compact"; this.islandSizes = {compact:{width:300,height:62},sidebar:{width:62,height:300}}; this.dockSide = this.bridge.preferences().dockSide === "left" ? "left" : "right"; this.ending = false; this.continuedPhase = null; this.checkpointPhase = null; this.breakAttentionUntil = 0; }
    try {
      const recreated = !this.window;
      await this.ensureWindow();
      if (this.disposed || !this.focus.active) return;
      const phase = this.focus.active.phase;
      const checkpoint = phase?.kind === "focus" && phase.notified && this.checkpointPhase !== phase.startedAt;
      if (checkpoint) { this.checkpointPhase = phase.startedAt; if (this.density !== "sidebar") this.density = "expanded"; }
      await this.paint(recreated);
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
      if (isNew || recreated || checkpoint) {
        // A maximized launcher must return to an actual compact OS window.
        if (isNew && this.window.isMaximized?.()) this.window.unmaximize?.();
        this.resize();
        if (isNew && this.density === "compact") {
          const [x, y] = this.window.getPosition();
          const area = this.runtime.screen.getDisplayNearestPoint({ x, y }).workArea;
          const top = compactTopPosition(area, this.islandSizes.compact.width, x);
          this.window.setPosition(top.x, top.y);
        }
        if (!this.hidden && !this.minimized) this.window.showInactive();
      }
    } catch { /* Passive native failures never interfere with Focus persistence. */ }
  }
  private fallbackRoundAcknowledged = "";
  private async paint(initialize = false): Promise<void> {
    if (!this.window || this.window.isDestroyed()) return;
    const active = this.focus.active; const phase = active?.phase; const lifecycle = this.focus.lifecycle;
    const checkpoint = Boolean(phase?.kind === "focus" && phase.pausedAt === null && phase.notified && this.continuedPhase !== phase.startedAt);
    const awaiting = lifecycle === "awaiting";
    const visual = focusVisualState(active);
    const lastRound = active?.session.segments.filter(s => s.kind === "focus").at(-1);
    const roundKey = lastRound ? `${active!.session.id}:${lastRound.endedAt}` : "";
    const fallbackCompleted = Boolean(this.bridge.globalCheckpointAvailable?.() === false && active?.session.plan.mode === "pomodoro" && !active.recoveryRequired && phase?.kind !== "focus" && lastRound && roundKey !== this.fallbackRoundAcknowledged);
    // The global checkpoint owns the completion CTA. The native Standard
    // projection stays quiet while that detached surface is available; only
    // the explicit fallback keeps the local checkpoint controls visible.
    const roundCompleted = fallbackCompleted;
    const phaseMinutes = !phase ? 0 : phase.kind === "long-break" ? active?.session.plan.longBreakMinutes : phase.kind === "short-break" ? active?.session.plan.shortBreakMinutes : active?.session.plan.mode === "classic" ? active.session.plan.classicMinutes : active?.session.plan.focusMinutes;
    const prefs = this.bridge.preferences();
    const trace = active?.session.plan.mode === "stopwatch" ? stopwatchTrace(this.focus.seconds) : null;
    const metric = active && this.projectMetric
      && active.session.source.projectId === this.projectMetric.projectId
      && active.session.source.metricId === this.projectMetric.metricId
      ? focusMetricLiveText(this.projectMetric, effectiveSeconds(active, Date.now())) : "";
    const payload = { trace, metric, reminder: !this.ending && this.reminder?.sessionId === active?.session.id ? this.reminder?.kind ?? null : null, mode: active?.session.plan.mode ?? null, active: Boolean(active), density: this.density, dockSide: this.dockSide, dark: document.body.classList.contains("theme-dark"), glyph: prefs.glyph ?? "🍅", fontDisplay: prefs.fontDisplay ?? "", fontCjk: prefs.fontCjk ?? "", fontLatin: prefs.fontLatin ?? "", pinIcon: this.bridge.pinIcon?.() ?? "", subject: active?.session.subject ?? "", context: active ? focusSourcePresentation(active.session.source).label : "自由专注", clock: this.focus.clock, state: lifecycle === "recovering" ? "请在 Obsidian 确认中断恢复" : checkpoint ? "目标已到 · 仍在计时" : awaiting ? "" : lifecycle === "paused" ? "暂停中" : phase?.kind === "long-break" ? "长休息" : phase?.kind === "short-break" ? "短休息" : active?.session.plan.mode === "stopwatch" ? "正向" : "专注中", roundNumber: roundCompleted ? active!.session.segments.filter(s => s.kind === "focus").length : visual.round, breakAlreadyEnded: fallbackCompleted && !phase && active?.session.segments.at(-1)?.kind !== "focus", roundCompleted, completedSeconds: roundCompleted ? lastRound?.actualSeconds ?? 0 : 0, visualKind: visual.kind, stateIcon: this.bridge.stateIcon?.(visual.icon) ?? "", roundFallback: this.bridge.globalCheckpointAvailable?.() === false, breakAttention: Date.now() < this.breakAttentionUntil, phaseKind: phase?.kind ?? "focus", phaseMinutes, paused: lifecycle === "paused", break: Boolean(phase && phase.kind !== "focus"), awaiting, recovery: lifecycle === "recovering", checkpoint, topmost: this.pinned, hasContext: Boolean(active?.session.source.todoPath || active?.session.source.projectId), initialize, draft: this.draft, targets: active ? null : this.targets, error: this.error };
    await this.window.webContents.executeJavaScript(`window.render(${JSON.stringify(payload)})`);
  }
  async offerStopwatchReminder(sessionId: string, kind: StopwatchReminderKind): Promise<boolean> {
    if (this.disposed || !this.isAttentionVisible() || this.focus.active?.session.id !== sessionId) return false;
    this.reminder = { sessionId, kind };
    if (this.density === "sidebar") {
      this.reminderReturnDensity = this.density;
      this.density = "compact";
    }
    this.resize();
    await this.paint();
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
    if (this.focus.active && !this.ending && this.density !== "expanded") this.density = normalizePreferredDensity(preferences.density);
    if (this.window && !this.window.isDestroyed()) this.resize();
    await this.paint();
  }
  private syncCompactNativeHover(now = Date.now()): void {
    if (this.resizeGesture) return; // Avoid redundant renderer IPC while dragging the corner.
    const win = this.window;
    if (!win || this.disposed || win.isDestroyed?.()) return;
    const eligible = (this.density === "compact" || this.density === "sidebar")
      && !this.hidden && !this.minimized && (win.isVisible?.() ?? true);
    let inside = false;
    try {
      if (eligible) {
        const cursor = this.runtime?.screen?.getCursorScreenPoint?.();
        const bounds = win.getBounds?.();
        if (cursor && bounds) inside = pointInsideFocusWindow(cursor, bounds);
      }
    } catch { /* Transient display/window changes must not break the timer. */ }

    // Native OS drag surfaces suppress reliable DOM :hover. Use exactly one
    // presentation owner, with a minimum 3-second dwell and a fresh 3-second
    // leave grace. A transient excursion during window movement cannot flicker.
    let next = this.nativeHover;
    if (!eligible) {
      next = false;
      this.nativeHoverShownAt = 0;
      this.nativeHoverOutsideSince = null;
    } else if (inside) {
      this.nativeHoverOutsideSince = null;
      if (!next) {
        next = true;
        this.nativeHoverShownAt = now;
      }
    } else if (next) {
      this.nativeHoverOutsideSince ??= now;
      if (now - this.nativeHoverOutsideSince >= 3000
          && now - this.nativeHoverShownAt >= 3000) {
        next = false;
        this.nativeHoverShownAt = 0;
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

  private async poll(): Promise<void> {
    if (this.busy || !this.window || this.disposed) return;
    this.busy = true;
    try {
      const commands = await this.window.webContents.executeJavaScript("window.commands.splice(0,20)");
      for (const command of commands) {
        switch (command.action) {
          case "resize-start": this.beginManualResize(command); break;
          case "resize-end": this.endManualResize(command); break;
          case "resize-step": {
            const win = this.window;
            if (!win || !this.focus.active || (this.density !== "compact" && this.density !== "sidebar")) break;
            const bounds = win.getBounds?.();
            if (!bounds) break;
            const area = this.runtime.screen.getDisplayNearestPoint({x:bounds.x,y:bounds.y}).workArea;
            const next = manualFocusIslandBounds(this.density, this.dockSide, bounds,
              {x:0,y:0}, {x:Number(command.dx)||0,y:Number(command.dy)||0}, area);
            win.setBounds?.(next);
            this.islandSizes[this.density] = {width:next.width,height:next.height};
            break;
          }
          case "draft": if (!this.focus.active) {
            this.draft = createFocusLaunchDraft(focusSourceFromCommand(command.source, this.draft.source), String(command.subject), normalizeFocusPlan(command.plan ?? this.draft.plan));
            // Native dimensions intentionally stay unchanged for draft modes.
          } break;
          case "start": {
            this.draft = createFocusLaunchDraft(focusSourceFromCommand(command.source, this.draft.source), String(command.subject), normalizeFocusPlan(command.plan ?? this.draft.plan));
            if (await this.focus.start(this.draft.subject, this.draft.source, this.draft.plan)) {
              await this.bridge.started?.(this.draft.plan);
            }
            break;
          }
          case "checkpoint": this.bridge.checkpoint?.(); break;
          case "round-break":
          case "round-continue": {
            const active = this.focus.active;
            const segment = active?.session.segments.filter(s => s.kind === "focus").at(-1);
            if (active && segment && await this.focus.checkpoint(active.session.id, segment.endedAt, command.action === "round-break" ? "break" : "continue")) this.fallbackRoundAcknowledged = `${active.session.id}:${segment.endedAt}`;
            break;
          }
          case "reminder-done":
          case "reminder-snooze":
          case "reminder-break": {
            const reminder = this.reminder;
            if (!reminder || this.focus.active?.session.id !== reminder.sessionId) break;
            this.reminder = null;
            if (this.reminderReturnDensity) { this.density = this.reminderReturnDensity; this.reminderReturnDensity = null; }
            this.resize();
            await this.bridge.reminderAction?.(reminder.sessionId, reminder.kind, command.action === "reminder-snooze" ? "snooze" : command.action === "reminder-break" ? "break" : "done");
            break;
          }
          case "pause": await this.focus.pauseResume(); break;
          case "next": await this.focus.nextPhase(); this.continuedPhase = null; break;
          case "continue": this.continuedPhase = this.focus.active?.phase?.startedAt ?? null; break;
          case "end": await this.bridge.end(String(command.note ?? "").slice(0, 500)); break;
          case "end-form": this.returnDensity = this.density === "sidebar" ? "sidebar" : this.density === "compact" ? "compact" : "standard"; this.ending = true; this.density = "expanded"; this.resize(); break;
          case "standard": { const restore = this.ending; this.ending = false; this.density = restore ? this.returnDensity : "standard"; if (!restore) this.persistPresentation(); this.resize(); } break;
          case "context": this.bridge.context(); break;
          case "hide": this.hidden = true; this.forceVisible = false; this.window.hide(); break;
          case "pin": this.pinned = !this.pinned; this.reapplyTopmost(); break;
          case "minimize": this.minimized = true; this.window.minimize(); break;
          case "maximize": if (this.window.isMaximized?.()) this.window.unmaximize?.(); else this.window.maximize?.(); break;
          case "density": this.ending = false; this.density = this.density === "compact" ? "standard" : "compact"; this.returnDensity = this.density; this.persistPresentation(); this.resize(); await this.paint(); break;
          case "compact": this.ending = false; this.density = "compact"; this.returnDensity = "compact"; this.persistPresentation(); this.resize(); await this.paint(); break;
          case "sidebar": this.ending = false; this.density = "sidebar"; this.returnDensity = "sidebar"; this.persistPresentation(); this.resize(); await this.paint(); break;
          case "toggle-island": {
            if (!this.focus.active) break;
            this.ending = false;
            this.density = this.density === "sidebar" ? "compact" : "sidebar";
            this.returnDensity = this.density;
            this.persistPresentation();
            this.resize();
            await this.paint();
            break;
          }
          case "sidebar-menu": this.openSidebarContextMenu(); break;
          case "dock-left": this.ending = false; this.density = "sidebar"; this.returnDensity = "sidebar"; this.dockSide = "left"; this.persistPresentation(); this.resize(); this.dockToSide("left"); await this.paint(); break;
          case "dock-right": this.ending = false; this.density = "sidebar"; this.returnDensity = "sidebar"; this.dockSide = "right"; this.persistPresentation(); this.resize(); this.dockToSide("right"); await this.paint(); break;
          case "expand": this.ending = false; this.density = "expanded"; this.resize(); break;
        }
      }
      if (commands.length) { this.error = ""; await this.paint(); }
    } catch (error) { this.error = error instanceof Error ? error.message : String(error); await this.paint().catch(()=>{}); }
    finally { this.busy = false; }
  }
  private destroyNativeWindow(): void {
    this.endManualResize();
    this.screenCleanup?.(); this.screenCleanup = null;
    if (this.positionSettleTimer) clearTimeout(this.positionSettleTimer);
    this.positionSettleTimer = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.hoverTimer) clearInterval(this.hoverTimer);
    this.hoverTimer = null;
    this.nativeHover = false;
    this.nativeHoverShownAt = 0;
    this.nativeHoverOutsideSince = null;
    const win = this.window;
    this.window = null;
    this.ready = null;
    try { if (win && !win.isDestroyed?.()) win.destroy(); } catch { /* Renderer teardown must remain best-effort. */ }
  }
  private persistPresentation(): void {
    const density: FocusFloatDensity = this.density === "sidebar" ? "sidebar" : this.density === "compact" ? "compact" : "standard";
    this.bridge.savePresentation?.({ density, dockSide: this.dockSide });
  }
  private dockToSide(side: FocusFloatDockSide): void {
    if (!this.window || this.window.isDestroyed()) return;
    const [x, y] = this.window.getPosition();
    const bounds = this.window.getContentBounds?.();
    const width = bounds?.width ?? 62;
    const height = bounds?.height ?? 360;
    const area = this.runtime.screen.getDisplayNearestPoint({ x, y }).workArea;
    const position = dockFloatPosition(area, width, height, side, y);
    this.window.setPosition(position.x, position.y);
  }
  private openSidebarContextMenu(): void {
    if (!this.window || this.window.isDestroyed()) return;
    const Menu = this.runtime?.Menu;
    if (!Menu?.buildFromTemplate) return;
    const phase = this.focus.active?.phase;
    const lifecycle = this.focus.lifecycle;
    const checkpoint = Boolean(phase?.kind === "focus" && phase.pausedAt === null && phase.notified && this.continuedPhase !== phase.startedAt);
    const awaiting = lifecycle === "awaiting";
    const enqueue = (action: string) => { void this.window?.webContents.executeJavaScript(`window.commands.push({action:${JSON.stringify(action)}})`); };
    const phaseControl = checkpoint
      ? { label: "继续计时", click: () => enqueue("continue") }
      : awaiting
        ? { label: "继续专注", click: () => enqueue("next") }
        : { label: lifecycle === "paused" ? "继续" : "暂停", enabled: lifecycle !== "recovering", click: () => enqueue("pause") };
    const template: any[] = [
      { label: "标准窗口", click: () => enqueue("standard") },
      { label: "横向缩略窗", click: () => enqueue("compact") },
      { type: "separator" },
      phaseControl,
      ...(!awaiting ? [{ label: checkpoint ? "开始休息" : phase?.kind === "focus" ? "休息" : "跳过休息", enabled: lifecycle !== "recovering", click: () => enqueue("next") }] : []),
      { label: "结束专注", enabled: lifecycle !== "recovering", click: () => enqueue("end-form") },
      { type: "separator" },
      { label: "停靠左侧", type: "radio", checked: this.dockSide === "left", click: () => enqueue("dock-left") },
      { label: "停靠右侧", type: "radio", checked: this.dockSide === "right", click: () => enqueue("dock-right") }
    ];
    Menu.buildFromTemplate(template).popup({ window: this.window });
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

function normalizePreferredDensity(value: FloatPreferences["density"]): FocusFloatDensity {
  return value === "compact" || value === "sidebar" ? value : "standard";
}
